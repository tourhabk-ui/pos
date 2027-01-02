/**
 * Статус места полями (ревью MCP 08.11), вызовом:
 *
 *   - правило одно с карточкой места (placeStatusFields): закрыто — всегда,
 *     цвет — только свежий, у Северных Курил зелёного нет;
 *   - get_guardian_context: «ЗАКРЫТО» печатается и у места с устаревшим
 *     цветом (до 08.11 — нет), а structuredContent несёт те же поля и
 *     сходится со своей outputSchema;
 *   - get_tour_details называет главное место тура и его статус на сегодня;
 *   - заявка на тур к закрытому, красному или жёлтому месту говорит об этом
 *     строкой и полем place_status, но не останавливается: статус — на
 *     сегодня, а тур — на свою дату; отказ чтения — словами;
 *   - ответ о названном вулкане указывает на статус места.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import Ajv from 'ajv';

const { query, createLeadMock, avail } = vi.hoisted(() => ({
  query: vi.fn(),
  createLeadMock: vi.fn(async (_: Record<string, unknown>) => 'lead-1' as string | null),
  avail: { remaining: 10, keepsSchedule: true },
}));

/** Закрыл ли дату сам партнёр (#5013): по умолчанию — нет. */
const partnerClosed = vi.hoisted(() => ({ hit: false as boolean | null }));
vi.mock('@/lib/tours/closed-days', async (original) => ({
  ...(await original<typeof import('@/lib/tours/closed-days')>()), hitsPartnerClosure: async () => partnerClosed.hit,
}));
vi.mock('@/lib/db-pool', () => ({ pool: { query, connect: async () => ({ query, release: () => {} }) } }));
vi.mock('@/lib/leads/create', () => ({
  createLead: (p: Record<string, unknown>) => createLeadMock(p),
  createLeadDetailed: async (p: Record<string, unknown>) => { const id = await createLeadMock(p); return id ? { id, created: true } : null; },
  findRecentLeadByCommentPrefix: async () => null,
}));
vi.mock('@/lib/planner', () => ({
  createPlannerCache: () => ({}),
  fetchAvailabilityForTour: async (_id: string, from: string) => [{ date: from, remaining: avail.remaining, priceOverride: null }],
}));
vi.mock('@/lib/seat-requests/service', () => ({
  createSeatRequest: vi.fn(),
  statusUrl: (t: string) => `https://vedarai.ru/seat/${t}`,
  tourKeepsSchedule: async () => avail.keepsSchedule,
}));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: vi.fn(async () => ({ delivered: true, channel: 'max', reason: 'доставлено' })) }));
vi.mock('@/lib/notifications/lead-notify', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  notifyPartnerNewLeadPersonally: vi.fn(async () => ({ state: 'no_channel' })),
}));

// Отложенные заявки агента — в памяти: отправку «нажимает» тест за человека.
vi.mock('@/lib/mcp/pending-request', async (orig) => (await import('../helpers/mcp-two-step')).memoryPendingModule(await orig()));

import { POST } from '@/app/api/mcp/route';
import { withAnswerText } from '@/lib/mcp/answer-text';
import { PUBLIC_MCP_TOOLS } from '@/lib/mcp/public-tools';
import { GUARDIAN_OUTPUT_SCHEMA, TOUR_PLACE_ENTRY_SCHEMA } from '@/lib/mcp/place-status-schema';
import { compactOutputSchema } from '@/lib/mcp/compact-output-schema';
import { WRITE_OUTPUT_SCHEMA } from '@/lib/mcp/test-run';
import { isDraft, sendAsHuman } from '../helpers/mcp-two-step';
import { PLACE_STATUS_REASONS, placeStatusFields, type PlaceStatusReason } from '@/lib/safety/place-day-status';
import { TOUR_PLACE_NOT_READ_NOTE } from '@/lib/safety/tour-place-status';
import { getGuardianContextDetailed } from '@/lib/kuzmich/guardian-context';
import { getTourDetails } from '@/lib/kuzmich/core';
import { composeVolcanoReport, VOLCANO_PLACE_STATUS_POINTER, type VolcanoInput } from '@/lib/kuzmich/volcano-tool';

const ajv = new Ajv({ strict: false, allErrors: true });
const validGuardian = ajv.compile(GUARDIAN_OUTPUT_SCHEMA);
const validWrite = ajv.compile(WRITE_OUTPUT_SCHEMA);

