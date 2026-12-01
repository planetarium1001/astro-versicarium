#!/usr/bin/env node
/**
 * check-svelte-bindings：检查 .svelte 组件里「被引用但从未声明/导入」的标识符。
 *
 * 为什么需要这个脚本（0.2.3 的 P0 回归）：
 *   0.2.3 收敛三编辑器时删掉了 `EditorShell.svelte` 的 `focusBodyEditor` 与
 *   `BitsEditorWorkspace.svelte` 的 `editorAdapter`，但引用它们的代码还在。
 *   Svelte 5 会把这些名字原样 emit 成「自由变量」，运行时才抛 ReferenceError，
 *   于是 DEV 后台 27 个编辑页有 25 个白屏（client:only 岛整棵树挂掉）。
 *
 * 为什么现有门禁抓不到：
 *   - `astro check`（@astrojs/check）在 @astrojs/language-server/dist/check.js 里显式跳过
 *     .svelte/.vue（原文注释：we don't have the same understanding of Svelte and Vue files…）；
 *   - `npm run check:svelte` 只调 svelte/compiler 的 compile()，编译期不校验绑定，
 *     未定义标识符照样「编译通过」；
 *   - 编辑页路由与 `client:only` 岛都是 DEV-only，生产构建根本不包含这些组件。
 *
 * 实现：用 svelte/compiler 的 parse()（script 由 acorn + acorn-typescript 解析，TS 语法可过）
 * 拿到 AST，再做「基于源码区间的词法作用域解析」：
 *   1. 收集作用域（Program / Block / Function* / Catch / For* / Switch / TS 类型参数 /
 *      模板 EachBlock / AwaitBlock / SnippetBlock / ConstTag / let: 指令）；
 *   2. 判定每个 Identifier 是否为引用（优先用 is-reference，缺失时用内置等价回退）；
 *      模板里的大写标签名、use:/transition:/in:/out:/animate: 指令名单独按引用处理；
 *   3. 引用按位置解析：根作用域（module + instance 顶层）+ 所有区间包含该位置的嵌套作用域。
 *
 * 用法：`node scripts/check-svelte-bindings.mjs`（命中即 exit 1）
 * 调试：`--json` 输出结构化结果；`--root <dir>` 指定扫描根（默认 ./src）。
 */

