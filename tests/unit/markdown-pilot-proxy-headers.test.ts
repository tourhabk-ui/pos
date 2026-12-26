/**
 * Прокси start.js и пилот Accept: text/markdown (26.12.2026).
 *
 * Next перезаписывает Vary страницы после middleware, а Link canonical из
 * route handler не встаёт поверх Link из next.config. Прокси — последнее
 * место перед клиентом, и он доклеивает Accept к Vary на четырёх пилотных
 * путях и canonical к markdown-ответу.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { MARKDOWN_PILOT_PATHS } from '@/lib/seo/markdown-negotiation';

const src = readFileSync(join(process.cwd(), 'start.js'), 'utf8');
const block = src.match(/\/\/ <markdownPilotHeaders>([\s\S]*?)\/\/ <\/markdownPilotHeaders>/);

type H = Record<string, string | string[] | undefined>;
const fns = new Function(`${block?.[1] ?? ''}; return { markdownPilotHeaders, dedupeVary, MARKDOWN_PILOT_PATHS };`)() as {
  markdownPilotHeaders: (url: string, h: H) => H;
  dedupeVary: (v: unknown) => string;
  MARKDOWN_PILOT_PATHS: Set<string>;
};

const HTML_VARY = 'rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch, Accept-Encoding';

describe('start.js: заголовки пилота markdown', () => {
  it('блок лежит между маркерами, список путей совпадает с lib/seo/markdown-negotiation', () => {
    expect(block).not.toBeNull();
    expect([...fns.MARKDOWN_PILOT_PATHS].sort()).toEqual([...MARKDOWN_PILOT_PATHS].sort());
  });

  it('обе ветки ответа прокси (gzip и без) пропускают заголовки через markdownPilotHeaders', () => {
    expect(src.match(/markdownPilotHeaders\(req\.url, r\.headers\)/g)?.length).toBe(2);
  });

  it.each([...MARKDOWN_PILOT_PATHS])('HTML %s получает Accept в Vary', (p) => {
    const out = fns.markdownPilotHeaders(p, { 'content-type': 'text/html; charset=utf-8', vary: HTML_VARY });
    expect(out.vary).toBe(`${HTML_VARY}, Accept`);
  });

  it('query не мешает узнать пилотный путь', () => {
    const out = fns.markdownPilotHeaders('/fish?utm_source=x', { vary: HTML_VARY });
    expect(String(out.vary)).toContain('Accept');
  });

  it('повторный Accept не дублируется, регистр не важен', () => {
    const out = fns.markdownPilotHeaders('/fish', { vary: `${HTML_VARY}, accept` });
    expect(String(out.vary).toLowerCase().split(',').filter((s) => s.trim() === 'accept')).toHaveLength(1);
  });

  it('markdown-ответ: один Vary со всеми ключами и Link canonical рядом с llms.txt', () => {
    const out = fns.markdownPilotHeaders('/fish/forel', {
      'content-type': 'text/markdown; charset=utf-8',
      vary: ['rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch', `${HTML_VARY}, Accept`],
      link: '</llms.txt>; rel="llms"; type="text/plain"',
    });
    expect(out.vary).toBe(`${HTML_VARY}, Accept`);
    expect(out.link).toEqual([
      '</llms.txt>; rel="llms"; type="text/plain"',
      '<https://vedarai.ru/fish/forel>; rel="canonical"',
    ]);
  });

  it('HTML-ответу canonical не добавляется', () => {
    const out = fns.markdownPilotHeaders('/fish', { 'content-type': 'text/html; charset=utf-8', link: '</llms.txt>; rel="llms"; type="text/plain"' });
    expect(out.link).toBe('</llms.txt>; rel="llms"; type="text/plain"');
  });

  it('другие пути не трогаются', () => {
    const h = { 'content-type': 'text/html', vary: HTML_VARY };
    expect(fns.markdownPilotHeaders('/fish/chavycha', h)).toBe(h);
    expect(fns.markdownPilotHeaders('/catalog', h)).toBe(h);
  });

  it('dedupeVary убирает повтор Accept-Encoding после gzip', () => {
    expect(fns.dedupeVary(`${HTML_VARY}, Accept, Accept-Encoding`)).toBe(`${HTML_VARY}, Accept`);
  });
});
