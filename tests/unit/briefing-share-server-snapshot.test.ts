// @vitest-environment node
/**
 * Брифинг похода: текст на публичной странице пишет платформа (проверка
 * пишущих маршрутов 02.12, lib/preparation/briefing-compose).
 *
 * До этого дня снимок брифинга целиком присылало устройство, и сервер писал
 * его в базу как есть. Ссылка публичная и создаётся без входа: на странице
 * Ведара с кнопкой 112 можно было показать любой текст под видом названия
 * маршрута и списка «не закрыто», а пять строк снимка не имели предела длины.
 *
 * Судится вызовом: сборщик — на данных, оба роута — с подменённой базой.
 * Сборщик и движок подготовки в тестах настоящие.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ poolQuery: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: mocks.poolQuery } }));

import { POST } from '@/app/api/preparation/share/route';
import { GET } from '@/app/api/preparation/share/[token]/route';
import { composeBriefingSnapshot, planAnswers, readStoredSnapshot } from '@/lib/preparation/briefing-compose';
import { RETURN_TIME_UNREADABLE_TEXT, buildShareRequest } from '@/lib/preparation/briefing-request';
import { RETURN_TIME_PAST_TEXT, RETURN_TIME_TOO_FAR_TEXT } from '@/lib/preparation/briefing';
import { summarizeDomains } from '@/lib/preparation/engine';
import { buildPreparationItems, nextActions, possibleItemTitles } from '@/lib/preparation/engine';
import { PASSPORT_GRADES, passportGradeLabel, type RoutePassport } from '@/lib/routes/passport';
import type { PrepAnswers } from '@/lib/preparation/types';

const ROUTE_ID = '11111111-2222-4333-8444-555555555555';
const TOKEN = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const DB_TITLE = 'Авачинский перевал';
const PARK = 'Природный парк «Налычево»';
/** Чужой текст, которому на странице не место. */
const SPAM = 'Срочно позвоните по номеру 8-900-000-00-00 для подтверждения';
/** Часы сцен: вечер накануне похода. Время возврата в примерах — утро и вечер 14 сентября. */
const NOW = new Date('2026-09-13T20:00:00.000Z');
const DAY = 86_400_000;

let ipSeq = 0;
/** Свой адрес у каждого запроса: предел ссылок с адреса здесь не судится. */
const freshIp = (): string => `10.3.${(ipSeq >> 8) & 255}.${ipSeq++ & 255}`;

function post(raw: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('http://localhost/api/preparation/share', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': freshIp(), ...headers },
    body: raw,
  });
}

/**
 * Что шлёт экран подготовки прежней версии: полный снимок. Телефон в примере
 * стоит на московском времени: человек ввёл 09:00, в проверенное поле ушёл
 * момент (06:00 UTC), а в снимок — ввод как есть, без пояса. Эти два времени
 * нарочно разные моменты: сервер обязан взять проверенное поле.
 */
function clientBody(over: { snapshot?: Record<string, unknown> } & Record<string, unknown> = {}) {
  const { snapshot, ...rest } = over;
  return {
    routeId: ROUTE_ID,
    routeVersion: 1,
    returnBy: '2026-09-14T06:00:00.000Z',
    answers: { duration: 'day', party: 'group' },
    snapshot: {
      routeTitle: DB_TITLE,
      routeVersion: 1,
      routeGrade: 'Трек',
      waypointsCount: 7,
      departureAt: null,
      returnBy: '2026-09-14T09:00',
      duration: 'day',
      party: 'group',
      packReadiness: 'ready',
      preparedDomains: 3,
      totalDomains: 7,
      openActions: ['План по воде', 'Подтвердить трансфер обратно'],
      takenAt: '2020-01-01T00:00:00.000Z',
      ...snapshot,
    },
    ...rest,
  };
}

interface Db {
  route: { id: string; title: string; park_name: string | null; route_version: number } | null;
  stored: Array<Record<string, unknown>>;
  plans: unknown[][];
  eventsFail: boolean;
}

function database(over: Partial<Db> = {}): Db {
  const db: Db = {
    route: { id: ROUTE_ID, title: DB_TITLE, park_name: PARK, route_version: 3 },
    stored: [],
    plans: [],
    eventsFail: false,
    ...over,
  };
  mocks.poolQuery.mockImplementation(async (sql: string, params: unknown[]) => {
    if (/FROM kamchatka_routes/i.test(sql)) return { rows: db.route ? [db.route] : [] };
    if (/INSERT INTO trip_preparation_plans/i.test(sql)) { db.plans.push(params); return { rows: [{ id: 'plan-1' }] }; }
    if (/INSERT INTO trip_preparation_shares/i.test(sql)) {
      db.stored.push(JSON.parse(String(params[1])) as Record<string, unknown>);
      return { rows: [{ token: TOKEN, expires_at: '2026-09-16T06:00:00.000Z' }] };
    }
    if (/INSERT INTO trip_preparation_events/i.test(sql)) {
      if (db.eventsFail) throw Object.assign(new Error('relation does not exist'), { code: '42P01' });
      return { rows: [] };
    }
    throw new Error(`тест не ждал запроса: ${sql}`);
  });
  return db;
}

