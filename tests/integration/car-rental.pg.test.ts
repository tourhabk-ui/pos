/**
 * Прокат автомобилей на настоящем PostgreSQL (схема 1317, решение владельца
 * 23.10 «пока берем аренду автомобилей и трансфер»).
 *
 * Мок ответил бы на любой SQL; здесь решает сервер:
 *   - миграция 1317 применяется повторно без ошибки (ограничения
 *     пересоздаются по имени, таблицы и индекс IF NOT EXISTS);
 *   - CHECK отвергают места 0, водителя 'included', кузов 'bus', цену 0 и
 *     условия с пустым списком; UNIQUE (partner_id, title) — вторую строку с
 *     тем же названием;
 *   - loadRentalCompanies видит партнёра только с активной строкой прайса и
 *     не спрашивает категорию: оператор с прайсом — прокатчик, партнёр
 *     категории cars без живой строки — нет, непубличный — нет;
 *   - loadRentalCompanyBySlug читает условия, реквизиты и признак «также
 *     перевозчик» тем же запросом; partnerHasRentalOffers — три исхода у
 *     вызывающего;
 *   - отбор добивки лидов (FOLLOWUP_LEADS_SQL) не берёт заявку на прокат —
 *     ни с адресатом, ни после удаления прокатчика, когда адресат обнулён;
 *   - посев «Лагуна Прокат» (1318) — поведением загрузчиков на настоящей
 *     схеме: перевозчик с двумя машинами и двумя тарифами за день разных
 *     видов, прокатчик с тремя машинами и условиями, оба — один партнёр;
 *     повтор 1318 ничего не плодит;
 *   - посев «Лагуна Экспедиция» (1323, слово владельца 23.10 «Сделай еще
 *     лагуна экспедиция и телефон такой же»): одна видимая карточка
 *     туроператора с реквизитами ООО «Экспедиция», телефон взят из строки
 *     «Лагуны Прокат», имён людей и аккаунта нет (репозиторий открытый, полное
 *     имя — ПД), список компаний её видит, повтор правку администратора не
 *     перетирает;
 *   - туры «Лагуны Экспедиции» с её сайта (1339) и снятие с витрины восьми,
 *     которые оператор перенёс в архив, с новой ценой «оленей» (1408): повтор
 *     ничего не меняет, цену, сменённую самим оператором, миграция не трогает;
 *   - «Дачные горячие источники на вездеходе» без дат и с «от Бесплатно» на
 *     сайте снят с витрины по ответу владельца 08.11 «снять» (1412);
 *   - шесть новых туров с её сайта по слову владельца 08.11 «да» (1413): на
 *     витрине, многодневные, цена за человека, программа по дням без строк
 *     «Экипировка» и реквизитов гостиниц; повтор ничего не плодит;
 *   - Telegram для вопросов из описания её канала (1409): на карточке кнопка
 *     «Написать в Telegram» ведёт на ник фирмы, телефон прежний; свой контакт
 *     оператора повтор не перетирает.
 *
 * Своя база `car_rental_test` — копия шаблона схемы, в котором доиграны ВСЕ
 * миграции каталога, то есть и посев 1318: партнёр `laguna-prokat` в базе
 * есть с самого начала, и фикстуры теста названы иначе, чтобы порядок по
 * имени не зависел от id. Без KERNEL_PG_TEST_URL файл честно пропускается —
 * «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PD_CONSENT_RENTAL_VERSION } from '@/lib/legal/pd-consent';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[car-rental.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'car_rental_test';
const MIGRATION = join(process.cwd(), 'migrations', '1317_car_rental_offers.sql');
const SEED = join(process.cwd(), 'migrations', '1318_laguna_prokat_carrier_and_rental.sql');
const EXPEDITION_SEED = join(process.cwd(), 'migrations', '1323_laguna_expedition_operator_card.sql');
const EXPEDITION_TOURS = join(process.cwd(), 'migrations', '1339_laguna_expedition_tours.sql');
const EXPEDITION_ARCHIVED = join(process.cwd(), 'migrations', '1408_laguna_expedition_archived_tours.sql');
const EXPEDITION_TELEGRAM = join(process.cwd(), 'migrations', '1409_laguna_expedition_telegram_contact.sql');
const EXPEDITION_DACHNYE = join(process.cwd(), 'migrations', '1412_laguna_expedition_dachnye_unpublished.sql');
/** Тур 40399 без дат и цены на сайте — снят по слову владельца 08.11 «снять» (1412). */
const DACHNYE_VEZDEKHOD = 'lagexp-dachnye-goryachie-istochniki-na-vezdekhode-sever-truck';
const EXPEDITION_NEW = join(process.cwd(), 'migrations', '1413_laguna_expedition_new_tours.sql');
/** Сверка четырёх туров с сайтом 02.12 (отчёт наблюдения, переслан владельцем 02.12). */
const EXPEDITION_2212 = join(process.cwd(), 'migrations', '1566_laguna_expedition_site_check_2212.sql');
/** Новогодний банкет в четырёх турах, сверка 24.12 (отчёт наблюдения, переслан владельцем). */
const EXPEDITION_2412 = join(process.cwd(), 'migrations', '1572_laguna_expedition_new_year_banquet.sql');
/** Обязательность банкета — в строке доплаты, которую видит турист (слово владельца 25.12). */
const EXPEDITION_BANQUET = join(process.cwd(), 'migrations', '1573_laguna_expedition_banquet_mandatory.sql');
/** Банкет — на выбор гостя (слово владельца 25.12). */
const EXPEDITION_CHOICE = join(process.cwd(), 'migrations', '1574_laguna_expedition_banquet_choice.sql');
const EXPEDITION_0212 = join(process.cwd(), 'migrations', '1535_laguna_expedition_site_check_0212.sql');
/** Тур «евражки», вернувшийся на витрину после 1408 и снятый снова 10.12 (1546, #4234). */
const EXPEDITION_EVRAZHKI = join(process.cwd(), 'migrations', '1546_laguna_expedition_evrazhki_unpublished.sql');
const EVRAZHKI = 'lagexp-v-gosti-k-evrazhkam-na-avachinskij-pereval';
/** Тур, который оператор перенёс в архив к сверке 02.12 (1535). */
const ARCHIVED_02_12 = 'lagexp-pogruzhenie-v-kulturu-severa';
/** Новые туры с сайта, заведённые по слову владельца 08.11 «да» (1413): адрес, дней, цена, «страховка» в «не входит». */
const NEW_1413: Array<{ slug: string; days: number; price: number; insuranceLine: boolean }> = [
  { slug: 'lagexp-vulkany-kamchatki-4-dnya', days: 4, price: 45000, insuranceLine: true },
  { slug: 'lagexp-vulkany-kamchatki-5-dnej', days: 5, price: 60000, insuranceLine: true },
  { slug: 'lagexp-kamchatka-na-maksimum-letnij-marshrut', days: 8, price: 169000, insuranceLine: false },
  { slug: 'lagexp-kamchatka-letnij-ekspress', days: 6, price: 160000, insuranceLine: false },
  { slug: 'lagexp-kamchatka-na-maksimum-zimnij-marshrut', days: 7, price: 90000, insuranceLine: false },
  { slug: 'lagexp-vulkany-kamchatki-4-dnya-novogodnie-prazdniki', days: 4, price: 85000, insuranceLine: false },
];
const NEW_1413_SLUGS = NEW_1413.map((t) => t.slug);

/** Туры, которые оператор перенёс в архив на своём сайте (сверка 08.11, 1408). */
const ARCHIVED_08_11 = [
  'lagexp-dachnye-goryachie-istochniki-na-vnedorozhnike-tank-300',
  'lagexp-k-gamulam-na-vilyuchinskij-pereval-na-vnedorozhnike-tank-300',
  'lagexp-v-gosti-k-evrazhkam-na-avachinskij-pereval',
  'lagexp-kamchatka-na-maksimum-osennij-marshrut',
  'lagexp-vodopad-snezhnyj-bars-vilyuchinskij-pereval-na-vezdekhode-sever-truck',
  'lagexp-vodopad-snezhnyj-bars-vilyuchinskij-pereval',
  'lagexp-krabovoe-safari-v-avachinskoj-bukhte',
  'lagexp-kanon-opasnyj-dachnye-istochniki-na-vezdekhode-sever-truck',
];

