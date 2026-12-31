/**
 * «Безопасность маршрута сегодня» на странице тура — отбор на настоящем
 * PostgreSQL (слово владельца 04.12, страница тура, PR1).
 *
 * Мок ответил бы на любой SQL, поэтому связь «тур → парк» и отбор тревог
 * судятся здесь, на схеме прода:
 *  - закрытие парка показывается ТОЛЬКО при записанной связи — главное место
 *    тура в `place_park_links` или маршрут тура с `park_name`, называющим парк;
 *    место, чьё имя называет парк, но без записи связи, строки закрытия не
 *    даёт; тур без места и маршрута — тоже;
 *  - истёкшая сводка о закрытии не показывается;
 *  - предупреждения по месту — из пересчёта места, с источником и временем из
 *    записи ленты; у тура без места — «нет данных», а не «предупреждений нет»;
 *  - код KVERT — вулкана самого места или привязанного поимённо.
 *
 * Своя база `tour_safety_today_test`. Запуск ТРЕБУЕТ базы:
 * KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createTestDatabase } from '../helpers/pg-schema';

const appDb = vi.hoisted(() => ({
  pool: null as null | { query: (sql: string, params?: unknown[]) => Promise<unknown> },
}));
vi.mock('@/lib/db-pool', () => ({
  pool: { query: (sql: string, params?: unknown[]) => appDb.pool!.query(sql, params) },
}));
vi.mock('@/lib/services/safety/zone-weather', async (orig) => ({
  ...(await orig<typeof import('@/lib/services/safety/zone-weather')>()),
  getZoneWeather: vi.fn(async () => ({
    key: 'tolbachik', zoneName: 'Толбачик', tempC: -28, feelsC: -33, windKmh: 2, gustKmh: 19,
    elevationM: 1910, descRu: 'Ясно', observedAt: '2026-12-04T23:00:00.000Z',
  })),
}));

import { loadTourSafetyToday } from '@/lib/tours/tour-safety-today';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[tour-safety-today.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'tour_safety_today_test';

/** Вулкан с кодом KVERT и записанной связью с парком. */
const VOLCANO = { id: 'tst-volcano', ark: 'e0000000-0000-4000-8000-000000000001', name: 'Тестовый вулкан', lat: 55.8, lng: 160.3 };
/** Место с именем парка, но БЕЗ записи связи: закрытия не даёт. */
const NAMED_ONLY = { id: 'tst-named-only', ark: 'e0000000-0000-4000-8000-000000000002', name: 'Тестовый парк (тест)', lat: 55.7, lng: 160.2 };
/** Место-водопад у вулкана: код вулкана — по привязке place_volcano_links. */
const FALLS = { id: 'tst-falls', ark: 'e0000000-0000-4000-8000-000000000003', name: 'Тестовый водопад', lat: 55.9, lng: 160.4 };
/** Место без парка и без тревог. */
const QUIET = { id: 'tst-quiet', ark: 'e0000000-0000-4000-8000-000000000004', name: 'Тихое место', lat: 53.0, lng: 158.6 };
/** Скрытое (и объединённое) место с тревогой: предупреждение всё равно показывается. */
const HIDDEN = { id: 'tst-hidden', ark: 'e0000000-0000-4000-8000-000000000005', name: 'Скрытое место', lat: 54.1, lng: 159.1 };
const ROUTE_ID = 'f0000000-0000-4000-8000-000000000001';

