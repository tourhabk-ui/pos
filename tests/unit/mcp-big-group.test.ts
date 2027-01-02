/**
 * Заявка на группу больше, чем тур берёт на выезд (слово владельца 08.11):
 * запросом оператору тура, а не отказом; отказ остаётся, где дата занята, а
 * группа в потолок тура входит. Вызовом роута.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import Ajv from 'ajv';
import type { CharterCarrier } from '@/lib/transfers/charter-format';

const { createLeadMock, query, seatRequestMock, sendPdAlertMock, partnerNotifyMock, personalNotifyMock, avail } = vi.hoisted(() => ({
  createLeadMock: vi.fn(async (_: Record<string, unknown>) => 'lead-1' as string | null),
  query: vi.fn(),
  seatRequestMock: vi.fn(),
  sendPdAlertMock: vi.fn(),
  partnerNotifyMock: vi.fn(async () => ({ state: 'no_channel' })),
  personalNotifyMock: vi.fn(async () => ({ state: 'no_channel' })),
  avail: { remaining: 10, keepsSchedule: true as boolean | null, vedar: false, near: null as number | null, booked: 0 },
}));

/** Закрыл ли дату сам партнёр (#5013): по умолчанию — нет. */
const partnerClosed = vi.hoisted(() => ({ hit: false as boolean | null }));
vi.mock('@/lib/tours/closed-days', async (original) => ({
  ...(await original<typeof import('@/lib/tours/closed-days')>()), hitsPartnerClosure: async () => partnerClosed.hit,
}));
vi.mock('@/lib/leads/create', () => ({
  createLead: (p: Record<string, unknown>) => createLeadMock(p),
  createLeadDetailed: async (p: Record<string, unknown>) => { const id = await createLeadMock(p); return id ? { id, created: true } : null; },
  findRecentLeadByCommentPrefix: async () => null,
}));
vi.mock('@/lib/kuzmich/core', () => ({ executeKuzmichTool: async () => 'ok' }));
vi.mock('@/lib/planner', () => ({
  createPlannerCache: () => ({}),
  // Окно в одну дату — дата заявки; шире — поиск ближайших дат после отказа (`near`, если задан).
  fetchAvailabilityForTour: async (_id: string, from: string, to: string) => [{
    date: from, remaining: from === to ? avail.remaining : avail.near ?? avail.remaining, priceOverride: null, vedarSeats: avail.vedar,
    bookedSlots: from === to ? avail.booked : 0,
  }],
}));
vi.mock('@/lib/seat-requests/service', () => ({
  createSeatRequest: (...a: unknown[]) => seatRequestMock(...a),
  statusUrl: (t: string) => `https://vedarai.ru/seat/${t}`,
  tourKeepsSchedule: async () => avail.keepsSchedule,
}));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: (p: unknown) => sendPdAlertMock(p) }));
vi.mock('@/lib/notifications/partner-request-notify', () => ({ notifyPartnerRequestPersonally: (...a: unknown[]) => partnerNotifyMock(...(a as [])) }));
vi.mock('@/lib/notifications/lead-notify', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  notifyPartnerNewLeadPersonally: (...a: unknown[]) => personalNotifyMock(...(a as [])),
}));
vi.mock('@/lib/db-pool', () => ({ pool: { query, connect: async () => ({ query, release: () => {} }) } }));
vi.mock('@/lib/rental/rental', () => ({
  loadRentalCompanies: async () => [{
    slug: 'test-prokat', name: 'Тест Прокат',
    offers: [{ title: 'Suzuki Jimny', priceRubPerDay: 5000, priceIsFrom: false, depositRub: 10000 }],
  }],
}));
const line = (to: string, priceRub: number) => ({ from: 'Петропавловск-Камчатский', to, priceRub, note: null, conditions: null, validYear: 2026 });
const CARRIER: CharterCarrier = {
  partnerId: 'partner-1', slug: 'shatun', name: 'Шатун', shortDescription: null, logo: null,
  vehicles: [{ kind: 'vahtovka', title: 'КамАЗ-1', seats: 26 }],
  destinations: [line('Вулкан Авачинский', 65000)],
  extraDay: null, rates: [], seatClasses: [],
  photos: [], clips: [], legal: null, video: null,
  phone: '+79001112233', telegramHref: null, whatsappHref: null,
} as unknown as CharterCarrier;
vi.mock('@/lib/transfers/charter', () => ({ loadCharterCarriers: async () => [CARRIER] }));
// Отложенные заявки агента — в памяти: отправку «нажимает» тест за человека.
vi.mock('@/lib/mcp/pending-request', async (orig) => (await import('../helpers/mcp-two-step')).memoryPendingModule(await orig()));

