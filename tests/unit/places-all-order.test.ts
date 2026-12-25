/**
 * Порядок вкладки «Все места» каталога /places (слово владельца 13.12 через
 * Эскиза). Было: первая страница — 24 вулкана подряд, многие за 320–533 км,
 * хотя подзаголовок обещает «вулканы, озёра, источники и бухты».
 *
 * Здесь — форма запроса и правило отбора без базы; сам SQL на схеме прода —
 * tests/integration/catalog-place-type.pg.test.ts («порядок "Все места"»).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  PLACE_FAMILIES, allPlacesOrderSql, familyRankSql, familyWeightSql, isAllPlacesFeed,
} from '@/lib/routes/places-all-order';
import { CatalogQuerySchema } from '@/lib/routes/catalog-query';
import { PLACE_TOUR_COUNTS_SQL, placeHasToursSql, placeTourLinksSql } from '@/lib/places/place-tours';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { operatorShownInTourBlocksSql } from '@/lib/operators/site-pause';

const parse = (o: Record<string, string>) => CatalogQuerySchema.parse(o);

describe('когда порядок «Все места» включается', () => {
  it('kind=place, sort=recommended и больше ничего — это и есть выдача /places', () => {
    expect(isAllPlacesFeed(parse({ kind: 'place', sort: 'recommended' }))).toBe(true);
    expect(isAllPlacesFeed(parse({ kind: 'place', sort: 'recommended', page: '2', limit: '24' }))).toBe(true);
  });

  it('любой выбор человека — вид, поиск, сложность, «рядом», категория — прежний порядок', () => {
    const base = { kind: 'place', sort: 'recommended' };
    for (const extra of [
      { location_type: 'volcano' }, { location_type: 'lake' }, { location_type: 'hot_spring' },
      { q: 'озеро' }, { difficulty: 'easy' }, { category: 'vulkani' },
      { near_lat: '53', near_lng: '158', radius_km: '50' }, { activity_type: 'hiking' },
    ]) {
      expect(isAllPlacesFeed(parse({ ...base, ...extra })), JSON.stringify(extra)).toBe(false);
    }
  });

  it('фильтр координат hasCoords=true — отобранная выдача, прежний порядок (Bugbot, 13.12)', () => {
    expect(isAllPlacesFeed(parse({ kind: 'place', sort: 'recommended', hasCoords: 'true' }))).toBe(false);
    // hasCoords=false ничего не отбирает — выдача остаётся «Все места».
    expect(isAllPlacesFeed(parse({ kind: 'place', sort: 'recommended', hasCoords: 'false' }))).toBe(true);
  });

  it('маршруты, туры и прочие сортировки — не трогаются; места по номерам (главная) — тоже', () => {
    expect(isAllPlacesFeed(parse({ kind: 'route', sort: 'recommended' }))).toBe(false);
    expect(isAllPlacesFeed(parse({ kind: 'tour', sort: 'recommended' }))).toBe(false);
    expect(isAllPlacesFeed(parse({ sort: 'recommended' }))).toBe(false);
    expect(isAllPlacesFeed(parse({ kind: 'place', sort: 'recent' }))).toBe(false);
    expect(isAllPlacesFeed(parse({ kind: 'place', sort: 'title' }))).toBe(false);
    expect(isAllPlacesFeed(parse({ kind: 'place', sort: 'recommended' }), true)).toBe(false);
  });

  it('страница и /api/routes ходят в одну и ту же функцию: SSR и клиент видят один порядок', () => {
    const page = readFileSync('app/places/page.tsx', 'utf-8');
    expect(page).toMatch(/kind: 'place',[\s\S]*sort: 'recommended'/);
    // С фазы 2B /routes (#4592) роут зовёт обёртку queryCatalogWithRouteParty:
    // для мест (kind !== 'route') она отдаёт ответ того же queryCatalog.
    const api = readFileSync('app/api/routes/route.ts', 'utf-8');
    expect(api).toMatch(/queryCatalog(?:WithRouteParty)?\(\s*parsed\.data/);
    if (!/queryCatalog\(parsed\.data\)/.test(api)) {
      expect(api).toMatch(/queryCatalogWithRouteParty\(\s*parsed\.data/);
      const wrapper = readFileSync('lib/search/routes-party-query.ts', 'utf-8');
      expect(wrapper).toMatch(/const run = opts\.cached \? queryCatalogForPage : queryCatalog;/);
      expect(wrapper).toMatch(/if \(filters\.kind !== 'route'\) return run\(filters\);/);
    }
    expect(readFileSync('lib/routes/catalog-query.ts', 'utf-8')).toMatch(/isAllPlacesFeed\(filters, pinnedOrder !== null\)/);
  });
});

describe('семейства видов', () => {
  it('вулканы, источники, озёра, побережье — отдельные семейства; термальные — это hot_spring и геозер', () => {
    const by = Object.fromEntries(PLACE_FAMILIES.map((f) => [f.key, f.types]));
    expect(by.volcano).toEqual(['volcano']);
    expect(by.thermal).toEqual(expect.arrayContaining(['hot_spring', 'geyser']));
    expect(by.lake).toEqual(['lake']);
    expect(by.coast).toEqual(expect.arrayContaining(['bay', 'cape', 'beach']));
  });

  it('вид попадает ровно в одно семейство', () => {
    const all = PLACE_FAMILIES.flatMap((f) => f.types);
    expect(new Set(all).size).toBe(all.length);
  });

  it('вулканам очередь идёт вдвое быстрее — их в базе втрое больше, но не все 24 места', () => {
    expect(PLACE_FAMILIES.find((f) => f.key === 'volcano')!.weight).toBe(2);
    expect(PLACE_FAMILIES.filter((f) => f.key !== 'volcano').every((f) => f.weight === 1)).toBe(true);
    expect(familyWeightSql('x')).toContain("WHEN x IN ('volcano') THEN 2");
    expect(familyRankSql('x')).toContain("ELSE " + (PLACE_FAMILIES.length + 1) + " END");
  });
});

describe('ORDER BY «Все места»', () => {
  const sql = allPlacesOrderSql({ noPhoto: 'NOPHOTO', hasTours: 'HAS_TOURS', typeTier: 'TIER' });

  it('ключи по порядку: без снимка в конец → место с туром вперёд → очередь семейств → название → номер', () => {
    const at = (s: string) => sql.indexOf(s);
    expect(sql.trimStart().startsWith('NOPHOTO ASC')).toBe(true);
    expect(at('HAS_TOURS')).toBeGreaterThan(at('NOPHOTO'));
    expect(at('row_number() OVER')).toBeGreaterThan(at('HAS_TOURS'));
    expect(at('ark.title ASC,\n    ark.id ASC')).toBeGreaterThan(at('row_number() OVER'));
  });

  it('порядок полный: последний ключ — ark.id, поэтому страницы не пересекаются и не дублируют места', () => {
    expect(sql.trimEnd().endsWith('ark.id ASC')).toBe(true);
    // И внутри окна — тоже полный порядок.
    expect(sql).toMatch(/ORDER BY TIER DESC, length\(COALESCE\(ark\.description, ''\)\) DESC, ark\.title ASC, ark\.id ASC/);
  });

  it('очередь считается по отфильтрованному множеству до LIMIT: окно, а не подзапрос на страницу', () => {
    expect(sql).toContain('PARTITION BY NOPHOTO,');
    expect(sql).not.toMatch(/LIMIT|OFFSET/);
  });

  it('место без снимка остаётся в конце, а место с туром не обгоняет его (решение владельца 20.09)', () => {
    // noPhoto — первый ключ и стоит РАНЬШЕ ключа туров.
    expect(sql.indexOf('NOPHOTO ASC')).toBeLessThan(sql.indexOf('HAS_TOURS'));
  });

  it('каталог подключает это только для «Все места» и считает «есть тур» один раз на место (LATERAL)', () => {
    const src = readFileSync('lib/routes/catalog-query.ts', 'utf-8');
    expect(src).toMatch(/allPlacesFeed\s+\? allPlacesOrderSql\(/);
    expect(src).toMatch(/LEFT JOIN LATERAL \(SELECT \$\{placeHasToursSql\('ark\.id'\)\} AS has_tours\) ht ON TRUE/);
    expect(src).toContain("hasTours: 'ht.has_tours'");
    // Вес типа один и тот же у прежней сортировки и у новой.
    expect(src.match(/TYPE_TIER_SQL/g)!.length).toBeGreaterThanOrEqual(3);
  });
});

describe('«к месту идёт тур» — тот же отбор, что число туров на плитке', () => {
  const has = placeHasToursSql('ark.id');

  it('те же связи тур↔место и тот же шлюз витрины, что у PLACE_TOUR_COUNTS_SQL (только другие алиасы)', () => {
    expect(has).toContain(placeTourLinksSql('pth.id'));
    expect(PLACE_TOUR_COUNTS_SQL).toContain(placeTourLinksSql('pt.id'));
    expect(has).toContain(publicTourSql('oth'));
    expect(PLACE_TOUR_COUNTS_SQL).toContain(publicTourSql('ot'));
    expect(has).toContain(operatorShownInTourBlocksSql('pah'));
    expect(PLACE_TOUR_COUNTS_SQL).toContain(operatorShownInTourBlocksSql('p'));
    // Связь «к этому месту»: главное место или точка пути; «рядом» и
    // неразмеченная в число не входят — и в порядок тоже.
    expect(has).toContain("lnk.link_kind IN ('main_place', 'waypoint')");
    expect(PLACE_TOUR_COUNTS_SQL).toContain("link.link_kind IN ('main_place', 'waypoint')");
  });

  it('это EXISTS по месту каталога: pth.ark_id = ark.id', () => {
    expect(has).toMatch(/^EXISTS \(/);
    expect(has).toContain('pth.ark_id = ark.id');
  });

  it('не содержит текста счётчика: сбой счёта туров (мок по COUNT(DISTINCT ot.id)) порядок не ломает', () => {
    expect(has).not.toContain('COUNT(DISTINCT ot.id)');
  });
});
