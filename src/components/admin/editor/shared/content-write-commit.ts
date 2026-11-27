/**
 * 保存作用域（`all` / `frontmatter`）的提交规则。
 *
 * 弹窗里的「保存信息」只写 frontmatter，不提交正文；页头 / 页脚的保存仍然整条写。
 * 关键风险（R3）：沿用旧的 `commitLatestValues` 会用响应里的 `latestBody`（磁盘正文）
 * 覆盖内存正文，把作者**未保存的正文改动静默丢弃**。所以这里把「提交哪些字段、
 * 用什么回填内存」收成纯函数，normal 保存与 frontmatter-only 保存各走一条明确路径。
 */

export type ContentWriteScope = 'all' | 'frontmatter';

export type ContentWriteCommitInput<TValues> = {
  scope: ContentWriteScope;
  /** 响应里的最新字段值；null 表示响应没带（保持内存值）。 */
  latestValues?: TValues | null;
  /** 响应里的磁盘正文；null 表示响应没带。 */
  latestBody?: string | null;
  /** 提交前内存里的字段值。 */
  frontmatter: TValues;
  /** 提交前内存里的正文（可能含未保存改动）。 */
  body: string;
};

export type ContentWriteCommitResult<TValues> = {
  frontmatter: TValues;
  baselineFrontmatter: TValues;
  body: string;
  baselineBody: string;
  /** 是否采用了服务端返回的最新值。 */
  applied: boolean;
};

const cloneRecord = <TValues extends object>(values: TValues): TValues => ({ ...values });

/**
 * 保存成功后回填编辑器状态。
 *
 * - `scope='frontmatter'`：只更新 frontmatter / baselineFrontmatter，**绝不覆写** body 与
 *   baselineBody —— 磁盘正文与内存正文可能不同，作者未保存的正文必须留着。
 * - `scope='all'`：正文以服务端返回的磁盘正文为新基线（今天 `commitLatestValues` 的语义）。
 */
export const mergeWriteResultIntoEditorState = <TValues extends object>(
  { scope, latestValues = null, latestBody = null, frontmatter, body }: ContentWriteCommitInput<TValues>,
  options: { cloneValues?: (values: TValues) => TValues } = {}
): ContentWriteCommitResult<TValues> => {
  const cloneValues = options.cloneValues ?? cloneRecord;
  const applied = latestValues !== null && latestValues !== undefined;
  const nextValues = cloneValues((applied ? latestValues : frontmatter) as TValues);

  if (scope === 'frontmatter') {
    return {
      frontmatter: cloneValues(nextValues),
      baselineFrontmatter: cloneValues(nextValues),
      body,
      baselineBody: body,
      applied
    };
  }

  const nextBody = latestBody ?? body;
  return {
    frontmatter: cloneValues(nextValues),
    baselineFrontmatter: cloneValues(nextValues),
    body: nextBody,
    baselineBody: nextBody,
    applied
  };
};

/** 保存请求体：`frontmatter` 作用域**不带** `body` 键（服务端据此保留原正文）。 */
export const buildScopedContentWriteInput = <TValues>({
  scope,
  frontmatter,
  body
}: {
  scope: ContentWriteScope;
  frontmatter: TValues;
  body: string;
}): { frontmatter: TValues; body?: string } =>
  scope === 'frontmatter' ? { frontmatter } : { frontmatter, body };

/** 该作用域是否允许提交正文。 */
export const doesContentWriteScopeIncludeBody = (scope: ContentWriteScope): boolean =>
  scope === 'all';
