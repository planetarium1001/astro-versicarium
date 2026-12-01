import {
  buildMarkdownCalloutText,
  type MarkdownHeadingLevel,
  type MarkdownToolbarCommand,
  type MarkdownToolId
} from './markdown-tools';
import {
  MARKDOWN_CENTER_BODY_PLACEHOLDER,
  MARKDOWN_DETAILS_BODY_PLACEHOLDER,
  MARKDOWN_DETAILS_SUMMARY_PLACEHOLDER,
  buildMarkdownCenterText,
  buildMarkdownDetailsText
} from './insert-tools';

export type EditorTextSelection = {
  from: number;
  to: number;
};

export type MarkdownTextEdit = {
  from: number;
  to: number;
  insert: string;
  selection: EditorTextSelection;
};

const clampOffset = (value: string, offset: number): number =>
  Math.min(value.length, Math.max(0, Number.isFinite(offset) ? offset : 0));

const getBoundedSelection = (value: string, selection: EditorTextSelection): EditorTextSelection => {
  const from = clampOffset(value, Math.min(selection.from, selection.to));
  const to = clampOffset(value, Math.max(selection.from, selection.to));
  return { from, to };
};

const normalizeMarkdownInsert = (value: string): string =>
  value.replace(/\r\n?/g, '\n');

const createNoopEdit = (value: string, selection: EditorTextSelection): MarkdownTextEdit => {
  const boundedSelection = getBoundedSelection(value, selection);
  return {
    from: boundedSelection.from,
    to: boundedSelection.from,
    insert: '',
    selection: boundedSelection
  };
};

const replaceRange = (
  from: number,
  to: number,
  insert: string,
  selection: EditorTextSelection
): MarkdownTextEdit => ({
  from,
  to,
  insert: normalizeMarkdownInsert(insert),
  selection
});

const getSelectedText = (value: string, selection: EditorTextSelection, placeholder: string): string =>
  selection.from === selection.to ? placeholder : value.slice(selection.from, selection.to);

const getSelectedLineRange = (value: string, selection: EditorTextSelection) => {
  const lineStart = value.lastIndexOf('\n', Math.max(0, selection.from - 1)) + 1;
  const lineEndIndex = value.indexOf('\n', selection.to);
  const lineEnd = lineEndIndex === -1 ? value.length : lineEndIndex;
  return { lineStart, lineEnd };
};

const wrapSelection = (
  value: string,
  selection: EditorTextSelection,
  before: string,
  after: string,
  placeholder: string
): MarkdownTextEdit => {
  const boundedSelection = getBoundedSelection(value, selection);
  const selected = getSelectedText(value, boundedSelection, placeholder);
  const insert = `${before}${selected}${after}`;
  const innerStart = boundedSelection.from + before.length;
  const innerEnd = innerStart + selected.length;

  return replaceRange(boundedSelection.from, boundedSelection.to, insert, {
    from: innerStart,
    to: innerEnd
  });
};

const wrapBlockSelection = (
  value: string,
  selection: EditorTextSelection,
  before: string,
  after: string,
  placeholder: string
): MarkdownTextEdit => {
  const boundedSelection = getBoundedSelection(value, selection);
  const selected = getSelectedText(value, boundedSelection, placeholder);
  const previousChar = boundedSelection.from > 0 ? value[boundedSelection.from - 1] : '\n';
  const nextChar = boundedSelection.to < value.length ? value[boundedSelection.to] : '\n';
  const lead = previousChar === '\n' ? '' : '\n';
  const trail = nextChar === '\n' ? '' : '\n';
  const insert = `${lead}${before}${selected}${after}${trail}`;
  const innerStart = boundedSelection.from + lead.length + before.length;
  const innerEnd = innerStart + selected.length;

  return replaceRange(boundedSelection.from, boundedSelection.to, insert, {
    from: innerStart,
    to: innerEnd
  });
};

const toggleLinePrefix = (
  value: string,
  selection: EditorTextSelection,
  prefix: string
): MarkdownTextEdit => {
  const boundedSelection = getBoundedSelection(value, selection);
  const { lineStart, lineEnd } = getSelectedLineRange(value, boundedSelection);
  const segment = value.slice(lineStart, lineEnd);
  const lines = segment.split('\n');
  const shouldRemove = segment.length > 0 && lines.every((line) => line.length === 0 || line.startsWith(prefix));
  const insert = lines
    .map((line) => {
      if (shouldRemove) return line.startsWith(prefix) ? line.slice(prefix.length) : line;
      return `${prefix}${line}`;
    })
    .join('\n');

  return replaceRange(lineStart, lineEnd, insert, {
    from: lineStart,
    to: lineStart + insert.length
  });
};

