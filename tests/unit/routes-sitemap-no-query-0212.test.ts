/**
 * Карта сайта не предлагает фильтры и пагинацию /routes (Сыщик, 02.12).
 * Голый /routes в карте остаётся. Сборщики читаем как исходник: в runtime
 * URL с ?page= и activity_type появляться не должны.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('sitemap не содержит варианты /routes с query', () => {
  it('сборщики не клеят ?page= и фильтры к /routes', () => {
    const entries = read('lib/seo/sitemap-entries.ts');
    const catalog = read('lib/routes/catalog-sitemap.ts');
    expect(entries).toMatch(/\$\{BASE\}\/routes/);
    expect(entries).not.toMatch(/\/routes\?page=/);
    expect(entries).not.toMatch(/activity_type=/);
    expect(catalog).not.toMatch(/\?page=/);
    expect(catalog).not.toMatch(/activity_type=/);
    expect(catalog).not.toMatch(/location_type=/);
  });
});