withPg('прокат автомобилей на настоящем PostgreSQL', () => {
  let pool: import('pg').Pool;
  const partner = { operatorWithPrice: '', carsInactive: '', hidden: '', laguna: '' };

  const sqlState = async (p: Promise<unknown>): Promise<string | null> => {
    try { await p; return null; } catch (e) { return (e as { code?: string }).code ?? 'без кода'; }
  };

  beforeAll(async () => {
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    const { Pool } = await import('pg');
    pool = new Pool({ connectionString: dbUrl, max: 4 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';

    const addPartner = async (name: string, category: string, slug: string, isPublic = true) => {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, contacts, is_verified, is_public, slug, short_description, legal_info)
         VALUES ($1, $2, '{"phone":"+70000000000"}', '{"phone":"+7 900 111-22-33"}', FALSE, $4, $3, 'Машины без водителя',
                 '{"companyName":"ИП Лагунова Анна Петровна","inn":"410100000011"}'::jsonb) RETURNING id`,
        [name, category, slug, isPublic],
      );
      return r.rows[0].id;
    };
    const addOffer = (partnerId: string, title: string, over: Record<string, unknown> = {}) => pool.query(
      `INSERT INTO car_rental_offers (partner_id, title, body_kind, seats, price_rub_per_day, price_is_from, deposit_rub, driver, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        // `seats: null` — «не записано» и обязано дойти до базы как NULL, а не замениться умолчанием.
        partnerId, title, over.body_kind ?? 'suv', 'seats' in over ? over.seats : 5, over.price_rub_per_day ?? 7000,
        over.price_is_from ?? false, over.deposit_rub ?? null, over.driver ?? 'self', over.is_active ?? true,
      ],
    );

    partner.operatorWithPrice = await addPartner('Оператор с прокатом', 'operator', 'op-rental');
    await addOffer(partner.operatorWithPrice, 'УАЗ Патриот', { body_kind: 'suv', seats: 5, price_rub_per_day: 5000 });
    partner.carsInactive = await addPartner('Прокат без живых строк', 'cars', 'cars-inactive');
    await addOffer(partner.carsInactive, 'Снятая машина', { is_active: false });
    partner.hidden = await addPartner('Скрытый прокат', 'cars', 'cars-hidden', false);
    await addOffer(partner.hidden, 'Скрытая машина');
    // Не «Лагуна Прокат»: посев 1318 уже в шаблоне, и тёзка сделал бы порядок по имени делом id.
    partner.laguna = await addPartner('Прокат у залива', 'transfer', 'bay-rental');
    await addOffer(partner.laguna, 'Toyota Land Cruiser Prado', { seats: null, price_rub_per_day: 7000, deposit_rub: 30000, driver: 'optional' });
    await addOffer(partner.laguna, 'ГАЗ Соболь', { body_kind: 'minibus', seats: 7, price_rub_per_day: 25000, price_is_from: true });
    await pool.query(
      `INSERT INTO car_rental_terms (partner_id, items, seen_on) VALUES ($1, $2::text[], '2026-10-23')`,
      [partner.laguna, ['Залог возвращается при возврате машины без повреждений', 'Выдача в городе']],
    );
    // «Лагуна» возит и целой машиной с водителем — прайс перевозчика (1185).
    await pool.query(
      `INSERT INTO transfer_charter_prices (partner_id, vehicle_kind, line_kind, from_text, to_text, price_rub)
       VALUES ($1, 'vahtovka', 'destination', 'Петропавловск-Камчатский', 'Вулкан Горелый', 75000)`,
      [partner.laguna],
    );
  }, 300_000);

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
    if (PG_URL) await dropTestDatabase(PG_URL, TEST_DB);
  });

  it('миграция 1317 применяется повторно без ошибки, данные остаются', async () => {
    const sql = readFileSync(MIGRATION, 'utf8');
    await pool.query(sql);
    await pool.query(sql);
    const { rows } = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM car_rental_offers');
    // Пять строк фикстур и три строки посева 1318 из шаблона.
    expect(rows[0]!.n).toBe(8);
    const cons = await pool.query<{ conname: string }>(
      `SELECT conname FROM pg_constraint WHERE conrelid = 'car_rental_offers'::regclass ORDER BY conname`,
    );
    expect(cons.rows.map((r) => r.conname)).toContain('car_rental_offers_partner_title');
    expect(cons.rows.filter((r) => r.conname === 'car_rental_offers_driver_check')).toHaveLength(1);
  });

  it('CHECK отвергают места 0, водителя included, кузов bus, цену 0, условия с пустым списком; UNIQUE — повтор названия', async () => {
    const insert = (over: Record<string, unknown>) => pool.query(
      `INSERT INTO car_rental_offers (partner_id, title, body_kind, seats, price_rub_per_day, driver)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [partner.laguna, over.title ?? 'Проба', over.body_kind ?? 'car', over.seats ?? null, over.price_rub_per_day ?? 1000, over.driver ?? 'self'],
    );
    expect(await sqlState(insert({ seats: 0 }))).toBe('23514');
    expect(await sqlState(insert({ driver: 'included' }))).toBe('23514');
    expect(await sqlState(insert({ body_kind: 'bus' }))).toBe('23514');
    expect(await sqlState(insert({ price_rub_per_day: 0 }))).toBe('23514');
    expect(await sqlState(insert({ title: 'ГАЗ Соболь' }))).toBe('23505');
    expect(await sqlState(pool.query(
      `INSERT INTO car_rental_terms (partner_id, items) VALUES ($1, '{}'::text[])`, [partner.operatorWithPrice],
    ))).toBe('23514');
    // Положительный контроль: правильная строка проходит — отказы выше не от чужой причины.
    expect(await sqlState(insert({ title: 'Проба верная', seats: 4 }))).toBeNull();
    await pool.query(`DELETE FROM car_rental_offers WHERE title = 'Проба верная'`);
  });

  it('loadRentalCompanies: только партнёр с активной строкой, категория не спрашивается, порядок по алфавиту', async () => {
    const { loadRentalCompanies } = await import('@/lib/rental/rental');
    const companies = await loadRentalCompanies();
    expect(companies.map((c) => c.slug)).toEqual(['laguna-prokat', 'op-rental', 'bay-rental']);
    const laguna = companies.find((c) => c.slug === 'bay-rental')!;
    expect(laguna.offers.map((o) => o.title)).toEqual(['Toyota Land Cruiser Prado', 'ГАЗ Соболь']);
    expect(laguna.offers[0]).toMatchObject({ seats: null, depositRub: 30000, driver: 'optional', priceIsFrom: false, pricesSeenOn: null });
    expect(laguna.offers[1]).toMatchObject({ seats: 7, priceIsFrom: true, depositRub: null });
    expect(laguna.phone).toBe('+79001112233');
    // Посев 1318 + 1319: у «Лагуны Прокат» обложка, галерея и снимок у каждой машины — с подписью.
    const seeded = companies.find((c) => c.slug === 'laguna-prokat')!;
    // Логотип — из 1320; у фикстур теста логотипа нет, и это честный null.
    // Адреса снимков — после 1406: из папки сайта в хранилище.
    expect(seeded.logo).toBe('/api/images/s3/photos/laguna-prokat/laguna-logo.png');
    expect(laguna.logo).toBeNull();
    expect(seeded.photos).toHaveLength(9);
    expect(seeded.photos[0]).toEqual({ url: '/api/images/s3/photos/laguna-prokat/laguna-fleet-tank300.jpg', credit: 'Лагуна Прокат' });
    expect(seeded.offers.map((o) => o.photo)).toEqual([
      { url: '/api/images/s3/photos/laguna-prokat/laguna-suzuki-jimny.jpg', credit: 'Лагуна Прокат' },
      { url: '/api/images/s3/photos/laguna-prokat/laguna-tank300-row.jpg', credit: 'Лагуна Прокат' },
      { url: '/api/images/s3/photos/laguna-prokat/laguna-sever-truck.jpg', credit: 'Лагуна Прокат' },
    ]);
    // Строка без снимка — null, не пустая строка и не выдуманный путь.
    expect(laguna.offers.map((o) => o.photo)).toEqual([null, null]);
  });

  it('loadRentalCompanyBySlug: условия, реквизиты, «также перевозчик»; скрытый и без живых строк — null', async () => {
    const { loadRentalCompanyBySlug, partnerHasRentalOffers } = await import('@/lib/rental/rental');
    const laguna = await loadRentalCompanyBySlug('bay-rental');
    expect(laguna).toMatchObject({
      name: 'Прокат у залива', verified: false, alsoCarrier: true,
      legal: { name: 'ИП Лагунова Анна Петровна', inn: '410100000011', ogrn: null },
      terms: { items: ['Залог возвращается при возврате машины без повреждений', 'Выдача в городе'], sourceUrl: null, seenOn: '2026-10-23' },
    });
    const op = await loadRentalCompanyBySlug('op-rental');
    expect(op).toMatchObject({ alsoCarrier: false, terms: null });
    expect(await loadRentalCompanyBySlug('cars-inactive')).toBeNull();
    expect(await loadRentalCompanyBySlug('cars-hidden')).toBeNull();
    expect(await partnerHasRentalOffers(partner.laguna)).toBe(true);
    expect(await partnerHasRentalOffers(partner.carsInactive)).toBe(false);
  });

  it('отбор добивки не берёт заявку на прокат — с адресатом и после удаления прокатчика', async () => {
    const lead = async (name: string, operatorId: string | null, sourceData: object, consent: string | null) => {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, created_at, pd_consent_version)
         VALUES ($1, '+79990001122', 'тест', 'new', $2, $3::jsonb, NOW() - INTERVAL '3 hours', $4) RETURNING id::text AS id`,
        [name, operatorId, JSON.stringify(sourceData), consent],
      );
      return r.rows[0].id;
    };
    const plain = await lead('Без адресата', null, { interests: ['hiking'] }, null);
    await lead('Арендатор', partner.laguna, { kind: 'car_rental', company_slug: 'bay-rental' }, PD_CONSENT_RENTAL_VERSION);
    const doomed = await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, is_verified, is_public, slug)
       VALUES ('Прокат на удаление', 'cars', '{"phone":"+70000000000"}', FALSE, TRUE, 'cars-doomed') RETURNING id`,
    );
    const orphanId = await lead('Прокат удалённого', doomed.rows[0].id, { kind: 'car_rental' }, PD_CONSENT_RENTAL_VERSION);
    // Только по версии согласия, без kind: второй замок срабатывает и один.
    await lead('Только согласие прокату', null, {}, PD_CONSENT_RENTAL_VERSION);
    await pool.query(`DELETE FROM partners WHERE id = $1`, [doomed.rows[0].id]);
    const orphan = await pool.query<{ operator_id: string | null }>(`SELECT operator_id::text AS operator_id FROM leads WHERE id = $1`, [orphanId]);
    expect(orphan.rows[0]?.operator_id).toBeNull();

    const { FOLLOWUP_LEADS_SQL, FOLLOWUP_LEADS_PARAMS } = await import('@/lib/leads/followup-scope');
    const { rows } = await pool.query<{ id: string }>(FOLLOWUP_LEADS_SQL, [...FOLLOWUP_LEADS_PARAMS]);
    expect(rows.map((r) => r.id)).toEqual([plain]);
  });

  it('посев 1318 «Лагуна Прокат»: перевозчик с двумя тарифами за день разных видов и прокатчик с тремя машинами — один партнёр', async () => {
    const { loadCarrierBySlug } = await import('@/lib/transfers/charter');
    const { loadRentalCompanyBySlug } = await import('@/lib/rental/rental');

    const carrier = await loadCarrierBySlug('laguna-prokat');
    expect(carrier).not.toBeNull();
    expect(carrier!.vehicles.map((v) => [v.kind, v.title, v.seats])).toEqual([
      ['minibus', 'Ford Transit', 17], ['vahtovka', 'Урал ГИРД (вахтовка)', 25],
    ]);
    expect(carrier!.destinations).toEqual([]);
    expect(carrier!.rates.map((r) => [r.unit, r.vehicleKind, r.priceRub, r.validYear])).toEqual([
      ['day', 'minibus', 25000, null], ['day', 'vahtovka', 50000, null],
    ]);
    expect(carrier!.rates.every((r) => r.note === 'цена «от» — точную назовёт перевозчик')).toBe(true);
    // Чего сайт не называл, того нет: юрлицо, лицензия. Отметка «проверен» —
    // по слову владельца 26.10 («лагуна дала добро», 1335).
    expect(carrier).toMatchObject({ legal: null, license: null, verified: true, phone: '+79060835070' });
    // 1319: обложка и галерея партнёра общие для перевозчика и прокатчика — девять кадров с подписью.
    expect(carrier.photos).toHaveLength(9);
    expect(carrier.logo).toBe('/api/images/s3/photos/laguna-prokat/laguna-logo.png');
    expect(carrier.photos[0]).toEqual({ url: '/api/images/s3/photos/laguna-prokat/laguna-fleet-tank300.jpg', credit: 'Лагуна Прокат' });
    expect(carrier.photos.map((ph) => ph.credit)).toEqual(Array(9).fill('Лагуна Прокат'));

    const rental = await loadRentalCompanyBySlug('laguna-prokat');
    expect(rental).not.toBeNull();
    expect(rental!.partnerId).toBe(carrier!.partnerId);
    expect(rental!.offers.map((o) => [o.title, o.seats, o.driver, o.priceRubPerDay, o.priceIsFrom, o.depositRub])).toEqual([
      ['Suzuki Jimny', 4, 'self', 7000, false, 15000],
      ['Tank-300', 5, 'self', 15000, false, 30000],
      ['Sever Truck', 8, 'optional', 35000, true, 50000],
    ]);
    expect(rental!.terms?.items).toHaveLength(8);
    expect(rental!.terms?.seenOn).toBe('2026-10-23');
    expect(rental).toMatchObject({ alsoCarrier: true, legal: null, verified: true });

    // Повтор посева на настоящей схеме ничего не плодит.
    const before = await pool.query<{ n: number }>(
      `SELECT (SELECT count(*) FROM car_rental_offers)::int + (SELECT count(*) FROM transfer_charter_prices)::int
            + (SELECT count(*) FROM transfer_fleet_vehicles)::int + (SELECT count(*) FROM partners WHERE slug = 'laguna-prokat')::int AS n`,
    );
    await pool.query(readFileSync(SEED, 'utf8'));
    const after = await pool.query<{ n: number }>(
      `SELECT (SELECT count(*) FROM car_rental_offers)::int + (SELECT count(*) FROM transfer_charter_prices)::int
            + (SELECT count(*) FROM transfer_fleet_vehicles)::int + (SELECT count(*) FROM partners WHERE slug = 'laguna-prokat')::int AS n`,
    );
    expect(after.rows[0]!.n).toBe(before.rows[0]!.n);
  });

  describe('посев 1323 «Лагуна Экспедиция»', () => {
    interface CardRow {
      name: string; category: string; is_public: boolean; is_verified: boolean; user_id: string | null;
      contact: Record<string, unknown>; contacts: Record<string, unknown>; legal_info: Record<string, unknown>;
      registry_number: string | null; website: string | null;
    }
    const card = async (): Promise<CardRow[]> => (await pool.query<CardRow>(
      `SELECT name, category, is_public, is_verified, user_id::text AS user_id,
              contact, contacts, legal_info, registry_number, website
         FROM partners WHERE slug = 'laguna-expedition' OR legal_info->>'inn' = '9717173941'`,
    )).rows;

    it('одна видимая карточка туроператора с реквизитами ООО «Экспедиция»; «Проверенный» — с 1339 по слову владельца', async () => {
      const rows = await card();
      expect(rows).toHaveLength(1);
      const c = rows[0]!;
      // 1323 завела карточку без отметки; 1339 ставит её — владелец 26.10: «3 ставить».
      expect(c).toMatchObject({ name: 'Лагуна Экспедиция', category: 'operator', is_public: true, is_verified: true });
      expect(c.legal_info).toEqual({
        companyName: 'ООО «Экспедиция»', inn: '9717173941', ogrn: '1247700802546',
        address: '127521, г. Москва, проезд 12-й Марьиной Рощи, д. 8, стр. 1',
      });
      expect(c.registry_number).toBe('РТО В031-00161-77/01703236');
      expect(c.website).toBe('https://laguna-expedition.ru');
      expect(c.contacts).toMatchObject({
        telegram_channel: 'https://t.me/laguna_expedition',
        website: 'https://laguna-expedition.ru',
        address: 'Паратунка, ул. Невельского, 6, на территории СПА-отеля «Лагуна», павильон «Река»',
      });
    });

    it('телефон — тот же, что у «Лагуны Прокат», и на витрине, и в админке', async () => {
      const { rows: [lp] } = await pool.query<{ contacts: Record<string, unknown> }>(
        `SELECT contacts FROM partners WHERE slug = 'laguna-prokat'`,
      );
      expect(typeof lp?.contacts.phone).toBe('string');
      const [c] = await card();
      expect(c!.contacts.phone).toBe(lp!.contacts.phone);
      expect(c!.contact.phone).toBe(lp!.contacts.phone);
    });

    it('1409: «Написать в Telegram» — ник фирмы из описания её канала, а не копия номера «Лагуны Прокат»; свой контакт оператора повтор не трогает', async () => {
      const { extractContacts } = await import('@/lib/operators/profile-parse');
      const tgButton = async () => {
        const [c] = await card();
        return extractContacts(c!.contacts).find((i) => i.label === 'Написать в Telegram')?.href ?? null;
      };
      expect(await tgButton()).toBe('https://t.me/lagunaexpedition');
      const { rows: [lp] } = await pool.query<{ contacts: Record<string, unknown> }>(
        `SELECT contacts FROM partners WHERE slug = 'laguna-prokat'`,
      );
      const [c] = await card();
      expect(c!.contacts.phone).toBe(lp!.contacts.phone);

      // Карточка до 1409 (копия из «Лагуны Прокат») — ник ставится; повтор ничего не меняет.
      await pool.query(
        `UPDATE partners SET contacts = jsonb_set(contacts, '{telegram_contact}', $1::jsonb) WHERE slug = 'laguna-expedition'`,
        [JSON.stringify(lp!.contacts.telegram_contact)],
      );
      await pool.query(readFileSync(EXPEDITION_TELEGRAM, 'utf8'));
      expect(await tgButton()).toBe('https://t.me/lagunaexpedition');
      await pool.query(readFileSync(EXPEDITION_TELEGRAM, 'utf8'));
      expect(await tgButton()).toBe('https://t.me/lagunaexpedition');

      // Оператор вписал свой ник — повтор его не перетирает и говорит об этом.
      await pool.query(
        `UPDATE partners SET contacts = jsonb_set(contacts, '{telegram_contact}', '"laguna_manager"') WHERE slug = 'laguna-expedition'`,
      );
      const notices: string[] = [];
      const client = await pool.connect();
      try {
        client.on('notice', (n) => notices.push(String(n.message)));
        await client.query(readFileSync(EXPEDITION_TELEGRAM, 'utf8'));
      } finally {
        client.release();
      }
      expect(await tgButton()).toBe('https://t.me/laguna_manager');
      expect(notices.some((m) => m.startsWith('[1409] Telegram «Лагуны Экспедиции» не ник из канала'))).toBe(true);
      // В лог миграции чужой контакт не уходит.
      expect(notices.join('\n')).not.toContain('laguna_manager');
      await pool.query(
        `UPDATE partners SET contacts = jsonb_set(contacts, '{telegram_contact}', '"lagunaexpedition"') WHERE slug = 'laguna-expedition'`,
      );
    });

    it('имён людей и аккаунта нет: аккаунт на имя заводит владелец из админки', async () => {
      const [c] = await card();
      expect(c!.user_id).toBeNull();
      for (const field of [c!.contact, c!.contacts]) {
        expect(Object.keys(field).filter((k) => /name/i.test(k))).toEqual([]);
      }
    });

    it('список компаний /operators видит её — тем же правилом, что у страницы', async () => {
      const { queryOperators, OperatorsQuerySchema } = await import('@/lib/operators/list-query');
      const res = await queryOperators(OperatorsQuerySchema.parse({ search: 'Лагуна', limit: 50 }));
      expect(res.items.map((i) => i.name)).toContain('Лагуна Экспедиция');
    });

    it('повтор миграции ничего не плодит и правку администратора не перетирает', async () => {
      await pool.query(`UPDATE partners SET short_description = 'Правка администратора' WHERE slug = 'laguna-expedition'`);
      await pool.query(readFileSync(EXPEDITION_SEED, 'utf8'));
      expect(await card()).toHaveLength(1);
      const { rows: [r] } = await pool.query<{ short_description: string }>(
        `SELECT short_description FROM partners WHERE slug = 'laguna-expedition'`,
      );
      expect(r!.short_description).toBe('Правка администратора');
    });

    it('туры с сайта (1339, 1408, 1412, 1413, 1535): 29 на витрине по цене за человека, «Халактырский пляж», 9 архивных у оператора и «Дачные на вездеходе» — черновики; у каждого адрес страницы', async () => {
      const { publicTourSql } = await import('@/lib/tours/public-visibility');
      const all = await pool.query<{ slug: string; pub: boolean; unit: string; src: string | null; photos: number }>(
        `SELECT t.slug, (${publicTourSql('t')}) AS pub, t.price_unit AS unit, t.source_url AS src,
                COALESCE(array_length(t.photos, 1), 0) AS photos
           FROM operator_tours t JOIN partners p ON p.id = t.operator_id
          WHERE p.slug = 'laguna-expedition' AND t.slug LIKE 'lagexp-%'`,
      );
      expect(all.rows).toHaveLength(40);
      const drafts = all.rows.filter((r) => !r.pub).map((r) => r.slug).sort();
      expect(drafts).toEqual(['lagexp-khalaktyrskij-plyazh', ...ARCHIVED_08_11, ARCHIVED_02_12, DACHNYE_VEZDEKHOD].sort());
      expect(all.rows.filter((r) => r.pub).every((r) => r.unit === 'per_person')).toBe(true);
      expect(all.rows.every((r) => (r.src ?? '').startsWith('https://laguna-expedition.ru/tours/'))).toBe(true);
      // Шаблон базы несёт все миграции, и снимки туров кладёт уже 1343 (слово
      // владельца 29.10 «они дали добро на использоваеие»): у каждого тура
      // галерея есть. Цепочку 1339 → 1343 по одному снимку судит
      // operators-list.pg.test.ts.
      // Снимки 34 туров 1339 кладёт 1343, шести туров 1413 — 1414: галерея есть у каждого.
      expect(all.rows.every((r) => r.photos > 0)).toBe(true);
      // Трансферы и индивидуальный тур без цены не переносятся.
      expect(all.rows.map((r) => r.src).filter((u) => /\/(41878|42011|41424)-/.test(u ?? ''))).toEqual([]);
    });

    it('туры 1339 видны в каталоге и в строке фактов компании; повтор миграции ничего не плодит', async () => {
      const { queryOperators, OperatorsQuerySchema } = await import('@/lib/operators/list-query');
      const res = await queryOperators(OperatorsQuerySchema.parse({ search: 'Лагуна', limit: 50 }));
      const item = res.items.find((i) => i.name === 'Лагуна Экспедиция');
      // 34 тура 1339: «Халактырский пляж» — черновик, 8 сняты 1408 (архив у оператора),
      // «Дачные на вездеходе» — 1412, «Погружение в культуру Севера» — 1535 (архив
      // у оператора к 02.12); и 6 новых 1413.
      expect(item?.tourFacts?.total).toBe(29);
      await pool.query(readFileSync(EXPEDITION_TOURS, 'utf8'));
      const { rows: [n] } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM operator_tours WHERE slug LIKE 'lagexp-%'`);
      expect(n!.n).toBe(40);
    });

    it('1408: архивные туры не на витрине, но целы; цена «оленей» — последней сверки (1566); повтор и правка оператора', async () => {
      const { publicTourSql } = await import('@/lib/tours/public-visibility');
      const archived = await pool.query<{ slug: string; pub: boolean; active: boolean; deleted: boolean }>(
        `SELECT t.slug, (${publicTourSql('t')}) AS pub, t.is_active AS active, t.deleted_at IS NOT NULL AS deleted
           FROM operator_tours t WHERE t.slug = ANY($1::text[])`, [ARCHIVED_08_11],
      );
      expect(archived.rows).toHaveLength(8);
      // Снят с витрины, а не «больше не водим» и не удалён: вернётся одним флагом.
      expect(archived.rows.every((r) => !r.pub && r.active && !r.deleted)).toBe(true);

      const deer = async () => (await pool.query<{ price: string; note: string; pub: boolean }>(
        `SELECT t.base_price::text AS price, t.price_note AS note, (${publicTourSql('t')}) AS pub
           FROM operator_tours t WHERE t.slug = 'lagexp-pitomnik-ezdovykh-sobak-snezhnye-psy'`,
      )).rows[0]!;
      const d = await deer();
      expect(Number(d.price)).toBe(11000);
      expect(d.note.startsWith('Цена от 11 000 ₽ за человека по сайту оператора на 22.12.2026.')).toBe(true);
      expect(d.note).not.toContain('8 500');
      expect(d.pub).toBe(true);

      // Повтор ничего не меняет; цену, сменённую оператором, не перетирает.
      await pool.query(`UPDATE operator_tours SET base_price = 9500 WHERE slug = 'lagexp-pitomnik-ezdovykh-sobak-snezhnye-psy'`);
      const notices: string[] = [];
      const client = await pool.connect();
      try {
        client.on('notice', (n) => notices.push(String(n.message)));
        await client.query(readFileSync(EXPEDITION_ARCHIVED, 'utf8'));
      } finally {
        client.release();
      }
      expect(Number((await deer()).price)).toBe(9500);
      expect(notices.some((m) => m.includes('[1408] цена тура 40935 — 9500'))).toBe(true);
      const after = await pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM operator_tours t WHERE t.slug = ANY($1::text[]) AND t.is_published IS TRUE`, [ARCHIVED_08_11],
      );
      expect(after.rows[0]!.n).toBe(0);
    });

    it('1546: «евражки», вернувшиеся на витрину, снимаются снова; тур цел; соседей не трогает; повтор — без изменений', async () => {
      const { publicTourSql } = await import('@/lib/tours/public-visibility');
      const row = async (slug: string) => (await pool.query<{ pub: boolean; active: boolean; deleted: boolean }>(
        `SELECT (${publicTourSql('t')}) AS pub, t.is_active AS active, t.deleted_at IS NOT NULL AS deleted
           FROM operator_tours t WHERE t.slug = $1`, [slug],
      )).rows[0]!;
      // Так было на проде 10.12: после 1408 тур вернули на витрину.
      await pool.query(`UPDATE operator_tours SET is_published = TRUE WHERE slug = $1`, [EVRAZHKI]);
      expect((await row(EVRAZHKI)).pub).toBe(true);
      const run = async () => {
        const notices: string[] = [];
        const client = await pool.connect();
        try {
          client.on('notice', (n) => notices.push(String(n.message)));
          await client.query(readFileSync(EXPEDITION_EVRAZHKI, 'utf8'));
        } finally {
          client.release();
        }
        return notices;
      };
      const first = await run();
      // Снят с витрины, а не «больше не водим» и не удалён: вернётся одним флагом.
      expect(await row(EVRAZHKI)).toEqual({ pub: false, active: true, deleted: false });
      expect(first.some((m) => m.includes('[1546] «В гости к евражкам на Авачинский перевал» не на витрине'))).toBe(true);
      // Соседний живой тур «Лагуны» не тронут.
      expect((await row('lagexp-pitomnik-ezdovykh-sobak-snezhnye-psy')).pub).toBe(true);
      // Повтор ничего не меняет и о снятом говорит то же.
      const again = await run();
      expect((await row(EVRAZHKI)).pub).toBe(false);
      expect(again.some((m) => m.includes('не на витрине'))).toBe(true);
    });

    it('1412: «Дачные на вездеходе» не на витрине, но цел; повтор ничего не меняет и о снятом молчит', async () => {
      const { publicTourSql } = await import('@/lib/tours/public-visibility');
      const row = async () => (await pool.query<{ pub: boolean; active: boolean; deleted: boolean; price: string }>(
        `SELECT (${publicTourSql('t')}) AS pub, t.is_active AS active, t.deleted_at IS NOT NULL AS deleted, t.base_price::text AS price
           FROM operator_tours t WHERE t.slug = $1`, [DACHNYE_VEZDEKHOD],
      )).rows[0]!;
      expect(await row()).toMatchObject({ pub: false, active: true, deleted: false });
      expect(Number((await row()).price)).toBe(19000);
      // Включили обратно руками — повтор снимает снова; сам по себе молчит.
      await pool.query(`UPDATE operator_tours SET is_published = TRUE WHERE slug = $1`, [DACHNYE_VEZDEKHOD]);
      const notices: string[] = [];
      const client = await pool.connect();
      try {
        client.on('notice', (n) => notices.push(String(n.message)));
        await client.query(readFileSync(EXPEDITION_DACHNYE, 'utf8'));
        await client.query(readFileSync(EXPEDITION_DACHNYE, 'utf8'));
      } finally {
        client.release();
      }
      expect((await row()).pub).toBe(false);
      expect(notices.filter((m) => m.startsWith('[1412]'))).toEqual([]);
      // Соседний тур на Tank-300 миграция не трогает (он снят 1408 по своей причине);
      // на витрине 29 — «Погружение в культуру Севера» снято 1535.
      const { rows: [kept] } = await pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM operator_tours t WHERE t.slug LIKE 'lagexp-%' AND (${publicTourSql('t')})`,
      );
      expect(kept!.n).toBe(29);
    });

    it('1413: шесть новых туров на витрине — многодневные, цена за человека, программа по дням без «Экипировки» и реквизитов; повтор ничего не плодит', async () => {
      const { publicTourSql } = await import('@/lib/tours/public-visibility');
      type Row = {
        slug: string; pub: boolean; price: string; unit: string; dur: string; dtype: string; days: number;
        program: Array<{ title: string; text: string }>; not_incl: string[]; bring: string[]; src: string; note: string;
      };
      const rows = async () => (await pool.query<Row>(
        `SELECT t.slug, (${publicTourSql('t')}) AS pub, t.base_price::text AS price, t.price_unit AS unit,
                t.duration_hours::text AS dur, t.duration_type AS dtype, t.multi_day_count AS days,
                t.program, t.not_included AS not_incl, t.what_to_bring AS bring, t.source_url AS src, t.price_note AS note
           FROM operator_tours t JOIN partners p ON p.id::text = t.operator_id::text
          WHERE p.slug = 'laguna-expedition' AND t.slug = ANY($1::text[]) ORDER BY t.slug`, [NEW_1413_SLUGS],
      )).rows;
      const got = await rows();
      expect(got.map((r) => r.slug)).toEqual([...NEW_1413_SLUGS].sort());
      for (const want of NEW_1413) {
        const r = got.find((x) => x.slug === want.slug)!;
        expect(r, want.slug).toMatchObject({ pub: true, unit: 'per_person', dtype: 'multi_day', days: want.days });
        expect(Number(r.price), want.slug).toBe(want.price);
        expect(Number(r.dur), want.slug).toBe(want.days * 24);
        // Программа по дням, по одному на день, подписанная «День N. …».
        expect(r.program.map((d) => d.title.replace(/\..*/, '')), want.slug)
          .toEqual(Array.from({ length: want.days }, (_, i) => `День ${i + 1}`));
        for (const d of r.program) {
          expect(d.text.length, `${want.slug} ${d.title}`).toBeGreaterThan(0);
          expect(d.text, `${want.slug} ${d.title}`).not.toMatch(/Экипировка:|Номер реестровой записи|ИНН|ОГРН|https?:\/\//);
        }
        expect(r.bring.length, want.slug).toBeGreaterThan(0);
        expect(r.not_incl.includes('страховка'), want.slug).toBe(want.insuranceLine);
        // Новогодний тур на 4 дня сверен заново 24.12 (1572), остальные — на дату 1413.
        const checkedOn = want.slug === 'lagexp-vulkany-kamchatki-4-dnya-novogodnie-prazdniki' ? '24.12.2026' : '08.11.2026';
        expect(r.note.startsWith(`Цена от ${want.price.toLocaleString('ru-RU').replace(/\s/g, ' ')} ₽ за человека по сайту оператора на ${checkedOn}.`), want.slug).toBe(true);
        expect(r.src, want.slug).toMatch(/^https:\/\/laguna-expedition\.ru\/tours\/(36212|36214|37577|37584|41610|51446)-/);
      }
      // Индивидуальный тур без цены (41467) не переносится.
      const { rows: [ind] } = await pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM operator_tours WHERE source_url ~ '/tours/41467-'`,
      );
      expect(ind!.n).toBe(0);

      // Повтор ничего не плодит и молчит.
      const before = JSON.stringify(got);
      const notices: string[] = [];
      const client = await pool.connect();
      try {
        client.on('notice', (n) => notices.push(String(n.message)));
        await client.query(readFileSync(EXPEDITION_NEW, 'utf8'));
      } finally {
        client.release();
      }
      expect(JSON.stringify(await rows())).toBe(before);
      expect(notices.filter((m) => m.startsWith('[1413]'))).toEqual([]);
    });

    it('1535: сверка 02.12 — цены 5 000 и 4 500 с подписью, описание «оленей» со страницы, «Погружение» не на витрине; повтор, правка оператора и правка на проверке', async () => {
      const { publicTourSql } = await import('@/lib/tours/public-visibility');
      interface Row { id: string; op: string; price: string; note: string; short: string; descr: string; pub: boolean; active: boolean; deleted: boolean }
      const tour = async (slug: string): Promise<Row> => (await pool.query<Row>(
        `SELECT t.id::text AS id, t.operator_id::text AS op, t.base_price::text AS price, t.price_note AS note,
                t.short_description AS short, t.description AS descr,
                (${publicTourSql('t')}) AS pub, t.is_active AS active, t.deleted_at IS NOT NULL AS deleted
           FROM operator_tours t WHERE t.slug = $1`, [slug],
      )).rows[0]!;
      const run = async (): Promise<string[]> => {
        const notices: string[] = [];
        const client = await pool.connect();
        try {
          client.on('notice', (n) => notices.push(String(n.message)));
          await client.query(readFileSync(EXPEDITION_0212, 'utf8'));
        } finally {
          client.release();
        }
        return notices.filter((m) => m.startsWith('[1535]'));
      };
      const WALK = 'lagexp-chasovaya-progulka';
      const LAKES = 'lagexp-zelenovskie-ozerki';
      const DEER = 'lagexp-pitomnik-ezdovykh-sobak-snezhnye-psy';
      const WALK_NOTE_1339 = 'Цена от 4 500 ₽ за человека по сайту оператора на 26.10.2026: взрослый в сборной группе — 4 500 ₽, ребёнок 3–12 лет — 2 500 ₽. Сборная группа выезжает при наборе от 4 человек. Индивидуальная экскурсия — 15 000 ₽ за вездеход. Вместимость вездехода — 8 мест и гид-водитель.';

      // Прогулка: цена и все три числа подписи — со страницы 02.12, остальное слово в слово.
      const walk = await tour(WALK);
      expect(Number(walk.price)).toBe(5000);
      expect(walk.note).toBe('Цена от 5 000 ₽ за человека по сайту оператора на 02.12.2026: взрослый в сборной группе — 5 000 ₽, ребёнок 3–12 лет — 3 500 ₽. Сборная группа выезжает при наборе от 4 человек. Индивидуальная экскурсия — 20 000 ₽ за вездеход. Вместимость вездехода — 8 мест и гид-водитель.');
      expect(walk.pub).toBe(true);

      // Озерки: цена и билеты новые, предложение 1463 о «Раздолье» осталось.
      const lakes = await tour(LAKES);
      expect(Number(lakes.price)).toBe(4500);
      expect(lakes.note.startsWith('Цена от 4 500 ₽ за человека по сайту оператора на 02.12.2026.')).toBe(true);
      expect(lakes.note).toContain('Входные билеты в бассейны оплачиваются на месте: взрослые — 800 ₽, дети 7–12 лет — 250 ₽.');
      expect(lakes.note).toContain('Куда именно везут');
      expect(lakes.note).not.toMatch(/3 500|700 ₽|200 ₽|26\.10\.2026/);

      // Олени: описание со страницы 02.12 — без снятого списка и без тарифа формы оператора;
      // краткое описание в герое прежнее; тариф назван в подписи к цене.
      const deer = await tour(DEER);
      expect(deer.short).toBe('Погрузитесь в мир настоящей Камчатки - красивой и гостеприимной.');
      expect(deer.descr.startsWith('Вас ждет уникальное путешествие в сердце северных традиций')).toBe(true);
      expect(deer.descr).toContain('И, конечно, будет возможность покататься на упряжках за собаками!');
      expect(deer.descr.endsWith('История, которой мы гордимся.')).toBe(true);
      for (const gone of ['120 неутомимых хаски', 'за отдельную стоимость на месте', 'Тепло камчатских традиций', 'Выбирайте тариф', 'Продолжительность', 'Дети до 5', 'Погрузитесь в мир']) {
        expect(deer.descr, gone).not.toContain(gone);
      }
      expect(deer.descr.split('\n')).toHaveLength(6);
      expect(deer.note).toContain('Катание на упряжках на сайте оператора — отдельный тариф «с катанием»; его цену называет оператор.');
      expect(deer.pub).toBe(true);

      // Погружение: в архиве у оператора — не на витрине, но цел.
      expect(await tour(ARCHIVED_02_12)).toMatchObject({ pub: false, active: true, deleted: false });

      // Повтор: ничего не меняет, подпись не дописывается второй раз, молчит.
      const snapshot = JSON.stringify(await Promise.all([WALK, LAKES, DEER, ARCHIVED_02_12].map(tour)));
      expect(await run()).toEqual([]);
      expect(JSON.stringify(await Promise.all([WALK, LAKES, DEER, ARCHIVED_02_12].map(tour)))).toBe(snapshot);

      // Цену озерков оператор сменил сам — не трогается, и это названо.
      await pool.query(`UPDATE operator_tours SET base_price = 3900 WHERE slug = $1`, [LAKES]);
      expect(await run()).toEqual([expect.stringContaining('[1535] цена тура 43781 — 3900')]);
      expect(Number((await tour(LAKES)).price)).toBe(3900);

      // Прогулка с прежней ценой, но цена ждёт проверки у администратора — слово
      // владельца тура сильнее сверки: цена и подпись прежние, исход назван.
      await pool.query(`UPDATE operator_tours SET base_price = 4500, price_note = $2 WHERE slug = $1`, [WALK, WALK_NOTE_1339]);
      const { rows: [edit] } = await pool.query<{ id: string }>(
        `INSERT INTO operator_tour_edits (tour_id, partner_id, patch) VALUES ($1::bigint, $2::uuid, '{"base_price": 4800}'::jsonb) RETURNING id::text`,
        [walk.id, walk.op],
      );
      expect((await run()).some((m) => m.includes('[1535] цена тура 38058 — 4500'))).toBe(true);
      expect(await tour(WALK)).toMatchObject({ price: expect.stringMatching(/^4500(\.0+)?$/), note: WALK_NOTE_1339 });
      // Правка решена — следующий прогон сверку применяет.
      await pool.query(`UPDATE operator_tour_edits SET moderation_status = 'rejected' WHERE id = $1::uuid`, [edit!.id]);
      await run();
      expect(Number((await tour(WALK)).price)).toBe(5000);

      // Описание оленей переписал сам оператор, подпись к цене — как до сверки:
      // ни описание, ни подпись не трогаются, и это названо.
      const noteBefore = deer.note.replace(' Катание на упряжках на сайте оператора — отдельный тариф «с катанием»; его цену называет оператор.', '');
      expect(noteBefore).not.toContain('с катанием');
      await pool.query(`UPDATE operator_tours SET description = 'Своё описание оператора: 120 неутомимых хаски.', price_note = $2 WHERE slug = $1`, [DEER, noteBefore]);
      expect((await run()).some((m) => m.includes('[1535] описание тура 40935 не заменено'))).toBe(true);
      expect(await tour(DEER)).toMatchObject({ descr: 'Своё описание оператора: 120 неутомимых хаски.', note: noteBefore });
    });

    it('1566: сверка 22.12 — пять цен с подписью, доплаты облётов, 10 км; повтор, правка оператора и правка на проверке не перетираются', async () => {
      interface Row { id: string; op: string; price: string; note: string; descr: string; extra: string[] }
      const tour = async (slug: string): Promise<Row> => (await pool.query<Row>(
        `SELECT id::text AS id, operator_id::text AS op, base_price::text AS price, price_note AS note, description AS descr, not_included AS extra
           FROM operator_tours WHERE slug = $1`, [slug],
      )).rows[0]!;
      const run = async (): Promise<string[]> => {
        const notices: string[] = [];
        const client = await pool.connect();
        try {
          client.on('notice', (n) => notices.push(String(n.message)));
          await client.query(readFileSync(EXPEDITION_2212, 'utf8'));
        } finally {
          client.release();
        }
        return notices.filter((m) => m.startsWith('[1566]'));
      };
      const HORSE = 'lagexp-konnaya-progulka';
      const SPIRIT = 'lagexp-dukh-kamchatki';
      const DEER = 'lagexp-pitomnik-ezdovykh-sobak-snezhnye-psy';
      const MUTNOVSKY = 'lagexp-obljot-vulkanov-vilyuchinskij-mutnovskij-i-gorelyj-vertoljotnaya-ekskursiya';
      const BAY = 'lagexp-obljot-avachinskoj-bukhty-i-avachinskogo-vulkana-timonovskie-istochniki';
      const PRICES: [string, number, string][] = [
        [HORSE, 6500, '6 500'], [SPIRIT, 8000, '8 000'], [DEER, 11000, '11 000'], [MUTNOVSKY, 64000, '64 000'], [BAY, 69000, '69 000'],
      ];
      // Цену «оленей» выше по файлу меняла сцена 1408 — возвращаем состояние до сверки.
      await pool.query(`UPDATE operator_tours SET base_price = 9000,
          price_note = replace(price_note, 'Цена от 11 000 ₽ за человека по сайту оператора на 22.12.2026.', 'Цена от 9 000 ₽ за человека по сайту оператора на 08.11.2026.')
        WHERE slug = $1`, [DEER]);
      expect(await run()).toEqual([]);
      for (const [slug, price, words] of PRICES) {
        const t = await tour(slug);
        expect(Number(t.price), slug).toBe(price);
        expect(t.note.startsWith(`Цена от ${words} ₽ за человека по сайту оператора на 22.12.2026.`), slug).toBe(true);
      }
      expect((await tour(HORSE)).descr).toContain('Протяженность маршрута: 10 км');
      const extra = (await tour(MUTNOVSKY)).extra.join('\n');
      expect(extra).toContain('Ксудач - 5 000 руб.');
      expect(extra).toContain('на Вилючинском перевале (цену называет оператор)');
      for (const slug of [MUTNOVSKY, BAY]) {
        const lines = (await tour(slug)).extra.join('\n');
        expect(lines, slug).toContain('до 4-х человек - 3 500 руб.');
        expect(lines, slug).not.toMatch(/9 000 руб|10 000 руб/);
      }

      const all = async () => JSON.stringify(await Promise.all(PRICES.map(([slug]) => tour(slug))));
      const snapshot = await all();
      expect(await run()).toEqual([]);
      expect(await all()).toBe(snapshot);

      // Оператор сменил цену сам — не трогается, и это названо.
      await pool.query(`UPDATE operator_tours SET base_price = 7700 WHERE slug = $1`, [SPIRIT]);
      expect(await run()).toEqual([expect.stringContaining('41179-dukh-kamchatki — 7700')]);
      expect(Number((await tour(SPIRIT)).price)).toBe(7700);

      // Прежняя цена, но правка оператора ждёт проверки — сверка её не обгоняет.
      await pool.query(`UPDATE operator_tours SET base_price = 7000 WHERE slug = $1`, [SPIRIT]);
      const spirit = await tour(SPIRIT);
      const { rows: [edit] } = await pool.query<{ id: string }>(
        `INSERT INTO operator_tour_edits (tour_id, partner_id, patch) VALUES ($1::bigint, $2::uuid, '{"base_price": 7500}'::jsonb) RETURNING id::text`,
        [spirit.id, spirit.op],
      );
      await run();
      expect(Number((await tour(SPIRIT)).price)).toBe(7000);
      await pool.query(`UPDATE operator_tour_edits SET moderation_status = 'rejected' WHERE id = $1::uuid`, [edit!.id]);
      await run();
      expect(Number((await tour(SPIRIT)).price)).toBe(8000);
    });

    it('1572: новогодний банкет — доплата 19 000 и обе цены в подписи; повтор, правка оператора и правка на проверке не перетираются', async () => {
      interface Row { id: string; op: string; note: string; extra: string[] }
      const tour = async (slug: string): Promise<Row> => (await pool.query<Row>(
        `SELECT id::text AS id, operator_id::text AS op, price_note AS note, not_included AS extra FROM operator_tours WHERE slug = $1`, [slug],
      )).rows[0]!;
      const run = async (): Promise<string[]> => {
        const client = await pool.connect();
        const said: string[] = [];
        const hear = (m: { severity?: string; message?: string }) => { if (m.severity === 'WARNING') said.push(m.message ?? ''); };
        client.on('notice', hear);
        try { await client.query(readFileSync(EXPEDITION_2412, 'utf8')); } finally { client.off('notice', hear); client.release(); }
        return said;
      };
      const OLD = 'за доплату: новогодний банкет в спа-отеле «Лагуна» - 5 000 руб.';
      const NEW = 'за доплату: новогодний банкет в пространстве Чердак - 19 000 руб.';
      const WEEK = 'lagexp-novyj-god-na-kamchatke';
      const PEARL = 'lagexp-novogodnie-vulkany-kamchatki-sanatorij-zhemchuzhina-kamchatki';
      const FEAST = [[WEEK, '135 000'], ['lagexp-novogodnie-vulkany-kamchatki-laguna-4', '100 000'], ['lagexp-vulkany-kamchatki-4-dnya-novogodnie-prazdniki', '85 000']] as const;
      // Строку доплаты и подпись дальше меняли 1573 и 1574 — возвращаем состояние сразу после 1572.
      await pool.query(
        `UPDATE operator_tours SET not_included = array_replace(not_included, u.x, $1)
           FROM (SELECT DISTINCT unnest(not_included) AS x FROM operator_tours) u
          WHERE u.x = ANY(not_included) AND u.x LIKE 'за доплату: новогодний банкет на выбор гостя%'`, [NEW],
      );
      await pool.query(
        `UPDATE operator_tours SET price_note = replace(price_note, $1, $2) WHERE price_note LIKE '%' || $1 || '%'`,
        ['обязателен, на выбор гостя: 5 000 ₽ с человека в ресторане спа-отеля «Лагуна» или 19 000 ₽ в пространстве «Чердак».',
          'обязателен, но цена на сайте оператора указана по-разному: 5 000 ₽ с человека в ресторане спа-отеля «Лагуна» или 19 000 ₽ в пространстве «Чердак». Уточните у оператора до заявки.'],
      );

      expect(await run()).toEqual([]);
      for (const [slug, price] of FEAST) {
        const t = await tour(slug);
        expect(t.note, slug).toContain(`Цена от ${price} ₽ за человека по сайту оператора на 24.12.2026.`);
        expect(t.note, slug).toContain('5 000 ₽ с человека в ресторане спа-отеля «Лагуна» или 19 000 ₽ в пространстве «Чердак»');
        expect(t.extra.filter((x) => x.includes('за доплату: новогодний банкет')), slug).toEqual([NEW]);
      }
      const pearl = await tour(PEARL);
      expect(pearl.note).toBe('Цена от 75 000 ₽ за человека по сайту оператора на 24.12.2026.');
      expect(pearl.extra.filter((x) => x.includes('банкет'))).toEqual([NEW]);

      const all = async () => JSON.stringify(await Promise.all([PEARL, ...FEAST.map(([s]) => s)].map(tour)));
      const snapshot = await all();
      expect(await run()).toEqual([]);
      expect(await all()).toBe(snapshot);

      // Цену сменил оператор или её правка ждёт проверки — подпись с прежним числом не датируется 24.12 (ревью #4563).
      const OLD_NOTE = 'Цена от 75 000 ₽ за человека по сайту оператора на 26.10.2026.';
      await pool.query(`UPDATE operator_tours SET base_price = 80000, price_note = $2 WHERE slug = $1`, [PEARL, OLD_NOTE]);
      expect(await run()).toEqual([expect.stringContaining('подпись к цене https://laguna-expedition.ru/tours/50713')]);
      expect((await tour(PEARL)).note).toBe(OLD_NOTE);
      await pool.query(`UPDATE operator_tours SET base_price = 75000 WHERE slug = $1`, [PEARL]);
      const { rows: [priceEdit] } = await pool.query<{ id: string }>(
        `INSERT INTO operator_tour_edits (tour_id, partner_id, patch) VALUES ($1::bigint, $2::uuid, '{"base_price": 80000}'::jsonb) RETURNING id::text`, [pearl.id, pearl.op],
      );
      await run();
      expect((await tour(PEARL)).note).toBe(OLD_NOTE);
      await pool.query(`UPDATE operator_tour_edits SET moderation_status = 'rejected' WHERE id = $1::uuid`, [priceEdit!.id]);
      expect(await run()).toEqual([]);
      expect(await all()).toBe(snapshot);

      // Оператор убрал доплату сам — не возвращается, и это названо.
      await pool.query(`UPDATE operator_tours SET not_included = array_remove(not_included, $2) WHERE slug = $1`, [WEEK, NEW]);
      expect(await run()).toEqual([expect.stringContaining('доплата за банкет у https://laguna-expedition.ru/tours/42544')]);
      expect((await tour(WEEK)).extra).not.toContain(NEW);

      // Прежняя строка, но правка оператора ждёт проверки — сверка её не обгоняет.
      await pool.query(`UPDATE operator_tours SET not_included = array_append(not_included, $2) WHERE slug = $1`, [WEEK, OLD]);
      const week = await tour(WEEK);
      const { rows: [edit] } = await pool.query<{ id: string }>(
        `INSERT INTO operator_tour_edits (tour_id, partner_id, patch) VALUES ($1::bigint, $2::uuid, '{"not_included": ["икра"]}'::jsonb) RETURNING id::text`, [week.id, week.op],
      );
      await run();
      expect((await tour(WEEK)).extra).toContain(OLD);
      await pool.query(`UPDATE operator_tour_edits SET moderation_status = 'rejected' WHERE id = $1::uuid`, [edit!.id]);
      expect(await run()).toEqual([]);
      expect((await tour(WEEK)).extra).toContain(NEW);
    });

    it('1573: у трёх туров доплата говорит, что банкет на 31 декабря обязателен; «Жемчужина» без изменений; повтор и правка на проверке', async () => {
      const PLAIN = 'за доплату: новогодний банкет в пространстве Чердак - 19 000 руб.';
      const SLUGS = ['lagexp-novyj-god-na-kamchatke', 'lagexp-novogodnie-vulkany-kamchatki-laguna-4', 'lagexp-vulkany-kamchatki-4-dnya-novogodnie-prazdniki'];
      const PEARL = 'lagexp-novogodnie-vulkany-kamchatki-sanatorij-zhemchuzhina-kamchatki';
      const feast = async (slug: string): Promise<string[]> => (await pool.query<{ x: string }>(
        `SELECT x FROM operator_tours t, unnest(t.not_included) x WHERE t.slug = $1 AND x LIKE 'за доплату: новогодний банкет%'`, [slug],
      )).rows.map((r) => r.x);
      const run = async (): Promise<string[]> => {
        const client = await pool.connect();
        const said: string[] = [];
        const hear = (m: { severity?: string; message?: string }) => { if (m.severity === 'WARNING') said.push(m.message ?? ''); };
        client.on('notice', hear);
        try { await client.query(readFileSync(EXPEDITION_BANQUET, 'utf8')); } finally { client.off('notice', hear); client.release(); }
        return said;
      };
      for (const slug of SLUGS) expect(await feast(slug), slug).toEqual([PLAIN]);

      // Правка списка ждёт проверки — эта карточка не трогается, и это названо.
      const { rows: [edit] } = await pool.query<{ id: string }>(
        `INSERT INTO operator_tour_edits (tour_id, partner_id, patch)
         SELECT id, operator_id, '{"not_included": ["икра"]}'::jsonb FROM operator_tours WHERE slug = $1 RETURNING id::text`, [SLUGS[0]],
      );
      expect(await run()).toEqual([expect.stringContaining('у 2 туров из 3')]);
      expect(await feast(SLUGS[0]!)).toEqual([PLAIN]);
      await pool.query(`UPDATE operator_tour_edits SET moderation_status = 'rejected' WHERE id = $1::uuid`, [edit!.id]);

      for (let i = 0; i < 2; i++) {
        expect(await run()).toEqual([]);
        for (const slug of SLUGS) {
          const lines = await feast(slug);
          expect(lines, slug).toHaveLength(1);
          expect(lines[0], slug).toContain('19 000 руб. Если тур захватывает 31 декабря, банкет обязателен');
          expect(lines[0], slug).toContain('5 000 руб. в ресторане спа-отеля — уточните до заявки');
        }
        expect(await feast(PEARL)).toEqual([PLAIN]);
      }
    });

    it('1574: банкет — на выбор гостя в доплате и в примечании; повтор, правка на проверке, «Жемчужина» без изменений', async () => {
      interface Row { note: string; extra: string[] }
      const SLUGS = ['lagexp-novyj-god-na-kamchatke', 'lagexp-novogodnie-vulkany-kamchatki-laguna-4', 'lagexp-vulkany-kamchatki-4-dnya-novogodnie-prazdniki'];
      const PEARL = 'lagexp-novogodnie-vulkany-kamchatki-sanatorij-zhemchuzhina-kamchatki';
      const tour = async (slug: string): Promise<Row> => (await pool.query<Row>(
        `SELECT price_note AS note, not_included AS extra FROM operator_tours WHERE slug = $1`, [slug])).rows[0]!;
      const run = async (): Promise<string[]> => {
        const client = await pool.connect();
        const said: string[] = [];
        const hear = (m: { severity?: string; message?: string }) => { if (m.severity === 'WARNING') said.push(m.message ?? ''); };
        client.on('notice', hear);
        try { await client.query(readFileSync(EXPEDITION_CHOICE, 'utf8')); } finally { client.off('notice', hear); client.release(); }
        return said;
      };
      const pearl = await tour(PEARL);
      const before = await tour(SLUGS[0]!);
      const { rows: [edit] } = await pool.query<{ id: string }>(
        `INSERT INTO operator_tour_edits (tour_id, partner_id, patch)
         SELECT id, operator_id, '{"not_included": ["икра"], "price_note": "своё"}'::jsonb FROM operator_tours WHERE slug = $1 RETURNING id::text`, [SLUGS[0]],
      );
      expect(await run()).toEqual([expect.stringContaining('доплата у 2 из 3, примечание к цене у 2 из 3')]);
      expect(await tour(SLUGS[0]!)).toEqual(before);
      await pool.query(`UPDATE operator_tour_edits SET moderation_status = 'rejected' WHERE id = $1::uuid`, [edit!.id]);

      for (let i = 0; i < 2; i++) {
        expect(await run()).toEqual([]);
        for (const slug of SLUGS) {
          const t = await tour(slug);
          expect(t.extra.filter((x) => x.startsWith('за доплату: новогодний банкет')), slug).toEqual([
            'за доплату: новогодний банкет на выбор гостя — 5 000 руб. с человека в ресторане спа-отеля «Лагуна» или 19 000 руб. в пространстве «Чердак». Если тур захватывает 31 декабря, один из них обязателен',
          ]);
          expect(t.note, slug).toContain('банкет обязателен, на выбор гостя: 5 000 ₽');
          expect(t.note, slug).not.toMatch(/указана по-разному|Уточните/);
        }
        expect(await tour(PEARL)).toEqual(pearl);
      }
    });

    // Последним: портит телефон «Лагуны Прокат» в базе этого файла.
    it('у «Лагуны Прокат» нет телефона — карточки без связи не будет', async () => {
      await pool.query(`DELETE FROM partners WHERE slug = 'laguna-expedition'`);
      await pool.query(`UPDATE partners SET contacts = contacts - 'phone' WHERE slug = 'laguna-prokat'`);
      await pool.query(readFileSync(EXPEDITION_SEED, 'utf8'));
      expect(await card()).toHaveLength(0);
    });
  });

  it('календарь 1325: отметку пишет только хозяин машины, чужой источник не проходит', async () => {
    const file = join(process.cwd(), 'migrations', '1325_rental_car_busy.sql');
    await pool.query(readFileSync(file, 'utf8'));
    await pool.query(readFileSync(file, 'utf8'));
    const { rows: [offer] } = await pool.query<{ id: string; partner_id: string }>(
      `SELECT o.id::text AS id, o.partner_id::text AS partner_id
         FROM car_rental_offers o
         JOIN partners p ON p.id = o.partner_id
        WHERE p.slug = 'laguna-prokat' AND o.title = 'Suzuki Jimny'`,
    );
    expect(offer?.id).toBeTruthy();
    const { setOperatorMark, loadCalendarMarks } = await import('@/lib/rental/car-calendar-store');
    const day = '2026-11-01';
    expect(await setOperatorMark(offer!.partner_id, offer!.id, day, true)).toBe('saved');
    expect(await setOperatorMark('00000000-0000-4000-8000-000000000099', offer!.id, day, false)).toBe('not_yours');
    const marks = await loadCalendarMarks(offer!.id, day, day);
    expect(marks).not.toBe('db_error');
    if (marks === 'db_error') return;
    expect(marks.get(day)).toBe(true);
    expect(await setOperatorMark(offer!.partner_id, offer!.id, day, false)).toBe('saved');
    const cleared = await loadCalendarMarks(offer!.id, day, day);
    expect(cleared).not.toBe('db_error');
    if (cleared === 'db_error') return;
    expect(cleared.get(day)).toBe(false);
    const { rows: count } = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM rental_car_busy WHERE offer_id = $1 AND day = $2::date`,
      [offer!.id, day],
    );
    expect(count[0]?.n).toBe(1);
    expect(await sqlState(pool.query(
      `INSERT INTO rental_car_busy (offer_id, day, busy, source) VALUES ($1, '2026-11-02', true, 'nope')`,
      [offer!.id],
    ))).toBe('23514');
  });

  it('«Беру» отмечает дни заявки source=request и пишет журнал; чужая машина — нет', async () => {
    const { rows: [offer] } = await pool.query<{ id: string; partner_id: string }>(
      `SELECT o.id::text AS id, o.partner_id::text AS partner_id
         FROM car_rental_offers o
         JOIN partners p ON p.id = o.partner_id
        WHERE p.slug = 'laguna-prokat' AND o.title = 'Suzuki Jimny'`,
    );
    expect(offer?.id).toBeTruthy();
    const { rows: [lead] } = await pool.query<{ id: string }>(
      `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, created_at)
       VALUES ('Заказчик', '+79990001122', 'тест', 'new', $1, $2::jsonb, NOW())
       RETURNING id::text AS id`,
      [offer!.partner_id, JSON.stringify({
        kind: 'car_rental', company_id: offer!.partner_id, offer_id: offer!.id,
        offer_title: 'Suzuki Jimny', date_from: '2026-11-10', date_to: '2026-11-12',
      })],
    );
    const {
      claimPartnerAnswer, loadOwnedRentalRequest, readPartnerAnswer,
    } = await import('@/lib/rental/request-answer-store');
    const loaded = await loadOwnedRentalRequest(offer!.partner_id, lead!.id);
    expect(loaded.outcome).toBe('ok');
    if (loaded.outcome !== 'ok') return;
    expect(loaded.request.offerId).toBe(offer!.id);
    expect(await readPartnerAnswer(lead!.id)).toBe('none');
    const claim = {
      leadId: lead!.id,
      partnerId: offer!.partner_id,
      offerId: offer!.id,
      carTitle: 'Suzuki Jimny',
      dateFrom: '2026-11-10',
      dateTo: '2026-11-12',
      mark: { offerId: offer!.id, dateFrom: '2026-11-10', dateTo: '2026-11-12' },
    };
    const [first, second] = await Promise.all([
      claimPartnerAnswer({ ...claim, answer: 'take' }),
      claimPartnerAnswer({ ...claim, answer: 'take' }),
    ]);
    // «Беру» строки сообщения заказчику не рождает (2б-2): о нём говорит сам партнёр.
    expect([first, second].filter((r) => r.outcome === 'saved')).toEqual([{ outcome: 'saved', marked: 3, notice: null }]);
    expect((await pool.query(`SELECT 1 FROM answer_notices WHERE lead_id = $1::uuid`, [lead!.id])).rowCount).toBe(0);
    expect([first, second].filter((r) => r.outcome === 'already')).toEqual([{ outcome: 'already', answer: 'take' }]);
    expect(await readPartnerAnswer(lead!.id)).toBe('take');
    expect(await claimPartnerAnswer({ ...claim, answer: 'decline' })).toEqual({ outcome: 'already', answer: 'take' });
    const { rows: busy } = await pool.query<{ day: string; source: string; lead_id: string; busy: boolean }>(
      `SELECT day::text AS day, source, lead_id::text AS lead_id, busy
         FROM rental_car_busy WHERE offer_id = $1 AND day >= '2026-11-10' AND day <= '2026-11-12'
         ORDER BY day`,
      [offer!.id],
    );
    expect(busy.map((r) => r.day)).toEqual(['2026-11-10', '2026-11-11', '2026-11-12']);
    expect(busy.every((r) => r.busy && r.source === 'request' && r.lead_id === lead!.id)).toBe(true);
    const { rows: answers } = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM lead_activity_log WHERE lead_id = $1 AND action = 'partner_answered'`,
      [lead!.id],
    );
    expect(answers[0]?.n).toBe(1);
    expect(await loadOwnedRentalRequest('00000000-0000-4000-8000-000000000099', lead!.id)).toEqual({ outcome: 'not_yours' });
  });

  it('«Не могу» прокатчика и перевозчика (2б-2, 1425): строка сообщения заказчику — в транзакции ответа, одна на ответ; отправка, отметка чтения, повтор', async () => {
    const store = await import('@/lib/rental/request-answer-store');
    const notices = await import('@/lib/requests/answer-notice');
    const { markVehicleNoticeShown, markNoticeShown } = await import('@/lib/requests/answer-notice-mark');
    const { REQUEST_STATUS_BY_LEAD_SQL, shownAnswerRef } = await import('@/lib/mcp/request-status');
    type Row = Parameters<typeof shownAnswerRef>[0];
    const P = partner.laguna;

    // Миграция 1425 применяется повторно без ошибки; ограничения — по одному.
    const migration = readFileSync(join(process.cwd(), 'migrations', '1425_answer_notices_vehicle.sql'), 'utf8');
    await pool.query(migration);
    await pool.query(migration);
    const cons = await pool.query<{ conname: string }>(`SELECT conname FROM pg_constraint WHERE conrelid = 'answer_notices'::regclass`);
    expect(cons.rows.filter((r) => r.conname === 'answer_notices_ref_check')).toHaveLength(1);

    const mkLead = async (kind: 'car_rental' | 'charter', over: { status?: string; isSelf?: boolean; operator?: string; maxChat?: number; title?: string } = {}) => {
      const data = kind === 'charter'
        ? { kind, carrier_id: over.operator ?? P, destination: over.title ?? 'Вулкан Горелый', date_from: '2027-02-10', date_to: '2027-02-11', passengers: 6 }
        : { kind, company_id: over.operator ?? P, offer_title: over.title ?? 'ГАЗ Соболь', date_from: '2027-02-10', date_to: '2027-02-12' };
      const { rows: [l] } = await pool.query<{ id: string }>(
        `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, is_self, guest_max_chat_id, created_at)
         VALUES ('Заказчик Отказов', '+79990003344', 'тест 2б-2', $1, $2, $3::jsonb, $4, $5, NOW())
         RETURNING id::text AS id`,
        [over.status ?? 'new', over.operator ?? P, JSON.stringify(data), over.isSelf ?? false, over.maxChat ?? null],
      );
      return l!.id;
    };
    const claim = (leadId: string, kind: 'car_rental' | 'charter', answer: 'take' | 'decline' = 'decline', partnerId = P) => store.claimPartnerAnswer({
      leadId, answer, kind, partnerId, offerId: null,
      carTitle: kind === 'charter' ? 'Вулкан Горелый' : 'ГАЗ Соболь', dateFrom: '2027-02-10', dateTo: kind === 'charter' ? '2027-02-11' : '2027-02-12', mark: null,
    });
    const noticeOf = async (leadId: string) => (await pool.query<{
      id: string; answer_id: string | null; activity_id: string | null; answer: string; state: string; skipped_reason: string | null;
      delivered_via: string | null; held: boolean; lead_status_before: string | null; manager_channel: string | null;
    }>(
      `SELECT id::text AS id, answer_id::text AS answer_id, activity_id::text AS activity_id, answer, state, skipped_reason, delivered_via,
              (claimed_until > NOW()) AS held, lead_status_before, manager_channel
         FROM answer_notices WHERE lead_id = $1::uuid ORDER BY id`, [leadId],
    )).rows;
    const journalOf = async (leadId: string) => (await pool.query<{ id: string }>(
      `SELECT id::text AS id FROM lead_activity_log WHERE lead_id = $1::uuid AND action = 'partner_answered' ORDER BY id`, [leadId],
    )).rows.map((r) => r.id);

    // 1. Прокат: два нажатия разом — один ответ и одна строка сообщения, с захватом на отправку.
    const L1 = await mkLead('car_rental', { maxChat: 9_425_001 });
    const [a, b] = await Promise.all([claim(L1, 'car_rental'), claim(L1, 'car_rental')]);
    const saved = [a, b].filter((r) => r.outcome === 'saved');
    expect(saved).toHaveLength(1);
    expect([a, b].filter((r) => r.outcome === 'already')).toEqual([{ outcome: 'already', answer: 'decline' }]);
    const [log1] = await journalOf(L1);
    expect(await journalOf(L1)).toHaveLength(1);
    const n1 = await noticeOf(L1);
    expect(n1).toEqual([expect.objectContaining({ answer_id: null, activity_id: log1, answer: 'decline', state: 'pending', held: true, lead_status_before: 'new' })]);
    expect(saved[0]).toEqual({ outcome: 'saved', marked: null, notice: { id: n1[0]!.id, state: 'pending', skipped: null } });

    // Факты для слов — из записи журнала: род, машина, даты; вывеска — партнёра. Имени и телефона заказчика в выборке нет.
    const { rows: [facts] } = await pool.query(notices.NOTICE_FACTS_SQL, [n1[0]!.id]);
    expect(facts).toMatchObject({
      answer_id: null, activity_id: log1, vehicle_kind: 'car_rental', vehicle_title: 'ГАЗ Соболь',
      vehicle_from: '2027-02-10', vehicle_to: '2027-02-12', operator_name: 'Прокат у залива', tour_id: null, lead_status: 'new',
    });
    expect(JSON.stringify(facts)).not.toMatch(/Отказов|79990003344/);
    // Вид заявки без ключа читается по самой заявке: ответ журнала — тот, о котором сообщаем.
    const { rows: [st1] } = await pool.query(REQUEST_STATUS_BY_LEAD_SQL, [L1]);
    expect(shownAnswerRef(st1 as Row)).toEqual({ source: 'vehicle', id: log1 });

    // Отправка в чат заказчика (MAX из заявки): текст о прокате, без ПД; повтор ничего не шлёт.
    const dm: Array<{ chat: string; text: string }> = [];
    const pd: Array<{ text: string; stub: string }> = [];
    const deps = {
      sendMax: async (chat: string, text: string) => { dm.push({ chat, text }); return { ok: true as const }; },
      sendTelegram: async () => ({ ok: false as const, code: 'api_error' }),
      pdAlert: async (p: { text: string; stub?: string }) => { pd.push({ text: p.text, stub: p.stub ?? '' }); return { channel: 'max' as const, delivered: true, reason: 'ok' }; },
    };
    expect(await notices.deliverAnswerNotice(n1[0]!.id, deps)).toEqual({ state: 'delivered', via: 'max', dates: [] });
    expect(dm).toHaveLength(1);
    expect(dm[0]!.chat).toBe('9425001');
    expect(dm[0]!.text).toContain('Прокат: «ГАЗ Соболь», с 10.02.2027 по 12.02.2027.');
    expect(dm[0]!.text).toContain('Прокат «Прокат у залива» ответил: выполнить заявку не может.');
    expect(dm[0]!.text).not.toMatch(/Отказов|79990003344|менеджер/);
    await notices.deliverAnswerNotice(n1[0]!.id, deps);
    expect(dm).toHaveLength(1);
    expect(pd).toHaveLength(0);
    expect(await noticeOf(L1)).toEqual([expect.objectContaining({ state: 'delivered', delivered_via: 'max', held: null })]);
    expect(await notices.readVehicleNoticeOutcome(L1)).toEqual({ state: 'delivered', via: 'max', dates: [] });
    // Третье нажатие — «уже», строка по-прежнему одна.
    expect(await claim(L1, 'car_rental')).toEqual({ outcome: 'already', answer: 'decline' });
    expect(await noticeOf(L1)).toHaveLength(1);

    // 2. Перевозчик: чата и агента нет — не доставлено, менеджеру сразу; имя и телефон — только в тексте для MAX.
    const L2 = await mkLead('charter', { title: 'Горелый, тел. +79001112233' });
    const c2 = await claim(L2, 'charter');
    expect(c2).toMatchObject({ outcome: 'saved', notice: { state: 'pending' } });
    // Дверь ставит заявке «потерян» раньше отправки — вид «отказ перевозчика» держится и в этом статусе.
    await pool.query(`UPDATE leads SET status = 'lost' WHERE id = $1::uuid`, [L2]);
    const n2 = (await noticeOf(L2))[0]!;
    expect(await notices.deliverAnswerNotice(n2.id, deps)).toEqual({ state: 'undelivered', manager: 'max', why: { broken: false, chat: 'none', agent: 'none' } });
    expect(dm).toHaveLength(1);
    expect(pd).toHaveLength(1);
    expect(pd[0]!.text).toContain('Ответ перевозчика не доставлен клиенту');
    expect(pd[0]!.text).toContain('Заказчик Отказов');
    expect(pd[0]!.text).toContain('+79990003344');
    // Заглушка уходит в Telegram: ни ПД, ни направления — свободного ввода заказчика.
    expect(pd[0]!.stub).not.toMatch(/Отказов|79990003344|79001112233|Горелый/);
    expect(pd[0]!.text).toContain('Горелый');
    expect(await noticeOf(L2)).toEqual([expect.objectContaining({ state: 'undelivered', manager_channel: 'max' })]);
    // Заказчик открыл страницу заявки — отметка по записи журнала; отметка по кнопке туроператора с тем же номером строку не трогает.
    expect(await markNoticeShown(n2.activity_id!, 'page_seen')).toBe(false);
    expect((await noticeOf(L2))[0]!.state).toBe('undelivered');
    expect(await markVehicleNoticeShown(n2.activity_id!, 'page_seen')).toBe(true);
    expect(await noticeOf(L2)).toEqual([expect.objectContaining({ state: 'delivered', delivered_via: 'page_seen' })]);
    expect(await markVehicleNoticeShown(n2.activity_id!, 'agent_read')).toBe(false);

    // 3. Сразу «пропущено»: заявка закрыта до ответа, своя проба, не адресат. «Беру» строки не рождает.
    const closed = await mkLead('car_rental', { status: 'lost' });
    expect(await claim(closed, 'car_rental')).toMatchObject({ outcome: 'saved', notice: { state: 'skipped', skipped: 'lead_closed' } });
    const self = await mkLead('charter', { isSelf: true });
    expect(await claim(self, 'charter')).toMatchObject({ outcome: 'saved', notice: { state: 'skipped', skipped: 'self' } });
    const foreign = await mkLead('car_rental', { operator: partner.operatorWithPrice });
    expect(await claim(foreign, 'car_rental')).toMatchObject({ outcome: 'saved', notice: { state: 'skipped', skipped: 'not_addressee' } });
    expect((await noticeOf(foreign))[0]).toMatchObject({ state: 'skipped', held: null });
    expect(await notices.deliverAnswerNotice((await noticeOf(closed))[0]!.id, deps)).toEqual({ state: 'skipped', reason: 'lead_closed' });
    const taken = await mkLead('charter');
    expect(await claim(taken, 'charter', 'take')).toEqual({ outcome: 'saved', marked: null, notice: null });
    expect(await noticeOf(taken)).toEqual([]);
    expect(await notices.readVehicleNoticeOutcome(taken)).toBeNull();
    expect(dm).toHaveLength(1);

    // 4. Прокатчик статус не меняет: заявку взял в работу человек — вид уже не из ответа, сообщение не уходит.
    const L4 = await mkLead('car_rental', { maxChat: 9_425_004 });
    const c4 = await claim(L4, 'car_rental');
    await pool.query(`UPDATE leads SET status = 'contacted' WHERE id = $1::uuid`, [L4]);
    expect(await notices.deliverAnswerNotice(c4.outcome === 'saved' && c4.notice ? c4.notice.id : '0', deps)).toEqual({ state: 'skipped', reason: 'outgrown' });
    expect(dm).toHaveLength(1);

    // 5. Строка сообщения не записалась — откатывается и ответ: кнопку можно нажать снова.
    const L5 = await mkLead('car_rental');
    await pool.query(`ALTER TABLE answer_notices ADD CONSTRAINT tmp_no_vehicle CHECK (activity_id IS NULL) NOT VALID`);
    try {
      expect(await claim(L5, 'car_rental')).toEqual({ outcome: 'db_error' });
    } finally {
      await pool.query(`ALTER TABLE answer_notices DROP CONSTRAINT tmp_no_vehicle`);
    }
    expect(await journalOf(L5)).toEqual([]);
    expect(await noticeOf(L5)).toEqual([]);
    expect(await claim(L5, 'car_rental')).toMatchObject({ outcome: 'saved', notice: { state: 'pending' } });
    // Строку держит захват нажатия — повторное нажатие читает «отправляется», а не «не ушло».
    expect(await notices.readVehicleNoticeOutcome(L5)).toEqual({ state: 'pending', sending: true });

    // 6. Схема: ровно одна ссылка на ответ и одна строка на запись журнала.
    const [log5] = await journalOf(L5);
    expect(await sqlState(pool.query(
      `INSERT INTO answer_notices (lead_id, answer, state) VALUES ($1::uuid, 'decline', 'pending')`, [L5],
    ))).toBe('23514');
    expect(await sqlState(pool.query(
      `INSERT INTO answer_notices (lead_id, activity_id, answer, state) VALUES ($1::uuid, $2::bigint, 'decline', 'pending')`, [L5, log5],
    ))).toBe('23505');
    // Захват истёк — добивка берёт и строку машины, тем же запросом, что строки туров.
    await pool.query(`UPDATE answer_notices SET claimed_until = NOW() - INTERVAL '1 minute' WHERE lead_id = $1::uuid`, [L5]);
    expect(await notices.readVehicleNoticeOutcome(L5)).toEqual({ state: 'pending' });
    const due = (await pool.query<{ id: string; state: string }>(notices.NOTICE_CLAIM_DUE_SQL)).rows;
    expect(due).toContainEqual({ id: (await noticeOf(L5))[0]!.id, state: 'pending' });
    // Удаление заявки уносит журнал и строку сообщения.
    await pool.query(`DELETE FROM leads WHERE id = $1::uuid`, [L5]);
    expect((await pool.query(`SELECT 1 FROM answer_notices WHERE activity_id = $1::bigint`, [log5])).rowCount).toBe(0);
  });

  it('черновик цены и описания не меняет прайс; одобрение меняет, отказ — нет', async () => {
    const { rows: [jimny] } = await pool.query<{
      id: string; partner_id: string; price: number; conditions: string | null;
    }>(
      `SELECT o.id::text AS id, o.partner_id::text AS partner_id,
              o.price_rub_per_day AS price, o.conditions
         FROM car_rental_offers o
         JOIN partners p ON p.id = o.partner_id
        WHERE p.slug = 'laguna-prokat' AND o.title = 'Suzuki Jimny'`,
    );
    expect(jimny?.price).toBe(7000);
    expect(jimny?.conditions).toBeNull();
    const {
      findOwnedOffer, savePendingOfferEdit, decideOfferEdit,
    } = await import('@/lib/rental/offer-edit-store');
    const found = await findOwnedOffer(jimny!.partner_id, 'suzuki jimny');
    expect(found.outcome).toBe('one');
    if (found.outcome !== 'one') return;
    expect(await savePendingOfferEdit({
      partnerId: jimny!.partner_id, offer: found.offer, priceRub: 8500, conditions: null,
    })).toMatchObject({ outcome: 'saved', draftPrice: 8500, draftConditions: null });
    expect(await savePendingOfferEdit({
      partnerId: jimny!.partner_id, offer: found.offer, priceRub: null, conditions: 'Без ограничения пробега по асфальту',
    })).toMatchObject({
      outcome: 'saved', draftPrice: 8500, draftConditions: 'Без ограничения пробега по асфальту',
    });
    const mid = await pool.query<{ price_rub_per_day: number; conditions: string | null }>(
      `SELECT price_rub_per_day, conditions FROM car_rental_offers WHERE id = $1`,
      [jimny!.id],
    );
    expect(mid.rows[0]).toEqual({ price_rub_per_day: 7000, conditions: null });
    const { rows: pending } = await pool.query<{ id: string; n: number }>(
      `SELECT id::text AS id, count(*) OVER ()::int AS n
         FROM rental_offer_edits WHERE offer_id = $1 AND moderation_status = 'pending'`,
      [jimny!.id],
    );
    expect(pending).toHaveLength(1);
    // Модератор открыл карточку после первой правки (8 500, без описания), а
    // описание пришло в ту же строку позже: одобрение увиденного — «изменился».
    expect(await decideOfferEdit({
      id: pending[0]!.id, action: 'approve', reason: null, moderatedBy: null,
      seen: { price: 8500, conditions: null },
    })).toEqual({ outcome: 'changed' });
    const stale = await pool.query<{ price_rub_per_day: number; conditions: string | null; status: string }>(
      `SELECT o.price_rub_per_day, o.conditions, e.moderation_status AS status
         FROM car_rental_offers o JOIN rental_offer_edits e ON e.offer_id = o.id
        WHERE e.id = $1`,
      [pending[0]!.id],
    );
    expect(stale.rows[0]).toEqual({ price_rub_per_day: 7000, conditions: null, status: 'pending' });
    expect(await decideOfferEdit({
      id: pending[0]!.id, action: 'approve', reason: null, moderatedBy: null,
      seen: { price: 8500, conditions: 'Без ограничения пробега по асфальту' },
    })).toMatchObject({ outcome: 'approved', title: 'Suzuki Jimny' });
    const after = await pool.query<{ price_rub_per_day: number; conditions: string | null }>(
      `SELECT price_rub_per_day, conditions FROM car_rental_offers WHERE id = $1`,
      [jimny!.id],
    );
    expect(after.rows[0]).toEqual({
      price_rub_per_day: 8500, conditions: 'Без ограничения пробега по асфальту',
    });
    expect(await decideOfferEdit({
      id: pending[0]!.id, action: 'reject', reason: 'повтор', moderatedBy: null, seen: null,
    })).toEqual({ outcome: 'already' });
    const still = await pool.query<{ price_rub_per_day: number; conditions: string | null }>(
      `SELECT price_rub_per_day, conditions FROM car_rental_offers WHERE id = $1`,
      [jimny!.id],
    );
    expect(still.rows[0]).toEqual({
      price_rub_per_day: 8500, conditions: 'Без ограничения пробега по асфальту',
    });

    const { rows: [tank] } = await pool.query<{ id: string; partner_id: string }>(
      `SELECT o.id::text AS id, o.partner_id::text AS partner_id
         FROM car_rental_offers o
         JOIN partners p ON p.id = o.partner_id
        WHERE p.slug = 'laguna-prokat' AND o.title = 'Tank-300'`,
    );
    const tankFound = await findOwnedOffer(tank!.partner_id, 'Tank-300');
    expect(tankFound.outcome).toBe('one');
    if (tankFound.outcome !== 'one') return;
    expect(await savePendingOfferEdit({
      partnerId: tank!.partner_id, offer: tankFound.offer, priceRub: 16000, conditions: null,
    })).toMatchObject({ outcome: 'saved', draftPrice: 16000 });
    const { rows: [tankEdit] } = await pool.query<{ id: string }>(
      `SELECT id::text AS id FROM rental_offer_edits WHERE offer_id = $1 AND moderation_status = 'pending'`,
      [tank!.id],
    );
    expect(await decideOfferEdit({
      id: tankEdit!.id, action: 'reject', reason: 'не та цифра', moderatedBy: null, seen: null,
    })).toMatchObject({ outcome: 'rejected' });
    const tankLive = await pool.query<{ price_rub_per_day: number }>(
      `SELECT price_rub_per_day FROM car_rental_offers WHERE id = $1`,
      [tank!.id],
    );
    expect(tankLive.rows[0]?.price_rub_per_day).toBe(15000);

    expect(await findOwnedOffer(partner.operatorWithPrice, 'Suzuki Jimny')).toEqual({ outcome: 'missing' });
    expect(await sqlState(pool.query(
      `INSERT INTO rental_offer_edits (offer_id, partner_id, price_rub_per_day) VALUES ($1, $2, 0)`,
      [jimny!.id, jimny!.partner_id],
    ))).toBe('23514');
    expect(await sqlState(pool.query(
      `INSERT INTO rental_offer_edits (offer_id, partner_id) VALUES ($1, $2)`,
      [jimny!.id, jimny!.partner_id],
    ))).toBe('23514');
  });

  // Кабинет проката на сайте (владелец 26.10, прокатчик «Лагуны»): настоящие
  // роуты /api/hub/carrier/rental*, вход — JWT с живой сессией, владелец
  // карточки — по partners.user_id. Правило ответа то же, что у кнопки в MAX.
  it('кабинет на сайте: список, «Беру» отмечает дни, повтор — 409, календарь пишет только своей машине', async () => {
    const { NextRequest } = await import('next/server');
    process.env.JWT_SECRET = 'test-jwt-secret-for-car-rental-web-0123456789';
    const { rows: [user] } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role, max_user_id, preferences)
       VALUES ('max_741001@max.local', 'Лагуна Прокат', '', 'transfer', 741001, '{"roles":["transfer"]}')
       RETURNING id::text AS id`,
    );
    const { rows: [laguna] } = await pool.query<{ id: string }>(
      `UPDATE partners SET user_id = $1 WHERE slug = 'laguna-prokat' RETURNING id::text AS id`, [user.id],
    );
    const { createToken } = await import('@/lib/auth/jwt');
    const token = await createToken({ userId: user.id, email: 'max_741001@max.local', role: 'transfer' });
    await pool.query(
      `INSERT INTO user_sessions (user_id, token, expires_at) VALUES ($1, $2, NOW() + INTERVAL '1 hour')`,
      [user.id, token],
    );
    const auth = { authorization: `Bearer ${token}` };
    const { rows: [tank] } = await pool.query<{ id: string }>(
      `SELECT id::text AS id FROM car_rental_offers WHERE partner_id = $1 AND title = 'Tank-300'`, [laguna.id],
    );
    const { rows: [lead] } = await pool.query<{ id: string }>(
      `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, created_at)
       VALUES ('Заказчик сайта', '+79990003344', 'тест', 'new', $1, $2::jsonb, NOW())
       RETURNING id::text AS id`,
      [laguna.id, JSON.stringify({
        kind: 'car_rental', company_id: laguna.id, offer_id: tank.id,
        offer_title: 'Tank-300', date_from: '2026-12-01', date_to: '2026-12-02',
      })],
    );

    const cabinet = await import('@/app/api/hub/carrier/rental/route');
    const listed = await cabinet.GET(new NextRequest('https://vedarai.ru/api/hub/carrier/rental', { headers: auth }));
    expect(listed.status).toBe(200);
    const body = (await listed.json()) as { data: { canWrite: boolean; cars: Array<{ title: string }>; requests: Array<{ leadId: string; phone: string; answer: string | null }> } };
    expect(body.data.canWrite).toBe(true);
    expect(body.data.cars.map((c) => c.title)).toContain('Tank-300');
    expect(body.data.requests.find((r) => r.leadId === lead.id)).toMatchObject({ phone: '+79990003344', answer: null });

    const answer = await import('@/app/api/hub/carrier/rental/requests/[id]/route');
    const press = () => answer.POST(
      new NextRequest(`https://vedarai.ru/api/hub/carrier/rental/requests/${lead.id}`, {
        method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ answer: 'take' }),
      }),
      { params: Promise.resolve({ id: lead.id }) },
    );
    const first = await press();
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ success: true, outcome: 'take' });
    const { rows: busy } = await pool.query<{ day: string; source: string }>(
      `SELECT day::text AS day, source FROM rental_car_busy WHERE offer_id = $1 AND day BETWEEN '2026-12-01' AND '2026-12-02' ORDER BY day`,
      [tank.id],
    );
    expect(busy).toEqual([{ day: '2026-12-01', source: 'request' }, { day: '2026-12-02', source: 'request' }]);
    const again = await press();
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ success: false, outcome: 'already' });

    // «Не могу» с сайта (2б-2): ответ записан; чата у заказчика нет, а письму менеджеру в тесте уйти некуда —
    // итог приходит с признаком `attention`, и текст называет исход отправки, а не «всё хорошо».
    const { rows: [lead2] } = await pool.query<{ id: string }>(
      `INSERT INTO leads (name, phone, comment, status, operator_id, source_data, created_at)
       VALUES ('Заказчик сайта второй', '+79990003355', 'тест', 'new', $1, $2::jsonb, NOW())
       RETURNING id::text AS id`,
      [laguna.id, JSON.stringify({
        kind: 'car_rental', company_id: laguna.id, offer_id: tank.id,
        offer_title: 'Tank-300', date_from: '2026-12-05', date_to: '2026-12-06',
      })],
    );
    const declined = await answer.POST(
      new NextRequest(`https://vedarai.ru/api/hub/carrier/rental/requests/${lead2.id}`, {
        method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ answer: 'decline' }),
      }),
      { params: Promise.resolve({ id: lead2.id }) },
    );
    expect(declined.status).toBe(200);
    const declinedBody = (await declined.json()) as { success: boolean; outcome: string; attention: boolean; message: string };
    expect(declinedBody).toMatchObject({ success: true, outcome: 'decline', attention: true });
    expect(declinedBody.message).toContain('Ваш ответ: не могу. Дни не отмечал. Заказчику сообщить не удалось: чат с ним не подключён.');
    expect(declinedBody.message).not.toMatch(/Заказчик сайта|79990003355/);
    expect((await pool.query(`SELECT state FROM answer_notices WHERE lead_id = $1::uuid`, [lead2.id])).rows).toEqual([{ state: 'undelivered' }]);
    // «Беру» выше признака не несёт: сообщать заказчику от Ведара было нечего.
    expect((await pool.query(`SELECT 1 FROM answer_notices WHERE lead_id = $1::uuid`, [lead.id])).rowCount).toBe(0);

    const calendar = await import('@/app/api/hub/carrier/rental/calendar/route');
    const { kamchatkaDate, shiftDate } = await import('@/lib/analytics/kamchatka-day');
    const tomorrow = shiftDate(kamchatkaDate(new Date()), 1);
    const mark = (offerId: string) => calendar.POST(new NextRequest('https://vedarai.ru/api/hub/carrier/rental/calendar', {
      method: 'POST', headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ offerId, day: tomorrow, busy: false }),
    }));
    expect((await mark(tank.id)).status).toBe(200);
    const read = await calendar.GET(new NextRequest(`https://vedarai.ru/api/hub/carrier/rental/calendar?offer=${tank.id}`, { headers: auth }));
    const days = ((await read.json()) as { data: { days: Array<{ day: string; busy: boolean | null }> } }).data.days;
    expect(days).toHaveLength(30);
    expect(days.find((d) => d.day === tomorrow)?.busy).toBe(false);
    // Чужая машина («Прокат у залива»): отметка не пишется, календарь не читается.
    const { rows: [foreign] } = await pool.query<{ id: string }>(
      `SELECT id::text AS id FROM car_rental_offers WHERE partner_id = $1 LIMIT 1`, [partner.laguna],
    );
    expect((await mark(foreign.id)).status).toBe(404);
    const { rows: none } = await pool.query(`SELECT 1 FROM rental_car_busy WHERE offer_id = $1 AND day = $2::date`, [foreign.id, tomorrow]);
    expect(none).toEqual([]);
    const foreignRead = await calendar.GET(new NextRequest(`https://vedarai.ru/api/hub/carrier/rental/calendar?offer=${foreign.id}`, { headers: auth }));
    expect(foreignRead.status).toBe(404);
  });
});