const setHeadingLevel = (
  value: string,
  selection: EditorTextSelection,
  level: MarkdownHeadingLevel
): MarkdownTextEdit => {
  const boundedSelection = getBoundedSelection(value, selection);
  const prefix = `${'#'.repeat(level)} `;
  const { lineStart, lineEnd } = getSelectedLineRange(value, boundedSelection);
  const segment = value.slice(lineStart, lineEnd);
  const insert = segment
    .split('\n')
    .map((line) => {
      const headingMatch = line.match(/^( {0,3})#{1,6}(?:[ \t]+(.*))?$/);
      if (headingMatch) {
        const [, indent, text] = headingMatch;
        return `${indent}${prefix}${text ?? ''}`;
      }

      const leadingWhitespace = line.match(/^\s*/)?.[0] ?? '';
      const leadingSpaces = line.match(/^ */)?.[0] ?? '';
      if (leadingWhitespace.includes('\t') || leadingSpaces.length > 3) {
        const strippedLine = line.replace(/^\s+/, '');
        return `${prefix}${strippedLine.replace(/^#{1,6}\s+/, '')}`;
      }

      return `${leadingSpaces}${prefix}${line.slice(leadingSpaces.length)}`;
    })
    .join('\n');

  return replaceRange(lineStart, lineEnd, insert, {
    from: lineStart,
    to: lineStart + insert.length
  });
};

const toggleOrderedList = (
  value: string,
  selection: EditorTextSelection
): MarkdownTextEdit => {
  const boundedSelection = getBoundedSelection(value, selection);
  const { lineStart, lineEnd } = getSelectedLineRange(value, boundedSelection);
  const segment = value.slice(lineStart, lineEnd);
  const lines = segment.split('\n');
  const shouldRemove = segment.length > 0 && lines.every((line) => line.length === 0 || /^\d+\.\s+/.test(line));
  const insert = lines
    .map((line, index) => {
      if (shouldRemove) return line.replace(/^\d+\.\s+/, '');
      return `${index + 1}. ${line}`;
    })
    .join('\n');

  return replaceRange(lineStart, lineEnd, insert, {
    from: lineStart,
    to: lineStart + insert.length
  });
};

const MARKDOWN_CENTER_FENCE = ':::center';
const MARKDOWN_DIRECTIVE_CLOSE_FENCE = ':::';

const getLineStarts = (value: string): number[] => {
  const starts = [0];
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === '\n') starts.push(index + 1);
  }
  return starts;
};

const getLineIndexAt = (lineStarts: number[], offset: number): number => {
  let index = 0;
  while (index + 1 < lineStarts.length && (lineStarts[index + 1] ?? Number.POSITIVE_INFINITY) <= offset) {
    index += 1;
  }
  return index;
};

const getTrimmedLine = (lines: string[], index: number): string => (lines[index] ?? '').trim();

const trimBlankLines = (lines: string[]): string[] => {
  let start = 0;
  let end = lines.length;
  while (start < end && getTrimmedLine(lines, start) === '') start += 1;
  while (end > start && getTrimmedLine(lines, end - 1) === '') end -= 1;
  return lines.slice(start, end);
};

const findCenterOpenLine = (lines: string[], fromIndex: number): number | null => {
  let index = fromIndex;
  while (index >= 0 && getTrimmedLine(lines, index) === '') index -= 1;
  return index >= 0 && getTrimmedLine(lines, index) === MARKDOWN_CENTER_FENCE ? index : null;
};

const findCenterCloseLine = (lines: string[], fromIndex: number): number | null => {
  let index = fromIndex;
  while (index < lines.length && getTrimmedLine(lines, index) === '') index += 1;
  return index < lines.length && getTrimmedLine(lines, index) === MARKDOWN_DIRECTIVE_CLOSE_FENCE
    ? index
    : null;
};

/**
 * 找当前选中行所属的 `:::center` 包裹范围：选中整块、只选中开/闭标签行、
 * 或光标落在块内（两侧隔空行）都算命中。
 */
const findCenterWrapper = (
  lines: string[],
  startLine: number,
  endLine: number
): { openLine: number; closeLine: number } | null => {
  if (
    getTrimmedLine(lines, startLine) === MARKDOWN_CENTER_FENCE
    && getTrimmedLine(lines, endLine) === MARKDOWN_DIRECTIVE_CLOSE_FENCE
  ) {
    return { openLine: startLine, closeLine: endLine };
  }

  if (getTrimmedLine(lines, startLine) === MARKDOWN_CENTER_FENCE) {
    const closeLine = findCenterCloseLine(lines, startLine + 1);
    if (closeLine !== null) return { openLine: startLine, closeLine };
  }

  if (getTrimmedLine(lines, endLine) === MARKDOWN_DIRECTIVE_CLOSE_FENCE) {
    const openLine = findCenterOpenLine(lines, endLine - 1);
    if (openLine !== null) return { openLine, closeLine: endLine };
  }

  const openLine = findCenterOpenLine(lines, startLine - 1);
  if (openLine === null) return null;
  const closeLine = findCenterCloseLine(lines, endLine + 1);
  return closeLine === null ? null : { openLine, closeLine };
};

