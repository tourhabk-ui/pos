/**
 * Файл подтверждения OpenAI ChatGPT Business Hub отдаётся как есть (08.12).
 *
 * OpenAI подтверждает права на vedarai.ru, читая https://vedarai.ru/<имя>.html:
 * код 200 и ровно те байты, что в выданном файле. Файл лежит в public/, Next
 * отдаёт его статикой. Ломают его правка содержимого, редирект или rewrite
 * раньше файла и Disallow в robots.txt — всё это судится здесь, как и для
 * файла Google (tests/unit/google-site-verification.test.ts).
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'user-agent': 'OAI-SearchBot' }) }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [] })) } }));

const NAME = 'openai-business-profile-50e3877e9f728f0027b482eb1b80580553d6fa1359f4287be74d33fd10c645f2.html';
const PATH = `/${NAME}`;
const SHA256 = '1e2c84bb00772f34a784367d67e8ac917ad174134c3b328bb11932b523e5e9b0';

const { match } = require('next/dist/compiled/path-to-regexp') as {
  match: (src: string) => (path: string) => unknown;
};
const config = require(join(process.cwd(), 'next.config.js')) as {
  redirects: () => Promise<Array<{ source: string; has?: unknown[] }>>;
  rewrites: () => Promise<{ beforeFiles?: Array<{ source: string; has?: unknown[] }> }>;
};

describe('файл подтверждения OpenAI Business Hub', () => {
  it('лежит в public/ байт в байт, как его выдал кабинет', () => {
    const body = readFileSync(join(process.cwd(), 'public', NAME));
    expect(body.length).toBe(267);
    expect(createHash('sha256').update(body).digest('hex')).toBe(SHA256);
  });

  it('ни редирект, ни rewrite до файла не перехватывают адрес на vedarai.ru', async () => {
    const unconditional = (rules: Array<{ source: string; has?: unknown[] }>) =>
      rules.filter((r) => !r.has || r.has.length === 0);
    const redirects = unconditional(await config.redirects());
    const before = unconditional((await config.rewrites()).beforeFiles ?? []);
    expect(redirects.length).toBeGreaterThan(0);
    for (const r of [...redirects, ...before]) {
      expect(match(r.source)(PATH), r.source).toBe(false);
    }
  });

  it('robots.txt не закрывает адрес ни одной группе', async () => {
    const { default: robots } = await import('@/lib/seo/robots-txt');
    const out = await robots();
    const rules = Array.isArray(out.rules) ? out.rules : [out.rules];
    const list = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      for (const d of list(rule.disallow)) {
        if (d === '') continue;
        const re = new RegExp('^' + d.replace(/\$$/, '').split('*')
          .map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*'));
        expect(re.test(PATH), `${String(rule.userAgent)}: ${d}`).toBe(false);
      }
    }
  });
});
