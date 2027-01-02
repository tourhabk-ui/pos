/**
 * «Другая дата» в чате оператора считает «сегодня» по Камчатке (разбор 03.11).
 *
 * `CURRENT_DATE` берёт пояс сессии базы. Здесь пояс базы поставлен на
 * Etc/GMT+12 (UTC−12): в любой момент он ровно на сутки позади Камчатки
 * (UTC+12), и «вчера по Камчатке» совпадает с `CURRENT_DATE`. Прежний запрос
 * предлагал оператору этот вчерашний день как открытый.
 *
 * 30.12 сюда добавлены остальные читатели дат: календарь карточки тура, счёт дат
 * для разметки, ближайший выезд, планер, кабинеты туриста, гида и агента.
 *
 * Своя база `live_seats_today_test`. Запуск ТРЕБУЕТ KERNEL_PG_TEST_URL; без неё
 * файл честно пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[live-seats-kamchatka-today.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}
const TEST_DB = 'live_seats_today_test';
const KAM_TODAY = `(NOW() AT TIME ZONE 'Asia/Kamchatka')::date`;

withPg('«Другая дата»: сегодня — по Камчатке, не по поясу базы', () => {
  let pool: import('pg').Pool;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    const admin = new Pool({ connectionString: dbUrl, max: 1 });
    await admin.query(`ALTER DATABASE ${TEST_DB} SET timezone = 'Etc/GMT+12'`);
    await admin.end();
    // Новые соединения (и пул приложения ниже) получают пояс базы.
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';

    ids.user = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ('op-today@test', 'op', 'x', 'operator') RETURNING id`,
    )).rows[0].id;
    ids.operator = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, user_id, profile_status) VALUES ('Оператор', 'operator', '{}', $1, 'approved') RETURNING id`, [ids.user],
    )).rows[0].id;
    ids.tour = (await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, activity_type, duration_hours)
       VALUES ($1, 'Тур', 10000, 10, TRUE, TRUE, 'hiking', 6) RETURNING id::text`, [ids.operator],
    )).rows[0].id;
    // Туры из миграций со своими датами опередили бы тур сцены вечером, когда «сегодня» уже не в счёт.
    await pool.query(`UPDATE operator_tours SET is_published = FALSE WHERE id <> $1::bigint`, [ids.tour]);
    for (const offset of [-1, 0, 3]) {
      await pool.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots) VALUES ($1::bigint, ${KAM_TODAY} + $2::int, 8)`,
        [ids.tour, offset],
      );
    }
    ids.booking = (await pool.query<{ id: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, booking_status, final_price, tourist_name, tourist_email)
       VALUES ($1::bigint, ${KAM_TODAY} + 10, 2, 'new', 20000, 'Турист', 'x@test') RETURNING id::text`, [ids.tour],
    )).rows[0].id;
  }, 240_000);

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await appPool.end().catch(() => undefined);
    await pool?.end();
    await dropTestDatabase(PG_URL, TEST_DB);
  });

  it('пояс базы на сутки позади Камчатки — CURRENT_DATE совпадает со «вчера по Камчатке»', async () => {
    const r = await pool.query<{ same: boolean }>(`SELECT CURRENT_DATE = ${KAM_TODAY} - 1 AS same`);
    expect(r.rows[0].same).toBe(true);
  });

  it('вчерашний по Камчатке день не предлагается, сегодняшний и будущий — да', async () => {
    const { nextOpenDates } = await import('@/lib/operators/live-seats');
    const expected = (await pool.query<{ d: string }>(
      `SELECT (${KAM_TODAY} + o)::text AS d FROM unnest(ARRAY[0, 3]) o ORDER BY o`,
    )).rows.map((x) => x.d);
    const got = await nextOpenDates(ids.operator, ids.booking);
    expect(got).not.toBe('failed');
    expect(Array.isArray(got) ? got.map((x) => x.date) : got).toEqual(expected);
  });

  /** DATE уходит в JSON моментом местной полуночи: день читается в поясе машины. */
  const dayOf = (v: string | null | undefined): string | null =>
    !v ? null : /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : new Date(v).toLocaleDateString('sv-SE');
  const day = async (o: number) => (await pool.query<{ d: string }>(`SELECT (${KAM_TODAY} + $1::int)::text AS d`, [o])).rows[0].d;

  /** Первый предлагаемый день: 0 — сегодня, 1 — завтра (после 18:00 по Камчатке). */
  const offered = async (offsets: number[]) => {
    const { firstOfferDay } = await import('@/lib/dates/first-offer-day');
    const first = firstOfferDay();
    return (await Promise.all(offsets.map(day))).filter((d) => d >= first);
  };

  it('с 18:00 по Камчатке первый предлагаемый день — завтра', async () => {
    const { firstOfferDaySql } = await import('@/lib/dates/first-offer-day');
    for (const [at, want] of [
      ['2026-12-30 05:59:59+00', '2026-12-30'], ['2026-12-30 06:00:00+00', '2026-12-31'],
      ['2026-12-30 12:00:00+00', '2026-12-31'], ['2026-12-31 06:00:00+00', '2027-01-01'],
    ]) {
      const r = await pool.query<{ d: string }>(`SELECT ${firstOfferDaySql(`'${at}'::timestamptz`)}::text AS d`);
      expect(r.rows[0].d, at).toBe(want);
    }
  });

  it('ближайшая дата тура и даты для кнопок — не раньше первого предлагаемого дня', async () => {
    const { loadNearestFreeDates, loadFreeDates } = await import('@/lib/tours/nearest-free-date');
    const want = await offered([0, 3]);
    const near = await loadNearestFreeDates([ids.tour]);
    expect(near.state === 'ok' ? near.byId.get(ids.tour) : near.state).toBe(want[0]);
    const free = await loadFreeDates(Number(ids.tour), 1, 10);
    expect(free.state === 'ok' ? free.dates.map((x) => x.date) : free.state).toEqual(want);
    // День, который человек назвал сам, проверяется и вечером: места есть — годится.
    const named = await loadFreeDates(Number(ids.tour), 1, 1, await day(0));
    expect(named.state === 'ok' ? named.dates.map((x) => x.date) : named.state).toEqual([await day(0)]);
  });

  it('ответ ИИ-агенту: в 10:00 сегодняшний выезд назван, в 20:00 — нет, и это сказано', async () => {
    const { getTourAvailabilityForKuzmich } = await import('@/lib/kuzmich/tour-availability-tool');
    const [d0, d3] = [await day(0), await day(3)];
    const at = async (hour: string) => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${d0}T${hour}:00:00+12:00`) });
      try {
        return await getTourAvailabilityForKuzmich({ tour: ids.tour, date_from: d0, days: '5' });
      } finally { vi.useRealTimers(); }
    };
    const morning = await at('10');
    expect(morning).toContain(`(${d0})`);
    expect(morning).toContain(`(${d3})`);
    const evening = await at('20');
    expect(evening).not.toContain(`(${d0})`);
    expect(evening).toContain(`(${d3})`);
    expect(evening).toContain('выезд сегодня не предлагаю');
  });

  it('календарь карточки тура и даты Ведара начинаются с сегодняшнего дня Камчатки', async () => {
    const { loadTourOpenSlots, loadVedarOpenDates } = await import('@/lib/tours/tour-slots');
    const res = await loadTourOpenSlots(ids.tour);
    expect(res.status === 'ok' ? res.slots.map((x) => x.date) : res.status).toEqual(await offered([0, 3]));

    await pool.query(`UPDATE tour_availability SET slots_origin = 'platform_capacity' WHERE operator_tour_id = $1::bigint`, [ids.tour]);
    const vedar = await loadVedarOpenDates([ids.tour]);
    expect(vedar.state === 'ok' ? vedar.byId.get(ids.tour) : vedar.state).toEqual(await offered([0, 3]));
    await pool.query(`UPDATE tour_availability SET slots_origin = NULL WHERE operator_tour_id = $1::bigint`, [ids.tour]);
  });

  it('счёт дат для разметки, свой тур гида и ближайший выезд вчерашний день не берут', async () => {
    const { calendarDatesWhereSql } = await import('@/lib/tours/open-dates');
    const n = await pool.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM tour_availability ta WHERE ${calendarDatesWhereSql('ta', '$1')}`, [ids.tour]);
    expect(n.rows[0].n).toBe(2);
    const { countTourDates } = await import('@/lib/tours/open-dates');
    expect(await countTourDates(Number(ids.tour))).toMatchObject({ recorded: 2, open: (await offered([0, 3])).length });

    const { loadOwnTours } = await import('@/lib/guides/own-tours');
    expect((await loadOwnTours(ids.operator)).map((t) => t.open_dates)).toEqual([2]);

    // Роут зовёт настоящий прогноз погоды (таймаут 12 с) — дольше лимита теста
    // 5 с: на CI без ответа сети тест падал по времени (PR 5128, 02.01). Дата
    // выезда от погоды не зависит — сеть в тесте закрыта.
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('сеть в тесте закрыта'))));
    const { GET } = await import('@/app/api/public/now/route');
    const now = await (await GET().finally(() => vi.unstubAllGlobals())).json() as { data?: { nextDeparture: { date: string } }; nextDeparture?: { date: string } };
    expect(dayOf((now.data ?? now).nextDeparture?.date)).toBe((await offered([0, 3]))[0]);
  });

  it('ближайший выезд маршрута на странице компании — сегодня, а не вчера (представление, 1638)', async () => {
    const routeId = '00000000-0000-4000-8000-000000001638';
    await pool.query(
      `INSERT INTO _agent_route_knowledge_legacy (id, route_dedupe_key, category, title, search_text, source_hash, is_visible, kind)
       VALUES ($1, 'today-test-route', 'hiking', 'Маршрут', 'маршрут', 'today-test', TRUE, 'route')`, [routeId]);
    await pool.query(`INSERT INTO kamchatka_routes (id, ark_id, category, title, slug, is_visible) VALUES ($1, $1, 'hiking', 'Маршрут', 'today-route', TRUE)`, [routeId]);
    await pool.query(`UPDATE partners SET slug = 'today-op', is_public = TRUE WHERE id = $1`, [ids.operator]);
    await pool.query(`UPDATE operator_tours SET agent_route_id = $2 WHERE id = $1::bigint`, [ids.tour, routeId]);
    const { NextRequest } = await import('next/server');
    const { GET } = await import('@/app/api/operators/[slug]/routes/route');
    const res = await GET(new NextRequest('http://localhost/api/operators/today-op/routes'), { params: Promise.resolve({ slug: 'today-op' }) });
    expect(res.status).toBe(200);
    const vm = await pool.query<{ d: string }>(`SELECT next_departure_date::text AS d FROM v_route_marketplace WHERE tour_id = $1::bigint`, [ids.tour]);
    expect(vm.rows.map((r) => r.d)).toEqual([await day(0)]);
    const body = await res.json() as { data: Array<{ nextDeparture: string | null }> };
    expect(body.data.map((r) => dayOf(r.nextDeparture))).toEqual([await day(0)]);
  });

  it('ни одно представление базы не сравнивает даты с CURRENT_DATE', async () => {
    const all = await pool.query<{ viewname: string; bad: boolean }>(
      `SELECT viewname, definition ~* 'date\\s*(<=|>=|<|>|=)\\s*\\(?CURRENT_DATE' AS bad FROM pg_views WHERE schemaname = 'public'`);
    expect(all.rows.length).toBeGreaterThan(0);
    expect(all.rows.filter((r) => r.bad).map((r) => r.viewname)).toEqual([]);
  });

  it('календарь занятости: вчера — прошедший день, сегодня — ещё нет', async () => {
    const { NextRequest } = await import('next/server');
    const { GET } = await import('@/app/api/tours/[id]/availability/route');
    const res = await GET(
      new NextRequest(`http://localhost/api/tours/${ids.tour}/availability?startDate=${await day(-1)}&endDate=${await day(1)}`),
      { params: Promise.resolve({ id: ids.tour }) },
    );
    const body = await res.json() as { data: { availability: Array<{ date: string; available: boolean }> } };
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.data.availability.map((x) => [x.date, x.available]))
      .toEqual([[await day(-1), false], [await day(0), true], [await day(1), true]]);
  });

  it('кабинет туриста: выезд сегодня — «идёт», а закончившаяся вчера поездка ушла из ближайших', async () => {
    const { touristTravelStats, upcomingTrips } = await import('@/lib/tourist/cabinet');
    await pool.query(
      `INSERT INTO operator_bookings (operator_tour_id, user_id, booking_date, participants, booking_status, final_price, tourist_name, tourist_email)
       VALUES ($1::bigint, $2, ${KAM_TODAY}, 1, 'confirmed', 1, 'Турист', 'y@test')`, [ids.tour, ids.user]);
    const stats = await touristTravelStats(ids.user, null);
    expect(JSON.stringify(stats)).toContain('active');
    expect(Object.entries(stats).filter(([k]) => /active|upcoming/.test(k)).map(([, v]) => Number(v)).sort()).toEqual([0, 1]);

    for (const [title, from, to] of [['Вчера кончилась', -3, -1], ['Сегодня началась', 0, 2]] as const) {
      await pool.query(
        `INSERT INTO user_trips (user_id, title, arrival_date, departure_date) VALUES ($1, $2, ${KAM_TODAY} + $3::int, ${KAM_TODAY} + $4::int)`,
        [ids.user, title, from, to]);
    }
    expect((await upcomingTrips(ids.user)).map((t) => [t.title, t.status])).toEqual([['Сегодня началась', 'active']]);
  });
});
