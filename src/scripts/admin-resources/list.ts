import {
  MEDIA_FILE_ICON_PATHS,
  formatSize,
  resolveMediaFileVisual,
  type MediaFileIcon
} from '../../lib/admin-console/media-file-visual';
import { REFERENCE_LABELS, getCollectionLabel } from './format';
import type { ResourcesRuntime } from './runtime';
import type { ListResult, MediaItem } from './types';

const SVG_NS = 'http://www.w3.org/2000/svg';

const getStatusBadge = (item: MediaItem): HTMLElement => {
  const badge = document.createElement('span');
  badge.className = `resources-badge${item.referenceStatus === 'referenced' ? ' resources-badge--ok' : item.referenceStatus === 'orphan' ? ' resources-badge--warn' : ''}`;
  badge.textContent = item.referenceStatus === 'referenced'
    ? `引用 ${item.referenceCount}`
    : REFERENCE_LABELS[item.referenceStatus];
  return badge;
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
  className: string
): HTMLInputElement => {
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.className = className;
  checkbox.checked = runtime.model.selectedPaths.has(item.path);
  checkbox.setAttribute('aria-label', `选择 ${item.fileName}`);
  checkbox.addEventListener('change', () => {
    if (checkbox.checked) runtime.model.selectedPaths.add(item.path);
    else runtime.model.selectedPaths.delete(item.path);
    runtime.updateSelection();
  });
  return checkbox;
};

const renderGridCard = (runtime: ResourcesRuntime, item: MediaItem): HTMLElement => {
  const card = document.createElement('article');
  card.className = 'resources-card';
  card.dataset.path = item.path;
  card.dataset.selected = String(runtime.model.selectedPaths.has(item.path));
  const checkbox = createSelectionCheckbox(runtime, item, 'resources-card__select');
  checkbox.addEventListener('click', (event) => event.stopPropagation());
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'resources-card__open';
  open.addEventListener('click', () => runtime.openDetail(item));
  open.append(createResourceThumb(item, 'resources-card__preview'));
  const body = document.createElement('div');
  body.className = 'resources-card__body';
  const title = document.createElement('span');
  title.className = 'resources-card__title';
  title.textContent = item.fileName;
  const meta = document.createElement('span');
  meta.className = 'resources-card__meta';
  meta.append(getStatusBadge(item));
  const version = document.createElement('span');
  version.textContent = item.versionLabel;
  meta.append(version);
  body.append(title, meta);
  open.append(body);
  card.append(checkbox, open);
  return card;
};

const renderListRow = (runtime: ResourcesRuntime, item: MediaItem): HTMLElement => {
  const row = document.createElement('article');
  row.className = 'resources-row';
  row.dataset.path = item.path;
  row.dataset.selected = String(runtime.model.selectedPaths.has(item.path));
  const checkbox = createSelectionCheckbox(runtime, item, 'resources-row__select');
  const thumb = createResourceThumb(item, 'resources-row__thumb');
  const main = document.createElement('div');
  main.className = 'resources-row__main';
  const title = document.createElement('div');
  title.className = 'resources-row__title';
  title.textContent = item.fileName;
  const owner = document.createElement('div');
  owner.className = 'resources-row__owner';
  owner.textContent = `${getCollectionLabel(item.collection)} / ${item.versionGroupLabel} / ${item.versionLabel} / ${item.directory || '根目录'}`;
  main.append(title, owner);
  const meta = document.createElement('div');
  meta.className = 'resources-row__meta';
  meta.append(getStatusBadge(item));
  const size = document.createElement('span');
  size.textContent = formatSize(item.size);
  meta.append(size);
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'admin-btn admin-btn--tool admin-btn--compact';
  open.textContent = '详情';
  open.addEventListener('click', () => runtime.openDetail(item));
  row.append(checkbox, thumb, main, meta, open);
  row.addEventListener('click', (event) => {
    if ((event.target as HTMLElement).closest('input,button')) return;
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
