/**
 * Поиск маршрута по виду места пути (`place_type`) — на настоящем PostgreSQL
 * (22.10, карта планировщика).
 *
 * Плитки мест планировщика («Вулканы», «Термальные»…) не давали точек на
 * карте: искали по `activity_type` маршрута, а вид места у маршрута не
 * записан. Теперь /api/routes умеет `place_type` — маршруты, чья точка ПУТИ
 * этого вида. Правило живёт в SQL (EXISTS по route_waypoints с родом связи,
 * живое место, строка маршрута по обоим id) — мок ответил бы на любую форму,
 * поэтому здесь исполняется сам queryCatalog на схеме прода, в своей базе из
 * шаблона (tests/helpers/pg-schema.ts):
 *
 *   — связь `waypoint` и `unknown` находит, `nearby` — нет (CLAUDE.md §4.1);
 *   — скрытое или слитое место пути не делает маршрут «вулканным»;
 *   — маршрут с ark_id (id VIEW = ark_id) находится так же;
 *   — сами места в выдачу не попадают, только маршруты;
 *   — без параметра выдача прежняя: все видимые маршруты, включая «рядом».
 *
 * Вход (Zod, 400 до SQL) и форма параметра — в юните
 * tests/unit/catalog-place-type.test.ts: он идёт в каждом прогоне CI.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { Pool } from 'pg';
import { createTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;

if (!PG_URL) {
  console.warn('[catalog-place-type] KERNEL_PG_TEST_URL не задан — тест ПРОПУЩЕН (не прогнан, а не зелёный)');
}

const TEST_DB = 'catalog_place_type_test';

/** [ключ, вид места, видимо, слито] */
const PLACES: Array<[string, string, boolean, boolean]> = [
  ['volc', 'volcano', true, false],
  ['volc-hidden', 'volcano', false, false],
  ['volc-merged', 'volcano', true, true],
  ['lake', 'lake', true, false],
  ['hot', 'hot_spring', true, false],
  ['thermal', 'thermal', true, false],
];

/** [название, место пути, род связи, видим маршрут, с координатами, с ark_id] */
const ROUTES: Array<[string, string, string, boolean, boolean, boolean]> = [
  ['Т Путь через вулкан', 'volc', 'waypoint', true, true, false],
  ['Т Вулкан только рядом', 'volc', 'nearby', true, true, false],
  ['Т Связь не размечена', 'volc', 'unknown', true, true, false],
  ['Т Вулкан скрыт', 'volc-hidden', 'waypoint', true, true, false],
  ['Т Вулкан слит', 'volc-merged', 'waypoint', true, true, false],
  ['Т Озеро', 'lake', 'waypoint', true, true, false],
  ['Т Маршрут с ark_id', 'volc', 'waypoint', true, true, true],
  ['Т Горячий источник', 'hot', 'waypoint', true, true, false],
  ['Т Термальная зона', 'thermal', 'waypoint', true, true, false],
  ['Т Маршрут скрыт', 'volc', 'waypoint', false, true, false],
  ['Т Без координат', 'volc', 'waypoint', true, false, false],
];

