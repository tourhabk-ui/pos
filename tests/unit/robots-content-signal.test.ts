/**
 * /robots.txt: директива Content-Signal (аудит isitagentready.com 26.12).
 *
 * Файл отдаёт app/robots.txt/route.ts вместо прежнего app/robots.ts, потому
 * что MetadataRoute.Robots не умеет произвольных директив. Судится вызовом
 * обработчика: в ответе есть «Content-Signal: search=yes, ai-input=yes»
 * внутри группы «User-agent: *», а всё остальное — прежние правила байт в
 * байт (снимок боевого /robots.txt от 26.12, tests/fixtures).
 */
import { describe, it, expect, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [] })) } }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'user-agent': 'GPTBot' }) }));

const { GET } = await import('@/app/robots.txt/route');
const { CONTENT_SIGNAL } = await import('@/lib/seo/robots-txt');
const { pool } = await import('@/lib/db-pool');

const ROOT = process.cwd();
const BASELINE = readFileSync(join(ROOT, 'tests/fixtures/robots-txt-before-content-signal.txt'), 'utf-8');
const SIGNAL = 'Content-Signal: search=yes, ai-input=yes';

async function body(): Promise<string> {
  const res = await GET();
  expect(res.status).toBe(200);
  return res.text();
}

describe('robots.txt: Content-Signal', () => {
  it('отдаёт Content-Signal: search=yes, ai-input=yes', async () => {
    expect(CONTENT_SIGNAL).toBe(SIGNAL);
    const text = await body();
    expect(text.split('\n')).toContain(SIGNAL);
  });

  it('строка стоит внутри группы User-agent: * и только там', async () => {
    const lines = (await body()).split('\n');
    const at = lines.map((l, i) => (l.startsWith('Content-Signal:') ? i : -1)).filter((i) => i >= 0);
    expect(at).toHaveLength(1);
    // Группа строки — ближайший User-agent выше; группа кончается пустой строкой.
    const before = lines.slice(0, at[0]);
    const groupStart = before.map((l) => l.startsWith('User-Agent:')).lastIndexOf(true);
    expect(lines[groupStart]).toBe('User-Agent: *');
    expect(before.slice(groupStart)).not.toContain('');
    const nextGroup = lines.findIndex((l, i) => i > groupStart && l.startsWith('User-Agent:'));
    expect(at[0]).toBeLessThan(nextGroup);
  });

  it('все прежние правила, Host и Sitemap сохранены байт в байт', async () => {
    const text = await body();
    expect(text.replace(SIGNAL + '\n', '')).toBe(BASELINE);
    expect(BASELINE).not.toContain('Content-Signal');
    expect(text).toMatch(/\nHost: vedarai\.ru\nSitemap: https:\/\/vedarai\.ru\/sitemap\.xml\n$/);
  });

  it('заголовки: text/plain; charset=utf-8 и прежний Cache-Control', async () => {
    const res = await GET();
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('public, max-age=0, must-revalidate');
  });

  it('перепись краулеров по-прежнему считает визит к /robots.txt', async () => {
    vi.mocked(pool.query).mockClear();
    await GET();
    expect(pool.query).toHaveBeenCalledTimes(1);
    const [, params] = vi.mocked(pool.query).mock.calls[0] as unknown as [string, unknown[]];
    expect(params[0]).toBe('/robots.txt');
  });

  it('прежнего app/robots.ts нет — иначе Next увидел бы два /robots.txt', () => {
    expect(existsSync(join(ROOT, 'app/robots.ts'))).toBe(false);
    expect(existsSync(join(ROOT, 'app/robots.txt/route.ts'))).toBe(true);
  });
});