import { POST } from '@/app/api/mcp/route';
import { WRITE_OUTPUT_SCHEMA } from '@/lib/mcp/test-run';
import { loadTourGroupFacts, shortDateOutcome } from '@/lib/mcp/booking-capacity';
import { VEDAR_SEATS_AGENT_NOTE, VEDAR_SEATS_LEAD_NOTE, VEDAR_SEATS_REQUEST_TEXT, VEDAR_SEATS_TAG } from '@/lib/tours/seats-origin';
import type { PublicToolOutcome } from '@/lib/mcp/tool-outcome';
import { isDraft, sendAsHuman } from '../helpers/mcp-two-step';


const TOUR = { id: 70, title: 'Восхождение на вулкан Горелый', operator_id: 'op-uuid-1', base_price: 15000, price_unit: 'person', nearest_free_date: null };
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const DATE = inDays(40);
/** Строка тура для loadTourGroupFacts; Error — чтение падает. */
let facts: Record<string, unknown> | Error = { max_participants: 12, group_size_unlimited: true, activity_type: 'trekking' };

let ip = 0;
type Result = { isError?: boolean; content: Array<{ text: string }>; structuredContent?: Record<string, unknown> };
/** Исход отправки человеком — в форме результата tools/call (как переводит POST). */
function asResult(out: PublicToolOutcome): Result {
  if (out.kind === 'ok') return { content: [{ text: out.text }], ...(out.structured ? { structuredContent: out.structured } : {}) };
  return { isError: true, content: [{ text: out.kind === 'unknown_tool' ? out.message : out.text }] };
}
/**
 * Заявку внешнего агента отправляет человек на /confirm (lib/mcp/pending-request,
 * pending-confirm). Вызов агента дошёл до записи — это черновик: ничего не
 * записано, к нему ссылка; тогда «нажимает» человек, и возвращается исход его
 * отправки. Ответ до записи (отказ по местам, проба) ссылки не несёт и
 * возвращается как есть.
 */