withPg('поиск маршрута по виду места пути', () => {
  let pool: Pool;
  let queryCatalog: typeof import('@/lib/routes/catalog-query').queryCatalog;
  let schema: typeof import('@/lib/routes/catalog-query').CatalogQuerySchema;

  beforeAll(async () => {
    const { Pool: PgPool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new PgPool({ connectionString: dbUrl, max: 2 });
    // queryCatalog читает пул приложения — ему нужен тот же адрес.
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    ({ queryCatalog, CatalogQuerySchema: schema } = await import('@/lib/routes/catalog-query'));

    // Миграции сеют свои места и маршруты; сцена должна быть ровно описанной.
    await pool.query('TRUNCATE route_waypoints, kamchatka_routes, places CASCADE');
    const placeId = new Map<string, string>();
    for (const [key, type, visible, merged] of PLACES) {
      // `id` и `ark_id` у прода без умолчаний; `location_type` обязателен
      // (places_shape_check); слитое — ссылкой на какой-то uuid.
      await pool.query(
        `INSERT INTO places (id, ark_id, name, lat, lng, location_type, is_visible, merged_into_id)
         VALUES ($1::text, gen_random_uuid(), $1::text, 53.2, 158.8, $2, $3,
                 CASE WHEN $4::boolean THEN gen_random_uuid() END)`,
        [`place-${key}`, type, visible, merged],
      );
      placeId.set(key, `place-${key}`);
    }
    for (const [title, place, kind, visible, coords, withArk] of ROUTES) {
      // `category` у прода NOT NULL; имя и slug — одним параметром, типы у
      // колонок разные — явное приведение (урок 42P08).
      const r = await pool.query<{ id: string }>(
        `INSERT INTO kamchatka_routes (category, title, slug, is_visible, lat, lng, ark_id)
         VALUES ('hiking', $1::text, $1::text, $2,
                 CASE WHEN $3::boolean THEN 53.25 END, CASE WHEN $3::boolean THEN 158.83 END,
                 CASE WHEN $4::boolean THEN gen_random_uuid() END)
         RETURNING id::text`,
        [title, visible, coords, withArk],
      );
      await pool.query(
        `INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES ($1::uuid, $2, 0, $3)`,
        [r.rows[0].id, placeId.get(place), kind],
      );
    }
    // Место с тем же ark_id, что у маршрута (оба id в VIEW совпали бы): ищется
    // маршрут, и строка-место в выдачу не идёт, даже когда EXISTS сошёлся бы.
    await pool.query(
      `INSERT INTO places (id, ark_id, name, lat, lng, location_type)
       SELECT 'place-twin', ark_id, 'place-twin', 53.2, 158.8, 'volcano'
         FROM kamchatka_routes WHERE title = 'Т Маршрут с ark_id'`,
    );
    // Первый файл прогона строит шаблон схемы — это дольше умолчания в 10 с.
  }, 300_000);

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
  });

  async function titles(params: Record<string, string>): Promise<{ titles: string[]; total: number }> {
    const { items, meta } = await queryCatalog(schema.parse({ limit: '2000', ...params }));
    return { titles: items.map((i) => i.title).sort(), total: meta.total };
  }

  it('вулкан — точка пути (waypoint и unknown), а не «рядом»; скрытое и слитое место не в счёт', async () => {
    const r = await titles({ place_type: 'volcano', hasCoords: 'true' });
    expect(r.titles).toEqual(['Т Маршрут с ark_id', 'Т Путь через вулкан', 'Т Связь не размечена']);
    // Счёт — тем же условием, что и страница.
    expect(r.total).toBe(3);
  });

  it('без координат маршрут на карту не попадает, а без hasCoords — находится', async () => {
    expect((await titles({ place_type: 'volcano' })).titles).toContain('Т Без координат');
    expect((await titles({ place_type: 'volcano', hasCoords: 'true' })).titles).not.toContain('Т Без координат');
  });

  it('сложность (22.11): колонка маршрута главнее payload, слово и код — одно, «сложные» включают экстремальные, неизвестная — null', async () => {
    await pool.query(`UPDATE kamchatka_routes SET difficulty = 'extreme' WHERE title = 'Т Путь через вулкан'`);
    await pool.query(`UPDATE kamchatka_routes SET difficulty = 'сложный' WHERE title = 'Т Озеро'`);
    await pool.query(`UPDATE kamchatka_routes SET difficulty = NULL, metadata = jsonb_build_object('difficulty', 'easy') WHERE title = 'Т Горячий источник'`);
    await pool.query(`UPDATE kamchatka_routes SET difficulty = 'easy', metadata = jsonb_build_object('difficulty', 'hard') WHERE title = 'Т Термальная зона'`);
    await pool.query(`UPDATE kamchatka_routes SET difficulty = NULL, metadata = '{}'::jsonb WHERE title = 'Т Связь не размечена'`);

    const { items } = await queryCatalog(schema.parse({ limit: '2000', kind: 'route' }));
    const diff = Object.fromEntries(items.map((i) => [i.title, i.difficulty]));
    expect(diff['Т Путь через вулкан']).toBe('extreme');
    expect(diff['Т Озеро']).toBe('hard');
    expect(diff['Т Горячий источник']).toBe('easy');
    expect(diff['Т Термальная зона']).toBe('easy');
    expect(diff['Т Связь не размечена']).toBeNull();

    const hard = await titles({ kind: 'route', difficulty: 'hard' });
    expect(hard.titles).toEqual(['Т Озеро', 'Т Путь через вулкан']);
    expect(hard.total).toBe(2);
    const easy = await titles({ kind: 'route', difficulty: 'easy' });
    expect(easy.titles).toEqual(['Т Горячий источник', 'Т Термальная зона']);
  });

  it('несколько видов через запятую — любой из них; сами места в выдачу не идут', async () => {
    const r = await titles({ place_type: 'hot_spring,thermal', hasCoords: 'true' });
    expect(r.titles).toEqual(['Т Горячий источник', 'Т Термальная зона']);
    // Места этих видов в таблице есть — и в выдачу не попали: ищется маршрут.
    const places = await titles({ kind: 'place', location_type: 'hot_spring' });
    expect(places.titles).toEqual(['place-hot']);
    // Место-двойник с ark_id маршрута — не маршрут, в выдаче его нет.
    expect((await titles({ place_type: 'volcano' })).titles).not.toContain('place-twin');
  });

  it('строка маршрута, с которой читаются связи, — живая: скрытый или слитый дубль с ark_id живого не отдаёт ему свой вулкан', async () => {
    // Строка ищется по обоим id (id VIEW = COALESCE(ark_id, id)), и под
    // `kpt.ark_id = ark.id` попадает чужая строка: дубль, чей ark_id совпал
    // с id живого маршрута. Три дубля — скрытый, слитый, скрытый и слитый,
    // — у каждого свой живой маршрут на озеро, и у каждого дубля точка
    // пути — вулкан. Живые маршруты «вулканными» от этого не становятся.
    // Дубли — только в этом тесте: соединение строки маршрута в выборке
    // (krl по обоим id) удвоило бы живой маршрут в прочих проверках.
    const scenes: Array<[string, boolean, boolean]> = [
      ['Т Живой, дубль скрыт', false, false],
      ['Т Живой, дубль слит', true, true],
      ['Т Живой, дубль скрыт и слит', false, true],
    ];
    const created: string[] = [];
    try {
      for (const [live, dupVisible, dupMerged] of scenes) {
        const l = await pool.query<{ id: string }>(
          `INSERT INTO kamchatka_routes (category, title, slug, is_visible, lat, lng)
           VALUES ('hiking', $1::text, $1::text, TRUE, 53.25, 158.83) RETURNING id::text`,
          [live],
        );
        await pool.query(
          `INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES ($1::uuid, 'place-lake', 0, 'waypoint')`,
          [l.rows[0].id],
        );
        const d = await pool.query<{ id: string }>(
          `INSERT INTO kamchatka_routes (category, title, slug, is_visible, merged_into_id, lat, lng, ark_id)
           VALUES ('hiking', $1::text, $1::text, $2::boolean,
                   CASE WHEN $3::boolean THEN $4::text END, 53.25, 158.83, $4::uuid)
           RETURNING id::text`,
          [`${live} — дубль`, dupVisible, dupMerged, l.rows[0].id],
        );
        await pool.query(
          `INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES ($1::uuid, 'place-volc', 0, 'waypoint')`,
          [d.rows[0].id],
        );
        created.push(l.rows[0].id, d.rows[0].id);
      }
      const volcano = await titles({ place_type: 'volcano', hasCoords: 'true' });
      for (const [live] of scenes) expect(volcano.titles, live).not.toContain(live);
      expect(volcano.titles).toEqual(['Т Маршрут с ark_id', 'Т Путь через вулкан', 'Т Связь не размечена']);
      // Свои точки пути живой маршрут отдаёт как прежде: он — маршрут на озеро.
      const lake = await titles({ place_type: 'lake', hasCoords: 'true' });
      for (const [live] of scenes) expect(lake.titles, live).toContain(live);
    } finally {
      if (created.length > 0) {
        await pool.query('DELETE FROM route_waypoints WHERE route_id = ANY($1::uuid[])', [created]);
        await pool.query('DELETE FROM kamchatka_routes WHERE id = ANY($1::uuid[])', [created]);
      }
    }
  });

  it('форма запроса карты планировщика (bgRoutesUrl) выполняется на схеме прода', async () => {
    // Ровно то, что уходит с экрана: kind=route, порядок для поля, brief.
    // Сортировка `navigable` читает строку маршрута — 42702 «ambiguous»
    // уже ронял каталог на одной сортировке при живой другой.
    const { bgRoutesUrl } = await import('@/lib/planner/bg-routes');
    for (const tile of ['volcano', 'trekking']) {
      const sp = Object.fromEntries(new URL(bgRoutesUrl(tile), 'http://x').searchParams);
      const { items, meta } = await queryCatalog(schema.parse(sp));
      expect(items.every((i) => i.kind === 'route'), tile).toBe(true);
      if (tile === 'volcano') {
        expect(items.map((i) => i.title).sort()).toEqual(['Т Маршрут с ark_id', 'Т Путь через вулкан', 'Т Связь не размечена']);
        expect(meta.total).toBe(3);
      }
    }
  });

  /**
   * Цена маршрута — из его туров (слово владельца 18.11 «1»,
   * lib/routes/route-tour-price). Здесь — сам SQL на схеме прода: вьюха
   * v_route_marketplace (живые туры компаний на витрине), обе привязки тура к
   * маршруту, цена base_price, а не зачёркнутая price_old, только «за
   * человека». Маршруты сцены без координат: прочие проверки файла считают
   * маршруты с координатами, и сцена их не задевает.
   *
   * Вьюха в базе прода соединяет тур с `_agent_route_knowledge_legacy` (её
   * определение в baseline): тур виден, только когда его agent_route_id есть
   * в этой таблице. Сцена кладёт туда номера, к которым привязаны туры.
   */
  describe('цена маршрута — из его туров (18.11)', () => {
    const created = { routes: [] as string[], legacy: [] as string[], tours: [] as string[], partners: [] as string[], places: [] as string[] };
    const id: Record<string, string> = {};

    beforeAll(async () => {
      const partner = async (name: string, isPublic: boolean) => {
        const r = await pool.query<{ id: string }>(
          `INSERT INTO partners (name, slug, category, contact, contacts, is_public, status)
           VALUES ($1::text, $1::text, 'operator', '{}'::jsonb, '{}'::jsonb, $2, 'active') RETURNING id::text`,
          [name, isPublic],
        );
        created.partners.push(r.rows[0].id);
        return r.rows[0].id;
      };
      const pub = await partner('ц-компания-на-витрине', true);
      const hid = await partner('ц-компания-скрыта', false);

      const route = async (title: string, withArk: boolean) => {
        const r = await pool.query<{ id: string; ark_id: string | null }>(
          `INSERT INTO kamchatka_routes (category, title, slug, is_visible, ark_id)
           VALUES ('hiking', $1::text, $1::text, TRUE, CASE WHEN $2::boolean THEN gen_random_uuid() END)
           RETURNING id::text, ark_id::text`,
          [title, withArk],
        );
        created.routes.push(r.rows[0].id);
        return r.rows[0];
      };
      const legacy = async (uuid: string) => {
        await pool.query(
          `INSERT INTO _agent_route_knowledge_legacy (id, route_dedupe_key, category, title, search_text, source_hash, kind)
           VALUES ($1::uuid, $1::text, 'hiking', 'legacy', '', 'h', 'route')`,
          [uuid],
        );
        created.legacy.push(uuid);
      };
      const tour = async (operator: string, linkedTo: string, price: number, unit: string, opts: { old?: number; active?: boolean } = {}) => {
        const r = await pool.query<{ id: string }>(
          `INSERT INTO operator_tours (operator_id, title, base_price, price_old, price_unit, max_participants,
                                       is_active, is_published, activity_type, duration_hours, agent_route_id)
           VALUES ($1, 'ц-тур', $2, $3, $4, 10, $5, TRUE, 'hiking', 6, $6::uuid) RETURNING id::text`,
          [operator, price, opts.old ?? null, unit, opts.active ?? true, linkedTo],
        );
        created.tours.push(r.rows[0].id);
        return r.rows[0].id;
      };

      // Два тура за человека; у дешёвого есть зачёркнутая старая цена 30 000,
      // ещё один — за группу 5 000: он в «от» не идёт.
      const two = await route('Ц Два тура', false);
      await legacy(two.id);
      await tour(pub, two.id, 18000, 'per_person');
      id.cheapWithOld = await tour(pub, two.id, 9500, 'per_person', { old: 30000 });
      await tour(pub, two.id, 5000, 'per_group');
      id.two = two.id;

      // Номер карточки (ark_id) с номером строки разошёлся, тур привязан к
      // номеру карточки: до 18.11 карточка искала только по номеру строки.
      const ark = await route('Ц Номера разошлись', true);
      await legacy(ark.ark_id!);
      id.arkTour = await tour(pub, ark.ark_id!, 12000, 'per_person');
      id.ark = ark.ark_id!;

      // Номера разошлись, а тур привязан к номеру строки — вторая привязка.
      const row = await route('Ц Тур по номеру строки', true);
      await legacy(row.id);
      await tour(pub, row.id, 7000, 'per_person');

      const none = await route('Ц Без тура', false);
      await legacy(none.id);
      const hidden = await route('Ц Тур скрытой компании', false);
      await legacy(hidden.id);
      await tour(hid, hidden.id, 3000, 'per_person');
      const group = await route('Ц Только за группу', false);
      await legacy(group.id);
      await tour(pub, group.id, 4000, 'per_group');
      const off = await route('Ц Тур снят', false);
      await legacy(off.id);
      await tour(pub, off.id, 2000, 'per_person', { active: false });

      // Форма шлёт номер карточки, тур привязан `route_id` к номеру строки — так
      // записаны живые туры. И маршрут с турами двух компаний.
      // Цена за группу: в «от» и в сортировку эти туры не идут.
      const direct = await route('Ц Привязка route_id', true);
      const directTour = await tour(pub, two.id, 90000, 'per_group');
      await pool.query('UPDATE operator_tours SET agent_route_id = NULL, route_id = $2::uuid WHERE id = $1::bigint', [directTour, direct.id]);
      id.directCard = direct.ark_id!;
      const pub2 = await partner('ц-вторая-на-витрине', true);
      const both = await route('Ц Две компании', false);
      await legacy(both.id);
      await tour(pub, both.id, 50000, 'per_group');
      await tour(pub2, both.id, 51000, 'per_group');
      Object.assign(id, { pub, row: row.ark_id!, none: none.id, hidden: hidden.id, off: off.id, both: both.id });

      // Тур, привязанный к МЕСТУ (номер места есть в старой таблице знаний):
      // у места цены нет (§9) — ни на карточке, ни в фильтре.
      const place = await pool.query<{ ark_id: string }>(
        `INSERT INTO places (id, ark_id, name, lat, lng, location_type)
         VALUES ('place-ц-с-туром', gen_random_uuid(), 'Ц Место с туром', 53.2, 158.8, 'volcano') RETURNING ark_id::text`,
      );
      created.places.push('place-ц-с-туром');
      await legacy(place.rows[0].ark_id);
      await tour(pub, place.rows[0].ark_id, 1000, 'per_person');
    });

    afterAll(async () => {
      await pool.query('DELETE FROM operator_tours WHERE id = ANY($1::bigint[])', [created.tours]);
      await pool.query('DELETE FROM partners WHERE id = ANY($1::uuid[])', [created.partners]);
      await pool.query('DELETE FROM kamchatka_routes WHERE id = ANY($1::uuid[])', [created.routes]);
      await pool.query('DELETE FROM places WHERE id = ANY($1::text[])', [created.places]);
      await pool.query('DELETE FROM _agent_route_knowledge_legacy WHERE id = ANY($1::uuid[])', [created.legacy]);
    });

    async function scene(params: Record<string, string> = {}) {
      const { items, meta } = await queryCatalog(schema.parse({ kind: 'route', limit: '2000', ...params }));
      const own = items.filter((i) => i.title.startsWith('Ц '));
      return { own, total: meta.total, all: items };
    }

    it('цена — самая низкая цена тура за человека, по обеим привязкам; иначе цены нет', async () => {
      const { own } = await scene();
      const price = Object.fromEntries(own.map((i) => [i.title, i.tourPrice]));
      expect(price['Ц Два тура']).toEqual({ priceFrom: 9500, tours: 2 });
      expect(price['Ц Номера разошлись']).toEqual({ priceFrom: 12000, tours: 1 });
      expect(price['Ц Тур по номеру строки']).toEqual({ priceFrom: 7000, tours: 1 });
      for (const t of ['Ц Без тура', 'Ц Тур скрытой компании', 'Ц Только за группу', 'Ц Тур снят']) {
        expect(price[t], t).toBeNull();
      }
    });

    it('сортировка по цене: дешевле выше, без цены — в конце при любом направлении', async () => {
      const asc = (await scene({ sort: 'price_asc' })).own.map((i) => i.title);
      expect(asc.slice(0, 3)).toEqual(['Ц Тур по номеру строки', 'Ц Два тура', 'Ц Номера разошлись']);
      const desc = (await scene({ sort: 'price_desc' })).own.map((i) => i.title);
      expect(desc.slice(0, 3)).toEqual(['Ц Номера разошлись', 'Ц Два тура', 'Ц Тур по номеру строки']);
      // Во всей выдаче маршрут без цены не стоит выше маршрута с ценой.
      for (const sort of ['price_asc', 'price_desc']) {
        const all = (await scene({ sort })).all;
        const firstUnpriced = all.findIndex((i) => i.tourPrice === null);
        const lastPriced = all.map((i) => i.tourPrice !== null).lastIndexOf(true);
        expect(lastPriced, sort).toBeLessThan(firstUnpriced === -1 ? Infinity : firstUnpriced);
      }
    });

    it('фильтр по цене: по самой низкой цене тура; без цены не проходит; счёт тем же условием', async () => {
      const cheap = await scene({ price_max: '10000' });
      expect(cheap.own.map((i) => i.title).sort()).toEqual(['Ц Два тура', 'Ц Тур по номеру строки']);
      expect(cheap.total).toBe(2);
      const dear = await scene({ price_min: '10000' });
      expect(dear.own.map((i) => i.title)).toEqual(['Ц Номера разошлись']);
      expect(dear.total).toBe(1);
      // Место цены не имеет, даже когда к нему привязан тур: фильтр по цене
      // мест не находит, в выдаче мест цены нет.
      const { meta } = await queryCatalog(schema.parse({ kind: 'place', price_max: '1000000' }));
      expect(meta.total).toBe(0);
      const places = await queryCatalog(schema.parse({ kind: 'place', limit: '2000' }));
      const withTour = places.items.find((i) => i.title === 'Ц Место с туром');
      expect(withTour?.tourPrice).toBeNull();
    });

    it('страница категории — то же соединение по таблице без псевдонима', async () => {
      const { routeTourPriceLateralSql } = await import('@/lib/routes/route-tour-price-sql');
      const r = await pool.query<{ title: string; price_from: string | null; tours: number | null }>(
        `SELECT title, tp.price_from, tp.tours FROM agent_route_knowledge
         ${routeTourPriceLateralSql('agent_route_knowledge', 'tp')}
         WHERE category = 'hiking' AND is_visible = TRUE AND title LIKE 'Ц %'`,
      );
      const by = Object.fromEntries(r.rows.map((x) => [x.title, x.price_from == null ? null : Number(x.price_from)]));
      expect(by['Ц Два тура']).toBe(9500);
      expect(by['Ц Номера разошлись']).toBe(12000);
      expect(by['Ц Без тура']).toBeNull();
    });

    it('заявка с карточки: адресат — единственная компания её туров; две, ни одной или снятая с витрины — без адресата (01.01)', async () => {
      const { soleRouteOperator } = await import('@/lib/leads/route-operator');
      for (const k of ['two', 'ark', 'row', 'directCard']) expect(await soleRouteOperator(id[k]!), k).toBe(id.pub);
      for (const k of ['none', 'hidden', 'off', 'both']) expect(await soleRouteOperator(id[k]!), k).toBeNull();
    });

    it('карточка маршрута: туры по номеру карточки находятся, цена тура — base_price, не зачёркнутая', async () => {
      const { loadRouteDetail } = await import('@/lib/routes/route-detail');
      type Detail = { offers?: Array<{ tourId: number; priceBase: number | null }> };
      const read = async (arkId: string): Promise<Detail> => {
        const r = (await loadRouteDetail(arkId, { explain: false, countView: false })) as unknown as { data?: Detail } & Detail;
        return r.data ?? r;
      };
      const ark = await read(id.ark);
      expect(ark.offers?.map((o) => o.tourId)).toEqual([Number(id.arkTour)]);
      const two = await read(id.two);
      expect(two.offers?.length).toBe(3);
      const cheap = two.offers!.find((o) => o.tourId === Number(id.cheapWithOld))!;
      expect(cheap.priceBase).toBe(9500);
      expect(cheap).not.toHaveProperty('effectivePrice');
    });

    it('срок в днях из паспорта (колонка) виден на карточке и в каталоге; «1 день» уступает записанным часам (30.12)', async () => {
      const { loadRouteDetail } = await import('@/lib/routes/route-detail');
      type Detail = { durationDays?: number | null; durationHours?: number | null };
      const set = (days: number | null, hours: number | null, meta: number | null) => pool.query(
        `UPDATE kamchatka_routes
            SET duration_days = $2::int, duration_hours = $3::numeric,
                metadata = CASE WHEN $4::int IS NULL THEN COALESCE(metadata, '{}'::jsonb) - 'duration_days'
                               ELSE COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('duration_days', $4::int) END
          WHERE ark_id = $1::uuid`, [id.ark, days, hours, meta]);
      const shown = async () => {
        const r = (await loadRouteDetail(id.ark, { explain: false, countView: false })) as unknown as { data?: Detail } & Detail;
        const card = r.data ?? r;
        const { items } = await queryCatalog(schema.parse({ kind: 'route', limit: '2000' }));
        const tile = items.find((i) => i.id === id.ark)!;
        return [[card.durationDays, card.durationHours], [tile.durationDays, tile.durationHours]];
      };
      try {
        await set(2, null, null);
        expect(await shown()).toEqual([[2, null], [2, null]]);
        await set(1, 7, null);
        expect(await shown()).toEqual([[null, 7], [null, 7]]);
        await set(1, null, null);
        expect(await shown()).toEqual([[1, null], [1, null]]);
        await set(5, null, 3);
        expect(await shown()).toEqual([[3, null], [3, null]]);
      } finally {
        await set(null, null, null);
      }
      expect(await shown()).toEqual([[null, null], [null, null]]);
    });

    it('карточка маршрута: паспорт реестра, к ней не привязанный, доходит до карточки разобранным (1478, #3568)', async () => {
      const { loadRouteDetail } = await import('@/lib/routes/route-detail');
      const P = 'https://visitkamchatka.ru/upload/route_passports/';
      await pool.query(
        `UPDATE kamchatka_routes SET registry_passports = $2::jsonb WHERE ark_id = $1`,
        [id.ark, JSON.stringify([
          { url: `${P}vilyuchinsky_pereval_avto.pdf`, km: 76, side: 'в обе стороны', label: null },
          { url: 'javascript:alert(1)', km: 1, side: null, label: null },
        ])],
      );
      try {
        type Detail = { registryPassports?: unknown };
        const r = (await loadRouteDetail(id.ark, { explain: false, countView: false })) as unknown as { data?: Detail } & Detail;
        expect((r.data ?? r).registryPassports).toEqual([
          { url: `${P}vilyuchinsky_pereval_avto.pdf`, km: 76, side: 'в обе стороны', label: null },
        ]);
      } finally {
        await pool.query(`UPDATE kamchatka_routes SET registry_passports = NULL WHERE ark_id = $1`, [id.ark]);
      }
      // База держит форму: не список — отказ.
      await expect(pool.query(
        `UPDATE kamchatka_routes SET registry_passports = '{"url":"x"}'::jsonb WHERE ark_id = $1`, [id.ark],
      )).rejects.toThrow(/kamchatka_routes_registry_passports_array/);
    });
  });

  it('паспорт реестра доходит до агентов: маршруты места, маршрут по названию, документ MCP, поиск Кузьмича (#3568, «1 да»)', async () => {
    const P = 'https://visitkamchatka.ru/upload/route_passports/';
    const refs = [{ url: `${P}vilyuchinsky_pereval_avto.pdf`, km: 76, side: 'в обе стороны', label: null }];
    const CLAUSE = 'в официальном паспорте — 76 км в обе стороны; маршрут в паспорте может отличаться от этого маршрута каталога';
    // Маршрут через вулкан сцены — с паспортом; отдельный маршрут с узнаваемым
    // названием — для поиска по имени (слова «Т Путь через вулкан» общие).
    await pool.query(
      `UPDATE kamchatka_routes SET registry_passports = $1::jsonb, distance_km = 12.1 WHERE title = 'Т Путь через вулкан'`,
      [JSON.stringify(refs)],
    );
    await pool.query(
      `INSERT INTO kamchatka_routes (category, title, slug, is_visible, distance_km, distance_note, registry_passports)
       VALUES ('hiking', 'Перевал Пробный', 'pereval-probnyj', TRUE, 12.1, 'в одну сторону', $1::jsonb)`,
      [JSON.stringify(refs)],
    );
    try {
      const { placeRoutesFor, placeRoutesLines } = await import('@/lib/places/place-routes');
      const routes = await placeRoutesFor('place-volc');
      expect(routes).not.toBeNull();
      expect(placeRoutesLines(routes!).join('\n')).toContain(`«Т Путь через вулкан», длина маршрута 12.1 км (${CLAUSE})`);

      const { routesNamedBy, namedRouteFactsLine } = await import('@/lib/kuzmich/guardian-context');
      const named = await routesNamedBy('Перевал Пробный');
      expect(named?.map((r) => r.title)).toEqual(['Перевал Пробный']);
      expect(namedRouteFactsLine(named![0])).toContain(
        `дистанция 12.1 км в одну сторону. В${CLAUSE.slice(1)} — паспорт (PDF): ${P}vilyuchinsky_pereval_avto.pdf`,
      );

      const { fetchDocument } = await import('@/lib/mcp/connector-tools');
      const doc = await fetchDocument('route:pereval-probnyj', 'https://vedarai.ru');
      expect(doc.text).toContain(`Дистанция: 12.1 км в одну сторону\nВ${CLAUSE.slice(1)} — паспорт (PDF): ${P}vilyuchinsky_pereval_avto.pdf\n`);

      const { searchRoutes } = await import('@/lib/ai/route-knowledge');
      expect(await searchRoutes('Перевал Пробный')).toContain(`В${CLAUSE.slice(1)} — паспорт (PDF): ${P}vilyuchinsky_pereval_avto.pdf`);
    } finally {
      await pool.query(`DELETE FROM kamchatka_routes WHERE slug = 'pereval-probnyj'`);
      await pool.query(
        `UPDATE kamchatka_routes SET registry_passports = NULL, distance_km = NULL WHERE title = 'Т Путь через вулкан'`,
      );
    }
  });

  // Слой карты собран по places.id, а id выдачи — places.ark_id (#4941).
  it('у места есть номер слоя карты, у маршрута его нет', async () => {
    const { items } = await queryCatalog(schema.parse({ limit: '2000', hasCoords: 'true' }));
    const { rows } = await pool.query<{ id: string; ark_id: string }>('SELECT id::text, ark_id::text FROM places WHERE is_visible AND merged_into_id IS NULL');
    const places = items.filter((i) => i.kind === 'place');
    expect(places.length).toBeGreaterThan(0);
    for (const p of places) expect(p.placeId, p.title).toBe(rows.find((r) => r.ark_id === p.id)?.id);
    expect(items.filter((i) => i.kind === 'route').every((i) => i.placeId === null)).toBe(true);
  });

  it('вид, которого на пути нет, — пусто, а не всё подряд', async () => {
    expect(await titles({ place_type: 'geyser', hasCoords: 'true' })).toEqual({ titles: [], total: 0 });
  });

  it('без параметра — прежняя выдача: все видимые маршруты с координатами, и «рядом» тоже', async () => {
    const r = await titles({ kind: 'route', hasCoords: 'true' });
    const expected = ROUTES.filter(([, , , visible, coords]) => visible && coords).map(([t]) => t).sort();
    expect(r.titles).toEqual(expected);
    expect(r.titles).toContain('Т Вулкан только рядом');
    // Прямой счёт по VIEW — то же число: параметр ничего не добавляет к прежним вызовам.
    const direct = await pool.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM agent_route_knowledge
        WHERE is_visible = TRUE AND kind = 'route' AND lat IS NOT NULL AND lng IS NOT NULL`,
    );
    expect(r.total).toBe(direct.rows[0].n);
  });

  // Поиск на карте находит место и по другому имени (#4932). Судится сам запрос:
  // ключ — id каталога, слитые и скрытые места имён не отдают.
  it('другие имена видимых мест — по id каталога; у слитого и скрытого места их нет', async () => {
    const { PLACE_ALIASES_SQL } = await import('@/lib/places/aliases');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const add = async (id: string, extra: string) => (await client.query<{ ark_id: string }>(
        `INSERT INTO places (id, ark_id, name, lat, lng, location_type, is_visible, merged_into_id)
         VALUES ($1::text, gen_random_uuid(), $1::text, 53.2, 158.8, 'volcano', ${extra}) RETURNING ark_id::text`, [id])).rows[0].ark_id;
      const seen = await add('место-с-именами', 'TRUE, NULL');
      const hidden = await add('место-скрытое', 'FALSE, NULL');
      const merged = await add('место-слитое', 'TRUE, gen_random_uuid()');
      await client.query(
        `INSERT INTO place_aliases (place_id, alias) VALUES ('место-с-именами', 'Вторая'), ('место-с-именами', 'Авача'),
         ('место-скрытое', 'Скрытая'), ('место-слитое', 'Слитая')`);
      const { rows } = await client.query<{ id: string; aliases: string[] }>(PLACE_ALIASES_SQL);
      const byId = new Map(rows.map((r) => [r.id, r.aliases]));
      expect(byId.get(seen)).toEqual(['Авача', 'Вторая']);
      expect(byId.has(hidden)).toBe(false);
      expect(byId.has(merged)).toBe(false);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  // ── Туры на плитке места (слово владельца 20.11) ─────────────────────────
  //
  // «На карточки мест нужно добавить туры, если они есть»: плитка места в
  // каталоге называет число туров тем же отбором, что блок «Туры к этому
  // месту» на странице места. Судится сам queryCatalog на схеме прода.
  describe('число туров к месту на плитке каталога (20.11)', () => {
    const created = { tours: [] as string[], partners: [] as string[], routes: [] as string[], places: [] as string[] };
    const ark: Record<string, string> = {};

    beforeAll(async () => {
      const partner = await pool.query<{ id: string }>(
        `INSERT INTO partners (name, slug, category, contact, contacts, is_public, status)
         VALUES ('тт-компания', 'тт-компания', 'operator', '{}'::jsonb, '{}'::jsonb, TRUE, 'active') RETURNING id::text`,
      );
      const op = partner.rows[0].id;
      created.partners.push(op);
      for (const key of ['a', 'b']) {
        const r = await pool.query<{ ark_id: string }>(
          `INSERT INTO places (id, ark_id, name, lat, lng, location_type, is_visible)
           VALUES ($1::text, gen_random_uuid(), $2::text, 53.2, 158.8, 'volcano', TRUE) RETURNING ark_id::text`,
          [`place-tt-${key}`, `ТТ место ${key}`],
        );
        created.places.push(`place-tt-${key}`);
        ark[key] = r.rows[0].ark_id;
      }
      const route = async (title: string, kind: string) => {
        const r = await pool.query<{ id: string }>(
          `INSERT INTO kamchatka_routes (category, title, slug, is_visible) VALUES ('hiking', $1::text, $1::text, TRUE) RETURNING id::text`,
          [title],
        );
        await pool.query(
          `INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES ($1::uuid, 'place-tt-a', 0, $2)`,
          [r.rows[0].id, kind],
        );
        created.routes.push(r.rows[0].id);
        return r.rows[0].id;
      };
      const tour = async (title: string, opts: { route?: string; main?: string; published?: boolean }) => {
        const r = await pool.query<{ id: string }>(
          `INSERT INTO operator_tours (operator_id, title, base_price, price_unit, max_participants,
                                       is_active, is_published, activity_type, duration_hours, route_id, main_place_id)
           VALUES ($1, $2, 5000, 'per_person', 10, TRUE, $3, 'hiking', 6, $4::uuid, $5) RETURNING id::text`,
          [op, title, opts.published ?? true, opts.route ?? null, opts.main ?? null],
        );
        created.tours.push(r.rows[0].id);
      };
      const way = await route('ТТ путь через место', 'waypoint');
      const unknown = await route('ТТ связь не размечена', 'unknown');
      const near = await route('ТТ место рядом', 'nearby');
      // Главное место и точка пути одного тура — один тур, а не два.
      await tour('ТТ главное место и путь', { main: 'place-tt-a', route: way });
      await tour('ТТ по пути', { route: way });
      // В блок «Туры к этому месту» не входят — и в число тоже.
      await tour('ТТ неразмеченная связь', { route: unknown });
      await tour('ТТ рядом', { route: near });
      await tour('ТТ черновик', { main: 'place-tt-a', published: false });
    });

    afterAll(async () => {
      await pool.query('DELETE FROM operator_tours WHERE id = ANY($1::bigint[])', [created.tours]);
      await pool.query('DELETE FROM route_waypoints WHERE route_id = ANY($1::uuid[])', [created.routes]);
      await pool.query('DELETE FROM kamchatka_routes WHERE id = ANY($1::uuid[])', [created.routes]);
      await pool.query('DELETE FROM partners WHERE id = ANY($1::uuid[])', [created.partners]);
      await pool.query('DELETE FROM places WHERE id = ANY($1::text[])', [created.places]);
    });

    async function placeTours(): Promise<Record<string, number | null | undefined>> {
      const { items } = await queryCatalog(schema.parse({ kind: 'place', limit: '2000' }));
      return Object.fromEntries(items.filter((i) => i.title.startsWith('ТТ ')).map((i) => [i.title, i.placeTours]));
    }

    it('туры по главному месту и по точке пути; «рядом», неразмеченная связь и черновик — нет; без туров — 0', async () => {
      expect(await placeTours()).toEqual({ 'ТТ место a': 2, 'ТТ место b': 0 });
    });

    // #5003: список, сравнение, даты и план называют закрытое место сами.
    it('ответ агенту о туре несёт статус его главного места; черновик и чужой номер — нет', async () => {
      await pool.query(
        `INSERT INTO location_real_time_status (agent_route_id, is_open, recommender_status, updated_at)
         VALUES ($1::uuid, FALSE, 'red', NOW())
         ON CONFLICT (agent_route_id) DO UPDATE SET is_open = FALSE, recommender_status = 'red', updated_at = NOW()`,
        [ark.a],
      );
      const { withTourPlaces } = await import('@/lib/kuzmich/tour-places-note');
      const [main, way, , , draft] = created.tours;
      const text = await withTourPlaces(`ID${main}: тур\nID${way}: тур\nID${draft}: черновик\nID999999999`);
      expect(text).toContain(`- «ТТ место a» (ID${main}): сегодня отмечено ЗАКРЫТЫМ (статус для выхода КРАСНЫЙ).`);
      expect(text).toContain(`главное место не записано, статуса нет: ID${way}.`);
      expect(text).toContain(`на витрине сейчас нет, статуса нет: ID${draft}, ID999999999.`);
      await pool.query('DELETE FROM location_real_time_status WHERE agent_route_id = $1::uuid', [ark.a]);
    });

    it('ленты предупреждений: время опроса читается из журнала', async () => {
      const { loadWarningSourcesLine, WARNING_SOURCES_NOT_READ } = await import('@/lib/safety/source-freshness');
      expect(await loadWarningSourcesLine()).not.toContain(WARNING_SOURCES_NOT_READ);
    });

    it('число — то же, что блок «Туры к этому месту» на странице места', async () => {
      const { loadPlaceTours, goesToPlace } = await import('@/lib/places/place-tours');
      const r = await loadPlaceTours('place-tt-a');
      expect(r.state).toBe('ok');
      const onPage = r.state === 'ok' ? r.offers.filter(goesToPlace).length : -1;
      expect((await placeTours())['ТТ место a']).toBe(onPage);
    });

    // 25.12: плашка маршрута знала тур по записанной связи, а «Есть туры» и
    // фильтр по цене — нет; цена за машину стояла без единицы.
    it('маршрут с туром по записанной связи: плашка, «Есть туры» и фильтр по цене — один набор', async () => {
      const read = async (params: Record<string, string>) =>
        (await queryCatalog(schema.parse({ kind: 'route', limit: '2000', ...params }))).items.filter((i) => i.title.startsWith('ТТ '));
      const all = await read({});
      const way = all.find((i) => i.title === 'ТТ путь через место');
      expect(way).toMatchObject({ tourCount: 2, minTourPrice: 5000, tourPrice: { priceFrom: 5000, tours: 2 } });
      const withTours = all.filter((i) => (i.tourCount ?? 0) > 0).map((i) => i.title).sort();
      expect((await read({ has_tours: '1' })).map((i) => i.title).sort()).toEqual(withTours);
      expect((await read({ price_max: '5000' })).map((i) => i.title)).toContain('ТТ путь через место');
      expect((await read({ price_min: '5001' })).map((i) => i.title)).not.toContain('ТТ путь через место');
    });

    it('единица цены не записана — «за человека», как во вьюхе: и у маршрута, и у места', async () => {
      await pool.query(`UPDATE operator_tours SET price_unit = NULL WHERE id = ANY($1::bigint[])`, [created.tours]);
      try {
        const route = (await queryCatalog(schema.parse({ kind: 'route', limit: '2000' }))).items.find((i) => i.title === 'ТТ путь через место');
        const place = (await queryCatalog(schema.parse({ kind: 'place', limit: '2000' }))).items.find((i) => i.title === 'ТТ место a');
        expect(route).toMatchObject({ tourCount: 2, minTourPrice: 5000, tourPrice: { priceFrom: 5000, tours: 2 } });
        expect(place).toMatchObject({ tourCount: 2, minTourPrice: 5000 });
      } finally {
        await pool.query(`UPDATE operator_tours SET price_unit = 'per_person' WHERE id = ANY($1::bigint[])`, [created.tours]);
      }
    });

    it('цена за машину в плашку «от» не идёт — ни у маршрута, ни у места', async () => {
      await pool.query(`UPDATE operator_tours SET price_unit = 'per_tour' WHERE id = ANY($1::bigint[])`, [created.tours]);
      try {
        const route = (await queryCatalog(schema.parse({ kind: 'route', limit: '2000' }))).items.find((i) => i.title === 'ТТ путь через место');
        const place = (await queryCatalog(schema.parse({ kind: 'place', limit: '2000' }))).items.find((i) => i.title === 'ТТ место a');
        expect(route).toMatchObject({ tourCount: 2, minTourPrice: null });
        expect(place).toMatchObject({ tourCount: 2, minTourPrice: null });
      } finally {
        await pool.query(`UPDATE operator_tours SET price_unit = 'per_person' WHERE id = ANY($1::bigint[])`, [created.tours]);
      }
    });

    it('число не прочиталось — каталог отвечает, у мест null, причина и SQLSTATE в логе', async () => {
      const { pool: appPool } = await import('@/lib/db-pool');
      const real = appPool.query.bind(appPool);
      const spy = vi.spyOn(appPool, 'query').mockImplementation(((text: unknown, ...rest: unknown[]) => {
        if (typeof text === 'string' && text.includes('COUNT(DISTINCT ot.id)')) {
          return Promise.reject(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }));
        }
        return (real as (...a: unknown[]) => unknown)(text, ...rest);
      }) as never);
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        expect(await placeTours()).toEqual({ 'ТТ место a': null, 'ТТ место b': null });
        expect(err.mock.calls.find((c) => String(c[0]).includes('число туров мест'))?.[1]).toMatchObject({ sqlstate: '57014' });
      } finally {
        spy.mockRestore();
        err.mockRestore();
      }
    });
  });

  // Лента «Исследовать» на главной (слово владельца 25.11): места владельца
  // читаются тем же каталогом по `places.id` (lib/home/explore-pinned).
  describe('места владельца для главной: отбор по номеру места (25.11)', () => {
    const pinned = (placeIds: string[], params: Record<string, string> = {}) =>
      queryCatalog(schema.parse({ kind: 'place', limit: '10', sort: 'recommended', ...params }), { placeIds });

    it('только названные места и в названном порядке; скрытое, слитое и несуществующее — нет', async () => {
      const ids = ['place-lake', 'place-volc-hidden', 'place-volc', 'place-volc-merged', 'place-nope'];
      const { items, meta } = await pinned(ids);
      expect(items.map((i) => i.title)).toEqual(['place-lake', 'place-volc']);
      expect(items.every((i) => i.kind === 'place')).toBe(true);
      expect(meta.total).toBe(2);
      const back = await pinned(['place-volc', 'place-lake']);
      expect(back.items.map((i) => i.title)).toEqual(['place-volc', 'place-lake']);
    });

    it('маршрут с тем же id VIEW, что у места, местом не становится — и без фильтра вида', async () => {
      // Без `kind`: отбор по местам сам держит «только места», а не опирается
      // на то, что вызывающий не забыл вид.
      const { items } = await queryCatalog(schema.parse({ limit: '10' }), { placeIds: ['place-twin'] });
      expect(items.map((i) => [i.kind, i.title])).toEqual([['place', 'place-twin']]);
    });

    it('адресом каталога отбор не задать: публичная схема его отбрасывает', async () => {
      const all = await queryCatalog(schema.parse({ kind: 'place', limit: '2000', placeIds: 'place-lake' }));
      expect(all.items.length).toBeGreaterThan(1);
    });
  });

  // ── Порядок «Все места» и «Закрыто» на плитке (13.12, Эскиз) ───────────────
  //
  // Первая страница /places состояла из одних вулканов. Теперь «Все места»
  // без фильтров: без снимка — в конец, место с туром — вперёд, дальше виды
  // по очереди. Судится сам queryCatalog на схеме прода (window-функция в
  // ORDER BY, LATERAL с EXISTS по турам, окно до LIMIT).
  describe('порядок «Все места» и «Закрыто» (13.12)', () => {
    const created = { tours: [] as string[], partners: [] as string[], places: [] as string[], photos: [] as string[] };
    const ark: Record<string, string> = {};
    const SCENE: Array<[string, string, boolean, number]> = [
      // [название, вид, есть снимок, длина описания]
      ...Array.from({ length: 10 }, (_, i): [string, string, boolean, number] => [`ПП Вулкан ${String(i + 1).padStart(2, '0')}`, 'volcano', true, 900 - i * 10]),
      ['ПП Озеро А', 'lake', true, 300], ['ПП Озеро Б', 'lake', true, 200], ['ПП Озеро В', 'lake', true, 100],
      ['ПП Источник А', 'hot_spring', true, 300], ['ПП Источник Б', 'hot_spring', true, 200],
      ['ПП Бухта А', 'bay', true, 300], ['ПП Бухта Б', 'bay', true, 200],
      ['ПП Водопад', 'waterfall', true, 300],
      ['ПП Вулкан без снимка', 'volcano', false, 5000],
      ['ПП Озеро без снимка', 'lake', false, 5000],
    ];

    beforeAll(async () => {
      const partner = await pool.query<{ id: string }>(
        `INSERT INTO partners (name, slug, category, contact, contacts, is_public, status)
         VALUES ('пп-компания', 'пп-компания', 'operator', '{}'::jsonb, '{}'::jsonb, TRUE, 'active') RETURNING id::text`,
      );
      const op = partner.rows[0].id;
      created.partners.push(op);
      for (const [title, type, photo, len] of SCENE) {
        const id = `place-${title}`;
        const r = await pool.query<{ ark_id: string }>(
          `INSERT INTO places (id, ark_id, name, description, lat, lng, location_type, is_visible)
           VALUES ($4::text, gen_random_uuid(), $1::text, repeat('я', $2::int), 53.2, 158.8, $3, TRUE) RETURNING ark_id::text`,
          [title, len, type, id],
        );
        created.places.push(id);
        ark[title] = r.rows[0].ark_id;
        if (photo) {
          await pool.query(`INSERT INTO ai_route_images (route_id, model) VALUES ($1::uuid, 'wikimedia')`, [r.rows[0].ark_id]);
          created.photos.push(r.rows[0].ark_id);
        }
      }
      // Туры: к самому «слабому» озеру Б и к последнему вулкану — они выходят вперёд.
      for (const title of ['ПП Озеро В', 'ПП Вулкан 10']) {
        const t = await pool.query<{ id: string }>(
          `INSERT INTO operator_tours (operator_id, title, base_price, price_unit, max_participants,
                                       is_active, is_published, activity_type, duration_hours, main_place_id)
           VALUES ($1, $2, 5000, 'per_person', 10, TRUE, TRUE, 'hiking', 6, $3) RETURNING id::text`,
          [op, `ПП тур ${title}`, `place-${title}`],
        );
        created.tours.push(t.rows[0].id);
      }
      // Закрытое место: запись самого места, is_open = false.
      await pool.query(`INSERT INTO location_real_time_status (agent_route_id, is_open) VALUES ($1::uuid, FALSE)`, [ark['ПП Вулкан 03']]);
      // Место в закрытом парке: свежий пересчёт, закрытие не первой строкой (#4807).
      // Второе — тот же текст, но пересчёт вчерашний: пометки нет.
      for (const [title, age] of [['ПП Вулкан 01', '5 minutes'], ['ПП Вулкан 02', '1 day']]) {
        await pool.query(
          `INSERT INTO location_real_time_status (agent_route_id, is_open, recommender_status, status_reason, active_alerts, updated_at)
           VALUES ($1::uuid, TRUE, 'red', 'place_alert', ARRAY['Лавинная опасность', 'Закрыты природные парки: «Южно-Камчатский»'], NOW() - $2::interval)`,
          [ark[title], age],
        );
      }
    });

    afterAll(async () => {
      await pool.query('DELETE FROM location_real_time_status WHERE agent_route_id = ANY($1::uuid[])', [Object.values(ark)]);
      await pool.query('DELETE FROM operator_tours WHERE id = ANY($1::bigint[])', [created.tours]);
      await pool.query('DELETE FROM ai_route_images WHERE route_id = ANY($1::uuid[])', [created.photos]);
      await pool.query('DELETE FROM partners WHERE id = ANY($1::uuid[])', [created.partners]);
      await pool.query('DELETE FROM places WHERE id = ANY($1::text[])', [created.places]);
    });

    const feed = (page: number, limit = 6, extra: Record<string, string> = {}) =>
      queryCatalog(schema.parse({ kind: 'place', sort: 'recommended', page: String(page), limit: String(limit), ...extra }));
    const mine = (items: Array<{ title: string }>) => items.filter((i) => i.title.startsWith('ПП ')).map((i) => i.title);

    it('первая страница — не одни вулканы: места с туром вперёд, дальше виды по очереди', async () => {
      const { items } = await feed(1, 12);
      const first = items.filter((i) => i.title.startsWith('ПП '));
      expect(first.length).toBe(12);
      // Места с туром — в начале выдачи, хотя «Озеро В» слабее по описанию, а «Вулкан 10» последний.
      expect(first.slice(0, 2).map((i) => i.title).sort()).toEqual(['ПП Вулкан 10', 'ПП Озеро В']);
      const types = new Set(first.map((i) => i.locationType));
      expect(types).toEqual(new Set(['volcano', 'lake', 'hot_spring', 'bay', 'waterfall']));
      expect(first.filter((i) => i.locationType === 'volcano').length).toBeLessThan(first.length);
    });

    it('страницы не пересекаются и ничего не теряют: каждое место ровно один раз', async () => {
      const seen: string[] = [];
      let total = 0;
      for (let page = 1; page <= 20; page++) {
        const r = await feed(page, 6);
        total = r.meta.total;
        if (r.items.length === 0) break;
        seen.push(...r.items.map((i) => i.id));
      }
      expect(seen.length).toBe(total);
      expect(new Set(seen).size).toBe(seen.length);
    });

    it('место без снимка — в конце выдачи, даже с описанием длиннее остальных', async () => {
      const all = mine((await feed(1, 2000)).items);
      expect(all.slice(-2).sort()).toEqual(['ПП Вулкан без снимка', 'ПП Озеро без снимка']);
    });

    it('фильтры по виду честны: «Вулканы» — только вулканы, «Озёра» — только озёра, прежним порядком; «Термальные» — только hot_spring', async () => {
      const v = await feed(1, 2000, { location_type: 'volcano' });
      expect(v.items.every((i) => i.locationType === 'volcano')).toBe(true);
      // Прежний порядок: снимок есть → длиннее описание выше (Вулкан 01 … 10), без снимка — в конце.
      expect(mine(v.items)).toEqual([...Array.from({ length: 10 }, (_, i) => `ПП Вулкан ${String(i + 1).padStart(2, '0')}`), 'ПП Вулкан без снимка']);
      const l = await feed(1, 2000, { location_type: 'lake' });
      expect(l.items.every((i) => i.locationType === 'lake')).toBe(true);
      const h = await feed(1, 2000, { location_type: 'hot_spring' });
      expect(h.items.every((i) => i.locationType === 'hot_spring')).toBe(true);
      expect(mine(h.items)).toEqual(['ПП Источник А', 'ПП Источник Б']);
    });

    it('поиск идёт прежним порядком (озёра со снимком по длине описания, без снимка — в конце), а sort=title — по названию', async () => {
      const r = await queryCatalog(schema.parse({ kind: 'place', q: 'ПП Озеро', sort: 'recommended', limit: '50' }));
      expect(mine(r.items)).toEqual(['ПП Озеро А', 'ПП Озеро Б', 'ПП Озеро В', 'ПП Озеро без снимка']);
      const t = await queryCatalog(schema.parse({ kind: 'place', sort: 'title', limit: '2000' }));
      const titles = mine(t.items);
      expect(titles).toHaveLength(SCENE.length);
      expect(titles.indexOf('ПП Бухта А')).toBeLessThan(titles.indexOf('ПП Вулкан 01'));
    });

    it('«Закрыто»: isOpen === false только у места с записью is_open = false; у остальных — null или true, не false', async () => {
      const { items } = await feed(1, 2000);
      const closed = items.filter((i) => i.isOpen === false).map((i) => i.title);
      expect(closed).toEqual(['ПП Вулкан 03']);
    });

    it('закрытый парк доходит до списка мест словами; вчерашний пересчёт — нет (#4807)', async () => {
      const { items } = await feed(1, 2000);
      const marks = items.filter((i) => mine([i]).length > 0 && i.parkClosure).map((i) => [i.title, i.parkClosure]);
      expect(marks).toEqual([['ПП Вулкан 01', 'Маршруты парка закрыты']]);
    });

    it('сбой подзапроса про туры не прячется: порядок строится одним запросом без N+1', async () => {
      const { pool: appPool } = await import('@/lib/db-pool');
      const spy = vi.spyOn(appPool, 'query');
      try {
        await feed(1, 24);
        const selects = spy.mock.calls.map((c) => String(c[0])).filter((s) => /FROM agent_route_knowledge ark/.test(s));
        // Данные и счёт — два запроса к каталогу, не по запросу на место.
        expect(selects.length).toBeLessThanOrEqual(2);
      } finally {
        spy.mockRestore();
      }
    });
  });
});

/**
 * Миграция 1460 (#3473, решения владельца 16.11) на настоящем PostgreSQL:
 * у «Кальдеры вулкана Узон» уходят ровно две связи скрейпа 656, своя точка
 * маршрута и чужие связи остаются; у Костакана суть получает 752,2 м вместо
 * 752 м с записью журнала происхождения, а суть, переписанная человеком,
 * не трогается. Повторный прогон ничего не меняет.
 */
withPg('миграция 1460: Костакан и связи «Кальдеры вулкана Узон»', () => {
  let pool: Pool;
  const ROUTE = 'bea2638c-1537-4281-ab7c-daa3617d8457';
  const SEMYACHIK = '775aa3de-d278-4398-ac95-40e9ed616957';
  const SPRINGS = '56ffac2b-3ad5-46a2-904e-5c29f3229b12';
  const UZON = '5694d055-0000-4000-8000-000000000001';
  const KOSTAKAN = '1d427c44-9f54-47da-99ff-12231705746b';
  const run1460 = async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    await pool.query(readFileSync(join(process.cwd(), 'migrations', '1460_place_cards_3473.sql'), 'utf-8'));
  };

  beforeAll(async () => {
    const { Pool: PgPool } = await import('pg');
    pool = new PgPool({ connectionString: await createTestDatabase(PG_URL, 'migration_1460_test'), max: 2 });
    await pool.query('TRUNCATE route_waypoints, kamchatka_routes, places, description_provenance CASCADE');
    for (const [id, name] of [[SEMYACHIK, 'Вулкан Большой Семячик'], [SPRINGS, 'Нижне-Семячикские термальные источники'], [UZON, 'Узон']]) {
      await pool.query(
        `INSERT INTO places (id, ark_id, name, lat, lng, location_type) VALUES ($1::text, gen_random_uuid(), $2::text, 54.5, 160.0, 'volcano')`,
        [id, name],
      );
    }
    await pool.query(
      `INSERT INTO places (id, ark_id, name, lat, lng, location_type, essence)
       VALUES ($1::text, gen_random_uuid(), 'Озеро Костакан', 53.8, 158.0, 'lake',
               'Озеро у южного подножия вулкана Бакенинг, в верховьях Средней Авачи, на высоте 752 метра; памятник природы регионального значения.')`,
      [KOSTAKAN],
    );
    await pool.query(
      `INSERT INTO kamchatka_routes (id, category, title, slug, is_visible) VALUES ($1::uuid, 'hiking', 'Кальдера вулкана Узон', 'kaldera-uzon', TRUE)`,
      [ROUTE],
    );
    // Другой маршрут с той же точкой — его связь не трогается.
    const other = await pool.query<{ id: string }>(
      `INSERT INTO kamchatka_routes (category, title, slug, is_visible) VALUES ('hiking', 'Вулкан Большой Семячик', 'semyachik', TRUE) RETURNING id::text`,
    );
    for (const [route, place, pos] of [[ROUTE, UZON, 0], [ROUTE, SPRINGS, 7], [ROUTE, SEMYACHIK, 8], [other.rows[0].id, SEMYACHIK, 0]] as const) {
      await pool.query(
        `INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES ($1::uuid, $2, $3, 'waypoint')`,
        [route, place, pos],
      );
    }
    await run1460();
  });

  afterAll(async () => { await pool?.end(); });

  it('у маршрута остаётся своя точка «Узон»; связь Семячика с его собственным маршрутом цела', async () => {
    const { rows } = await pool.query<{ route_id: string; place_id: string }>(
      'SELECT route_id::text, place_id FROM route_waypoints ORDER BY route_id, position',
    );
    const ofUzon = rows.filter((r) => r.route_id === ROUTE).map((r) => r.place_id);
    expect(ofUzon).toEqual([UZON]);
    expect(rows.filter((r) => r.place_id === SEMYACHIK && r.route_id !== ROUTE)).toHaveLength(1);
  });

  it('Костакан: 752,2 м в сути и запись журнала; повтор ничего не меняет', async () => {
    const read = async () => (await pool.query<{ essence: string }>('SELECT essence FROM places WHERE id = $1', [KOSTAKAN])).rows[0].essence;
    expect(await read()).toContain('на высоте 752,2 метра');
    expect(await read()).not.toMatch(/752 метра/);
    const prov = await pool.query<{ written_by: string }>(
      `SELECT written_by FROM description_provenance WHERE entity_kind = 'place' AND entity_title = 'Озеро Костакан'`,
    );
    expect(prov.rows.map((r) => r.written_by)).toEqual(['owner-decision']);
    await run1460();
    expect(await read()).toContain('на высоте 752,2 метра');
    expect((await pool.query('SELECT 1 FROM description_provenance')).rowCount).toBe(1);
  });

  it('суть, переписанная человеком, не трогается', async () => {
    await pool.query(`UPDATE places SET essence = 'Озеро у вулкана Бакенинг.' WHERE id = $1`, [KOSTAKAN]);
    await run1460();
    expect((await pool.query<{ essence: string }>('SELECT essence FROM places WHERE id = $1', [KOSTAKAN])).rows[0].essence)
      .toBe('Озеро у вулкана Бакенинг.');
  });
});


/**
 * Зона планера на настоящем PostgreSQL (#3394 п.3, слово владельца 19.11
 * «отдельная зона»): Курильское озеро в базе — `western` по району, а день
 * планера у него — южная зона. Предикат исполняется на строках с широтой и
 * записанной зоной, без таблиц: судится сам CASE, как его разберёт сервер.
 */
withPg('зона планера: южная по широте, записанная — иначе', () => {
  let pool: Pool;
  beforeAll(async () => {
    const { Pool: PgPool } = await import('pg');
    pool = new PgPool({ connectionString: PG_URL, max: 1 });
  });
  afterAll(async () => { await pool?.end(); });

  it('Курильское озеро — южной, не западной; Ходутка и город — своей; тур без зоны — только Авачинской', async () => {
    const { zoneMatchSql, plannerZoneSql } = await import('@/lib/planner/zone-match');
    const rows = `(VALUES ('kurile', 51.455::float8, 'western'::text), ('khodutka', 52.06, 'avachinsky'),
                          ('esso', 55.93, 'western'), ('city', 53.01, NULL), ('nolat', NULL, 'western')) AS ark(id, lat, zone)`;
    const zoneOf = async () => (await pool.query<{ id: string; z: string | null }>(
      `SELECT id, ${plannerZoneSql('ark')} AS z FROM ${rows} ORDER BY id`,
    )).rows;
    expect(await zoneOf()).toEqual([
      { id: 'city', z: null }, { id: 'esso', z: 'western' }, { id: 'khodutka', z: 'avachinsky' },
      { id: 'kurile', z: 'southern' }, { id: 'nolat', z: 'western' },
    ]);
    const match = async (zone: string) => (await pool.query<{ id: string }>(
      `SELECT id FROM ${rows} WHERE ${zoneMatchSql('ark', '$1')} ORDER BY id`, [zone],
    )).rows.map((r) => r.id);
    expect(await match('southern')).toEqual(['kurile']);
    expect(await match('western')).toEqual(['esso', 'nolat']);
    expect(await match('avachinsky')).toEqual(['city', 'khodutka']);
  });
});

/**
 * Миграция 1463 (#3467) на настоящем PostgreSQL: у тура «Зеленовские озерки»
 * уходят «радоновая вода» и медицинское обещание, строка «не входит» — без
 * имени комплекса, примечание к цене — одно; повтор ничего не меняет.
 */
withPg('миграция 1463: противоречия в карточке тура «Зеленовские озерки»', () => {
  let pool: Pool;
  beforeAll(async () => {
    const { Pool: PgPool } = await import('pg');
    pool = new PgPool({ connectionString: await createTestDatabase(PG_URL, 'migration_1463_test'), max: 1 });
  });
  afterAll(async () => { await pool?.end(); });

  it('радон и обещание сняты, примечание одно; повтор — без изменений', async () => {
    // Тур заводит сама 1339 (шаблон базы собран из всех миграций): прежний
    // текст оператора возвращается в строку, и миграция судится на нём.
    const seeded = await pool.query(
      `UPDATE operator_tours SET description = $1, not_included = $2, price_note = NULL
        WHERE slug = 'lagexp-zelenovskie-ozerki'`,
      ['Поездка до термальных источников с радоновой водой, где можно отдохнуть.\nВода в этих источниках богата микроэлементами, помогает снять усталость и напряжение, улучшить кровообращение, укрепить иммунитет и повысить общий тонус организма.\nОбед.',
        ['входные билеты в санатории «Раздолье Камчатки» (бассейны с радоновой водой)']],
    );
    expect(seeded.rowCount, 'тур 1339 есть в базе').toBe(1);
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const sql = readFileSync(join(process.cwd(), 'migrations', '1463_content_contradictions_3467.sql'), 'utf8');
    const read = async () => (await pool.query<{ description: string; not_included: string[]; price_note: string | null }>(
      `SELECT description, not_included, price_note FROM operator_tours WHERE slug = 'lagexp-zelenovskie-ozerki'`,
    )).rows[0]!;
    await pool.query(sql);
    const once = await read();
    expect(once.description).toBe('Поездка до термальных источников, где можно отдохнуть.\nОбед.');
    expect(once.not_included).toEqual(['входные билеты в бассейны — оплачиваются на месте']);
    expect(once.price_note).toMatch(/^Куда именно везут, на сайте оператора сказано по-разному/);
    await pool.query(sql);
    expect(await read()).toEqual(once);
  });
});

/**
 * Чужая линия на карточке без своей (29.12): «Мыс Маячный» показывал тропу в
 * Налычеве — у обоих источником записана главная страница портала. Судится
 * карточкой и выгрузкой GPX на настоящей базе, а не текстом запроса.
 */
withPg('карточка без своей линии не берёт чужую по общему адресу сайта', () => {
  let pool: Pool;
  let load: typeof import('@/lib/routes/route-detail').loadRouteDetail;
  let gpx: typeof import('@/app/api/routes/[id]/export/route').GET;
  const line = (lat: number) => JSON.stringify({ type: 'LineString', source: 'osm', coordinates: [[158, lat], [158.01, lat + 0.01], [158.02, lat + 0.02]] });

  beforeAll(async () => {
    const { Pool: PgPool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, 'borrowed_line_test');
    pool = new PgPool({ connectionString: dbUrl, max: 2 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    vi.resetModules();
    ({ loadRouteDetail: load } = await import('@/lib/routes/route-detail'));
    ({ GET: gpx } = await import('@/app/api/routes/[id]/export/route'));
    await pool.query('TRUNCATE route_waypoints, kamchatka_routes, places CASCADE');
  });
  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await appPool.end();
    await pool?.end();
  });

  async function add(title: string, url: string | null, o: { lat?: number; ark?: boolean; mergedInto?: string; meta?: object } = {}): Promise<string> {
    const { rows } = await pool.query<{ id: string; card: string }>(
      `INSERT INTO kamchatka_routes (id, ark_id, title, slug, category, source_url, geometry, is_visible, merged_into_id, metadata)
       VALUES (gen_random_uuid(), CASE WHEN $5 THEN gen_random_uuid() END, $1, $1, 'trekking', $2, $3::jsonb, TRUE, $4::uuid, $6::jsonb)
       RETURNING id::text AS id, COALESCE(ark_id, id)::text AS card`,
      [title, url, o.lat === undefined ? null : line(o.lat), o.mergedInto ?? null, o.ark ?? false, JSON.stringify(o.meta ?? {})]);
    return o.mergedInto === undefined ? rows[0]!.card : rows[0]!.id;
  }
  /** Широта начала линии на карточке и в GPX; null — линии нет. */
  async function seen(id: string): Promise<{ card: number | null; gpx: number | null }> {
    const r = await load(id, { explain: false, countView: false });
    if (r.kind !== 'found') throw new Error(`карточка ${id}: ${r.kind}`);
    const track = (r.data as { track: Array<[number, number]> | null }).track;
    const res = await gpx(new Request(`http://t/api/routes/${id}/export`) as never, { params: Promise.resolve({ id }) });
    const m = (await res.text()).match(/<trkpt lat="([\d.]+)"/);
    return { card: track?.length ? track[0]![0] : null, gpx: m ? Number(m[1]) : null };
  }

  it('главная страница портала и страница со многими линиями не связывают; своя страница — связывает', async () => {
    const ROOT = 'https://portal.example';
    await add('nalychevo', ROOT, { lat: 53.42 });
    const cape = await add('mys', ROOT);
    const capeSlash = await add('mys-slash', `${ROOT}/`);
    await add('root-slash', `${ROOT}/`, { lat: 54 });
    expect(await seen(cape)).toEqual({ card: null, gpx: null });
    expect(await seen(capeSlash)).toEqual({ card: null, gpx: null });

    const LIST = `${ROOT}/dostoprimechatelnosti`;
    await add('list-a', LIST, { lat: 51.5 });
    await add('list-b', LIST, { lat: 56.05 });
    expect(await seen(await add('list-c', LIST))).toEqual({ card: null, gpx: null });

    const PAGE = `${ROOT}/routes/zamok`;
    const twin = await add('twin', PAGE, { lat: 52.5 });
    await add('twin-merged', PAGE, { lat: 55, mergedInto: twin });
    expect(await seen(await add('bez-linii', PAGE))).toEqual({ card: 52.5, gpx: 52.5 });
    expect(await seen(await add('zapret', PAGE, { meta: { line_source: 'owner-decision' } }))).toEqual({ card: null, gpx: null });
  });

  it('своя линия и явная связь остаются, в том числе у маршрута со вторым номером', async () => {
    const PAGE = 'https://portal.example/routes/dva';
    const own = await add('own-ark', PAGE, { lat: 52.1, ark: true });
    await add('own-neighbour', PAGE, { lat: 52.9 });
    expect(await seen(own)).toEqual({ card: 52.1, gpx: 52.1 });

    // Слитая копия с тем же номером: её линия и имя на карточку и в файл не идут.
    const bare = await add('bare-ark', null, { ark: true });
    const copy = await add('bare-ark-copy', null, { lat: 55.5, mergedInto: bare });
    await pool.query('UPDATE kamchatka_routes SET ark_id = $2::uuid WHERE id = $1::uuid', [copy, bare]);
    // Живая строка записана последней: прежнее условие брало первую, то есть копию.
    await pool.query('UPDATE kamchatka_routes SET updated_at = NOW() WHERE ark_id = $1::uuid AND merged_into_id IS NULL', [bare]);
    expect(await seen(bare)).toEqual({ card: null, gpx: null });

    const linked = await add('linked', 'https://portal.example');
    await add('linked-track', null, { lat: 57, meta: { place_ark_id: linked } });
    expect(await seen(linked)).toEqual({ card: 57, gpx: 57 });
  });

  it('1636: чужая линия четырёх маршрутов снята, хозяин линии и исправленное человеком остаются', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const sql = readFileSync(join(process.cwd(), 'migrations', '1636_four_foreign_route_lines.sql'), 'utf8');
    const FOREIGN: Array<[string, string, number[], number[], number]> = [
      ['paratunka', 'mutnovskaya-geoes-marshrut', [158.234111, 52.945369], [158.201138, 52.540342], 59],
      ['kamchatka-na-dalnih-beregah', 'mys-kekurnyj-marshrut', [158.647385, 53.013286], [158.554945, 52.414304], 68.6],
      ['ozero-nachikinskoe-16202bef', 'bolshie-bannye-termalnye-istochniki-marshrut', [157.794528, 53.020411], [157.837282, 52.861921], 28.1],
      ['ozero-prilivnoe-khalaktyrskiy-plyazh', 'dembelskij-kamen-marshrut', [158.714187741, 53.015783634], [158.697084635, 53.01015328], 11.3],
    ];
    const set = (slug: string, a: number[], b: number[], km: number) => pool.query(
      `UPDATE kamchatka_routes SET geometry = $2::jsonb, distance_km = $3, elevation_gain_m = 335, metadata = '{"track":[[1,2]]}'::jsonb WHERE slug = $1`,
      [slug, JSON.stringify({ type: 'LineString', source: 'external', coordinates: [a, b] }), km]);
    const state = async () => Object.fromEntries((await pool.query<{ slug: string }>(
      `SELECT slug, geometry IS NOT NULL AS line, metadata ? 'track' AS copy, distance_km::float8 AS km, elevation_gain_m AS gain, updated_at::text AS stamp
         FROM kamchatka_routes WHERE slug = ANY($1)`, [FOREIGN.flatMap(([f, o]) => [f, o])])).rows.map((r) => [r.slug, r]));
    const ids: Record<string, string> = {};
    for (const [slug, owner, a, b, km] of FOREIGN) {
      ids[slug] = await add(slug, null); await add(owner, null);
      await set(slug, a, b, km); await set(owner, a, b, km);
    }
    await pool.query(sql);
    const after = await state();
    for (const [slug, owner, , , km] of FOREIGN) {
      expect(after[slug], slug).toMatchObject({ line: false, copy: false, gain: null, km: km === 11.3 ? 11.3 : null });
      expect(after[owner], owner).toMatchObject({ line: true, gain: 335, km });
      expect(await seen(ids[slug]!), slug).toEqual({ card: null, gpx: null });
    }
    await pool.query(sql);
    expect(await state()).toEqual(after);

    // Свою, другую линию и длину с пометкой миграция не трогает.
    await set('paratunka', [158.234111, 52.945369], [158.25, 52.96], 3);
    await set('kamchatka-na-dalnih-beregah', [158.647385, 53.013286], [158.554945, 52.414304], 68.6);
    await pool.query(`UPDATE kamchatka_routes SET distance_note = 'в одну сторону' WHERE slug = 'kamchatka-na-dalnih-beregah'`);
    await pool.query(sql);
    const own = await state();
    expect(own['paratunka']).toMatchObject({ line: true, km: 3 });
    expect(own['kamchatka-na-dalnih-beregah']).toMatchObject({ line: false, km: 68.6 });
  });
});
