/**
 * «Куда водит» на странице компании — отбор мест на настоящем PostgreSQL
 * (часть 3 шаблона лендинга, задание Фло 05.12).
 *
 * Мок ответил бы на любой SQL, поэтому связи судятся здесь: место попадает в
 * блок только по записанной связи тура компании — главное место или точка пути
 * маршрута с родом `waypoint`; «рядом», скрытое и слитое место, удалённый тур и
 * чужая компания — нет. Тур без живого места назван строкой без статуса.
 * Статус дня — правило карточки места: свежий красный с предупреждением,
 * зелёный, устаревший пересчёт — «не знаем».
 *
 * Своя база `landing_places_test`. Запуск ТРЕБУЕТ базы:
 * KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[landing-places.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'landing_places_test';
const OPERATOR = 'c3100000-0000-4000-8000-000000000001';
const OTHER = 'c3100000-0000-4000-8000-000000000002';
const ROUTE = 'c3100000-0000-4000-8000-0000000000aa';

/** Места сцены: id, ark, видимость, слияние. */
const P = {
  main: { id: 'lp-main-volcano', ark: 'c3100000-0000-4000-8000-000000000101', type: 'volcano' },
  way: { id: 'lp-waypoint-lake', ark: 'c3100000-0000-4000-8000-000000000102', type: 'lake' },
  near: { id: 'lp-nearby-spring', ark: 'c3100000-0000-4000-8000-000000000103', type: 'hot_spring' },
  hidden: { id: 'lp-hidden-cape', ark: 'c3100000-0000-4000-8000-000000000104', type: 'cape' },
  stale: { id: 'lp-stale-bay', ark: 'c3100000-0000-4000-8000-000000000105', type: 'bay' },
  deletedTour: { id: 'lp-deleted-tour-place', ark: 'c3100000-0000-4000-8000-000000000106', type: 'lake' },
  other: { id: 'lp-other-company-place', ark: 'c3100000-0000-4000-8000-000000000107', type: 'lake' },
};

