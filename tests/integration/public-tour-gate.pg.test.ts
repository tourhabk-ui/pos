/**
 * Снятый с витрины тур не попадает в план и рекомендации — находка аудита
 * 15.10 P1-04, пункт 1.10 дорожной карты. На настоящем PostgreSQL.
 *
 * Условие «тур на витрине» стояло руками в каждом читателе, и у каждого —
 * своим набором флагов. План поездки (compose) не смотрел deleted_at, а
 * удаление тура оператором ставит ТОЛЬКО deleted_at (softDeleteTour) — то
 * есть удалённый тур вставал в план с ценой и ссылкой на карточку, которая
 * отвечает 404. Рекомендации, фид для площадок и запасной тур плана не
 * смотрели is_published — а снимают с витрины именно им (миграции
 * 807/808/837). Инструменты Кузьмича раскрывали выключенный тур по id.
 *
 * Мок ответил бы на любой SQL, поэтому сам отбор судится здесь: у одного
 * оператора четыре состояния тура — живой, удалённый, выключенный,
 * неопубликованный — и каждый читатель обязан вернуть только живой.
 *
 * Вторая сцена файла — связь «тур → главное место» (аудит 15.10, TOUR-PLACE,
 * миграция 1286). У туров, заведённых миграциями, route_id пуст, и «Туры
 * сюда» на карточке места и китайские конспекты мест давали на проде ноль.
 * Судится на той же схеме прода: заполнение миграцией только по точному
 * равенству координат с ровно одним живым местом (два кандидата, близкое и
 * скрытое — не связь); карточка места и правило китайских страниц видят тур
 * по главному месту и не видят по «рядом»; правка в кабинете принимает только
 * живое место; планировщик считает спрос в главном месте один раз; перепись
 * называет непривязанные живые туры.
 *
 * Третья — кабинет оператора (#2642): черновик выглядел там «Активен». Список
 * туров и экран «Чего не хватает» несут ответ того же шлюза (`on_storefront`),
 * и на каждом туре он равен наличию тура в выдаче каталога; «готов к Авито и
 * Яндексу» равен наличию тура в ленте — черновик со всеми полями не готов.
 *
 * Последняя — годы свободных дат для заголовков витрин (`loadOpenDateYears`,
 * 11.11): тот же отбор, что у ближайшей свободной даты.
 *
 * Своя база `public_tour_gate_test`. Запуск ТРЕБУЕТ базы:
 * KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { createTestDatabase } from '../helpers/pg-schema';
import { approveTourEdit, pendingTourEdits } from '../helpers/tour-edit-approve';

vi.mock('next/cache', () => ({ unstable_cache: (fn: () => unknown) => fn }));

// Правка тура в кабинете (сцена TOUR-PLACE): вход оператора подставлен, база —
// настоящая. Остальной модуль входа — настоящий, прочие читатели его не зовут.
const { tpOperatorId } = vi.hoisted(() => ({ tpOperatorId: 'b1100000-0000-4000-8000-000000000003' }));
vi.mock('@/lib/auth/middleware', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth/middleware')>()),
  requireOperator: vi.fn(async () => ({ userId: 'b1100000-0000-4000-8000-0000000000bb', role: 'operator' })),
  // Поиск туров агента-партнёра (сцена «число мест назвал Ведар: витрины»).
  requireAgent: vi.fn(async () => ({ userId: 'b1100000-0000-4000-8000-0000000000cc', role: 'agent' })),
}));
vi.mock('@/lib/auth/operator-helpers', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth/operator-helpers')>()),
  getOperatorPartnerId: vi.fn(async () => tpOperatorId),
}));
vi.mock('@/lib/seo/indexnow', async (orig) => ({
  ...(await orig<typeof import('@/lib/seo/indexnow')>()),
  pingTourChanged: vi.fn(),
}));

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[public-tour-gate.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'public_tour_gate_test';

const OPERATOR = { id: 'b1100000-0000-4000-8000-000000000001', slug: 'test-w2pt-operator', name: 'Тест Витрина' };
type State = 'live' | 'live2' | 'deleted' | 'inactive' | 'unpublished';
const STATES: State[] = ['live', 'live2', 'deleted', 'inactive', 'unpublished'];
/** Вид активности на каждое состояние свой: план берёт по туру каждого вида. */
const activity = (s: State) => `w2pt_${s}`;