async function share(body: unknown, headers: Record<string, string> = {}) {
  const res = await POST(post(typeof body === 'string' ? body : JSON.stringify(body), headers));
  return { status: res.status, body: await res.json() as { success: boolean; error?: string; data?: { token: string; path: string } } };
}

function errors(): string {
  return [...vi.mocked(console.error).mock.calls, ...vi.mocked(console.warn).mock.calls]
    .map((call) => call.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')).join('\n');
}

beforeEach(() => {
  mocks.poolQuery.mockReset();
  // Только часы: время возврата судится относительно «сейчас», а таймеры
  // роутам не нужны.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('заголовки, которые умеет писать движок подготовки', () => {
  const passport = (grade: RoutePassport['grade'], parkName: string | null, mchsRequired: boolean): RoutePassport => ({
    grade, source: null, version: 1, waypointsCount: 3, verifiedAt: null, updatedAt: null,
    access: { mchsRequired, mchsPhone: null, parkName, parkApprovalUrl: null }, officialPassportUrl: null,
  });

  it('набор не расходится с движком: что бы движок ни выдал экрану, это есть в наборе', () => {
    const durations: Array<PrepAnswers['duration']> = [undefined, 'under_4h', 'day', 'overnight', 'multi_day'];
    const parties: Array<PrepAnswers['party']> = [undefined, 'solo', 'group', 'guided'];
    const known = possibleItemTitles(PARK);
    let seen = 0;
    for (const grade of PASSPORT_GRADES) {
      for (const duration of durations) {
        for (const party of parties) {
          for (const mchs of [true, false]) {
            for (const conditionsAgeMs of [null, 3_600_000, 48 * 3_600_000]) {
              const items = buildPreparationItems({
                passport: passport(grade, PARK, mchs), packStates: null, answers: { duration, party },
                conditionsAgeMs, userStates: {},
              });
              for (const item of [...items, ...nextActions(items)]) {
                expect(known.has(item.title), `«${item.title}»`).toBe(true);
                seen += 1;
              }
            }
          }
        }
      }
    }
    // Ноль пройденных пунктов — не «всё сошлось» (§4.0).
    expect(seen).toBeGreaterThan(1000);
  });

  it('согласование называет территорию из базы — и только её', () => {
    expect(possibleItemTitles(PARK).has(`Согласование: ${PARK}`)).toBe(true);
    expect(possibleItemTitles(PARK).has('Согласование: Чужой парк')).toBe(false);
    expect([...possibleItemTitles(null)].some((title) => title.startsWith('Согласование'))).toBe(false);
  });

  it('чужой текст в набор не входит', () => {
    const known = possibleItemTitles(PARK);
    for (const text of [SPAM, '', 'план по воде', ' План по воде', 'План по воде.']) expect(known.has(text), `«${text}»`).toBe(false);
    expect(known.has('План по воде')).toBe(true);
  });
});

describe('сборщик снимка', () => {
  const device = {
    routeGrade: 'Трек', waypointsCount: 7, packReadiness: 'ready' as const,
    preparedDomains: 3, totalDomains: 7, openActions: ['План по воде'],
  };
  const route = { title: DB_TITLE, version: 3, parkName: PARK };
  const trip = { departureAt: '2026-09-14', returnBy: '2026-09-14T06:00:00.000Z', answers: { duration: 'day' as const, party: 'group' as const } };
  const NOW = Date.UTC(2026, 8, 13, 20, 0, 0);

  it('название и редакция — из записи маршрута, время и состав — из проверенных полей, время снимка — с часов сервера', () => {
    const { snapshot, droppedActions } = composeBriefingSnapshot(device, route, trip, NOW);
    expect(snapshot).toEqual({
      routeTitle: DB_TITLE, routeVersion: 3, routeGrade: 'Трек', waypointsCount: 7,
      departureAt: '2026-09-14', returnBy: '2026-09-14T06:00:00.000Z', duration: 'day', party: 'group',
      packReadiness: 'ready', preparedDomains: 3, totalDomains: 7, openActions: ['План по воде'],
      takenAt: '2026-09-13T20:00:00.000Z',
    });
    expect(droppedActions).toBe(0);
  });

  it('род линии — только слово паспорта маршрута; иное — «Линия не проверена»', () => {
    for (const grade of PASSPORT_GRADES) {
      const label = passportGradeLabel(grade);
      expect(composeBriefingSnapshot({ ...device, routeGrade: label }, route, trip, NOW).snapshot.routeGrade).toBe(label);
    }
    for (const text of [SPAM, '', 'трек', 'Трек ']) {
      expect(composeBriefingSnapshot({ ...device, routeGrade: text }, route, trip, NOW).snapshot.routeGrade, `«${text}»`).toBe('Линия не проверена');
    }
  });

  it('«не закрыто»: чужой текст отброшен и посчитан, повтор убран, порядок сохранён', () => {
    const { snapshot, droppedActions } = composeBriefingSnapshot(
      { ...device, openActions: [SPAM, 'План по воде', `Согласование: ${PARK}`, 'План по воде', 'Реклама', SPAM, 'Согласование: Чужой парк'] },
      route, trip, NOW,
    );
    expect(snapshot.openActions).toEqual(['План по воде', `Согласование: ${PARK}`]);
    // Три разных чужих заголовка: повтор считается один раз.
    expect(droppedActions).toBe(3);
  });

  it('счёт подготовки: подготовлено не больше всего, всего не больше семи доменов', () => {
    const { snapshot } = composeBriefingSnapshot({ ...device, preparedDomains: 50, totalDomains: 50 }, route, trip, NOW);
    expect(snapshot.totalDomains).toBe(7);
    expect(snapshot.preparedDomains).toBe(7);
    expect(composeBriefingSnapshot({ ...device, preparedDomains: 6, totalDomains: 4 }, route, trip, NOW).snapshot.preparedDomains).toBe(4);
  });

  it('время возврата идёт в снимок в одном виде: какой бы строкой момент ни пришёл, записана короткая', () => {
    const fat = `2026-09-14T06:00:00.${'0'.repeat(30_000)}Z`;
    for (const given of [fat, '2026-09-14T18:00', '2026-09-14T09:00:00+03:00', '2026-09-14T06:00:00Z']) {
      expect(composeBriefingSnapshot(device, route, { ...trip, returnBy: given }, NOW).snapshot.returnBy, given.slice(0, 40))
        .toBe('2026-09-14T06:00:00.000Z');
    }
    expect(composeBriefingSnapshot(device, route, { ...trip, returnBy: 'не время' }, NOW).snapshot.returnBy).toBeNull();
  });

  it('длительность и состав не указаны — null, а не выдуманное значение', () => {
    const { snapshot } = composeBriefingSnapshot(device, route, { ...trip, answers: {}, returnBy: null, departureAt: null }, NOW);
    expect(snapshot.duration).toBeNull();
    expect(snapshot.party).toBeNull();
    expect(snapshot.returnBy).toBeNull();
    expect(snapshot.departureAt).toBeNull();
  });
});

describe('POST /api/preparation/share — снимок собирает сервер', () => {
  it('чужой текст на страницу не попадает: название — из базы, «не закрыто» и род линии — слова платформы', async () => {
    const db = database();
    const res = await share(clientBody({
      snapshot: { routeTitle: SPAM, routeGrade: SPAM.slice(0, 40), openActions: [SPAM, 'План по воде', 'Купите тур у нас'] },
    }));
    expect(res.status).toBe(200);
    expect(db.stored).toHaveLength(1);
    const stored = db.stored[0]!;
    expect(stored.routeTitle).toBe(DB_TITLE);
    expect(stored.routeGrade).toBe('Линия не проверена');
    expect(stored.openActions).toEqual(['План по воде']);
    const written = JSON.stringify(stored);
    expect(written).not.toContain('8-900');
    expect(written).not.toContain('Купите');
    // Отброшенное названо числом; самого текста в логе нет.
    expect(errors()).toContain('отброшено заголовков не из движка: 2');
    expect(errors()).not.toContain('8-900');
  });

  it('запрос экрана подготовки: время возврата — из проверенного поля, длительность и состав — из ответов, время снимка — с часов сервера', async () => {
    const db = database();
    const res = await share(clientBody({ snapshot: { duration: 'overnight', party: 'solo' } }));
    expect(res).toEqual({ status: 200, body: { success: true, data: { token: TOKEN, expiresAt: '2026-09-16T06:00:00.000Z', path: `/briefing/${TOKEN}` } } });
    expect(db.stored[0]).toEqual({
      routeTitle: DB_TITLE, routeVersion: 3, routeGrade: 'Трек', waypointsCount: 7,
      departureAt: null, returnBy: '2026-09-14T06:00:00.000Z', duration: 'day', party: 'group',
      packReadiness: 'ready', preparedDomains: 3, totalDomains: 7,
      openActions: ['План по воде', 'Подтвердить трансфер обратно'],
      takenAt: '2026-09-13T20:00:00.000Z',
    });
    // План записан с редакцией маршрута из базы, а не из запроса.
    expect(db.plans[0]!.slice(0, 5)).toEqual([ROUTE_ID, 3, null, 'day', 'group']);
  });

  it('снимок без полей, которые сервер берёт сам, принимается: устройство шлёт только то, что знает оно', async () => {
    const db = database();
    const res = await share({
      routeId: ROUTE_ID,
      answers: {},
      snapshot: { routeGrade: 'Набросок', waypointsCount: 0, packReadiness: 'unknown', preparedDomains: 0, totalDomains: 7, openActions: [] },
    });
    expect(res.status).toBe(200);
    expect(db.stored[0]).toMatchObject({ routeTitle: DB_TITLE, routeGrade: 'Набросок', returnBy: null, duration: null, party: null });
  });

  it('строки снимка ограничены: длинная строка в любом поле — 400, в базу ничего не пишется', async () => {
    const db = database();
    const long = 'я'.repeat(41);
    for (const field of ['departureAt', 'returnBy', 'duration', 'party', 'takenAt', 'routeGrade']) {
      const res = await share(clientBody({ snapshot: { [field]: long } }));
      expect(res.status, field).toBe(400);
    }
    expect((await share(clientBody({ snapshot: { routeTitle: 'я'.repeat(201) } }))).status).toBe(400);
    expect((await share(clientBody({ snapshot: { openActions: Array.from({ length: 21 }, () => 'План по воде') } }))).status).toBe(400);
    expect(db.stored).toHaveLength(0);
    expect(mocks.poolQuery).not.toHaveBeenCalled();
  });

  it('время возврата с дробной частью в тысячи знаков — 400; допустимой длины — записано коротким', async () => {
    const db = database();
    // Форма времени допускает дробную часть секунды любой длины: без предела
    // такая строка легла бы в базу целиком.
    const fat = `2026-09-14T06:00:00.${'0'.repeat(20_000)}Z`;
    expect((await share(clientBody({ returnBy: fat }))).status).toBe(400);
    expect(db.stored).toHaveLength(0);
    expect((await share(clientBody({ returnBy: '2026-09-14T06:00:00.000000000000000Z' }))).status).toBe(200);
    expect(db.stored[0]!.returnBy).toBe('2026-09-14T06:00:00.000Z');
    expect(JSON.stringify(db.stored[0]).length).toBeLessThan(1000);
  });

  it('тело больше предела не читается вовсе: 413 — и по заголовку длины, и без него', async () => {
    const db = database();
    const huge = JSON.stringify(clientBody({ snapshot: { takenAt: 'я'.repeat(40_000) } }));
    expect((await share(huge)).status).toBe(413);
    expect((await share(huge, { 'content-length': '10' })).status).toBe(413);
    expect(db.stored).toHaveLength(0);
    expect(mocks.poolQuery).not.toHaveBeenCalled();
  });

  it('положение человека передать нельзя даже намеренно: лишнее поле снимка — 400', async () => {
    const db = database();
    for (const extra of [{ lat: 53.25 }, { position: { lat: 53.25, lng: 158.83 } }, { coords: [53.25, 158.83] }, { note: 'заметка' }]) {
      expect((await share(clientBody({ snapshot: extra }))).status, JSON.stringify(extra)).toBe(400);
    }
    expect(db.stored).toHaveLength(0);
  });

  it('даты, которой нет в календаре, и времени возврата без пояса — 400', async () => {
    database();
    expect((await share(clientBody({ departureAt: '2026-02-31' }))).status).toBe(400);
    expect((await share(clientBody({ departureAt: '2026-09-14' }))).status).toBe(200);
    expect((await share(clientBody({ returnBy: '2026-09-14T18:00' }))).status).toBe(400);
  });

  it('время возврата уже прошло — 400 со словами, в базу ничего не пишется: ссылка с первой секунды звала бы звонить 112', async () => {
    const db = database();
    const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
    for (const past of [at(-60_000), at(0), '2026-09-01T06:00:00.000Z']) {
      const res = await share(clientBody({ returnBy: past }));
      expect(res.status, past).toBe(400);
      expect(res.body.error, past).toBe(RETURN_TIME_PAST_TEXT);
    }
    expect(mocks.poolQuery).not.toHaveBeenCalled();
    expect(db.stored).toHaveLength(0);
    // Минута вперёд — уже будущее.
    expect((await share(clientBody({ returnBy: at(60_000) }))).status).toBe(200);
    expect(RETURN_TIME_PAST_TEXT).toContain('уже прошло');
  });

  it('время возврата дальше срока жизни ссылки — 400 со словами: ссылка умерла бы раньше возврата', async () => {
    const db = database();
    const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
    const far = await share(clientBody({ returnBy: at(28 * DAY + 60_000) }));
    expect(far.status).toBe(400);
    expect(far.body.error).toBe(RETURN_TIME_TOO_FAR_TEXT);
    expect(db.stored).toHaveLength(0);
    // Ровно 28 суток — можно: двое суток после возврата ещё укладываются в 30.
    expect((await share(clientBody({ returnBy: at(28 * DAY) }))).status).toBe(200);
    expect(RETURN_TIME_TOO_FAR_TEXT).toContain('28 суток');
    expect(RETURN_TIME_TOO_FAR_TEXT).toContain('30 суток');
  });

  it('отказ по форме — словами для человека: ни английского сообщения разборщика, ни имён полей схемы', async () => {
    database();
    const cases: Array<[string, unknown, string]> = [
      ['время возврата не по форме', clientBody({ returnBy: 'к вечеру' }), 'Время возврата'],
      ['время возврата без пояса', clientBody({ returnBy: '2026-09-14T18:00' }), 'Время возврата'],
      ['дата выхода, которой нет', clientBody({ departureAt: '2026-02-31' }), 'Дата выхода'],
      ['маршрут не номер', clientBody({ routeId: 'перевал' }), 'Маршрут'],
      ['длинное название в снимке', clientBody({ snapshot: { routeTitle: 'я'.repeat(201) } }), 'Запрос собран неверно'],
      ['лишнее поле снимка', clientBody({ snapshot: { lat: 53.25 } }), 'Запрос собран неверно'],
      ['тело не объект', [1, 2, 3], 'Запрос собран неверно'],
    ];
    for (const [name, body, starts] of cases) {
      const res = await share(body);
      expect(res.status, name).toBe(400);
      expect(res.body.error, name).toContain(starts);
      expect(res.body.error, name).not.toMatch(/[A-Za-z]/);
    }
  });

  it('тело не JSON — 400; маршрута нет или он скрыт — 404', async () => {
    database();
    expect((await share('{"routeId": ')).status).toBe(400);
    database({ route: null });
    const res = await share(clientBody());
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Маршрут не найден');
  });

  it('журнал события не записался — ссылка всё равно выдана, а отказ назван в логе', async () => {
    const db = database({ eventsFail: true });
    expect((await share(clientBody())).status).toBe(200);
    expect(db.stored).toHaveLength(1);
    expect(errors()).toContain('42P01');
  });

  it('база отказала — 500 своими словами, причина в логе', async () => {
    mocks.poolQuery.mockRejectedValue(Object.assign(new Error('connection terminated unexpectedly'), { code: '57P01' }));
    const res = await share(clientBody());
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Не удалось создать ссылку');
    expect(errors()).toContain('57P01');
  });
});

describe('GET /api/preparation/share/[token] — ссылки, созданные до правки, тоже показывают только слова платформы', () => {
  /** Строка базы: снимок прежней формы, записанный как прислало устройство. */
  function row(over: Record<string, unknown> = {}, snapshot: Record<string, unknown> = {}) {
    return {
      snapshot: {
        routeTitle: SPAM, routeVersion: 99, routeGrade: 'Трек', waypointsCount: 7,
        departureAt: 'когда-нибудь', returnBy: '2026-09-14T18:00', duration: 'я'.repeat(100_000), party: 'толпа',
        packReadiness: 'ready', preparedDomains: 3, totalDomains: 7,
        openActions: [SPAM, 'План по воде', 'Купите тур у нас'], takenAt: 'вчера',
        ...snapshot,
      },
      expires_at: new Date('2099-01-01T00:00:00.000Z'),
      revoked_at: null,
      created_at: new Date('2026-09-13T20:00:00.000Z'),
      route_version: 3,
      departure_at: '2026-09-14',
      duration_type: 'day',
      party_size: 'group',
      route_title: DB_TITLE,
      park_name: PARK,
      ...over,
    };
  }

  async function read(token: string = TOKEN) {
    const res = await GET(new NextRequest(`http://localhost/api/preparation/share/${token}`), { params: Promise.resolve({ token }) });
    return { status: res.status, body: await res.json() as { success: boolean; error?: string; reason?: string; data?: { snapshot: Record<string, unknown>; sharedAt: string; expiresAt: string } } };
  }

  it('старая ссылка с чужим текстом: название — из записи маршрута, состав и дата — из записи плана, время снимка — время создания ссылки', async () => {
    mocks.poolQuery.mockResolvedValue({ rows: [row()] });
    const res = await read();
    expect(res.status).toBe(200);
    expect(res.body.data!.snapshot).toEqual({
      routeTitle: DB_TITLE, routeVersion: 3, routeGrade: 'Трек', waypointsCount: 7,
      departureAt: '2026-09-14',
      // Время без пояса читается как камчатское: 18:00 на Камчатке — 06:00 UTC.
      returnBy: '2026-09-14T06:00:00.000Z',
      duration: 'day', party: 'group',
      packReadiness: 'ready', preparedDomains: 3, totalDomains: 7,
      openActions: ['План по воде'],
      takenAt: '2026-09-13T20:00:00.000Z',
    });
    const sent = JSON.stringify(res.body);
    expect(sent).not.toContain('8-900');
    expect(sent).not.toContain('Купите');
    expect(sent).not.toContain('толпа');
    expect(sent.length).toBeLessThan(2000);
  });

  describe('время возврата у ссылки старой формы: цифры без пояса и срок, посчитанный от настоящего момента', () => {
    const created = NOW;
    /** Старый сервер: срок — двое суток после момента возврата по поясу устройства. */
    const expiresFor = (moment: string) => new Date(Date.parse(moment) + 2 * DAY);
    const returnOf = async (over: Record<string, unknown>, digits = '2026-09-14T18:00') => {
      mocks.poolQuery.mockResolvedValue({ rows: [row({ created_at: created, ...over }, { returnBy: digits })] });
      return (await read()).body.data!.snapshot.returnBy;
    };

    it('телефон стоял на московском времени: 18:00 — это 15:00 UTC, а не 06:00, и «время прошло» не загорится на девять часов раньше', async () => {
      expect(await returnOf({ expires_at: expiresFor('2026-09-14T15:00:00.000Z') })).toBe('2026-09-14T15:00:00.000Z');
    });

    it('телефон стоял на камчатском времени — тот же момент, что и при чтении цифр как камчатских', async () => {
      expect(await returnOf({ expires_at: expiresFor('2026-09-14T06:00:00.000Z') })).toBe('2026-09-14T06:00:00.000Z');
    });

    it('пояс с четвертью часа (Непал, +05:45) и самый восточный (+14:00) — тоже пояса', async () => {
      expect(await returnOf({ expires_at: expiresFor('2026-09-14T12:15:00.000Z') })).toBe('2026-09-14T12:15:00.000Z');
      expect(await returnOf({ expires_at: expiresFor('2026-09-14T04:00:00.000Z') })).toBe('2026-09-14T04:00:00.000Z');
    });

    it('срок с цифрами не сходится ни в одном поясе — цифры читаются как камчатские', async () => {
      const kamchatka = '2026-09-14T06:00:00.000Z';
      // Не целое число четвертей часа.
      expect(await returnOf({ expires_at: expiresFor('2026-09-14T15:07:00.000Z') })).toBe(kamchatka);
      // Разница больше, чем бывает у поясов: +15 и −13 часов.
      expect(await returnOf({ expires_at: expiresFor('2026-09-14T03:00:00.000Z') })).toBe(kamchatka);
      expect(await returnOf({ expires_at: expiresFor('2026-09-15T07:00:00.000Z') })).toBe(kamchatka);
    });

    it('срок упёрся в пол, в потолок или стоит «по умолчанию» — момента в нём нет: цифры читаются как камчатские', async () => {
      const after = (days: number, skewMs = 0) => new Date(created.getTime() + days * DAY + skewMs);
      // В каждом примере срок минус двое суток сошёлся бы с цифрами в каком-нибудь
      // поясе: без проверки срока страница показала бы этот «момент».
      // Пол — сутки от создания: время возврата было в прошлом (сошлось бы в UTC+6).
      expect(await returnOf({ expires_at: after(1) }, '2026-09-13T02:00')).toBe('2026-09-12T14:00:00.000Z');
      // Потолок — 30 суток (сошлось бы в UTC+8).
      expect(await returnOf({ expires_at: after(30) }, '2026-10-12T04:00')).toBe('2026-10-11T16:00:00.000Z');
      // Срок по умолчанию — 14 суток: время слали только в снимке (сошлось бы в UTC+8).
      expect(await returnOf({ expires_at: after(14) }, '2026-09-26T04:00')).toBe('2026-09-25T16:00:00.000Z');
      // Часы базы и приложения расходятся на секунды: срок «по умолчанию» узнаётся и со сдвигом.
      expect(await returnOf({ expires_at: after(14, 2_000) }, '2026-09-25T22:00:02')).toBe('2026-09-25T10:00:02.000Z');
    });

    it('ссылка новой формы (момент с поясом) срок не читает вовсе', async () => {
      mocks.poolQuery.mockResolvedValue({ rows: [row(
        { created_at: created, expires_at: expiresFor('2026-09-14T15:00:00.000Z') },
        { returnBy: '2026-09-14T06:00:00.000Z' },
      )] });
      expect((await read()).body.data!.snapshot.returnBy).toBe('2026-09-14T06:00:00.000Z');
    });
  });

  it('число точек в старом снимке без предела — на страницу идёт не больше, чем принимает запись', async () => {
    mocks.poolQuery.mockResolvedValue({ rows: [row({}, { waypointsCount: 5_000_000 })] });
    expect((await read()).body.data!.snapshot.waypointsCount).toBe(10_000);
    mocks.poolQuery.mockResolvedValue({ rows: [row({}, { waypointsCount: 10_000 })] });
    expect((await read()).body.data!.snapshot.waypointsCount).toBe(10_000);
  });

  it('время возврата не читается — null: страница скажет «уточните у участника», а не покажет выдуманное', async () => {
    mocks.poolQuery.mockResolvedValue({ rows: [row({}, { returnBy: SPAM })] });
    expect((await read()).body.data!.snapshot.returnBy).toBeNull();
    mocks.poolQuery.mockResolvedValue({ rows: [row({}, { returnBy: null })] });
    expect((await read()).body.data!.snapshot.returnBy).toBeNull();
  });

  it('в записи плана незнакомые длительность и состав — «не указано», а не текст из базы', async () => {
    mocks.poolQuery.mockResolvedValue({ rows: [row({ duration_type: 'вечность', party_size: null })] });
    const { snapshot } = (await read()).body.data!;
    expect(snapshot.duration).toBeNull();
    expect(snapshot.party).toBeNull();
  });

  it('записанный снимок не той формы — отказ словами и лог, а не нули вместо данных', async () => {
    for (const broken of [null, 'строка', [], { routeGrade: 'Трек' }, { ...row().snapshot, waypointsCount: 'много' }]) {
      mocks.poolQuery.mockResolvedValue({ rows: [{ ...row(), snapshot: broken }] });
      const res = await read();
      expect(res.status, JSON.stringify(broken)).toBe(500);
      expect(res.body.error).toBe('Брифинг не удалось прочитать');
      expect(res.body.data).toBeUndefined();
    }
    expect(errors()).toContain('снимок брифинга не разобран');
  });

  it('ссылка не номер — 400, база не спрашивается', async () => {
    for (const bad of ['-'.repeat(36), 'abc', `${TOKEN}'`, 'ffffffff-ffff-ffff-ffff-fffffffffffg']) {
      expect((await read(bad)).status, bad).toBe(400);
    }
    expect(mocks.poolQuery).not.toHaveBeenCalled();
  });

  it('нет такой ссылки — 404; отозвана и просрочена — 410 с разными причинами', async () => {
    mocks.poolQuery.mockResolvedValue({ rows: [] });
    expect((await read()).status).toBe(404);
    mocks.poolQuery.mockResolvedValue({ rows: [row({ revoked_at: new Date('2026-09-13T21:00:00.000Z') })] });
    expect((await read()).body).toMatchObject({ success: false, reason: 'revoked' });
    mocks.poolQuery.mockResolvedValue({ rows: [row({ expires_at: new Date('2020-01-01T00:00:00.000Z') })] });
    const expired = await read();
    expect(expired.status).toBe(410);
    expect(expired.body.reason).toBe('expired');
  });

  it('база отказала — 500 своими словами, причина в логе', async () => {
    mocks.poolQuery.mockRejectedValue(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }));
    const res = await read();
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Ошибка сервера');
    expect(errors()).toContain('57014');
  });
});

