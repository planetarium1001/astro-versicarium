// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { localizeArticleDateTimes } from '../src/scripts/article-dates';
import { getTimeZoneShortName } from '../src/lib/display-date';

/**
 * `data-site-timezone` 承载的是「条目生效时区」：条目写了 frontmatter `timezone` 就是它，
 * 否则是站点时区。客户端不做换算，只在访客时区与生效时区不同时补时区短名。
 */
const ENTRY_TIME_ZONE = 'Asia/Shanghai';
const ISO = '2026-07-15T02:30:00.000Z'; // 上海 10:30 / 东京 11:30 / 洛杉矶 7 月 14 日 19:30

type RenderOptions = {
  dateKind?: 'date' | 'datetime';
  timeZone?: string;
  iso?: string;
  text?: string;
  label?: string;
  offset?: string;
};

const renderTime = ({
  dateKind = 'datetime',
  timeZone = ENTRY_TIME_ZONE,
  iso = ISO,
  text = '发布于：2026-07-15 10:30',
  label = '发布于：',
  offset = 'UTC+8'
}: RenderOptions = {}): HTMLTimeElement => {
  document.body.innerHTML = `
    <time
      datetime="${iso}"
      data-site-timezone="${timeZone}"
      data-date-kind="${dateKind}"
      data-date-label="${label}"
      data-site-offset="${offset}"
    >${text}</time>
  `;
  const element = document.querySelector<HTMLTimeElement>('time');
  if (!element) throw new Error('time element missing');
  return element;
};

describe('article-dates 客户端时区后缀', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('访客时区与条目时区一致时不追加时区后缀', () => {
    const element = renderTime();

    localizeArticleDateTimes({ visitorTimeZone: ENTRY_TIME_ZONE });

    expect(element.textContent).toBe('发布于：2026-07-15 10:30');
    expect(element.textContent).not.toContain('CST');
  });

  it('访客时区不同时保持条目时区时间，只追加时区短名 CST', () => {
    const element = renderTime();

    localizeArticleDateTimes({ visitorTimeZone: 'UTC' });

    // 不按访客时区换算：仍是上海的 10:30，只是补上 CST。
    expect(element.textContent).toBe('发布于：2026-07-15 10:30 CST');
    expect(element.title).toBe('UTC+8（Asia/Shanghai）');
  });

  it('重复执行不会叠加后缀', () => {
    const element = renderTime();

    localizeArticleDateTimes({ visitorTimeZone: 'UTC' });
    localizeArticleDateTimes({ visitorTimeZone: 'UTC' });

    expect(element.textContent).toBe('发布于：2026-07-15 10:30 CST');
  });

  it('只处理 data-date-kind="datetime" 的元素', () => {
    const element = renderTime({ dateKind: 'date' });

    localizeArticleDateTimes({ visitorTimeZone: 'UTC' });

    expect(element.textContent).toBe('发布于：2026-07-15 10:30');
  });

  it('条目时区是东京时按东京墙上时间补 UTC+9', () => {
    const element = renderTime({
      timeZone: 'Asia/Tokyo',
      text: '发布于：2026-07-15 11:30',
      offset: 'UTC+9'
    });

    localizeArticleDateTimes({ visitorTimeZone: 'UTC' });

    expect(element.textContent).toBe('发布于：2026-07-15 11:30 UTC+9');
    expect(element.title).toBe('UTC+9（Asia/Tokyo）');
  });

  it('访客时区等于条目时区（东京）时不追加后缀', () => {
    const element = renderTime({
      timeZone: 'Asia/Tokyo',
      text: '发布于：2026-07-15 11:30',
      offset: 'UTC+9'
    });

    localizeArticleDateTimes({ visitorTimeZone: 'Asia/Tokyo' });

    expect(element.textContent).toBe('发布于：2026-07-15 11:30');
  });

  it('条目时区是洛杉矶时按洛杉矶墙上时间补时区短名', () => {
    const element = renderTime({
      timeZone: 'America/Los_Angeles',
      text: '发布于：2026-07-14 19:30',
      offset: 'UTC-7'
    });

    localizeArticleDateTimes({ visitorTimeZone: 'UTC' });

    // 短名由条目时区决定（美国西岸 7 月是 PDT；不同 ICU 缩写形态可能不同，故按同一 helper 取期望）。
    const suffix = getTimeZoneShortName('America/Los_Angeles', new Date(ISO));
    expect(element.textContent).toBe(`发布于：2026-07-14 19:30 ${suffix}`);
    expect(suffix).not.toBe('CST');
    expect(element.title).toBe('UTC-7（America/Los_Angeles）');
  });
});
