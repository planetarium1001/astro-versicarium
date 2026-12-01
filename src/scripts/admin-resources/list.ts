import {
  MEDIA_FILE_ICON_PATHS,
  formatSize,
  resolveMediaFileVisual,
  type MediaFileIcon
} from '../../lib/admin-console/media-file-visual';
import { REFERENCE_LABELS, getCollectionLabel, getReferenceTone } from './format';
import type { ResourcesRuntime } from './runtime';
import type { ListResult, MediaItem } from './types';

const SVG_NS = 'http://www.w3.org/2000/svg';

const getStatusBadge = (item: MediaItem): HTMLElement => {
  const badge = document.createElement('span');
  badge.className = 'admin-badge';
  badge.dataset.tone = getReferenceTone(item.referenceStatus);
  badge.textContent = item.referenceStatus === 'referenced'
    ? `引用 ${item.referenceCount}`
    : REFERENCE_LABELS[item.referenceStatus];
  return badge;
};

/** 资源归属的一句话描述：内容区 / 版本组或条目 / 目录。 */
const getOwnerLabel = (item: MediaItem): string => {
  const parts = [getCollectionLabel(item.collection)];
  if (item.hasVersionGroup) {
    parts.push(item.versionGroupLabel || item.versionGroup);
    parts.push(item.versionLabel || item.version);
  } else {
    parts.push(item.entryLabel || item.entryId);
  }
  if (item.directory) parts.push(item.directory);
  return parts.filter(Boolean).join(' · ');
};

const createFileIcon = (icon: MediaFileIcon): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('resources-file-visual__icon');
  for (const pathData of MEDIA_FILE_ICON_PATHS[icon]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', pathData);
    svg.append(path);
  }
  return svg;
};

const createFileVisual = (fileName: string): HTMLElement => {
  const visual = resolveMediaFileVisual(fileName);
  const root = document.createElement('div');
  root.className = 'resources-file-visual';
  root.dataset.tone = visual.tone;
  root.setAttribute('aria-hidden', 'true');
  const page = document.createElement('span');
  page.className = 'resources-file-visual__page';
  page.append(createFileIcon(visual.icon));
  const label = document.createElement('span');
  label.className = 'resources-file-visual__label';
  label.textContent = visual.label;
  root.append(page, label);
  return root;
};

export const createResourceThumb = (item: MediaItem, className: string): HTMLElement => {
  const wrapper = document.createElement('div');
  wrapper.className = className;
  wrapper.dataset.kind = item.kind;
  if (item.previewSrc) {
    const image = document.createElement('img');
    image.src = item.previewSrc;
    image.alt = '';
    image.loading = 'lazy';
    image.addEventListener('error', () => image.remove());
    wrapper.append(image);
  } else {
    wrapper.append(createFileVisual(item.fileName));
  }
  return wrapper;
};

/** 批量选择栏与卡片/行的勾选态同步。 */
export const updateResourceSelection = (runtime: ResourcesRuntime): void => {
  const { selectionEl, selectedCountEl, resultsEl } = runtime.elements;
  const { selectedPaths } = runtime.model;
  selectionEl.hidden = selectedPaths.size === 0;
  selectedCountEl.textContent = `已选 ${selectedPaths.size} 项`;
  resultsEl.querySelectorAll<HTMLElement>('[data-path]').forEach((element) => {
    element.dataset.selected = String(selectedPaths.has(element.dataset.path ?? ''));
    const checkbox = element.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (checkbox) checkbox.checked = selectedPaths.has(element.dataset.path ?? '');
  });
};

const createSelectionCheckbox = (
  runtime: ResourcesRuntime,
  item: MediaItem,
  inputClassName: string,
  wrapClassName: string
): HTMLElement => {
  const wrap = document.createElement('label');
  wrap.className = wrapClassName;
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.className = inputClassName;
  checkbox.checked = runtime.model.selectedPaths.has(item.path);
  // 同名文件（如两个 og-default.png）必须能区分：可访问名带完整 path。
  checkbox.setAttribute('aria-label', `选择 ${item.path}`);
  checkbox.addEventListener('click', (event) => event.stopPropagation());
  checkbox.addEventListener('change', () => {
    if (checkbox.checked) runtime.model.selectedPaths.add(item.path);
    else runtime.model.selectedPaths.delete(item.path);
    runtime.updateSelection();
  });
  wrap.append(checkbox);
  return wrap;
};

const renderGridCard = (runtime: ResourcesRuntime, item: MediaItem): HTMLElement => {
  const card = document.createElement('article');
  card.className = 'resources-card';
  card.dataset.path = item.path;
  card.dataset.selected = String(runtime.model.selectedPaths.has(item.path));

  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'resources-card__open';
  open.setAttribute('aria-label', `查看 ${item.path} 详情`);
  open.addEventListener('click', () => runtime.openDetail(item));
  open.append(createResourceThumb(item, 'resources-card__preview'));

  const body = document.createElement('div');
  body.className = 'resources-card__body';
  const title = document.createElement('span');
  title.className = 'resources-card__title';
  title.textContent = item.fileName;
  title.title = item.fileName;
  const meta = document.createElement('span');
  meta.className = 'resources-card__meta';
  meta.append(getStatusBadge(item));
  const owner = document.createElement('span');
  owner.className = 'resources-card__owner';
  owner.textContent = getOwnerLabel(item);
  meta.append(owner);
  body.append(title, meta);
  open.append(body);

  card.append(
    createSelectionCheckbox(runtime, item, 'resources-card__select', 'resources-card__select-wrap'),
    open
  );
  return card;
};

const renderListRow = (runtime: ResourcesRuntime, item: MediaItem): HTMLElement => {
  const row = document.createElement('article');
  row.className = 'resources-row';
  row.dataset.path = item.path;
  row.dataset.selected = String(runtime.model.selectedPaths.has(item.path));

  const main = document.createElement('div');
  main.className = 'resources-row__main';
  const title = document.createElement('div');
  title.className = 'resources-row__title';
  title.textContent = item.fileName;
  title.title = item.fileName;
  const owner = document.createElement('div');
  owner.className = 'resources-row__owner';
  owner.textContent = getOwnerLabel(item);
  main.append(title, owner);

  const meta = document.createElement('div');
  meta.className = 'resources-row__meta';
  meta.append(getStatusBadge(item));
  const size = document.createElement('span');
  size.textContent = formatSize(item.size);
  meta.append(size);

  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'resources-row__open';
  open.textContent = '详情';
  open.setAttribute('aria-label', `查看 ${item.path} 详情`);
  open.addEventListener('click', () => runtime.openDetail(item));

  row.append(
    createSelectionCheckbox(runtime, item, 'resources-row__select', 'resources-row__select-wrap'),
    createResourceThumb(item, 'resources-row__thumb'),
    main,
    meta,
    open
  );
  row.addEventListener('click', (event) => {
    if ((event.target as HTMLElement).closest('input,button,label')) return;
    runtime.openDetail(item);
  });
  return row;
};

export const renderResourceItems = (runtime: ResourcesRuntime, result: ListResult): void => {
  const { resultsEl, emptyEl } = runtime.elements;
  resultsEl.replaceChildren();
  resultsEl.dataset.view = runtime.model.state.view;
  if (result.items.length === 0) {
    resultsEl.hidden = true;
    emptyEl.hidden = false;
    return;
  }
  resultsEl.hidden = false;
  emptyEl.hidden = true;

  for (const item of result.items) {
    resultsEl.append(runtime.model.state.view === 'grid'
      ? renderGridCard(runtime, item)
      : renderListRow(runtime, item));
  }
};