async function call(args: Record<string, unknown>): Promise<Result> {
  const written = () => [createLeadMock.mock.calls.length, seatRequestMock.mock.calls.length];
  const before = written();
  const first = await send(args);
  const text = first.content[0]?.text ?? '';
  if (!isDraft(text)) return first;
  expect(first.isError).toBeUndefined();
  expect(first.structuredContent).toMatchObject({ test: false, accepted: 0, requests: [] });
  expect(new Ajv({ strict: false }).validate(WRITE_OUTPUT_SCHEMA, first.structuredContent)).toBe(true);
  expect(written()).toEqual(before);
  ip += 1;
  return asResult(await sendAsHuman(text, `10.12.${Math.floor(ip / 250)}.${ip % 250}`));
}
async function send(args: Record<string, unknown>): Promise<Result> {
  ip += 1;
  const res = await POST(new NextRequest('http://localhost/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': `10.11.${Math.floor(ip / 250)}.${ip % 250}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_booking_request', arguments: args } }),
  }));
  return (await res.json()).result as Result;
}
const BASE = { name: 'Иван Петров', phone: '+79001234567', consent: true, tour: '70', date: DATE };

beforeEach(() => {
  process.env.MCP_HASH_SALT = 'соль-для-теста';
  avail.remaining = 4;
  avail.keepsSchedule = true;
  avail.vedar = false;
  avail.near = null;
  avail.booked = 0;
  facts = { max_participants: 12, group_size_unlimited: true, activity_type: 'trekking' };
  for (const m of [createLeadMock, seatRequestMock, sendPdAlertMock, partnerNotifyMock, personalNotifyMock]) m.mockClear();
  sendPdAlertMock.mockResolvedValue({ delivered: true, channel: 'max', reason: 'доставлено в MAX' });
  seatRequestMock.mockResolvedValue({ ok: true, requestId: 'sr-1', statusToken: 'tok', deadlineAt: new Date(Date.now() + 7_200_000) });
  query.mockReset().mockImplementation(async (sql: string) => {
    if (/COUNT\(\*\)/.test(sql)) return { rows: [{ a: '0', b: '0', c: '0' }] };
    if (/SELECT max_participants, group_size_unlimited, activity_type FROM operator_tours/.test(sql)) {
      if (facts instanceof Error) throw facts;
      return { rows: [facts] };
    }
    if (/FROM operator_tours/.test(sql)) return { rows: [TOUR] };
    return { rows: [] };
  });
});

const lead = () => createLeadMock.mock.calls[0]?.[0] as { operator_id?: string; comment: string; source_data: Record<string, unknown> };

describe('заявка на группу больше мест — запросом оператору (слово владельца 08.11)', () => {
  it('группа не ограничена, на дату 4 места, вас 24: заявка оператору тура, не отказ', async () => {
    const r = await call({ ...BASE, participants: 24 });
    expect(r.isError, r.content[0]?.text).toBeUndefined();
    expect(createLeadMock).toHaveBeenCalledTimes(1);
    expect(lead().operator_id).toBe('op-uuid-1');
    expect(lead().comment).toContain('Группа больше мест: на дату свободно 4 мест, а в группе 24 чел. Возьмёте ли всю группу');
    expect(lead().source_data).toMatchObject({ group_over_seats: true, seats_on_date: 4, interests: ['trekking'], participants: 24 });
    expect(r.content[0]!.text).toMatch(/Заявка оператору отправлена запросом на всю группу/);
    expect(r.content[0]!.text).toMatch(/Места не закреплены/);
    expect(r.content[0]!.text).toMatch(/Если он откажет, заявку на группу увидят другие операторы/);
    expect(r.structuredContent?.group).toEqual({ code: 'group_over_seats', tour_id: 70, participants: 24 });
    expect(new Ajv({ strict: false }).validate(WRITE_OUTPUT_SCHEMA, r.structuredContent)).toBe(true);
  });

  it('слова клиента — в заявке; лично оператору заявка MCP до подтверждения контакта не уходит (1551, «да» 14.12)', async () => {
    // Телефон назвал агент: заявка записана с требованием подтверждения, и
    // оператор получит её (с переводом слов клиента — lib/notifications/
    // lead-notify) только после подтверждения человеком в боте.
    const words = '我们需要中文向导，带两个小孩';
    const r = await call({ ...BASE, participants: 24, comment: words });
    expect(r.isError, r.content[0]?.text).toBeUndefined();
    const saved = (createLeadMock.mock.calls as unknown as Array<[{ comment: string; contact_verify?: string }]>)
      .map((c) => c[0]).find((c) => c.comment.includes(words))!;
    expect(saved.comment).toContain('участников 24');
    expect(saved.contact_verify).toBe('required');
    await new Promise((res) => setTimeout(res, 30));
    type Sent = { comment: string };
    const calls = (personalNotifyMock.mock.calls as unknown as Array<[Sent]>).map((c) => c[0]);
    expect(calls.some((c) => c.comment.includes(words))).toBe(false);
  });

  it('группа в потолок заявки (10 из 12), а на дату 4: у тура без потолка группы — запрос, у обычного — отказ', async () => {
    facts = { max_participants: 12, group_size_unlimited: true, activity_type: 'trekking' };
    const unlimited = await call({ ...BASE, participants: 10 });
    expect(createLeadMock).toHaveBeenCalledTimes(1);
    expect(unlimited.structuredContent?.group).toEqual({ code: 'group_over_seats', tour_id: 70, participants: 10 });
    createLeadMock.mockClear();
    facts = { max_participants: 12, group_size_unlimited: false, activity_type: 'trekking' };
    const capped = await call({ ...BASE, participants: 10 });
    expect(createLeadMock).not.toHaveBeenCalled();
    expect(capped.content[0]!.text).toMatch(/мест на 10 чел. не хватает — заявка не создана/);
  });

  it('группа больше потолка тура (до 4) — тоже запрос, с потолком в словах', async () => {
    facts = { max_participants: 4, group_size_unlimited: false, activity_type: 'volcano' };
    const r = await call({ ...BASE, participants: 24 });
    expect(createLeadMock).toHaveBeenCalledTimes(1);
    expect(r.content[0]!.text).toContain('на эту дату по календарю мест на всю группу не хватает, а в группе 24 чел.');
    expect(r.content[0]!.text).not.toContain('тур берёт до 4');
    expect(r.structuredContent?.group).not.toHaveProperty('tour_max');
    expect(r.structuredContent?.group).not.toHaveProperty('seats_on_date');
  });

  it('группа входит в потолок, а дата занята — прежний отказ с ближайшими датами', async () => {
    facts = { max_participants: 10, group_size_unlimited: false, activity_type: 'volcano' };
    avail.remaining = 2;
    const r = await call({ ...BASE, participants: 5 });
    expect(createLeadMock).not.toHaveBeenCalled();
    expect(r.content[0]!.text).toMatch(/мест на 5 чел. не хватает — заявка не создана/);
    expect(r.structuredContent?.group).toBeUndefined();
  });

  it('без расписания: группа сверх потолка — заявка оператору, в потолке — запрос мест, как прежде', async () => {
    avail.keepsSchedule = false;
    avail.remaining = 0;
    facts = { max_participants: 12, group_size_unlimited: true, activity_type: 'trekking' };
    const big = await call({ ...BASE, participants: 24 });
    expect(createLeadMock).toHaveBeenCalledTimes(1);
    expect(seatRequestMock).not.toHaveBeenCalled();
    expect(big.content[0]!.text).toContain('расписания у тура в системе нет, а в группе 24 чел.');
    createLeadMock.mockClear();
    await call({ ...BASE, participants: 6 });
    expect(seatRequestMock).toHaveBeenCalledTimes(1);
    expect(createLeadMock).not.toHaveBeenCalled();
  });

  it('группу тура прочитать не удалось — прежний путь (отказ по местам), не запрос наугад', async () => {
    facts = new Error('connection terminated');
    const r = await call({ ...BASE, participants: 24 });
    expect(createLeadMock).not.toHaveBeenCalled();
    expect(r.content[0]!.text).toMatch(/заявка не создана/);
  });

  it('проба (test: true) называет запрос на всю группу и ничего не пишет', async () => {
    const r = await call({ ...BASE, participants: 24, test: true });
    expect(r.content[0]!.text).toMatch(/Без test: true ушла бы: запрос оператору на всю группу/);
    expect(createLeadMock).not.toHaveBeenCalled();
    expect(r.structuredContent).toMatchObject({ test: true, group: { code: 'group_over_seats' } });
  });
});

describe('дата, где число мест назвал Ведар (1543, план броней 0.8): слова без числа, гейт прежний', () => {
  beforeEach(() => { avail.vedar = true; });

  it('заявка в пределах мест: агенту — кто открыл дату, без числа; оператору — вопрос о дне; в источнике — метка', async () => {
    facts = { max_participants: 12, group_size_unlimited: false, activity_type: 'trekking' };
    avail.remaining = 8;
    const r = await call({ ...BASE, participants: 2 });
    expect(r.isError, r.content[0]?.text).toBeUndefined();
    const text = r.content[0]!.text;
    expect(text).toContain(`Заявка оператору принята: "${TOUR.title}", ${DATE}. ${VEDAR_SEATS_REQUEST_TEXT} `);
    expect(text).not.toMatch(/свободно|8 мест/);
    expect(createLeadMock).toHaveBeenCalledTimes(1);
    expect(lead().comment).toContain(`участников 2.${VEDAR_SEATS_LEAD_NOTE}`);
    expect(lead().source_data).toMatchObject({ seats_origin: 'platform_capacity', participants: 2 });
    expect(lead().source_data).not.toHaveProperty('seats_on_date');
  });

  it('без метки — прежние слова с числом, без вопроса оператору', async () => {
    avail.vedar = false;
    facts = { max_participants: 12, group_size_unlimited: false, activity_type: 'trekking' };
    avail.remaining = 8;
    const r = await call({ ...BASE, participants: 2 });
    expect(r.content[0]!.text).toContain('Сейчас на эту дату есть места.');
    expect(r.content[0]!.text).not.toContain(VEDAR_SEATS_REQUEST_TEXT);
    expect(lead().comment).not.toContain(VEDAR_SEATS_LEAD_NOTE);
    expect(lead().source_data).not.toHaveProperty('seats_origin');
  });

  it('проба называет пометку, а не число', async () => {
    facts = { max_participants: 12, group_size_unlimited: false, activity_type: 'trekking' };
    avail.remaining = 8;
    const r = await call({ ...BASE, participants: 2, test: true });
    expect(r.content[0]!.text).toContain(`участников 2; ${VEDAR_SEATS_TAG} — дату открыл Ведар.`);
    expect(r.content[0]!.text).not.toMatch(/свободно 8/);
    expect(createLeadMock).not.toHaveBeenCalled();
  });

  it('группа сверх мест: в поле group числа нет, есть seats_origin; схема ответа его принимает', async () => {
    facts = { max_participants: 8, group_size_unlimited: false, activity_type: 'trekking' };
    avail.remaining = 8;
    const r = await call({ ...BASE, participants: 20 });
    expect(r.structuredContent?.group).toEqual({
      code: 'group_over_seats', tour_id: 70, seats_origin: 'platform_capacity', participants: 20,
    });
    expect(new Ajv({ strict: false }).validate(WRITE_OUTPUT_SCHEMA, r.structuredContent)).toBe(true);
    expect(r.content[0]!.text).toContain(`на дату ${VEDAR_SEATS_TAG} (дату открыл Ведар), а в группе 20 чел.`);
    expect(r.content[0]!.text).not.toMatch(/свободно 8/);
    expect(lead().source_data).toMatchObject({ group_over_seats: true, seats_on_date: null, seats_origin: 'platform_capacity' });
  });

  it('часть мест занята, группа в потолке: отказ без числа, ближайшие даты — с пометкой и объяснением', async () => {
    facts = { max_participants: 10, group_size_unlimited: false, activity_type: 'volcano' };
    avail.remaining = 3;
    avail.booked = 7;
    const r = await call({ ...BASE, participants: 5 });
    expect(createLeadMock).not.toHaveBeenCalled();
    const text = r.content[0]!.text;
    expect(text).toContain('мест на 5 чел. не хватает, часть уже занята бронями: число мест на дате назвал Ведар, а не оператор, и оператор его не подтверждал — заявка не создана.');
    expect(text).not.toMatch(/только 3 мест|3 мест/);
    // Ближайшая дата с местами на всех — тоже с меткой: пометка и одно объяснение.
    avail.near = 9;
    const again = (await call({ ...BASE, participants: 5 })).content[0]!.text;
    expect(again).toMatch(new RegExp(`Ближайшие даты с местами: \\d{4}-\\d{2}-\\d{2} \\(${VEDAR_SEATS_TAG}\\)\\.`));
    expect(again).toContain(VEDAR_SEATS_AGENT_NOTE);
    expect(again).not.toMatch(/9 мест/);
  });

  it('мест не хватает, а броней нет (вместимость тура подняли после 1420): «занята бронями» не говорится', async () => {
    facts = { max_participants: 10, group_size_unlimited: false, activity_type: 'volcano' };
    avail.remaining = 6;
    avail.booked = 0;
    const text = (await call({ ...BASE, participants: 8 })).content[0]!.text;
    expect(createLeadMock).not.toHaveBeenCalled();
    expect(text).toContain('мест на 8 чел. не хватает: число мест на дате назвал Ведар, а не оператор, и оператор его не подтверждал — заявка не создана.');
    expect(text).not.toMatch(/бронями|6 мест/);
  });
});

describe('описание create_booking_request называет запрос на группу (аудит 09.11)', () => {
  it('«при 0 мест заявка не создаётся» — с исключением для группы сверх выезда', async () => {
    // Аудит 09.11: описание обещало «нет мест — заявки нет», а проба отвечала
    // «ушёл бы запрос оператору на всю группу». Поведение — слово владельца
    // 08.11; описание обязано его называть, иначе агент обещает человеку отказ.
    const { BOOKING_REQUEST_TOOL } = await import('@/lib/mcp/public-tools');
    // Слова сокращены 15.11 под предел моста (два вызова, #3399 п. 4); смысл тот же.
    expect(BOOKING_REQUEST_TOOL.description).toMatch(/Нет мест — заявки нет/);
    expect(BOOKING_REQUEST_TOOL.description).toMatch(/Запрос оператору вместо отказа, места не закрепляются[^.]*группа больше, чем берёт тур, или не ограничена — запрос на всю группу/);
  });
});

/**
 * shortDateOutcome (lib/mcp/booking-capacity) — правило, по которому
 * get_tour_availability говорит, что гейт сделает с группой на дате, где мест
 * меньше, чем людей (ревью #4193). Правило — копия порядка самого гейта, и
 * сверяется с ним вызовом роута на каждом сочетании: тур с календарём и без,
 * группа без предела, с пределом и не прочитанная, группа в потолке и сверх.
 */
describe('исход гейта на дате, где мест не хватит, — то же правило, что у get_tour_availability', () => {
  const FACTS: Array<[string, Record<string, unknown> | Error]> = [
    ['без предела', { max_participants: 12, group_size_unlimited: true, activity_type: 'trekking' }],
    ['с пределом 12', { max_participants: 12, group_size_unlimited: false, activity_type: 'trekking' }],
    ['не прочитана', Object.assign(new Error('группа не прочитана'), { code: '57P01' })],
  ];
  // Сезон тура: не записан — окно без границ; записан позже даты заявки — дата
  // вне окна, и тур без календаря гейт отклоняет раньше группы (Bugbot #4193).
  const SEASONS: Array<{ season: string; fields: Record<string, string>; inRequestWindow: boolean }> = [
    { season: 'сезон не записан', fields: {}, inRequestWindow: true },
    { season: 'дата до сезона', fields: { season_start: inDays(60), season_end: inDays(120) }, inRequestWindow: false },
  ];
  afterEach(() => {
    Reflect.deleteProperty(TOUR, 'season_start');
    Reflect.deleteProperty(TOUR, 'season_end');
    vi.restoreAllMocks();
  });
  const cases = ([true, false, null] as const).flatMap((keeps) => FACTS.flatMap(([label, f]) => SEASONS.flatMap((season) =>
    [6, 20].map((n) => ({ keeps, label, f, n, ...season })))));
  it.each(cases)(
    'календарь $keeps, группа $label, $n чел. при 4 местах, $season',
    async ({ keeps, f, n: participants, fields, inRequestWindow }) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      avail.keepsSchedule = keeps;
      facts = f;
      Object.assign(TOUR, fields);
      const expected = shortDateOutcome(
        keeps === true ? await loadTourGroupFacts(70) : null,
        { participants, remaining: avail.remaining, keepsSchedule: keeps, inRequestWindow },
      );
      const before = createLeadMock.mock.calls.length + seatRequestMock.mock.calls.length;
      const res = await call({ ...BASE, participants });
      const wrote = createLeadMock.mock.calls.length + seatRequestMock.mock.calls.length > before;
      expect(wrote ? 'request' : 'refuse').toBe(expected);
      if (!wrote) expect(res.content[0]?.text).toMatch(/заявка не создана/i);
    },
  );
});