import { readFileSync, readdirSync, existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const REPO = process.env.CHECK_SVELTE_ROOT ?? process.cwd();
const { parse } = await import('svelte/compiler');

/**
 * `is-reference` 目前只是 svelte 的传递依赖。门禁脚本不应依赖传递依赖：
 * 优先用它（判断最准），拿不到时退化为内置判定（覆盖 ESTree 里全部「非引用」位置）。
 * 若决定长期依赖，请把 `is-reference` 显式加进 devDependencies。
 */
const fallbackIsReference = (node, parent) => {
  // 与 isReferenceIdentifier 对齐：模板表达式根即 Identifier 时 parent 为 null，是引用。
  if (!parent) return true;
  switch (parent.type) {
    case 'MemberExpression':
    case 'OptionalMemberExpression':
      return parent.object === node || parent.computed === true;
    case 'Property':
    case 'PropertyDefinition':
    case 'MethodDefinition':
      return parent.key !== node || parent.computed === true;
    case 'VariableDeclarator':
      return parent.id !== node;
    case 'FunctionDeclaration':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
      return parent.id !== node && !(parent.params ?? []).includes(node);
    case 'ClassDeclaration':
    case 'ClassExpression':
      return parent.id !== node;
    case 'ImportSpecifier':
    case 'ImportDefaultSpecifier':
    case 'ImportNamespaceSpecifier':
    case 'ExportSpecifier':
      return false;
    case 'CatchClause':
      return parent.param !== node;
    case 'LabeledStatement':
    case 'BreakStatement':
    case 'ContinueStatement':
      return parent.label !== node;
    case 'ObjectPattern':
    case 'ArrayPattern':
    case 'RestElement':
    case 'AssignmentPattern':
      return parent.type === 'AssignmentPattern' && parent.right === node;
    case 'AssignmentExpression':
      return parent.right === node;
    case 'MetaProperty':
      return false;
    default:
      return true;
  }
};

let is_reference = fallbackIsReference;
try {
  is_reference = (await import('is-reference')).default;
} catch {
  /* 用内置回退，脚本仍可独立运行 */
}

/* ------------------------------- 白名单 ------------------------------- */

const GLOBALS = new Set(
  `globalThis window document navigator location history localStorage sessionStorage console
   fetch Request Response Headers FormData URL URLSearchParams Blob File FileList FileReader Image
   Math JSON Object Array String Number Boolean Symbol Promise Date RegExp Map Set WeakMap WeakSet
   WeakRef Proxy Reflect Error TypeError RangeError SyntaxError EvalError URIError AggregateError
   Intl BigInt ArrayBuffer SharedArrayBuffer DataView Uint8Array Int8Array Uint16Array Int16Array
   Uint32Array Int32Array Float32Array Float64Array BigInt64Array BigUint64Array
   setTimeout clearTimeout setInterval clearInterval requestAnimationFrame cancelAnimationFrame
   queueMicrotask structuredClone atob btoa encodeURIComponent decodeURIComponent encodeURI decodeURI
   parseInt parseFloat isNaN isFinite NaN Infinity undefined eval
   CustomEvent Event KeyboardEvent MouseEvent PointerEvent DragEvent InputEvent FocusEvent TouchEvent
   WheelEvent ClipboardEvent SubmitEvent BeforeUnloadEvent HashChangeEvent PopStateEvent
   IntersectionObserver ResizeObserver MutationObserver PerformanceObserver AbortController AbortSignal
   HTMLElement HTMLInputElement HTMLTextAreaElement HTMLDivElement HTMLButtonElement HTMLAnchorElement
   HTMLImageElement HTMLFormElement HTMLSelectElement HTMLOptionElement HTMLSpanElement HTMLIFrameElement
   HTMLDialogElement HTMLTemplateElement Element Node NodeList DOMRect Range Document
   crypto performance getComputedStyle matchMedia alert confirm prompt
   process Buffer global
   EventTarget AbortSignal Function Partial Record Readonly Required Pick Omit Exclude Extract
   NonNullable Parameters ConstructorParameters ReturnType InstanceType Awaited Uppercase
   Lowercase Capitalize Uncapitalize ThisType CallableFunction NewableFunction
   PropertyKey IterableIterator Generator AsyncGenerator Iterable AsyncIterable
   Disposable AsyncDisposable`.split(/\s+/).filter(Boolean)
);

const SVELTE_RUNES = new Set([
  '$state', '$derived', '$effect', '$props', '$bindable', '$inspect', '$host',
  '$$props', '$$restProps', '$$slots'
]);

/** DOM/浏览器库类型名：这些是 lib.dom.d.ts 里的全局类型，不是组件缺少绑定 */
const DOM_TYPE_PATTERN = /^((HTML|SVG|MathML|CSS)[A-Za-z]*|DOM[A-Za-z]+|.*Element|.*Event|.*Observer|.*Collection|.*List|.*Rect|.*TokenList)$/;

/** TS 里不是「标识符引用」的关键字类型名 / 内置类型 */
const TS_KEYWORD_TYPES = new Set(
  `const let var string number boolean any unknown never void null object symbol bigint this
   true false undefined unique readonly keyof infer typeof intrinsic`.split(/\s+/)
);

/* -------------------------- 通用 AST 工具 ---------------------------- */

const SKIP_KEYS = new Set(['type', 'loc', 'start', 'end', 'range', 'parent']);

const isNode = (v) => v && typeof v === 'object' && typeof v.type === 'string';

function walkESTree(node, parent, visit) {
  if (!isNode(node)) return;
  visit(node, parent);
  for (const key of Object.keys(node)) {
    if (SKIP_KEYS.has(key)) continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) walkESTree(item, node, visit);
    } else if (isNode(value)) {
      walkESTree(value, node, visit);
    }
  }
}

