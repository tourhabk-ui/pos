/**
 * Готовность партнёра принимать заявки — на настоящем PostgreSQL (план
 * готовности 23.11, этап 3c).
 *
 * Чек-лист в кабинете обязан совпадать с настоящими дверями, а не рисовать
 * галочки. Здесь судится чтение фактов на схеме прода:
 *  - карточка: статус заявки, настройка кабинета, витрина — условием витрины
 *    своей роли (у гида оно строже: приостановленный профиль в реестре не стоит);
 *  - канал: тот же `reachForPartner`, что у двери «поставить на витрину»;
 *  - содержимое: туры, объекты жилья, снаряжение, прайс перевозчика, прайс
 *    проката — теми же шлюзами, что у каталогов;
 *  - тестовый профиль: его опубликованный тур на сайт не выходит;
 *  - отказ базы: пункт «не удалось проверить», итог — не «готов»;
 *  - роут: партнёр берётся из входа; агенту чек-листа нет;
 *  - перепись готовности сезона (пункт 0.6 плана броней): кто открыл летнюю
 *    дату, брони без ответа, первый ответ и правило пробной брони в SQL.
 *
 * Своя база `partner_readiness_test`. Без KERNEL_PG_TEST_URL файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';
import type { ItemKey, PartnerReadiness, ReadinessCategory } from '@/lib/partners/readiness';

const viewer = vi.hoisted(() => ({ userId: '', role: '' }));
vi.mock('next/cache', () => ({ unstable_cache: (fn: () => unknown) => fn }));
vi.mock('@/lib/auth/middleware', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth/middleware')>()),
  requireRole: vi.fn(async () => ({ userId: viewer.userId, role: viewer.role })),
  // Дверь профиля оператора входит через requireOperator; кто владелец
  // карточки, а кто менеджер — решает уже база (lib/operators/team-access).
  requireOperator: vi.fn(async () => ({ userId: viewer.userId, role: viewer.role })),
}));

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[partner-readiness.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'partner_readiness_test';

type Card = {
  key: string; category: string; role?: string; profileStatus?: string; isPublic?: boolean; isTest?: boolean;
  onboarded?: boolean; status?: string; max?: number; telegram?: number;
};
const CARDS: Card[] = [
  { key: 'opNew',        category: 'operator' },
  { key: 'opReady',      category: 'operator', profileStatus: 'approved', isPublic: true, max: 710001 },
  { key: 'opPilot',      category: 'operator', profileStatus: 'approved', isPublic: true },
  { key: 'opDeleted',    category: 'operator', profileStatus: 'pending', max: 710002 },
  { key: 'opRejected',   category: 'operator', profileStatus: 'rejected', max: 710003 },
  { key: 'stand',        category: 'operator', profileStatus: 'approved', isTest: true, max: 710004 },
  { key: 'guideOk',      category: 'guide', profileStatus: 'approved', isPublic: true, telegram: 710005 },
  { key: 'guidePaused',  category: 'guide', profileStatus: 'approved', isPublic: true, status: 'suspended', telegram: 710006 },
  { key: 'stayNew',      category: 'stay' },
  { key: 'stayPending',  category: 'stay', onboarded: true, max: 710007 },
  { key: 'gearOk',       category: 'gear', onboarded: true, isPublic: true, max: 710008 },
  { key: 'carDraft',     category: 'transfer', max: 710009 },
  { key: 'carLive',      category: 'transfer', isPublic: true, max: 710010 },
  { key: 'carRental',    category: 'transfer', isPublic: true, max: 710011 },
  { key: 'carsNew',      category: 'cars', max: 710012 },
  { key: 'carsLive',     category: 'cars', isPublic: true, max: 710013 },
  { key: 'agent',        category: 'agent', profileStatus: 'approved' },
  // Карточки для двери «принять оферту» (этап 5): дописаны в конец, чтобы id прежних не сдвинулись.
  { key: 'offerOld',     category: 'gear', max: 710014 },
  { key: 'offerErase',   category: 'stay', max: 710015 },
  // Карточки для повторной подачи заявки (слово владельца 23.11): тоже в конец.
  { key: 'opResubmit',   category: 'operator', profileStatus: 'rejected', max: 710016 },
  { key: 'opApproved',   category: 'operator', profileStatus: 'approved', max: 710017 },
];
const idOf = (i: number) => `c3c00000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`;
const userOf = (i: number) => `c3c00000-0000-4000-8000-0000000002${String(i).padStart(2, '0')}`;
const ID = Object.fromEntries(CARDS.map((c, i) => [c.key, idOf(i)])) as Record<string, string>;
const USER = Object.fromEntries(CARDS.map((c, i) => [c.key, userOf(i)])) as Record<string, string>;
const CATEGORY = Object.fromEntries(CARDS.map((c) => [c.key, c.category])) as Record<string, string>;

withPg('готовность партнёра: факты из базы', () => {
  let pool: import('pg').Pool;

  const read = async (key: string, db?: { query: typeof pool.query }): Promise<PartnerReadiness> => {
    const { readPartnerReadiness } = await import('@/lib/partners/readiness-store');
    return readPartnerReadiness(
      { partnerId: ID[key], category: CATEGORY[key] as ReadinessCategory, viewer: 'owner' },
      db as never,
    );
  };
  const item = (r: PartnerReadiness, key: ItemKey) => r.items.find((i) => i.key === key);

  const addTour = (key: string, title: string, o: { published?: boolean; active?: boolean; deleted?: boolean } = {}) => pool.query(
    `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, activity_type, duration_hours, deleted_at)
     VALUES ($1, $2, 10000, 8, $3, $4, 'hiking', 6, CASE WHEN $5::boolean THEN NOW() ELSE NULL END)`,
    [ID[key], title, o.active ?? true, o.published ?? false, o.deleted === true],
  );

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    delete process.env.RENTAL_OPERATOR_PILOT_SLUGS;

    for (const [i, c] of CARDS.entries()) {
      await pool.query(
        `INSERT INTO users (id, email, name, password_hash, role) VALUES ($1, $2, 'Тест', 'x', $3)`,
        [userOf(i), `ready-${c.key.toLowerCase()}@example.test`, c.role ?? c.category],
      );
      await pool.query(
        `INSERT INTO partners (id, user_id, name, slug, category, contact, profile_status, is_public, is_test,
                               onboarding_completed, status, max_chat_id, telegram_chat_id)
         VALUES ($1, $2, $3, $4, $5, '{}'::jsonb, $6, $7, $8, $9, COALESCE($10, 'pending'), $11, $12)`,
        [
          idOf(i), userOf(i), `Готовность ${c.key}`, `ready-${c.key.toLowerCase()}`, c.category,
          c.profileStatus ?? 'none', c.isPublic === true, c.isTest === true, c.onboarded === true,
          c.status ?? null, c.max ?? null, c.telegram ?? null,
        ],
      );
    }

    await addTour('opReady', 'На витрине', { published: true });
    await addTour('opReady', 'Черновик');
    await addTour('opPilot', 'Тур пилота', { published: true });
    await addTour('opDeleted', 'Удалённый', { published: true, deleted: true });
    await addTour('opRejected', 'Тур отклонённого');
    await addTour('stand', 'Тур стенда', { published: true });

    await pool.query(
      `INSERT INTO accommodations (partner_id, name, type, coordinates, moderation_status)
       VALUES ($1, 'Дом на проверке', 'hotel', '{"lat":53,"lng":158}', 'pending')`, [ID.stayPending],
    );
    await pool.query(
      `INSERT INTO gear_items (partner_id, name, category, price_per_day, moderation_status)
       VALUES ($1, 'Палатка', 'tents', 500, 'approved')`, [ID.gearOk],
    );
    await pool.query(
      `INSERT INTO transfer_charter_prices (partner_id, vehicle_kind, line_kind, from_text, to_text, price_rub)
       VALUES ($1, 'vahtovka', 'destination', 'Петропавловск-Камчатский', 'Вулкан Горелый', 75000)`, [ID.carLive],
    );
    const offer = (key: string, title: string, active: boolean) => pool.query(
      `INSERT INTO car_rental_offers (partner_id, title, body_kind, seats, price_rub_per_day, driver, is_active)
       VALUES ($1, $2, 'suv', 5, 7000, 'self', $3)`, [ID[key], title, active],
    );
    await offer('carRental', 'Внедорожник', true);
    await offer('carsLive', 'Внедорожник', true);
    await offer('carsLive', 'Снят с линии', false);

    const { saveNewPriceDraft } = await import('@/lib/transfers/price-edit-store');
    const draft = await saveNewPriceDraft({
      partnerId: ID.carDraft,
      row: { vehicleKind: 'jeep', lineKind: 'destination', fromText: 'Петропавловск', toText: 'Горелый', priceRub: 45000, priceNote: null, conditions: null, validYear: 2026 },
    });
    expect(draft.outcome).toBe('saved');
  }, 300_000);

  afterAll(async () => {
    await pool?.end();
    const { pool: appPool } = await import('@/lib/db-pool');
    await (appPool as unknown as { end?: () => Promise<void> }).end?.();
    await dropTestDatabase(PG_URL, TEST_DB).catch(() => {});
  });

  describe('оператор', () => {
    it('новый: три шага за партнёром, витрина ждёт администратора', async () => {
      const r = await read('opNew');
      expect(r.verdict).toBe('not_ready');
      expect(r.headline).toBe('До приёма заявок осталось шагов: 3');
      expect(item(r, 'profile')).toMatchObject({ state: 'todo', href: '/hub/operator/onboarding' });
      expect(item(r, 'channel')?.state).toBe('todo');
      expect(item(r, 'content')).toMatchObject({ state: 'todo', href: '/hub/operator/tours/new' });
      expect(item(r, 'storefront')?.state).toBe('waiting');
      expect(item(r, 'storefront')?.detail).toContain('Без подключённого MAX или Telegram');
      // Карточка заведена мимо регистрации с отметкой: акцепта оферты в журнале нет.
      // Владельцу — шаг «принять», не обязательный (этап 5 плана готовности, 23.11).
      expect(item(r, 'offer')).toMatchObject({ state: 'todo', required: false, action: 'accept_offer' });
      expect(item(r, 'data_agreement')).toMatchObject({ state: 'waiting', required: false });
    });

    it('на витрине, с каналом и туром — готов; черновик считается, на сайте один', async () => {
      const r = await read('opReady');
      expect(r.verdict).toBe('ready');
      expect(r.headline).toBe('Готовы принимать заявки');
      expect(item(r, 'content')?.detail).toBe('Туров в кабинете: 2, на сайте: 1.');
      expect(r.items.filter((i) => i.required).every((i) => i.state === 'done')).toBe(true);
    });

    it('пилот на витрине без канала — не готов, и сказано почему', async () => {
      const r = await read('opPilot');
      expect(r.verdict).toBe('not_ready');
      expect(r.headline).toBe('Заявки до вас не доходят: не подключён ни MAX, ни Telegram');
      expect(item(r, 'storefront')?.state).toBe('done');
      expect(item(r, 'channel')?.state).toBe('todo');
    });

    it('удалённый тур не считается', async () => {
      const r = await read('opDeleted');
      expect(item(r, 'content')?.state).toBe('todo');
      expect(item(r, 'profile')?.state).toBe('done');
    });

    it('отклонённая заявка: шаг за партнёром — исправить профиль и отправить снова', async () => {
      const r = await read('opRejected');
      expect(item(r, 'profile')).toMatchObject({ state: 'todo', href: '/hub/operator/profile' });
      expect(r.verdict).toBe('not_ready');
    });

    it('тестовый профиль: опубликованный тур на сайт не выходит, витрины нет', async () => {
      const r = await read('stand');
      expect(item(r, 'content')?.detail).toBe('Туров в кабинете: 1, на сайте: 0.');
      expect(item(r, 'storefront')?.detail).toContain('тестовый профиль');
      expect(r.verdict).toBe('not_ready');
    });
  });

  describe('гид', () => {
    it('одобрен, в реестре, с каналом — готов и без своих туров', async () => {
      const r = await read('guideOk');
      expect(r.verdict).toBe('ready');
      expect(item(r, 'content')).toMatchObject({ state: 'todo', required: false });
    });

    it('приостановлен — в реестре не стоит, хотя флаг витрины поднят', async () => {
      const r = await read('guidePaused');
      expect(item(r, 'storefront')?.state).toBe('waiting');
      expect(r.verdict).toBe('not_ready');
    });
  });

  describe('жильё и снаряжение', () => {
    it('новый хозяин: настройка, канал, объект', async () => {
      const r = await read('stayNew');
      expect(item(r, 'profile')).toMatchObject({ state: 'todo', href: '/hub/stay/onboarding' });
      expect(item(r, 'content')).toMatchObject({ state: 'todo', href: '/hub/stay/accommodations/new' });
      expect(r.headline).toBe('До приёма заявок осталось шагов: 3');
    });

    it('объект на проверке: шаги партнёра выполнены, ждём администратора', async () => {
      const r = await read('stayPending');
      expect(item(r, 'content')?.detail).toBe('Объектов: 1, на сайте: 0, на проверке: 1.');
      expect(item(r, 'storefront')?.detail).toBe('На витрину карточку ставит администратор платформы.');
      expect(r.verdict).toBe('not_ready');
      expect(r.headline).toBe('Ваши шаги выполнены. Заявки пойдут, когда карточка выйдет на витрину');
    });

    it('прокат снаряжения с одобренной позицией — готов', async () => {
      const r = await read('gearOk');
      expect(r.verdict).toBe('ready');
      expect(item(r, 'content')?.detail).toBe('Позиций: 1, на сайте: 1.');
    });
  });

  describe('перевозчик и прокат автомобилей', () => {
    it('у перевозчика пункта «профиль» нет: такой двери у роли нет', async () => {
      for (const key of ['carDraft', 'carLive', 'carsNew']) {
        expect(item(await read(key), 'profile'), key).toBeUndefined();
      }
    });

    it('новая строка прайса на проверке — ждём администратора', async () => {
      const r = await read('carDraft');
      expect(item(r, 'content')).toMatchObject({ state: 'waiting' });
      expect(item(r, 'content')?.detail).toContain('строк: 1');
    });

    it('живая строка прайса — готов', async () => {
      const r = await read('carLive');
      expect(r.verdict).toBe('ready');
      expect(item(r, 'content')?.detail).toBe('Строк прайса на сайте: 1.');
    });

    it('перевозчик с одним прайсом проката (как «Лагуна») — прайс заведён', async () => {
      const r = await read('carRental');
      expect(item(r, 'content')?.state).toBe('done');
      expect(r.verdict).toBe('ready');
    });

    it('прокат без прайса и вне пилота: прайс заводит администратор', async () => {
      const r = await read('carsNew');
      expect(item(r, 'content')).toMatchObject({ state: 'waiting' });
      expect(item(r, 'content')?.detail).toContain('администратор платформы');
      expect(item(r, 'content')?.href).toBeUndefined();
    });

    it('участник пилота проката без прайса — шаг за ним', async () => {
      process.env.RENTAL_OPERATOR_PILOT_SLUGS = 'ready-carsnew';
      try {
        const r = await read('carsNew');
        expect(item(r, 'content')).toMatchObject({ state: 'todo', href: '/hub/carrier/rental' });
      } finally {
        delete process.env.RENTAL_OPERATOR_PILOT_SLUGS;
      }
    });

    it('прокат: снятая с линии строка не считается', async () => {
      const r = await read('carsLive');
      expect(item(r, 'content')?.detail).toBe('Строк прайса на сайте: 1.');
      expect(r.verdict).toBe('ready');
    });
  });

  describe('отказ базы — «не удалось проверить», а не «готов» и не «пусто»', () => {
    const broken = {
      query: (async () => { throw Object.assign(new Error('отказ'), { code: '57014' }); }) as never,
    };

    it('готовый партнёр при отказе чтения: итог неизвестен', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const r = await read('opReady', broken);
      expect(r.verdict).toBe('unknown');
      expect(r.headline).toBe('Готовность проверить не удалось');
      expect(item(r, 'profile')?.state).toBe('unknown');
      expect(item(r, 'content')?.state).toBe('unknown');
      expect(item(r, 'storefront')?.state).toBe('unknown');
      // Канал читается своим запросом и прочитан.
      expect(item(r, 'channel')?.state).toBe('done');
      // Оба отказа названы в логе по имени чтения и с SQLSTATE — ни один не заглушён.
      const logged = errors.mock.calls.map((c) => c.join(' '));
      expect(logged.some((l) => l.includes('карточка партнёра не прочитана') && l.includes('57014'))).toBe(true);
      expect(logged.some((l) => l.includes('содержимое (operator) не прочитано') && l.includes('57014'))).toBe(true);
      // Журнал акцепта не прочитан — «не удалось проверить», а не «оферта не принята».
      expect(item(r, 'offer')).toMatchObject({ state: 'unknown', required: false });
      expect(item(r, 'offer')?.action).toBeUndefined();
      expect(logged.some((l) => l.includes('акцепт оферты не прочитан') && l.includes('57014'))).toBe(true);
      errors.mockRestore();
    });

    it('известный невыполненный шаг сильнее неизвестного: не готов', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const r = await read('opNew', broken);
      expect(r.verdict).toBe('not_ready');
      errors.mockRestore();
    });
  });

  describe('роут GET /api/hub/partner/readiness', () => {
    const get = async (key: string, role?: string) => {
      viewer.userId = USER[key];
      viewer.role = role ?? CATEGORY[key];
      const { GET } = await import('@/app/api/hub/partner/readiness/route');
      const res = await GET(new NextRequest('http://localhost/api/hub/partner/readiness'));
      return { status: res.status, body: await res.json() as { success?: boolean; data?: PartnerReadiness | null; error?: string } };
    };

    it('партнёр берётся из входа: каждый видит свою карточку', async () => {
      const op = await get('opReady');
      expect(op.status).toBe(200);
      expect(op.body.data).toMatchObject({ category: 'operator', verdict: 'ready' });
      const stay = await get('stayNew');
      expect(stay.body.data).toMatchObject({ category: 'stay', verdict: 'not_ready' });
      const cars = await get('carsLive');
      expect(cars.body.data).toMatchObject({ category: 'cars', verdict: 'ready' });
    });

    it('чужую карточку параметром не спросить', async () => {
      const own = (await get('stayNew')).body.data;
      viewer.userId = USER.stayNew;
      viewer.role = 'stay';
      const { GET } = await import('@/app/api/hub/partner/readiness/route');
      // Чужая карточка — жильё с подключённым каналом и пройденной настройкой:
      // прочитай роут её, ответ отличался бы от своего.
      const foreign = ID.stayPending;
      const res = await GET(new NextRequest(
        `http://localhost/api/hub/partner/readiness?partnerId=${foreign}&partner_id=${foreign}&id=${foreign}`,
      ));
      const body = await res.json() as { data?: PartnerReadiness | null };
      expect(body.data).toEqual(own);
      expect(body.data?.items.find((i) => i.key === 'channel')?.state).toBe('todo');
      expect((await read('stayPending')).items.find((i) => i.key === 'channel')?.state).toBe('done');
    });

    it('агенту заявки не приходят — чек-листа нет', async () => {
      const r = await get('agent');
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ success: true, data: null });
    });

    it('в ответе нет ПД: ни почты, ни телефона, ни id чата', async () => {
      const r = await get('opReady');
      const text = JSON.stringify(r.body);
      expect(text).not.toContain('@');
      expect(text).not.toContain('710001');
      expect(text).not.toContain(USER.opReady);
    });
  });

  // Этап 5 плана готовности (23.11): партнёр, заведённый до отметки на
  // регистрации, принимает оферту из кабинета. Дверь судится целиком на схеме
  // прода — подменён только разбор JWT.
  describe('роут POST /api/hub/partner/offer — оферта из кабинета', () => {
    const accept = async (key: string, body: unknown, role?: string) => {
      viewer.userId = USER[key];
      viewer.role = role ?? CATEGORY[key];
      const { POST } = await import('@/app/api/hub/partner/offer/route');
      const res = await POST(new NextRequest('http://localhost/api/hub/partner/offer', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.77' },
        body: JSON.stringify(body),
      }));
      return { status: res.status, body: await res.json() as { success?: boolean; error?: string; data?: { version: string } } };
    };
    const journal = async (key: string) => (await pool.query<{
      offer_version: string; source: string; ip: string | null; user_id: string | null; accepted_at: Date;
    }>(
      `SELECT offer_version, source, ip, user_id::text AS user_id, accepted_at
         FROM partner_offer_acceptances WHERE partner_id = $1 ORDER BY id`, [ID[key]],
    )).rows;

    it('владелец принимает: строка журнала — своей карточке, с версией; чек-лист говорит «готово»', async () => {
      const { OFFER_VERSION } = await import('@/lib/legal/offer');
      expect(item(await read('opPilot'), 'offer')).toMatchObject({ state: 'todo', action: 'accept_offer' });
      expect(await journal('opPilot')).toHaveLength(0);

      const r = await accept('opPilot', { offer_accepted: true });
      expect(r).toEqual({ status: 200, body: { success: true, data: { version: OFFER_VERSION } } });

      const rows = await journal('opPilot');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ offer_version: '2026-10-05', source: 'cabinet', user_id: USER.opPilot, ip: '10.0.0.77' });

      const after = item(await read('opPilot'), 'offer');
      expect(after).toMatchObject({ state: 'done', required: false });
      expect(after?.action).toBeUndefined();
      expect(after?.detail).toContain('5 октября 2026 г.');
      // Готовности акцепт не меняет: пилот без канала как был «не готов», так и остался.
      expect((await read('opPilot')).verdict).toBe('not_ready');
      // Чужая карточка от этого акцепта не «приняла»: у соседа пункт прежний.
      expect(item(await read('opNew'), 'offer')?.state).toBe('todo');
    });

    it('карточку из запроса дверь не берёт: акцепт пишется своей, чужая пуста', async () => {
      const foreign = ID.stayPending;
      const r = await accept('stayNew', { offer_accepted: true, partnerId: foreign, partner_id: foreign, id: foreign });
      expect(r.status).toBe(200);
      expect(await journal('stayNew')).toHaveLength(1);
      expect(await journal('stayPending')).toHaveLength(0);
    });

    it('без отметки строки нет; агенту оферта не нужна — тоже нет', async () => {
      const { OFFER_REQUIRED_TEXT } = await import('@/lib/legal/offer');
      for (const body of [{}, { offer_accepted: false }, { offer_accepted: 'true' }]) {
        const r = await accept('carDraft', body);
        expect(r.status).toBe(400);
        expect(r.body.error).toBe(OFFER_REQUIRED_TEXT);
      }
      expect(await journal('carDraft')).toHaveLength(0);
      const agent = await accept('agent', { offer_accepted: true });
      expect(agent.status).toBe(400);
      expect(await journal('agent')).toHaveLength(0);
    });

    it('в журнале прежняя редакция: чек-лист просит принять действующую; акцепт прежнюю строку не трогает', async () => {
      await pool.query(
        `INSERT INTO partner_offer_acceptances (partner_id, user_id, offer_version, accepted_at, source)
         VALUES ($1, $2, '2025-01-01', NOW() - INTERVAL '300 days', 'registration')`, [ID.offerOld, USER.offerOld],
      );
      const before = item(await read('offerOld'), 'offer');
      expect(before).toMatchObject({ state: 'todo', action: 'accept_offer', required: false });
      expect(before?.detail).toContain('Вы принимали прежнюю редакцию оферты.');
      const kept = (await journal('offerOld'))[0];

      expect((await accept('offerOld', { offer_accepted: true })).status).toBe(200);
      const rows = await journal('offerOld');
      expect(rows.map((x) => x.offer_version)).toEqual(['2025-01-01', '2026-10-05']);
      expect(rows[0]).toEqual(kept);
      expect(item(await read('offerOld'), 'offer')?.state).toBe('done');
    });

    // Слово владельца 24.11: «Партнёры, заведённые до оферты, принимают её при
    // следующем входе в кабинет, до сезона». Кабинет спрашивает состояние
    // просьбы этим чтением — оно судится на той же схеме, что и дверь акцепта.
    it('GET: состояние просьбы — по журналу своей карточки; чтение ничего не пишет', async () => {
      const ask = async (key: string, role?: string) => {
        viewer.userId = USER[key];
        viewer.role = role ?? CATEGORY[key];
        const { GET } = await import('@/app/api/hub/partner/offer/route');
        const res = await GET(new NextRequest('http://localhost/api/hub/partner/offer'));
        const json = await res.json() as { data?: { state: string; previous: boolean; edition: string } };
        return { status: res.status, data: json.data };
      };
      const total = async () => Number((await pool.query(`SELECT COUNT(*)::int AS n FROM partner_offer_acceptances`)).rows[0].n);
      const before = await total();

      // Заведён до отметки: просьба, и не «оферта обновилась».
      expect(await journal('stayPending')).toHaveLength(0);
      expect(await ask('stayPending')).toEqual({
        status: 200, data: { state: 'needed', previous: false, edition: '5 октября 2026 г.' },
      });
      // Принял действующую редакцию (тесты выше): просить не о чем.
      expect((await ask('opPilot')).data?.state).toBe('accepted');
      // В журнале сначала прежняя редакция, потом действующая (тест выше): принято.
      expect((await ask('offerOld')).data?.state).toBe('accepted');
      // Агенту оферта не нужна.
      expect((await ask('agent')).data?.state).toBe('not_needed');
      // Чтение журнал не пополняет.
      expect(await total()).toBe(before);
    });

    it('GET: в журнале только прежняя редакция — просьба с пометкой «оферта обновилась»', async () => {
      viewer.userId = USER.opNew;
      viewer.role = CATEGORY.opNew;
      const { GET } = await import('@/app/api/hub/partner/offer/route');
      const client = await pool.connect();
      try {
        // Строка прежней редакции живёт только внутри этой проверки: соседним тестам журнал opNew нужен пустым.
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO partner_offer_acceptances (partner_id, user_id, offer_version, accepted_at, source)
           VALUES ($1, $2, '2025-01-01', NOW() - INTERVAL '10 days', 'registration') RETURNING id::text AS id`, [ID.opNew, USER.opNew],
        );
        const res = await GET(new NextRequest('http://localhost/api/hub/partner/offer'));
        expect((await res.json() as { data: unknown }).data).toMatchObject({ state: 'needed', previous: true });
        await client.query(`DELETE FROM partner_offer_acceptances WHERE id = $1::bigint`, [inserted.rows[0].id]);
      } finally {
        client.release();
      }
      const again = await GET(new NextRequest('http://localhost/api/hub/partner/offer'));
      expect((await again.json() as { data: unknown }).data).toMatchObject({ state: 'needed', previous: false });
    });

    it('журнал не принимает акцепт без версии и с неизвестным источником', async () => {
      const insert = (version: string | null, source: string) => pool.query(
        `INSERT INTO partner_offer_acceptances (partner_id, user_id, offer_version, source) VALUES ($1, $2, $3, $4)`,
        [ID.carDraft, USER.carDraft, version, source],
      );
      await expect(insert(null, 'cabinet')).rejects.toMatchObject({ code: '23502' });
      await expect(insert('  ', 'cabinet')).rejects.toMatchObject({ code: '23514' });
      await expect(insert('2026-10-05', 'admin')).rejects.toMatchObject({ code: '23514' });
      expect(await journal('carDraft')).toHaveLength(0);
    });

    it('удаление аккаунта: из журнала уходят адрес и ссылка на человека, версия и время акцепта остаются', async () => {
      expect((await accept('offerErase', { offer_accepted: true })).status).toBe(200);
      const [before] = await journal('offerErase');
      expect(before).toMatchObject({ ip: '10.0.0.77', user_id: USER.offerErase });

      const { eraseUser } = await import('@/lib/account/erase');
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const counts = await eraseUser(c as never, USER.offerErase, 'account_deleted');
        await c.query('COMMIT');
        expect(counts.partner_offer_acceptances).toBe(1);
      } catch (err) {
        await c.query('ROLLBACK');
        throw err;
      } finally {
        c.release();
      }
      const rows = await journal('offerErase');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ ip: null, user_id: null, offer_version: '2026-10-05', source: 'cabinet' });
      expect(rows[0].accepted_at.getTime()).toBe(before.accepted_at.getTime());
      // Чужие строки журнала стирание не задело.
      expect((await journal('opPilot'))[0]).toMatchObject({ ip: '10.0.0.77', user_id: USER.opPilot });
    });
  });

  /**
   * Слово владельца 23.11: «отклонённый оператор видит причину отказа и может
   * подать заявку снова, как у гида». Мок принял бы любой SQL; здесь условие
   * «только из отклонённой» и журнал заявок судит сервер.
   */
  describe('дверь профиля оператора: повторная подача после отказа', () => {
    const as = (key: string, role?: string) => { viewer.userId = USER[key]; viewer.role = role ?? CATEGORY[key]; };
    const patch = async (key: string, body: unknown) => {
      as(key);
      const { PATCH } = await import('@/app/api/hub/operator/profile/route');
      const res = await PATCH(new NextRequest('http://localhost/api/hub/operator/profile', { method: 'PATCH', body: JSON.stringify(body) }));
      return { status: res.status, body: await res.json() };
    };
    const open = async (key: string) => {
      as(key);
      const { GET } = await import('@/app/api/hub/operator/profile/route');
      const res = await GET(new NextRequest('http://localhost/api/hub/operator/profile'));
      return { status: res.status, body: await res.json() };
    };
    const cardOf = async (key: string) => (await pool.query<{ profile_status: string; profile_review_comment: string | null; applied_at: Date | null; description: string | null }>(
      `SELECT profile_status, profile_review_comment, applied_at, description FROM partners WHERE id = $1`, [ID[key]],
    )).rows[0];
    const journalOf = async (key: string) => (await pool.query<{ status: string; review_comment: string | null }>(
      `SELECT status, review_comment FROM operator_applications WHERE partner_id = $1 ORDER BY created_at`, [ID[key]],
    )).rows;

    beforeAll(async () => {
      // Отказ администратора, как его пишет роут решения: причина в карточке и в журнале.
      for (const key of ['opResubmit', 'opRejected']) {
        await pool.query(
          `UPDATE partners SET profile_review_comment = 'Не указан телефон компании.', applied_at = NOW() - INTERVAL '3 days' WHERE id = $1`, [ID[key]],
        );
        await pool.query(
          `INSERT INTO operator_applications (partner_id, user_id, status, company_name, review_comment)
           VALUES ($1, $2, 'rejected', 'Готовность', 'Не указан телефон компании.')`, [ID[key], USER[key]],
        );
      }
    });

    it('отклонённый владелец видит причину отказа в ответе профиля', async () => {
      const r = await open('opResubmit');
      expect(r.status).toBe(200);
      expect(r.body.data).toMatchObject({ profile_status: 'rejected', profile_review_comment: 'Не указан телефон компании.', viewer: 'owner' });
    });

    it('подача снова: заявка в очереди, время подачи новое, журнал снова ждёт; причина прошлого отказа остаётся', async () => {
      const before = await cardOf('opResubmit');
      const r = await patch('opResubmit', { submit_for_review: true, description: 'Исправленное описание компании.' });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({ success: true, profile_status: 'pending' });
      const after = await cardOf('opResubmit');
      expect(after.profile_status).toBe('pending');
      expect(after.description).toBe('Исправленное описание компании.');
      expect(after.applied_at!.getTime()).toBeGreaterThan(before.applied_at!.getTime());
      expect(after.profile_review_comment).toBe('Не указан телефон компании.');
      expect(await journalOf('opResubmit')).toEqual([{ status: 'pending', review_comment: 'Не указан телефон компании.' }]);
      // Чек-лист: шаг закрыт — заявка отправлена.
      expect(item(await read('opResubmit'), 'profile')).toMatchObject({ state: 'done' });
    });

    it('вторая подача той же заявки — 409 словами, время подачи не переписано', async () => {
      const before = await cardOf('opResubmit');
      const r = await patch('opResubmit', { submit_for_review: true });
      expect(r.status).toBe(409);
      expect(r.body.error).toBe('Заявка уже на проверке — дождитесь решения администратора');
      expect((await cardOf('opResubmit')).applied_at!.getTime()).toBe(before.applied_at!.getTime());
    });

    it('одобренному и не подававшему подавать нечего — 409, карточка прежняя', async () => {
      const approved = await patch('opApproved', { submit_for_review: true });
      expect(approved.status).toBe(409);
      expect(approved.body.error).toBe('Профиль уже одобрен — подавать заявку снова не нужно');
      expect((await cardOf('opApproved')).profile_status).toBe('approved');
      const fresh = await patch('opNew', { submit_for_review: true });
      expect(fresh.status).toBe(409);
      expect((await cardOf('opNew')).profile_status).toBe('none');
    });

    it('обычное сохранение профиля отклонённую заявку в очередь не возвращает', async () => {
      const r = await patch('opRejected', { description: 'Просто правка описания.' });
      expect(r.status).toBe(200);
      expect((await cardOf('opRejected')).profile_status).toBe('rejected');
      expect(await journalOf('opRejected')).toEqual([{ status: 'rejected', review_comment: 'Не указан телефон компании.' }]);
      // Чек-лист отклонённого: шаг за ним, дверь названа.
      expect(item(await read('opRejected'), 'profile')).toMatchObject({ state: 'todo', href: '/hub/operator/profile' });
    });

    it('чужую карточку этой дверью не подать: карточка берётся из входа', async () => {
      // Вошёл одобренный оператор и шлёт флаг — меняется (и отказывает) только его карточка.
      const before = await cardOf('opRejected');
      const r = await patch('opApproved', { submit_for_review: true, partner_id: ID.opRejected, id: ID.opRejected });
      expect(r.status).toBe(409);
      expect((await cardOf('opRejected')).profile_status).toBe(before.profile_status);
    });
  });

  /**
   * Пункт 0.6 плана броней: еженедельная перепись готовности сезона
   * (lib/bookings/season-readiness-census.ts) на настоящей схеме. Мок принял
   * бы любой SQL; здесь сервер судит, кто открыл дату (два журнала, окно
   * применения миграции), счёт броней, гостевые с одного телефона, первый
   * ответ по ленте CRM и что правило пробной брони в SQL совпадает с
   * `isTestTouristName`. Компании сцены — свои, прежние карточки не трогаются.
   */
  describe('перепись готовности сезона (пункт 0.6 плана броней)', () => {
    /** 07.12.2026 12:00 по Камчатке: лето — 01.06–30.09.2027. */
    const NOW = new Date('2026-12-07T00:00:00Z');
    const sid = (n: number) => `c3c00000-0000-4000-8000-0000000006${String(n).padStart(2, '0')}`;
    const suid = (n: number) => `c3c00000-0000-4000-8000-0000000007${String(n).padStart(2, '0')}`;
    const S = { a: sid(1), b: sid(2), c: sid(3), d: sid(4), e: sid(5) };
    const tour: Record<string, number> = {};
    const PHONE = '+7 900 111-22-33';
    const MIG = { fish: '1106_fishingkam_profile_tours_by_partner_site.sql', fishSlots: '1376_fishingkam_slots_14.sql' };
    const APPLIED = { fish: '2026-09-30 10:00:00', fishSlots: '2026-11-03 10:00:00' };

    const addPartner = async (n: number, name: string, o: { user?: boolean; max?: number; telegram?: number; userTelegram?: number } = {}) => {
      if (o.user !== false) {
        await pool.query(
          `INSERT INTO users (id, email, name, password_hash, role, telegram_id) VALUES ($1, $2, 'Тест', 'x', 'operator', $3)`,
          [suid(n), `season-${n}@example.test`, o.userTelegram ?? null],
        );
      }
      await pool.query(
        `INSERT INTO partners (id, user_id, name, slug, category, contact, profile_status, is_public, max_chat_id, telegram_chat_id)
         VALUES ($1, $2, $3, $4, 'operator', '{}'::jsonb, 'approved', true, $5, $6)`,
        [sid(n), o.user === false ? null : suid(n), name, `season-${n}`, o.max ?? null, o.telegram ?? null],
      );
    };
    const addSeasonTour = async (key: string, partner: string, o: { slug?: string; anyDay?: boolean; season?: [string, string] | null; published?: boolean; days?: number } = {}) => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, activity_type,
                                     duration_hours, slug, schedule_kind, season_start, season_end, multi_day_count)
         VALUES ($1, $2, 10000, 8, true, $3, 'hiking', 6, $4, $5, $6, $7, $8) RETURNING id`,
        [partner, `Сезон ${key}`, o.published ?? true, o.slug ?? `season-tour-${key}`, o.anyDay ? 'any_day' : 'departures',
          o.season?.[0] ?? null, o.season?.[1] ?? null, o.days ?? null],
      );
      tour[key] = Number(rows[0].id);
    };
    /** Время правки строки — как у вставленной миграцией: равно созданию, если не названо своё. */
    const addDate = (key: string, date: string, o: { createdAt?: string; updatedAt?: string; cancelled?: boolean; deleted?: boolean } = {}) => pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, booked_slots, is_cancelled, created_at, updated_at, deleted_at)
       VALUES ($1, $2, 8, 0, $3, COALESCE($4::timestamp, NOW()), COALESCE($6::timestamp, $4::timestamp, NOW()), CASE WHEN $5::boolean THEN NOW() END)`,
      [tour[key], date, o.cancelled === true, o.createdAt ?? null, o.deleted === true, o.updatedAt ?? null],
    );
    /**
     * Параметры запроса дат, где у 1106 свои туры сцены, а у прочих миграций
     * реестра — настоящие. Раскладка та же, что у `migrationParams`: это
     * сверяется в тесте окна.
     */
    const paramsWithFish = async (fish: unknown[]) => {
      const { MIGRATION_DATE_SOURCES } = await import('@/lib/bookings/season-readiness-census');
      return MIGRATION_DATE_SOURCES.flatMap((m) => m.file === MIG.fish
        ? fish
        : [m.file, m.tourSlugs, m.tourIds?.partnerId ?? '', m.tourIds?.ids ?? []]);
    };
    const chatProposal = (partner: string, key: string, perDate: Array<{ date: string; result: string }>, status = 'done') => pool.query(
      `INSERT INTO operator_chat_date_proposals (partner_id, channel, chat_id, tour_id, dates, seats, status, outcome, expires_at, used_at)
       VALUES ($1, 'max', 1, $2, $3::date[], 8, $4::varchar, $5::jsonb, NOW() + interval '1 day', CASE WHEN $4::varchar IN ('done', 'refused') THEN NOW() END)`,
      [partner, tour[key], perDate.map((p) => p.date), status, status === 'done' || status === 'refused' ? JSON.stringify({ perDate }) : null],
    );
    const adminAction = (key: string, perDate: Array<{ date: string; result: string }>, status = 'done') => pool.query(
      `INSERT INTO admin_chat_actions (admin_user_id, channel, chat_id, subject_kind, subject_id, action, status, outcome, params, expires_at, used_at)
       VALUES ($1, 'max', 1, 'tour', $2, 'open_dates', $3::varchar, $4::jsonb, '{}'::jsonb, NOW() + interval '1 day',
               CASE WHEN $3::varchar IN ('running', 'done', 'refused') THEN NOW() END)`,
      [USER.agent, String(tour[key]), status, status === 'done' || status === 'refused' ? JSON.stringify({ perDate, operatorName: 'Тест' }) : null],
    );
    const setApplied = async (file: string, at: string) => {
      const upd = await pool.query(`UPDATE _migrations SET applied_at = $2::timestamp WHERE name = $1`, [file, at]);
      if (upd.rowCount === 0) await pool.query(`INSERT INTO _migrations (name, applied_at) VALUES ($1, $2::timestamp)`, [file, at]);
    };
    const addBooking = async (key: string, o: {
      name?: string; phone?: string | null; status?: string; date?: string; hoursAgo?: number; userId?: string | null;
      payment?: string; paidAt?: boolean; consent?: string | null; deleted?: boolean;
    } = {}): Promise<number> => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO operator_bookings (operator_tour_id, tourist_name, tourist_phone, booking_date, participants, booking_status,
                                        payment_status, paid_at, pd_consent_source, user_id, deleted_at, created_at)
         VALUES ($1, $2, $3, $4, 1, $5, $6, CASE WHEN $7::boolean THEN NOW() END, $8, $9, CASE WHEN $10::boolean THEN NOW() END,
                 NOW() - make_interval(hours => $11::int))
         RETURNING id`,
        [tour[key], o.name ?? 'Иван Петров', o.phone === undefined ? '+7 900 000-00-01' : o.phone, o.date ?? '2027-07-10',
          o.status ?? 'confirmed', o.payment ?? 'pending', o.paidAt === true, o.consent ?? null, o.userId === undefined ? suid(9) : o.userId,
          o.deleted === true, o.hoursAgo ?? 1],
      );
      return Number(rows[0].id);
    };
    const answer = (partner: string, bookingId: number, minutesAfter: number, actor = 'partner_user', kind = 'status_change') => pool.query(
      `INSERT INTO crm_events (partner_id, source_kind, source_id, kind, actor_kind, title, occurred_at)
       SELECT $1, 'operator_booking', $2::text, $3, $4, 'Ответ', b.created_at + make_interval(mins => $5::int)
         FROM operator_bookings b WHERE b.id = $2::bigint`,
      [partner, String(bookingId), kind, actor, minutesAfter],
    );

    beforeAll(async () => {
      await pool.query(`INSERT INTO users (id, email, name, password_hash, role) VALUES ($1, 'season-tourist@example.test', 'Турист', 'x', 'tourist')`, [suid(9)]);
      // А: MAX, автоподтверждение включено; даты из двух журналов и без записи.
      await addPartner(1, 'Перепись Альфа', { max: 760001 });
      await pool.query(`INSERT INTO operator_settings (user_id, auto_confirm_bookings) VALUES ($1, true)`, [suid(1)]);
      // Б: только Telegram карточки, настроек нет; тур Б миграциям реестра не назван — его даты
      // «не записано», а оценкой Ведара (1106) они становятся только в сцене окна правки.
      await addPartner(2, 'Перепись Бета', { telegram: 760002 });
      // В: без кабинета и без чата; тур «в любой день» с летним сезоном и без сезона.
      await addPartner(3, 'Перепись Вега', { user: false });
      // Г: Telegram только у аккаунта, автоподтверждение выключено; дата из чата.
      await addPartner(4, 'Перепись Гамма', { userTelegram: 760004 });
      await pool.query(`INSERT INTO operator_settings (user_id, auto_confirm_bookings) VALUES ($1, false)`, [suid(4)]);
      // Д: тур не на витрине — компании в переписи нет.
      await addPartner(5, 'Перепись Дельта', { max: 760005 });

      await addSeasonTour('a1', S.a);
      await addSeasonTour('a2', S.a);
      await addSeasonTour('b1', S.b);
      await addSeasonTour('c1', S.c, { anyDay: true, season: ['2027-06-01', '2027-09-30'] });
      await addSeasonTour('c2', S.c, { anyDay: true, season: null });
      await addSeasonTour('c3', S.c, { anyDay: true, season: ['2026-12-01', '2027-03-31'] });
      // Длина тура — как на витрине: 7 дней при сезоне до 3 июня летом не начать,
      // 5 дней в трёхдневный сезон не уложить; 7 дней с сезоном до 15 октября —
      // последний старт 9 октября, летом начать можно.
      await addSeasonTour('c4', S.c, { anyDay: true, season: ['2027-05-01', '2027-06-03'], days: 7 });
      await addSeasonTour('c5', S.c, { anyDay: true, season: ['2027-07-01', '2027-07-03'], days: 5 });
      await addSeasonTour('c6', S.c, { anyDay: true, season: ['2027-09-01', '2027-10-15'], days: 7 });
      // Сезон после лета: старт 1 октября летом не начать.
      await addSeasonTour('c7', S.c, { anyDay: true, season: ['2027-10-01', '2027-10-31'] });
      await addSeasonTour('d1', S.d);
      await addSeasonTour('e1', S.e, { published: false });

      // 1338 и 1420 не трогаются: их даты в схеме вставил настоящий прогон
      // миграций со своей отметкой. Границы окна судятся на 1106, правка —
      // и на правке Ведара 1376: компании этих миграций в схеме нет.
      await setApplied(MIG.fish, APPLIED.fish);
      await setApplied(MIG.fishSlots, APPLIED.fishSlots);

      // А: 01.07 — чат; 02.07 — MAX администратора; 03.07 — в чате отказ;
      // 04.07 — записи нет; 05.07 — отменена; 05.10 — вне лета; 06.07 — в
      // журнале чужой компании; 07.07 — действие администратора не исполнено;
      // 08.07 — второй тур, чат с итогом «уже открыта»; 09.07 — строка
      // календаря удалена.
      for (const d of ['2027-07-01', '2027-07-02', '2027-07-03', '2027-07-04', '2027-07-06', '2027-07-07', '2027-10-05']) await addDate('a1', d);
      await addDate('a1', '2027-07-05', { cancelled: true });
      await addDate('a1', '2027-07-09', { deleted: true });
      await addDate('a2', '2027-07-08');
      await chatProposal(S.a, 'a1', [{ date: '2027-07-01', result: 'opened' }, { date: '2027-07-03', result: 'refused_past' }]);
      await chatProposal(S.a, 'a1', [{ date: '2027-07-05', result: 'opened' }, { date: '2027-10-05', result: 'opened' }]);
      await chatProposal(S.b, 'a1', [{ date: '2027-07-06', result: 'opened' }]);
      await chatProposal(S.a, 'a2', [{ date: '2027-07-08', result: 'already_open' }]);
      await adminAction('a1', [{ date: '2027-07-02', result: 'reopened' }]);
      await adminAction('a1', [{ date: '2027-07-07', result: 'opened' }], 'ready');

      // Б: 01.08 создана за 5 минут до отметки 1106, 02.08 — за 20 минут, 03.08 — после неё.
      await addDate('b1', '2027-08-01', { createdAt: '2026-09-30 09:55:00' });
      await addDate('b1', '2027-08-02', { createdAt: '2026-09-30 09:40:00' });
      await addDate('b1', '2027-08-03', { createdAt: '2026-09-30 10:01:00' });
      // Г: дата открыта в чате с итогом «переписана».
      await addDate('d1', '2027-07-20');
      await chatProposal(S.d, 'd1', [{ date: '2027-07-20', result: 'updated' }]);
      // Д: даты есть, тур не на витрине.
      await addDate('e1', '2027-07-01');

      // Брони А.
      const answered: number[] = [];
      for (let i = 0; i < 5; i++) answered.push(await addBooking('a1', { hoursAgo: 48 + i }));
      for (const [i, id] of answered.entries()) await answer(S.a, id, (i + 1) * 10);
      // Пробная бронь с ответом через 10 часов: в медиану не идёт.
      const probe = await addBooking('a1', { name: 'Тест Сергей', hoursAgo: 47 });
      await answer(S.a, probe, 600);
      const systemOnly = await addBooking('a1', { hoursAgo: 30 });
      await answer(S.a, systemOnly, 1, 'system');
      await addBooking('a1', { status: 'new', hoursAgo: 30 });                       // new дольше суток
      await addBooking('a1', { status: 'new', hoursAgo: 2, date: '2026-12-08' });    // new на завтра
      await addBooking('a1', { status: 'new', hoursAgo: 2, date: '2026-12-10' });    // через три дня — не «ближайшие»
      await addBooking('a1', { status: 'new', hoursAgo: 2, date: '2026-12-07' });    // сегодня — «ближайшие»
      await addBooking('a1', { status: 'new', hoursAgo: 2, date: '2026-12-09' });    // послезавтра — «ближайшие»
      await addBooking('a1', { status: 'new', hoursAgo: 2, date: '2026-12-06' });    // вчера — нет
      await addBooking('a1', { status: 'confirmed', hoursAgo: 2, date: '2026-12-08' }); // подтверждена — нет
      await addBooking('a1', { name: 'Тест Ольга', status: 'new', hoursAgo: 2, date: '2026-12-08' }); // пробная — нет
      await addBooking('a1', { payment: 'paid', paidAt: false });                    // оплачено без времени
      await addBooking('a1', { payment: 'paid', paidAt: true });
      await addBooking('a1', { consent: 'api' });
      await addBooking('a1', { status: 'new', hoursAgo: 40, deleted: true });       // удалённая не в счёт
      // Гостевые: четыре на одну дату с одного телефона в разной записи — как
      // хранят форма сайта (+7…), импорт (7…), бот Кузьмича (8…) и номер без
      // кода страны; остальные — не тот номер, не та дата, не «new», удалена,
      // с аккаунтом, без цифр в телефоне.
      await addBooking('a1', { status: 'new', userId: null, phone: PHONE, date: '2027-08-15' });
      await addBooking('a1', { status: 'new', userId: null, phone: '79001112233', date: '2027-08-15' });
      await addBooking('a1', { status: 'new', userId: null, phone: '8 900 111-22-33', date: '2027-08-15' });
      await addBooking('a1', { status: 'new', userId: null, phone: '900 111 22 33', date: '2027-08-15' });
      await addBooking('a1', { status: 'new', userId: null, phone: '+7 900 999-88-77', date: '2027-08-15' });
      await addBooking('a1', { status: 'new', userId: null, phone: PHONE, date: '2027-08-16' });
      await addBooking('a1', { status: 'confirmed', userId: null, phone: PHONE, date: '2027-08-15' });
      await addBooking('a1', { status: 'new', userId: null, phone: PHONE, date: '2027-08-15', deleted: true });
      await addBooking('a1', { status: 'new', phone: PHONE, date: '2027-08-15' });
      await addBooking('a1', { status: 'new', userId: null, phone: '8 914 123-45-67', date: '2027-08-18' });
      await addBooking('a1', { status: 'new', userId: null, phone: '+7 914 123-45-67', date: '2027-08-18' });
      await addBooking('a1', { status: 'new', userId: null, phone: '', date: '2027-08-17' });
      await addBooking('a1', { status: 'new', userId: null, phone: 'нет', date: '2027-08-17' });
      // Пробные брони: в счёт не идут, считаются отдельно. «Тестов» — не пробная.
      await addBooking('a1', { name: 'ТЕСТ Иван', status: 'new', hoursAgo: 30, consent: 'api' });
      await addBooking('a1', { name: 'test booking', status: 'new', userId: null, phone: PHONE, date: '2027-08-15' });
      await addBooking('a1', { name: 'Тестов Пётр', status: 'new', hoursAgo: 30 });
      // Бронь Д: тур не на витрине — компании нет, её брони не читаются.
      await addBooking('e1', { status: 'new', hoursAgo: 30 });
    });

    const census = async () => {
      const { readSeasonReadiness } = await import('@/lib/bookings/season-readiness-census');
      const r = await readSeasonReadiness(NOW, pool);
      const mine = r.companies.filter((c) => Object.values(S).includes(c.partner_id));
      return { r, mine, of: (id: string) => mine.find((c) => c.partner_id === id)! };
    };

    it('все запросы выполняются на схеме прода, замеры прочитаны', async () => {
      const { r } = await census();
      expect(r.failures).toEqual([]);
      expect(r.summer).toEqual({ year: 2027, from: '2027-06-01', to: '2027-09-30' });
    });

    it('компании — только с туром на витрине; канал и автоподтверждение из базы', async () => {
      const { mine, of } = await census();
      expect(mine.map((c) => c.name)).toEqual(['Перепись Альфа', 'Перепись Бета', 'Перепись Вега', 'Перепись Гамма']);
      // Порядок всего списка — по алфавиту.
      const { r } = await census();
      expect(r.companies.map((c) => c.name)).toEqual([...r.companies.map((c) => c.name)].sort((x, y) => x.localeCompare(y, 'ru')));
      expect(of(S.a)).toMatchObject({ live_tours: 2, channel: 'max', auto_confirm: 'on' });
      expect(of(S.b)).toMatchObject({ live_tours: 1, channel: 'telegram_only', auto_confirm: 'not_set' });
      expect(of(S.c)).toMatchObject({ live_tours: 7, channel: 'none', auto_confirm: 'no_account', any_day_summer: 2, any_day_no_season: 1 });
      expect(of(S.d)).toMatchObject({ channel: 'telegram_only', auto_confirm: 'off' });
    });

    it('кто открыл дату: два журнала, окно применения миграции, «не знаю»; цель — от компании, при «не записано» — не знаем', async () => {
      const { of } = await census();
      expect(of(S.a).dates).toEqual({
        operator_chat: { dates: 2, tours: 2 },
        operator_door: { dates: 0, tours: 0 },
        admin_words: { dates: 1, tours: 1 },
        migration_words: { dates: 0, tours: 0 },
        vedar_estimate: { dates: 0, tours: 0 },
        unknown: { dates: 4, tours: 1 }, // 03.07 отказ, 04.07 без записи, 06.07 чужая компания, 07.07 не исполнено; 09.07 удалена — не в счёт
      });
      // Тур Б миграциям реестра не назван: окно применения без тура дату не узнаёт.
      expect(of(S.b).dates).toMatchObject({ vedar_estimate: { dates: 0, tours: 0 }, unknown: { dates: 3, tours: 1 } });
      expect(of(S.d).dates).toMatchObject({ operator_chat: { dates: 1, tours: 1 }, unknown: { dates: 0, tours: 0 } });
      expect(of(S.c).dates).toMatchObject({ unknown: { dates: 0, tours: 0 } });
      // Б: даты есть, но кто их открыл, не записано — цель «не знаем», а не «нет».
      expect([S.a, S.b, S.c, S.d].map((id) => of(id).meets_goal)).toEqual([true, null, true, true]);
      expect([S.a, S.b, S.c, S.d].map((id) => of(id).goal_unknown)).toEqual([null, 'origin_not_recorded', null, null]);
    });

    it('дата, открытая компанией через кабинет (1608), — её слово: цель «есть», оценкой Ведара и «не записано» она не считается', async () => {
      await pool.query(`UPDATE tour_availability SET company_opened_via = 'cabinet' WHERE operator_tour_id = $1 AND date = '2027-08-02'`, [tour.b1]);
      try {
        const { of } = await census();
        expect(of(S.b).dates).toMatchObject({ operator_door: { dates: 1, tours: 1 }, unknown: { dates: 2, tours: 1 } });
        expect(of(S.b)).toMatchObject({ meets_goal: true, goal_unknown: null });
      } finally {
        await pool.query(`UPDATE tour_availability SET company_opened_via = NULL WHERE operator_tour_id = $1 AND date = '2027-08-02'`, [tour.b1]);
      }
    });

    it('порядок источников: чат компании главнее MAX администратора, оба главнее миграции', async () => {
      const { SUMMER_DATES_SQL } = await import('@/lib/bookings/season-readiness-census');
      await addSeasonTour('h1', S.d);
      // 10.08 — чат и MAX; 11.08 — MAX и окно миграции; 12.08 — чат и окно миграции.
      await addDate('h1', '2027-08-10');
      await addDate('h1', '2027-08-11', { createdAt: '2026-09-30 09:58:00' });
      await addDate('h1', '2027-08-12', { createdAt: '2026-09-30 09:58:00' });
      await chatProposal(S.d, 'h1', [{ date: '2027-08-10', result: 'opened' }, { date: '2027-08-12', result: 'opened' }]);
      await adminAction('h1', [{ date: '2027-08-10', result: 'opened' }, { date: '2027-08-11', result: 'opened' }]);
      const params = await paramsWithFish([MIG.fish, [], S.d, [tour.h1]]);
      try {
        const { rows } = await pool.query<{ partner_id: string; origin: string; dates: number }>(SUMMER_DATES_SQL, ['2027-06-01', '2027-09-30', ...params]);
        const by = (origin: string) => rows.find((x) => x.partner_id === S.d && x.origin === origin)?.dates ?? 0;
        expect([by('operator_chat'), by('admin_words'), by('vedar_estimate'), by('unknown')]).toEqual([3, 1, 0, 0]); // чат: 20.07, 10.08, 12.08
      } finally {
        await pool.query(`DELETE FROM operator_chat_date_proposals WHERE tour_id = $1`, [tour.h1]);
        await pool.query(`DELETE FROM admin_chat_actions WHERE subject_kind = 'tour' AND subject_id = $1`, [String(tour.h1)]);
        await pool.query(`DELETE FROM tour_availability WHERE operator_tour_id = $1`, [tour.h1]);
        await pool.query(`DELETE FROM operator_tours WHERE id = $1`, [tour.h1]);
      }
    });

    it('даты, вставленные настоящими миграциями 1338 и 1420 при сборке схемы, узнаются по окну применения', async () => {
      // Схема тестов собрана прогоном миграций тем же путём, что на деплое:
      // строки дат и отметка `_migrations` записаны самим прогоном. Одну дату
      // гида правим своим запросом (меняется число мест, триггер ставит время
      // правки — как при любой правке, в том числе из кабинета): дата,
      // названная компанией, остаётся её и после правки (правка снимает только
      // оценку Ведара). Создание
      // сдвинуто на две минуты назад, внутри окна 1338: схема могла быть
      // собрана меньше минуты назад, и правка без сдвига правкой не считалась бы.
      await pool.query(
        `UPDATE tour_availability ta SET available_slots = ta.available_slots + 1, created_at = ta.created_at - interval '2 minutes'
           FROM operator_tours t
          WHERE t.id = ta.operator_tour_id AND t.slug = 'zaporozhets-tolbachik-4-dnya'
            AND ta.date = (SELECT MIN(x.date) FROM tour_availability x WHERE x.operator_tour_id = t.id
                            AND x.date BETWEEN '2027-06-01' AND '2027-09-30' AND x.deleted_at IS NULL
                            AND NOT COALESCE(x.is_cancelled, false))`,
      );
      expect((await pool.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM tour_availability ta JOIN operator_tours t ON t.id = ta.operator_tour_id
          WHERE t.slug = 'zaporozhets-tolbachik-4-dnya' AND ta.updated_at > ta.created_at + interval '1 minute'`)).rows[0].n).toBe(1);
      const { r } = await census();
      const partnerOf = async (slug: string) => (await pool.query<{ operator_id: string }>(
        `SELECT operator_id::text FROM operator_tours WHERE slug = $1`, [slug])).rows[0]?.operator_id;
      const summerDates = async (partner: string) => (await pool.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM tour_availability ta JOIN operator_tours t ON t.id = ta.operator_tour_id
          WHERE t.operator_id = $1 AND t.is_published AND t.is_active AND t.deleted_at IS NULL
            AND ta.date BETWEEN '2027-06-01' AND '2027-09-30' AND NOT COALESCE(ta.is_cancelled, false) AND ta.deleted_at IS NULL`,
        [partner])).rows[0].n;
      const guide = await partnerOf('zaporozhets-tolbachik-4-dnya');
      const laguna = await partnerOf('lagexp-mys-mayachnyj');
      expect(guide && laguna, 'туры миграций 1338 и 1420 есть в схеме').toBeTruthy();
      const g = r.companies.find((c) => c.partner_id === guide)!;
      const l = r.companies.find((c) => c.partner_id === laguna)!;
      // Даты гида — с его слов, в цель идут; даты Лагуны — оценка Ведара, не идут.
      expect(g.dates?.migration_words.dates).toBe(await summerDates(guide!));
      expect(g.dates?.migration_words.dates).toBeGreaterThan(0);
      expect(g.dates?.unknown.dates).toBe(0);
      expect(l.dates?.vedar_estimate.dates).toBe(await summerDates(laguna!));
      expect(l.dates?.vedar_estimate.dates).toBeGreaterThan(0);
      expect(l.dates?.unknown.dates).toBe(0);
      expect([g.meets_goal, l.meets_goal]).toEqual([true, l.any_day_summer > 0]);
    });

    it('окно применения миграции: за 10 минут до отметки — её дата, раньше и позже — «не знаю»; номер тура — только у названной компании', async () => {
      const { SUMMER_DATES_SQL, MIGRATION_DATE_SOURCES, PARAMS_PER_MIGRATION, migrationParams } = await import('@/lib/bookings/season-readiness-census');
      await addSeasonTour('f1', S.b);
      await addDate('f1', '2027-09-01', { createdAt: '2026-09-30 09:59:00' });
      await addDate('f1', '2027-09-03', { createdAt: '2026-09-30 09:51:00' }); // за 9 минут — в окне
      await addDate('f1', '2027-09-04', { createdAt: '2026-09-30 09:49:00' }); // за 11 минут — вне окна
      // В окне, но потом поправлена запросом того же вида, что у кабинета (POST /api/operator/calendar
      // пишет даты через ON CONFLICT … DO UPDATE; здесь меняется только число мест, а время правки
      // ставит триггер, как при любой правке). Сам роут кабинета сцена не зовёт. Правка могла быть
      // подтверждением компании — оценкой Ведара дата больше не считается.
      await addDate('f1', '2027-09-05', { createdAt: '2026-09-30 09:59:00' });
      await pool.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots, booked_slots)
         VALUES ($1, '2027-09-05', 6, 0)
         ON CONFLICT (operator_tour_id, date) DO UPDATE SET available_slots = EXCLUDED.available_slots`,
        [tour.f1],
      );
      // Правлена самим Ведаром — в окне миграции 1376: правка стёрла след
      // более ранних правок, и оценкой Ведара дата больше не считается.
      await addDate('f1', '2027-09-06', { createdAt: '2026-09-30 09:59:00', updatedAt: '2026-11-03 09:58:00' });
      await addDate('a1', '2027-09-02', { createdAt: '2026-09-30 09:59:00' });
      // Миграции 1106 названы тур Б-b1 по адресу и туры Б-f1 и А-a1 по номеру,
      // компания — только Б.
      const slugB1 = (await pool.query<{ slug: string }>(`SELECT slug FROM operator_tours WHERE id = $1`, [tour.b1])).rows[0].slug;
      const fish = MIGRATION_DATE_SOURCES.find((m) => m.file === MIG.fish)!;
      // Раскладка сцены — та же, что у переписи: с настоящими турами 1106 она равна `migrationParams`.
      expect(await paramsWithFish([fish.file, fish.tourSlugs, fish.tourIds?.partnerId ?? '', fish.tourIds?.ids ?? []]))
        .toEqual(migrationParams());
      const params = await paramsWithFish([MIG.fish, [slugB1], S.b, [tour.f1, tour.a1]]);
      const dates = async (p: unknown[]) => (await pool.query<{ partner_id: string; origin: string; dates: number }>(
        SUMMER_DATES_SQL, ['2027-06-01', '2027-09-30', ...p])).rows;
      try {
        const rows = await dates(params);
        const by = (id: string, origin: string) => rows.find((x) => x.partner_id === id && x.origin === origin)?.dates ?? 0;
        expect(by(S.b, 'vedar_estimate')).toBe(3); // 01.08 (за 5 минут), 01.09 и 03.09 по номеру
        expect(by(S.b, 'unknown')).toBe(5);        // 02.08 (за 20 минут), 04.09 (за 11), 03.08 (после отметки), 05.09 и 06.09 (правлены)
        expect(by(S.a, 'vedar_estimate')).toBe(0);
        expect(by(S.a, 'unknown')).toBe(5);        // четыре прежних и 02.09: тур А назван номером, но компания не та
        // Окно — только у названной миграции: под чужим именем те же туры даты не получают.
        const renamed = params.map((p, i) => (i % PARAMS_PER_MIGRATION === 0 && p === MIG.fish ? 'no_such_migration.sql' : p));
        expect((await dates(renamed)).find((x) => x.partner_id === S.b && x.origin === 'vedar_estimate')?.dates ?? 0).toBe(0);
      } finally {
        await pool.query(`DELETE FROM tour_availability WHERE operator_tour_id = $1 OR (operator_tour_id = $2 AND date = '2027-09-02')`, [tour.f1, tour.a1]);
        await pool.query(`DELETE FROM operator_tours WHERE id = $1`, [tour.f1]);
      }
    });

    it('брони: сроки, гостевые с одного телефона, «оплачено» без времени, согласие api; пробные отдельно', async () => {
      const { r, of } = await census();
      expect(of(S.a).bookings).toEqual({
        new_over_24h: 2, // «new» 30 часов и «Тестов Пётр»; пробная и удалённая — нет
        new_next_days: 3, // сегодня, завтра, послезавтра; вчера, через три дня, подтверждённая и пробная — нет
        guest_same_phone: 6, // один номер в четырёх записях 15.08 и пара 18.08
        paid_without_paid_at: 1,
        consent_api: 1,
      });
      expect(of(S.b).bookings).toEqual({ new_over_24h: 0, new_next_days: 0, guest_same_phone: 0, paid_without_paid_at: 0, consent_api: 0 });
      // Пробные — по всем компаниям переписи, тем же правилом, что в JS; у А их четыре.
      const { isTestTouristName } = await import('@/lib/bookings/test-booking');
      const { rows } = await pool.query<{ p: string; name: string | null }>(
        `SELECT t.operator_id::text AS p, b.tourist_name AS name FROM operator_bookings b JOIN operator_tours t ON t.id = b.operator_tour_id
          WHERE b.deleted_at IS NULL AND t.operator_id = ANY($1::uuid[])`, [r.companies.map((c) => c.partner_id)]);
      expect(rows.filter((x) => x.p === S.a && isTestTouristName(x.name)).length).toBe(4);
      expect(r.test_bookings).toBe(rows.filter((x) => isTestTouristName(x.name)).length);
    });

    it('ключ телефона в SQL совпадает с normalizePhone', async () => {
      const { phoneKeySql } = await import('@/lib/bookings/season-readiness-census');
      const { normalizePhone } = await import('@/lib/mcp/normalize-phone');
      const phones = [
        '+7 900 111-22-33', '79001112233', '8 900 111-22-33', '8(900)1112233', '900 111 22 33', '9001112233', '+9001112233',
        '+89001112233', '+7 (914) 123-45-67', '8-914-123-45-67', '+44 20 7946 0958', '442079460958', '+1 202 555 0143',
        '12025550143', '+380 44 123 4567', '+86 10 1234 5678', '89141234567', '7914123456', '+7914123456',
      ];
      const { rows } = await pool.query<{ i: number; k: string }>(
        `SELECT x.i, ${phoneKeySql('x.tourist_phone')} AS k FROM unnest($1::text[]) WITH ORDINALITY AS x(tourist_phone, i)`, [phones],
      );
      const sql = rows.sort((a, b) => a.i - b.i).map((r) => r.k);
      const pairs = phones.map((p, i) => [normalizePhone(p), `+${sql[i]}`]).filter(([js]) => js !== null);
      expect(pairs.length).toBeGreaterThan(15);
      for (const [js, key] of pairs) expect(key).toBe(js);
    });

    it('первый ответ — по ленте CRM тем же правилом, что во «Входящих»: медиана пяти ответов, пробная бронь не в счёт', async () => {
      const { of } = await census();
      expect(of(S.a).response).toEqual({ median_minutes: 30, responded: 5, enough: true });
      expect(of(S.b).response).toEqual({ median_minutes: null, responded: 0, enough: false });
    });

    it('в переписи нет имён и телефонов туристов', async () => {
      const { r } = await census();
      const { buildSeasonReadinessText } = await import('@/lib/bookings/season-readiness-census');
      const { censusTextForPdCheck } = await import('../census-text-for-pd');
      const out = censusTextForPdCheck(JSON.stringify(r) + buildSeasonReadinessText(r));
      for (const pd of ['Иван', 'Петров', 'Пётр', '900', '111-22-33', '79001112233', 'test booking']) expect(out).not.toContain(pd);
    });

    it('правило пробной брони в SQL совпадает с isTestTouristName', async () => {
      const { testTouristNameSql, isTestTouristName } = await import('@/lib/bookings/test-booking');
      const names = [
        'ТЕСТ', 'тест', 'Тест Иван', 'тЕсТ-бронь', '  ТЕСТ  ', 'ТЕСТ_2', 'тест1', 'Тест.', 'Тестов Иван', 'Тестовый', 'ТЕСТЁ',
        'Иван Тест', 'TEST', 'test booking', 'Test-1', 'tEsT', 'Tester', 'testing', 'test_x', 'TESTтест', ' test',
        '\u00a0ТЕСТ', 'тест\u00a0Иван', '\tтест', '\u2003тест', '\ufeffТЕСТ', '\u3000test', '\u200bтест', 'контест', '', null,
      ];
      const { rows } = await pool.query<{ i: number; t: boolean }>(
        `SELECT x.i, ${testTouristNameSql('x.name')} AS t FROM unnest($1::text[]) WITH ORDINALITY AS x(name, i)`, [names],
      );
      const sql = rows.sort((a, b) => a.i - b.i).map((r) => r.t);
      expect(sql).toEqual(names.map((n) => isTestTouristName(n)));
    });
  });
});