withPg('витрина туров: снятый тур не в плане и не в рекомендациях (P1-04)', () => {
  let pool: import('pg').Pool;
  const id = {} as Record<State, string>;
  const live = () => [id.live, id.live2].sort();
  const hidden = () => [id.deleted, id.inactive, id.unpublished];

  beforeAll(async () => {
    const { Pool } = await import('pg');
    // Схема прода — копия шаблона (baseline + миграции новее границы снимка):
    // tests/helpers/pg-schema.ts, аудит 15.10, P2-10.
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });

    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';

    await pool.query(
      `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
       VALUES ($1, $2, 'operator', '{}'::jsonb, $3, TRUE, TRUE, 'active')`,
      [OPERATOR.id, OPERATOR.name, OPERATOR.slug],
    );
    for (const s of STATES) {
      // Удаление — как у softDeleteTour: только deleted_at, флаги остаются true.
      // Отзывов у всех состояний больше, чем у любого тура из миграций: «тренды»
      // берут первые 50 по отзывам, и без этого туры миграций (1338, 1339 —
      // уже за 50 на витрине) вытесняли бы наши из выборки. Решать, кто в
      // выборке, должен шлюз витрины, а не число туров в базе.
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                     min_participants, max_participants, duration_hours, difficulty,
                                     is_active, is_published, deleted_at, review_count)
         VALUES ($1, $2, $3, $4, 1000, 'per_person', 1, 10, 8, 'easy',
                 $5, $6, CASE WHEN $7 THEN NOW() ELSE NULL END, 1000000)
         RETURNING id::text`,
        [OPERATOR.id, `W2PT тур ${s}`, `w2pt-tour-${s}`, activity(s), s !== 'inactive', s !== 'unpublished', s === 'deleted'],
      );
      id[s] = rows[0].id;
    }
    // Запасные туры к живому: все прочие состояния.
    let priority = 0;
    for (const s of STATES.filter((x) => x !== 'live')) {
      await pool.query(
        `INSERT INTO contingency_rules (operator_id, primary_tour_id, alternative_tour_id, priority)
         VALUES ($1, $2, $3, $4)`,
        [OPERATOR.id, id.live, id[s], ++priority],
      );
    }
    // Первый импорт мозга Кузьмича — секунды работы процессора; под нагрузкой
    // он один съедал предел теста по умолчанию (5 с, CI на main красный по
    // таймауту, ревью 29.10). Здесь, под пределом beforeAll, — один раз.
    await import('@/lib/kuzmich/core');
  }, 300_000);

  afterAll(async () => {
    await pool?.end();
    const { pool: appPool } = await import('@/lib/db-pool');
    await (appPool as unknown as { end?: () => Promise<void> }).end?.();
  });

  it('запасной тур плана (fetchContingencyAlternatives) — только с витрины', async () => {
    const { fetchContingencyAlternatives, createPlannerCache } = await import('@/lib/planner');
    const alts = await fetchContingencyAlternatives(id.live, createPlannerCache());
    expect(alts.map((a) => String(a.tourId))).toEqual([id.live2]);
  });

  it('рекомендации (getRecommendations): по виду снятого тура — пусто, по виду живого — он', async () => {
    const { getRecommendations } = await import('@/lib/search/tour-recommend');
    const user = 'b1100000-0000-4000-8000-0000000000aa';
    for (const s of STATES) {
      const recs = await getRecommendations(user, 6, activity(s));
      const expected = s === 'live' || s === 'live2' ? [id[s]] : [];
      expect(recs.map((r) => String(r.id)), s).toEqual(expected);
    }
  });

  it('фид для площадок (/api/tours-feed): только живые туры оператора', async () => {
    const { GET } = await import('@/app/api/tours-feed/route');
    const res = await GET(new NextRequest(`http://localhost/api/tours-feed?operator=${OPERATOR.slug}`));
    expect(res.status).toBe(200);
    const body = await res.json() as { tours: { id: string | number }[] };
    expect(body.tours.map((t) => String(t.id)).sort()).toEqual(live());
  });

  // До 30.12 сцена звала набор lib/agents/sdk/tourist-tools, не подключённый ни
  // к одному чату. Теперь — те инструменты, которыми отвечает Кузьмич.
  it('инструменты Кузьмича: подробности, даты и сравнение не видят снятый тур', async () => {
    const { executeKuzmichTool } = await import('@/lib/kuzmich/core');
    for (const h of hidden()) {
      const details = await executeKuzmichTool('get_tour_details', { name: h });
      expect(details, `get_tour_details ${h}`).not.toMatch(/W2PT тур (deleted|inactive|unpublished)/);
      expect(await executeKuzmichTool('get_tour_availability', { tour: h }), `get_tour_availability ${h}`)
        .not.toMatch(/W2PT тур (deleted|inactive|unpublished)/);
    }
    expect(await executeKuzmichTool('get_tour_details', { name: id.live })).toContain('W2PT тур live');

    // Снятые названы «не найден среди активных», а не выброшены молча; одного
    // живого сравнивать не с чем.
    const text = await executeKuzmichTool('compare_tours', { tours: [id.live, id.deleted, id.inactive].join(',') });
    expect(text).toMatch(new RegExp(`^Сравнивать нечего: на витрине из названных остался один тур \\(ID${id.live}\\)`));
    for (const h of [id.deleted, id.inactive]) expect(text).toContain(`Тур по запросу "${h}" не найден среди активных — в сравнение не взят.`);
    expect(text).not.toMatch(/W2PT тур (deleted|inactive)/);
    const two = await executeKuzmichTool('compare_tours', { tours: `${id.live2},${id.unpublished},${id.live}` });
    expect(two).toMatch(new RegExp(`^Сравнение 2 туров[^\\n]*\\n1\\. ID${id.live2} «W2PT тур live2»[^\\n]*\\n2\\. ID${id.live} «W2PT тур live»`));
    expect(two).toContain(`Тур по запросу "${id.unpublished}" не найден среди активных — в сравнение не взят.`);
    expect(two).not.toContain('W2PT тур unpublished');
  });

  it('туры по вопросу и дате в промпте Кузьмича — только витрина, места на названный день, чужое число — словами (ИИ-часть 26.11; 23.12)', async () => {
    // Блок стоит в данных каждого хода Кузьмича: сайт, Telegram, MAX, A2A.
    // Прежний вопроса не читал и называл число мест на датах Ведара.
    // На время сцены чужие места гасятся: блок печатает шесть туров, и решать,
    // кто в нём, должен шлюз, а не число туров в базе.
    const added: string[] = [];
    const silenced = (await pool.query<{ id: string }>(
      `UPDATE tour_availability SET is_cancelled = TRUE
        WHERE date >= CURRENT_DATE AND COALESCE(is_cancelled, FALSE) = FALSE
        RETURNING id::text`,
    )).rows.map((r) => r.id);
    const open = async (tour: string, inDays: number, origin: string | null) => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, slots_origin)
         VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + $2::int, 5, FALSE, $3) RETURNING id::text`,
        [tour, inDays, origin],
      );
      added.push(rows[0].id);
    };
    try {
      for (const s of STATES) await open(id[s], 1, s === 'live2' ? 'platform_capacity' : null);
      await open(id.live, 9, null);
      const { loadTourCatalogEntries } = await import('@/lib/kuzmich/core');
      const { turnToursBlock } = await import('@/lib/kuzmich/turn-tours');
      const { VEDAR_SEATS_TAG } = await import('@/lib/tours/seats-origin');
      const catalog = await loadTourCatalogEntries();
      // Чем блок судит о туре — из тех же полей базы, что строка каталога.
      expect(catalog?.entries.get(id.live)).toMatchObject({ activityType: activity('live'), days: 1 });
      const line = (block: string, s: State) => block.split('\n').find((l) => l.includes(`"W2PT тур ${s}"`)) ?? '';
      const onDates = (l: string) => l.split('НА ЭТИ ДАТЫ:')[1] ?? '';

      const tomorrow = await turnToursBlock('что делать завтра?', catalog?.entries ?? null);
      expect(onDates(line(tomorrow, 'live'))).toContain('свободно 5');
      expect(onDates(line(tomorrow, 'live')).match(/свободно/g)).toHaveLength(1);
      expect(onDates(line(tomorrow, 'live2'))).toContain(VEDAR_SEATS_TAG);
      expect(onDates(line(tomorrow, 'live2'))).not.toMatch(/свободно|\b5\b/);
      for (const s of ['deleted', 'inactive', 'unpublished'] as const) expect(line(tomorrow, s), `в блоке тур «${s}»`).toBe('');

      // Каталог живёт в памяти до трёх минут: тур, снятый за это время, в нём
      // ещё есть, и его id доходит до чтения дат. Шлюз стоит и там (23.12).
      const { loadFreeDatesInWindow } = await import('@/lib/tours/nearest-free-date');
      const { rows: [{ d: day }] } = await pool.query<{ d: string }>(
        `SELECT ((NOW() AT TIME ZONE 'Asia/Kamchatka')::date + 1)::text AS d`,
      );
      const read = await loadFreeDatesInWindow(STATES.map((s) => id[s]), day, day);
      expect(read.state).toBe('ok');
      if (read.state !== 'ok') return;
      const withDates = STATES.filter((s) => (read.byId.get(id[s]) ?? []).length > 0).sort();
      expect(withDates).toEqual(['live', 'live2']);
      const { toursOnStorefront } = await import('@/lib/tours/on-storefront');
      expect([...(await toursOnStorefront(STATES.map((s) => id[s]))) ?? []].sort()).toEqual([id.live, id.live2].sort());

      // Тот же случай целиком: тур снят, а каталог в памяти его ещё держит.
      await pool.query('UPDATE operator_tours SET is_published = FALSE WHERE id = $1', [id.live]);
      try {
        const stale = await turnToursBlock('что делать завтра?', catalog?.entries ?? null);
        expect(line(stale, 'live2')).not.toBe('');
        expect(line(stale, 'live')).toBe('');
      } finally {
        await pool.query('UPDATE operator_tours SET is_published = TRUE WHERE id = $1', [id.live]);
      }

      // Через два дня ни у одного из них выезда нет: в «идут» они не попадают.
      const after = await turnToursBlock('что делать послезавтра?', catalog?.entries ?? null);
      expect(onDates(line(after, 'live'))).toBe('');
    } finally {
      await pool.query(`DELETE FROM tour_availability WHERE id::text = ANY($1::text[])`, [added]);
      await pool.query(`UPDATE tour_availability SET is_cancelled = FALSE WHERE id::text = ANY($1::text[])`, [silenced]);
    }
  });

  it('каталог и его сводка после снятия второго канона: те же два живых тура', async () => {
    const { queryMarketplaceTours, queryCatalogSummary, MarketplaceToursQuerySchema } = await import('@/lib/search/tour-search');
    const r = await queryMarketplaceTours(MarketplaceToursQuerySchema.parse({ limit: 100 }));
    // Запрос с «сопкой» исполняется на настоящей схеме: тип тура — часть условия (01.01.2027).
    expect((await queryMarketplaceTours(MarketplaceToursQuerySchema.parse({ limit: 100, search: 'небывалая сопка' }))).total).toBe(0);
    expect(r.tours.filter((t) => t.operator_id === OPERATOR.id).map((t) => String(t.id)).sort()).toEqual(live());
    const s = await queryCatalogSummary();
    const ours = s.byActivity.filter((b) => b.activity_type.startsWith('w2pt_')).map((b) => b.activity_type).sort();
    expect(ours).toEqual([activity('live'), activity('live2')]);
  });

  it('счётчик туров для посадочных (getPlatformCounts): то же число, что «M» каталога (23.11)', async () => {
    // /for-operators несла «13 туров в каталоге» текстом при 81 живом туре.
    // Счётчик обязан совпадать со сводкой каталога и не считать снятое.
    const { getPlatformCounts } = await import('@/lib/stats/platform-counts');
    const { queryCatalogSummary } = await import('@/lib/search/tour-search');
    const counts = await getPlatformCounts();
    expect(counts.storefrontTours).toBe((await queryCatalogSummary()).total);
    // Правило витрины, записанное здесь независимо от шлюза: из пяти туров
    // сцены на витрине два, и удалённый (флаги true, deleted_at стоит) — нет.
    // Компания на паузе, отклонённая и приостановленная — тоже не на витрине
    // (23.11, «Разберись с Местечком»; список паузы — lib/operators/site-pause).
    const { OPERATOR_SITE_PAUSE_SLUGS } = await import('@/lib/operators/site-pause');
    const { rows } = await pool.query<{ on_gate: string; ours: string }>(
      `SELECT COUNT(*) FILTER (WHERE ot.is_active AND ot.is_published AND ot.deleted_at IS NULL
                                 AND p.is_test IS NOT TRUE
                                 AND COALESCE(p.status, '') NOT IN ('suspended', 'rejected')
                                 AND NOT (COALESCE(p.slug, '') = ANY($2::text[])))::text AS on_gate,
              COUNT(*) FILTER (WHERE ot.operator_id = $1)::text AS ours
         FROM operator_tours ot JOIN partners p ON p.id = ot.operator_id`,
      [OPERATOR.id, [...OPERATOR_SITE_PAUSE_SLUGS]],
    );
    expect(Number(rows[0].ours)).toBe(STATES.length);
    expect(counts.storefrontTours).toBe(Number(rows[0].on_gate));
    expect(counts.routes).toBeGreaterThanOrEqual(0);
  });

  it('каталог Кузьмича и MCP (loadTourCatalog): все туры витрины по правилу 1в, а не первые 40 по цене (29.10)', async () => {
    // До 29.10 запрос резал каталог «LIMIT 40» по цене: MCP get_tours
    // называл «туров всего 40» при 42 на витрине, самых дорогих не было.
    // Чтобы предел точно был превышен, доливаются 41 дорогой тур другого
    // оператора (свой — не трогать: прочие тесты файла считают свои туры).
    const other = '00000000-0000-4000-8000-0000000c4740';
    await pool.query(
      `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
       VALUES ($1, 'Каталог без предела', 'operator', '{}'::jsonb, 'w2pt-catalog-all', TRUE, TRUE, 'active')`, [other],
    );
    // Одним запросом: 41 вставка по одной не укладывалась в 5 с на раннере.
    await pool.query(
      `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                   min_participants, max_participants, duration_hours, is_active, is_published)
       SELECT $1, 'W2PT дорогой ' || i, 'w2pt-expensive-' || i, 'helicopter', 900000 + i, 'per_person', 1, 6, 8, TRUE, TRUE
         FROM generate_series(0, 40) AS i`,
      [other],
    );
    const { publicTourSql } = await import('@/lib/tours/public-visibility');
    const { nearestFreeDateSql } = await import('@/lib/tours/nearest-free-date');
    const { anyDayOpenSql } = await import('@/lib/tours/schedule-kind');
    // Один дорогой тур ведёт календарь со свободной датой: по цене он был бы
    // последним, по правилу 1в (29.10) — первым.
    const pricey = (await pool.query<{ id: string }>(
      `SELECT id::text AS id FROM operator_tours WHERE slug = 'w2pt-expensive-40'`,
    )).rows[0].id;
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled)
       VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + 3, 6, FALSE)`,
      [pricey],
    );
    const storefront = (await pool.query<{ id: string; d: string | null; any: boolean | null; op: string | null }>(
      `SELECT ot.id::text AS id, ${nearestFreeDateSql('ot')} AS d, ${anyDayOpenSql('ot')} AS any,
              ot.operator_id::text AS op
         FROM operator_tours ot WHERE ${publicTourSql('ot')}`,
    )).rows;
    const expected = storefront.map((r) => r.id).sort();
    expect(expected.length).toBeGreaterThan(40);

    // Кэш каталога живёт 3 минуты — часы вперёд, чтобы прочитать базу заново.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 10 * 60 * 1000);
    // Живой контекст подсказки (погода, лента МЧС, новости) ходит в чужие
    // сайты с таймаутом 8 с на ленту: сторож базы не должен зависеть от
    // aif.ru и kamgov.ru. Сеть закрыта — живой контекст честно пуст.
    const net = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('сеть закрыта в pg-стороже'));
    const quiet = [vi.spyOn(console, 'warn').mockImplementation(() => {}), vi.spyOn(console, 'error').mockImplementation(() => {})];
    try {
      const { loadTourCatalog, buildTourContext } = await import('@/lib/kuzmich/core');
      const { orderOffersByCompanyTurns, offerOrderDay, OFFER_ORDER_NOTE_AGENT_TURNS } = await import('@/lib/tours/offer-order');
      const catalog = await loadTourCatalog();
      const inOrder = [...(catalog ?? '').matchAll(/^ID(\d+):/gm)].map((m) => m[1]);
      const ids = [...inOrder].sort();
      expect(ids).toEqual(expected);
      // Порядок — правило 1в: тур с датой первым, остальные — жребий дня; не цена.
      // (Туры миграций со своими календарями тоже стоят впереди — по своим датам.)
      // Внутри каждой ступени — круг компаний, по одному туру от компании (17.11).
      // 41 дорогой тур одной компании иначе занял бы весь хвост каталога подряд.
      const undated = new Set(storefront.filter((r) => r.d == null).map((r) => r.id));
      expect(undated.has(pricey)).toBe(false);
      expect(inOrder.indexOf(pricey)).toBeLessThan(Math.min(...inOrder.filter((x) => undated.has(x)).map((x) => inOrder.indexOf(x))));
      expect(inOrder).toEqual(orderOffersByCompanyTurns(
        storefront,
        (r) => ({ id: r.id, nearestFreeDate: r.d, anyDayOpen: r.any, partnerId: r.op }),
        { day: offerOrderDay() },
      ).map((r) => r.id));
      expect(catalog).toContain(OFFER_ORDER_NOTE_AGENT_TURNS);
      // Черновик/удалённый/выключенный не попали.
      expect(catalog).toContain('"W2PT дорогой 40"');
      for (const h of hidden()) expect(ids).not.toContain(h);

      const { paginateTourText, TOURS_PAGE_SIZE } = await import('@/lib/kuzmich/tour-filter');
      const pages = Math.ceil(expected.length / TOURS_PAGE_SIZE);
      expect(paginateTourText(catalog ?? '', pages)).toContain(`туров всего ${expected.length}. Это последняя.`);

      // Подсказка Кузьмича: 40 туров и названо, сколько всего.
      const ctx = await buildTourContext();
      expect(ctx.match(/^ID\d+:/gm)).toHaveLength(40);
      expect(ctx).toContain(`(Здесь 40 туров из ${expected.length} — первые по порядку витрины (правило в шапке).`);
      expect(ctx).not.toContain('первые по цене');
    } finally {
      vi.useRealTimers();
      net.mockRestore();
      for (const q of quiet) q.mockRestore();
      // Дата — только для этого сценария: дальше файл судит «ближайший выезд» витрины.
      await pool.query(`DELETE FROM tour_availability WHERE operator_tour_id = $1::bigint`, [pricey]);
    }
  }, 30_000);

  it('каталог сайта (queryMarketplaceTours): порядок — правило 1в кругом компаний на тех же строках (#3988), цена — ничья правилом, ?sort=recent — как по умолчанию (29.10)', async () => {
    const { queryMarketplaceTours, MarketplaceToursQuerySchema } = await import('@/lib/search/tour-search');
    const { publicTourSql } = await import('@/lib/tours/public-visibility');
    const { nearestFreeDateSql } = await import('@/lib/tours/nearest-free-date');
    const { anyDayOpenSql } = await import('@/lib/tours/schedule-kind');
    const { orderOffersByCompanyTurns, compareTourOffers, offerOrderDay } = await import('@/lib/tours/offer-order');
    // Одному из туров без даты — свободная дата: по правилу он встаёт впереди.
    const dated = (await pool.query<{ id: string }>(`SELECT id::text AS id FROM operator_tours WHERE slug = 'w2pt-expensive-7'`)).rows[0].id;
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled)
       VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + 2, 6, FALSE)`, [dated],
    );
    try {
      const storefront = (await pool.query<{ id: string; d: string | null; price: string | null; a: boolean | null; op: string }>(
        `SELECT ot.id::text AS id, ${nearestFreeDateSql('ot')} AS d, ot.base_price::text AS price,
                ${anyDayOpenSql('ot')} AS a, p.id::text AS op
           FROM operator_tours ot JOIN partners p ON ot.operator_id = p.id
          WHERE ${publicTourSql('ot')}`,
      )).rows;
      const day = offerOrderDay();
      const listAll = async (sort: string) => {
        const out: string[] = [];
        let total = 0;
        for (let offset = 0; ; offset += 100) {
          const r = await queryMarketplaceTours(MarketplaceToursQuerySchema.parse({ sort, limit: 100, offset }));
          total = r.total;
          out.push(...r.tours.map((t) => String(t.id)));
          if (r.tours.length < 100) break;
        }
        return { out, total };
      };

      const rec = await listAll('recommended');
      expect(rec.total).toBe(storefront.length);
      expect(rec.out).toEqual(orderOffersByCompanyTurns(storefront, (r) => ({ id: r.id, nearestFreeDate: r.d, anyDayOpen: r.a, partnerId: r.op }), { day }).map((r) => r.id));
      expect(rec.out.indexOf(dated)).toBeLessThan(rec.out.indexOf(storefront.find((r) => r.d == null)!.id));

      expect((await listAll('recent')).out).toEqual(rec.out);

      const rule = compareTourOffers(day);
      const byPrice = [...storefront].sort((a, b) => {
        const pa = a.price == null ? null : Number(a.price);
        const pb = b.price == null ? null : Number(b.price);
        if ((pa === null) !== (pb === null)) return pa === null ? 1 : -1;
        if (pa !== null && pb !== null && pa !== pb) return pa - pb;
        return rule({ id: a.id, nearestFreeDate: a.d, anyDayOpen: a.a }, { id: b.id, nearestFreeDate: b.d, anyDayOpen: b.a });
      }).map((r) => r.id);
      expect((await listAll('price_asc')).out).toEqual(byPrice);
    } finally {
      await pool.query(`DELETE FROM tour_availability WHERE operator_tour_id = $1::bigint`, [dated]);
    }
  });

  // ── Правило 1в (слово владельца 29.10): ближайшая свободная дата ─────────
  // Одно условие на все витрины (lib/tours/nearest-free-date). По нему строится
  // порядок, поэтому каждая граница судится здесь, на схеме прода.

  it('«в любой день сезона» (1457, #3476): SQL-правило и его двойник в TypeScript отвечают одинаково; CHECK держит признак', async () => {
    const op = '00000000-0000-4000-8000-0000000c4755';
    await pool.query(
      `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
       VALUES ($1, 'Любой день', 'operator', '{}'::jsonb, 'w2pt-any-day', TRUE, TRUE, 'active')`, [op],
    );
    // [метка, schedule_kind, сезон от, сезон до (смещения от сегодня по Камчатке), тип длительности, дней, часов]
    const cases: Array<[string, string | null, number | null, number | null, string | null, number | null, number]> = [
      ['идёт сезон', 'any_day', -10, 30, null, null, 8],
      ['сезон впереди', 'any_day', 60, 120, null, null, 8],
      ['последний день сезона сегодня', 'any_day', -10, 0, null, null, 8],
      ['сезон кончился', 'any_day', -60, -1, null, null, 8],
      ['многодневный не успевает', 'any_day', -10, 2, 'multi_day', 4, 8],
      ['многодневный успевает', 'any_day', -10, 3, 'multi_day', 4, 8],
      ['длиннее суток не успевает', 'any_day', -10, 1, null, null, 50],
      ['сезон короче тура', 'any_day', 10, 11, 'multi_day', 5, 8],
      // Длина — правилом брони (tourDurationDays), ревью #3498: дни считаются
      // при любом типе, часы — от суток.
      ['тип day с пятью днями не успевает', 'any_day', -10, 3, 'day', 5, 8],
      ['тип day с пятью днями успевает', 'any_day', -10, 4, 'day', 5, 8],
      ['многодневный в один день по 30 часам не успевает', 'any_day', -10, 0, 'multi_day', 1, 30],
      ['сезон не записан', 'any_day', null, null, null, null, 8],
      ['свои даты', 'departures', -10, 30, null, null, 8],
      ['не указано', null, -10, 30, null, null, 8],
    ];
    const ids: string[] = [];
    for (const [label, kind, from, to, durType, days, hours] of cases) {
      ids.push((await pool.query<{ id: string }>(
        `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                     min_participants, max_participants, duration_hours, duration_type, multi_day_count,
                                     season_start, season_end, schedule_kind, is_active, is_published)
         VALUES ($1, $2, $3, 'any_day_probe', 1000, 'per_person', 1, 4, $4, $5, $6,
                 CASE WHEN $7::int IS NULL THEN NULL ELSE (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + $7::int END,
                 CASE WHEN $8::int IS NULL THEN NULL ELSE (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + $8::int END,
                 $9, TRUE, TRUE) RETURNING id::text`,
        [op, `W2PT ${label}`, `w2pt-any-day-${ids.length}`, hours, durType, days, from, to, kind],
      )).rows[0].id);
    }
    const { anyDayOpenSql, anyDayOpen } = await import('@/lib/tours/schedule-kind');
    const today = (await pool.query<{ d: string }>(`SELECT ((NOW() AT TIME ZONE 'Asia/Kamchatka')::date)::text AS d`)).rows[0].d;
    const rows = (await pool.query<{
      id: string; open: boolean; schedule_kind: string | null; season_start: string | null; season_end: string | null;
      duration_type: string | null; multi_day_count: number | null; duration_hours: string | null;
    }>(
      `SELECT ot.id::text AS id, ${anyDayOpenSql('ot')} AS open, ot.schedule_kind,
              ot.season_start::text AS season_start, ot.season_end::text AS season_end,
              ot.duration_type, ot.multi_day_count, ot.duration_hours::text AS duration_hours
         FROM operator_tours ot WHERE ot.id = ANY($1::bigint[])`, [ids],
    )).rows;
    const byId = new Map(rows.map((r) => [r.id, r]));
    const got = cases.map(([label], i) => {
      const r = byId.get(ids[i])!;
      const ts = anyDayOpen({ ...r, duration_hours: r.duration_hours == null ? null : Number(r.duration_hours) }, today);
      return [label, r.open === true, ts];
    });
    // SQL и TypeScript согласны на каждом случае.
    for (const [label, sql, ts] of got) expect(ts, String(label)).toBe(sql);
    expect(got.filter(([, sql]) => sql).map(([label]) => label)).toEqual([
      'идёт сезон', 'сезон впереди', 'последний день сезона сегодня', 'многодневный успевает',
      'тип day с пятью днями успевает',
    ]);
    await expect(pool.query(`UPDATE operator_tours SET schedule_kind = 'weekly' WHERE id = $1`, [ids[0]]))
      .rejects.toMatchObject({ code: '23514' });
  });

  it('«в любой день сезона» не ведёт календарь (#3476 шаг 2): строка-исключение не делает тур «только по датам»', async () => {
    const op = '00000000-0000-4000-8000-0000000c4756';
    await pool.query(
      `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
       VALUES ($1, 'Календарь любого дня', 'operator', '{}'::jsonb, 'w2pt-any-day-keeps', TRUE, TRUE, 'active')`, [op],
    );
    const mk = async (kind: string | null) => (await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                   min_participants, max_participants, duration_hours, schedule_kind, is_active, is_published)
       VALUES ($1, $2, $3, 'keeps_probe', 1000, 'per_person', 1, 4, 8, $4, TRUE, TRUE) RETURNING id::text`,
      [op, `W2PT keeps ${kind ?? 'null'}`, `w2pt-keeps-${kind ?? 'null'}`, kind],
    )).rows[0].id;
    const anyDay = await mk('any_day');
    const departures = await mk('departures');
    const unknown = await mk(null);
    for (const t of [anyDay, departures, unknown]) {
      await pool.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots)
         VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + 5, 4)`, [t],
      );
    }
    const { keepsScheduleSql } = await import('@/lib/tours/schedule');
    const keeps = async (id: string) => (await pool.query<{ has: boolean }>(`SELECT ${keepsScheduleSql('$1')} AS has`, [id])).rows[0].has;
    expect(await keeps(anyDay)).toBe(false);
    expect(await keeps(departures)).toBe(true);
    expect(await keeps(unknown)).toBe(true);
    // По колонке тура в запросе витрины — то же.
    const rows = (await pool.query<{ id: string; has: boolean }>(
      `SELECT ot.id::text AS id, ${keepsScheduleSql('ot.id')} AS has FROM operator_tours ot WHERE ot.id = ANY($1::bigint[])`,
      [[anyDay, departures]],
    )).rows;
    expect(Object.fromEntries(rows.map((r) => [r.id, r.has]))).toEqual({ [anyDay]: false, [departures]: true });
  });

  it('закрытые оператором дни (#3476 шаг 3): только is_cancelled, не удалённые, в окне дат', async () => {
    const op = '00000000-0000-4000-8000-0000000c4757';
    await pool.query(
      `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
       VALUES ($1, 'Закрытые дни', 'operator', '{}'::jsonb, 'w2pt-closed-days', TRUE, TRUE, 'active')`, [op],
    );
    const tour = (await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                   min_participants, max_participants, duration_hours, schedule_kind, is_active, is_published)
       VALUES ($1, 'W2PT закрытые дни', 'w2pt-closed-days-tour', 'closed_probe', 1000, 'per_person', 1, 4, 8, 'any_day', TRUE, TRUE)
       RETURNING id::text`, [op],
    )).rows[0].id;
    const row = (date: string, cancelled: boolean, deleted = false) => pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, deleted_at)
       VALUES ($1, $2::date, 4, $3, CASE WHEN $4 THEN NOW() ELSE NULL END)`, [tour, date, cancelled, deleted],
    );
    await row('2099-08-02', true);          // закрыт
    await row('2099-08-03', false);         // открыт — не закрытый день
    await row('2099-08-04', true, true);    // закрыт, но строка удалена
    await row('2099-08-20', true);          // закрыт, вне окна
    const { loadClosedDays } = await import('@/lib/tours/closed-days');
    expect([...(await loadClosedDays(tour, '2099-08-01', '2099-08-10'))!]).toEqual(['2099-08-02']);
    expect([...(await loadClosedDays(tour, '2099-08-01', '2099-08-31'))!]).toEqual(['2099-08-02', '2099-08-20']);
  });

  it('ближайшая свободная дата: вчера по Камчатке, отменённая, удалённая, занятая и за год — не даты', async () => {
    const other = '00000000-0000-4000-8000-0000000c4741';
    await pool.query(
      `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
       VALUES ($1, 'Ближайшая дата', 'operator', '{}'::jsonb, 'w2pt-nearest', TRUE, TRUE, 'active')`, [other],
    );
    const mk = async (slug: string): Promise<string> => (await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                   min_participants, max_participants, duration_hours, is_active, is_published)
       VALUES ($1, $2, $3, 'nfd_probe', 1000, 'per_person', 1, 4, 8, TRUE, TRUE) RETURNING id::text`,
      [other, `W2PT ближайшая ${slug}`, `w2pt-nearest-${slug}`],
    )).rows[0].id;
    const slot = (tour: string, offset: number, extra: { cancelled?: boolean; deleted?: boolean; slots?: number } = {}) => pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, deleted_at)
       VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + $2::int, $3, $4, CASE WHEN $5 THEN NOW() ELSE NULL END)`,
      [tour, offset, extra.slots ?? 10, extra.cancelled ?? false, extra.deleted ?? false],
    );
    const day = async (offset: number) => (await pool.query<{ d: string }>(
      `SELECT ((NOW() AT TIME ZONE 'Asia/Kamchatka')::date + $1::int)::text AS d`, [offset],
    )).rows[0].d;

    // A: всё мимо, кроме +5. Вместимость — меньшее из слотов (10) и max_participants (4):
    // бронь на 4 человека занимает +3 целиком, хотя слотов там 10.
    const a = await mk('a');
    await slot(a, -1);
    await slot(a, 1, { cancelled: true });
    await slot(a, 2, { deleted: true });
    await slot(a, 3);
    await pool.query(
      `INSERT INTO operator_bookings (operator_tour_id, booking_date, end_date, participants, booking_status)
       VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + 3, NULL, 4, 'new')`, [a],
    );
    await slot(a, 5);
    // B: единственная дата — через 13 месяцев, за горизонтом года.
    const b = await mk('b');
    await slot(b, 400);
    // C: календаря нет вовсе — «даты по заявке», свободной даты нет.
    const c = await mk('c');
    // D: сегодня по Камчатке — уже дата, а с 18:00 не предлагается.
    const d = await mk('d');
    await slot(d, 0);

    const { nearestFreeDateSql, loadNearestFreeDates } = await import('@/lib/tours/nearest-free-date');
    const rows = (await pool.query<{ id: string; d: string | null }>(
      `SELECT ot.id::text AS id, ${nearestFreeDateSql('ot')} AS d FROM operator_tours ot WHERE ot.id = ANY($1::bigint[])`,
      [[a, b, c, d]],
    )).rows;
    const got = Object.fromEntries(rows.map((r) => [r.id, r.d]));
    expect(got[a]).toBe(await day(5));
    expect(got[b]).toBeNull();
    expect(got[c]).toBeNull();
    const { firstOfferDay } = await import('@/lib/dates/first-offer-day');
    const evening = firstOfferDay() > await day(0);
    expect(got[d]).toBe(evening ? null : await day(0));

    // Дни поездки в каталоге (01.01.2027): та же занятость, одним запросом на витрину.
    const { loadToursForTrip } = await import('@/lib/tours/trip-dates');
    const trip = async (from: number, to: number) => {
      const r = await loadToursForTrip({ from: await day(from), to: await day(to) });
      if (r.state !== 'ok') throw new Error('туры на дни поездки не прочитаны');
      return r.tours;
    };
    const wide = await trip(1, 9);
    expect(wide[a]).toBe(await day(5));          // +1 отменена, +2 удалена, +3 занята
    expect(b in wide).toBe(false);               // календарь есть, дат в эти дни нет
    expect(wide[c]).toBeNull();                  // календаря нет — дату подтвердит оператор
    expect(a in await trip(1, 3)).toBe(false);
    expect(wide[id.live]).toBeNull();
    for (const gone of hidden()) expect(gone in wide).toBe(false);

    // Каталог сайта судит «даты есть» тем же условием.
    const { hasAvailabilitySql } = await import('@/lib/search/tour-search');
    const has = (await pool.query<{ id: string; h: boolean }>(
      `SELECT ot.id::text AS id, ${hasAvailabilitySql()} AS h FROM operator_tours ot WHERE ot.id = ANY($1::bigint[])`,
      [[a, b, c, d]],
    )).rows;
    expect(Object.fromEntries(has.map((r) => [r.id, r.h]))).toEqual({ [a]: true, [b]: false, [c]: false, [d]: !evening });

    // Батч — одним запросом; каждому id ответ, неизвестному — null.
    const { pool: appPool } = await import('@/lib/db-pool');
    const spy = vi.spyOn(appPool, 'query');
    try {
      const r = await loadNearestFreeDates([a, b, c, '999999999']);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(r.state).toBe('ok');
      if (r.state === 'ok') {
        expect(r.byId.get(a)).toBe(await day(5));
        expect(r.byId.get(b)).toBeNull();
        expect(r.byId.get(c)).toBeNull();
        expect(r.byId.get('999999999')).toBeNull();
        // Места на ту же дату — потолком max_participants (4), не слотами (10);
        // нет даты — нет и мест (ревью 29.10: карточка маршрута).
        expect(r.seatsById.get(a)).toBe(4);
        expect(r.seatsById.get(b)).toBeNull();
        expect(r.seatsById.get(c)).toBeNull();
      }

      // get_tour_availability на той же сцене (ловушка MCP 29.10,
      // availability-nearest): пустое окно у тура с расписанием называет
      // ближайшую свободную дату тем же движком, что гейт брони, — а не
      // «другой тур», когда «Ближайшая дата» каталога у тура есть.
      const { getTourAvailabilityForKuzmich, yearAhead } = await import('@/lib/kuzmich/tour-availability-tool');
      const { parseAvailabilityText } = await import('@/lib/quality/channel-parity');
      const today = await day(0);
      // Горизонт JS — тот же день, что INTERVAL '1 year' на сервере.
      const horizon = (await pool.query<{ h: string }>(
        `SELECT ((NOW() AT TIME ZONE 'Asia/Kamchatka')::date + INTERVAL '1 year')::date::text AS h`,
      )).rows[0].h;
      expect(yearAhead(today)).toBe(horizon);
      const fmt = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}${iso.slice(0, 4) === today.slice(0, 4) ? '' : `.${iso.slice(0, 4)}`}`;
      const d5 = await day(5);

      // A, окно [0, +2] (вечером — [+1, +3]) пусто: после окна +3 занята, +5 свободна — 4 места
      // (потолок max_participants, а не 10 слотов).
      const nearA = await getTourAvailabilityForKuzmich({ tour: a, days: '3' });
      expect(nearA).toContain(`свободных мест с ${fmt(await day(evening ? 1 : 0))} по ${fmt(await day(evening ? 3 : 2))} нет`);
      expect(nearA).toContain(`Ближайшая свободная дата после этого окна — ${fmt(d5)}, свободно 4`);
      expect(nearA).toContain(`date_from=${d5}`);
      expect(nearA).not.toContain(`— ${fmt(await day(3))},`);
      expect(nearA).not.toMatch(/другой тур/);
      // Сверка каналов читает этот ответ как «мест нет», без дат окна.
      expect(parseAvailabilityText(nearA)).toMatchObject({ dates: [], none_free: true });

      // A, окно [+6, +8]: +5 раньше окна названа, «другой тур» не советуется.
      const lateA = await getTourAvailabilityForKuzmich({ tour: a, date_from: await day(6), days: '3' });
      expect(lateA).toContain(`Раньше этого окна есть свободная дата — ${fmt(d5)}, свободно 4`);
      expect(lateA).toContain(`После этого окна до ${fmt(horizon)} свободных дат нет`);
      expect(lateA).not.toMatch(/другой тур/);

      // A на пятерых: на +5 четыре места — не дата для этой группы.
      const groupA = await getTourAvailabilityForKuzmich({ tour: a, days: '3', people: '5' });
      expect(groupA).toContain(`После этого окна до ${fmt(horizon)} свободных дат на 5 чел. нет`);
      expect(groupA).not.toContain(fmt(d5));
      // Группа (5) больше потолка тура (4): гейт заявки отправит её оператору
      // запросом на всю группу (слово владельца 08.11, shortDateOutcome) —
      // «предложи другой тур» было бы неправдой о том, что сделает заявка (ревью #4193).
      expect(groupA).toContain('Группе на 5 чел. create_booking_request не откажет из-за мест на дату этого окна: заявка идёт оператору запросом на всю группу');
      expect(groupA).not.toMatch(/предложи другой тур/);

      // B: единственная дата за горизонтом — «до горизонта нет», не «вовсе».
      const farB = await getTourAvailabilityForKuzmich({ tour: b, days: '3' });
      expect(farB).toContain(`После этого окна до ${fmt(horizon)} свободных дат нет`);
      expect(farB).not.toMatch(/вовсе/);
      expect(farB).not.toContain(fmt(await day(400)));

      // C без календаря и без записанного сезона — «по заявке», числа мест
      // нет, и дни окна не названы свободными датами сезона (#3487, п.6).
      const onRequest = await getTourAvailabilityForKuzmich({ tour: c });
      expect(onRequest).toContain('расписания в системе нет');
      expect(onRequest).toContain('Это не свободные даты сезона');
      expect(onRequest).toContain('можно отправить заявку оператору');
      expect(onRequest).not.toContain('оператор собирает группу под запрос');
      expect(onRequest).not.toMatch(/свободно \d/);
    } finally {
      spy.mockRestore();
      // Сцена своя и уходит с витрины: следующие сценарии файла считают
      // ближайший выезд и подборки по всей витрине.
      await pool.query(`UPDATE operator_tours SET deleted_at = NOW() WHERE operator_id = $1`, [other]);
    }
  }, 30_000);

  it('число мест назвал Ведар (1543, план броней 0.8): даты, каталог и сравнение — пометка без числа', async () => {
    const other = '00000000-0000-4000-8000-0000000c4743';
    await pool.query(
      `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
       VALUES ($1, 'Места Ведара', 'operator', '{}'::jsonb, 'w2pt-vedar-seats', TRUE, TRUE, 'active')`, [other],
    );
    const tour = (await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                   min_participants, max_participants, duration_hours, is_active, is_published)
       VALUES ($1, 'W2PT места Ведара', 'w2pt-vedar-seats', 'vseats_probe', 1000, 'per_person', 1, 6, 8, TRUE, TRUE)
       RETURNING id::text`, [other],
    )).rows[0].id;
    const day = async (offset: number) => (await pool.query<{ d: string }>(
      `SELECT ((NOW() AT TIME ZONE 'Asia/Kamchatka')::date + $1::int)::text AS d`, [offset],
    )).rows[0].d;
    // +2 — дата с меткой (места по вместимости тура), +4 — дата оператора.
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, slots_origin)
       VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + 2, 6, FALSE, 'platform_capacity'),
              ($1, (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + 4, 5, FALSE, NULL)`,
      [tour],
    );
    const [today, d2, d4] = [await day(0), await day(2), await day(4)];
    const { VEDAR_SEATS_AGENT_NOTE, VEDAR_SEATS_CATALOG_WORDS, VEDAR_SEATS_TAG } = await import('@/lib/tours/seats-origin');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 20 * 60 * 1000);
    const net = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('сеть закрыта в pg-стороже'));
    const quiet = [vi.spyOn(console, 'warn').mockImplementation(() => {}), vi.spyOn(console, 'error').mockImplementation(() => {})];
    try {
      // Движок занятости: метка — из той же строки даты.
      const { fetchAvailabilityForTour, createPlannerCache } = await import('@/lib/planner');
      const slots = await fetchAvailabilityForTour(tour, today, await day(10), createPlannerCache());
      expect(slots.map((s) => [s.date, s.remaining, s.vedarSeats])).toEqual([[d2, 6, true], [d4, 5, false]]);

      // get_tour_availability: пометка вместо числа, объяснение одно.
      const { getTourAvailabilityForKuzmich, nearestSlotFor } = await import('@/lib/kuzmich/tour-availability-tool');
      const out = await getTourAvailabilityForKuzmich({ tour, date_from: today, days: '7' });
      const lineOf = (iso: string) => out.split('\n').find((l) => l.includes(`(${iso})`)) ?? '';
      expect(lineOf(d2)).toContain(`: ${VEDAR_SEATS_TAG},`);
      expect(lineOf(d2)).not.toContain('свободно');
      expect(lineOf(d4)).toContain(': свободно 5,');
      expect(out.split('\n').filter((l) => l === VEDAR_SEATS_AGENT_NOTE)).toHaveLength(1);

      // compare_tours: дата на группу несёт метку.
      expect(await nearestSlotFor(Number(tour), 2, today)).toEqual({ state: 'found', date: d2, remaining: 6, vedar: true });

      // Каталог get_tours и Кузьмича: ближайшая дата — с меткой, «Мест:» без числа.
      const { loadTourCatalog } = await import('@/lib/kuzmich/core');
      const catalog = await loadTourCatalog();
      const row = (catalog ?? '').split('\n').find((l) => l.startsWith(`ID${tour}:`)) ?? '';
      expect(row).toContain(` | Мест: ${VEDAR_SEATS_CATALOG_WORDS}`);
      expect(row).not.toMatch(/Мест: \d/);
    } finally {
      vi.useRealTimers();
      net.mockRestore();
      for (const q of quiet) q.mockRestore();
      await pool.query(`DELETE FROM tour_availability WHERE operator_tour_id = $1::bigint`, [tour]);
      await pool.query(`UPDATE operator_tours SET is_published = FALSE WHERE id = $1::bigint`, [tour]);
    }
  }, 30_000);

  it('число мест назвал Ведар (1543, план броней 0.8): витрины и публичные API — без числа, на дате оператора — с числом', async () => {
    const other = '00000000-0000-4000-8000-0000000c4744';
    await pool.query(
      `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
       VALUES ($1, 'Витрина мест Ведара', 'operator', '{}'::jsonb, 'w2pt-vedar-store', TRUE, TRUE, 'active')`, [other],
    );
    const tour = (await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                   min_participants, max_participants, duration_hours, is_active, is_published)
       VALUES ($1, 'W2PT витрина мест Ведара', 'w2pt-vedar-store', 'vseats_store', 1000, 'per_person', 1, 6, 8, TRUE, TRUE)
       RETURNING id::text`, [other],
    )).rows[0].id;
    const day = async (offset: number) => (await pool.query<{ d: string }>(
      `SELECT ((NOW() AT TIME ZONE 'Asia/Kamchatka')::date + $1::int)::text AS d`, [offset],
    )).rows[0].d;
    // +2 — дата с меткой (6 мест — вместимость тура), +4 — дата оператора (5 мест).
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, slots_origin)
       VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + 2, 6, FALSE, 'platform_capacity'),
              ($1, (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + 4, 5, FALSE, NULL)`,
      [tour],
    );
    const [d2, d4] = [await day(2), await day(4)];
    const { VEDAR_SEATS_DATE_TEXT, VEDAR_SEATS_SHORT_TEXT, VEDAR_SEATS_TAG, VEDAR_SEATS_TOURIST_NOTE } = await import('@/lib/tours/seats-origin');
    const net = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('сеть закрыта в pg-стороже'));
    const quiet = [vi.spyOn(console, 'warn').mockImplementation(() => {}), vi.spyOn(console, 'error').mockImplementation(() => {})];
    let hidden: string[] = [];
    try {
      // Ближайшая свободная дата (карточка маршрута): дата и число для сервера, метка рядом.
      const { loadNearestFreeDates, loadFreeDates, loadFreeDatesNear } = await import('@/lib/tours/nearest-free-date');
      const nearest = await loadNearestFreeDates([tour]);
      expect(nearest.state).toBe('ok');
      if (nearest.state === 'ok') {
        expect([nearest.byId.get(tour), nearest.seatsById.get(tour), nearest.vedarById.get(tour)]).toEqual([d2, 6, true]);
      }

      // «Изменить дату» в чате и даты рядом после отказа: метка у каждой даты.
      const free = await loadFreeDates(Number(tour), 1, 5);
      expect(free.state === 'ok' ? free.dates.map((d) => ({ date: d.date, free: d.free, vedar: d.vedar })) : null)
        .toEqual([{ date: d2, free: 6, vedar: true }, { date: d4, free: 5, vedar: false }]);
      const near = await loadFreeDatesNear(Number(tour), 1, d4, [], 5);
      expect(near.state === 'ok' ? near.dates.map((d) => [d.date, d.vedar]) : null).toEqual([[d2, true], [d4, false]]);

      // Даты Ведара для формы заявки (карточка маршрута, панель дня): только дата с меткой.
      const { loadVedarOpenDates } = await import('@/lib/tours/tour-slots');
      const vd = await loadVedarOpenDates([tour, '999999999']);
      expect(vd.state).toBe('ok');
      if (vd.state === 'ok') {
        expect(vd.byId.get(tour)).toEqual([d2]);
        expect(vd.byId.get('999999999')).toEqual([]);
      }
      // Дата Ведара без мест (всё держат) выбрать нельзя — в списке её нет; места освободились — есть.
      await pool.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, slots_origin)
         VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + 6, 2, FALSE, 'platform_capacity')`, [tour],
      );
      const d6 = await day(6);
      await pool.query(
        `INSERT INTO tour_seat_holds (operator_id, tour_id, hold_date, seats, subject_kind, subject_id, via)
         VALUES ($3::uuid, $1::bigint, $2::date, 2, 'manual', 'pg-vedar-store-full', 'site')`, [tour, d6, other],
      );
      const full = await loadVedarOpenDates([tour]);
      expect(full.state === 'ok' ? full.byId.get(tour) : null).toEqual([d2]);
      await pool.query(`DELETE FROM tour_seat_holds WHERE tour_id = $1::bigint`, [tour]);
      const freed = await loadVedarOpenDates([tour]);
      expect(freed.state === 'ok' ? freed.byId.get(tour) : null).toEqual([d2, d6]);
      await pool.query(`DELETE FROM tour_availability WHERE operator_tour_id = $1::bigint AND date = $2::date`, [tour, d6]);

      // Календарь /calendar: месяц и день.
      const month = await import('@/app/api/availability/route');
      const monthDay = async (d: string) => {
        const res = await month.GET(new NextRequest(`http://localhost/api/availability?month=${d.slice(0, 7)}&activity=vseats_store`));
        const body = await res.json() as { days: Array<{ date: string; freeSlots: number | null }> };
        expect(res.status, JSON.stringify(body)).toBe(200);
        const found = body.days.find((x) => x.date === d);
        if (found) expect(found).not.toHaveProperty('freeSlots');
        return found ? found.date : undefined;
      };
      expect(await monthDay(d2)).toBe(d2);
      expect(await monthDay(d4)).toBe(d4);
      const dayRoute = await import('@/app/api/availability/day/route');
      const dayTour = async (d: string) => {
        const res = await dayRoute.GET(new NextRequest(`http://localhost/api/availability/day?date=${d}&activity=vseats_store`));
        const body = await res.json() as { tours: Array<Record<string, unknown>> };
        expect(res.status, JSON.stringify(body)).toBe(200);
        return body.tours.find((t) => String(t.tourId) === tour);
      };
      expect(await dayTour(d2)).toMatchObject({ availabilityLevel: null, vedarSeats: { tag: VEDAR_SEATS_TAG, dateNote: VEDAR_SEATS_DATE_TEXT } });
      for (const k of ['availableSlots','bookedSlots','freeSlots','maxParticipants','minParticipants']) expect(await dayTour(d2)).not.toHaveProperty(k);
      expect(await dayTour(d4)).toMatchObject({ availabilityLevel: 'many', vedarSeats: null });
      for (const k of ['availableSlots','bookedSlots','freeSlots','maxParticipants','minParticipants']) expect(await dayTour(d4)).not.toHaveProperty(k);
      // Форма заявки: в ней дату можно сменить, и дата Ведара тура приходит и в день оператора.
      expect((await dayTour(d2))!.bookingVedarSeats).toEqual({ dateNote: VEDAR_SEATS_DATE_TEXT, dates: [d2] });
      expect((await dayTour(d4))!.bookingVedarSeats).toEqual({ dateNote: VEDAR_SEATS_DATE_TEXT, dates: [d2] });

      // /api/tours/[id]/availability: на дате с меткой «max - занято» равно числу Ведара — его нет.
      const avail = await import('@/app/api/tours/[id]/availability/route');
      const ares = await avail.GET(new NextRequest(`http://localhost/api/tours/${tour}/availability?startDate=${d2}&endDate=${d4}`), { params: Promise.resolve({ id: tour }) });
      const abody = await ares.json() as { data: { availability: Array<{ date: string; spotsLeft: number | null; seatsNote?: string }> } };
      expect(ares.status, JSON.stringify(abody)).toBe(200);
      const at = new Map(abody.data.availability.map((a) => [a.date, a]));
      expect(at.get(d2)).toMatchObject({ seatsNote: VEDAR_SEATS_TAG });
      expect(at.get(d2)).not.toHaveProperty('spotsLeft');
      expect(at.get(d4)).toBeDefined();
      expect(at.get(d4)).not.toHaveProperty('spotsLeft');
      expect(at.get(d4)!.seatsNote).toBeUndefined();

      // Поиск туров агента-партнёра.
      const find = await import('@/app/api/agent/find-tours/route');
      const fres = await find.GET(new NextRequest(`http://localhost/api/agent/find-tours?date_from=${d2}&date_to=${d4}&activity_type=vseats_store`));
      const fbody = await fres.json() as { data: Array<Record<string, unknown>>; meta: Record<string, unknown> };
      expect(fres.status, JSON.stringify(fbody)).toBe(200);
      const rowOn = (d: string) => fbody.data.find((r) => r.available_date === d);
      expect(rowOn(d2)).toMatchObject({ available_spots: null, seats_note: VEDAR_SEATS_TAG });
      expect(rowOn(d4)).toMatchObject({ available_spots: 5 });
      expect(fbody.meta.seats_note_explain).toBe(VEDAR_SEATS_TOURIST_NOTE);

      // Гейт брони: метка читается той же строкой дня; на ней отказ без числа.
      const { readTourDays, assertDaysOpen, ReserveError } = await import('@/lib/bookings/reserve');
      const [gd2] = await readTourDays(pool, tour, d2, d2);
      const [gd4] = await readTourDays(pool, tour, d4, d4);
      expect([gd2!.slots_origin, gd4!.slots_origin]).toEqual(['platform_capacity', null]);
      const refusal = (d: typeof gd2, n: number) => {
        try { assertDaysOpen([d!], { participants: n, maxParticipants: 6, durationDays: 1 }); return null; } catch (e) { return e instanceof ReserveError ? e.message : String(e); }
      };
      expect(refusal(gd2, 7)).toMatch(/^Превышено максимальное число участников/);
      // Оператор поднял предел группы до 10, дата осталась с меткой и 6 местами:
      // потолок — число Ведара, и отказ его не называет.
      let raised = '';
      try { assertDaysOpen([gd2!], { participants: 8, maxParticipants: 10, durationDays: 1 }); } catch (e) { raised = e instanceof ReserveError ? `${e.code}: ${e.message}` : String(e); }
      expect(raised).toBe(`MAX_EXCEEDED: Недостаточно мест на эту дату. ${VEDAR_SEATS_SHORT_TEXT}`);
      await pool.query(
        `INSERT INTO tour_seat_holds (operator_id, tour_id, hold_date, seats, subject_kind, subject_id, via)
         VALUES ($3::uuid, $1::bigint, $2::date, 3, 'manual', 'pg-vedar-store', 'site')`, [tour, d2, other],
      );
      const [held] = await readTourDays(pool, tour, d2, d2);
      expect(refusal(held, 4)).toBe(`Недостаточно мест на эту дату. ${VEDAR_SEATS_SHORT_TEXT}`);
      expect(refusal(held, 3)).toBeNull();
      await pool.query(`DELETE FROM tour_seat_holds WHERE tour_id = $1::bigint`, [tour]);

      // Плашка «ближайший выезд»: чужие даты до d2 на время вопроса сняты (как в сцене календаря).
      hidden = (await pool.query<{ id: string }>(
        `UPDATE tour_availability ta SET deleted_at = NOW()
          WHERE ta.operator_tour_id <> $1::bigint AND ta.deleted_at IS NULL AND ta.date <= $2::date
        RETURNING ta.id::text`,
        [tour, d2],
      )).rows.map((r) => r.id);
      const now = await import('@/app/api/public/now/route');
      const nbody = await (await now.GET()).json() as { data: { nextDeparture: { tourName: string; slots: number | null; seatsNote?: string } | null } };
      expect(nbody.data.nextDeparture).toMatchObject({ tourName: 'W2PT витрина мест Ведара', slots: null, seatsNote: VEDAR_SEATS_TAG });
    } finally {
      net.mockRestore();
      for (const q of quiet) q.mockRestore();
      if (hidden.length > 0) await pool.query(`UPDATE tour_availability SET deleted_at = NULL WHERE id::text = ANY($1::text[])`, [hidden]);
      await pool.query(`DELETE FROM tour_seat_holds WHERE tour_id = $1::bigint`, [tour]);
      await pool.query(`DELETE FROM tour_availability WHERE operator_tour_id = $1::bigint`, [tour]);
      await pool.query(`UPDATE operator_tours SET is_published = FALSE WHERE id = $1::bigint`, [tour]);
    }
  }, 30_000);

  it('ближайшие даты не прочитались — «не смог», а не «дат нет»; SQLSTATE в логе', async () => {
    const { loadNearestFreeDates } = await import('@/lib/tours/nearest-free-date');
    const { pool: appPool } = await import('@/lib/db-pool');
    const spy = vi.spyOn(appPool, 'query').mockRejectedValueOnce(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }) as never);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await loadNearestFreeDates(['1', '2'])).toEqual({ state: 'failed' });
      expect(err.mock.calls.flat().join(' ')).toContain('SQLSTATE=57014');
    } finally {
      spy.mockRestore();
      err.mockRestore();
    }
    // Первый импорт lib/kuzmich/core и сборка подсказки на раннере — секунды.
  }, 30_000);

  // ── #2642: кабинет оператора говорит, видит ли тур турист ─────────────────
  // Список туров ставил бейдж по одному is_active, экран «Чего не хватает» —
  // по одному is_published. Теперь оба читают ответ того же шлюза
  // (publicTourSql AS on_storefront) и называют состояние storefrontState.

  it('карточка тура (getTourForCard) несёт подписи снимков из карты партнёра (26.10)', async () => {
    const shot = '/images/w2pt/shot-1.jpg';
    await pool.query(`UPDATE operator_tours SET photos = ARRAY[$2::text] WHERE id = $1::bigint`, [id.live, shot]);
    await pool.query(
      `UPDATE partners SET gallery_credits = jsonb_build_object($2::text, 'Автор W2PT') WHERE id = $1::uuid`,
      [OPERATOR.id, shot],
    );
    const { getTourForCard } = await import('@/lib/tours/tour-detail-query');
    const { tourPhotoCaptions } = await import('@/lib/tours/photo-credits');
    const card = await getTourForCard(Number(id.live));
    expect(card).not.toBeNull();
    expect(tourPhotoCaptions(card!.photos ?? [], card!.operator_photo_credits)).toEqual(['Фото: Автор W2PT']);
  });

  it('кабинет (#2642): on_storefront и состояние тура совпадают с выдачей каталога на каждом туре', async () => {
    const { getToursByOperator } = await import('@/lib/api/operator-tours');
    const { COMPLETENESS_TOURS_SQL } = await import('@/lib/operator/screen-queries');
    const { queryMarketplaceTours, MarketplaceToursQuerySchema } = await import('@/lib/search/tour-search');
    const { storefrontState } = await import('@/lib/tours/public-visibility');
    type Row = { id: string | number; is_active: boolean | null; is_published: boolean | null; on_storefront: boolean };

    const list = (await getToursByOperator(OPERATOR.id, { limit: 100, offset: 0 })).rows as unknown as Row[];
    const screenRows = (await pool.query<Row>(COMPLETENESS_TOURS_SQL, [OPERATOR.id])).rows;
    // Удалённый тур кабинет не показывает вовсе — ни списком, ни экраном.
    const inCabinet = [id.live, id.live2, id.inactive, id.unpublished].sort();
    expect(list.map((r) => String(r.id)).sort()).toEqual(inCabinet);
    expect(screenRows.map((r) => String(r.id)).sort()).toEqual(inCabinet);

    const expected: Record<string, 'on' | 'draft' | 'hidden'> = {
      [id.live]: 'on', [id.live2]: 'on', [id.inactive]: 'hidden', [id.unpublished]: 'draft',
    };
    for (const [where, rows] of [['список туров', list], ['экран «Чего не хватает»', screenRows]] as const) {
      for (const r of rows) {
        const tid = String(r.id);
        const found = await queryMarketplaceTours(MarketplaceToursQuerySchema.parse({ id: tid, limit: 10 }));
        const inCatalog = found.tours.some((t) => String(t.id) === tid);
        expect(typeof r.on_storefront, `${where}: ${tid}`).toBe('boolean');
        expect(r.on_storefront, `${where}: on_storefront тура ${tid} против каталога`).toBe(inCatalog);
        // Копия условия в функции равна шлюзу: одни флаги дают тот же итог.
        expect(storefrontState({ is_active: r.is_active, is_published: r.is_published }) === 'on', `${where}: флаги ${tid}`).toBe(inCatalog);
        expect(storefrontState(r), `${where}: ${tid}`).toBe(expected[tid]);
      }
    }
  });

  it('свой тур гида (31.10): создан черновиком — не в каталоге; «Опубликовать» — в каталоге; «Снять с сайта» — снова нет; on_storefront раздела равен выдаче', async () => {
    const { createOwnTourDraft } = await import('@/lib/guides/own-tour-create');
    const { setOwnTourOnSite } = await import('@/lib/guides/own-tour-publish');
    const { loadOwnTours } = await import('@/lib/guides/own-tours');
    const { queryMarketplaceTours, MarketplaceToursQuerySchema } = await import('@/lib/search/tour-search');
    const user = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ('w2pt-guide@example.com', 'W2PT гид', 'x', 'guide') RETURNING id`,
    )).rows[0]!.id;
    const guide = (await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, user_id, profile_status, is_public, status)
       VALUES ('W2PT гид', 'guide', '{}', $1, 'approved', TRUE, 'active') RETURNING id`, [user],
    )).rows[0]!.id;
    const c = await pool.connect();
    let tourId = '';
    try {
      const made = await createOwnTourDraft(c, {
        ownerId: guide, userId: user,
        input: { title: 'W2PT тур гида', base_price: 12000, max_participants: 4, description: 'Тур гида.' },
      });
      if (made.outcome !== 'created') throw new Error('тур гида не создан');
      tourId = made.tour.id;
      // Карточка оператора — не гид: общая функция ничего не пишет.
      expect(await createOwnTourDraft(c, {
        ownerId: OPERATOR.id, userId: user,
        input: { title: 'Чужая запись', base_price: 12000, max_participants: 4, description: 'x' },
      })).toEqual({ outcome: 'not_guide' });
    } finally {
      c.release();
    }
    const inCatalog = async () => (await queryMarketplaceTours(MarketplaceToursQuerySchema.parse({ id: tourId, limit: 10 })))
      .tours.some((t) => String(t.id) === tourId);
    const section = async () => (await loadOwnTours(guide)).find((t) => t.id === tourId);
    expect(await inCatalog()).toBe(false);
    expect(await section()).toMatchObject({ on_storefront: false, blockers: [] });
    // «Опубликовать» — просьба: в каталог тур ставит одобрение администратора
    // (план готовности 23.11, этап 4).
    expect(await setOwnTourOnSite({ ownerId: guide, tourId, publish: true })).toMatchObject({ outcome: 'requested' });
    expect(await inCatalog()).toBe(false);
    expect(await setOwnTourOnSite({ ownerId: guide, tourId, publish: true })).toMatchObject({ outcome: 'already_requested' });
    // Новый тур без календаря публикуется только с датами сезона (#3959);
    // эта сцена судит дверь гида, поэтому сезон — записью в базу.
    await pool.query(`UPDATE operator_tours SET season_start = '2027-06-01', season_end = '2027-09-30' WHERE id = $1::bigint`, [tourId]);
    await approveTourEdit(tourId);
    expect(await inCatalog()).toBe(true);
    expect((await section())?.on_storefront).toBe(true);
    expect(await setOwnTourOnSite({ ownerId: OPERATOR.id, tourId, publish: false })).toEqual({ outcome: 'not_found' });
    expect(await inCatalog()).toBe(true);
    expect(await setOwnTourOnSite({ ownerId: guide, tourId, publish: false })).toMatchObject({ outcome: 'unpublished' });
    expect(await inCatalog()).toBe(false);
    expect((await section())?.on_storefront).toBe(false);
  });

  it('кабинет (#2642): «Готов к Авито и Яндексу» — ровно туры из ленты; черновик со всеми полями — нет', async () => {
    // Поля лент заполнены у всех туров оператора: решает только витрина.
    await pool.query(`UPDATE partners SET contacts = '{"phone":"+70000000001"}'::jsonb WHERE id = $1`, [OPERATOR.id]);
    await pool.query(
      `UPDATE operator_tours
          SET description = repeat('Описание тура для лент площадок. ', 15),
              photos = ARRAY['/images/w2pt-cover.jpg'],
              pickup_type = 'hotel_pickup',
              cancellation_policy = 'Бесплатная отмена за 3 дня до тура',
              latitude = 53.25, longitude = 158.83
        WHERE operator_id = $1`,
      [OPERATOR.id],
    );
    const { getOperatorPartnerId } = await import('@/lib/auth/operator-helpers');
    vi.mocked(getOperatorPartnerId).mockResolvedValueOnce(OPERATOR.id);
    const { GET } = await import('@/app/api/operator/completeness/route');
    const res = await GET(new NextRequest('http://localhost/api/operator/completeness'));
    expect(res.status).toBe(200);
    const body = await res.json() as {
      data: { tours: Array<{ tour_id: string | number; on_storefront: boolean; marketplace_ready: boolean; marketplace_blockers: unknown[] }> };
    };
    const byId = Object.fromEntries(body.data.tours.map((t) => [String(t.tour_id), t]));
    expect(Object.keys(byId).sort()).toEqual([id.live, id.live2, id.inactive, id.unpublished].sort());

    const { selectFeedTours } = await import('@/lib/channels/ready-tours');
    const feed = new Set((await selectFeedTours()).tours.map((t) => String(t.id)));
    for (const [tid, t] of Object.entries(byId)) {
      expect(t.marketplace_blockers, `у тура ${tid} поля лент заполнены`).toEqual([]);
      expect(t.marketplace_ready, `«готов» тура ${tid} против ленты`).toBe(feed.has(tid));
    }
    expect(byId[id.unpublished]).toMatchObject({ on_storefront: false, marketplace_ready: false });
    expect(byId[id.live]).toMatchObject({ on_storefront: true, marketplace_ready: true });
  });

  // ── Ревью #2642: «Черновик — туристы не видят» — правда на каждом отборе ──
  // Кабинет подписывает черновик «туристы не видят». Ревью нашло три отбора
  // для туриста, судивших по is_active/deleted_at без is_published: поиск
  // /api/discovery/search, фид Meta и подбор туров в предложение по лиду; перепись
  // нашла ещё. Здесь черновик (и выключенный, и удалённый) спрашивается у
  // каждого из них на настоящей базе: мок ответил бы на любой SQL.
  describe('черновик не уходит туристу (ревью #2642)', () => {
    const ours = (ids: Array<string | number | null | undefined>) =>
      ids.map((x) => String(x)).filter((x) => STATES.some((s) => id[s] === x)).sort();
    const title = (s: State) => `W2PT тур ${s}`;
    let d1 = '';
    let d2 = '';
    let d3 = '';

    beforeAll(async () => {
      // Поля, без которых отборы отказали бы туру по другим причинам: AI-теги
      // для поиска по тегам, тип места для OCTO. Даты: на первую — только
      // снятые туры, на вторую — живые, на третью — все пять.
      await pool.query(
        `UPDATE operator_tours
            SET ai_tags = '{"landscape":["w2pt_land"]}'::jsonb,
                location_type = 'volcano'
          WHERE operator_id = $1`,
        [OPERATOR.id],
      );
      const dates = (await pool.query<{ d1: string; d2: string; d3: string }>(
        `SELECT (CURRENT_DATE + 3)::text AS d1, (CURRENT_DATE + 4)::text AS d2, (CURRENT_DATE + 5)::text AS d3`,
      )).rows[0];
      ({ d1, d2, d3 } = dates);
      for (const s of STATES) {
        const live = s === 'live' || s === 'live2';
        for (const day of [live ? d2 : d1, d3]) {
          await pool.query(
            `INSERT INTO tour_availability (operator_tour_id, date, available_slots) VALUES ($1, $2::date, 8)`,
            [id[s], day],
          );
        }
      }
    });

    it('GET /api/discovery/search: ни ветка AI-тегов, ни поиск по словам черновика не находят', async () => {
      const { GET } = await import('@/app/api/discovery/search/route');
      type Body = { success: boolean; data: Array<{ id: string | number }> };
      const ask = async (qs: string) => {
        const res = await GET(new NextRequest(`http://localhost/api/discovery/search?${qs}`));
        expect(res.status, qs).toBe(200);
        return ours(((await res.json()) as Body).data.map((t) => t.id));
      };
      expect(await ask('landscape=w2pt_land&limit=100'), 'ветка ai_tags').toEqual(live());
      expect(await ask(`q=${encodeURIComponent('W2PT тур')}&limit=100`), 'поиск по словам').toEqual(live());
      expect(await ask(`q=${encodeURIComponent('W2PT тур')}&limit=100&advanced=true`), 'расширенный').toEqual(live());
    });

    it('вход на границах проверки (ревью #2642, третий круг): что пропустила проверка, база выполняет', async () => {
      // Проверка входа стоит до базы; здесь — что граничные значения, которые
      // она пропускает, база принимает: дробная цена против numeric, последняя
      // страница при самом большом размере, день и месяц на краю календаря.
      const search = (await import('@/app/api/discovery/search/route')).GET;
      type Body = { success: boolean; data: Array<{ id: string | number }> };
      const ask = async (qs: string) => {
        const res = await search(new NextRequest(`http://localhost/api/discovery/search?${qs}`));
        expect(res.status, qs).toBe(200);
        return ours(((await res.json()) as Body).data.map((t) => t.id));
      };
      const q = `q=${encodeURIComponent('W2PT тур')}`;
      // Цена туров 1000: «до 1000.5» — оба живых, «от 1000.5» — ни одного.
      expect(await ask(`${q}&limit=100&page=1&minPrice=0&maxPrice=1000.5&rating=0`)).toEqual(live());
      expect(await ask(`${q}&limit=100&minPrice=1000.5`)).toEqual([]);
      expect(await ask(`${q}&limit=100&page=10000`)).toEqual([]);
      expect(await ask(`landscape=w2pt_land&limit=1&page=10000`)).toEqual([]);
      expect(await ask(`landscape=w2pt_land&limit=100&page=1`)).toEqual(live());

      const day = (await import('@/app/api/availability/day/route')).GET;
      expect((await day(new NextRequest('http://localhost/api/availability/day?date=9999-12-31'))).status).toBe(200);
      expect((await day(new NextRequest('http://localhost/api/availability/day?date=2096-02-29'))).status).toBe(200);
      const month = (await import('@/app/api/availability/route')).GET;
      expect((await month(new NextRequest('http://localhost/api/availability?month=9999-12'))).status).toBe(200);
    });

    it('подсказки и подборки поиска (searchService): автодополнение, рекомендованные, тренды, теги, похожие', async () => {
      const { searchService } = await import('@/lib/services');
      const titles = (await searchService.autocomplete('W2PT тур', 50)).filter((t) => t.startsWith('W2PT тур ')).sort();
      expect(titles).toEqual([title('live'), title('live2')]);
      const idOf = (rows: unknown[]) => ours(rows.map((r) => (r as { id: string | number }).id));
      expect(idOf(await searchService.getRecommended(50, OPERATOR.id))).toEqual(live());
      expect(idOf(await searchService.getTrending(50))).toEqual(live());
      expect(idOf(await searchService.getSimilar(id.live, 20))).toEqual([id.live2]);
      const tags = (await searchService.getPopularTags(100)).map((t) => t.tag).filter((t) => t.startsWith('w2pt_')).sort();
      expect(tags).toEqual([activity('live'), activity('live2')]);
    });

    it('фид Meta (/api/meta/catalog): только туры витрины', async () => {
      const { GET } = await import('@/app/api/meta/catalog/route');
      const res = await GET();
      expect(res.status).toBe(200);
      const body = await res.json() as { data: Array<{ id: string }> };
      expect(ours(body.data.map((p) => p.id.replace(/^tour_/, '')))).toEqual(live());
    });

    it('подбор туров в предложение по лиду (matchTours): черновика нет', async () => {
      const { leadProcessor } = await import('@/lib/services/operators/lead-processor.service');
      // Метод закрыт, а судится он сам — без ИИ-квалификации вокруг.
      const match = (leadProcessor as unknown as {
        matchTours: (i: unknown, r: string | null, op: string | null) => Promise<Array<{ id: string }>>;
      }).matchTours.bind(leadProcessor);
      const intent = {
        activity_types: STATES.map(activity), group_size: null, budget_rub: null, desired_dates: null,
        duration_days: null, interests: [], urgency: 'low', qualification_notes: '',
      };
      expect(ours((await match(intent, null, OPERATOR.id)).map((t) => t.id))).toEqual(live());
    });

    it('календарь дат (/api/availability, /day) и плашка «ближайший выезд»: только туры витрины', async () => {
      const day = await import('@/app/api/availability/day/route');
      const dayRes = await day.GET(new NextRequest(`http://localhost/api/availability/day?date=${d3}`));
      const dayBody = await dayRes.json() as { tours: Array<{ tourId: number }> };
      expect(dayRes.status, JSON.stringify(dayBody)).toBe(200);
      expect(ours(dayBody.tours.map((t) => t.tourId))).toEqual(live());

      const month = await import('@/app/api/availability/route');
      for (const s of STATES) {
        const res = await month.GET(new NextRequest(`http://localhost/api/availability?month=${d3.slice(0, 7)}&activity=${activity(s)}`));
        const body = await res.json() as { days: Array<{ date: string }> };
        const live1 = s === 'live' || s === 'live2';
        expect(body.days.map((x) => x.date).sort(), s).toEqual(live1 ? [d2, d3].filter((x) => x.slice(0, 7) === d3.slice(0, 7)).sort() : []);
      }

      // Снятые туры выезжают раньше живых: прежняя копия без is_published
      // назвала бы ближайшим выездом черновик. Погода — чужой сервис, здесь она
      // не нужна.
      // Туры из миграций (у «Лагуны Экспедиции» даты открыты с сегодняшнего
      // дня, 1420) выезжают раньше тестовых: на время вопроса их даты до d2
      // сняты и потом возвращены — судится отбор, а не чужое расписание.
      const hidden = (await pool.query<{ id: string }>(
        `UPDATE tour_availability ta SET deleted_at = NOW()
           FROM operator_tours t
          WHERE t.id = ta.operator_tour_id AND t.operator_id::text <> $1::text
            AND ta.deleted_at IS NULL AND ta.date <= $2::date
        RETURNING ta.id::text`,
        [OPERATOR.id, d2],
      )).rows.map((r) => r.id);
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('сеть в тесте не нужна'));
      try {
        const now = await import('@/app/api/public/now/route');
        const body = await (await now.GET()).json() as { data: { nextDeparture: { tourName: string; date: string } | null } };
        expect(body.data.nextDeparture?.tourName).toBe(title('live'));
      } finally {
        fetchSpy.mockRestore();
        await pool.query(`UPDATE tour_availability SET deleted_at = NULL WHERE id::text = ANY($1::text[])`, [hidden]);
      }
    });

    it('подборка по ссылке (/api/p/[code]): черновик, выключенный и удалённый тур клиент не видит', async () => {
      const sel = (await pool.query<{ id: string }>(
        `INSERT INTO tour_selections (code, title, operator_id) VALUES ('w2ptsel', 'W2PT подборка', $1) RETURNING id::text`,
        [OPERATOR.id],
      )).rows[0];
      let pos = 0;
      for (const s of STATES) {
        await pool.query(
          `INSERT INTO tour_selection_items (selection_id, operator_tour_id, position) VALUES ($1::uuid, $2::int, $3)`,
          [sel.id, id[s], pos++],
        );
      }
      const { GET } = await import('@/app/api/p/[code]/route');
      const res = await GET(new NextRequest('http://localhost/api/p/w2ptsel'), { params: Promise.resolve({ code: 'w2ptsel' }) });
      expect(res.status).toBe(200);
      const body = await res.json() as { tours: Array<{ tour_id: number }> };
      expect(ours(body.tours.map((t) => t.tour_id))).toEqual(live());
    });

    it('OCTO для реселлеров: продукт и список продуктов — только туры витрины', async () => {
      const octo = await import('@/lib/octo/service');
      for (const s of STATES) {
        const live1 = s === 'live' || s === 'live2';
        expect(await octo.getProductById(id[s]) !== null, `getProductById ${s}`).toBe(live1);
      }
      expect(ours((await octo.getProducts(OPERATOR.id)).map((p) => (p as { id: string | number }).id))).toEqual(live());
    });
  });

  it('витрина Кузьмича (loadShowcaseTours): вулкан после 400-го знака описания — тур в ответе (находка 24.10)', async () => {
    // Запрос искал вулкан по описанию целиком, а отбор в коде — по обрезанному
    // до 400 знаков: тур, найденный базой, выкидывался, и туристу говорили
    // «нет живого тура к этому вулкану». Свой тур заводится и убирается здесь.
    const description = `${'Выезд из города на джипах по грунтовке. '.repeat(12)}К вечеру — подножие Мутновского вулкана.`;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                   min_participants, max_participants, duration_hours, difficulty,
                                   is_active, is_published, description, season_start, season_end)
       VALUES ($1, 'W2PT джип выходного дня', 'w2pt-jeep-weekend', 'jeep', 1000, 'per_person', 1, 10, 8, 'easy',
               TRUE, TRUE, $2, '2026-06-01', '2026-12-31')
       RETURNING id::text`,
      [OPERATOR.id, description],
    );
    try {
      const { loadShowcaseTours, pickToursForAnswer } = await import('@/lib/telegram/tourist-tours');
      const question = 'туры на Мутновский вулкан';
      const loaded = await loadShowcaseTours(question);
      expect(loaded.ok).toBe(true);
      const tours = loaded.ok ? loaded.tours : [];
      expect(tours.map((t) => t.slug)).toContain('w2pt-jeep-weekend');
      // Описание в строке обрезано — вулкана в нём нет; судит текст поиска.
      expect(tours.find((t) => t.slug === 'w2pt-jeep-weekend')?.description ?? '').not.toMatch(/мутнов/i);
      const picked = pickToursForAnswer(question, loaded, new Date('2026-10-24T00:00:00Z'));
      expect(picked.kind).toBe('list');
      expect(picked.tours.map((t) => t.slug)).toEqual(['w2pt-jeep-weekend']);
    } finally {
      await pool.query(`DELETE FROM operator_tours WHERE id::text = $1`, [rows[0].id]);
    }
  });

  // ── Полнота поиска туров Кузьмича: три компании к одному месту (29.10) ──
  // Шаг 1 разбора «мозг Кузьмича при росте каталога»: база «до» без модели.
  // На «все туры к Толбачику» на проде шесть туров четырёх компаний, и
  // сравнивать устройство поиска можно, только зная, что каждый путь отдаёт
  // сегодня. Пути, отдающие не всё, записаны в KNOWN_INCOMPLETE с причиной и
  // нынешним числом: починит их ветка multi-offer — запись обязана уйти, тест
  // покраснеет на старом числе (самоустаревает, как KNOWN_UNPRODUCED).
  it('поиск туров Кузьмича: девять туров трёх компаний к одному месту и десятый по явной связи — что отдаёт каждый путь (29.10)', async () => {
    const PLACE = 'Пробный';
    const companies = [
      { id: 'b1100000-0000-4000-8000-0000000000c1', name: 'W2PT Компания Альфа', slug: 'w2pt-alpha' },
      { id: 'b1100000-0000-4000-8000-0000000000c2', name: 'W2PT Компания Бета', slug: 'w2pt-beta' },
      { id: 'b1100000-0000-4000-8000-0000000000c3', name: 'W2PT Компания Гамма', slug: 'w2pt-gamma' },
    ];
    const KNOWN_INCOMPLETE = {
      // resolveTourByQuery: «LIMIT 1» — на слово места один тур одной компании.
      get_tour_details: { gives: 1, why: 'resolveTourByQuery отдаёт один тур (LIMIT 1); ветка multi-offer' },
      // toursMentioningPlace: «.slice(0, 3)» — к прайсу машин едут три тура места.
      search_transfers: { gives: 3, why: 'toursMentioningPlace режет туры места до трёх строк' },
      // filterTourCatalog сравнивает по основе слова: опечатка в окончании
      // прощается, внутри основы — нет.
      get_tours_typo_inside_stem: { starts: 'Туров «прабный» у операторов платформы сейчас нет', why: 'опечатка внутри основы слова: get_tours сравнивает по основе' },
      // Записи get_tours_main_place_id и search_transfers_main_place_id ушли
      // 29.10 (ловушка MCP filter-coverage): указатель каталога читает главное
      // место тура (lib/search/tour-match), и тур без слова места в тексте
      // находится обоими путями — ниже это проверено как правило, а не пробел.
    } as const;
    const PLACE_ID = 'w2pt-probe-place';
    await pool.query(
      `INSERT INTO places (id, name, lat, lng, location_type, is_visible) VALUES ($1, $2, 55.83, 160.33, 'volcano', TRUE)`,
      [PLACE_ID, `Вулкан ${PLACE}`],
    );
    const tourIds: string[] = [];
    for (const [ci, c] of companies.entries()) {
      await pool.query(
        `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
         VALUES ($1, $2, 'operator', '{}'::jsonb, $3, TRUE, TRUE, 'active')`,
        [c.id, c.name, c.slug],
      );
      for (const [ki, kind] of ['jeep_safari', 'helicopter', 'trekking'].entries()) {
        const { rows } = await pool.query<{ id: string }>(
          `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                       min_participants, max_participants, duration_hours, difficulty,
                                       is_active, is_published, location_name)
           VALUES ($1, $2, $3, $4, $5, 'per_person', 1, 8, 8, 'easy', TRUE, TRUE, $6)
           RETURNING id::text`,
          [c.id, `W2PT ${PLACE} ${c.slug} ${kind}`, `w2pt-probe-${c.slug}-${ki}`, kind, 2000 + ci * 10 + ki, `Вулкан ${PLACE}`],
        );
        tourIds.push(rows[0].id);
      }
    }
    // Десятый тур: место — только явной связью, без слова места в тексте.
    const { rows: linkedRows } = await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                   min_participants, max_participants, duration_hours, difficulty,
                                   is_active, is_published, location_name, main_place_id)
       VALUES ($1, 'W2PT Лавовые поля и Мёртвый лес', 'w2pt-probe-linked', 'trekking', 2100, 'per_person',
               1, 8, 8, 'easy', TRUE, TRUE, 'Ключи', $2)
       RETURNING id::text`,
      [companies[0].id, PLACE_ID],
    );
    const linkedId = linkedRows[0].id;
    // Одиннадцатый: слово места — только в полном описании (ревью 29.10).
    // У туров места к прайсу машин он не стоит — там только главное место и
    // ближние поля; в get_tours он в блоке «не проверено». Дата у него —
    // самая ранняя: по правилу 1в он первый в каталоге, и если бы туры места
    // брали и дальнее совпадение, он стоял бы в ответе о машинах вторым.
    const { rows: farRows } = await pool.query<{ id: string }>(
      `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                   min_participants, max_participants, duration_hours, difficulty,
                                   is_active, is_published, location_name, description)
       VALUES ($1, 'W2PT Тундра и ручьи', 'w2pt-probe-far', 'trekking', 2200, 'per_person',
               1, 8, 8, 'easy', TRUE, TRUE, 'Ключи', $2)
       RETURNING id::text`,
      [companies[1].id, `С перевала в ясный день виден вулкан ${PLACE}.`],
    );
    const farId = farRows[0].id;
    // Один тур по тексту — со свободной датой: по правилу 1в он первый в
    // каталоге после дальнего, и первым в ответе о машинах тур по главному
    // месту стоит только благодаря порядку «сперва главное место», а не жребию.
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled)
       VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + 2, 6, FALSE),
              ($2, (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + 1, 6, FALSE)`,
      [tourIds[4], farId],
    );
    const all = [...tourIds].sort();
    const idsIn = (text: string) => [...text.matchAll(/^ID(\d+):/gm)].map((m) => m[1]).filter((x) => all.includes(x)).sort();

    // Кэш каталога живёт 3 минуты, и прежний тест уже сдвигал часы на 10 —
    // вперёд дальше, чтобы каталог прочитался с новыми турами.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 60 * 60 * 1000);
    try {
      const { executeKuzmichTool } = await import('@/lib/kuzmich/core');

      // get_tours в чате: по слову места — все девять, у каждого компания, и
      // десятый — по записанному главному месту (29.10), без слова в тексте.
      const chat = await executeKuzmichTool('get_tours', { activity_type: PLACE });
      expect(idsIn(chat)).toEqual(all);
      expect(chat).toContain(`ID${linkedId}:`);
      // Дальний — в чате, но под пояснением «только в полном описании».
      const { FAR_BLOCK_MARK } = await import('@/lib/kuzmich/tour-filter');
      expect(chat.indexOf(FAR_BLOCK_MARK)).toBeGreaterThan(-1);
      expect(chat.indexOf(`ID${farId}:`)).toBeGreaterThan(chat.indexOf(FAR_BLOCK_MARK));
      // Тур живой и в каталоге есть — по своему слову находится.
      expect(await executeKuzmichTool('get_tours', { activity_type: 'Лавовые' })).toContain(`ID${linkedId}:`);
      // Десятый — тур компании Альфа, одиннадцатый (дальний) — Беты.
      for (const [ci, c] of companies.entries()) expect(chat.match(new RegExp(`Оп: ${c.name}`, 'g'))).toHaveLength(ci === 2 ? 3 : 4);

      // MCP: страницами по семь — первая полная и называет, сколько всего;
      // две страницы вместе — все десять ближних и дальний на второй.
      const p1 = await executeKuzmichTool('get_tours', { activity_type: PLACE }, { surface: 'mcp' });
      const p2 = await executeKuzmichTool('get_tours', { activity_type: PLACE, page: '2' }, { surface: 'mcp' });
      expect(idsIn(p1).length + (p1.includes(`ID${linkedId}:`) ? 1 : 0)).toBe(7);
      expect(p1).toContain('Страница 1 из 2, туров всего 11.');
      expect([...idsIn(p1), ...idsIn(p2)].sort()).toEqual(all);
      expect(p2.indexOf(`ID${farId}:`)).toBeGreaterThan(p2.indexOf(FAR_BLOCK_MARK));

      // Имя компании — не слово тура (29.10, filter-coverage): на «Компания
      // Бета» get_tours не отдаёт её туры как найденные и не притворяется,
      // что искал по продавцам, — отсылает к get_tour_details.
      const byCompany = await executeKuzmichTool('get_tours', { activity_type: 'Компания Бета' });
      expect(byCompany).toMatch(/^Туров «компания бета» у операторов платформы сейчас нет/);
      expect(byCompany).toContain('Имена компаний и гидов get_tours не ищет: туры продавца — get_tour_details.');

      // Опечатка в окончании («пробнай») — основа та же, все девять.
      expect(idsIn(await executeKuzmichTool('get_tours', { activity_type: 'пробнай' }))).toEqual(all);
      // Опечатка внутри основы («прабный») — инструмент туров не находит и
      // честно говорит «туров нет» (каталог следом — замена с оговоркой):
      // исправлять слово остаётся модели. Записано как пробел, а не спрятано.
      const typoInside = await executeKuzmichTool('get_tours', { activity_type: 'прабный' });
      expect(typoInside.startsWith(KNOWN_INCOMPLETE.get_tours_typo_inside_stem.starts), KNOWN_INCOMPLETE.get_tours_typo_inside_stem.why)
        .toBe(true);

      // Известные пробелы — нынешнее число, не спрятанное «всё хорошо».
      const details = await executeKuzmichTool('get_tour_details', { name: PLACE });
      const detailsTours = all.filter((tid) => details.includes(`/tours/${tid}`) || details.includes(`ID${tid}`));
      const titlesInDetails = companies.flatMap((c) => ['jeep_safari', 'helicopter', 'trekking']
        .map((k) => `W2PT ${PLACE} ${c.slug} ${k}`)).filter((t) => details.includes(t));
      expect(titlesInDetails.length, `${KNOWN_INCOMPLETE.get_tour_details.why} (ids ${detailsTours.join(',')})`)
        .toBe(KNOWN_INCOMPLETE.get_tour_details.gives);

      const transfers = await executeKuzmichTool('search_transfers', { place: PLACE });
      const transferTours = [...transfers.matchAll(/^ID(\d+):/gm)].map((m) => m[1]);
      expect(transferTours.length, KNOWN_INCOMPLETE.search_transfers.why).toBe(KNOWN_INCOMPLETE.search_transfers.gives);
      // Сперва тур, у которого место записано главным (29.10), затем по
      // ближним полям; слово только в описании сюда не ведёт (ревью 29.10).
      expect(transferTours[0]).toBe(linkedId);
      expect(transferTours[1]).toBe(tourIds[4]);
      expect(transferTours).not.toContain(farId);
      expect(transferTours.slice(1).every((x) => all.includes(x))).toBe(true);
      // «Камчатка» — весь край: туров под прайсом машин нет (25.12).
      expect(await executeKuzmichTool('search_transfers', { place: 'Камчатка' })).not.toMatch(/^ID\d+:|ТУРЫ С ЭТИМ МЕСТОМ/m);
      // Каждое слово места, а не любое: «Пробный перевал» — не «Пробный».
      const twoWords = await executeKuzmichTool('search_transfers', { place: `${PLACE} перевал` });
      expect([...twoWords.matchAll(/^ID(\d+):/gm)].map((m) => m[1]).filter((x) => x === linkedId || all.includes(x))).toEqual([]);

      // ── compare_tours: 2–4 тура рядом фактами из базы (слово владельца 29.10) ──
      // Подготовка — после всех проверок выше, чтобы их не задеть. У Альфы
      // записаны условия отмены текстом и числами, программа и подвоз; у
      // Беты (tourIds[4], дата +2 на 6 мест) — ступень цены 2–4 чел. по 1500:
      // без неё подмена итога на base_price × people не отличалась бы от
      // честного расчёта. У Гаммы цены, условий и программы нет, и компания
      // без отметки «проверен».
      await pool.query(
        `UPDATE operator_tours SET cancellation_policy = 'Бесплатно за 3 дня', cancellation_free_days = 3,
                cancellation_late_refund_percent = 50, program = $2::jsonb, pickup_type = 'hotel_pickup',
                pickup_details = 'Из гостиниц Петропавловска'
          WHERE id::text = $1`,
        [tourIds[0], JSON.stringify([{ title: 'Дорога к вулкану', text: 'Выезд утром' }, { title: 'Восхождение', text: 'Три часа' }])],
      );
      await pool.query(
        `INSERT INTO tour_price_tiers (operator_tour_id, min_people, max_people, price_per_person) VALUES ($1, 2, 4, 1500)`,
        [tourIds[4]],
      );
      await pool.query(
        `UPDATE operator_tours SET base_price = NULL, cancellation_policy = NULL, cancellation_free_days = NULL,
                cancellation_late_refund_percent = NULL, program = NULL
          WHERE id::text = $1`,
        [tourIds[6]],
      );
      await pool.query(`UPDATE partners SET is_verified = FALSE WHERE id = $1`, [companies[2].id]);
      const cmp = (args: Record<string, string>, surface?: 'mcp') =>
        executeKuzmichTool('compare_tours', args, surface ? { surface } : {});
      const headIds = (text: string) => [...text.matchAll(/^\d\. ID(\d+) /gm)].map((m) => m[1]);

      // Порядок туров — как назвал человек, а не цена, номер или жребий.
      expect(headIds(await cmp({ tours: `${tourIds[6]}, ${tourIds[0]}` }))).toEqual([tourIds[6], tourIds[0]]);
      expect(headIds(await cmp({ tours: `${tourIds[0]}, ${tourIds[6]}` }))).toEqual([tourIds[0], tourIds[6]]);

      // Итог за людей — тем же расчётом и на ту же дату, что первая строка
      // get_tour_availability с people; ступень цены делает его не равным
      // base_price × 2.
      const avail = await executeKuzmichTool('get_tour_availability', { tour: tourIds[4], people: '2' });
      const firstSlot = /^- \d\d\.\d\d \((\d{4}-\d{2}-\d{2})\): [^\n]*итого за 2 чел\.: ([^\n]+ ₽)$/m.exec(avail);
      expect(firstSlot, avail).not.toBeNull();
      const { longDay } = await import('@/lib/tours/request-window');
      const priced = await cmp({ tours: `${tourIds[4]}, ${tourIds[0]}`, criteria: 'цена', people: '2' });
      expect(priced).toContain(`- ID${tourIds[4]}: итого за 2 чел.: ${firstSlot![2]} — на ${longDay(firstSlot![1])} (первая дата, где мест хватит на 2 чел.)`);
      const base4 = Number((await pool.query<{ p: string }>(`SELECT base_price::text AS p FROM operator_tours WHERE id::text = $1`, [tourIds[4]])).rows[0].p);
      expect(firstSlot![2]).not.toBe(`${(base4 * 2).toLocaleString('ru-RU')} ₽`);
      // Тур без календаря — на первую дату заявки, и это названо.
      expect(priced).toMatch(new RegExp(`- ID${tourIds[0]}: итого за 2 чел\\.: 4\u00a0000 ₽ — на [^(]+\\(первая дата для заявки; расписания нет\\)`));
      // Ревью 29.10: дата на группу — первая, где мест хватит на ВСЕХ. У Беты
      // одна дата на 6 мест: семерым её нет, и итог на неё не считается.
      const seven = await cmp({ tours: `${tourIds[4]}, ${tourIds[0]}`, criteria: 'ближайшая дата, цена', people: '7' });
      expect(seven).toContain(`- ID${tourIds[4]}: в пределах года нет даты, где мест хватит на 7 чел.`);
      expect(seven).toContain(`- ID${tourIds[4]}: итог не посчитан: в пределах года нет даты, где мест хватит на 7 чел.`);
      expect(seven).not.toMatch(new RegExp(`- ID${tourIds[4]}: [^\\n]*свободно 6`));
      // Чего итог не включает — без «трансферы не включены»: у части туров он в цене.
      expect(priced).not.toMatch(/трансфер/i);

      // «Не записано» вместо нуля и выдумки; проверка оператора — из partners.
      const facts = await cmp({ tours: `${tourIds[0]}, ${tourIds[6]}`, criteria: 'цена, отмена, программа, оператор' });
      expect(facts).toContain(`- ID${tourIds[6]}: цена не указана`);
      expect(facts).not.toMatch(/(^|[^\d\u00a0])0 ₽/m);
      expect(facts).toContain(`- ID${tourIds[6]}: Условия отмены уточнит оператор`);
      expect(facts).not.toMatch(/вернём всю сумму/);
      expect(facts).toContain(`- ID${tourIds[6]}: программа по дням не записана`);
      expect(facts).toContain(`- ID${tourIds[0]}: записана: 2 пункта — Дорога к вулкану; Восхождение`);
      expect(facts).toContain(`- ID${tourIds[0]}: Бесплатно за 3 дня`);
      expect(facts).toContain(`- ID${tourIds[0]}: ${companies[0].name} — проверен платформой`);
      expect(facts).toContain(`- ID${tourIds[6]}: ${companies[2].name} — отметки «проверен платформой» нет`);
      expect(facts).not.toMatch(/лучш|дешевл|дороже|рекоменд|рейтинг|балл/i);

      // Витрина: черновик и удалённый не сравниваются и названы словами соседей.
      const gate = await cmp({ tours: `${tourIds[0]}, ${id.unpublished}, ${id.deleted}, ${tourIds[3]}` });
      expect(headIds(gate)).toEqual([tourIds[0], tourIds[3]]);
      for (const h of [id.unpublished, id.deleted]) expect(gate).toContain(`Тур по запросу "${h}" не найден среди активных — в сравнение не взят.`);
      expect(gate).not.toMatch(/W2PT тур (unpublished|deleted)/);
      expect(await cmp({ tours: `${tourIds[0]}, ${id.inactive}` })).toMatch(/^Сравнивать нечего: на витрине из названных остался один тур/);

      // Неоднозначное имя — сравнения нет, номера туров разных компаний.
      const amb = await cmp({ tours: `W2PT ${PLACE}; ${tourIds[0]}` });
      expect(amb).toMatch(/сравнение не собрано/);
      const listed = [...amb.matchAll(/^- ID(\d+) /gm)].map((m) => m[1]);
      const ops = (await pool.query<{ op: string }>(
        `SELECT DISTINCT operator_id::text AS op FROM operator_tours WHERE id::text = ANY($1::text[])`, [listed],
      )).rows;
      expect(ops.length).toBeGreaterThanOrEqual(2);
      expect(amb).not.toMatch(/^Цена/m);

      // Один тур дважды — один раз; двух разных нет — сравнивать нечего.
      const dup = await cmp({ tours: `${tourIds[0]}; ID${tourIds[0]}` });
      expect(dup).toContain(`один и тот же тур ID${tourIds[0]}; в сравнении он один раз.`);
      expect(dup).toMatch(/^Сравнивать нечего/);

      // MCP — тот же исполнитель и тот же текст; в чате строкой больше — адрес страницы (#5021).
      const chatText = await cmp({ tours: `${tourIds[6]}, ${tourIds[0]}`, criteria: 'отмена, оператор' });
      expect(await cmp({ tours: `${tourIds[6]}, ${tourIds[0]}`, criteria: 'отмена, оператор' }, 'mcp'))
        .toBe(chatText.replace(/\nЭта же таблица на сайте[^\n]*/, ''));
      expect(chatText).toContain(`/catalog/compare?ids=${tourIds[6]},${tourIds[0]}`);
      // Снимки страницы сравнения — тем же шлюзом.
      const { loadComparePhotos } = await import('@/lib/tours/compare-load');
      await pool.query(`UPDATE operator_tours SET tour_image = '/images/x.jpg' WHERE id::text = ANY($1::text[])`, [[tourIds[0], id.unpublished]]);
      expect([...await loadComparePhotos([Number(tourIds[0]), Number(id.unpublished)])]).toEqual([[Number(tourIds[0]), '/images/x.jpg']]);
    } finally {
      vi.useRealTimers();
      await pool.query(`DELETE FROM tour_availability WHERE operator_tour_id::text = ANY($1::text[])`, [[tourIds[4], farId]]);
      await pool.query(`DELETE FROM operator_tours WHERE id::text = ANY($1::text[])`, [[...tourIds, linkedId, farId]]);
      await pool.query(`DELETE FROM places WHERE id = $1`, [PLACE_ID]);
      await pool.query(`DELETE FROM partners WHERE id = ANY($1::uuid[])`, [companies.map((c) => c.id)]);
    }
  });

  it('чат виджета партнёра (loadPartnerTours): только живые туры этого оператора, закреплённый первым, соседа нет', async () => {
    // Аудит 15.10, WID-safety: чат на сайте партнёра подбирал туры по всей
    // платформе и советовал туры конкурентов. Сосед с живым туром и
    // закрепление заводятся здесь, последним тестом файла, — прочим читателям
    // сцена остаётся прежней.
    const RIVAL = 'b1100000-0000-4000-8000-000000000002';
    await pool.query(
      `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
       VALUES ($1, 'Тест Сосед', 'operator', '{}'::jsonb, 'test-w2pt-rival', TRUE, TRUE, 'active')`,
      [RIVAL],
    );
    await pool.query(
      `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                   min_participants, max_participants, duration_hours, difficulty,
                                   is_active, is_published, pinned_at)
       VALUES ($1, 'W2PT тур соседа', 'w2pt-tour-rival', 'w2pt_rival', 1000, 'per_person', 1, 10, 8, 'easy',
               TRUE, TRUE, NOW())`,
      [RIVAL],
    );
    // Партнёр закрепил второй тур — на своей витрине он вправе ставить его вперёд (§0, 1267).
    await pool.query(`UPDATE operator_tours SET pinned_at = NOW() WHERE id::text = $1`, [id.live2]);

    const { loadPartnerTours } = await import('@/lib/embed/widget-chat');
    const ours = await loadPartnerTours(OPERATOR.id);
    expect(ours?.map((t) => t.id)).toEqual([id.live2, id.live]);
    const theirs = await loadPartnerTours(RIVAL);
    expect(theirs?.map((t) => t.title)).toEqual(['W2PT тур соседа']);
  });
  // ── Сцена TOUR-PLACE: главное место тура (аудит 15.10, миграция 1286) ──────
  describe('главное место тура (TOUR-PLACE)', () => {
    const TP = { id: tpOperatorId, slug: 'test-tp-operator', name: 'Тест Главное Место' };
    /** [id, широта, долгота, видимо] — места сцены. */
    const PLACES: Array<[string, number, number, boolean]> = [
      ['tp-place-exact', 52.4321, 158.1234, true],
      ['tp-place-twin-a', 53.1111, 158.2222, true],
      ['tp-place-twin-b', 53.1111, 158.2222, true],
      ['tp-place-near', 54.0001, 159.0001, true],
      ['tp-place-hidden', 55.5, 160.5, false],
      ['tp-place-vis', 56.1, 161.1, true],
      ['tp-place-vis-hidden-twin', 56.1, 161.1, false],
      ['tp-place-nearby', 57.0, 162.0, true],
      ['tp-place-pick', 58.0, 163.0, true],
      ['tp-place-merged', 58.5, 163.5, true],
      // Места, главные ТОЛЬКО у непубличных туров: шлюз витрины в ветке
      // главного места не даёт им ни «Туров сюда», ни китайской страницы.
      ['tp-place-draft-only', 59.2, 164.2, true],
      ['tp-place-gone', 59.4, 164.4, true],
      ['tp-place-off', 59.6, 164.6, true],
    ];
    const tour: Record<string, string> = {};
    let routeBoth = '';
    const migration = readFileSync(join(process.cwd(), 'migrations', '1286_operator_tours_main_place.sql'), 'utf8');
    const linkOf = async (slug: string) => (await pool.query<{ main_place_id: string | null; main_place_source: string | null }>(
      `SELECT main_place_id, main_place_source FROM operator_tours WHERE slug = $1`, [slug],
    )).rows[0];

    beforeAll(async () => {
      await pool.query(
        `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
         VALUES ($1, $2, 'operator', '{}'::jsonb, $3, TRUE, TRUE, 'active')`,
        [TP.id, TP.name, TP.slug],
      );
      const arkOf: Record<string, string> = {};
      for (const [pid, lat, lng, visible] of PLACES) {
        const r = await pool.query<{ ark_id: string }>(
          `INSERT INTO places (id, ark_id, name, slug, lat, lng, is_visible, location_type)
           VALUES ($1::text, gen_random_uuid(), $2::text, $1::text, $3, $4, $5, 'volcano')
           RETURNING ark_id::text`,
          [pid, `Место ${pid}`, lat, lng, visible],
        );
        arkOf[pid] = r.rows[0].ark_id;
      }
      await pool.query(`UPDATE places SET merged_into_id = $1::uuid WHERE id = 'tp-place-merged'`, [arkOf['tp-place-pick']]);

      // [slug, широта, долгота, опубликован, заранее заданное главное место]
      const TOURS: Array<[string, number | null, number | null, boolean, string | null]> = [
        ['tp-exact', 52.4321, 158.1234, true, null],          // ровно одно место — связь
        ['tp-twin', 53.1111, 158.2222, true, null],           // два места в точке — не улика
        ['tp-approx', 54.0, 159.0, true, null],               // «приблизительно», как 1176
        ['tp-nocoords', null, null, true, null],              // как Толмачёво в 1217
        ['tp-hidden-coords', 55.5, 160.5, true, null],        // совпало только со скрытым
        ['tp-vis', 56.1, 161.1, true, null],                  // скрытый двойник не мешает
        ['tp-draft', 59.2, 164.2, false, null],               // черновик: связь есть, витрины нет
        ['tp-preset', 52.4321, 158.1234, true, 'tp-place-pick'], // выбор оператора не перетирается
        ['tp-nearby', null, null, true, null],                // только «рядом» по маршруту
        ['tp-both', 56.1, 161.1, true, null],                 // маршрут и главное место — одно место
        ['tp-deleted', null, null, true, 'tp-place-gone'],    // удалён оператором (deleted_at)
        ['tp-off', null, null, true, 'tp-place-off'],         // выключен (is_active = false)
      ];
      for (const [slug, lat, lng, published, preset] of TOURS) {
        const r = await pool.query<{ id: string }>(
          `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                       min_participants, max_participants, duration_hours, difficulty,
                                       is_active, is_published, latitude, longitude,
                                       main_place_id, main_place_source)
           VALUES ($1, $2, $3, 'tp_place', 5000, 'per_person', 1, 10, 8, 'easy',
                   TRUE, $4, $5, $6, $7::text, CASE WHEN $7::text IS NULL THEN NULL ELSE 'operator' END)
           RETURNING id::text`,
          [TP.id, `TP тур ${slug}`, slug, published, lat, lng, preset],
        );
        tour[slug] = r.rows[0].id;
      }
      await pool.query(`UPDATE operator_tours SET deleted_at = NOW() WHERE slug = 'tp-deleted'`);
      await pool.query(`UPDATE operator_tours SET is_active = FALSE WHERE slug = 'tp-off'`);
      const routes = await pool.query<{ id: string }>(
        `INSERT INTO kamchatka_routes (category, title) VALUES ('hiking', 'TP маршрут рядом'), ('hiking', 'TP маршрут через место') RETURNING id::text`,
      );
      const [routeNear, rBoth] = routes.rows.map((x) => x.id);
      routeBoth = rBoth;
      await pool.query(`UPDATE operator_tours SET route_id = $1 WHERE slug = 'tp-nearby'`, [routeNear]);
      await pool.query(`UPDATE operator_tours SET route_id = $1 WHERE slug = 'tp-both'`, [routeBoth]);
      await pool.query(
        `INSERT INTO route_waypoints (route_id, place_id, position, link_kind)
         VALUES ($1, 'tp-place-nearby', 0, 'nearby'), ($2, 'tp-place-vis', 0, 'waypoint')`,
        [routeNear, routeBoth],
      );

      // Миграция уже прошла при постройке схемы — на пустой сцене. Здесь она
      // исполняется заново, на данных: тот же файл, что уйдёт на прод.
      await pool.query(migration);
    }, 120_000);

    it('1286: связь — только при точном равенстве с ровно одним живым местом; повтор ничего не меняет', async () => {
      const expected: Record<string, [string | null, string | null]> = {
        'tp-exact': ['tp-place-exact', 'coords_equal'],
        'tp-twin': [null, null],
        'tp-approx': [null, null],
        'tp-nocoords': [null, null],
        'tp-hidden-coords': [null, null],
        'tp-vis': ['tp-place-vis', 'coords_equal'],
        'tp-draft': ['tp-place-draft-only', 'coords_equal'],
        'tp-preset': ['tp-place-pick', 'operator'],
        'tp-nearby': [null, null],
        'tp-both': ['tp-place-vis', 'coords_equal'],
        'tp-deleted': ['tp-place-gone', 'operator'],
        'tp-off': ['tp-place-off', 'operator'],
      };
      const snapshot = async () => Object.fromEntries(await Promise.all(Object.keys(expected).map(async (slug) => {
        const l = await linkOf(slug);
        return [slug, [l.main_place_id, l.main_place_source]] as const;
      })));
      expect(await snapshot()).toEqual(expected);
      await pool.query(migration);
      expect(await snapshot()).toEqual(expected);
      // Источник — только из четырёх названных (1286 + 1344: verified, admin).
      await expect(pool.query(`UPDATE operator_tours SET main_place_source = 'guess' WHERE slug = 'tp-exact'`))
        .rejects.toMatchObject({ code: '23514' });
    });

    it('«Туры сюда»: тур по главному месту — «к этому месту»; черновик, удалённый, выключенный и «рядом» — нет', async () => {
      const { loadPlaceDetail } = await import('@/lib/places/place-detail');
      const card = async (pid: string) => {
        const r = await loadPlaceDetail(pid, { countView: false });
        expect(r.status, pid).toBe(200);
        return (r.body.data as { tours: Array<{ title: string; linkKind: string }> }).tours;
      };
      const exact = await card('tp-place-exact');
      expect(exact.map((t) => [t.title, t.linkKind])).toEqual([['TP тур tp-exact', 'main_place']]);
      expect(await card('tp-place-nearby')).toEqual([]);
      // Тур связан с местом и маршрутом, и главным местом — одна строка, главное место сильнее.
      const vis = await card('tp-place-vis');
      expect(vis.map((t) => [t.title, t.linkKind]).sort()).toEqual([
        ['TP тур tp-both', 'main_place'], ['TP тур tp-vis', 'main_place'],
      ]);
      expect(await card('tp-place-pick')).toEqual([expect.objectContaining({ title: 'TP тур tp-preset', linkKind: 'main_place' })]);
      // Главное место только у черновика, удалённого или выключенного тура — туров нет.
      for (const pid of ['tp-place-draft-only', 'tp-place-gone', 'tp-place-off']) {
        expect(await card(pid), pid).toEqual([]);
      }
    });

    it('«Туры к местам рядом» (27.12): живой тур с местом и расстоянием; дальше предела, «рядом» по маршруту, черновик, удалённый и выключенный — нет', async () => {
      const { loadNearbyPlaceTours } = await import('@/lib/places/nearby-tours');
      const near = async (lat: number, lng: number, arkId = 'нет') => {
        const r = await loadNearbyPlaceTours({ arkId, lat, lng });
        if (r.state !== 'ok') throw new Error('не прочитано');
        return r.tours.map((t) => [t.offer.title, t.placeName, t.km]).sort();
      };
      // 0,1° широты к северу от «vis» — 11 км. У тура с двумя связями — одна строка.
      expect(await near(56.2, 161.1)).toEqual([['TP тур tp-both', 'Место tp-place-vis', 11], ['TP тур tp-vis', 'Место tp-place-vis', 11]]);
      expect(await near(56.4, 161.1)).toEqual([]);
      // Само место «соседом» себе не бывает.
      const self = await pool.query<{ ark_id: string }>(`SELECT ark_id::text FROM places WHERE id = 'tp-place-vis'`);
      expect(await near(56.1, 161.1, self.rows[0].ark_id)).toEqual([]);
      for (const [lat, lng] of [[57.05, 162.0], [59.21, 164.2], [59.41, 164.4], [59.61, 164.6]]) expect(await near(lat, lng), String(lat)).toEqual([]);
      // Остановка программы (28.12): однодневный тур идёт, многодневный — нет; к главному месту многодневный идёт. До бухты километров нет.
      await pool.query(`INSERT INTO operator_tour_places (tour_id, place_id, reason) VALUES ($1, 'tp-place-vis', 'сцена')`, [tour['tp-preset']]);
      try {
        const titles = async () => (await near(56.2, 161.1)).map((t) => t[0]);
        const multi = (slug: string, type: string | null, days: number | null) =>
          pool.query('UPDATE operator_tours SET duration_type = $2, multi_day_count = $3 WHERE id = $1', [tour[slug], type, days]);
        expect(await titles()).toEqual(['TP тур tp-both', 'TP тур tp-preset', 'TP тур tp-vis']);
        await multi('tp-preset', 'multi_day', null);
        expect(await titles()).toEqual(['TP тур tp-both', 'TP тур tp-vis']);
        await multi('tp-preset', null, null);
        await pool.query('UPDATE operator_tours SET duration_hours = 72 WHERE id = $1', [tour['tp-preset']]);
        expect(await titles()).toEqual(['TP тур tp-both', 'TP тур tp-vis']);
        await pool.query('UPDATE operator_tours SET duration_hours = 8 WHERE id = $1', [tour['tp-preset']]);
        await multi('tp-preset', null, 8);
        await multi('tp-vis', 'multi_day', 8);
        expect(await titles()).toEqual(['TP тур tp-both', 'TP тур tp-vis']);
        await pool.query(`UPDATE places SET location_type = 'bay' WHERE id = 'tp-place-vis'`);
        expect((await near(56.2, 161.1)).map((t) => t[2])).toEqual([null, null]);
      } finally {
        await pool.query(`DELETE FROM operator_tour_places WHERE reason = 'сцена'`);
        await pool.query(`UPDATE operator_tours SET duration_type = NULL, multi_day_count = NULL, duration_hours = 8 WHERE id = ANY($1::bigint[])`, [[tour['tp-preset'], tour['tp-vis']]]);
        await pool.query(`UPDATE places SET location_type = 'volcano' WHERE id = 'tp-place-vis'`);
      }
    });

    // Ловушка MCP 29.10, filter-coverage: фильтр get_tours ищет в полях тура
    // (lib/search/tour-match), и главное место — одно из них. Настоящий SQL
    // каталога: LEFT JOIN places по main_place_id (видимое, не слитое) и текст
    // программы из jsonb_array_elements — на схеме прода, а не на моке.
    it('get_tours на MCP: главное место-вулкан — блок (б); описание и программа — блок (в); черновик, удалённый, выключенный и «рядом» — нет', async () => {
      const { executeKuzmichTool } = await import('@/lib/kuzmich/core');
      const { FAR_BLOCK_MARK, CATALOG_AS_SUBSTITUTE } = await import('@/lib/kuzmich/tour-filter');
      const tpIds = new Set(Object.values(tour));
      const slugOf = new Map(Object.entries(tour).map(([slug, tid]) => [tid, slug]));
      /** Все страницы ответа MCP одной строкой; каталог-замена после «нет» найденным не считается. */
      const allPages = async (word: string) => {
        const first = await executeKuzmichTool('get_tours', { activity_type: word }, { surface: 'mcp' });
        const pages = Number(first.match(/Страница 1 из (\d+)/)?.[1] ?? '1');
        const rest = [];
        for (let n = 2; n <= pages; n++) rest.push(await executeKuzmichTool('get_tours', { activity_type: word, page: String(n) }, { surface: 'mcp' }));
        return [first, ...rest];
      };
      /** slug тура сцены → блок, под чьим пояснением он стоит на своей странице. */
      const placement = (pages: string[]) => {
        const out: Record<string, 'type' | 'near' | 'far'> = {};
        for (const text of pages) {
          const found = text.includes(CATALOG_AS_SUBSTITUTE) ? text.slice(0, text.indexOf(CATALOG_AS_SUBSTITUTE)) : text;
          let section: 'type' | 'near' | 'far' = 'type';
          for (const line of found.split('\n')) {
            if (line.includes(FAR_BLOCK_MARK)) section = 'far';
            else if (/упоминают «|упоминается «/.test(line)) section = 'near';
            const m = line.match(/^ID(\d+):/);
            if (m && tpIds.has(m[1])) out[slugOf.get(m[1]) as string] = section;
          }
        }
        return out;
      };
      // Кэш каталога: прежние тесты сдвигали часы до часа вперёд — дальше.
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        // Главное место скрыто или слито — тура не называет (и места вулканы).
        await pool.query(`UPDATE operator_tours SET main_place_id = 'tp-place-hidden' WHERE slug = 'tp-twin'`);
        await pool.query(`UPDATE operator_tours SET main_place_id = 'tp-place-merged' WHERE slug = 'tp-approx'`);
        vi.setSystemTime(Date.now() + 3 * 60 * 60 * 1000);
        // Все места сцены — вулканы; в названиях туров слова «вулкан» нет.
        expect(placement(await allPages('вулкан'))).toEqual({
          'tp-exact': 'near', 'tp-vis': 'near', 'tp-both': 'near', 'tp-preset': 'near',
        });
        await pool.query(`UPDATE operator_tours SET main_place_id = NULL WHERE slug IN ('tp-twin', 'tp-approx')`);

        // Описание и программа — блок (в). Программа читается так же, как её
        // показывает get_tour_details (programSteps): пункт без заголовка и
        // программа не массивом не читаются.
        await pool.query(`UPDATE operator_tours SET description = 'С перевала видно озеро в соседней кальдере.' WHERE slug = 'tp-exact'`);
        await pool.query(`UPDATE operator_tours SET program = $1::jsonb WHERE slug = 'tp-vis'`,
          [JSON.stringify([{ title: 'День 1', text: 'Наблюдение за медведями у ручья.' }])]);
        // Заголовок «пустой» — тем же срезом, что trim() в JS (перевод строки,
        // табуляция, неразрывный пробел); текст пункта — только строкой
        // (ревью 29.10): get_tour_details таких пунктов не показывает.
        await pool.query(`UPDATE operator_tours SET program = $1::jsonb WHERE slug = 'tp-preset'`,
          [JSON.stringify([{ text: 'Медведи без заголовка пункта.' }, { title: 2, text: 'Медведи под числовым заголовком.' },
            { title: '   ', text: 'Медведи под пустым заголовком.' },
            { title: '\n', text: 'Медведи под переводом строки.' },
            { title: '\t\u00a0', text: 'Медведи под табуляцией и неразрывным пробелом.' },
            { title: 'День 3', text: { ru: 'Медведи объектом вместо текста.' } }])]);
        await pool.query(`UPDATE operator_tours SET program = $1::jsonb WHERE slug = 'tp-both'`,
          [JSON.stringify('Медведи в программе-строке.')]);
        await pool.query(`UPDATE operator_tours SET description = 'Озеро и медведи — но тур снят с витрины.' WHERE slug IN ('tp-draft', 'tp-deleted', 'tp-off')`);
        vi.setSystemTime(Date.now() + 10 * 60 * 1000);
        expect(placement(await allPages('озеро'))).toEqual({ 'tp-exact': 'far' });
        expect(placement(await allPages('медведи'))).toEqual({ 'tp-vis': 'far' });
        // Имя компании сцены («Тест Главное Место») — не слово тура.
        expect(placement(await allPages('главное место'))).toEqual({});
      } finally {
        vi.useRealTimers();
        await pool.query(`UPDATE operator_tours SET description = NULL, program = NULL WHERE operator_id = $1`, [TP.id]);
        await pool.query(`UPDATE operator_tours SET main_place_id = NULL WHERE slug IN ('tp-twin', 'tp-approx')`);
      }
    }, 30_000);

    it('китайские конспекты: место по главному месту живого тура — да; «рядом», без связи и непубличный тур — нет', async () => {
      const { loadZhPlaceSources } = await import('@/lib/zh/content');
      const ids = (await loadZhPlaceSources()).map((p) => p.id);
      expect(ids).toEqual(expect.arrayContaining(['tp-place-exact', 'tp-place-vis', 'tp-place-pick']));
      // Место, главное только у непубличного тура (черновик, удалён, выключен), —
      // не страница: шлюз витрины держит и ветку главного места.
      for (const no of ['tp-place-nearby', 'tp-place-twin-a', 'tp-place-twin-b', 'tp-place-near', 'tp-place-hidden',
        'tp-place-draft-only', 'tp-place-gone', 'tp-place-off']) {
        expect(ids, no).not.toContain(no);
      }
      expect(new Set(ids).size, 'место не множится по турам').toBe(ids.length);
    });

    it('кабинет: скрытое, слитое и несуществующее место — 400 без записи; живое — выбор оператора: у тура на сайте после проверки, у черновика сразу', async () => {
      const { PATCH } = await import('@/app/api/hub/operator/tours/[id]/route');
      const patch = (slug: string, body: unknown) => PATCH(
        new NextRequest(`http://localhost/api/hub/operator/tours/${tour[slug]}`, {
          method: 'PATCH', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
        }),
        { params: Promise.resolve({ id: tour[slug] }) },
      );
      // Вошедший из заглушки входа — настоящая строка: правка на проверке помнит, кто её сохранил.
      await pool.query(
        `INSERT INTO users (id, email, name, password_hash, role)
         VALUES ('b1100000-0000-4000-8000-0000000000bb', 'tp-owner@example.com', 'Тест', 'x', 'operator')
         ON CONFLICT (id) DO NOTHING`,
      );
      for (const bad of ['tp-place-hidden', 'tp-place-merged', 'tp-no-such-place']) {
        const res = await patch('tp-twin', { main_place_id: bad });
        expect(res.status, bad).toBe(400);
        expect(await linkOf('tp-twin')).toEqual({ main_place_id: null, main_place_source: null });
        // И на проверку такое место не уходит.
        expect(await pendingTourEdits(tour['tp-twin']), bad).toBe(0);
      }
      // Тур на сайте (слово владельца 23.11: место — через проверку): связь
      // прежняя, пока администратор не одобрил.
      const okRes = await patch('tp-twin', { main_place_id: 'tp-place-twin-a' });
      expect(okRes.status).toBe(200);
      expect((await okRes.json()).pending).toMatchObject({ fields: ['main_place_id'] });
      expect(await linkOf('tp-twin')).toEqual({ main_place_id: null, main_place_source: null });
      await approveTourEdit(tour['tp-twin']);
      expect(await linkOf('tp-twin')).toEqual({ main_place_id: 'tp-place-twin-a', main_place_source: 'operator' });

      // Сохранение формы целиком с прежним местом — «по координатам» так и остаётся, и проверять нечего.
      expect((await patch('tp-exact', { title: 'TP тур tp-exact', main_place_id: 'tp-place-exact' })).status).toBe(200);
      expect(await linkOf('tp-exact')).toEqual({ main_place_id: 'tp-place-exact', main_place_source: 'coords_equal' });
      expect(await pendingTourEdits(tour['tp-exact'])).toBe(0);

      // Снять — и место, и источник; у тура на сайте — тоже после проверки.
      expect((await patch('tp-twin', { main_place_id: null })).status).toBe(200);
      expect(await linkOf('tp-twin')).toEqual({ main_place_id: 'tp-place-twin-a', main_place_source: 'operator' });
      await approveTourEdit(tour['tp-twin']);
      expect(await linkOf('tp-twin')).toEqual({ main_place_id: null, main_place_source: null });

      // Черновик туристы не видят: место пишется сразу как выбор оператора, скрытое — те же 400.
      const draftBefore = await linkOf('tp-draft');
      try {
        expect((await patch('tp-draft', { main_place_id: 'tp-place-hidden' })).status).toBe(400);
        expect(await linkOf('tp-draft')).toEqual(draftBefore);
        expect((await patch('tp-draft', { main_place_id: 'tp-place-pick' })).status).toBe(200);
        expect(await linkOf('tp-draft')).toEqual({ main_place_id: 'tp-place-pick', main_place_source: 'operator' });
        expect(await pendingTourEdits(tour['tp-draft'])).toBe(0);
      } finally {
        // Сцену делят соседние тесты: связь черновика возвращается как была.
        await pool.query(`UPDATE operator_tours SET main_place_id = $2, main_place_source = $3 WHERE slug = $1`,
          ['tp-draft', draftBefore.main_place_id, draftBefore.main_place_source]);
      }
    });

    it('планировщик: места тура — и главное; бронь тура с маршрутом и главным местом в одной точке — один раз', async () => {
      const { fetchTourLoads, fetchCandidateLoads } = await import('@/lib/planner/place-load');
      const day = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
      await pool.query(
        `INSERT INTO operator_bookings (operator_tour_id, booking_date, participants, tourist_name)
         VALUES ($1, $3::date, 3, 'Турист Т'), ($2, $3::date, 2, 'Турист В')`,
        [tour['tp-both'], tour['tp-vis'], day],
      );
      const byTour = await fetchTourLoads([tour['tp-exact'], tour['tp-twin'], tour['tp-both']], day, day);
      expect(byTour).not.toBeNull();
      expect(byTour!.get(tour['tp-exact'])?.map((l) => l.placeId)).toEqual(['tp-place-exact']);
      expect(byTour!.get(tour['tp-twin'])).toBeUndefined();
      expect(byTour!.get(tour['tp-both'])).toEqual([expect.objectContaining({ placeId: 'tp-place-vis', planned: 5 })]);

      // Кандидат планировщика называет маршрут его id из выдачи — COALESCE(ark_id, id).
      const cid = (await pool.query<{ cid: string }>(
        `SELECT COALESCE(ark_id, id)::text AS cid FROM kamchatka_routes WHERE id = $1`, [routeBoth],
      )).rows[0].cid;
      const byRoute = await fetchCandidateLoads([cid], day, day);
      expect(byRoute!.get(cid)).toEqual([expect.objectContaining({ placeId: 'tp-place-vis', planned: 5 })]);
    });

    it('перепись: живые туры без маршрута и без главного места — поимённо; источники связи посчитаны', async () => {
      process.env.CRON_SECRET = 'test-secret';
      const { GET } = await import('@/app/api/cron/tour-tracks-census/route');
      const res = await GET(new NextRequest('http://localhost/api/cron/tour-tracks-census', { headers: { authorization: 'Bearer test-secret' } }));
      expect(res.status).toBe(200);
      const body = await res.json() as {
        place_link: {
          live_total: number; with_route: number; with_main_place: number; unlinked: number;
          main_place_by_source: Record<string, number>; main_place_not_shown: number;
          unlinked_items: Array<{ tour_id: string; tour_title: string; operator_name: string | null }>;
        } | null;
        place_link_error?: string;
      };
      expect(body.place_link_error).toBeUndefined();
      const pl = body.place_link!;
      const unlinked = pl.unlinked_items.map((t) => t.tour_title).filter((t) => t.startsWith('TP тур'));
      expect(unlinked.sort()).toEqual(['TP тур tp-approx', 'TP тур tp-hidden-coords', 'TP тур tp-nocoords', 'TP тур tp-twin']);
      expect(pl.unlinked_items.find((t) => t.tour_title === 'TP тур tp-twin')).toEqual({
        tour_id: tour['tp-twin'], tour_title: 'TP тур tp-twin', operator_name: TP.name,
      });
      // Черновик tp-draft в живые не входит.
      expect(pl.unlinked_items.map((t) => t.tour_id)).not.toContain(tour['tp-draft']);
      expect(pl.main_place_by_source.coords_equal).toBeGreaterThanOrEqual(3);
      expect(pl.main_place_by_source.operator).toBeGreaterThanOrEqual(1);
      expect(pl.unlinked).toBe(pl.unlinked_items.length);
    });

    // ── 29.10, «1в 2б 3 да»: все туры места, по правилу 1в ───────────────────
    it('туры места (loadPlaceTours): все, без LIMIT 5, через шлюз витрины, «рядом» нет, ближайшая дата есть', async () => {
      await pool.query(
        `INSERT INTO places (id, ark_id, name, slug, lat, lng, is_visible, location_type)
         VALUES ('tp-place-many', gen_random_uuid(), 'Место многих туров', 'tp-place-many', 59.9, 164.9, TRUE, 'volcano')`,
      );
      const ids: string[] = [];
      for (let i = 1; i <= 7; i++) {
        ids.push((await pool.query<{ id: string }>(
          `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                       min_participants, max_participants, duration_hours, is_active, is_published,
                                       main_place_id, main_place_source)
           VALUES ($1, $2, $3, 'tp_many', 5000, 'per_person', 1, 10, 8, TRUE, TRUE, 'tp-place-many', 'operator')
           RETURNING id::text`,
          [TP.id, `TP многих ${i}`, `tp-many-${i}`],
        )).rows[0].id);
      }
      // Черновик к тому же месту — не на витрине.
      await pool.query(
        `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                     min_participants, max_participants, duration_hours, is_active, is_published,
                                     main_place_id, main_place_source)
         VALUES ($1, 'TP многих черновик', 'tp-many-draft', 'tp_many', 5000, 'per_person', 1, 10, 8, TRUE, FALSE, 'tp-place-many', 'operator')`,
        [TP.id],
      );
      // У пятого — свободная дата через 10 дней: он первым по правилу.
      await pool.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots)
         VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + 10, 5)`, [ids[4]],
      );
      const { loadPlaceTours } = await import('@/lib/places/place-tours');
      const r = await loadPlaceTours('tp-place-many');
      expect(r.state).toBe('ok');
      if (r.state !== 'ok') return;
      expect(r.offers.map((o) => o.id).sort()).toEqual([...ids].sort());
      expect(r.offers[0].id).toBe(ids[4]);
      expect(r.offers[0].nearestFreeDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(r.offers[0].keepsSchedule).toBe(true);
      expect(r.offers.slice(1).every((o) => o.nearestFreeDate === null && o.keepsSchedule === false && o.hasDatesByRequest)).toBe(true);
      expect(r.offers[0]).toMatchObject({ partnerId: TP.id, partnerName: TP.name, partnerVerified: true, basePrice: 5000, priceUnit: 'per_person' });
      // Порядок — правило 1в на тех же строках и том же дне.
      const { orderOffers } = await import('@/lib/tours/offer-order');
      expect(r.offers.map((o) => o.id)).toEqual(orderOffers(r.offers, { day: r.day }).map((o) => o.id));

      // «Рядом» и туров нет — «пусто», не «сбой».
      expect((await loadPlaceTours('tp-place-nearby')).state).toBe('empty');

      // Карточка места: семь туров, а не пять; день правила — тот же.
      const { loadPlaceDetail } = await import('@/lib/places/place-detail');
      const card = (await loadPlaceDetail('tp-place-many', { countView: false })).body.data as { tours: unknown[]; toursState: string; toursDay: string };
      expect(card.tours).toHaveLength(7);
      expect(card.toursState).toBe('ok');
      expect(card.toursDay).toBe(r.day);
    });

    it('история места (1611, #4782): наружу — только одобренное, с проверяющим и проверенным источником', async () => {
      const data = JSON.stringify({
        Volcano_Number: 300260, Volcano_Name: 'Klyuchevskoy', Eruption_Number: 1, Activity_Type: 'Confirmed Eruption',
        StartEvidenceMethod: 'Observations: Reported', StartDateYear: 2025, StartDateMonth: 4, StartDateDay: 8,
      });
      const add = (locator: string, status: string, o: { source?: string; reviewer?: string | null; year?: number } = {}) => pool.query(
        `INSERT INTO place_history_attestations
           (place_id, source_key, locator, original_text, data, observed_year, status, reject_reason, reviewed_by, reviewed_at)
         VALUES ('tp-place-many', $1, $2, 'проба', $3::jsonb, $4, $5, $6, $7::uuid, CASE WHEN $7::uuid IS NULL THEN NULL ELSE NOW() END)`,
        [o.source ?? 'gvp-votw', locator, data, o.year ?? 2025, status, status === 'rejected' ? 'проба' : null,
          o.reviewer === undefined ? '11111111-2222-3333-4444-555555555555' : o.reviewer],
      );
      const { loadPlaceDetail } = await import('@/lib/places/place-detail');
      const history = async () => ((await loadPlaceDetail('tp-place-many', { countView: false })).body.data as { history: { state: string; items?: Array<{ observedYear: number }>; total?: number } }).history;

      await add('h/pending', 'pending', { reviewer: null });
      await add('h/rejected', 'rejected');
      await add('h/unmatched', 'unmatched');
      await add('h/nobody', 'approved', { reviewer: null });
      await add('h/book', 'approved', { source: 'ditmar-1901' });
      expect(await history()).toEqual({ state: 'empty' });

      await add('h/ok', 'approved', { year: 1990 });
      const shown = await history();
      expect(shown.state).toBe('ok');
      expect(shown.total).toBe(1);
      expect(shown.items!.map((i) => i.observedYear)).toEqual([1990]);
    });

    it('Крашенинников (1628) и старые имена (#4784): отрывки ложатся в очередь дословно, имя находит место только после одобрения', async () => {
      const m1628 = readFileSync(join(process.cwd(), 'migrations', '1628_krasheninnikov_history_passages.sql'), 'utf8');
      const file = JSON.parse(readFileSync(join(process.cwd(), 'content', 'history', 'krasheninnikov-1755.json'), 'utf8')) as {
        passages: Array<{ placeId: string; placeName: string; locator: string; quote: string; observedYear: number | null; oldNames: string[] }>;
      };
      const ids = [...new Set(file.passages.map((x) => x.placeId))];
      const madeHere = (await pool.query<{ id: string }>(
        `INSERT INTO places (id, ark_id, name, lat, lng, is_visible, location_type)
         SELECT u.id, gen_random_uuid(), u.name, 55, 160, TRUE, 'lake'
           FROM unnest($1::text[], $2::text[]) AS u(id, name)
         ON CONFLICT (id) DO NOTHING RETURNING id`,
        [ids, ids.map((i) => file.passages.find((x) => x.placeId === i)!.placeName)],
      )).rows.map((x) => x.id);
      const { placesSearchQuery } = await import('@/lib/search/geo-query');
      const { placeInfoForKuzmich } = await import('@/lib/kuzmich/place-info-tool');
      const find = async (q: string) => {
        const built = placesSearchQuery(q, 20);
        return (await pool.query<{ title: string; old_name: { name: string; year: number } | null }>(built.sql, built.params)).rows;
      };
      const lake = file.passages.find((x) => x.oldNames.includes('Колкокро'))!;
      const setStatus = (status: string, reviewer: string | null) => pool.query(
        `UPDATE place_history_attestations SET status = $2, reviewed_by = $3::uuid, reviewed_at = CASE WHEN $3::uuid IS NULL THEN NULL ELSE NOW() END
          WHERE place_id = $1 AND source_key = 'krasheninnikov-1755'`, [lake.placeId, status, reviewer]);
      const ADMIN = '11111111-2222-3333-4444-555555555555';
      try {
        await pool.query(m1628);
        await pool.query(m1628); // повтор ничего не добавляет
        const rows = (await pool.query(
          `SELECT place_id, locator, original_text, observed_year, old_names, status, published_year
             FROM place_history_attestations WHERE source_key = 'krasheninnikov-1755' ORDER BY place_id, locator`,
        )).rows;
        const key = (a: string, b: string) => `${a}|${b}`;
        expect(new Map(rows.map((r) => [key(r.place_id, r.locator), [r.original_text, r.observed_year, r.old_names]])))
          .toEqual(new Map(file.passages.map((x) => [key(x.placeId, x.locator), [x.quote, x.observedYear, x.oldNames]])));
        expect(rows.every((r) => r.status === 'pending' && r.published_year === 1755)).toBe(true);

        // 1629: слово владельца 29.12 «одобрить». Учётка — по журналу 1530; её нет или
        // она не администратор — не одобрено ничего; решённое человеком не трогается.
        const m1629 = readFileSync(join(process.cwd(), 'migrations', '1629_approve_krasheninnikov_passages.sql'), 'utf8');
        const statuses = async () => (await pool.query<{ status: string; n: number; by: string | null }>(
          `SELECT status, COUNT(*)::int AS n, MIN(reviewed_by::text) AS by FROM place_history_attestations
            WHERE source_key = 'krasheninnikov-1755' GROUP BY status ORDER BY status`)).rows;
        const owner = (await pool.query<{ id: string }>(
          `INSERT INTO users (email, name, role, password_hash) VALUES ('history-owner@example.invalid', 'Проба', 'admin', 'x') RETURNING id::text`)).rows[0]!.id;
        const total = file.passages.length;
        try {
          await pool.query(m1629);
          expect(await statuses(), 'записи 1530 в журнале нет').toEqual([{ status: 'pending', n: total, by: null }]);
          await pool.query(`INSERT INTO audit_log (entity_type, entity_id, action, data, created_at)
                            VALUES ('user', $1::uuid, 'role_change', '{"role":"admin","changedBy":"migration 1530"}'::jsonb, NOW())`, [owner]);
          await pool.query(`UPDATE users SET role = 'tourist' WHERE id::text = $1`, [owner]);
          await pool.query(m1629);
          expect(await statuses(), 'уже не администратор').toEqual([{ status: 'pending', n: total, by: null }]);
          // Переключился в кабинет туриста, администратор — в списке своих ролей: это он же.
          await pool.query(`UPDATE users SET preferences = '{"roles":["admin","tourist"]}'::jsonb WHERE id::text = $1`, [owner]);
          const [one, weak] = (await pool.query<{ id: string }>(`SELECT id::text FROM place_history_attestations WHERE source_key = 'krasheninnikov-1755' ORDER BY id LIMIT 2`)).rows;
          await pool.query(`UPDATE place_history_attestations SET status = 'rejected', reject_reason = 'проба' WHERE id = $1`, [one!.id]);
          await pool.query(`UPDATE place_history_attestations SET match_signals = '[{"kind":"name","detail":"а"},{"kind":"name","detail":"б"}]' WHERE id = $1`, [weak!.id]);
          await pool.query(m1629);
          await pool.query(m1629); // повтор ничего не меняет и в журнал не пишет
          expect(await statuses()).toEqual([
            { status: 'approved', n: total - 2, by: owner }, { status: 'pending', n: 1, by: null }, { status: 'rejected', n: 1, by: null }]);
          const log = (await pool.query<{ ids: number[]; reason: string }>(
            `SELECT data->'ids' AS ids, data->>'reason' AS reason FROM audit_log WHERE action = 'history_passages_approved' AND entity_id::text = $1`, [owner])).rows;
          expect(log.map((l) => [l.ids.length, l.reason])).toEqual([[total - 2, 'слово владельца 29.12 «одобрить»']]);
        } finally {
          await pool.query(`DELETE FROM audit_log WHERE entity_id::text = $1`, [owner]);
          await pool.query(`DELETE FROM users WHERE id::text = $1`, [owner]);
          await pool.query(`UPDATE place_history_attestations SET status = 'pending', reject_reason = NULL, reviewed_by = NULL, reviewed_at = NULL
                             WHERE source_key = 'krasheninnikov-1755'`);
        }

        // 1632: на проде 1629 не одобрила ничего — след 1530 не сработал. Владелец —
        // отправитель своих пробных SOS; следы на двух людей — не одобрено ничего.
        const m1632 = readFileSync(join(process.cwd(), 'migrations', '1632_approve_krasheninnikov_passages_owner_found.sql'), 'utf8');
        const person = async (email: string, role: string, roles: string[]) => (await pool.query<{ id: string }>(
          `INSERT INTO users (email, name, role, password_hash, preferences) VALUES ($1, 'Проба', $2, 'x', jsonb_build_object('roles', $3::jsonb)) RETURNING id::text`,
          [email, role, JSON.stringify(roles)])).rows[0]!.id;
        const [boss, other, guest] = [
          await person('history-boss@example.invalid', 'tourist', ['admin', 'tourist']),
          await person('history-other@example.invalid', 'admin', ['admin']),
          await person('history-guest@example.invalid', 'tourist', ['tourist'])];
        const sos = async (user: string, at: string) => pool.query(
          `INSERT INTO sos_events (user_id, status, origin_class, created_at) VALUES ($1::uuid, 'false_alarm', 'authenticated', $2::timestamptz)`, [user, at]);
        const reset = async () => {
          await pool.query(`DELETE FROM sos_events WHERE user_id::text = ANY($1::text[])`, [[boss, other, guest]]);
          await pool.query(`DELETE FROM audit_log WHERE entity_id::text = ANY($1::text[])`, [[boss, other, guest]]);
          await pool.query(`UPDATE place_history_attestations SET status = 'pending', reviewed_by = NULL, reviewed_at = NULL WHERE source_key = 'krasheninnikov-1755'`);
        };
        const switched = async (user: string, at: string) => pool.query(
          `INSERT INTO audit_log (entity_type, entity_id, action, data, created_at) VALUES ('user', $1::uuid, 'role_switch', '{"from":"tourist","to":"admin"}', $2::timestamptz)`, [user, at]);
        const waiting = [{ status: 'pending', n: total, by: null }];
        // Отрывок weak после сцены 1629 держится на одном роде признаков — он не одобряется.
        const approvedBy = (id: string) => [{ status: 'approved', n: total - 1, by: id }, { status: 'pending', n: 1, by: null }];
        try {
          await pool.query(m1632);
          expect(await statuses(), 'следов нет').toEqual(waiting);

          await sos(guest, '2026-12-24T00:31:00Z'); // турист в те же минуты — не владелец
          await sos(other, '2026-12-24T00:40:00Z'); // администратор, но вне окна
          await pool.query(m1632);
          expect(await statuses(), 'турист и чужое время').toEqual(waiting);

          await sos(boss, '2026-12-24T00:31:00Z');
          await sos(boss, '2026-12-24T00:32:00Z');
          await switched(other, '2026-12-01T15:00:00Z'); // SOS главнее переключения
          await pool.query(m1632);
          await pool.query(m1632);
          expect(await statuses()).toEqual(approvedBy(boss));
          expect((await pool.query(`SELECT data->>'ownerFoundBy' AS how FROM audit_log WHERE action = 'history_passages_approved' AND entity_id::text = $1`, [boss])).rows)
            .toEqual([{ how: 'пробные SOS' }]);

          await reset();
          await sos(boss, '2026-12-24T00:31:00Z');
          await sos(other, '2026-12-24T00:32:00Z');
          await pool.query(m1632);
          expect(await statuses(), 'два администратора в одном окне').toEqual(waiting);

          await reset();
          await switched(other, '2026-12-01T10:00:00Z'); // до выката 1530
          await switched(boss, '2026-12-01T15:00:00Z');
          await pool.query(m1632);
          expect(await statuses(), 'запасной след').toEqual(approvedBy(boss));
        } finally {
          await reset();
          await pool.query(`DELETE FROM users WHERE id::text = ANY($1::text[])`, [[boss, other, guest]]);
        }

        // Ждёт проверки или одобрено без проверяющего — имя не находит ничего.
        expect(await find('Колкокро')).toEqual([]);
        await setStatus('approved', null);
        expect(await find('Колкокро')).toEqual([]);

        await setStatus('approved', ADMIN);
        expect(await find('  колкокро ')).toEqual([expect.objectContaining({ title: lake.placeName, old_name: { name: 'Колкокро', year: 1755 } })]);
        expect((await find(lake.placeName))[0]!.old_name).toBeNull();
        // Часть старого имени — не имя.
        const part = await find('Колко');
        expect(part.map((r) => r.title)).not.toContain(lake.placeName);
        expect(part.every((r) => r.old_name === null)).toBe(true);
        const info = await placeInfoForKuzmich('Колкокро');
        expect(info).toContain('«Колкокро» — старое имя (книга 1755 г.)');
        expect(info).toContain(lake.placeName);
        expect(info).toContain('1737–1741 гг.');

        // Так сейчас зовётся другое место — старое имя молчит, находится то место.
        await pool.query(`INSERT INTO places (id, ark_id, name, lat, lng, is_visible, location_type)
                          VALUES ('tp-old-name-twin', gen_random_uuid(), 'Колкокро', 53, 158, TRUE, 'lake')`);
        const twin = await find('Колкокро');
        expect(twin.map((r) => [r.title, r.old_name])).toEqual([['Колкокро', null]]);
        // То же, когда имя занято псевдонимом другого места.
        await pool.query(`UPDATE places SET name = 'Озеро с псевдонимом' WHERE id = 'tp-old-name-twin'`);
        await pool.query(`INSERT INTO place_aliases (place_id, alias) VALUES ('tp-old-name-twin', 'Колкокро')`);
        expect((await find('Колкокро')).map((r) => [r.title, r.old_name])).toEqual([['Озеро с псевдонимом', null]]);
        await pool.query(`DELETE FROM place_aliases WHERE place_id = 'tp-old-name-twin'`);

        // Скрытое место по старому имени не находится и агенту.
        await pool.query(`UPDATE places SET is_visible = FALSE WHERE id = $1`, [lake.placeId]);
        expect(await find('Колкокро')).toEqual([]);
        expect(await placeInfoForKuzmich('Колкокро')).toBeNull();
      } finally {
        await pool.query(`DELETE FROM place_history_attestations WHERE source_key = 'krasheninnikov-1755'`);
        await pool.query(`DELETE FROM place_aliases WHERE place_id = 'tp-old-name-twin'`);
        await pool.query(`UPDATE places SET is_visible = TRUE WHERE id = $1`, [lake.placeId]);
        await pool.query(`DELETE FROM places WHERE id = ANY($1::text[]) OR id = 'tp-old-name-twin'`, [madeHere]);
      }
    });

    it('туры места не прочитались — «failed» и SQLSTATE в логе; карточка места отвечает 200', async () => {
      const { loadPlaceTours } = await import('@/lib/places/place-tours');
      const { pool: appPool } = await import('@/lib/db-pool');
      const spy = vi.spyOn(appPool, 'query').mockRejectedValueOnce(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }) as never);
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        expect(await loadPlaceTours('tp-place-many')).toEqual({ state: 'failed' });
        expect(err.mock.calls.find((c) => String(c[0]).includes('[place-tours]'))?.[1]).toMatchObject({ sqlstate: '57014' });
      } finally {
        spy.mockRestore();
        err.mockRestore();
      }
    });

    it('1344: связи по сверке названий; выбор человека не тронут; облёт снят; переименованное место — нет; повтор ничего не меняет', async () => {
      const m1344 = readFileSync(join(process.cwd(), 'migrations', '1344_tour_main_place_verified.sql'), 'utf8');
      // Места — с id и именами из списка 1344; одно переименовано.
      const PL: Array<[string, string]> = [
        ['2886ce3b-0753-41fb-bacc-f80e3f75d1aa', 'Вулкан Горелый'],
        ['2bf92082-0daf-4770-8031-a51c0f355be8', 'Дачные горячие источники'],
        ['c4310d06-2b6c-4b6e-af3a-b0c7cd678ebe', 'Вачкажец (переименовано)'],
        ['tp-place-vilyuchinsky', 'Вулкан Вилючинский'],
      ];
      for (const [pid, name] of PL) {
        await pool.query(
          `INSERT INTO places (id, ark_id, name, slug, lat, lng, is_visible, location_type)
           VALUES ($1::text, gen_random_uuid(), $2::text, $1::text, 52.7, 158.3, TRUE, 'volcano')
           ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, is_visible = TRUE, merged_into_id = NULL`,
          [pid, name],
        );
      }
      const T = {
        gorelyM: 'mestechko-vulkan-gorelyy',
        gorelyZ: 'zaporozhets-vulkan-gorelyy',
        preset: 'lagexp-dachnye-goryachie-istochniki-na-vnedorozhnike-tank-300',
        oblet: 'mestechko-oblet-vilyuchinskiy-mutnovskiy-gorelyy',
        renamed: 'mestechko-vachkazhets',
      };
      const present = (await pool.query<{ slug: string }>(
        `SELECT slug FROM operator_tours WHERE slug = ANY($1::text[]) AND deleted_at IS NULL`, [Object.values(T)],
      )).rows.map((x) => x.slug).sort();
      // Туры заведены миграциями 1217, 1338, 1339 при постройке схемы — сцена на них.
      expect(present).toEqual(Object.values(T).sort());
      await pool.query(
        `UPDATE operator_tours SET main_place_id = NULL, main_place_source = NULL WHERE slug = ANY($1::text[])`,
        [[T.gorelyM, T.gorelyZ, T.renamed]],
      );
      await pool.query(`UPDATE operator_tours SET main_place_id = 'tp-place-pick', main_place_source = 'operator' WHERE slug = $1`, [T.preset]);
      await pool.query(`UPDATE operator_tours SET main_place_id = 'tp-place-vilyuchinsky', main_place_source = 'coords_equal' WHERE slug = $1`, [T.oblet]);

      await pool.query(m1344);
      const snap = async () => Object.fromEntries((await pool.query<{ slug: string; main_place_id: string | null; main_place_source: string | null }>(
        `SELECT slug, main_place_id, main_place_source FROM operator_tours WHERE slug = ANY($1::text[])`, [Object.values(T)],
      )).rows.map((x) => [x.slug, [x.main_place_id, x.main_place_source]]));
      const expected = {
        [T.gorelyM]: ['2886ce3b-0753-41fb-bacc-f80e3f75d1aa', 'verified'],
        [T.gorelyZ]: ['2886ce3b-0753-41fb-bacc-f80e3f75d1aa', 'verified'],
        [T.preset]: ['tp-place-pick', 'operator'],
        [T.oblet]: [null, null],
        [T.renamed]: [null, null],
      };
      expect(await snap()).toEqual(expected);
      await pool.query(m1344);
      expect(await snap()).toEqual(expected);
      // Связь, поставленная человеком на облёт, повтором не снимается.
      await pool.query(`UPDATE operator_tours SET main_place_id = 'tp-place-vilyuchinsky', main_place_source = 'admin' WHERE slug = $1`, [T.oblet]);
      await pool.query(m1344);
      expect((await snap())[T.oblet]).toEqual(['tp-place-vilyuchinsky', 'admin']);
      await expect(pool.query(`UPDATE operator_tours SET main_place_source = 'guess' WHERE slug = $1`, [T.gorelyM]))
        .rejects.toMatchObject({ code: '23514' });

      // Карточка Горелого: туры обеих компаний. С 21.11 по 25.11 тура
      // «Местечка» здесь не было (оператор на паузе); 25.11 пауза снята —
      // слово владельца «Сними паузу».
      const { loadPlaceTours } = await import('@/lib/places/place-tours');
      const r = await loadPlaceTours('2886ce3b-0753-41fb-bacc-f80e3f75d1aa');
      expect(r.state).toBe('ok');
      if (r.state === 'ok') {
        expect(r.offers.map((o) => o.slug).sort()).toEqual([T.gorelyM, T.gorelyZ].sort());
      }
    });

    it('слияние мест (carryTourMainPlace): тур едет к оставшемуся месту, источник сохраняется', async () => {
      await pool.query(
        `INSERT INTO places (id, ark_id, name, slug, lat, lng, is_visible, location_type)
         VALUES ('tp-place-dup', gen_random_uuid(), 'Дубль места', 'tp-place-dup', 60.1, 165.1, TRUE, 'volcano'),
                ('tp-place-keep', gen_random_uuid(), 'Каноническое место', 'tp-place-keep', 60.1, 165.1, TRUE, 'volcano')`,
      );
      await pool.query(
        `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                     min_participants, max_participants, duration_hours, is_active, is_published,
                                     main_place_id, main_place_source)
         VALUES ($1, 'TP тур дубля', 'tp-dup-tour', 'tp_dup', 5000, 'per_person', 1, 10, 8, TRUE, TRUE, 'tp-place-dup', 'verified')`,
        [TP.id],
      );
      const { carryTourMainPlace } = await import('@/lib/places/merge-carry');
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        expect(await carryTourMainPlace(client, 'tp-place-keep', 'tp-place-dup')).toBe(1);
        // merged_into_id — uuid (как в сцене выше, ark_id оставшегося): дубль уходит с витрины.
        await client.query(`UPDATE places SET merged_into_id = (SELECT ark_id FROM places WHERE id = 'tp-place-keep'), merged_at = NOW() WHERE id = 'tp-place-dup'`);
        await client.query('COMMIT');
      } finally {
        client.release();
      }
      expect(await linkOf('tp-dup-tour')).toEqual({ main_place_id: 'tp-place-keep', main_place_source: 'verified' });
      const { loadPlaceTours } = await import('@/lib/places/place-tours');
      const keep = await loadPlaceTours('tp-place-keep');
      expect(keep.state === 'ok' && keep.offers.map((o) => o.slug)).toEqual(['tp-dup-tour']);
    });

    // ── 25.12, #4588: место из программы тура (миграция 1578) ───────────────
    describe('место из программы тура (operator_tour_places, 1578)', () => {
      const TOP16 = { tolbachik: 'vulkan-tolbachik', camel: 'ekstruziya-verblyud', bay: 'avachinskaya-buhta', forest: 'mertvyj-les' };
      const sql1578 = readFileSync(join(process.cwd(), 'migrations', '1578_operator_tour_places.sql'), 'utf8');
      const setCamel = (published: boolean) => pool.query(
        `UPDATE operator_tours SET is_published = $1
          WHERE slug IN ('zaporozhets-avachinskiy-pereval-verblyud', 'zaporozhets-verblyud-plyazh')`, [published]);
      const slugsAt = async (placeId: string) => {
        const { loadPlaceTours, goesToPlace } = await import('@/lib/places/place-tours');
        const r = await loadPlaceTours(placeId);
        if (r.state === 'failed') throw new Error('туры места не прочитаны');
        return r.state === 'ok' ? r.offers.filter(goesToPlace).map((o) => o.slug).sort() : [];
      };

      beforeAll(async () => {
        for (const slug of Object.values(TOP16)) {
          await pool.query(
            `INSERT INTO places (id, ark_id, name, slug, lat, lng, is_visible, location_type)
             VALUES ($1::text, gen_random_uuid(), $1::text, $1::text, 55.1, 160.1, TRUE, 'volcano')`,
            [slug],
          );
        }
        // Миграция 1338 заводит туры к Верблюду черновиками; на проде они на витрине (сверено 25.12).
        await setCamel(true);
      });
      afterAll(async () => { await setCamel(false); });

      it('туры встают на четыре карточки; главное место тура не меняется; повтор ничего не добавляет', async () => {
        const main = async () => (await pool.query(
          `SELECT slug, main_place_id, main_place_source, route_id FROM operator_tours ORDER BY id`,
        )).rows;
        const before = await main();
        await pool.query(sql1578);
        await pool.query(sql1578);
        expect(await main()).toEqual(before);
        expect((await pool.query(
          'SELECT COUNT(*)::int AS n FROM operator_tour_places WHERE place_id = ANY($1)', [Object.values(TOP16)])).rows[0].n).toBe(16);
        const tolbachik = [
          'mestechko-tolbachik-standard', 'mestechko-vertolet-tolbachik', 'volcanoesland-ploskiy-tolbachik',
          'volcanoesland-treking-vokrug-ploskogo-tolbachika', 'zaporozhets-tolbachik-4-dnya',
        ];
        expect(await slugsAt(TOP16.tolbachik)).toEqual(tolbachik);
        expect(await slugsAt(TOP16.forest)).toEqual([...tolbachik, 'volcanoesland-treking-podnozhie-klyuchevskoy'].sort());
        expect(await slugsAt(TOP16.camel)).toEqual([
          'mestechko-avachinskiy-pereval', 'zaporozhets-avachinskiy-pereval-verblyud', 'zaporozhets-verblyud-plyazh',
        ]);
        expect(await slugsAt(TOP16.bay)).toEqual([
          'lagexp-obljot-avachinskoj-bukhty-i-avachinskogo-vulkana-timonovskie-istochniki',
          'volcanoesland-kurilskoe-ozero-dolina-geyzerov-gorelyy-avacha',
        ]);
      });

      it('Узон (1647): туры с высадкой в кальдере — на карточке; повтор и скрытое место ничего не добавляют', async () => {
        const sql1647 = readFileSync(join(process.cwd(), 'migrations', '1647_uzon_tours_in_program.sql'), 'utf8');
        await pool.query(
          `INSERT INTO places (id, ark_id, name, slug, lat, lng, is_visible, location_type)
           VALUES ('uzon', gen_random_uuid(), 'Узон', 'uzon', 54.512, 159.917, FALSE, 'volcano')`,
        );
        try {
          await pool.query(sql1647);
          expect((await pool.query(`SELECT 1 FROM operator_tour_places WHERE place_id = 'uzon'`)).rowCount).toBe(0);
          await pool.query(`UPDATE places SET is_visible = TRUE WHERE id = 'uzon'`);
          await pool.query(sql1647);
          await pool.query(sql1647);
          expect(await slugsAt('uzon')).toEqual([
            'mestechko-dolina-geyzerov', 'volcanoesland-dolina-geyzerov-kaldera-uzon',
            'volcanoesland-kurilskoe-ozero-dolina-geyzerov-gorelyy-avacha',
          ]);
        } finally {
          await pool.query(`DELETE FROM operator_tour_places WHERE place_id = 'uzon'`);
          await pool.query(`DELETE FROM places WHERE id = 'uzon'`);
        }
      });

      it('1650: водопад на одной карточке со связями и обоими именами, статья без двойника, каждый тур найден; повтор ничего не меняет', async () => {
        const sql1650 = readFileSync(join(process.cwd(), 'migrations', '1650_tour_program_places_waterfall_twin.sql'), 'utf8');
        const wanted = [...sql1650.matchAll(/^ {2}\('([a-z0-9-]+)', '([a-z0-9-]+)', '[^']+'\)/gm)].map((m) => ({ tour: m[1]!, place: m[2]! }));
        expect(wanted.length).toBeGreaterThan(100);
        const TWIN = 'vodopad-snezhnyj-bars';
        const KEEP = 'vodopad-spokojnyj';
        const HIDDEN = 'kamen-ambon';
        const KEEP_ID = 'a532f015-d208-48d7-8a26-01345a0e1edc';
        const NAMES: Record<string, string> = { [TWIN]: 'Водопад Снежный барс', [KEEP]: 'Водопад Спокойный' };
        const slugs = [...new Set([...wanted.map((w) => w.place), TWIN])];
        const mine = slugs.filter((x) => x !== TOP16.camel);
        const idOf = (slug: string) => (slug === KEEP ? KEEP_ID : slug);
        await pool.query('DELETE FROM places WHERE slug = ANY($1) OR id = $2', [mine, KEEP_ID]);
        for (const slug of mine) {
          await pool.query(
            `INSERT INTO places (id, ark_id, name, slug, lat, lng, is_visible, location_type)
             VALUES ($1::text, gen_random_uuid(), $2, $3, 55.2, 160.2, $4, 'waterfall')`,
            [idOf(slug), NAMES[slug] ?? slug, slug, slug !== HIDDEN]);
        }
        const route = async (slug: string) => (await pool.query<{ id: string }>(
          `INSERT INTO kamchatka_routes (category, title, slug, is_visible) VALUES ('trekking', $1, $1, TRUE) RETURNING id::text`, [slug])).rows[0]!.id;
        const both = await route('t1650-both');
        const only = await route('t1650-only');
        const link = (r: string, slug: string, kind: string) => pool.query(
          'INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES ($1::uuid, $2, 0, $3)', [r, idOf(slug), kind]);
        await link(both, KEEP, 'nearby');
        await link(both, TWIN, 'waypoint');
        await link(only, TWIN, 'nearby');
        await pool.query(`INSERT INTO articles (slug, title, body) VALUES ('vodopady', 'Водопады', 'прежний текст') ON CONFLICT (slug) DO NOTHING`);
        await pool.query(readFileSync(join(process.cwd(), 'migrations', '1471_articles_rewritten_texts.sql'), 'utf8'));
        const body = async () => (await pool.query<{ body: string; updated_at: Date }>(`SELECT body, updated_at FROM articles WHERE slug = 'vodopady'`)).rows[0]!;
        const linked = async () => (await pool.query<{ tour: string; place: string }>(
          `SELECT t.slug AS tour, p.slug AS place FROM operator_tour_places tp
             JOIN operator_tours t ON t.id = tp.tour_id JOIN places p ON p.id = tp.place_id
            WHERE p.slug = ANY($1) ORDER BY 2, 1`, [mine])).rows;
        try {
          expect((await body()).body).toContain(TWIN);
          await pool.query(sql1650);
          const first = { links: await linked(), article: await body() };
          await pool.query(sql1650);
          expect({ links: await linked(), article: await body() }).toEqual(first);

          // Каждый названный тур найден; скрытое место связи не получает. Два тура заведены
          // партнёрами на проде, миграций у них нет.
          const PROD_ONLY = ['mys-mayachnyj-i-halaktyrskij-plyazh', 'splav-bystraya'];
          const key = (w: { tour: string; place: string }) => `${w.place} <- ${w.tour}`;
          expect(first.links.map(key).sort())
            .toEqual(wanted.filter((w) => w.place !== HIDDEN && w.place !== TOP16.camel && !PROD_ONLY.includes(w.tour)).map(key).sort());
          expect(await slugsAt('kanon-opasnyj')).toEqual(['zaporozhets-kanyon-opasnyy-dachnye']);
          // Тур Запорожца миграция заводит черновиком — на карточке в тесте его нет, связь выше есть.
          expect(await slugsAt(KEEP_ID)).toEqual(['mestechko-dachnye-istochniki']);

          const { resolveMergedTarget } = await import('@/lib/places/aliases');
          expect((await resolveMergedTarget(TWIN))?.canonical).toBe(KEEP);
          expect((await pool.query('SELECT name, is_visible FROM places WHERE slug = ANY($1) ORDER BY slug', [[TWIN, KEEP]])).rows).toEqual([
            { name: 'Водопад Снежный барс', is_visible: false }, { name: 'Водопад Спокойный (Снежный барс)', is_visible: true },
          ]);
          expect((await pool.query<{ alias: string }>('SELECT alias FROM place_aliases WHERE place_id = $1 ORDER BY alias', [KEEP_ID])).rows.map((r) => r.alias))
            .toEqual(['Водопад Снежный барс', 'Водопад Спокойный']);
          const waypoints = await pool.query(
            'SELECT route_id::text AS r, place_id AS p, link_kind AS k FROM route_waypoints WHERE route_id::text = ANY($1) ORDER BY link_kind DESC', [[both, only]]);
          expect(waypoints.rows).toEqual([{ r: both, p: KEEP_ID, k: 'waypoint' }, { r: only, p: KEEP_ID, k: 'nearby' }]);

          expect(first.article.body).not.toMatch(/vodopad-snezhnyj-bars|14 (мест|водопад)|64 км, к юго-западу/);
          expect(first.article.body).toContain('| [Снежный барс (Спокойный)](https://vedarai.ru/places/vodopad-spokojnyj) | 49 км');
          expect(first.article.body).toMatch(/В подборке Ведара 13 водопадов[^\n]*\n\nВ подборку входят[^\n]*Снежный барс \(Спокойный\), Тахколоч/);
        } finally {
          await pool.query('DELETE FROM kamchatka_routes WHERE id::text = ANY($1)', [[both, only]]);
          await pool.query('DELETE FROM operator_tour_places WHERE place_id = ANY($1)', [mine.map(idOf)]);
          await pool.query(
            `DELETE FROM operator_tour_places tp USING operator_tours t
              WHERE t.id = tp.tour_id AND tp.place_id = $1 AND t.slug = ANY($2)`,
            [TOP16.camel, wanted.filter((w) => w.place === TOP16.camel).map((w) => w.tour)]);
          await pool.query('DELETE FROM place_aliases WHERE place_id = $1', [KEEP_ID]);
          await pool.query('DELETE FROM places WHERE slug = ANY($1)', [mine]);
          await pool.query(`DELETE FROM articles WHERE slug = 'vodopady'`);
        }
      });

      it('снятый тур на карточку места по программе не попадает', async () => {
        await pool.query(`UPDATE operator_tours SET is_published = FALSE WHERE slug = 'zaporozhets-verblyud-plyazh'`);
        try {
          expect(await slugsAt(TOP16.camel)).not.toContain('zaporozhets-verblyud-plyazh');
        } finally {
          await pool.query(`UPDATE operator_tours SET is_published = TRUE WHERE slug = 'zaporozhets-verblyud-plyazh'`);
        }
      });

      it('слияние мест: программа тура едет к оставшемуся месту, общий тур не двоится', async () => {
        const { carryTourMainPlace } = await import('@/lib/places/merge-carry');
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await carryTourMainPlace(client, TOP16.tolbachik, TOP16.forest);
          const left = await client.query<{ place_id: string; n: number }>(
            `SELECT place_id, COUNT(*)::int AS n FROM operator_tour_places
              WHERE place_id = ANY($1::text[]) GROUP BY place_id`, [[TOP16.tolbachik, TOP16.forest]]);
          expect(left.rows).toEqual([{ place_id: TOP16.tolbachik, n: 6 }]);
        } finally {
          await client.query('ROLLBACK');
          client.release();
        }
      });
    });

    // ── 29.10, «1в 2б 3 да»: выбор тура по названию и «ещё N» на карточке ───
    it('резолвер на схеме прода: туры двух компаний — неоднозначно, место у кандидатов, ссылка на туры места', async () => {
      const B = 'b1100000-0000-4000-8000-0000000000b2';
      await pool.query(
        `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
         VALUES ($1, 'Тест Вторая Компания', 'operator', '{}'::jsonb, 'test-tp-second', TRUE, FALSE, 'active')`,
        [B],
      );
      const other = (await pool.query<{ id: string }>(
        `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                     min_participants, max_participants, duration_hours, is_active, is_published,
                                     main_place_id, main_place_source)
         VALUES ($1, 'TP многих у второй', 'tp-many-second', 'tp_many', 7000, 'per_group', 1, 10, 8, TRUE, TRUE, 'tp-place-many', 'admin')
         RETURNING id::text`,
        [B],
      )).rows[0].id;

      const { resolveTourChoice } = await import('@/lib/kuzmich/tour-availability-tool');
      const choice = await resolveTourChoice('TP многих');
      expect(choice.kind).toBe('ambiguous');
      if (choice.kind !== 'ambiguous') return;
      // Восемь туров витрины к месту (семь первой компании и один второй); черновика нет.
      expect(choice.candidates).toHaveLength(8);
      expect(choice.candidates.map((c) => c.id)).toContain(Number(other));
      expect(choice.candidates.map((c) => c.slug)).not.toContain('tp-many-draft');
      expect(new Set(choice.candidates.map((c) => c.operator_name))).toEqual(new Set([TP.name, 'Тест Вторая Компания']));
      expect(choice.candidates.every((c) => c.place?.id === 'tp-place-many' && c.place?.slug === 'tp-place-many')).toBe(true);
      // Первый — тур со свободной датой (правило 1в), а не короче название или дешевле.
      expect(choice.candidates[0].nearest_free_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);

      const { tourChoiceTarget } = await import('@/lib/mcp/handoff-targets');
      expect(tourChoiceTarget(choice)).toEqual({ targetType: 'place', targetPath: '/places/tp-place-many#tours' });

      // По номеру — один тур той же компании.
      const one = await resolveTourChoice(other);
      expect(one.kind === 'one' && one.tour.operator_name).toBe('Тест Вторая Компания');

      // «К месту ещё N предложений»: восемь туров к месту, без самого тура — семь.
      const { loadPlaceOffersForTour } = await import('@/lib/places/place-tours');
      const offers = await loadPlaceOffersForTour({ id: other, main_place_id: 'tp-place-many' });
      expect(offers).toEqual({
        state: 'ok', others: 7,
        place: { id: 'tp-place-many', name: 'Место многих туров', slug: 'tp-place-many', ark_id: expect.any(String) },
      });
      // Скрытое место и тур без связи — строки нет.
      expect(await loadPlaceOffersForTour({ id: other, main_place_id: 'tp-place-hidden' })).toEqual({ state: 'none' });
      expect(await loadPlaceOffersForTour({ id: other, main_place_id: null })).toEqual({ state: 'none' });

      // Карточка тура несёт main_place_id — по нему строится строка.
      const { getTourForCard } = await import('@/lib/tours/tour-detail-query');
      expect((await getTourForCard(Number(other)))?.main_place_id).toBe('tp-place-many');
    });

    // ── 29.10, ловушка MCP name-search: имя продавца и часть слов ───────────
    // До 29.10 резолвер не знал имён продавцов: фамилия гида давала «тура
    // нет», имя компании из двух слов — туры ДРУГОЙ компании по общему слову,
    // а совпадение одной основы из двух у одной компании — «один тур» и
    // заявку ей. Здесь — на схеме прода, три продавца (гид с авторскими
    // турами, компания с отличительным именем, компания с именем из общих
    // слов) и партнёр с одним черновиком. Имена вымышленные.
    it('резолвер на схеме прода: продавец по имени — его туры; имя из общих слов не прячет чужие; черновик не делает продавцом; часть слов — не «один тур»', async () => {
      const P = {
        guide: { id: 'b1100000-0000-4000-8000-0000000000d1', name: 'Савва Кедровец', category: 'guide', slug: 'test-ns-guide' },
        zaimka: { id: 'b1100000-0000-4000-8000-0000000000d2', name: 'Тихая Заимка', category: 'operator', slug: 'test-ns-zaimka' },
        north: { id: 'b1100000-0000-4000-8000-0000000000d3', name: 'Северная Рыбалка', category: 'operator', slug: 'test-ns-north' },
        drafty: { id: 'b1100000-0000-4000-8000-0000000000d4', name: 'Глухой Распадок', category: 'operator', slug: 'test-ns-drafty' },
        // Имя с «ё», слово которого стоит у ДРУГОЙ компании (ревью 29.10).
        lake: { id: 'b1100000-0000-4000-8000-0000000000d5', name: 'Озёрная Падь', category: 'operator', slug: 'test-ns-lake' },
      };
      for (const x of Object.values(P)) {
        await pool.query(
          `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
           VALUES ($1, $2, $3, '{}'::jsonb, $4, TRUE, FALSE, 'active')`,
          [x.id, x.name, x.category, x.slug],
        );
      }
      const tour = async (
        owner: string, title: string, slug: string, published: boolean, location: string | null = null, short: string | null = null,
      ) => (await pool.query<{ id: string }>(
        `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                     min_participants, max_participants, duration_hours, is_active, is_published, location_name,
                                     short_description)
         VALUES ($1, $2, $3, 'trekking', 9000, 'per_person', 1, 10, 8, TRUE, $4, $5, $6)
         RETURNING id::text`,
        [owner, title, slug, published, location, short],
      )).rows[0].id;
      const ids = {
        alder: await tour(P.guide.id, 'NS Перевал Ольховый', 'test-ns-alder', true, 'Ольховый'),
        crystal: await tour(P.guide.id, 'NS Озеро Хрустальное', 'test-ns-crystal', true, null, 'нерка и медведи у истока'),
        guideDraft: await tour(P.guide.id, 'NS Черновик гида', 'test-ns-guide-draft', false),
        seal: await tour(P.zaimka.id, 'NS Бухта Тюленья', 'test-ns-seal', true),
        channel: await tour(P.zaimka.id, 'NS Рыбалка на северной протоке', 'test-ns-channel', true, null, 'вдоль озёрной протоки'),
        // Имя продавца в скобках СВОЕГО тура: отличительность судится по чужим турам.
        cape: await tour(P.zaimka.id, 'NS Мыс Скалистый (Тихая Заимка)', 'test-ns-cape', true),
        raft: await tour(P.north.id, 'NS Сплав с ночёвкой', 'test-ns-raft', true),
        cloudberry: await tour(P.drafty.id, 'NS Морошковая падь', 'test-ns-cloudberry', false),
        spring: await tour(P.lake.id, 'NS Падь у ключа', 'test-ns-spring', true),
      };
      const sorted = (xs: Array<number | string>) => xs.map(Number).sort((a, b) => a - b);
      try {
        const { resolveTourChoice, resolveTourByQuery } = await import('@/lib/kuzmich/tour-availability-tool');
        const { executeKuzmichTool } = await import('@/lib/kuzmich/core');

        // Фамилия гида — и в именительном, и в родительном: его живые туры, черновика нет.
        for (const q of ['Кедровец', 'Кедровца', 'туры у Саввы Кедровца']) {
          const c = await resolveTourChoice(q);
          expect(c.kind, q).toBe('seller');
          if (c.kind !== 'seller') continue;
          expect(c.sellers.map((x) => [x.name, x.category]), q).toEqual([[P.guide.name, 'guide']]);
          expect(sorted(c.tours.map((t) => t.id)), q).toEqual(sorted([ids.alder, ids.crystal]));
          expect(c.others, q).toBeNull();
        }
        const guideText = await executeKuzmichTool('get_tour_details', { name: 'Кедровца' }, { surface: 'mcp' });
        expect(guideText).toContain(`гид «${P.guide.name}»`);
        expect(guideText).toContain(`ID${ids.alder}`);
        expect(guideText).toContain(`ID${ids.crystal}`);
        expect(guideText).not.toContain(`ID${ids.guideDraft}`);
        expect(guideText).toContain(`/operators/${P.guide.slug}`);
        expect(guideText).not.toContain('Тур на платформе не найден');

        // Отличительное имя компании — её туры, а не чужие по общему слову.
        // Имя стоит и в скобках её же тура: отличительность судится только по
        // чужим турам, и ответ — её список, а не этот тур (ревью 29.10).
        const zaimka = await resolveTourChoice('Тихая Заимка');
        expect(zaimka.kind).toBe('seller');
        if (zaimka.kind === 'seller') {
          expect(zaimka.basis).toBe('own');
          expect(sorted(zaimka.tours.map((t) => t.id))).toEqual(sorted([ids.seal, ids.channel, ids.cape]));
          expect(zaimka.others).toBeNull();
        }

        // Компания и слово ЧУЖОГО тура — не «один тур» другого продавца, а «по словам не нашлось».
        const mixed = await resolveTourChoice('Тихая Заимка Ольховый');
        expect(mixed.kind).toBe('seller');
        if (mixed.kind === 'seller') {
          expect(mixed.rest).toEqual({ text: 'Ольховый', found: false });
          expect(mixed.tours.map((t) => t.id)).not.toContain(Number(ids.alder));
        }
        expect(await resolveTourByQuery('Тихая Заимка Ольховый')).toBeNull();

        // Имя из одних общих слов не поднимает продавца (§0, ревью 29.10): туры
        // всех компаний по словам запроса одним правилом — тур другой компании
        // есть, тур продавца без этих слов — нет (он на его странице).
        const north = await resolveTourChoice('Северная Рыбалка');
        expect(north.kind).toBe('seller');
        if (north.kind === 'seller') {
          expect(north.basis).toBe('words');
          expect(north.tours.map((t) => t.id)).toEqual([Number(ids.channel)]);
        }
        const northText = await executeKuzmichTool('get_tour_details', { name: 'Северная Рыбалка' }, { surface: 'mcp' });
        expect(northText).toContain(`ID${ids.channel}`);
        expect(northText).not.toContain(`ID${ids.raft}`);
        expect(northText).not.toContain('Это имя продавца');
        expect(northText).toContain(`/operators/${P.north.slug}`);
        // С другим словом — продавца в ответе нет вовсе: поиск как без него.
        const northMore = await resolveTourChoice('Северная Рыбалка сплав');
        expect(northMore.kind).toBe('weak');
        expect(await resolveTourByQuery('Северная Рыбалка сплав')).toBeNull();
        // Фраза в названии чужого тура — ответ по названию: общее имя продавца не поднимается.
        const byTitle = await resolveTourChoice('северной протоке');
        expect(byTitle.kind === 'one' && byTitle.tour.id).toBe(Number(ids.channel));

        // Партнёр с одним черновиком — не продавец, и черновик не находится;
        // рядом с живым продавцом он не назван продавцом, а его имя — остаток запроса.
        expect((await resolveTourChoice('Глухой Распадок')).kind).toBe('none');
        const withDraft = await resolveTourChoice('Тихая Заимка Глухой Распадок');
        expect(withDraft.kind === 'seller' && withDraft.sellers.map((x) => x.name)).toEqual([P.zaimka.name]);
        expect(withDraft.kind === 'seller' && withDraft.rest).toEqual({ text: 'Глухой Распадок', found: false });

        // Совпала одна основа из двух у туров одной компании — не «один тур».
        const weak = await resolveTourChoice('Ольховый Несуществующий');
        expect(weak.kind).toBe('weak');
        if (weak.kind === 'weak') {
          expect(weak.candidates.map((t) => t.id)).toEqual([Number(ids.alder)]);
          expect(weak.missing).toEqual(['Несуществующий']);
        }
        expect(await resolveTourByQuery('Ольховый Несуществующий')).toBeNull();
        // Сравнение (ревью 29.10): часть слов и имя продавца — не «один тур»;
        // сравнение не собирается и не выбирает тур за человека, номера — в ответе.
        for (const ref of ['Ольховый Несуществующий', 'Тихая Заимка', 'Северная Рыбалка']) {
          const t = await executeKuzmichTool('compare_tours', { tours: `${ref}; ${ids.crystal}` }, { surface: 'mcp' });
          expect(t, ref).toMatch(new RegExp(`^По запросу «${ref}» [^\\n]*— сравнение не собрано`));
          expect(t, ref).not.toMatch(/^Сравнение \d туров/m);
          expect(t, ref).not.toMatch(/^Цена/m);
        }
        const weakCmp = await executeKuzmichTool('compare_tours', { tours: `Ольховый Несуществующий; ${ids.crystal}` });
        expect(weakCmp).toContain(`- ID${ids.alder} «NS Перевал Ольховый»`);
        const sellerCmp = await executeKuzmichTool('compare_tours', { tours: `Тихая Заимка; ${ids.crystal}` });
        for (const x of [ids.seal, ids.channel, ids.cape]) expect(sellerCmp).toContain(`ID${x}`);
        // Обе основы у одного тура — тур, как раньше.
        const full = await resolveTourChoice('Ольховый перевал');
        expect(full.kind === 'one' && full.tour.id).toBe(Number(ids.alder));

        // Ревью 29.10. «ё» и «е» — одна буква в базе: и у фразы, и у основ.
        for (const q of ['ночевкой сплав', 'ночёвкой сплав', 'ночевкой']) {
          const c = await resolveTourChoice(q);
          expect(c.kind === 'one' && c.tour.id, q).toBe(Number(ids.raft));
        }
        // Слово из описания тура — совпавшее, а не «не найдено».
        const described = await resolveTourChoice('Хрустальное озеро медведи');
        expect(described.kind === 'one' && described.tour.id).toBe(Number(ids.crystal));
        // Слово, которое есть только в другом туре, — «есть в других турах».
        const apart = await resolveTourChoice('Хрустальное озеро Ольховый');
        expect(apart.kind).toBe('weak');
        if (apart.kind === 'weak') {
          expect(apart.apart).toEqual(['Ольховый']);
          expect(apart.missing).toEqual([]);
        }
        // Слово имени с «ё» стоит у ДРУГОЙ компании (через «ё») — не отличительное:
        // часть такого имени продавцом не делает.
        expect((await resolveTourChoice('Озёрная')).kind).not.toBe('seller');
        expect((await resolveTourChoice('Озерная')).kind).not.toBe('seller');
        // Отличительное слово того же имени — продавец.
        const lake = await resolveTourChoice('Падь');
        expect(lake.kind === 'seller' && lake.sellers.map((x) => x.name)).toEqual([P.lake.name]);
      } finally {
        await pool.query(`DELETE FROM operator_tours WHERE slug LIKE 'test-ns-%'`);
        await pool.query(`DELETE FROM partners WHERE id = ANY($1::uuid[])`, [Object.values(P).map((x) => x.id)]);
      }
    });
  });

  /**
   * Сцена годов свободных дат для заголовков витрин
   * (`loadOpenDateYears`, владелец 11.11: «туры на Камчатку 2026? там же есть
   * и 2027»). Тот же отбор, что у ближайшей свободной даты: решает сам SQL —
   * какой год даёт дата на границе окна, учитывается ли отменённая,
   * удалённая, занятая дата, дата снятого с витрины тура, дата за горизонтом
   * в год. В базе есть туры миграций со своими календарями, поэтому каждая
   * проверка спрашивает свой вид активности, а оператор у сцены свой.
   */
  /**
   * Страницы «Сколько стоит поездка» и «Когда ехать» (lib/seo/trip-cost-data,
   * 19.11): тот же предикат витрины — снятый с витрины тур в счёт не попадает,
   * запрос жилья с витринным предикатом выполняется.
   */
  describe('цены и сезоны для страниц «Сколько стоит» и «Когда ехать»', () => {
    const TC_OPERATOR = 'c4100000-0000-4000-8000-000000000001';
    beforeAll(async () => {
      await pool.query(
        `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
         VALUES ($1, 'Тест Цены', 'operator', '{}'::jsonb, 'test-trip-cost', TRUE, TRUE, 'active')`, [TC_OPERATOR]);
      for (const [slug, live] of [['test-cost-live', true], ['test-cost-hidden', false]] as const) {
        await pool.query(
          `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit, min_participants, max_participants,
                                       duration_hours, difficulty, is_active, is_published, season_start, season_end)
           VALUES ($1, $2, $2, 'fishing', 77777, 'per_person', 1, 10, 8, 'easy', TRUE, $3, '2026-06-01', '2026-09-30')`,
          [TC_OPERATOR, slug, live]);
      }
    });

    it('туры: витринный предикат исполняется, снятый тур в счёт не попадает', async () => {
      const { TRIP_COST_TOURS_SQL } = await import('@/lib/seo/trip-cost-data');
      const { rows } = await pool.query<{ base_price: string; price_unit: string; activity_type: string; season_start: string; season_end: string }>(TRIP_COST_TOURS_SQL);
      const mine = rows.filter((r) => r.base_price.startsWith('77777'));
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ price_unit: 'per_person', activity_type: 'fishing', season_start: '2026-06-01', season_end: '2026-09-30' });
    });

    it('жильё: запрос с витринным предикатом выполняется', async () => {
      const { TRIP_COST_STAYS_SQL } = await import('@/lib/seo/trip-cost-data');
      const { rows } = await pool.query<{ price_per_night_from: string | null }>(TRIP_COST_STAYS_SQL);
      expect(Array.isArray(rows)).toBe(true);
    });
  });

  describe('годы свободных дат: тот же отбор, что у ближайшей свободной даты', () => {
    const OY_OPERATOR = 'c3100000-0000-4000-8000-000000000001';
    /** Сегодня по Камчатке — как его считает сам запрос. */
    let today = '';

    async function tour(kind: string, opts: { live?: boolean; maxParticipants?: number } = {}): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                     min_participants, max_participants, duration_hours, difficulty,
                                     is_active, is_published)
         VALUES ($1, $2, $3, $4, 1000, 'per_person', 1, $5, 8, 'easy', TRUE, $6)
         RETURNING id::text`,
        [OY_OPERATOR, `Годы ${kind}`, `test-oy-${kind}-${opts.live === false ? 'hidden' : 'live'}`, kind, opts.maxParticipants ?? 10, opts.live ?? true],
      );
      return rows[0].id;
    }

    /** Дата через `days` дней от сегодняшнего по Камчатке. */
    async function slot(tourId: string, days: number, opts: { cancelled?: boolean; deleted?: boolean } = {}): Promise<string> {
      const { rows } = await pool.query<{ d: string }>(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, deleted_at)
         VALUES ($1, $2::date + $3::int, 2, $4, CASE WHEN $5 THEN NOW() ELSE NULL END)
         RETURNING date::text AS d`,
        [tourId, today, days, opts.cancelled ?? false, opts.deleted ?? false],
      );
      return rows[0].d;
    }

    const yearOf = (d: string) => Number(d.slice(0, 4));

    beforeAll(async () => {
      await pool.query(
        `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
         VALUES ($1, 'Тест Годы', 'operator', '{}'::jsonb, 'test-open-years', TRUE, TRUE, 'active')`,
        [OY_OPERATOR],
      );
      today = (await pool.query<{ d: string }>(`SELECT ((NOW() AT TIME ZONE 'Asia/Kamchatka')::date)::text AS d`)).rows[0].d;
    });

    it('свободные даты в двух годах — оба года, по порядку', async () => {
      const { loadOpenDateYears } = await import('@/lib/tours/nearest-free-date');
      const t = await tour('oy_two');
      const near = await slot(t, 3);
      const far = await slot(t, 300);
      const expected = [...new Set([yearOf(near), yearOf(far)])].sort((a, b) => a - b);
      expect(await loadOpenDateYears({ activityType: 'oy_two' })).toEqual(expected);
    });

    it('прошедшая, отменённая, удалённая дата и дата за горизонтом в год — года не дают', async () => {
      const { loadOpenDateYears } = await import('@/lib/tours/nearest-free-date');
      const t = await tour('oy_none');
      await slot(t, -3);
      await slot(t, 10, { cancelled: true });
      await slot(t, 20, { deleted: true });
      await slot(t, 400);
      expect(await loadOpenDateYears({ activityType: 'oy_none' })).toEqual([]);
    });

    it('дата снятого с витрины тура года не даёт; живого — даёт', async () => {
      const { loadOpenDateYears } = await import('@/lib/tours/nearest-free-date');
      await slot(await tour('oy_hidden', { live: false }), 5);
      expect(await loadOpenDateYears({ activityType: 'oy_hidden' })).toEqual([]);
      const d = await slot(await tour('oy_hidden'), 5);
      expect(await loadOpenDateYears({ activityType: 'oy_hidden' })).toEqual([yearOf(d)]);
    });

    it('места на дату заняты оператором — год не даётся (общее правило занятости)', async () => {
      const { loadOpenDateYears } = await import('@/lib/tours/nearest-free-date');
      const t = await tour('oy_full', { maxParticipants: 2 });
      const d = await slot(t, 12);
      await pool.query(
        `INSERT INTO tour_seat_holds (operator_id, tour_id, hold_date, seats, subject_kind, subject_id, via)
         VALUES ($1, $2, $3::date, 2, 'test', 'oy-full', 'site')`,
        [OY_OPERATOR, t, d],
      );
      expect(await loadOpenDateYears({ activityType: 'oy_full' })).toEqual([]);
    });

    it('на границе окна: дата ровно через год считается своим годом', async () => {
      const { loadOpenDateYears } = await import('@/lib/tours/nearest-free-date');
      const { rows } = await pool.query<{ days: number; y: number }>(
        `SELECT ((($1::date + INTERVAL '1 year')::date) - $1::date)::int AS days,
                EXTRACT(YEAR FROM ($1::date + INTERVAL '1 year'))::int AS y`,
        [today],
      );
      await slot(await tour('oy_edge'), rows[0].days);
      expect(await loadOpenDateYears({ activityType: 'oy_edge' })).toEqual([rows[0].y]);
    });

    it('только туры страницы (tourIds, посадочные 19.11): чужой тур со свободной датой год не даёт', async () => {
      const { loadOpenDateYears } = await import('@/lib/tours/nearest-free-date');
      const mine = await tour('oy_ids');
      const other = await tour('oy_ids_other');
      const d = await slot(mine, 4);
      const far = await slot(other, 300);
      expect(await loadOpenDateYears({ tourIds: [mine] })).toEqual([yearOf(d)]);
      expect(await loadOpenDateYears({ tourIds: [mine, other] })).toEqual([...new Set([yearOf(d), yearOf(far)])].sort((a, b) => a - b));
      expect(await loadOpenDateYears({ tourIds: [] })).toEqual([]);
    });

    it('без вида — весь каталог: наши годы среди прочих, запрос не падает', async () => {
      const { loadOpenDateYears } = await import('@/lib/tours/nearest-free-date');
      expect(await loadOpenDateYears()).not.toBeNull();
      const d = await slot(await tour('oy_all'), 7);
      expect(await loadOpenDateYears()).toEqual(expect.arrayContaining([yearOf(d)]));
    });
  });
});
