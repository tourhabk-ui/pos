/**
 * search коннектора на настоящем PostgreSQL (12.10, #2371).
 *
 * Форму SQL доказывает только сервер (§4.0 «судить статикой запрещено»):
 * четыре запроса поиска собираются из слов запроса (lib/mcp/search-terms) с
 * параметром на каждое слово и рангом `hits` в ORDER BY — здесь они
 * ИСПОЛНЯЮТСЯ на схеме из baseline прода + всех миграций, тем же путём, что
 * у деплоя. Живой случай: «Курильское озеро медведи» на проде отвечал пусто,
 * пока вся строка шла в ILIKE одним куском.
 *
 * Своя база `mcp_search_test` (приём operator-screens). Запуск ТРЕБУЕТ базы:
 * KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { searchSql, searchParams } from '@/lib/mcp/connector-tools';
import { placesSearchQuery, routesSearchQuery, parksSearchQuery } from '@/lib/search/geo-query';
import { everyWordSql, normRu } from '@/lib/search/fuzzy';
import { searchTerms } from '@/lib/search/query-words';
import { exactNameKey, placeNameOrAliasSearchSql, placeRankOrderSql } from '@/lib/places/name-match';
import { createTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[mcp-search.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'mcp_search_test';

withPg('search коннектора на настоящем PostgreSQL', () => {
  let pool: import('pg').Pool;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    // Схема прода — копия шаблона (baseline + миграции новее границы снимка):
    // tests/helpers/pg-schema.ts, аудит 15.10, P2-10.
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });

    // Посев: оператор и два опубликованных тура; в описании одного — медведи.
    // База не пуста: миграции (1176, 1217) сами вставляют туры про Курильское
    // озеро, поэтому названия тестовых строк уникальны, а ожидания — о порядке
    // и присутствии, не о точном списке.
    const op = await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug)
       VALUES ('Оператор поиска', 'operator', '{"phone":"+70000000000"}', TRUE, TRUE, 'search-op') RETURNING id`,
    );
    await pool.query(
      `INSERT INTO operator_tours (operator_id, title, description, base_price, max_participants, is_active, is_published, activity_type, difficulty, duration_hours)
       VALUES ($1, 'Курильское озеро — проба трёх слов', 'Медведи на нересте лосося, вертолётная экскурсия.', 105000, 10, TRUE, TRUE, 'helicopter', 'easy', 6),
              ($1, 'Озеро проба одного слова', 'Джип-тур к озеру.', 14000, 10, TRUE, TRUE, 'jeep', 'easy', 8),
              ($1, 'Черновик проба медведей', 'Медведи, но тур не опубликован.', 1000, 10, TRUE, FALSE, 'jeep', 'easy', 8)`,
      [op.rows[0].id],
    );
  }, 300_000);

  afterAll(async () => {
    await pool?.end().catch(() => undefined);
  });

  it('четыре запроса исполняются на схеме прода для одного, трёх и шести слов', async () => {
    for (const q of ['сплав', 'Курильское озеро медведи', 'вулкан озеро гейзер медведь сплав рыбалка']) {
      const params = searchParams(q);
      const sql = searchSql(params.length - 1);
      for (const kind of ['tour', 'place', 'stay', 'route'] as const) {
        const res = await pool.query(sql[kind], params);
        expect(Array.isArray(res.rows)).toBe(true);
      }
    }
  });

  it('«Курильское озеро медведи»: тур с тремя словами выше тура с одним, выдача упорядочена по hits; неопубликованный не виден', async () => {
    const params = searchParams('Курильское озеро медведи');
    const res = await pool.query<{ title: string; hits: number | string }>(searchSql(params.length - 1).tour, params);
    const titles = res.rows.map((r) => r.title);
    const three = titles.indexOf('Курильское озеро — проба трёх слов');
    const one = titles.indexOf('Озеро проба одного слова');
    expect(three).toBeGreaterThanOrEqual(0);
    expect(Number(res.rows[three].hits)).toBe(3);
    // Строка с одним словом либо ниже, либо не влезла в десятку — но не выше.
    if (one >= 0) {
      expect(one).toBeGreaterThan(three);
      expect(Number(res.rows[one].hits)).toBe(1);
    }
    const hits = res.rows.map((r) => Number(r.hits));
    expect([...hits].sort((a, b) => b - a)).toEqual(hits);
    expect(titles).not.toContain('Черновик проба медведей');
  });

  it('«Kurile Lake bears» находит то же через словарь — тот же тур с тремя совпадениями', async () => {
    const params = searchParams('Kurile Lake bears');
    const res = await pool.query<{ title: string; hits: number | string }>(searchSql(params.length - 1).tour, params);
    const row = res.rows.find((r) => r.title === 'Курильское озеро — проба трёх слов');
    expect(row).toBeDefined();
    expect(Number(row!.hits)).toBe(3);
  });

  // 25.12: слова запроса приводят «ё» к «е» (searchTerms), а колонки не
  // приводились — запись с «ё» в названии не находилась по своему же имени.
  it('«ё» и «е» — одна буква: место и тур с «ё» в названии находятся в любом написании', async () => {
    await pool.query(
      `INSERT INTO places (id, name, lat, lng, location_type, is_visible) VALUES
         ('search-yo', 'Пробный Мёртвый Бор', 55.8, 160.3, 'forest', TRUE),
         ('search-ye', 'Пробная Озерная Падь', 53.1, 158.4, 'lake', TRUE)
       ON CONFLICT (id) DO NOTHING`,
    );
    const op = await pool.query<{ id: string }>(`SELECT id FROM partners WHERE slug = 'search-op'`);
    await pool.query(
      `INSERT INTO operator_tours (operator_id, title, description, base_price, max_participants, is_active, is_published, activity_type, difficulty, duration_hours)
       VALUES ($1, 'Проба: Берёзовая роща и вёдра', 'Тур с «ё» в названии.', 9000, 10, TRUE, TRUE, 'jeep', 'easy', 8)`,
      [op.rows[0].id],
    );
    const titles = async (kind: 'place' | 'tour', q: string): Promise<string[]> => {
      const params = searchParams(q);
      const res = await pool.query<{ title: string }>(searchSql(params.length - 1)[kind], params);
      return res.rows.map((r) => r.title);
    };
    // Одно слово с «ё»: запись проходит по ЛЮБОМУ слову запроса, и соседнее
    // слово без «ё» нашло бы её и при сломанном сравнении.
    for (const q of ['Мёртвый', 'мертвый']) {
      expect(await titles('place', q), q).toContain('Пробный Мёртвый Бор');
    }
    for (const q of ['Озёрная', 'озерная']) {
      expect(await titles('place', q), q).toContain('Пробная Озерная Падь');
    }
    for (const q of ['Берёзовая', 'березовая']) {
      expect(await titles('tour', q), q).toContain('Проба: Берёзовая роща и вёдра');
    }
    // Все три слова считаются совпавшими — ранг не теряет слово с «ё».
    const params = searchParams('Пробный Мертвый Бор');
    const ranked = await pool.query<{ title: string; hits: number | string }>(searchSql(params.length - 1).place, params);
    expect(Number(ranked.rows.find((r) => r.title === 'Пробный Мёртвый Бор')?.hits)).toBe(3);
  });
});

// ── Поиск в шапке сайта (/api/search) тем же правилом слов (05.11) ──────────
//
// До этого дня шапка искала места, маршруты и парки всей строкой одним ILIKE:
// «озеро Курильское» не находило «Курильское озеро», «Kurile Lake» — ничего,
// скрытые места находились. Запросы lib/search/geo-query здесь ИСПОЛНЯЮТСЯ на
// схеме прода: неиспользованный параметр или ORDER BY по псевдониму рядом с
// выражением статикой не судятся. Своя база `search_geo_test`.

const GEO_TEST_DB = 'search_geo_test';
const LAKE = 'Пробное Курильское озеро';
const HIDDEN = 'Пробное Курильское озеро скрытое';
const ALIASED = 'Пробный вулкан Алиасный';
const ROUTE_ID = '7b1c0a52-0000-4000-8000-00000000d051';

withPg('поиск в шапке сайта по словам (lib/search/geo-query, 05.11)', () => {
  let pool: import('pg').Pool;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, GEO_TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });
    await pool.query(
      `INSERT INTO places (id, name, lat, lng, location_type, is_visible) VALUES
         ('probe-lake', $1, 51.45, 157.1, 'lake', TRUE),
         ('probe-hidden', $2, 51.46, 157.1, 'lake', FALSE),
         ('probe-aliased', $3, 53.3, 158.8, 'volcano', TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [LAKE, HIDDEN, ALIASED],
    );
    await pool.query(
      `INSERT INTO place_aliases (place_id, alias) VALUES ('probe-aliased', 'Пробная сопка Псевдонимная')`,
    );
    await pool.query(
      `INSERT INTO kamchatka_routes (id, category, title, is_visible)
       VALUES ($1, 'trekking', 'Пробная тропа к Курильскому озеру', TRUE)`,
      [ROUTE_ID],
    );
    await pool.query(
      `INSERT INTO kamchatka_routes (id, category, title, is_visible)
       VALUES (gen_random_uuid(), 'trekking', 'Пробный вулкан Дыгерен-Оленгендэ', TRUE)`,
    );
  }, 300_000);

  afterAll(async () => {
    await pool?.end().catch(() => undefined);
  });

  it('все три запроса исполняются на схеме прода для одного, двух и шести слов', async () => {
    for (const q of ['озеро', 'озеро Курильское', 'вулкан озеро гейзер медведь сплав рыбалка', '%', 'и']) {
      for (const built of [placesSearchQuery(q, 4), routesSearchQuery(q, 4), parksSearchQuery(q)]) {
        const res = await pool.query(built.sql, built.params);
        expect(Array.isArray(res.rows)).toBe(true);
      }
    }
  });

  it('«озеро Курильское» находит «Курильское озеро» первым по числу слов; скрытое место не находится', async () => {
    const built = placesSearchQuery('озеро Курильское пробное', 20);
    const { rows } = await pool.query<{ title: string; hits: number | string }>(built.sql, built.params);
    const titles = rows.map((r) => r.title);
    expect(titles[0]).toBe(LAKE);
    expect(Number(rows[0].hits)).toBe(3);
    expect(titles).not.toContain(HIDDEN);
    for (let i = 1; i < rows.length; i++) expect(Number(rows[i - 1].hits)).toBeGreaterThanOrEqual(Number(rows[i].hits));
  });

  it('по-английски: «Kurile Lake» находит место и маршрут', async () => {
    const p = placesSearchQuery('Kurile Lake', 50);
    const places = (await pool.query<{ title: string }>(p.sql, p.params)).rows.map((r) => r.title);
    expect(places).toContain(LAKE);
    const r = routesSearchQuery('Kurile Lake', 50);
    const routes = (await pool.query<{ id: string; title: string }>(r.sql, r.params)).rows;
    expect(routes.map((x) => x.title)).toContain('Пробная тропа к Курильскому озеру');
  });

  it('нечётко (21.11): «дигерен», «оленгенде» и опечатка «дигереен» находят «Дыгерен-Оленгендэ»', async () => {
    for (const q of ['дигерен', 'Оленгенде', 'дигереен']) {
      const r = routesSearchQuery(q, 20);
      const titles = (await pool.query<{ title: string }>(r.sql, r.params)).rows.map((x) => x.title);
      expect(titles, q).toContain('Пробный вулкан Дыгерен-Оленгендэ');
    }
  });

  it('псевдоним тоже ищется по словам: «сопка Псевдонимная» находит место', async () => {
    const built = placesSearchQuery('Псевдонимная сопка', 10);
    const titles = (await pool.query<{ title: string }>(built.sql, built.params)).rows.map((r) => r.title);
    expect(titles[0]).toBe(ALIASED);
  });

  it('имя важнее рода, а «сопка» при имени — и вулкан: «зюзинская сопка» находит вулкан раньше чужих сопок', async () => {
    await pool.query(
      `INSERT INTO places (id, name, lat, lng, location_type, is_visible) VALUES
         ('probe-z-volcano', 'Вулкан Зюзинский Большой', 53.3, 158.8, 'volcano', TRUE),
         ('probe-z-bay', 'Зюзинская бухта', 53.3, 158.8, 'bay', TRUE),
         ('probe-z-hill', 'Сопка Ы', 53.3, 158.8, 'mountain', TRUE)
       ON CONFLICT (id) DO NOTHING`,
    );
    await pool.query(
      `INSERT INTO kamchatka_routes (id, category, title, is_visible) VALUES
         (gen_random_uuid(), 'trekking', 'Восхождение на Зюзинский вулкан', TRUE),
         (gen_random_uuid(), 'trekking', 'Сопка Ы', TRUE)`,
    );
    const titles = async (b: { sql: string; params: Array<string | number> }) =>
      (await pool.query<{ title: string }>(b.sql, b.params)).rows.map((r) => r.title);
    expect((await titles(placesSearchQuery('зюзинская сопка', 5))).slice(0, 2)).toEqual(['Вулкан Зюзинский Большой', 'Зюзинская бухта']);
    expect((await titles(routesSearchQuery('зюзинская сопка', 5)))[0]).toBe('Восхождение на Зюзинский вулкан');
    // Одна «сопка» остаётся сопкой: вулканы по ней не приходят.
    expect(await titles(placesSearchQuery('сопка', 500))).not.toContain('Вулкан Зюзинский Большой');
  });

  it('списки и туры (everyWordSql): «сопка» при имени отвечает вулкану, чужое имя — нет', async () => {
    const terms = searchTerms('козельская сопка');
    const sql = `SELECT t.name FROM (VALUES ('Козельский', 'volcano'), ('Подножье Козельского вулкана', NULL), ('Козельская бухта', 'bay'), ('Вулкан Опала', 'volcano')) AS t(name, kind)
                  WHERE ${everyWordSql('t.name', terms, 1, "t.kind = 'volcano'")}`;
    const { rows } = await pool.query<{ name: string }>(sql, terms.map(normRu));
    expect(rows.map((r) => r.name).sort()).toEqual(['Козельский', 'Подножье Козельского вулкана']);
  });

  it('«%» ищется буквой, а не маской «всё подряд»', async () => {
    const built = placesSearchQuery('%', 50);
    const { rows } = await pool.query(built.sql, built.params);
    expect(rows).toHaveLength(0);
  });
});

// Аудит 09.11: get_place_info("Курильское озеро") отвечал «Кальдерой
// Курильское озеро» — вулкан стоял раньше точного имени. Порядок один у
// стража и get_place_info (placeRankOrderSql); здесь он ИСПОЛНЯЕТСЯ.
withPg('порядок мест у стража и get_place_info (placeRankOrderSql, 09.11)', () => {
  let pool: import('pg').Pool;
  const WATER = 'Пробная Заводь';
  const CALDERA = 'Кальдера Пробная Заводь';
  const SPRING = 'Ключ Пробный Нижний';
  const SPRING_VOLCANO = 'Вулкан Пробная Падь Нижняя';

  const rank = async (q: string): Promise<string[]> => {
    const match = placeNameOrAliasSearchSql('p', q, 1);
    const exact = match.params.length + 1;
    const { rows } = await pool.query<{ name: string }>(
      `SELECT p.name FROM places p
        WHERE p.merged_into_id IS NULL AND (${match.clause})
        ORDER BY ${placeRankOrderSql('p', exact)}
        LIMIT 3`,
      [...match.params, exactNameKey(q)],
    );
    return rows.map((r) => r.name);
  };

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, 'place_rank_test');
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    await pool.query(
      `INSERT INTO places (id, name, lat, lng, location_type, is_visible) VALUES
         ('rank-water', $1, 51.45, 157.1, 'lake', TRUE),
         ('rank-caldera', $2, 51.47, 157.2, 'volcano', TRUE),
         ('rank-spring', $3, 52.1, 158.1, 'hot_spring', TRUE),
         ('rank-spring-volcano', $4, 52.2, 158.2, 'volcano', TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [WATER, CALDERA, SPRING, SPRING_VOLCANO],
    );
    await pool.query(
      `INSERT INTO place_aliases (place_id, alias) VALUES ('rank-spring', 'Пробная Падь Нижняя')`,
    );
  }, 300_000);

  afterAll(async () => {
    await pool?.end().catch(() => undefined);
  });

  it('точное имя первым, хотя вулкан с тем же именем внутри тоже совпал', async () => {
    expect(await rank('Пробная Заводь')).toEqual([WATER, CALDERA]);
  });

  it('точность без регистра, «ё» и лишних пробелов', async () => {
    expect((await rank('  пробная   заводь '))[0]).toBe(WATER);
  });

  it('«ё» и «е» в самом отборе: запись через «е» находится вопросом через «ё» и наоборот (25.12)', async () => {
    await pool.query(
      `INSERT INTO places (id, name, lat, lng, location_type, is_visible) VALUES
         ('rank-ye', 'Пробный Мертвый Бор', 55.8, 160.3, 'forest', TRUE),
         ('rank-yo', 'Пробная Озёрная Падь', 53.1, 158.4, 'lake', TRUE)
       ON CONFLICT (id) DO NOTHING`,
    );
    await pool.query(`INSERT INTO place_aliases (place_id, alias) VALUES ('rank-water', 'Пробный Тёплый Плёс')`);
    expect(await rank('Пробный Мёртвый Бор')).toEqual(['Пробный Мертвый Бор']);
    expect(await rank('Пробная Озерная Падь')).toEqual(['Пробная Озёрная Падь']);
    expect(await rank('Пробный Теплый Плес')).toEqual([WATER]);
    expect(await rank('Пробный Мёртвый Овраг')).toEqual([]);
  });

  it('неточное совпадение — вулкан по-прежнему первым (#2888)', async () => {
    expect((await rank('Заводь'))[0]).toBe(CALDERA);
  });

  it('точный псевдоним — раньше вулкана, в чьём имени он стоит', async () => {
    expect((await rank('Пробная Падь Нижняя'))[0]).toBe(SPRING);
    expect((await rank('Падь Нижняя'))[0]).toBe(SPRING_VOLCANO);
  });
});

// ── Места по вопросу Кузьмича (lib/kuzmich/place-knowledge, 23.12) ──────────
//
// Гость сайта 22.12 спросил «Горячие источники на выходные» и получил источники
// за 180, 356 и 420 км: поиск требовал слово «выходные» в описании, не находил
// и отдавал записи, которые правили последними. Запросы здесь ИСПОЛНЯЮТСЯ на
// схеме прода; у всех проб имя с «Пробн», чужие места схемы ожиданий не решают.

withPg('места по вопросу Кузьмича (lib/kuzmich/place-knowledge)', () => {
  let pool: import('pg').Pool;
  let find: typeof import('@/lib/kuzmich/place-knowledge').findTurnPlaces;
  const saved = { url: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL };
  const ours = (names: string[]) => names.filter((n) => n.startsWith('Пробн'));
  const namedProbn = (names: string[]) => names.filter((n) => n.includes('Пробновск'));

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, 'kuzmich_places_test');
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    vi.resetModules();
    ({ findTurnPlaces: find } = await import('@/lib/kuzmich/place-knowledge'));
    // Дальние правлены последними: прежний порядок поставил бы их первыми.
    await pool.query(
      `INSERT INTO places (id, name, description, lat, lng, location_type, is_visible, coord_source, slug, updated_at) VALUES
         ('kp-near', 'Пробные ближние источники', NULL, 52.83, 158.13, 'hot_spring', TRUE, 'external', 'probnye-blizhnie', '2020-01-01'),
         ('kp-mid', 'Пробные средние источники', 'Горячая вода у дороги.', 53.32, 157.53, 'hot_spring', TRUE, 'external', NULL, '2020-01-01'),
         ('kp-far', 'Пробные дальние источники', 'Горячие источники на выходные мечты.', 56.7, 157.5, 'hot_spring', TRUE, 'external', NULL, NOW()),
         ('kp-rough', 'Пробные грубые источники', NULL, 53.0, 158.6, 'hot_spring', TRUE, 'placeholder', NULL, NOW()),
         ('kp-hidden', 'Пробные скрытые источники', 'Горячие источники.', 53.0, 158.6, 'hot_spring', FALSE, 'external', NULL, NOW()),
         ('kp-volcano', 'Вулкан Пробновский', NULL, 53.2, 158.8, 'volcano', TRUE, 'external', NULL, NOW()),
         ('kp-cabin', 'Аппарель Пробновская', NULL, 53.2, 158.7, 'other', TRUE, 'external', NULL, NOW()),
         ('kp-word', 'Пробная стоянка', 'Рядом вулкан.', 53.2, 158.9, 'other', TRUE, 'external', NULL, NOW())`,
    );
    await pool.query(
      `INSERT INTO kamchatka_routes (id, category, title, description, is_visible) VALUES
         (gen_random_uuid(), 'trekking', 'Восхождение на вулкан Пробновский', 'Подъём к кратеру.', TRUE),
         (gen_random_uuid(), 'trekking', 'Старая тропа на вулкан Пробновский', 'Скрытая запись.', FALSE)`,
    );
  }, 300_000);

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await (appPool as unknown as { end?: () => Promise<void> }).end?.();
    await pool?.end().catch(() => undefined);
    process.env.DATABASE_URL = saved.url;
    process.env.DATABASE_SSL = saved.ssl;
    vi.resetModules();
  });

  it('вид мест на выходные — от ближних к дальним, скрытого нет, у заглушки нет расстояния', async () => {
    const { text, places } = await find('Горячие источники на выходные');
    expect(ours(places.map((p) => p.name))).toEqual([
      'Пробные ближние источники', 'Пробные средние источники', 'Пробные дальние источники', 'Пробные грубые источники',
    ]);
    const line = (name: string) => text.split('\n').find((l) => l.startsWith(`- ${name}`)) ?? '';
    expect(line('Пробные ближние источники')).toMatch(/от Петропавловска 40 км по прямой/);
    expect(line('Пробные ближние источники')).toContain('/places/probnye-blizhnie');
    expect(line('Пробные ближние источники')).toContain('статус не рассчитан');
    expect(line('Пробные грубые источники')).not.toMatch(/\d+ км|координаты \d/);
    expect(text).not.toContain('скрытые');
  });

  it('имя в косвенном падеже находит место, и слово вида поднимает его над случайным', async () => {
    const { places } = await find('Хочу завтра на Пробновского вулкана склон, что взять?');
    // По алфавиту раньше стоит «Аппарель Пробновская»: выше вулкан ставит слово «вулкан».
    expect(namedProbn(places.map((p) => p.name))).toEqual(['Вулкан Пробновский', 'Аппарель Пробновская']);
  });

  it('все слова вопроса нашлись — место и маршрут с описанием, скрытого маршрута нет', async () => {
    const { text, places } = await find('Расскажи про вулкан Пробновский');
    expect(places.map((p) => p.name)).toEqual(['Вулкан Пробновский']);
    expect(text).toContain('- маршрут «Восхождение на вулкан Пробновский» — Подъём к кратеру.');
    expect(text).not.toContain('Старая тропа');
  });

  it('ничего не нашлось — пусто, а не отказ справочника', async () => {
    expect(await find('такогоместанебывает')).toEqual({ text: '', places: [], allPlacesGreen: false });
  });

  it('вопрос не о местах и пустой каталог вида — пусто, а не чужие места', async () => {
    expect((await find('Спасибо, до завтра!')).places).toEqual([]);
    expect((await find('Есть ли тут пещеры?')).places.every((p) => !p.name.startsWith('Пробн'))).toBe(true);
  });
});