function collectPatternNames(pattern, out) {
  if (!pattern) return;
  switch (pattern.type) {
    case 'Identifier':
      out.push(pattern.name);
      break;
    case 'ObjectPattern':
      for (const prop of pattern.properties) {
        if (prop.type === 'Property') collectPatternNames(prop.value, out);
        else collectPatternNames(prop, out);
      }
      break;
    case 'ArrayPattern':
      for (const el of pattern.elements) if (el) collectPatternNames(el, out);
      break;
    case 'RestElement':
      collectPatternNames(pattern.argument, out);
      break;
    case 'AssignmentPattern':
      collectPatternNames(pattern.left, out);
      break;
    case 'TSParameterProperty':
      collectPatternNames(pattern.parameter, out);
      break;
    default:
      break;
  }
}

const namesFromVariableDeclaration = (decl) => {
  const out = [];
  for (const d of decl.declarations ?? []) collectPatternNames(d.id, out);
  return out;
};

const namesFromTypeParams = (node) => {
  const out = [];
  const decl = node?.typeParameters ?? node;
  for (const p of decl?.params ?? []) {
    if (!p) continue;
    // acorn-typescript 的 TSTypeParameter.name 是字符串；@types/estree 版本是 Identifier
    if (typeof p.name === 'string') out.push(p.name);
    else if (p.name?.type === 'Identifier') out.push(p.name.name);
    else if (p.id?.type === 'Identifier') out.push(p.id.name);
  }
  return out;
};

/** 解包 export 包装，拿到真正的声明语句 */
const unwrapDeclaration = (stmt) => {
  if (!stmt) return null;
  if (stmt.type === 'ExportNamedDeclaration' || stmt.type === 'ExportDefaultDeclaration') {
    return stmt.declaration ?? null;
  }
  return stmt;
};

/* -------------------------- 作用域收集 ------------------------------- */

/**
 * 收集一个 ESTree 子树里所有「会声明名字」的作用域。
 * 每个作用域：{ start, end, names:Set<string>, kind }
 * 解析规则：名字在 [start,end) 区间内可见（含重言/提升近似）。
 */
function collectStatementScopeNames(body) {
  const names = [];
  for (const rawStmt of body ?? []) {
    if (!isNode(rawStmt)) continue;
    const stmt = unwrapDeclaration(rawStmt) ?? rawStmt;
    switch (stmt.type) {
      case 'VariableDeclaration':
        names.push(...namesFromVariableDeclaration(stmt));
        break;
      case 'FunctionDeclaration':
      case 'ClassDeclaration':
        if (stmt.id?.type === 'Identifier') names.push(stmt.id.name);
        break;
      case 'TSInterfaceDeclaration':
      case 'TSTypeAliasDeclaration':
      case 'TSEnumDeclaration':
      case 'TSModuleDeclaration':
        if (stmt.id?.type === 'Identifier') names.push(stmt.id.name);
        break;
      default:
        break;
    }
  }
  return names;
}

