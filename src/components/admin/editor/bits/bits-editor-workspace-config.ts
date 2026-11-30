import type { AdminBitsEditorValues } from '../../../../lib/admin-console/content-editor-payload';
import { getEditableBitsImageRows, serializeBitsImageRows } from './bits-image-rows';

/** 信息弹窗可编辑的 dynamic 字段（标题/摘要/草稿/作者）。 */
export const BITS_INFO_FIELD_PATHS = [
  'title',
  'description',
  'draft',
  'authorName',
  'authorAvatar'
] as const satisfies readonly (keyof AdminBitsEditorValues)[];

export type BitsInfoFieldPath = (typeof BITS_INFO_FIELD_PATHS)[number];

export const isBitsInfoFieldPath = (path: string): path is BitsInfoFieldPath =>
  BITS_INFO_FIELD_PATHS.includes(path as BitsInfoFieldPath);

export const getBitsInfoValues = (
  values: AdminBitsEditorValues
): Pick<AdminBitsEditorValues, BitsInfoFieldPath> => ({
  title: values.title,
  description: values.description,
  draft: values.draft,
  authorName: values.authorName,
  authorAvatar: values.authorAvatar
});

/** 图片行文本规范化：读写前都按同一份序列化结果对齐。 */
export const normalizeBitsValues = (values: AdminBitsEditorValues): AdminBitsEditorValues => {
  const rows = getEditableBitsImageRows(values.imagesText);
  return {
    ...values,
    imagesText: serializeBitsImageRows(rows)
  };
};

export const createBitsInitialSnapshot = (input: {
  revision: string;
  initialFrontmatter: AdminBitsEditorValues;
  initialBody: string;
  normalizeBody: (value: string) => string;
  cloneValues: (values: AdminBitsEditorValues) => AdminBitsEditorValues;
}) => {
  const frontmatter = normalizeBitsValues(input.cloneValues(input.initialFrontmatter));
  return {
    revision: input.revision,
    frontmatter,
    body: input.normalizeBody(input.initialBody),
    imageRows: getEditableBitsImageRows(frontmatter.imagesText)
  };
};