withPg('«Куда водит»: места туров компании по записанным связям, статус дня — правилом карточки места', () => {
  let pool: import('pg').Pool;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';

    for (const [id, slug] of [[OPERATOR, 'test-lp-operator'], [OTHER, 'test-lp-other']]) {
      await pool.query(
        `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
         VALUES ($1, $2, 'guide', '{}'::jsonb, $2, TRUE, TRUE, 'active')`,
        [id, slug],
      );
    }
    for (const p of Object.values(P)) {
      await pool.query(
        `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
         VALUES ($1, $1, 53.2, 158.8, $2, $3, 'avachinsky', $4)`,
        [p.id, p.ark, p.type, p.id !== P.hidden.id],
      );
    }
    // Свежий красный с предупреждением; зелёный; пересчёт сутки назад.
    await pool.query(
      `INSERT INTO location_real_time_status (agent_route_id, recommender_status, active_alerts, updated_at)
       VALUES ($1, 'red', ARRAY['Вулкан — не приближаться (тест)'], NOW() AT TIME ZONE 'UTC'),
              ($2, 'green', ARRAY[]::text[], NOW() AT TIME ZONE 'UTC'),
              ($3, 'green', ARRAY[]::text[], (NOW() - INTERVAL '1 day') AT TIME ZONE 'UTC')`,
      [P.main.ark, P.way.ark, P.stale.ark],
    );
    await pool.query(
      `INSERT INTO kamchatka_routes (id, category, title, zone, is_visible)
       VALUES ($1, 'trekking', 'Маршрут сцены «Куда водит» (тест)', 'avachinsky', TRUE)`,
      [ROUTE],
    );
    await pool.query(
      `INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES
         ($1, $2, 0, 'waypoint'),
         ($1, $3, 1, 'nearby')`,
      [ROUTE, P.way.id, P.near.id],
    );
    const tour = async (operator: string, title: string, opts: { main?: string; route?: string; deleted?: boolean; season?: string }) => {
      await pool.query(
        `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                     main_place_id, route_id, season_start, is_active, is_published, deleted_at)
         VALUES ($1, $2, $3, 'trekking', 1000, 'per_person', $4, $5, $6::date, TRUE, TRUE,
                 CASE WHEN $7 THEN NOW() ELSE NULL END)`,
        [operator, title, `lp-${title.replace(/\s+/g, '-').toLowerCase()}`, opts.main ?? null, opts.route ?? null,
          opts.season ?? null, opts.deleted === true],
      );
    };
    // Порядок страницы — по сезону: маршрут раньше вулкана.
    await tour(OPERATOR, 'LP тур по маршруту', { route: ROUTE, season: '2027-06-01' });
    await tour(OPERATOR, 'LP тур к вулкану', { main: P.main.id, season: '2027-07-01' });
    await tour(OPERATOR, 'LP тур к бухте', { main: P.stale.id, season: '2027-08-01' });
    await tour(OPERATOR, 'LP тур к скрытому мысу', { main: P.hidden.id, season: '2027-09-01' });
    await tour(OPERATOR, 'LP удалённый тур', { main: P.deletedTour.id, deleted: true });
    await tour(OTHER, 'LP чужой тур', { main: P.other.id });
  }, 300_000);

  afterAll(async () => {
    await pool?.end();
    const { pool: appPool } = await import('@/lib/db-pool');
    await (appPool as unknown as { end?: () => Promise<void> }).end?.();
  });

  it('места — главное и точка пути, в порядке туров страницы; «рядом», скрытое, удалённый и чужой тур — нет', async () => {
    const { loadLandingPlaces } = await import('@/lib/operators/landing-places');
    const r = await loadLandingPlaces(OPERATOR);
    expect(r.state).toBe('ok');
    if (r.state !== 'ok') return;
    expect(r.places.map((p) => p.id)).toEqual([P.way.id, P.main.id, P.stale.id]);
    // Тур без живого места назван строкой, карточка ему не придумана.
    expect(r.toursWithoutPlace).toEqual(['LP тур к скрытому мысу']);
  });

  it('статус дня — правило и слова карточки места; устаревший пересчёт — «не знаем» без прошлой причины', async () => {
    const { loadLandingPlaces } = await import('@/lib/operators/landing-places');
    const r = await loadLandingPlaces(OPERATOR);
    if (r.state !== 'ok') throw new Error('места не прочитаны');
    const by = Object.fromEntries(r.places.map((p) => [p.id, p]));
    expect(by[P.main.id]).toMatchObject({ level: 'red', answer: 'Сегодня там опасно', reason: 'Вулкан — не приближаться (тест)', type: 'вулкан' });
    expect(by[P.way.id]).toMatchObject({ level: 'green', answer: 'Предупреждений по месту нет', reason: null });
    expect(by[P.stale.id]).toMatchObject({ level: 'unknown', answer: 'Обстановку сейчас не знаем', reason: null });
    // Ссылка — канонический адрес карточки места: ЧПУ, без него ark_id (как canonical самой карточки).
    const { rows: [slugRow] } = await pool.query<{ slug: string | null }>('SELECT slug FROM places WHERE id = $1', [P.main.id]);
    expect(by[P.main.id].href).toBe(`/places/${slugRow.slug || P.main.ark}`);
    // Время пересчёта — с поясом, свежее: подпись «сводки пересчитаны …» не врёт о давности.
    expect(r.checkedAt).toMatch(/Z$|[+-]\d\d:?\d\d$/);
    expect(Date.now() - Date.parse(String(r.checkedAt))).toBeLessThan(10 * 60 * 1000);
  });

  // Часть 4: «отзывов о турах нет» — по живым отзывам, а не по счёту partners.review_count.
  it('живые отзывы о компании: видимый о туре и публичный о гиде считаются; скрытый, непубличный и чужой — нет', async () => {
    const { operatorReviewCountSql } = await import('@/lib/operators/landing-places');
    const count = async (id: string) => (await pool.query<{ n: string }>(
      `SELECT ${operatorReviewCountSql('partners')} AS n FROM partners WHERE id = $1`, [id],
    )).rows[0].n;
    expect(await count(OPERATOR)).toBe('0');
    const { rows: [t] } = await pool.query<{ id: string }>(`SELECT id::text FROM operator_tours WHERE operator_id = $1 AND deleted_at IS NULL LIMIT 1`, [OPERATOR]);
    const { rows: [o] } = await pool.query<{ id: string }>(`SELECT id::text FROM operator_tours WHERE operator_id = $1 LIMIT 1`, [OTHER]);
    await pool.query(
      `INSERT INTO operator_tour_reviews (tour_id, author_name, rating, comment, is_hidden) VALUES
         ($1, 'Т', 5, 'видимый', FALSE), ($1, 'Т', 1, 'скрытый', TRUE), ($2, 'Т', 5, 'чужой', FALSE)`,
      [t.id, o.id],
    );
    expect(await count(OPERATOR)).toBe('1');
    // Отзывы о самом гиде (guide_reviews): публичный считается, непубличный — нет.
    await pool.query(
      `INSERT INTO guide_reviews (guide_id, rating, comment, is_public) VALUES ($1, 5, 'о гиде', TRUE), ($1, 2, 'не публичный', FALSE)`,
      [OPERATOR],
    );
    expect(await count(OPERATOR)).toBe('2');
    expect(() => operatorReviewCountSql('p; DROP')).toThrow();
  });

  it('место из программы тура (1578) — тоже «куда водит»; тур с живым местом в строке без статуса не назван', async () => {
    const { loadLandingPlaces } = await import('@/lib/operators/landing-places');
    await pool.query(
      `INSERT INTO operator_tour_places (tour_id, place_id, reason)
       SELECT id, $1, 'сцена: место названо в программе' FROM operator_tours WHERE title = 'LP тур к скрытому мысу'`, [P.near.id]);
    try {
      const r = await loadLandingPlaces(OPERATOR);
      if (r.state !== 'ok') throw new Error('места не прочитаны');
      expect(r.places.map((p) => p.id)).toEqual([P.way.id, P.main.id, P.stale.id, P.near.id]);
      expect(r.toursWithoutPlace).toEqual([]);
    } finally {
      await pool.query(`DELETE FROM operator_tour_places WHERE place_id = $1`, [P.near.id]);
    }
  });

  it('«можно ли сейчас» (lib/safety/access-now-load): запрет из сводки, спокойное место, вставший пересчёт, скрытое место', async () => {
    const slugs = { [P.main.id]: 'lp-now-main', [P.way.id]: 'lp-now-way', [P.stale.id]: 'lp-now-stale', [P.hidden.id]: 'lp-now-hidden' };
    for (const [id, slug] of Object.entries(slugs)) await pool.query('UPDATE places SET slug = $2 WHERE id = $1', [id, slug]);
    const { loadAccessNow } = await import('@/lib/safety/access-now-load');
    const m = await loadAccessNow(Object.values(slugs));
    // Название сцены «lp-main-volcano» в строке не названо: строка краевая, место само по себе не закрыто.
    expect(m.get('lp-now-main')).toMatchObject({ kind: 'warned' });
    expect(m.get('lp-now-way')).toMatchObject({ kind: 'calm' });
    expect(Date.now() - Date.parse(String(m.get('lp-now-way')?.at))).toBeLessThan(10 * 60 * 1000);
    expect(m.get('lp-now-stale')).toMatchObject({ kind: 'unknown', at: null });
    expect(m.has('lp-now-hidden')).toBe(false);
  });

  it('закрытия и запреты по краю (region_now): живое закрытие с именами парков, истёкшее — нет, время — пересчёта', async () => {
    const { REGION_NOW_SQL } = await import('@/lib/safety/access-now-load');
    const { regionNow } = await import('@/lib/safety/region-now');
    await pool.query(
      `INSERT INTO parks (slug, display_name, search_term) VALUES
         ('lp-nalychevo', 'Природный парк «Налычево»', 'lp-сцена-1'), ('lp-klyuchevskoy', 'Национальный парк «Вулканы Камчатки» — «Ключевской»', 'lp-сцена-2')`);
    await pool.query('DELETE FROM external_alerts');
    await pool.query(
      `INSERT INTO external_alerts (alert_type, severity, title, external_id, affected_parks, created_at, expires_at) VALUES
         ('park_closure', 2, 'Закрыт парк (сцена)', 'lp-park-live', ARRAY['lp-nalychevo'], NOW() AT TIME ZONE 'UTC', (NOW() + INTERVAL '1 day') AT TIME ZONE 'UTC'),
         ('park_closure', 2, 'Закрыт парк, истекло (сцена)', 'lp-park-old', ARRAY['lp-klyuchevskoy'], NOW() AT TIME ZONE 'UTC', (NOW() - INTERVAL '1 hour') AT TIME ZONE 'UTC'),
         ('mchs', 2, 'Вулкан Мутновский: не приближаться', 'lp-ban', NULL, NOW() AT TIME ZONE 'UTC', (NOW() + INTERVAL '1 day') AT TIME ZONE 'UTC')`);
    try {
      const { rows } = await pool.query(REGION_NOW_SQL);
      const r = regionNow(rows[0]);
      expect(r.parks).toContain('Сейчас закрыты маршруты в парках: «Налычево» —');
      expect(r.parks).not.toContain('Ключевской');
      expect(r.bans).toContain('к вулканам: Мутновский —');
      expect(Date.now() - Date.parse(String(r.at))).toBeLessThan(10 * 60 * 1000);
    } finally {
      await pool.query(`DELETE FROM external_alerts WHERE external_id LIKE 'lp-%'`);
      await pool.query(`DELETE FROM parks WHERE slug LIKE 'lp-%'`);
    }
    // Пусто — строка всё равно есть: «закрытий нет», а не «не прочиталось».
    expect(regionNow((await pool.query(REGION_NOW_SQL)).rows[0]).parks).toContain('Сообщений о закрытии природных парков сейчас нет');
  });

  it('у компании без туров мест нет и строк нет', async () => {
    const { loadLandingPlaces } = await import('@/lib/operators/landing-places');
    const r = await loadLandingPlaces('c3100000-0000-4000-8000-0000000000ff');
    expect(r).toMatchObject({ state: 'ok', places: [], toursWithoutPlace: [], hidden: 0 });
  });
});