function collectScopes(rootNode, scopes) {
  walkESTree(rootNode, null, (node) => {
    switch (node.type) {
      case 'Program':
        scopes.push({ start: node.start ?? 0, end: node.end ?? Infinity, kind: 'program', names: new Set(collectStatementScopeNames(node.body)) });
        break;
      case 'BlockStatement':
      case 'StaticBlock':
        scopes.push({ start: node.start, end: node.end, kind: 'block', names: new Set(collectStatementScopeNames(node.body)) });
        break;
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression': {
        const names = [];
        if (node.id?.type === 'Identifier') names.push(node.id.name);
        for (const p of node.params ?? []) collectPatternNames(p, names);
        names.push(...namesFromTypeParams(node));
        scopes.push({ start: node.start, end: node.end, kind: 'function', names: new Set(names) });
        break;
      }
      case 'CatchClause': {
        const names = [];
        collectPatternNames(node.param, names);
        scopes.push({ start: node.start, end: node.end, kind: 'catch', names: new Set(names) });
        break;
      }
      case 'ForStatement':
      case 'ForInStatement':
      case 'ForOfStatement': {
        const names = [];
        const decl = node.init?.type === 'VariableDeclaration' ? node.init : node.left?.type === 'VariableDeclaration' ? node.left : null;
        if (decl) names.push(...namesFromVariableDeclaration(decl));
        scopes.push({ start: node.start, end: node.end, kind: 'for', names: new Set(names) });
        break;
      }
      case 'SwitchStatement': {
        const names = [];
        for (const c of node.cases) names.push(...collectStatementScopeNames(c.consequent));
        scopes.push({ start: node.start, end: node.end, kind: 'switch', names: new Set(names) });
        break;
      }
      case 'ClassDeclaration':
      case 'ClassExpression': {
        const names = [];
        if (node.id?.type === 'Identifier') names.push(node.id.name);
        names.push(...namesFromTypeParams(node));
        scopes.push({ start: node.start, end: node.end, kind: 'class', names: new Set(names) });
        break;
      }
      case 'TSTypeParameterDeclaration':
        scopes.push({ start: node.start, end: node.end, kind: 'ts-type-params', names: new Set(namesFromTypeParams({ typeParameters: node })) });
        break;
      case 'TSInterfaceDeclaration':
      case 'TSTypeAliasDeclaration':
      case 'TSEnumDeclaration':
      case 'TSModuleDeclaration': {
        const names = [];
        if (node.id?.type === 'Identifier') names.push(node.id.name);
        names.push(...namesFromTypeParams(node));
        scopes.push({ start: node.start, end: node.end, kind: 'ts-decl', names: new Set(names) });
        break;
      }
      case 'TSMappedType': {
        const names = [];
        if (node.typeParameter?.name?.type === 'Identifier') names.push(node.typeParameter.name.name);
        scopes.push({ start: node.start, end: node.end, kind: 'ts-mapped', names: new Set(names) });
        break;
      }
      default:
        break;
    }
  });
}

/* --------------------------- 引用判定 -------------------------------- */

function isReferenceIdentifier(node, parent) {
  // 模板表达式的「根即 Identifier」（如 {foo}、class={cls}）parent 为 null：
  // 它是一次真实引用（裸标识符占模板表达式约 42%），不能跳过。
  if (!parent) return true;
  const t = parent.type;

  if (t === 'MetaProperty') return false; // import.meta / new.target

  if (t.startsWith('TS')) {
    switch (t) {
      case 'TSTypeReference':
        return parent.typeName === node;
      case 'TSExpressionWithTypeArguments':
      case 'TSInterfaceHeritage':
      case 'TSClassImplements':
      case 'TSTypeQuery':
        return parent.expression === node;
      case 'TSQualifiedName':
        return parent.left === node;
      case 'TSIndexedAccessType':
        return parent.objectType === node || parent.indexType === node;
      case 'TSTypePredicate':
        return parent.parameterName === node;
      case 'TSTypeAnnotation':
      case 'TSTypeParameterInstantiation':
      case 'TSArrayType':
      case 'TSTypeOperator':
      case 'TSParenthesizedType':
      case 'TSUnionType':
      case 'TSIntersectionType':
      case 'TSConditionalType':
      case 'TSLiteralType':
      case 'TSOptionalType':
      case 'TSRestType':
        return true;
      case 'TSPropertySignature':
      case 'TSMethodSignature':
        return parent.key !== node;
      case 'TSEnumMember':
        return parent.id !== node;
      case 'TSTypeParameter':
      case 'TSInterfaceDeclaration':
      case 'TSTypeAliasDeclaration':
      case 'TSEnumDeclaration':
      case 'TSModuleDeclaration':
      case 'TSImportEqualsDeclaration':
      case 'TSAsExpression':
      case 'TSSatisfiesExpression':
        return false;
      default:
        // 其余 TS 结构保守：当作非引用（避免噪音）
        return false;
    }
  }

  return is_reference(node, parent);
}

/* --------------------- 模板遍历（结构 + 表达式 + 作用域） ----------------- */