/**
 * Ключи ответа, которых схема не объявляет: Ajv без additionalProperties их
 * пропускает, и поле, забытое в outputSchema, клиент бы не увидел описанным.
 */
function undeclaredKeys(schema: unknown, value: unknown, path = ''): string[] {
  const s = schema as { properties?: Record<string, unknown>; items?: unknown };
  if (Array.isArray(value)) return value.flatMap((v, i) => undeclaredKeys(s.items, v, `${path}[${i}]`));
  if (value && typeof value === 'object' && s?.properties) {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => (k in s.properties!
      ? undeclaredKeys(s.properties![k], v, `${path}.${k}`)
      : [`${path}.${k}`]));
  }
  return [];
}

const NOW = Date.now();
const fresh = () => new Date(NOW - 10 * 60_000).toISOString();
const stale = () => new Date(NOW - 5 * 3_600_000).toISOString();

const PLACE_BASE = {
  id: 'place-1', is_visible: true, name: 'Вулкан Авачинский', description: null, location_type: 'volcano', zone: null,
  lat: 53.25, lng: 158.83, hazard_types: null, profile_source: null, difficulty_level: null, altitude_m: null,
  nearest_medical_km: null, sat_communicator_required: null, registration_required: null, capacity_per_day: null,
  open_from_date: null, open_to_date: null, current_crowds: null, alert_severity: null, tourists_today: null,
  volcano_acc: null, volcano_ash_height_m: null, volcano_observed_at: null, kfegs_color: null, kfegs_raw: null,
  kfegs_seismicity: null, kfegs_date: null, linked_volcanoes: null, aliases: null,
  is_open: true, recommender_status: 'red', status_updated_at: fresh(), alert_message: null, active_alerts: ['Предупреждение МЧС: сильный ветер'],
};

const TOUR = { id: 27, title: 'Восхождение на Авачинский', operator_id: 'op-uuid-1', base_price: 13000, price_unit: 'person', nearest_free_date: null };

/** Строка tp_* загрузчика статуса места тура. */
let tourPlace: Record<string, unknown> | Error = {};
let guardianPlace: Record<string, unknown> | null = null;
/** Маршрут каталога, найденный стражем по названию (#3302). */
let guardianRoute: Record<string, unknown> | null = null;

function dispatch(sql: string) {
  // Предупреждения маршрута (collect-signals) — первым правилом: предикат
  // тревог внутри себя читает и `kamchatka_routes kr`, и `COUNT(*)`, и без
  // этой строки запрос получил бы чужие строки.
  if (/JOIN ark ON/.test(sql)) return { rows: [] };
  if (/COUNT\(\*\)/.test(sql)) return { rows: [{ a: '0', b: '0', c: '0' }] };
  if (/SELECT tp\.\* FROM operator_tours ot/.test(sql)) {
    if (tourPlace instanceof Error) throw tourPlace;
    return { rows: [tourPlace] };
  }
  if (/FROM operator_tours/.test(sql)) return { rows: [TOUR] };
  if (/LEFT JOIN location_real_time_status lrs/.test(sql) && /FROM places p/.test(sql)) {
    return { rows: guardianPlace ? [guardianPlace] : [] };
  }
  if (/FROM kamchatka_routes kr/.test(sql)) return { rows: guardianRoute ? [guardianRoute] : [] };
  // Строка маршрута для сборщика сигналов: без неё всё было бы «не смогли узнать».
  if (/zone, season, lat/.test(sql)) return { rows: guardianRoute ? [{ zone: 'avachinsky', season: null, lat: '52.69', lng: '158.25' }] : [] };
  return { rows: [] };
}

beforeEach(() => {
  process.env.MCP_HASH_SALT = 'соль-для-теста';
  avail.remaining = 10;
  avail.keepsSchedule = true;
  tourPlace = {};
  guardianPlace = null;
  guardianRoute = null;
  createLeadMock.mockClear();
  query.mockReset().mockImplementation(async (sql: string) => dispatch(sql));
});