withPg('безопасность маршрута сегодня: отбор на PostgreSQL', () => {
  let pool: import('pg').Pool;

  async function alert(type: string, title: string, parks: string[] | null, expires: string, ext: string) {
    await pool.query(
      `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, created_at, expires_at,
                                    source_url, external_id, affected_parks)
       VALUES ($1, 2, $2, $6, ARRAY[]::text[], (NOW() AT TIME ZONE 'UTC') - INTERVAL '1 day',
               (NOW() AT TIME ZONE 'UTC') + ($3)::interval, 'https://example.test/post', $4, $5)`,
      [type, title, expires, ext, parks, `${title}.`],
    );
  }

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });
    appDb.pool = pool;
    await pool.query('DELETE FROM location_real_time_status');
    await pool.query('DELETE FROM volcano_status');

    for (const [p, type] of [[VOLCANO, 'volcano'], [NAMED_ONLY, 'mountain'], [FALLS, 'waterfall'], [QUIET, 'lake']] as const) {
      await pool.query(
        `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
         VALUES ($1, $2, $3, $4, $5, $6, 'northern', TRUE)`,
        [p.id, p.name, p.lat, p.lng, p.ark, type],
      );
    }
    await pool.query(
      `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible, merged_into_id)
       VALUES ($1, $2, $3, $4, $5, 'mountain', 'northern', FALSE, $6)`,
      [HIDDEN.id, HIDDEN.name, HIDDEN.lat, HIDDEN.lng, HIDDEN.ark, QUIET.ark],
    );
    await pool.query(
      `INSERT INTO parks (slug, display_name, search_term)
       VALUES ('tst-park', 'Тестовый парк', 'Тестпарк') ON CONFLICT (slug) DO NOTHING`,
    );
    await pool.query(
      `INSERT INTO place_park_links (place_id, park_slug, reason) VALUES ($1, 'tst-park', 'тест: точка внутри контура')`,
      [VOLCANO.id],
    );
    await pool.query(
      `INSERT INTO kamchatka_routes (id, category, title, park_name, zone, is_visible)
       VALUES ($1, 'trekking', 'Тропа (тест)', 'Природный парк Тестпарк', 'northern', TRUE)`,
      [ROUTE_ID],
    );
    await pool.query(
      `INSERT INTO place_volcano_links (place_id, volcano_place_id, reason) VALUES ($1, $2, 'тест')`,
      [FALLS.id, VOLCANO.id],
    );
    await pool.query(
      `INSERT INTO volcano_status (place_ark_id, volcano_name, name_normalized, aviation_color_code, source_url, source_name, observed_at)
       VALUES ($1, 'TESTVOLCANO', 'testvolcano', 'yellow', 'https://kvert.example/test', 'KVERT (тест)', NOW() - INTERVAL '1 day')`,
      [VOLCANO.ark],
    );
    // Живая сводка о закрытии парка + истёкшая о нём же + чужой парк.
    await alert('park_closure', 'Тестовый парк — маршруты закрыты на осенний период', ['tst-park'], '10 days', 'tst/closure-live');
    await alert('park_closure', 'Тестовый парк — закрыт (старое)', ['tst-park'], '-1 day', 'tst/closure-expired');
    // Строка пересчёта места: заголовок тревоги с дописанной опасностью.
    await alert('road_closure', 'Дорога к водопаду закрыта', null, '3 days', 't.me/mchskam/42');
    await pool.query(
      `INSERT INTO location_real_time_status (agent_route_id, is_open, active_alerts, updated_at)
       VALUES ($1, TRUE, ARRAY['Дорога к водопаду закрыта: размыв'], NOW()),
              ($2, TRUE, ARRAY['Тестовый парк — маршруты закрыты на осенний период'], NOW()),
              ($3, TRUE, ARRAY[]::text[], NOW()),
              ($4, TRUE, ARRAY[]::text[], NOW() - INTERVAL '2 days'),
              ($5, TRUE, ARRAY['Дорога к водопаду закрыта: размыв'], NOW())`,
      [FALLS.ark, VOLCANO.ark, QUIET.ark, NAMED_ONLY.ark, HIDDEN.ark],
    );
  });

  afterAll(async () => {
    await pool?.end().catch(() => undefined);
    const { Pool } = await import('pg');
    const admin = new Pool({ connectionString: PG_URL, max: 1 });
    await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`).catch(() => undefined);
    await admin.end().catch(() => undefined);
  });

  const keys = (r: Awaited<ReturnType<typeof loadTourSafetyToday>>) => r.rows.map((x) => x.key);

  it('главное место записано в place_park_links: закрытие с красной меткой, источником и временем', async () => {
    const r = await loadTourSafetyToday({ id: 1, main_place_id: VOLCANO.id, latitude: '55.8', longitude: '160.3' });
    const closure = r.rows.find((x) => x.key === 'closure')!;
    expect(closure.tone).toBe('closed');
    expect(closure.items).toHaveLength(1);
    expect(closure.items[0].text).toContain('Тестовый парк');
    expect(closure.items[0].text).toContain('закрыты на осенний период');
    expect(closure.items[0].source).toBeTruthy();
    expect(closure.items[0].at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // Истёкшая сводка не показана.
    expect(JSON.stringify(closure)).not.toContain('старое');
    // Та же тревога не повторяется строкой предупреждений.
    const warning = r.rows.find((x) => x.key === 'warning')!;
    expect(JSON.stringify(warning)).not.toContain('маршруты закрыты на осенний период');
    expect(warning.tone).toBe('info');
  });

  it('маршрут тура называет парк в park_name — это тоже запись связи', async () => {
    const r = await loadTourSafetyToday({ id: 2, route_id: ROUTE_ID });
    expect(r.rows.find((x) => x.key === 'closure')?.tone).toBe('closed');
  });

  it('участок национального парка назван только у тура с записанной связью; обычный парк и имя места его не дают', async () => {
    // Объявление Кроноцкого заповедника 31.12.2026: посещение национального парка ограничено.
    await pool.query(`INSERT INTO place_park_links (place_id, park_slug, reason) VALUES ($1, 'yuzhno-kamchatsky', 'тест'), ($2, 'yuzhno-kamchatsky-zakaznik', 'тест')`, [FALLS.id, QUIET.id]);
    try {
      expect((await loadTourSafetyToday({ id: 6, main_place_id: FALLS.id })).federalParks).toEqual(['Южно-Камчатский']);
      // Федеральный заказник с тем же именем — другая территория.
      for (const place of [QUIET.id, VOLCANO.id, NAMED_ONLY.id, null]) {
        expect((await loadTourSafetyToday({ id: 7, main_place_id: place })).federalParks).toEqual([]);
      }
    } finally {
      await pool.query(`DELETE FROM place_park_links WHERE place_id = ANY($1)`, [[FALLS.id, QUIET.id]]);
    }
  });

  it('место называет парк только именем, связи в данных нет — строки закрытия нет', async () => {
    const r = await loadTourSafetyToday({ id: 3, main_place_id: NAMED_ONLY.id });
    expect(keys(r)).not.toContain('closure');
  });

  it('тур без главного места и без маршрута — строки закрытия нет, предупреждения и вулкан «нет данных»', async () => {
    const r = await loadTourSafetyToday({ id: 4, latitude: null, longitude: null });
    expect(keys(r)).not.toContain('closure');
    expect(r.rows.find((x) => x.key === 'warning')?.tone).toBe('nodata');
    expect(r.rows.find((x) => x.key === 'volcano')?.tone).toBe('nodata');
    expect(r.rows.find((x) => x.key === 'weather')?.tone).toBe('nodata');
  });

  it('предупреждение по месту — из пересчёта, источник и время взяты из записи ленты', async () => {
    const r = await loadTourSafetyToday({ id: 5, main_place_id: FALLS.id });
    const warning = r.rows.find((x) => x.key === 'warning')!;
    expect(warning.tone).toBe('warning');
    expect(warning.items[0].text).toBe('Дорога к водопаду закрыта: размыв');
    expect(warning.items[0].source).toContain('mchskam');
    expect(warning.items[0].at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(warning.items[0].atLabel).toBe('сводка от');
  });

  it('главное место скрыто и объединено — его тревоги всё равно показаны; несуществующее место — «нет данных» с причиной', async () => {
    const r = await loadTourSafetyToday({ id: 6, main_place_id: HIDDEN.id });
    const warning = r.rows.find((x) => x.key === 'warning')!;
    expect(warning.tone).toBe('warning');
    expect(warning.items[0].text).toBe('Дорога к водопаду закрыта: размыв');
    const gone = await loadTourSafetyToday({ id: 7, main_place_id: 'tst-no-such-place' });
    const w2 = gone.rows.find((x) => x.key === 'warning')!;
    expect(w2.tone).toBe('nodata');
    expect(w2.items[0].text).toContain('не найдено в базе');
  });

  it('код KVERT: вулкан самого места и вулкан, привязанный поимённо', async () => {
    const own = await loadTourSafetyToday({ id: 6, main_place_id: VOLCANO.id });
    const v1 = own.rows.find((x) => x.key === 'volcano')!;
    expect(v1.items[0].text).toContain('жёлтый');
    expect(v1.items[0].source).toBe('KVERT (тест)');
    expect(v1.items[0].at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const linked = await loadTourSafetyToday({ id: 7, main_place_id: FALLS.id });
    expect(linked.rows.find((x) => x.key === 'volcano')?.items[0].text).toContain(VOLCANO.name);
    const none = await loadTourSafetyToday({ id: 8, main_place_id: QUIET.id });
    expect(none.rows.find((x) => x.key === 'volcano')?.tone).toBe('nodata');
  });

  it('пересчёт места давно не обновлялся и тревог нет — «нет данных», а не «предупреждений нет»', async () => {
    const r = await loadTourSafetyToday({ id: 9, main_place_id: NAMED_ONLY.id });
    expect(r.rows.find((x) => x.key === 'warning')?.tone).toBe('nodata');
    const quiet = await loadTourSafetyToday({ id: 10, main_place_id: QUIET.id });
    expect(quiet.rows.find((x) => x.key === 'warning')?.tone).toBe('info');
  });

  it('погода: ближайшая зона, время замера из ответа источника', async () => {
    const r = await loadTourSafetyToday({ id: 11, main_place_id: VOLCANO.id });
    const w = r.rows.find((x) => x.key === 'weather')!;
    expect(w.items[0].text).toContain('−28 °C');
    expect(w.items[0].at).toBe('2026-12-04T23:00:00.000Z');
  });
});