describe('чтение записанного снимка и записи плана', () => {
  it('из снимка берутся только числа, состояние пакета, слова для словарей и время возврата', () => {
    const read = readStoredSnapshot({
      routeTitle: SPAM, routeGrade: 'Трек', waypointsCount: 7, packReadiness: 'partial', preparedDomains: 2, totalDomains: 7,
      openActions: ['План по воде'], returnBy: '2026-09-14T06:00:00.000Z', takenAt: 'вчера', duration: 'day',
    });
    expect(read).toEqual({
      device: { routeGrade: 'Трек', waypointsCount: 7, packReadiness: 'partial', preparedDomains: 2, totalDomains: 7, openActions: ['План по воде'] },
      returnBy: '2026-09-14T06:00:00.000Z',
    });
  });

  it('длительность и состав плана: только известные значения', () => {
    expect(planAnswers('overnight', 'guided')).toEqual({ duration: 'overnight', party: 'guided' });
    expect(planAnswers(null, null)).toEqual({ duration: undefined, party: undefined });
    expect(planAnswers('constructor', 'toString')).toEqual({ duration: undefined, party: undefined });
  });
});

describe('запрос экрана подготовки — тот, который принимает сервер', () => {
  const ORIGINAL_TZ = process.env.TZ;
  afterEach(() => {
    if (ORIGINAL_TZ === undefined) delete process.env.TZ; else process.env.TZ = ORIGINAL_TZ;
  });

  const passport: RoutePassport = {
    grade: 'surveyed', source: 'gpx', version: 3, waypointsCount: 7, verifiedAt: null, updatedAt: null,
    access: { mchsRequired: true, mchsPhone: null, parkName: PARK, parkApprovalUrl: null }, officialPassportUrl: null,
  };

  /** То, что экран собирает сам: пункты движка, домены и «нужно решить до выхода». */
  function screen(returnInput: string, answers: PrepAnswers = { duration: 'overnight', party: 'group' }) {
    const items = buildPreparationItems({ passport, packStates: null, answers, conditionsAgeMs: null, userStates: {}, routeId: ROUTE_ID });
    return buildShareRequest({
      routeId: ROUTE_ID, title: DB_TITLE, passport, returnInput, answers, packStates: null,
      domains: summarizeDomains(items), openActionTitles: nextActions(items).map((item) => item.title),
    });
  }

  it('сервер принимает запрос экрана целиком; время, введённое без пояса, записано моментом по Камчатке — в каком бы поясе ни стоял телефон', async () => {
    for (const tz of ['Europe/Moscow', 'Asia/Kamchatka', 'UTC']) {
      process.env.TZ = tz;
      const db = database();
      const request = screen('2026-09-14T18:00');
      expect(request.ok, tz).toBe(true);
      if (!request.ok) return;
      expect(request.body.returnBy, tz).toBe('2026-09-14T06:00:00.000Z');
      const res = await share(request.body);
      expect(res.status, tz).toBe(200);
      expect(db.stored[0], tz).toMatchObject({
        routeTitle: DB_TITLE, routeGrade: 'Трек', returnBy: '2026-09-14T06:00:00.000Z', duration: 'overnight', party: 'group',
      });
      // Всё, что экран назвал «нужно решить до выхода», дошло до брифинга: словарь сервера знает заголовки экрана.
      expect(db.stored[0]!.openActions, tz).toEqual(request.body.snapshot.openActions);
      expect((db.stored[0]!.openActions as string[]).length, tz).toBeGreaterThan(0);
      expect(errors(), tz).not.toContain('отброшено заголовков');
    }
  });

  it('поле времени пустое — ссылка создаётся без времени; страница скажет «уточните у участника»', async () => {
    const db = database();
    const request = screen('   ');
    expect(request.ok).toBe(true);
    if (!request.ok) return;
    expect(request.body.returnBy).toBeNull();
    expect((await share(request.body)).status).toBe(200);
    expect(db.stored[0]!.returnBy).toBeNull();
  });

  it('время вводили, а оно не разобралось — запрос не собирается, человеку сказано почему', () => {
    for (const input of ['12026-09-14T18:00', '2026-09-14T25:00', 'завтра к вечеру', '2026-09-14']) {
      expect(screen(input), input).toEqual({ ok: false, error: RETURN_TIME_UNREADABLE_TEXT });
    }
    expect(RETURN_TIME_UNREADABLE_TEXT).toContain('не разобралось');
  });

  it('дня, которого нет в календаре, экран не переносит на соседний месяц: 30 февраля — не время', () => {
    // Разборщик дат браузера молча превратил бы 30 февраля во 2 марта: человек
    // напечатал одно, контакт прочёл бы другое.
    for (const input of ['2027-02-30T10:00', '2026-09-31T18:00', '2027-02-29T10:00']) {
      expect(screen(input), input).toEqual({ ok: false, error: RETURN_TIME_UNREADABLE_TEXT });
    }
    // Настоящий високосный день проходит.
    vi.setSystemTime(new Date('2028-02-20T00:00:00.000Z'));
    expect(screen('2028-02-29T10:00').ok).toBe(true);
  });

  it('прошло ли время, экран по часам телефона не судит: запрос уходит, решает сервер по своим часам', async () => {
    // Сейчас 13 сентября, 20:00 UTC — на Камчатке 08:00 14 сентября.
    // Спешащий телефон назвал бы 07:59 «прошедшим»: экран запрос всё равно собирает.
    for (const input of ['2026-09-14T07:59', '2026-10-12T08:01']) {
      const request = screen(input);
      expect(request.ok, input).toBe(true);
    }
    database();
    const past = screen('2026-09-14T07:59');
    const far = screen('2026-10-12T08:01');
    if (!past.ok || !far.ok) return;
    expect(await share(past.body)).toMatchObject({ status: 400, body: { error: RETURN_TIME_PAST_TEXT } });
    expect(await share(far.body)).toMatchObject({ status: 400, body: { error: RETURN_TIME_TOO_FAR_TEXT } });
    const fine = screen('2026-09-14T08:01');
    if (!fine.ok) return;
    expect((await share(fine.body)).status).toBe(200);
  });
});