const SVELTE_NAMESPACE = /^svelte:/;

function walkTemplate(root, ctx) {
  const { exprRoots, stringRefs } = ctx;

  const addExpr = (node) => {
    if (isNode(node)) exprRoots.push(node);
  };

  const handleAttributes = (node) => {
    const attrs = [...(node.attributes ?? []), ...(node.properties ?? [])];
    for (const attr of attrs) {
      if (!isNode(attr)) continue;
      switch (attr.type) {
        case 'Attribute':
          if (Array.isArray(attr.value)) {
            for (const v of attr.value) {
              if (!isNode(v)) continue;
              if (v.type === 'MustacheTag' || v.type === 'ExpressionTag') addExpr(v.expression);
              else if (v.type === 'AttributeShorthand') addExpr(v);
            }
          }
          break;
        case 'SpreadAttribute':
          addExpr(attr.expression);
          break;
        case 'Directive':
          addExpr(attr.expression);
          if (['Action', 'Transition', 'Animation'].includes(attr.kind) && attr.name) {
            stringRefs.push({ name: attr.name, start: attr.start });
          }
          break;
        case 'Class':
        case 'StyleDirective':
        case 'EventHandler':
        case 'Binding':
          addExpr(attr.expression);
          break;
        case 'LetDirective':
          ctx.letBindings.push({
            name: attr.expression?.type === 'Identifier' ? attr.expression.name : attr.name,
            start: attr.start,
            container: node
          });
          break;
        default:
          addExpr(attr.expression);
          break;
      }
    }
  };

  const visit = (node, containerEnd) => {
    if (!isNode(node)) return;
    const t = node.type;

    switch (t) {
      case 'Element':
      case 'InlineComponent':
        if (typeof node.name === 'string' && /^[A-Z]/.test(node.name)) {
          stringRefs.push({ name: node.name.split('.')[0], start: node.start });
        }
        if (SVELTE_NAMESPACE.test(node.name ?? '') && node.expression) addExpr(node.expression);
        handleAttributes(node);
        for (const c of node.children ?? []) visit(c, node.end);
        if (node.else) visit(node.else, node.end);
        return;

      case 'Slot':
      case 'TitleElement':
      case 'SvelteHead':
      case 'SvelteBody':
      case 'SvelteWindow':
      case 'SvelteDocument':
      case 'SvelteOptions':
      case 'SvelteSelf':
      case 'SvelteFragment':
      case 'SvelteBoundary':
      case 'SlotTemplate':
        handleAttributes(node);
        for (const c of node.children ?? []) visit(c, node.end);
        return;

      case 'SvelteComponent':
      case 'SvelteElement':
        addExpr(node.expression);
        handleAttributes(node);
        for (const c of node.children ?? []) visit(c, node.end);
        return;

      case 'IfBlock':
        addExpr(node.expression);
        for (const c of node.children ?? []) visit(c, node.end);
        if (node.else) visit(node.else, node.end);
        return;

      case 'ElseBlock':
      case 'Fragment':
        for (const c of node.children ?? []) visit(c, node.end);
        return;

      case 'EachBlock': {
        addExpr(node.expression);
        if (node.key) addExpr(node.key);
        const names = [];
        collectPatternNames(node.context, names);
        if (node.index) names.push(node.index);
        ctx.scopes.push({
          start: node.start,
          end: node.else?.start ?? node.end,
          kind: 'each',
          names: new Set(names)
        });
        for (const c of node.children ?? []) visit(c, node.end);
        if (node.else) visit(node.else, node.end);
        return;
      }

      case 'KeyBlock':
        addExpr(node.expression);
        for (const c of node.children ?? []) visit(c, node.end);
        return;

      case 'AwaitBlock': {
        addExpr(node.expression);
        const valueNames = [];
        collectPatternNames(node.value, valueNames);
        const errorNames = [];
        collectPatternNames(node.error, errorNames);
        if (node.pending) {
          ctx.scopes.push({ start: node.pending.start, end: node.pending.end, kind: 'await-pending', names: new Set() });
          visit(node.pending, node.end);
        }
        if (node.then) {
          ctx.scopes.push({ start: node.then.start, end: node.then.end, kind: 'await-then', names: new Set(valueNames) });
          visit(node.then, node.end);
        }
        if (node.catch) {
          ctx.scopes.push({ start: node.catch.start, end: node.catch.end, kind: 'await-catch', names: new Set(errorNames) });
          visit(node.catch, node.end);
        }
        return;
      }

      case 'SnippetBlock': {
        // snippet 名字在「同级作用域」可见：登记到容器区间
        const name = node.expression?.type === 'Identifier' ? node.expression.name : null;
        if (name) ctx.scopes.push({ start: node.start, end: containerEnd ?? node.end, kind: 'snippet-name', names: new Set([name]) });
        const params = [];
        collectPatternNames(node.context, params);
        ctx.scopes.push({ start: node.start, end: node.end, kind: 'snippet-params', names: new Set(params) });
        for (const c of node.children ?? []) visit(c, node.end);
        return;
      }

      case 'ConstTag': {
        const decl = node.expression;
        const names = [];
        if (decl?.type === 'VariableDeclaration') names.push(...namesFromVariableDeclaration(decl));
        else if (decl?.type === 'AssignmentExpression') collectPatternNames(decl.left, names);
        // {@const} 的作用域是所在 block 的剩余部分
        ctx.scopes.push({ start: node.start, end: containerEnd ?? node.end, kind: 'const', names: new Set(names) });
        if (decl?.type === 'AssignmentExpression') addExpr(decl.right);
        else if (decl?.type === 'VariableDeclaration') for (const d of decl.declarations) addExpr(d.init);
        return;
      }

      case 'RenderTag':
        addExpr(node.expression);
        return;

      case 'DebugTag':
        for (const id of node.identifiers ?? []) if (id?.type === 'Identifier') ctx.debugRefs.push({ name: id.name, start: id.start });
        return;

      case 'MustacheTag':
      case 'ExpressionTag':
      case 'HtmlTag':
      case 'RawMustacheTag':
        addExpr(node.expression);
        return;

      case 'Text':
      case 'Comment':
      case 'Style':
        return;

      case 'Attribute':
      case 'SpreadAttribute':
      case 'Directive':
      case 'Class':
      case 'StyleDirective':
      case 'EventHandler':
      case 'Binding':
      case 'LetDirective':
      case 'AttributeShorthand':
        return;

      default:
        // 未知模板节点：能拿到的子节点都走一遍
        handleAttributes(node);
        for (const c of node.children ?? []) visit(c, node.end);
        return;
    }
  };

  visit(root, root.end);
}

