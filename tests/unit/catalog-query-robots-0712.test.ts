/**
 * Временный noindex, follow у /catalog с query (07.12): сервер списка не
 * читает searchParams, поэтому фильтр по виду в первом HTML не отличается
 * от голого каталога. Заголовок ставит middleware, страница searchParams
 * не ждёт.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CATALOG_QUERY_ROBOTS, catalogQueryRobotsTag } from '@/lib/seo/catalog-query-robots';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');

describe('catalogQueryRobotsTag', () => {
  it('голый /catalog индексируется', () => {
    expect(catalogQueryRobotsTag('/catalog', new URLSearchParams())).toBeNull();
    expect(catalogQueryRobotsTag('/catalog/', new URLSearchParams(''))).toBeNull();
  });

  it('любой query на /catalog — noindex, follow (не только activity_type)', () => {
    expect(catalogQueryRobotsTag('/catalog', new URLSearchParams('activity_type=fishing'))).toBe(CATALOG_QUERY_ROBOTS);
    expect(catalogQueryRobotsTag('/catalog/', new URLSearchParams('activity_type=helicopter'))).toBe('noindex, follow');
    expect(catalogQueryRobotsTag('/catalog', new URLSearchParams('sort=price'))).toBe(CATALOG_QUERY_ROBOTS);
    expect(catalogQueryRobotsTag('/catalog', new URLSearchParams('utm_source=home'))).toBe(CATALOG_QUERY_ROBOTS);
  });

  it('карточки туров и чужие пути не закрывает, даже с query', () => {
    const q = new URLSearchParams('activity_type=fishing');
    expect(catalogQueryRobotsTag('/catalog/tours/winter-fishing', q)).toBeNull();
    expect(catalogQueryRobotsTag('/zh/catalog', q)).toBeNull();
    expect(catalogQueryRobotsTag('/catalogs', q)).toBeNull();
    expect(catalogQueryRobotsTag('/', q)).toBeNull();
  });
});

describe('ставится заголовком middleware, не страницей', () => {
  const mw = read('middleware.ts');
  const page = code(read('app/catalog/(list)/page.tsx'));

  it('матчер пускает /catalog, карточки туров — нет', () => {
    expect(mw).toMatch(/'\/catalog'/);
    expect(mw).not.toMatch(/'\/catalog\/:path\*'/);
  });

  it('ранний выход ставит X-Robots-Tag из catalogQueryRobotsTag и не зовёт applySecurityHeaders', () => {
    const start = mw.indexOf("if (pathname === '/catalog'");
    const lang = mw.indexOf('Языковые разделы');
    expect(start).toBeGreaterThan(0);
    expect(start).toBeLessThan(lang);
    const block = mw.slice(start, lang);
    expect(block).toMatch(/catalogQueryRobotsTag\(/);
    expect(block).toMatch(/headers\.set\('X-Robots-Tag', tag\)/);
    expect(block).toMatch(/return res;/);
    expect(block).not.toMatch(/applySecurityHeaders/);
    expect(mw.indexOf('if (ratelimit)')).toBeGreaterThan(lang);
  });

  it('CatalogPage по-прежнему не читает searchParams и не закрывает индекс meta', () => {
    expect(page).not.toMatch(/searchParams/);
    expect(page).toMatch(/canonical: `\$\{SITE\}\/catalog`/);
    expect(page).not.toMatch(/robots\s*:/);
  });
});