const createLineWindowEdit = (
  value: string,
  lineStarts: number[],
  startLine: number,
  endLine: number,
  replacementLines: string[]
): MarkdownTextEdit => {
  const from = lineStarts[startLine] ?? 0;
  const nextLineStart = lineStarts[endLine + 1];
  const to = nextLineStart === undefined ? value.length : nextLineStart - 1;
  return replaceRange(from, to, replacementLines.join('\n'), { from, to });
};

const insertMarkdownCenterBlock = (
  value: string,
  selection: EditorTextSelection
): MarkdownTextEdit => {
  const boundedSelection = getBoundedSelection(value, selection);
  const block = buildMarkdownCenterText();
  const before = value.slice(0, boundedSelection.from);
  const after = value.slice(boundedSelection.to);
  const lead = getMarkdownBlockLead(before);
  const trail = getMarkdownBlockTrail(after);
  const insert = `${lead}${block}${trail}`;
  const placeholderOffset = insert.indexOf(MARKDOWN_CENTER_BODY_PLACEHOLDER);
  const placeholderStart = boundedSelection.from + placeholderOffset;

  return replaceRange(boundedSelection.from, boundedSelection.to, insert, {
    from: placeholderStart,
    to: placeholderStart + MARKDOWN_CENTER_BODY_PLACEHOLDER.length
  });
};

const toggleMarkdownCenterBlock = (
  value: string,
  selection: EditorTextSelection
): MarkdownTextEdit => {
  const boundedSelection = getBoundedSelection(value, selection);
  const lines = value.split('\n');
  const lineStarts = getLineStarts(value);
  const startLine = getLineIndexAt(lineStarts, boundedSelection.from);
  const endLine = getLineIndexAt(lineStarts, boundedSelection.to);
  const wrapper = findCenterWrapper(lines, startLine, endLine);

  if (wrapper) {
    const innerLines = trimBlankLines(lines.slice(wrapper.openLine + 1, wrapper.closeLine));
    const replacementLines = innerLines.length > 0 ? innerLines : [''];
    const edit = createLineWindowEdit(
      value,
      lineStarts,
      wrapper.openLine,
      wrapper.closeLine,
      replacementLines
    );
    const innerText = replacementLines.join('\n');
    return { ...edit, selection: { from: edit.from, to: edit.from + innerText.length } };
  }

  if (boundedSelection.from === boundedSelection.to) {
    return insertMarkdownCenterBlock(value, boundedSelection);
  }

  const contentLines = trimBlankLines(lines.slice(startLine, endLine + 1));
  if (contentLines.length === 0) {
    return insertMarkdownCenterBlock(value, boundedSelection);
  }

  const replacementLines = [MARKDOWN_CENTER_FENCE, ...contentLines, MARKDOWN_DIRECTIVE_CLOSE_FENCE];
  const edit = createLineWindowEdit(value, lineStarts, startLine, endLine, replacementLines);
  const contentStart = edit.from + MARKDOWN_CENTER_FENCE.length + 1;
  const contentText = contentLines.join('\n');
  return {
    ...edit,
    selection: { from: contentStart, to: contentStart + contentText.length }
  };
};

export const insertMarkdownText = (
  value: string,
  selection: EditorTextSelection,
  text: string
): MarkdownTextEdit => {
  const boundedSelection = getBoundedSelection(value, selection);
  const insert = normalizeMarkdownInsert(text);
  return replaceRange(boundedSelection.from, boundedSelection.to, insert, {
    from: boundedSelection.from + insert.length,
    to: boundedSelection.from + insert.length
  });
};

const getMarkdownBlockLead = (before: string): string => {
  if (before.length === 0 || before.endsWith('\n\n')) return '';
  return before.endsWith('\n') ? '\n' : '\n\n';
};

const getMarkdownBlockTrail = (after: string): string => {
  if (after.length === 0) return '\n';
  if (after.startsWith('\n\n')) return '';
  return after.startsWith('\n') ? '\n' : '\n\n';
};

const trimMarkdownBoundaryNewlines = (value: string): string =>
  value.replace(/^\n+|\n+$/g, '');