/* ---------------------------- 单文件分析 ------------------------------ */

const lineOf = (source, pos) => {
  let line = 1;
  for (let i = 0; i < pos && i < source.length; i++) if (source[i] === '\n') line++;
  return line;
};
const colOf = (source, pos) => pos - source.lastIndexOf('\n', pos - 1);

function rootNames(program) {
  const out = [];
  if (!program) return out;
  const push = (name) => out.push(name);
  for (const rawStmt of program.body) {
    const stmt = unwrapDeclaration(rawStmt) ?? rawStmt;
    if (stmt.type === 'VariableDeclaration') for (const n of namesFromVariableDeclaration(stmt)) push(n);
    else if ((stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') && stmt.id) push(stmt.id.name);
    else if (stmt.type === 'ImportDeclaration') {
      for (const spec of stmt.specifiers) {
        if (spec.local?.name) push(spec.local.name);
      }
    } else if (
      stmt.type === 'TSInterfaceDeclaration' ||
      stmt.type === 'TSTypeAliasDeclaration' ||
      stmt.type === 'TSEnumDeclaration' ||
      stmt.type === 'TSModuleDeclaration'
    ) {
      if (stmt.id?.name) push(stmt.id.name);
    }
  }
  return out;
}

function analyzeFile(file) {
  const source = readFileSync(file, 'utf8');
  let ast;
  try {
    ast = parse(source, { filename: file });
  } catch (error) {
    return { file, parseError: String(error.message ?? error), unresolved: [], refCount: 0 };
  }

  const moduleProgram = ast.module?.content ?? null;
  const instanceProgram = ast.instance?.content ?? null;

  const declaredRoot = new Set([...rootNames(moduleProgram), ...rootNames(instanceProgram)]);

  const scopes = [];
  for (const program of [moduleProgram, instanceProgram]) {
    if (!program) continue;
    scopes.push({ start: program.start, end: program.end, kind: 'program-root', names: new Set(rootNames(program)) });
    collectScopes(program, scopes);
  }

  const ctx = { scopes, exprRoots: [], stringRefs: [], debugRefs: [], letBindings: [] };
  walkTemplate(ast.html, ctx);

  // let: 绑定 → 作用域 = 元素区间
  for (const b of ctx.letBindings) {
    if (b.name) ctx.scopes.push({ start: b.start, end: b.container.end, kind: 'let', names: new Set([b.name]) });
  }

  // 模板表达式里的函数/块作用域
  for (const root of ctx.exprRoots) collectScopes(root, ctx.scopes);

  /* --- 引用 --- */
  const refs = [];
  for (const root of ctx.exprRoots) {
    walkESTree(root, null, (n, p) => {
      if (n.type !== 'Identifier') return;
      if (!isReferenceIdentifier(n, p)) return;
      if (TS_KEYWORD_TYPES.has(n.name)) return;
      refs.push({ name: n.name, start: n.start, where: 'template' });
    });
  }
  for (const program of [moduleProgram, instanceProgram]) {
    if (!program) continue;
    walkESTree(program, null, (n, p) => {
      if (n.type !== 'Identifier') return;
      if (!isReferenceIdentifier(n, p)) return;
      if (TS_KEYWORD_TYPES.has(n.name)) return;
      refs.push({ name: n.name, start: n.start, where: program === moduleProgram ? 'module' : 'instance' });
    });
  }
  refs.push(...ctx.stringRefs.map((r) => ({ ...r, where: 'template-string' })));
  refs.push(...ctx.debugRefs.map((r) => ({ ...r, where: 'debug' })));

  /* --- 解析 --- */
  const unresolved = [];
  const seen = new Set();
  for (const ref of refs) {
    if (!ref.name) continue;
    const key = `${ref.name}@${ref.start}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (GLOBALS.has(ref.name) || SVELTE_RUNES.has(ref.name)) continue;
    // DOM 库里的类型名（HTMLDetailsElement / SVGElement / DOMTokenList…）
    if (DOM_TYPE_PATTERN.test(ref.name)) continue;
    if (ref.name.includes(':') || ref.name.includes('.')) continue;
    if (declaredRoot.has(ref.name)) continue;
    let hit = false;
    for (const s of ctx.scopes) {
      if (ref.start >= s.start && ref.start < s.end && s.names.has(ref.name)) {
        hit = true;
        break;
      }
    }
    if (hit) continue;
    unresolved.push({
      name: ref.name,
      where: ref.where,
      start: ref.start,
      line: lineOf(source, ref.start),
      col: colOf(source, ref.start),
      snippet: source.slice(Math.max(0, ref.start - 45), ref.start + 45).replace(/\n/g, '⏎')
    });
  }
  unresolved.sort((a, b) => a.start - b.start);

  return { file, parseError: null, unresolved, refCount: refs.length };
}

/* ------------------------------ 主流程 ------------------------------- */

/* --self-test：内置负向自检。Svelte 编译期不拦自由变量，门禁必须证明自己真的会红：
   好样例（声明后使用）必须 0 命中；坏样例（裸标识符 / 属性裸标识符 / 成员表达式根）
   必须各报出对应标识符。 */
const runSelfTest = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'svelte-bindings-'));
  const cases = [
    { name: 'good.svelte', body: '<script>let ok = 1;</script>\n<p>{ok}</p>', expect: [] },
    { name: 'bad-bare.svelte', body: '<script></script>\n<p>{fooOnly}</p>', expect: ['fooOnly'] },
    { name: 'bad-attr.svelte', body: '<script></script>\n<div class={clsOnly}>x</div>', expect: ['clsOnly'] },
    { name: 'bad-member.svelte', body: '<script></script>\n<p>{fooOnly.bar}</p>', expect: ['fooOnly'] },
    { name: 'bad-each.svelte', body: '<script></script>\n{#each items as item}<p>{item.name}</p>{/each}', expect: ['items'] }
  ];
  const failures = [];
  try {
    for (const testCase of cases) {
      const filePath = path.join(dir, testCase.name);
      writeFileSync(filePath, testCase.body, 'utf8');
      const result = analyzeFile(filePath);
      const names = new Set(result.unresolved.map((hit) => hit.name));
      for (const expected of testCase.expect) {
        if (!names.has(expected)) failures.push(`${testCase.name}: 未报出预期未定义标识符 ${expected}（实际：${[...names].join(',') || '无'}）`);
      }
      if (testCase.expect.length === 0 && result.unresolved.length > 0) {
        failures.push(`${testCase.name}: 好样例被误报 ${result.unresolved.map((hit) => hit.name).join(',')}`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (failures.length > 0) {
    console.error('[check:svelte-bindings] 自检失败：');
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exitCode = 1;
    return;
  }
  console.log(`[check:svelte-bindings] 自检 OK（${cases.length} 个样例：好样例不误报、裸标识符/属性/成员/Each 上下文均判红）`);
};

const argv = process.argv.slice(2);
const jsonFlag = argv.includes('--json');
if (argv.includes('--self-test')) {
  runSelfTest();
  process.exit(process.exitCode ?? 0);
}
const rootIdx = argv.indexOf('--root');
const SCAN_ROOT = rootIdx >= 0 ? path.resolve(argv[rootIdx + 1]) : path.join(REPO, 'src');

const collectFiles = (dir, out = []) => {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', '.git', 'dist', '.astro', '.worktrees'].includes(entry.name)) continue;
      collectFiles(full, out);
      continue;
    }
    if (entry.name.endsWith('.svelte')) out.push(full);
  }
  return out;
};

const files = collectFiles(SCAN_ROOT).sort();
const results = files.map(analyzeFile);
const parseFailures = results.filter((r) => r.parseError);
const bad = results.filter((r) => r.unresolved.length > 0);
const totalRefs = results.reduce((sum, r) => sum + r.refCount, 0);

if (jsonFlag) {
  console.log(JSON.stringify({ scanned: files.length, totalRefs, parseFailures, bad }, null, 2));
} else if (parseFailures.length > 0) {
  console.error('[check:svelte-bindings] .svelte 解析失败：');
  for (const item of parseFailures) {
    console.error(`  ${path.relative(REPO, item.file)} — ${item.parseError}`);
  }
} else if (bad.length === 0) {
  console.log(`[check:svelte-bindings] OK（${files.length} 个 .svelte 组件、${totalRefs} 个引用，无未定义绑定）`);
} else {
  const total = bad.reduce((sum, r) => sum + r.unresolved.length, 0);
  console.error(`[check:svelte-bindings] 发现 ${total} 处「引用但未声明/未导入」的标识符（${bad.length} 个文件）：`);
  for (const item of bad) {
    console.error(`\n  ${path.relative(REPO, item.file)}  (${item.unresolved.length} 处)`);
    for (const hit of item.unresolved) {
      const where = hit.where === 'template' ? '模板' : hit.where === 'module' ? 'module 脚本' : '实例脚本';
      console.error(`    L${hit.line}:${hit.col}  [${where}]  ${hit.name}`);
      console.error(`      …${hit.snippet}…`);
    }
  }
  console.error('\n  提示：Svelte 5 不会在编译期拦截这类自由变量，运行时会在水合时抛 ReferenceError。');
}

process.exitCode = parseFailures.length > 0 || bad.length > 0 ? 1 : 0;
