/**
 * Разбиение /llms.txt (19.12): полный манифест вырос до ~99 КБ, а часть
 * ИИ-ботов читает только первые 64 КБ. /llms.txt — компактный (≤ 65536 байт
 * UTF-8) со ссылкой на /llms-full.txt, /llms-full.txt — полный.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const many = (n: number, f: (i: number) => Record<string, unknown>) => Array.from({ length: n }, (_, i) => f(i));
// Тяжёлая база: сотни мест и туров, чтобы полный файл заведомо был > 64 КБ.
vi.mock('@/lib/db-pool', () => ({
  pool: {
    query: vi.fn().mockImplementation(async (sql: string) => {
      if (/FROM places/.test(sql)) {
        return { rows: many(500, (i) => ({ ref: `place-${i}`, title: `Место номер ${i} с длинным названием`, location_type: ['volcano', 'lake', 'hot_spring', 'museum'][i % 4] })) };
      }
      if (/FROM operator_tours/.test(sql)) {
        return { rows: many(400, (i) => ({ id: `t${i}`, slug: `tour-${i}`, title: `Тур по Камчатке номер ${i} — вулканы, океан и горячие источники`, base_price: '10000', price_unit: null, season_start: null, season_end: null, activity_type: 'hiking', operator_name: 'Оператор', operator_verified: true, nearest_free_date: null, any_day_open: false })) };
      }
      return { rows: [] };
    }),
  },
}));

import { GET as compactGet } from '@/app/llms.txt/route';
import { GET as fullGet } from '@/app/llms-full.txt/route';
import { LLMS_TXT_MAX_BYTES, compactLlms, utf8Bytes } from '@/lib/mcp/llms-compact';
import robots from '@/lib/seo/robots-txt';

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));

describe('/llms.txt ≤ 64 КБ и /llms-full.txt', () => {
  it('/llms.txt компактный: ≤ 65536 байт UTF-8 и ссылка на /llms-full.txt', async () => {
    const res = await compactGet();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    const text = await res.text();
    expect(utf8Bytes(text)).toBeLessThanOrEqual(LLMS_TXT_MAX_BYTES);
    expect(text).toContain('https://vedarai.ru/llms-full.txt');
    expect(text.startsWith('# Ведар Камчатка')).toBe(true);
    for (const h of ['## Живые данные', '## Для AI-агентов: MCP-сервер', '## Основные страницы', '## Актуальные туры операторов', '## Полная версия']) {
      expect(text).toContain(h);
    }
    expect(text).toContain('https://vedarai.ru/api/mcp');
  });

  it('/llms-full.txt: 200, text/plain; charset=utf-8, кэш, все разделы и весь каталог', async () => {
    const res = await fullGet();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(res.headers.get('cache-control')).toMatch(/max-age=86400/);
    const text = await res.text();
    expect(utf8Bytes(text)).toBeGreaterThan(LLMS_TXT_MAX_BYTES);
    for (const h of ['## Живые данные', '## Для AI-агентов: MCP-сервер', '## Актуальные туры операторов', '## 中文说明', '## For AI agents (English summary)', '## Вулканы', '## Контакт и API']) {
      expect(text).toContain(h);
    }
    expect(text).toContain('/catalog/tours/tour-399');
  });

  it('гарантия ≤ 64 КБ при любом росте полного файла', () => {
    const huge = `# Ведар\n\n## Огромный раздел\n\n${'- [x](https://vedarai.ru/x) строка\n'.repeat(20000)}`;
    const out = compactLlms(huge, 'https://vedarai.ru');
    expect(utf8Bytes(out)).toBeLessThanOrEqual(LLMS_TXT_MAX_BYTES);
    expect(out).toContain('https://vedarai.ru/llms-full.txt');
  });

  it('robots.txt открывает /llms-full.txt агентам', async () => {
    const r = await robots();
    const rules = Array.isArray(r.rules) ? r.rules : [r.rules];
    expect(rules.every((g) => [g.allow].flat().includes('/llms-full.txt'))).toBe(true);
  });

  it('в новых файлах нет пустых catch', () => {
    for (const f of ['app/llms.txt/route.ts', 'app/llms-full.txt/route.ts', 'lib/mcp/llms-compact.ts']) {
      expect(readFileSync(join(process.cwd(), f), 'utf8')).not.toMatch(/catch\s*(\([^)]*\))?\s*\{\s*\}/);
    }
  });
});