export const insertMarkdownBlock = (
  value: string,
  selection: EditorTextSelection,
  text: string
): MarkdownTextEdit => {
  const boundedSelection = getBoundedSelection(value, selection);
  const block = normalizeMarkdownInsert(text).trim();
  if (!block) return createNoopEdit(value, boundedSelection);

  const before = value.slice(0, boundedSelection.from);
  const after = value.slice(boundedSelection.to);
  const lead = getMarkdownBlockLead(before);
  const trail = getMarkdownBlockTrail(after);
  const insert = `${lead}${block}${trail}`;
  const cursor = boundedSelection.from + insert.length;

  return replaceRange(boundedSelection.from, boundedSelection.to, insert, {
    from: cursor,
    to: cursor
  });
};

const insertMarkdownDetailsBlock = (
  value: string,
  selection: EditorTextSelection
): MarkdownTextEdit => {
  const boundedSelection = getBoundedSelection(value, selection);
  const selected = boundedSelection.from === boundedSelection.to
    ? MARKDOWN_DETAILS_BODY_PLACEHOLDER
    : trimMarkdownBoundaryNewlines(
        normalizeMarkdownInsert(value.slice(boundedSelection.from, boundedSelection.to))
      );
  const block = buildMarkdownDetailsText(selected || MARKDOWN_DETAILS_BODY_PLACEHOLDER);
  const before = value.slice(0, boundedSelection.from);
  const after = value.slice(boundedSelection.to);
  const lead = getMarkdownBlockLead(before);
  const trail = getMarkdownBlockTrail(after);
  const insert = `${lead}${block}${trail}`;
  const summaryOffset = insert.indexOf(MARKDOWN_DETAILS_SUMMARY_PLACEHOLDER);
  const summaryStart = boundedSelection.from + summaryOffset;

  return replaceRange(boundedSelection.from, boundedSelection.to, insert, {
    from: summaryStart,
    to: summaryStart + MARKDOWN_DETAILS_SUMMARY_PLACEHOLDER.length
  });
};

export const replaceMarkdownText = (
  value: string,
  range: EditorTextSelection,
  text: string,
  placement?: 'inline' | 'block'
): MarkdownTextEdit => {
  if (placement === 'block') {
    return insertMarkdownBlock(value, range, text);
  }
  return insertMarkdownText(value, range, text);
};

export const applyMarkdownToolToText = (
  value: string,
  selection: EditorTextSelection,
  toolId: MarkdownToolId
): MarkdownTextEdit => {
  switch (toolId) {
    case 'bold':
      return wrapSelection(value, selection, '**', '**', 'text');
    case 'italic':
      return wrapSelection(value, selection, '*', '*', 'text');
    case 'strikethrough':
      return wrapSelection(value, selection, '~~', '~~', 'text');
    case 'code':
      return wrapSelection(value, selection, '`', '`', 'code');
    case 'quote':
      return toggleLinePrefix(value, selection, '> ');
    case 'link':
      return wrapSelection(value, selection, '[', '](url)', 'text');
    case 'image':
      return createNoopEdit(value, selection);
    case 'codeBlock':
      return wrapBlockSelection(value, selection, '```text\n', '\n```', 'code');
    case 'inlineMath':
      return wrapSelection(value, selection, '$$', '$$', 'x');
    case 'blockMath':
      return wrapBlockSelection(value, selection, '$$\n', '\n$$', 'x');
    case 'details':
      return insertMarkdownDetailsBlock(value, selection);
    case 'center':
      return toggleMarkdownCenterBlock(value, selection);
    case 'list':
      return toggleLinePrefix(value, selection, '- ');
    case 'orderedList':
      return toggleOrderedList(value, selection);
    case 'taskList':
      return toggleLinePrefix(value, selection, '- [ ] ');
    case 'table':
      return insertMarkdownText(value, selection, '\n| Column | Column |\n| --- | --- |\n| Cell | Cell |\n');
  }
};

export const applyMarkdownToolbarCommandToText = (
  value: string,
  selection: EditorTextSelection,
  command: MarkdownToolbarCommand
): MarkdownTextEdit => {
  if (command.kind === 'replace') {
    return replaceMarkdownText(
      value,
      { from: command.from, to: command.to },
      command.text,
      command.placement
    );
  }
  if (command.kind === 'insert') {
    if (command.placement === 'block') {
      return insertMarkdownBlock(value, selection, command.text);
    }
    return insertMarkdownText(value, selection, command.text);
  }
  if (command.kind === 'heading') {
    return setHeadingLevel(value, selection, command.level);
  }
  if (command.kind === 'callout') {
    return insertMarkdownText(value, selection, buildMarkdownCalloutText(command.calloutType));
  }
  return applyMarkdownToolToText(value, selection, command.toolId);
};
