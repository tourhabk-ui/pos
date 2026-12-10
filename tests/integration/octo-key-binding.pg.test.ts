/**
 * Бронь OCTO — только ключу, который её создал (аудит перед запуском, 22.10).
 *
 * `operator_bookings.octo_uuid` заполняется умолчанием `gen_random_uuid()` у
 * КАЖДОЙ брони (миграция 050), не только у канальной. А чтение, подтверждение,
 * отмена и отметка неявки искали бронь по одному этому номеру. Любой
 * действующий ключ реселлера по номеру читал имя, почту и телефон туриста,
 * подтверждал и отменял чужие холды — и брони туристов с сайта, у которых
 * ключа нет вовсе. Второе: ключ, выданный под оператора, ставил холды на туры
 * другого оператора, хотя в списке продуктов их не видел, а холд держит места
 * наравне с бронью.
 *
 * Здесь — исполнение роутов против базы со схемой прода, с настоящей
 * проверкой ключей (`requireOctoAuth` читает octo_api_keys), без подмен:
 *
 *   ключ A (оператор А) создал бронь  → A видит, подтверждает, отмечает, отменяет;
 *   ключ C (на всех операторов)       → по номеру брони A получает 404, бронь не меняется;
 *   ключ B (оператор Б)               → то же, и холд на тур А — 404 PRODUCT_NOT_FOUND;
 *   бронь туриста с сайта             → через OCTO не видна никому, отмена — 404.
 *
 * Без KERNEL_PG_TEST_URL файл честно пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import { createTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[octo-key-binding.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'octo_key_binding_test';
const OPERATOR_A = 'c0c70000-0000-4000-8000-00000000000a';
const OPERATOR_B = 'c0c70000-0000-4000-8000-00000000000b';
const KEY_A = 'octo-test-key-operator-a';
const KEY_B = 'octo-test-key-operator-b';
const KEY_C = 'octo-test-key-all-operators';
const TOURIST_EMAIL = 'tourist-octo-binding@example.test';
const SITE_PHONE = '+79990001122';

interface OctoBooking { id: string; status: string; contact?: { emailAddress?: string | null } }

function req(url: string, key: string, init: { method?: string; body?: unknown } = {}): NextRequest {
  return new NextRequest(`https://vedarai.ru${url}`, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

const params = (uuid: string) => ({ params: Promise.resolve({ uuid }) });

async function getBooking(uuid: string, key: string) {
  const { GET } = await import('@/app/api/octo/bookings/[uuid]/route');
  return GET(req(`/api/octo/bookings/${uuid}`, key), params(uuid));
}

async function confirm(uuid: string, key: string) {
  const { POST } = await import('@/app/api/octo/bookings/[uuid]/confirm/route');
  return POST(req(`/api/octo/bookings/${uuid}/confirm`, key, { method: 'POST', body: {} }), params(uuid));
}

async function cancel(uuid: string, key: string) {
  const { POST } = await import('@/app/api/octo/bookings/[uuid]/cancel/route');
  return POST(req(`/api/octo/bookings/${uuid}/cancel`, key, { method: 'POST', body: { reason: 'тест' } }), params(uuid));
}

async function markStatus(uuid: string, key: string, status: 'REDEEMED' | 'NO_SHOW') {
  const { PATCH } = await import('@/app/api/octo/bookings/[uuid]/status/route');
  return PATCH(req(`/api/octo/bookings/${uuid}/status`, key, { method: 'PATCH', body: { status } }), params(uuid));
}

withPg('OCTO: бронь — только ключу, который её создал (22.10)', () => {
  let pool: import('pg').Pool;
  let tourA = '';
  let optionA = '';
  let siteBookingUuid = '';
  let dayN = 0;

  /** Холд через сам роут создания: тот же путь, что у реселлера. */
  async function createHold(key: string, tourId = tourA, optionId = optionA) {
    const { POST } = await import('@/app/api/octo/bookings/route');
    dayN += 1;
    const date = `2027-07-${String(dayN).padStart(2, '0')}`;
    return POST(req('/api/octo/bookings', key, {
      method: 'POST',
      body: {
        productId: tourId,
        optionId,
        availabilityId: `${tourId}-${optionId}-${date}`,
        unitItems: [{ unitId: 'ADULT' }],
        contact: { fullName: 'Турист OCTO', emailAddress: TOURIST_EMAIL },
        resellerReference: `ref-${key}-${dayN}`,
      },
    }));
  }

  async function statusOf(uuid: string): Promise<string> {
    const { rows } = await pool.query<{ booking_status: string }>(
      'SELECT booking_status FROM operator_bookings WHERE octo_uuid = $1', [uuid],
    );
    return rows[0]?.booking_status ?? 'нет строки';
  }

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';

    await pool.query(
      `INSERT INTO partners (id, name, category, contact, slug, is_public, status)
       VALUES ($1, 'Оператор А (тест OCTO)', 'operator', '{}'::jsonb, 'test-octo-a', TRUE, 'active'),
              ($2, 'Оператор Б (тест OCTO)', 'operator', '{}'::jsonb, 'test-octo-b', TRUE, 'active')`,
      [OPERATOR_A, OPERATOR_B],
    );
    const { rows: [tour] } = await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, duration_hours,
                                   is_active, is_published)
       VALUES ($1, 'Тур оператора А (тест OCTO)', 10000, 8, 6, TRUE, TRUE)
       RETURNING id::text`,
      [OPERATOR_A],
    );
    tourA = tour.id;
    const { rows: [option] } = await pool.query<{ id: string }>(
      `INSERT INTO tour_options (operator_tour_id, internal_name, is_active, price_adult)
       VALUES ($1, 'Стандарт', TRUE, 10000) RETURNING id::text`,
      [tourA],
    );
    optionA = option.id;
    await pool.query(
      `INSERT INTO octo_api_keys (name, api_key, operator_id, can_create_bookings, rate_limit_per_minute)
       VALUES ('Реселлер оператора А', $1, $4, TRUE, 1000),
              ('Реселлер оператора Б', $2, $5, TRUE, 1000),
              ('Реселлер на всех',      $3, NULL, TRUE, 1000)`,
      [KEY_A, KEY_B, KEY_C, OPERATOR_A, OPERATOR_B],
    );
    // Бронь туриста с сайта: ключа канала нет, octo_uuid — умолчанием.
    const { rows: [site] } = await pool.query<{ octo_uuid: string }>(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, booking_status,
                                      tourist_name, tourist_phone, final_price)
       VALUES ($1, '2027-08-01', 2, 'confirmed', 'Турист с сайта', $2, 20000)
       RETURNING octo_uuid::text`,
      [tourA, SITE_PHONE],
    );
    siteBookingUuid = site.octo_uuid;
    expect(siteBookingUuid).toMatch(/^[0-9a-f-]{36}$/);
  }, 300_000);

  afterAll(async () => {
    await pool?.end().catch(() => undefined);
    const { pool: appPool } = await import('@/lib/db-pool');
    await (appPool as unknown as { end?: () => Promise<void> }).end?.();
  });

  it('холд ставит ключ своего оператора и ключ на всех; чужой оператор — 404 PRODUCT_NOT_FOUND', async () => {
    const own = await createHold(KEY_A);
    expect(own.status).toBe(201);
    const all = await createHold(KEY_C);
    expect(all.status).toBe(201);

    const foreign = await createHold(KEY_B);
    expect(foreign.status).toBe(404);
    expect(((await foreign.json()) as { error: string }).error).toBe('PRODUCT_NOT_FOUND');
    const { rows } = await pool.query<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM operator_bookings b JOIN octo_api_keys k ON k.id = b.octo_api_key_id
        WHERE k.api_key = $1`, [KEY_B],
    );
    expect(rows[0].n).toBe('0');
  });

  it('бронь читает только её ключ: остальным — 404 без контактов туриста', async () => {
    const created = await createHold(KEY_A);
    const booking = (await created.json()) as OctoBooking;

    const mine = await getBooking(booking.id, KEY_A);
    expect(mine.status).toBe(200);
    expect(((await mine.json()) as OctoBooking).id).toBe(booking.id);

    for (const key of [KEY_B, KEY_C]) {
      const res = await getBooking(booking.id, key);
      expect(res.status, `ключ ${key}`).toBe(404);
      expect(await res.text()).not.toContain(TOURIST_EMAIL);
    }
  });

  it('подтверждает только её ключ: чужое подтверждение — 404, холд остаётся холдом', async () => {
    const booking = (await (await createHold(KEY_A)).json()) as OctoBooking;

    for (const key of [KEY_B, KEY_C]) {
      expect((await confirm(booking.id, key)).status, `ключ ${key}`).toBe(404);
    }
    expect(await statusOf(booking.id)).toBe('new');

    const ok = await confirm(booking.id, KEY_A);
    expect(ok.status).toBe(200);
    expect(await statusOf(booking.id)).toBe('confirmed');
  });

  it('неявку отмечает только её ключ', async () => {
    const booking = (await (await createHold(KEY_A)).json()) as OctoBooking;
    expect((await confirm(booking.id, KEY_A)).status).toBe(200);

    for (const key of [KEY_B, KEY_C]) {
      expect((await markStatus(booking.id, key, 'NO_SHOW')).status, `ключ ${key}`).toBe(404);
    }
    expect(await statusOf(booking.id)).toBe('confirmed');

    const ok = await markStatus(booking.id, KEY_A, 'NO_SHOW');
    expect(ok.status).toBe(200);
    expect(await statusOf(booking.id)).toBe('no_show');
  });

  it('отменяет только её ключ', async () => {
    const booking = (await (await createHold(KEY_A)).json()) as OctoBooking;

    for (const key of [KEY_B, KEY_C]) {
      expect((await cancel(booking.id, key)).status, `ключ ${key}`).toBe(404);
    }
    expect(await statusOf(booking.id)).toBe('new');

    const ok = await cancel(booking.id, KEY_A);
    expect(ok.status).toBe(200);
    expect(await statusOf(booking.id)).toBe('cancelled');
  });

  it('бронь туриста с сайта через OCTO не видна и не меняется ни одним ключом', async () => {
    for (const key of [KEY_A, KEY_B, KEY_C]) {
      const res = await getBooking(siteBookingUuid, key);
      expect(res.status, `чтение ключом ${key}`).toBe(404);
      expect(await res.text()).not.toContain(SITE_PHONE);
      expect((await cancel(siteBookingUuid, key)).status, `отмена ключом ${key}`).toBe(404);
      expect((await markStatus(siteBookingUuid, key, 'REDEEMED')).status, `отметка ключом ${key}`).toBe(404);
    }
    expect(await statusOf(siteBookingUuid)).toBe('confirmed');
  });

  /**
   * Наличие мест и разбор номера наличия (проверка пишущих маршрутов 02.12,
   * lib/octo/availability-input). До этого дня календарь читался по одному
   * номеру тура — мимо шлюза витрины и привязки ключа к оператору; диапазон
   * дат не был ограничен; дата брони бралась нарезкой строки по дефисам.
   */
  describe('наличие мест и номер наличия', () => {
    // Сезон и даты календаря — через два года от прогона: окно сезона считается
    // от сегодняшнего дня, и записанный литералом год однажды стал бы прошлым.
    const Y = new Date().getUTCFullYear() + 2;
    let tourCal = '';
    let optionCal = '';
    let tourHidden = '';
    let tourSeason = '';
    let optionSeason = '';

    interface Slot { id?: string; localDate: string; status: string }

    async function availability(key: string, body: Record<string, unknown>, calendar = false) {
      const { POST } = calendar
        ? await import('@/app/api/octo/availability/calendar/route')
        : await import('@/app/api/octo/availability/route');
      const url = calendar ? '/api/octo/availability/calendar' : '/api/octo/availability';
      return POST(req(url, key, { method: 'POST', body }));
    }

    const slotsOf = async (res: Response): Promise<Slot[]> => (await res.json()) as Slot[];

    async function hold(key: string, body: { productId: string; optionId: string; availabilityId: string }) {
      const { POST } = await import('@/app/api/octo/bookings/route');
      dayN += 1;
      return POST(req('/api/octo/bookings', key, {
        method: 'POST',
        body: {
          ...body,
          unitItems: [{ unitId: 'ADULT' }],
          contact: { fullName: 'Турист OCTO', emailAddress: TOURIST_EMAIL },
          resellerReference: `ref-avail-${key}-${dayN}`,
        },
      }));
    }

    const bookingsOn = async (tourId: string, date: string): Promise<number> => (await pool.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM operator_bookings WHERE operator_tour_id = $1 AND booking_date = $2::date`,
      [tourId, date],
    )).rows[0]!.n;

    beforeAll(async () => {
      const tour = async (title: string, published: boolean, season: [string, string] | null): Promise<string> => (
        await pool.query<{ id: string }>(
          `INSERT INTO operator_tours (operator_id, title, description, base_price, max_participants, duration_hours,
                                       location_type, activity_type, tour_image, is_active, is_published,
                                       season_start, season_end)
           VALUES ($1, $2, 'Описание тура для теста канала.', 10000, 8, 6, 'volcano', 'trekking',
                   '/images/test.jpg', TRUE, $3, $4::date, $5::date)
           RETURNING id::text`,
          [OPERATOR_A, title, published, season?.[0] ?? null, season?.[1] ?? null],
        )).rows[0]!.id;
      const option = async (tourId: string): Promise<string> => (await pool.query<{ id: string }>(
        `INSERT INTO tour_options (operator_tour_id, internal_name, is_active, price_adult)
         VALUES ($1, 'Стандарт', TRUE, 10000) RETURNING id::text`, [tourId],
      )).rows[0]!.id;
      const openDay = (tourId: string, date: string) => pool.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots) VALUES ($1, $2::date, 8)`,
        [tourId, date],
      );

      tourCal = await tour('Тур с календарём (тест OCTO)', true, null);
      optionCal = await option(tourCal);
      await openDay(tourCal, `${Y}-07-10`);
      await openDay(tourCal, `${Y}-07-11`);

      tourHidden = await tour('Тур, снятый с витрины (тест OCTO)', false, null);
      await openDay(tourHidden, `${Y}-07-10`);

      tourSeason = await tour('Тур с сезоном без календаря (тест OCTO)', true, [`${Y}-06-01`, `${Y}-09-30`]);
      optionSeason = await option(tourSeason);
    });

    const july = () => ({ localDateStart: `${Y}-07-01`, localDateEnd: `${Y}-07-31` });

    it('календарь тура отдаётся ключу своего оператора и ключу на всех; чужому оператору — пусто', async () => {
      for (const calendar of [false, true]) {
        for (const key of [KEY_A, KEY_C]) {
          const res = await availability(key, { productId: tourCal, optionId: optionCal, ...july() }, calendar);
          expect(res.status, `ключ ${key}`).toBe(200);
          const slots = await slotsOf(res);
          expect(slots.map((s) => s.localDate)).toEqual([`${Y}-07-10`, `${Y}-07-11`]);
          if (!calendar) expect(slots[0]!.id).toBe(`${tourCal}-${optionCal}-${Y}-07-10`);
        }
        const foreign = await availability(KEY_B, { productId: tourCal, optionId: optionCal, ...july() }, calendar);
        expect(foreign.status).toBe(200);
        expect(await slotsOf(foreign)).toEqual([]);
      }
    });

    it('тур, снятый с витрины, наличия не отдаёт никому — хотя строки календаря у него есть', async () => {
      for (const calendar of [false, true]) {
        for (const key of [KEY_A, KEY_C]) {
          const res = await availability(key, { productId: tourHidden, optionId: '1', ...july() }, calendar);
          expect(res.status, `ключ ${key}`).toBe(200);
          expect(await slotsOf(res), `ключ ${key}`).toEqual([]);
        }
      }
    });

    it('не дата, перевёрнутый диапазон и больше года — 400 словами, а не ошибка сервера', async () => {
      const base = { productId: tourCal, optionId: optionCal };
      for (const [dates, word] of [
        [{ localDateStart: `${Y}-02-01`, localDateEnd: `${Y}-02-30` }, 'Not a calendar date'],
        [{ localDateStart: `${Y}-07-31`, localDateEnd: `${Y}-07-01` }, 'must not be after'],
        [{ localDateStart: `${Y}-01-01`, localDateEnd: `${Y + 1}-01-02` }, 'must not exceed 366 days'],
        [{ localDateStart: '0001-01-01', localDateEnd: '9999-12-31' }, 'must not exceed 366 days'],
      ] as const) {
        for (const calendar of [false, true]) {
          const res = await availability(KEY_A, { ...base, ...dates }, calendar);
          expect(res.status, JSON.stringify(dates)).toBe(400);
          const body = (await res.json()) as { error: string; errorMessage: string };
          expect(body.error).toBe('BAD_REQUEST');
          expect(body.errorMessage).toContain(word);
        }
      }
      // Ровно год — принимается.
      const year = await availability(KEY_A, { ...base, localDateStart: `${Y}-01-01`, localDateEnd: `${Y}-12-31` });
      expect(year.status).toBe(200);
    });

    it('номер тура не из цифр — пустой ответ и 404, а не ошибка сервера', async () => {
      for (const calendar of [false, true]) {
        const res = await availability(KEY_A, { productId: 'abc', optionId: optionCal, ...july() }, calendar);
        expect(res.status).toBe(200);
        expect(await slotsOf(res)).toEqual([]);
      }
      const { GET } = await import('@/app/api/octo/products/[id]/route');
      const product = (id: string, key: string) => GET(req(`/api/octo/products/${id}`, key), { params: Promise.resolve({ id }) });
      expect((await product('abc', KEY_A)).status).toBe(404);
      // Тур по номеру — только тому ключу, который видит его в списке.
      expect((await product(tourCal, KEY_A)).status).toBe(200);
      expect((await product(tourCal, KEY_C)).status).toBe(200);
      expect((await product(tourCal, KEY_B)).status).toBe(404);
    });

    it('тур без календаря: свободны дни от сегодняшнего, прошедшие не называются', async () => {
      const { kamchatkaToday } = await import('@/lib/seat-requests/core');
      const today = kamchatkaToday();
      const shift = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

      const past = await availability(KEY_A, { productId: tourA, optionId: optionA, localDateStart: '2020-01-01', localDateEnd: '2020-01-10' });
      expect(await slotsOf(past)).toEqual([]);

      for (const calendar of [false, true]) {
        const around = await availability(KEY_A, {
          productId: tourA, optionId: optionA, localDateStart: shift(-400), localDateEnd: shift(-400 + 365),
        }, calendar);
        expect(around.status).toBe(200);
        expect(await slotsOf(around)).toEqual([]);
      }
      // Диапазон через сегодня: в ответе нет ни одного дня раньше сегодняшнего.
      const across = await slotsOf(await availability(KEY_A, {
        productId: tourCal, optionId: optionCal, localDateStart: shift(-3), localDateEnd: shift(2),
      }));
      expect(across.map((s) => s.localDate)).toEqual([shift(0), shift(1), shift(2)]);
      expect(across.every((s) => s.status === 'FREESALE')).toBe(true);
    });

    it('прошедший день календаря не называется: холд на него дверь всё равно не поставит', async () => {
      await pool.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots) VALUES ($1, '2020-01-05', 8)`,
        [tourCal],
      );
      for (const calendar of [false, true]) {
        const res = await availability(KEY_A, {
          productId: tourCal, optionId: optionCal, localDateStart: '2020-01-01', localDateEnd: '2020-01-10',
        }, calendar);
        expect(res.status).toBe(200);
        expect(await slotsOf(res)).toEqual([]);
      }
    });

    it('тур с сезоном без календаря: свободны только дни сезона', async () => {
      for (const calendar of [false, true]) {
        const edge = await slotsOf(await availability(KEY_A, {
          productId: tourSeason, optionId: optionSeason, localDateStart: `${Y}-05-25`, localDateEnd: `${Y}-06-05`,
        }, calendar));
        expect(edge.map((s) => s.localDate)).toEqual([1, 2, 3, 4, 5].map((d) => `${Y}-06-0${d}`));

        const winter = await slotsOf(await availability(KEY_A, {
          productId: tourSeason, optionId: optionSeason, localDateStart: `${Y}-11-01`, localDateEnd: `${Y}-11-10`,
        }, calendar));
        expect(winter).toEqual([]);
      }
    });

    it('холд: номер наличия — только выданный каналом для этого тура и опции', async () => {
      const day = `${Y}-08-15`;
      for (const availabilityId of [
        'abc',
        `x-${day}`,
        `999999-${optionA}-${day}`,
        `${tourA}-${optionCal}-${day}`,
        `${tourA}-${optionA}-${Y}-02-30`,
        `${tourA}-${optionA}-${day}-хвост`,
      ]) {
        const res = await hold(KEY_A, { productId: tourA, optionId: optionA, availabilityId });
        expect(res.status, availabilityId).toBe(400);
        expect(((await res.json()) as { error: string }).error, availabilityId).toBe('INVALID_AVAILABILITY_ID');
      }
      expect(await bookingsOn(tourA, day)).toBe(0);
      // Тот же день с настоящим номером — холд ставится.
      const ok = await hold(KEY_A, { productId: tourA, optionId: optionA, availabilityId: `${tourA}-${optionA}-${day}` });
      expect(ok.status).toBe(201);
      expect(await bookingsOn(tourA, day)).toBe(1);
    });

    it('холд на прошедший день — отказ, брони нет', async () => {
      const res = await hold(KEY_A, { productId: tourA, optionId: optionA, availabilityId: `${tourA}-${optionA}-2020-01-05` });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string; errorMessage: string };
      expect(body.error).toBe('INVALID_AVAILABILITY_ID');
      expect(body.errorMessage).toContain('in the past');
      expect(await bookingsOn(tourA, '2020-01-05')).toBe(0);
    });

    it('номер с ведущими нулями — не тот же тур под другим именем: ни наличия, ни второго холда', async () => {
      // «007» база прочла бы как 7, а номер наличия и поиск повтора брони
      // сравнивают строки: без отказа один запрос под двумя написаниями
      // давал бы два холда (находка читателя диффа, 02.12).
      const day = `${Y}-08-18`;
      const padded = `00${tourA}`;
      expect(await slotsOf(await availability(KEY_A, {
        productId: padded, optionId: optionA, localDateStart: day, localDateEnd: day,
      }))).toEqual([]);

      const first = await hold(KEY_A, { productId: tourA, optionId: optionA, availabilityId: `${tourA}-${optionA}-${day}` });
      expect(first.status).toBe(201);
      const again = await hold(KEY_A, { productId: padded, optionId: optionA, availabilityId: `${padded}-${optionA}-${day}` });
      expect(again.status).toBe(404);
      const paddedOption = await hold(KEY_A, { productId: tourA, optionId: `0${optionA}`, availabilityId: `${tourA}-0${optionA}-${day}` });
      expect(paddedOption.status).toBe(404);
      expect(await bookingsOn(tourA, day)).toBe(1);
    });

    it('день, закрытый оператором в календаре, свободным не называется и у тура без открытых дат', async () => {
      await pool.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, cancellation_reason)
         VALUES ($1, $2::date, 0, TRUE, 'Шторм')`,
        [tourA, `${Y}-08-21`],
      );
      for (const calendar of [false, true]) {
        const days = await slotsOf(await availability(KEY_A, {
          productId: tourA, optionId: optionA, localDateStart: `${Y}-08-20`, localDateEnd: `${Y}-08-22`,
        }, calendar));
        expect(days.map((s) => s.localDate)).toEqual([`${Y}-08-20`, `${Y}-08-22`]);
      }
      // И холд на закрытый день дверь не ставит — канал и дверь говорят одно.
      const res = await hold(KEY_A, { productId: tourA, optionId: optionA, availabilityId: `${tourA}-${optionA}-${Y}-08-21` });
      expect(res.status).toBe(400);
      expect(await bookingsOn(tourA, `${Y}-08-21`)).toBe(0);
    });

    it('компания по номеру — только ключу, который видит её в списке; мусорный номер — 404 и пустой список', async () => {
      const { GET } = await import('@/app/api/octo/suppliers/[id]/route');
      const supplier = (id: string, key: string) => GET(req(`/api/octo/suppliers/${id}`, key), { params: Promise.resolve({ id }) });
      expect((await supplier(OPERATOR_A, KEY_A)).status).toBe(200);
      expect((await supplier(OPERATOR_A, KEY_C)).status).toBe(200);
      const foreign = await supplier(OPERATOR_A, KEY_B);
      expect(foreign.status).toBe(404);
      expect(await foreign.text()).not.toContain('Оператор А');
      expect((await supplier('abc', KEY_C)).status).toBe(404);

      const { GET: listProducts } = await import('@/app/api/octo/products/route');
      const garbage = await listProducts(req('/api/octo/products?supplierId=abc', KEY_C));
      expect(garbage.status).toBe(200);
      expect(await garbage.json()).toEqual([]);
      const byA = (await (await listProducts(req(`/api/octo/products?supplierId=${OPERATOR_A}`, KEY_C))).json()) as Array<{ id: string }>;
      expect(byA.map((p) => p.id)).toContain(tourCal);
    });

    it('холд: номер тура или опции не из цифр — 404, а не ошибка сервера', async () => {
      const day = `${Y}-08-16`;
      const noTour = await hold(KEY_A, { productId: 'abc', optionId: optionA, availabilityId: `abc-${optionA}-${day}` });
      expect(noTour.status).toBe(404);
      expect(((await noTour.json()) as { error: string }).error).toBe('PRODUCT_NOT_FOUND');
      const noOption = await hold(KEY_A, { productId: tourA, optionId: 'default', availabilityId: `${tourA}-default-${day}` });
      expect(noOption.status).toBe(404);
      expect(((await noOption.json()) as { error: string }).error).toBe('OPTION_NOT_FOUND');
      expect(await bookingsOn(tourA, day)).toBe(0);
    });

    it('холд вне сезона у тура без календаря — отказ; день, открытый оператором в календаре, сезон не закрывает', async () => {
      const id = (date: string) => ({ productId: tourSeason, optionId: optionSeason, availabilityId: `${tourSeason}-${optionSeason}-${date}` });

      const winter = await hold(KEY_A, id(`${Y}-11-05`));
      expect(winter.status).toBe(400);
      const body = (await winter.json()) as { error: string; errorMessage: string };
      expect(body.error).toBe('INVALID_AVAILABILITY_ID');
      expect(body.errorMessage).toContain('outside the tour season');
      expect(await bookingsOn(tourSeason, `${Y}-11-05`)).toBe(0);

      expect((await hold(KEY_A, id(`${Y}-07-05`))).status).toBe(201);

      await pool.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots) VALUES ($1, $2::date, 8)`,
        [tourSeason, `${Y}-11-06`],
      );
      expect((await hold(KEY_A, id(`${Y}-11-06`))).status).toBe(201);
      expect(await bookingsOn(tourSeason, `${Y}-11-06`)).toBe(1);
    });

    it('то же правило сезона держит дверь сайта: правило одно на обе двери брони', async () => {
      // Правило вынесено из reserveBooking в общую функцию (assertStartInSeason).
      // Здесь — что дверь сайта его не потеряла: до 02.12 поведение этой двери
      // держал только тест по тексту исходника.
      const { reserveBooking, ReserveError } = await import('@/lib/bookings/reserve');
      const base = {
        tourId: Number(tourSeason), touristName: 'Турист с сайта', touristPhone: '+79990003344',
        participants: 1, createdVia: 'website',
      };
      const refused = await reserveBooking({ ...base, date: `${Y}-11-07` }).then(() => null, (e: unknown) => e);
      expect(refused).toBeInstanceOf(ReserveError);
      expect((refused as InstanceType<typeof ReserveError>).code).toBe('OUT_OF_SEASON');
      expect(await bookingsOn(tourSeason, `${Y}-11-07`)).toBe(0);

      expect((await reserveBooking({ ...base, date: `${Y}-07-06` })).bookingId).toBeTruthy();

      await pool.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots) VALUES ($1, $2::date, 8)`,
        [tourSeason, `${Y}-11-08`],
      );
      expect((await reserveBooking({ ...base, date: `${Y}-11-08` })).bookingId).toBeTruthy();
    });

    it('число мест назвал Ведар (1543, план броней 0.8): ни остатка, ни вместимости; холд считает места как прежде', async () => {
      const { VEDAR_SEATS_DATE_TEXT } = await import('@/lib/tours/seats-origin');
      const tourV = (await pool.query<{ id: string }>(
        `INSERT INTO operator_tours (operator_id, title, description, base_price, max_participants, duration_hours,
                                     location_type, activity_type, tour_image, is_active, is_published)
         VALUES ($1, 'Тур с датой Ведара (тест OCTO)', 'Описание тура для теста канала.', 10000, 8, 6,
                 'volcano', 'trekking', '/images/test.jpg', TRUE, TRUE)
         RETURNING id::text`, [OPERATOR_A],
      )).rows[0]!.id;
      const optionV = (await pool.query<{ id: string }>(
        `INSERT INTO tour_options (operator_tour_id, internal_name, is_active, price_adult)
         VALUES ($1, 'Стандарт', TRUE, 10000) RETURNING id::text`, [tourV],
      )).rows[0]!.id;
      const [dv, dop] = [`${Y}-09-10`, `${Y}-09-11`];
      // Дата Ведара — 8 мест (вместимость тура), дата оператора — 5.
      await pool.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots, slots_origin)
         VALUES ($1, $2::date, 8, 'platform_capacity'), ($1, $3::date, 5, NULL)`,
        [tourV, dv, dop],
      );
      const range = { productId: tourV, optionId: optionV, localDateStart: dv, localDateEnd: dop };
      const days = async (calendar: boolean) => {
        const res = await availability(KEY_A, range, calendar);
        expect(res.status).toBe(200);
        const list = (await res.json()) as Array<Record<string, unknown>>;
        return new Map(list.map((d) => [String(d.localDate), d]));
      };
      // Один ключ держит на дату одну бронь (индекс 050), поэтому холды на
      // одну дату — разными ключами, оба видят тур оператора А.
      const holdN = async (n: number, date: string, key: string) => {
        const { POST } = await import('@/app/api/octo/bookings/route');
        dayN += 1;
        return POST(req('/api/octo/bookings', key, {
          method: 'POST',
          body: {
            productId: tourV, optionId: optionV, availabilityId: `${tourV}-${optionV}-${date}`,
            unitItems: Array.from({ length: n }, () => ({ unitId: 'ADULT' })),
            contact: { fullName: 'Турист OCTO', emailAddress: TOURIST_EMAIL },
            resellerReference: `ref-vedar-${dayN}`,
          },
        }));
      };

      for (const calendar of [false, true]) {
        const at = await days(calendar);
        expect(at.get(dv), `calendar=${calendar}`).toMatchObject({ status: 'AVAILABLE', vacancies: null, capacity: null, seatsNote: VEDAR_SEATS_DATE_TEXT });
        expect(at.get(dop), `calendar=${calendar}`).toMatchObject({ status: 'AVAILABLE', vacancies: 5, capacity: 5 });
        expect('seatsNote' in at.get(dop)!, `calendar=${calendar}`).toBe(false);
      }

      // Холд на 6 из 8: остаётся 2 — у даты оператора это LIMITED с числом,
      // у даты Ведара — AVAILABLE без числа.
      expect((await holdN(6, dv, KEY_A)).status).toBe(201);
      for (const calendar of [false, true]) {
        const v = (await days(calendar)).get(dv)!;
        expect(v, `calendar=${calendar}`).toMatchObject({ status: 'AVAILABLE', vacancies: null, capacity: null });
      }

      // Гейт не менялся: сверх числа Ведара холд не встаёт, ровно в него — встаёт.
      const over = await holdN(3, dv, KEY_C);
      expect(over.status).toBe(400);
      expect(((await over.json()) as { error: string }).error).toBe('AVAILABILITY_SOLD_OUT');
      expect((await holdN(2, dv, KEY_C)).status).toBe(201);
      for (const calendar of [false, true]) {
        const v = (await days(calendar)).get(dv)!;
        expect(v, `calendar=${calendar}`).toMatchObject({ status: 'SOLD_OUT', vacancies: 0, capacity: null, seatsNote: VEDAR_SEATS_DATE_TEXT });
        if (calendar) expect(v.available).toBe(false);
      }

      // Оператор поставил своё число — триггер 1543 снял метку: дата его, и
      // число мест в ответе вернулось. Но тур берёт не больше 8, и все 8
      // заняты: вместимость дня — меньшее из мест даты и предела группы, как
      // у холда, поэтому дата продана, и холд на одного это подтверждает.
      await pool.query(
        `UPDATE tour_availability SET available_slots = 10 WHERE operator_tour_id = $1 AND date = $2::date`, [tourV, dv],
      );
      for (const calendar of [false, true]) {
        const v = (await days(calendar)).get(dv)!;
        expect(v, `calendar=${calendar}`).toMatchObject({ status: 'SOLD_OUT', vacancies: 0, capacity: 8 });
        expect('seatsNote' in v, `calendar=${calendar}`).toBe(false);
      }
      // Ключи А и «на всех» уже держат бронь на эту дату (индекс 050) —
      // холд ставит третий ключ того же оператора.
      const KEY_A2 = 'octo-test-key-operator-a-second';
      await pool.query(
        `INSERT INTO octo_api_keys (name, api_key, operator_id, can_create_bookings, rate_limit_per_minute)
         VALUES ('Второй реселлер оператора А', $1, $2, TRUE, 1000)`,
        [KEY_A2, OPERATOR_A],
      );
      const beyondTour = await holdN(1, dv, KEY_A2);
      expect(beyondTour.status).toBe(400);
      expect(((await beyondTour.json()) as { error: string }).error).toBe('AVAILABILITY_SOLD_OUT');

      // Оператор поднял предел группы до 10 — два места есть и у холда, и в ответе.
      await pool.query(`UPDATE operator_tours SET max_participants = 10 WHERE id = $1`, [tourV]);
      for (const calendar of [false, true]) {
        const v = (await days(calendar)).get(dv)!;
        expect(v, `calendar=${calendar}`).toMatchObject({ status: 'LIMITED', vacancies: 2, capacity: 10 });
        expect('seatsNote' in v, `calendar=${calendar}`).toBe(false);
      }

      // Дата Ведара, а предел группы потом снижен: 1543 ставила метку там, где
      // мест столько же, сколько берёт тур (10); оператор снизил предел до 4, и
      // метка с 10 местами осталась. Заняты 4 — по пределу дата продана: ответ
      // SOLD_OUT без числа Ведара, и холд на одного не встаёт.
      const dv2 = `${Y}-09-12`;
      await pool.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots, slots_origin)
         VALUES ($1, $2::date, 10, 'platform_capacity')`,
        [tourV, dv2],
      );
      expect((await holdN(4, dv2, KEY_A)).status).toBe(201);
      await pool.query(`UPDATE operator_tours SET max_participants = 4 WHERE id = $1`, [tourV]);
      const range2 = { ...range, localDateStart: dv2, localDateEnd: dv2 };
      for (const calendar of [false, true]) {
        const res = await availability(KEY_A, range2, calendar);
        expect(res.status).toBe(200);
        const v = ((await res.json()) as Array<Record<string, unknown>>).find((d) => d.localDate === dv2)!;
        expect(v, `calendar=${calendar}`).toMatchObject({ status: 'SOLD_OUT', vacancies: 0, capacity: null, seatsNote: VEDAR_SEATS_DATE_TEXT });
      }
      const overLowered = await holdN(1, dv2, KEY_C);
      expect(overLowered.status).toBe(400);
      expect(((await overLowered.json()) as { error: string }).error).toBe('AVAILABILITY_SOLD_OUT');
    });
  });
});