let ip = 0;
async function call(name: string, args: Record<string, unknown>) {
  ip += 1;
  const res = await POST(new NextRequest('http://localhost/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': `10.9.${Math.floor(ip / 250)}.${ip % 250}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  }));
  return (await res.json()).result as {
    isError?: boolean; content: Array<{ text: string }>; structuredContent?: Record<string, unknown>;
  };
}

const tp = (over: Record<string, unknown>) => ({
  tp_place_id: 'place-1', tp_place_name: 'Вулкан Авачинский', tp_place_zone: null,
  tp_is_open: true, tp_status: 'green', tp_status_at: fresh(), ...over,
});

describe('placeStatusFields — правило карточки места полями', () => {
  it('закрыто — всегда, цвет пересчёта при этом сохраняется', () => {
    expect(placeStatusFields({ isOpen: false, status: 'red', updatedAt: fresh() }, NOW))
      .toMatchObject({ level: 'closed', color: 'red', closed: true, stale: false });
  });
  it('закрыто при устаревшем пересчёте: закрыто, цвета нет, устарел', () => {
    expect(placeStatusFields({ isOpen: false, status: 'yellow', updatedAt: stale() }, NOW))
      .toMatchObject({ level: 'closed', color: null, closed: true, stale: true });
  });
  it('зелёный вне сводок края — цвета нет', () => {
    expect(placeStatusFields({ isOpen: true, status: 'green', updatedAt: fresh(), outsideKraiSources: true }, NOW))
      .toMatchObject({ level: 'unknown', color: null, outside_sources: true });
  });
  it('без времени пересчёта — цвета нет, а не цвет без времени', () => {
    expect(placeStatusFields({ isOpen: true, status: 'red', updatedAt: null }, NOW))
      .toMatchObject({ level: 'unknown', color: null, stale: false, closed: false });
  });
});

describe('get_guardian_context — заголовок и поля', () => {
  it('закрытое место с устаревшим цветом: «ЗАКРЫТО» в заголовке (до 08.11 — не печаталось)', async () => {
    guardianPlace = { ...PLACE_BASE, is_open: false, recommender_status: 'yellow', status_updated_at: stale() };
    const d = await getGuardianContextDetailed('Вулкан Авачинский');
    expect(d.text).toContain('Вулкан Авачинский (вулкан) [ЗАКРЫТО]');
    expect(d.text).toMatch(/не пересчитывался/);
    expect(d.places[0]).toMatchObject({ level: 'closed', color: null, closed: true, stale: true, match: 'high' });
  });

  it('закрытое место со свежим цветом: цвет и «ЗАКРЫТО» вместе; предупреждения — полем', async () => {
    guardianPlace = { ...PLACE_BASE, is_open: false, recommender_status: 'yellow' };
    const d = await getGuardianContextDetailed('Вулкан Авачинский');
    expect(d.text).toContain('[ЖЁЛТЫЙ — ЗАКРЫТО]');
    expect(d.found).toBe(true);
    expect(d.places[0]).toMatchObject({ id: 'place-1', level: 'closed', color: 'yellow', alerts: ['Предупреждение МЧС: сильный ветер'] });
  });
});

describe('MCP get_guardian_context: structuredContent по своей схеме', () => {
  it('tools/list объявляет outputSchema', () => {
    const tool = PUBLIC_MCP_TOOLS.find((t) => t.name === 'get_guardian_context');
    // Наружу — та же схема без описаний полей (#4238).
    expect(tool?.outputSchema).toEqual(compactOutputSchema(GUARDIAN_OUTPUT_SCHEMA));
  });

  it('красное место: текст прежний, поля — те же, схема сходится', async () => {
    guardianPlace = { ...PLACE_BASE };
    const r = await call('get_guardian_context', { place: 'Вулкан Авачинский' });
    expect(r.isError).toBeUndefined();
    expect(r.content[0]!.text).toContain('Вулкан Авачинский (вулкан) [КРАСНЫЙ]');
    expect(validGuardian(r.structuredContent), JSON.stringify(validGuardian.errors)).toBe(true);
    expect(undeclaredKeys(GUARDIAN_OUTPUT_SCHEMA, r.structuredContent)).toEqual([]);
    expect(r.structuredContent).toMatchObject({ found: true, places: [{ name: 'Вулкан Авачинский', level: 'red', color: 'red', closed: false }] });
  });

  // 01.01: Claude показывает модели одни поля — опасности и коды вулканов до неё не доходили.
  it('всё, что сказано текстом, есть и в полях — вместе со ссылкой на Ведар', async () => {
    guardianPlace = { ...PLACE_BASE, hazard_types: ['rockfall'], volcano_acc: 'orange', volcano_observed_at: fresh() };
    const r = await call('get_guardian_context', { place: 'Вулкан Авачинский' });
    const fields = r.structuredContent as { text: string };
    expect(fields.text).toBe(r.content.map((c) => c.text).join(''));
    expect(fields.text).toMatch(/KVERT[^\n]*оранжев/i);
  });

  it('search и fetch: текст — тот же JSON, своё поле text не затирается', () => {
    const doc = { id: 'place:1', text: 'описание места' };
    for (const name of ['fetch', 'Fetch', 'vedar:fetch', 'mcp__vedar__fetch']) {
      expect(withAnswerText(name, doc, [{ text: JSON.stringify(doc) }]), name).toBe(doc);
    }
    expect(withAnswerText('get_request_status', doc, [{ text: '{}' }])).toBe(doc);
  });

  it('места нет: found=false и пустой список — по той же схеме', async () => {
    const r = await call('get_guardian_context', { place: 'Несуществующее место' });
    expect(r.isError).toBeUndefined();
    expect(r.structuredContent).toEqual({ found: false, places: [], routes: [], text: r.content.map((c) => c.text).join('') });
    expect(validGuardian(r.structuredContent)).toBe(true);
  });

  it('места нет, маршрут каталога есть (#3302): оценка на сегодня в тексте и полем routes — по той же схеме', async () => {
    guardianRoute = {
      id: 'card-1', db_id: 'db-1', slug: 'vilyuchinskij-vodopad', title: 'Вилючинский водопад',
      distance_km: '1.9', elevation_gain_m: 325, difficulty: 'easy', park_name: 'Природный парк «Вилючинский»',
      mchs_registration_required: false, description: null,
    };
    const r = await call('get_guardian_context', { place: 'Вилючинский водопад' });
    expect(r.isError).toBeUndefined();
    expect(r.content[0]!.text).toContain('Маршрут каталога «Вилючинский водопад»');
    expect(r.content[0]!.text).toContain('Оценка маршрута на сегодня — «Идти»');
    expect(r.content[0]!.text).not.toContain('Данные о месте не найдены');
    expect(validGuardian(r.structuredContent), JSON.stringify(validGuardian.errors)).toBe(true);
    expect(undeclaredKeys(GUARDIAN_OUTPUT_SCHEMA, r.structuredContent)).toEqual([]);
    expect(r.structuredContent).toMatchObject({
      found: false, places: [],
      routes: [{ id: 'card-1', title: 'Вилючинский водопад', today: 'go', code: 'clear', unknown: [], alerts: [], park_name: 'Природный парк «Вилючинский»' }],
    });
    expect((r.structuredContent as { routes: Array<{ url: string }> }).routes[0]!.url).toMatch(/\/routes\/vilyuchinskij-vodopad$/);
  });

  it('схема не примет оценку вне трёх слов; новый код причины ответ не роняет, а описание называет все коды', () => {
    const route = { id: 'x', title: 'x', url: 'x', today: 'go', code: 'clear', reason: 'x', unknown: [], alerts: [], park_name: null, match: 'high' };
    expect(validGuardian({ found: false, places: [], routes: [route] })).toBe(true);
    // Похожее название — low; без пометки о совпадении маршрут схема не примет.
    expect(validGuardian({ found: false, places: [], routes: [{ ...route, match: 'low' }] })).toBe(true);
    expect(validGuardian({ found: false, places: [], routes: [{ ...route, match: 'similar' }] })).toBe(false);
    const { match: _match, ...noMatch } = route;
    expect(validGuardian({ found: false, places: [], routes: [noMatch] })).toBe(false);
    expect(validGuardian({ found: false, places: [], routes: [{ ...route, today: 'green' }] })).toBe(false);
    // Новый код оценки клиента со старой схемой не роняет (#4547); тип и сама оценка — по-прежнему строго.
    expect(validGuardian({ found: false, places: [], routes: [{ ...route, today: 'no', code: 'code_added_after_connect' }] }), JSON.stringify(validGuardian.errors)).toBe(true);
    expect(validGuardian({ found: false, places: [], routes: [{ ...route, code: null }] })).toBe(false);
    expect(validGuardian({ found: false, places: [], routes: [{ ...route, today: 'whatever' }] })).toBe(false);
    const codeWords = (GUARDIAN_OUTPUT_SCHEMA.properties.routes.items.properties.code as { description: string }).description;
    for (const code of ['alert_ban', 'point_closed', 'park_closed_hazard', 'volcano_red', 'weather_severe', 'signals_unknown', 'park_closed', 'volcano_orange', 'alert_warning', 'out_of_season', 'clear']) {
      expect(codeWords).toContain(`${code} — `);
    }
    expect(codeWords).toContain('unfamiliar code');
    expect(validGuardian({ found: false, places: [] })).toBe(false);
  });
});

/**
 * Причина цвета — любая из словаря пересчёта (1561), а не только park_season
 * (#4500). С выката 19.12 (#4399) каждое красное и жёлтое место шло клиенту с
 * кодом, которого схема не объявляла, и строгий MCP-клиент отбрасывал ответ
 * целиком: 22.12 семь из семи вулканов с предупреждением отвечали ошибкой
 * «reason must be equal to one of the allowed values». Сторож держит связку:
 * ответ инструмента на каждом коде сходится со своей же outputSchema. Запись `Record<PlaceStatusReason, …>` не
 * соберётся при новом коде в словаре — он войдёт сюда вместе с цветом.
 */
describe('get_guardian_context: причина цвета — весь словарь пересчёта (#4500)', () => {
  /** Цвет, при котором правило карточки сохраняет этот код (placeDayStatus). */
  const COLOUR_OF: Record<PlaceStatusReason, 'red' | 'yellow'> = {
    place_alert: 'red', regional_critical: 'red', regional_ban: 'red', volcano_kvert: 'red', volcano_kfegs: 'yellow',
    capacity: 'yellow', regional_mchs: 'yellow', park_season: 'yellow', park_unknown: 'yellow',
  };
  const validTourPlace = ajv.compile(TOUR_PLACE_ENTRY_SCHEMA);

  it.each(PLACE_STATUS_REASONS)('место с причиной %s: ответ есть, поле reason несёт код, схема сходится', async (reason) => {
    guardianPlace = { ...PLACE_BASE, recommender_status: COLOUR_OF[reason], status_reason: reason };
    const r = await call('get_guardian_context', { place: 'Вулкан Авачинский' });
    expect(r.isError).toBeUndefined();
    expect(validGuardian(r.structuredContent), JSON.stringify(validGuardian.errors)).toBe(true);
    expect(r.structuredContent).toMatchObject({ found: true, places: [{ level: COLOUR_OF[reason], reason }] });
    // Место тура в заявке — те же поля, та же схема.
    const entry = [{ tool: 'create_booking_request', tour_id: 27, read: 'ok', place: { place_id: 'place-1', place: 'x', ...placeStatusFields({ isOpen: true, status: COLOUR_OF[reason], updatedAt: fresh(), reason }, NOW) } }];
    expect(validTourPlace(entry), JSON.stringify(validTourPlace.errors)).toBe(true);
  });

  /**
   * Закрытого списка у поля нет (24.12): клиент хранит схему с подключения, и
   * каждый новый код пересчёта (#4500, затем volcano_kfegs в #4547) ронял ему
   * ответ о красном или жёлтом месте. Судим схему так, как её судит клиент:
   * ответ с кодом, которого в схеме дня подключения не было, проходит.
   */
  it('код, появившийся после подключения клиента, схему не роняет; null — принят', () => {
    const place = { id: 'p', name: 'x', location_type: null, match: 'high', level: 'red', color: 'red', closed: false, stale: false, outside_sources: false, reason: 'code_added_after_connect', status_updated_at: null, alerts: [] };
    expect(validGuardian({ found: true, places: [place], routes: [] }), JSON.stringify(validGuardian.errors)).toBe(true);
    expect(validGuardian({ found: true, places: [{ ...place, reason: null }], routes: [] })).toBe(true);
    // Не строка и не null — по-прежнему ошибка: открыт словарь, а не тип.
    expect(validGuardian({ found: true, places: [{ ...place, reason: 7 }], routes: [] })).toBe(false);
    const entry = [{ tool: 'create_booking_request', tour_id: 27, read: 'ok', place: { place_id: 'place-1', place: 'x', ...placeStatusFields({ isOpen: true, status: 'red', updatedAt: fresh(), reason: 'place_alert' }, NOW), reason: 'code_added_after_connect' } }];
    expect(validTourPlace(entry), JSON.stringify(validTourPlace.errors)).toBe(true);
  });

  it('описание поля называет каждый код словаря и говорит, как читать незнакомый', () => {
    const description = (GUARDIAN_OUTPUT_SCHEMA.properties.places.items.properties.reason as { description: string }).description;
    for (const code of PLACE_STATUS_REASONS) expect(description).toContain(`${code} — `);
    expect(description).toContain('unfamiliar code');
  });

  it('сервер код вне словаря не отдаёт: в ответе null, а не чужое слово', async () => {
    guardianPlace = { ...PLACE_BASE, recommender_status: 'red', status_reason: 'not_in_dictionary' };
    const r = await call('get_guardian_context', { place: 'Вулкан Авачинский' });
    expect(r.isError).toBeUndefined();
    const reason = (r.structuredContent as { places: Array<{ reason: string | null }> }).places[0].reason;
    expect(reason === null || (PLACE_STATUS_REASONS as readonly string[]).includes(reason)).toBe(true);
  });
});

describe('get_tour_details: главное место тура и его статус на сегодня', () => {
  const ROW = { id: 27, title: TOUR.title, base_price: 13000, price_unit: 'person' };
  function detailsWith(place: Record<string, unknown>) {
    query.mockImplementation(async (sql: string) => {
      if (/tp\.tp_place_id/.test(sql)) return { rows: [{ ...ROW, ...place }] };
      if (/FROM operator_tours/.test(sql)) return { rows: [ROW] };
      return { rows: [] };
    });
  }

  it('закрытое место названо, со сроком «на сегодня» и указателем на подробности', async () => {
    detailsWith(tp({ tp_is_open: false, tp_status: 'red' }));
    const out = await getTourDetails('27');
    expect(out).toContain('Главное место тура — «Вулкан Авачинский»: сегодня отмечено ЗАКРЫТЫМ (статус для выхода КРАСНЫЙ).');
    expect(out).toMatch(/на сегодня, а не на дату тура/);
    expect(out).toMatch(/get_guardian_context/);
  });

  it('устаревший цвет не печатается; места нет — так и сказано', async () => {
    detailsWith(tp({ tp_status: 'green', tp_status_at: stale() }));
    const staleOut = await getTourDetails('27');
    expect(staleOut).toMatch(/Главное место тура — «Вулкан Авачинский»: статус не пересчитывался/);
    expect(staleOut).not.toMatch(/ЗЕЛЁНЫЙ/);

    detailsWith(tp({ tp_place_id: null, tp_place_name: null }));
    expect(await getTourDetails('27')).toMatch(/Главное место у тура не записано/);
  });
});

describe('create_booking_request: статус места строкой и полем, заявка не останавливается', () => {
  const ARGS = { name: 'Иван Петров', phone: '+79001234567', consent: true, tour: '27', date: new Date(NOW + 30 * 86_400_000).toISOString().slice(0, 10), participants: 2 };

  it('красное место, проба: строка «скажите человеку», поле place_status, схема сходится', async () => {
    tourPlace = tp({ tp_status: 'red' });
    const r = await call('create_booking_request', { ...ARGS, test: true });
    expect(r.isError, r.content[0]?.text).toBeUndefined();
    expect(r.content[0]!.text).toMatch(/Главное место тура «Вулкан Авачинский» статус для выхода сегодня КРАСНЫЙ/);
    expect(r.content[0]!.text).toMatch(/заявку это не останавливает/);
    expect(validWrite(r.structuredContent), JSON.stringify(validWrite.errors)).toBe(true);
    expect(undeclaredKeys(WRITE_OUTPUT_SCHEMA, r.structuredContent)).toEqual([]);
    expect(r.structuredContent?.place_status).toEqual([expect.objectContaining({
      tool: 'create_booking_request', tour_id: 27, read: 'ok',
      place: expect.objectContaining({ place_id: 'place-1', place: 'Вулкан Авачинский', level: 'red', color: 'red' }),
    })]);
  });

  it('зелёное место: строки нет, поле есть', async () => {
    tourPlace = tp({ tp_status: 'green' });
    const r = await call('create_booking_request', { ...ARGS, test: true });
    expect(r.content[0]!.text).not.toMatch(/Главное место тура/);
    expect(r.structuredContent?.place_status).toEqual([expect.objectContaining({ read: 'ok', place: expect.objectContaining({ level: 'green' }) })]);
  });

  it('жёлтое место: строка тоже есть', async () => {
    tourPlace = tp({ tp_status: 'yellow' });
    const r = await call('create_booking_request', { ...ARGS, test: true });
    expect(r.content[0]!.text).toMatch(/Главное место тура «Вулкан Авачинский» статус для выхода сегодня ЖЁЛТЫЙ/);
  });

  it('статус не прочитан: так и сказано, read=failed, заявка идёт', async () => {
    tourPlace = new Error('connection terminated');
    const r = await call('create_booking_request', { ...ARGS, test: true });
    expect(r.isError).toBeUndefined();
    expect(r.content[0]!.text).toContain(TOUR_PLACE_NOT_READ_NOTE.trim());
    expect(r.structuredContent?.place_status).toEqual([{ tool: 'create_booking_request', tour_id: 27, read: 'failed', place: null }]);
  });

  it('настоящая заявка к закрытому месту: принята, и закрытие названо', async () => {
    tourPlace = tp({ tp_is_open: false, tp_status: 'yellow' });
    // Заявку внешнего агента отправляет человек на /confirm
    // (lib/mcp/pending-request): черновик ничего не пишет, запись — его нажатие.
    const draft = await call('create_booking_request', ARGS);
    expect(draft.isError, draft.content[0]?.text).toBeUndefined();
    expect(isDraft(draft.content[0]!.text)).toBe(true);
    expect(createLeadMock).not.toHaveBeenCalled();
    expect(draft.structuredContent?.accepted).toBe(0);
    expect(validWrite(draft.structuredContent), JSON.stringify(validWrite.errors)).toBe(true);
    const r = await sendAsHuman(draft.content[0]!.text, '10.9.250.1');
    expect(r.kind, 'text' in r ? r.text : '').toBe('ok');
    if (r.kind !== 'ok') return;
    expect(createLeadMock).toHaveBeenCalledTimes(1);
    expect(r.text).toMatch(/Заявка оператору принята/);
    expect(r.text).toMatch(/сегодня отмечено ЗАКРЫТЫМ \(статус для выхода ЖЁЛТЫЙ\)/);
    expect(r.structured?.accepted).toBe(1);
    expect(validWrite(r.structured), JSON.stringify(validWrite.errors)).toBe(true);
  });

  it('тур без расписания (запрос мест): строка о месте тоже доходит', async () => {
    avail.keepsSchedule = false;
    avail.remaining = 0;
    tourPlace = tp({ tp_status: 'red' });
    const r = await call('create_booking_request', { ...ARGS, test: true });
    expect(r.isError, r.content[0]?.text).toBeUndefined();
    expect(r.content[0]!.text).toMatch(/Главное место тура «Вулкан Авачинский» статус для выхода сегодня КРАСНЫЙ/);
  });

  it('поездка целиком: место тура — в place_status итога поездки', async () => {
    tourPlace = tp({ tp_status: 'yellow' });
    const r = await call('create_trip_request', { name: 'Иван Петров', phone: '+79001234567', consent: true, tour: '27', tour_date: ARGS.date, test: true });
    expect(r.isError, r.content[0]?.text).toBeUndefined();
    expect(r.structuredContent?.place_status).toEqual([expect.objectContaining({ tool: 'create_booking_request', read: 'ok', place: expect.objectContaining({ level: 'yellow' }) })]);
  });
});

describe('get_volcano_status: ответ о вулкане указывает на статус места', () => {
  const T = Date.parse('2026-09-25T06:00:00Z');
  const INPUT: VolcanoInput = {
    kvert: [{ ark: 'a2', place_name: 'Вулкан Мутновский', name: 'Mutnovsky', acc: 'green', ash_height_m: null, observed_at: '2026-09-24T20:00:00Z' }],
    kfegsDate: '2026-09-24',
    kfegs: [{ ark: 'a2', place_name: 'Вулкан Мутновский', name: 'Мутновский', name_en: 'Mutnovsky', color: 'yellow', raw: 'Ж', seismicity: null }],
  } as VolcanoInput;

  it('названный вулкан — указатель есть; сводка без имени — нет', () => {
    expect(composeVolcanoReport(INPUT, 'Мутновский', T)).toContain(VOLCANO_PLACE_STATUS_POINTER);
    expect(composeVolcanoReport(INPUT, undefined, T)).not.toContain(VOLCANO_PLACE_STATUS_POINTER);
  });
});
