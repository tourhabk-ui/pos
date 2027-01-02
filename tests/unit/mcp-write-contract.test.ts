/**
 * Договор шести заявок MCP (ревью MCP 08.11), вызовом роута:
 *
 *   - `test: true` у каждой из шести: проверки проходят, но ничего не
 *     записывается и никому не уходит — ни лида, ни запроса мест, ни заявки
 *     хозяину, ни строки ключа, ни личного сообщения партнёру. Повод: живая
 *     проверка внешним агентом — демонстрационная заявка ушла менеджеру;
 *   - пробный ключ get_request_status читает состоянием `test`;
 *   - structuredContent пишущего инструмента: ключ, страница, подписка — без
 *     регулярки по тексту;
 *   - телефон, которого не бывает (+70000000000), — отказ до записи.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import type { CharterCarrier } from '@/lib/transfers/charter-format';

const { createLeadMock, query, seatRequestMock, sendPdAlertMock, partnerNotifyMock, personalNotifyMock, avail } = vi.hoisted(() => ({
  createLeadMock: vi.fn(async (_: Record<string, unknown>) => 'lead-1' as string | null),
  query: vi.fn(),
  seatRequestMock: vi.fn(),
  sendPdAlertMock: vi.fn(),
  partnerNotifyMock: vi.fn(async () => ({ state: 'no_channel' })),
  personalNotifyMock: vi.fn(async () => ({ state: 'no_channel' })),
  avail: { remaining: 10, keepsSchedule: true },
}));

vi.mock('@/lib/leads/create', () => ({
  createLead: (p: Record<string, unknown>) => createLeadMock(p),
  createLeadDetailed: async (p: Record<string, unknown>) => { const id = await createLeadMock(p); return id ? { id, created: true } : null; },
  findRecentLeadByCommentPrefix: async () => null,
}));
vi.mock('@/lib/kuzmich/core', () => ({ executeKuzmichTool: async () => 'ok' }));
vi.mock('@/lib/planner', () => ({
  createPlannerCache: () => ({}),
  fetchAvailabilityForTour: async (_id: string, from: string) => [{ date: from, remaining: avail.remaining, priceOverride: null }],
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
    offers: [{ title: 'Suzuki Jimny', bodyKind: 'suv', priceRubPerDay: 5000, priceIsFrom: false, depositRub: 10000 }],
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
import { implausiblePhone, normalizePhone } from '@/lib/mcp/normalize-phone';
import Ajv from 'ajv';
import { isTestKey, issueTestKey, WRITE_OUTPUT_SCHEMA, WRITE_NO_TOUR_OUTPUT_SCHEMA } from '@/lib/mcp/test-run';
import { compactOutputSchema } from '@/lib/mcp/compact-output-schema';
import {
  PUBLIC_MCP_TOOLS, LISTED_REQUEST_TOOL_NAMES, CREATE_LEAD_TOOL, BOOKING_REQUEST_TOOL, STAY_REQUEST_TOOL,
  REQUEST_CHARTER_TOOL, CAR_RENTAL_REQUEST_TOOL,
} from '@/lib/mcp/public-tools';
import { confirmTokenOf, isDraft, pendingPurposesOf, sendAsHuman } from '../helpers/mcp-two-step';

const TOUR = { id: 27, title: 'Сплав по реке Быстрая', operator_id: 'op-uuid-1', base_price: 13000, price_unit: 'person', nearest_free_date: null };
const STAY_ID = '3b2551c7-ed5c-47c8-bb93-41ca6a278c1e';
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

let ip = 0;
async function call(name: string, args: Record<string, unknown>) {
  ip += 1;
  const res = await POST(new NextRequest('http://localhost/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': `10.8.${Math.floor(ip / 250)}.${ip % 250}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  }));
  return (await res.json()).result as {
    isError?: boolean; content: Array<{ text: string }>;
    structuredContent?: {
      test: boolean; accepted: number; requests: Array<{ tool: string; outcome: string; status_key: string | null; status_page: string | null; notify: unknown }>;
      confirmation?: { url: string; expires_in_min: number; draft_id: string; draft_hash: string };
    };
  };
}

/**
 * Схема ответа, которую инструмент публикует в tools/list, — и ответ того же
 * вызова (#4238): ответ ей соответствует и не несёт полей, которых схема не
 * называет. Иначе агент, разбирающий structuredContent по схеме, не узнал бы
 * поле, а сужение схемы спрятало бы его.
 */
const ajv = new Ajv({ strict: false });
/** Прежние имена (#4293) в tools/list не стоят, но хост помнит их схему: ответ обязан ей соответствовать и дальше. */
const LEGACY = [CREATE_LEAD_TOOL, BOOKING_REQUEST_TOOL, STAY_REQUEST_TOOL, REQUEST_CHARTER_TOOL, CAR_RENTAL_REQUEST_TOOL];
function publishedOutputSchema(tool: string): unknown {
  return PUBLIC_MCP_TOOLS.find((t) => t.name === tool)?.outputSchema
    ?? compactOutputSchema(LEGACY.find((t) => t.name === tool)?.outputSchema);
}
function undeclaredKeys(schema: unknown, value: unknown, path = ''): string[] {
  const s = schema as { properties?: Record<string, unknown>; items?: unknown };
  if (Array.isArray(value)) return value.flatMap((v, i) => undeclaredKeys(s?.items, v, `${path}[${i}]`));
  if (value && typeof value === 'object' && s?.properties) {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => (k in s.properties!
      ? undeclaredKeys(s.properties![k], v, `${path}.${k}`)
      : [`${path}.${k}`]));
  }
  return [];
}
function fitsPublishedSchema(tool: string, structured: unknown): void {
  const schema = publishedOutputSchema(tool);
  expect(schema, tool).toBeDefined();
  expect(ajv.validate(schema as object, structured), `${tool}: ${ajv.errorsText()}`).toBe(true);
  expect(undeclaredKeys(schema, structured), tool).toEqual([]);
}

const PERSON = { name: 'Иван Петров', phone: '+79001234567', consent: true };
const DATE = inDays(30);
const ARGS: Record<string, Record<string, unknown>> = {
  create_lead: { ...PERSON, comment: 'Хотим на вулкан в августе, 4 человека, бюджет 200000 руб' },
  create_booking_request: { ...PERSON, tour: '27', date: DATE, participants: 2 },
  create_stay_request: { ...PERSON, accommodation: STAY_ID, check_in: DATE, check_out: inDays(32), guests: 2 },
  request_charter: { ...PERSON, destination: 'Вулкан Авачинский', date_from: DATE, passengers: 4 },
  // Две части: одна часть ведёт себя как обычная заявка её исполнителя (mcp-one-request.test.ts).
  create_trip_request: { ...PERSON, tour: '27', tour_date: DATE, stay: STAY_ID, check_in: DATE, check_out: inDays(32), participants: 2 },
  // Прокат с 17.11 — тем же путём /confirm (слово владельца «Да, на /confirm»).
  create_car_rental_request: { ...PERSON, car: 'Suzuki Jimny', date_from: DATE, date_to: inDays(33) },
};

/** Всё, чем заявка доходит до человека или остаётся в базе. */
const WRITE_SQL = /INSERT INTO (leads|stay_requests|seat_requests|agent_request_keys|agent_request_notify|mcp_write_attempts|pd_consents)|UPDATE leads/i;
const writes = () => query.mock.calls.filter(([sql]) => WRITE_SQL.test(String(sql)));
const nothingSent = () => {
  expect(createLeadMock).not.toHaveBeenCalled();
  expect(seatRequestMock).not.toHaveBeenCalled();
  expect(sendPdAlertMock).not.toHaveBeenCalled();
  expect(partnerNotifyMock).not.toHaveBeenCalled();
  expect(personalNotifyMock).not.toHaveBeenCalled();
  expect(writes()).toEqual([]);
};

beforeEach(() => {
  process.env.MCP_HASH_SALT = 'соль-для-теста';
  avail.remaining = 10;
  avail.keepsSchedule = true;
  for (const m of [createLeadMock, seatRequestMock, sendPdAlertMock, partnerNotifyMock, personalNotifyMock]) m.mockClear();
  sendPdAlertMock.mockResolvedValue({ delivered: true, channel: 'max', reason: 'доставлено в MAX' });
  query.mockReset().mockImplementation(async (sql: string) => {
    if (/COUNT\(\*\)/.test(sql)) return { rows: [{ a: '0', b: '0', c: '0' }] };
    if (/FROM operator_tours/.test(sql)) return { rows: [TOUR] };
    if (/AS has_site/.test(sql)) return { rows: [{ id: STAY_ID, name: 'Кутха', has_site: false, has_rooms: false, has_phone: true }] };
    return { rows: [] };
  });
});

describe('test: true — проверки как у заявки, ничего не записано и не отправлено', () => {
  for (const tool of Object.keys(ARGS)) {
    it(`${tool}: пробный ключ, ни записи, ни сообщения`, async () => {
      const r = await call(tool, { ...ARGS[tool], test: true });
      expect(r.isError, r.content[0]?.text).toBeUndefined();
      expect(r.content[0]!.text).toMatch(/test: true/);
      expect(r.content[0]!.text).toMatch(/не записан[аы]? и никому не передан|ничего не записано и никому не передано/);
      expect(r.structuredContent?.test).toBe(true);
      expect(r.structuredContent?.accepted).toBe(0);
      expect(r.structuredContent?.requests.length).toBeGreaterThan(0);
      fitsPublishedSchema(tool, r.structuredContent);
      for (const q of r.structuredContent!.requests) {
        expect(q.outcome).toBe('test');
        expect(isTestKey(q.status_key ?? '')).toBe(true);
      }
      // Сводка поездки целиком не говорит «создано» о пробе.
      if (tool === 'create_trip_request') {
        expect(r.content[0]!.text).toMatch(/\(проба, test: true\)/);
        expect(r.content[0]!.text).not.toMatch(/создано частей|: создано\./);
      }
      nothingSent();
    });
  }

  it('тур без расписания: запрос мест оператору в пробе не уходит', async () => {
    avail.remaining = 0;
    avail.keepsSchedule = false;
    const r = await call('create_booking_request', { ...ARGS.create_booking_request, test: true });
    expect(r.content[0]!.text).toMatch(/запрос мест оператору в мессенджер/);
    expect(r.structuredContent?.requests[0]?.outcome).toBe('test');
    nothingSent();
  });

  it('прокат: проба с первого вызова, без кода подтверждения; лид не пишется (до 08.11 менеджер его видел)', async () => {
    const r = await call('create_car_rental_request', { ...ARGS.create_car_rental_request, test: true });
    expect(r.isError, r.content[0]?.text).toBeUndefined();
    expect(r.content[0]!.text).not.toMatch(/код подтверждения|confirmation/i);
    expect(r.structuredContent?.requests[0]?.outcome).toBe('test');
    nothingSent();
  });

  it('строка "true" — тоже проба; без согласия проба отвечает тем же отказом, что заявка', async () => {
    const asString = await call('create_lead', { ...ARGS.create_lead, test: 'true' });
    expect(asString.structuredContent?.test).toBe(true);
    const noConsent = await call('create_lead', { ...ARGS.create_lead, consent: false, test: true });
    expect(noConsent.isError).toBe(true);
    expect(noConsent.content[0]!.text).toMatch(/нет согласия на обработку персональных данных/);
    nothingSent();
  });

  it('get_request_status читает пробный ключ состоянием test, ключ в базе не ищет', async () => {
    const r = await call('create_lead', { ...ARGS.create_lead, test: true });
    const key = r.structuredContent!.requests[0]!.status_key!;
    query.mockClear();
    const st = await call('get_request_status', { key });
    expect(st.isError).toBeUndefined();
    expect(JSON.parse(st.content[0]!.text)).toMatchObject({ state: 'test', kind: 'lead', consent_purpose: 'operator' });
    // Журнал вызова пишется как всегда; ключ в базе не ищется.
    expect(query.mock.calls.some(([sql]) => /agent_request_keys/.test(String(sql)))).toBe(false);
    const stay = issueTestKey('stay_request', 'stay');
    expect(JSON.parse((await call('get_request_status', { key: stay })).content[0]!.text)).toMatchObject({ state: 'test', kind: 'stay_request', consent_purpose: 'stay' });
  });

  it('пробный ключ не путается с настоящим: другая длина и вид', () => {
    expect(issueTestKey('lead', 'operator')).not.toHaveLength(32);
    expect(isTestKey('test_lead_op_' + 'a'.repeat(16))).toBe(true);
    expect(isTestKey('a'.repeat(32))).toBe(false);
    expect(isTestKey('test_' + 'a'.repeat(27))).toBe(false);
  });
});

/** Отложенные заявки памяти-хранилища (tests/helpers/mcp-two-step). */
async function pendingRows(): Promise<Map<string, { tool: string; args: Record<string, unknown>; via: string }>> {
  const mod = await import('@/lib/mcp/pending-request') as unknown as { __rows: Map<string, { tool: string; args: Record<string, unknown>; via: string }> };
  return mod.__rows;
}

describe('вызов агента — черновик и ссылка человеку: ничего не записано и не отправлено (lib/mcp/pending-request)', () => {
  for (const tool of Object.keys(ARGS)) {
    it(`${tool}: черновик со ссылкой, ни записи, ни сообщения; ссылка — та же, что в тексте`, async () => {
      const r = await call(tool, { ...ARGS[tool], consent: false });
      expect(r.isError, r.content[0]?.text).toBeUndefined();
      const text = r.content[0]!.text;
      expect(isDraft(text), text).toBe(true);
      // Чужая модель не прочтёт черновик как бронь (#5002).
      expect(r.structuredContent).toMatchObject({ test: false, accepted: 0, requests: [], is_confirmed_booking: false, human_action_required: true });
      expect(r.structuredContent?.confirmation).toEqual({ url: `https://vedarai.ru/confirm#${confirmTokenOf(text)}`, expires_in_min: 60, draft_id: expect.stringMatching(/^[0-9a-f]{12}$/), draft_hash: expect.stringMatching(/^[0-9a-f]{64}$/) });
      fitsPublishedSchema(tool, r.structuredContent);
      // Имя и телефон в черновик (он идёт в модель) не попадают.
      expect(text).not.toMatch(/Иван|Петров|9001234567/);
      nothingSent();
      // Отложена заявка этого инструмента со входом mcp; согласие агента в
      // неё не попадает — его даст человек на странице.
      const row = (await pendingRows()).get(confirmTokenOf(text))!;
      expect(row).toMatchObject({ tool, via: 'mcp' });
      expect(row.args).not.toHaveProperty('consent');
    });
  }

  it.each(['create_booking_request', 'create_car_rental_request'])('прежний код подтверждения не принимается (%s): вызов с confirmation — снова черновик, ничего не записано', async (tool) => {
    const r = await call(tool, { ...ARGS[tool], confirmation: 'abc.12345678.abcdefghijklmnopqrstuv' });
    expect(r.isError, r.content[0]?.text).toBeUndefined();
    expect(isDraft(r.content[0]!.text)).toBe(true);
    expect(r.structuredContent).toMatchObject({ accepted: 0, requests: [] });
    nothingSent();
    // Код и в отложенную заявку не попадает: схемы заявок его не знают.
    expect((await pendingRows()).get(confirmTokenOf(r.content[0]!.text))!.args).not.toHaveProperty('confirmation');
  });
});

describe('место записи говорит, что заявка записана (#4466)', () => {
  // Повтор по idempotency_key верит этому исходу, а не словам ответа. Новый
  // путь записи без отметки оставил бы «не подтверждено» у записанной заявки.
  let n = 0;
  const pressed = async (tool: string) => {
    const draft = await call(tool, ARGS[tool]!);
    n += 1;
    return sendAsHuman(draft.content[0]!.text, `10.8.249.${n}`);
  };
  it.each(Object.keys(ARGS))('%s: отправлена человеком — recorded: true', async (tool) => {
    // Жильё пишет настоящий сервис: объект принимает заявки, ночи свободны, строка вставлена.
    const base = query.getMockImplementation()!;
    query.mockImplementation(async (sql: string, ...rest: unknown[]) => {
      if (/AS price_from/.test(sql)) return { rows: [{ name: 'Кутха', price_from: null, price_to: null, max_chat_id: '7001', telegram_chat_id: null }] };
      if (/INSERT INTO stay_requests/.test(sql)) return { rows: [{ id: '41' }] };
      return base(sql, ...rest);
    });
    const out = await pressed(tool);
    expect(out, 'text' in out ? out.text : '').toMatchObject({ kind: 'ok', recorded: true });
  });

  it('тур без расписания: запрос мест ушёл — записан; не ушёл — не записан', async () => {
    avail.remaining = 0;
    avail.keepsSchedule = false;
    seatRequestMock.mockResolvedValueOnce({ ok: true, requestId: 'r1', statusToken: 'TOK', deadlineAt: new Date('2099-01-01T05:00:00Z'), operatorDelivery: 'max' });
    expect(await pressed('create_booking_request')).toMatchObject({ kind: 'ok', recorded: true });
    seatRequestMock.mockResolvedValueOnce({ ok: false, reason: 'no_operator_channel' });
    expect(await pressed('create_booking_request')).toMatchObject({ recorded: false });
  });
});

describe('настоящая заявка: ключ, страница и подписка — структурно', () => {
  it('create_booking_request: accepted 1, ключ и страница с ключом, подписки нет — null', async () => {
    // Черновик агента ничего не пишет, запись — нажатие человека на /confirm.
    const draft = await call('create_booking_request', ARGS.create_booking_request);
    expect(draft.structuredContent).toMatchObject({ test: false, accepted: 0, requests: [] });
    nothingSent();
    const r = await sendAsHuman(draft.content[0]!.text, '10.8.250.1');
    expect(r.kind, 'text' in r ? r.text : '').toBe('ok');
    if (r.kind !== 'ok') return;
    const s = r.structured as NonNullable<Awaited<ReturnType<typeof call>>['structuredContent']>;
    expect(s).toMatchObject({ test: false, accepted: 1 });
    // У отправленной заявки ссылки на подтверждение нет: отправлять больше нечего.
    expect(s).not.toHaveProperty('confirmation');
    const q = s.requests[0]!;
    expect(q).toMatchObject({ tool: 'create_booking_request', outcome: 'accepted', notify: null });
    expect(q.status_key).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(q.status_page).toBe(`https://vedarai.ru/request-status#${q.status_key}`);
    // Тот же ключ — в тексте: структура не расходится с ответом.
    expect(r.text).toContain(q.status_key!);
    expect(createLeadMock).toHaveBeenCalledTimes(1);
    // Согласие — человека на странице, с её адресом (#3399, п. 4).
    expect(createLeadMock.mock.calls[0]![0].pd_consent).toMatchObject({ source: 'request-page', ip: '10.8.250.1' });
  });

  it('ссылка одноразовая: второе «Отправить» той же ссылкой ничего не пишет (ревью #3414)', async () => {
    const draft = await call('create_booking_request', ARGS.create_booking_request);
    await sendAsHuman(draft.content[0]!.text, '10.8.250.2');
    expect(createLeadMock).toHaveBeenCalledTimes(1);
    await expect(sendAsHuman(draft.content[0]!.text, '10.8.250.3')).rejects.toThrow('Отложенная заявка не забрана: gone');
    expect(createLeadMock).toHaveBeenCalledTimes(1);
  });

  it('заявка не создана (тура нет) — accepted 0, список пуст', async () => {
    query.mockImplementation(async (sql: string) => (/COUNT\(\*\)/.test(sql) ? { rows: [{ a: '0', b: '0', c: '0' }] } : { rows: [] }));
    const r = await call('create_booking_request', { ...ARGS.create_booking_request, tour: 'Несуществующий тур' });
    // Причина — кодом, а не только текстом (#4466): агент не разбирает фразу.
    expect(r.structuredContent).toEqual({
      test: false, accepted: 0, is_confirmed_booking: false, human_action_required: false, requests: [], text: r.content.map((c) => c.text).join(''),
      error: { code: 'tour_not_found', message: expect.stringContaining('заявка не создана') },
    });
  });

  it('у заявки объявлены поле test и outputSchema — наружу без описаний полей (#4238)', () => {
    const writers = PUBLIC_MCP_TOOLS.filter((t) => LISTED_REQUEST_TOOL_NAMES.includes(t.name));
    expect(writers.map((t) => t.name)).toEqual(['create_trip_request']);
    for (const t of [...writers, ...LEGACY]) {
      expect((t.inputSchema as { properties: Record<string, { type?: string }> }).properties.test?.type, t.name).toBe('boolean');
    }
    expect(writers[0]!.outputSchema).toEqual(compactOutputSchema(WRITE_OUTPUT_SCHEMA));
    // Статус места тура и группу сверх мест из прежних имён отдаёт только заявка на тур.
    for (const t of LEGACY) expect(t.outputSchema, t.name).toEqual(t === BOOKING_REQUEST_TOOL ? WRITE_OUTPUT_SCHEMA : WRITE_NO_TOUR_OUTPUT_SCHEMA);
  });
});

describe('телефон, которого не бывает, — отказ до записи', () => {
  it('+70000000000 и номер из одних единиц — не номер; «красивый» номер — номер', () => {
    expect(implausiblePhone(normalizePhone('+70000000000')!)).toBe(true);
    expect(implausiblePhone(normalizePhone('+7 123 456-78-90')!)).toBe(true);
    expect(implausiblePhone(normalizePhone('+7 200 111-22-33')!)).toBe(true);
    expect(implausiblePhone('+1111111111')).toBe(true);
    expect(implausiblePhone(normalizePhone('+7 914 777-77-77')!)).toBe(false);
    expect(implausiblePhone(normalizePhone('8 999 999-99-99')!)).toBe(false);
    expect(implausiblePhone(normalizePhone('+7 701 123-45-67')!)).toBe(false); // Казахстан
    expect(implausiblePhone(normalizePhone('+49 30 1234567')!)).toBe(false);
  });

  for (const tool of ['create_lead', 'create_booking_request', 'create_stay_request', 'request_charter'] as const) {
    it(`${tool}: +70000000000 — отказ, лида нет; подсказка про test: true`, async () => {
      const r = await call(tool, { ...ARGS[tool], phone: '+70000000000' });
      expect(r.isError).toBe(true);
      expect(r.content[0]!.text).toMatch(/phone — такого номера не бывает/);
      expect(r.content[0]!.text).toMatch(/test: true/);
      nothingSent();
    });
  }
});

/**
 * Одна заявка вместо шести (#4293). Пять прежних имён сервер исполняет, но в
 * tools/list не ставит: хосты держат старый список у себя, и отказ по живому
 * вчера имени сломал бы их молча. Заявка с одной частью — та же заявка, что
 * под прежним именем.
 */
describe('одна заявка вместо шести (#4293)', () => {
  const SAME: Record<string, Record<string, unknown>> = {
    create_lead: { ...PERSON, selection: ARGS.create_lead!.comment },
    create_booking_request: { ...PERSON, tour: '27', tour_date: DATE, participants: 2 },
    create_stay_request: { ...PERSON, stay: STAY_ID, check_in: DATE, check_out: inDays(32), participants: 2 },
    request_charter: { ...PERSON, transfer_destination: 'Вулкан Авачинский', transfer_date: DATE, participants: 4 },
    create_car_rental_request: { ...PERSON, car: 'Suzuki Jimny', car_date_from: DATE, car_date_to: inDays(33) },
  };
  const OLD = LEGACY.map((t) => t.name);
  const noToken = (s: string) => s.replace(/confirm#[A-Za-z0-9_-]{32}/g, 'confirm#…');
  /** Последняя строка журнала вызовов: инструмент и «как просили». */
  const journal = () => {
    const row = query.mock.calls.filter(([sql]) => /INSERT INTO mcp_tool_calls/.test(String(sql))).at(-1)?.[1] as unknown[];
    return { tool: row[0], requested: row[5] };
  };

  it('в tools/list заявка одна, прежних имён нет ни в списке, ни в отказе по чужому имени', async () => {
    const res = await POST(new NextRequest('http://localhost/api/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': '10.9.9.1' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    }));
    const names = ((await res.json()).result.tools as Array<{ name: string }>).map((t) => t.name);
    expect(names).toContain('create_trip_request');
    expect(names.filter((n) => OLD.includes(n))).toEqual([]);
  });

  it.each(Object.keys(SAME))('%s: прежнее имя и часть create_trip_request — один черновик и одно согласие', async (old) => {
    const before = await call(old, ARGS[old]!);
    const now = await call('create_trip_request', SAME[old]!);
    expect(isDraft(before.content[0]!.text), before.content[0]!.text).toBe(true);
    expect(noToken(now.content[0]!.text)).toBe(noToken(before.content[0]!.text));
    expect(await pendingPurposesOf(now.content[0]!.text)).toEqual(await pendingPurposesOf(before.content[0]!.text));
    nothingSent();
  });

  it.each(Object.keys(SAME))('%s: проба под обоими именами — один исход и один исполнитель', async (old) => {
    const before = await call(old, { ...ARGS[old], test: true });
    const now = await call('create_trip_request', { ...SAME[old], test: true });
    const shape = (r: typeof now) => r.structuredContent?.requests.map((q) => [q.tool, q.outcome]);
    expect(shape(now)).toEqual([[old, 'test']]);
    expect(shape(now)).toEqual(shape(before));
    fitsPublishedSchema('create_trip_request', now.structuredContent);
  });

  it('отказ единственной части — отказ её исполнителя с тем же кодом, а не «ни одна часть не создана»', async () => {
    query.mockImplementation(async (sql: string) => (/COUNT\(\*\)/.test(sql) ? { rows: [{ a: '0', b: '0', c: '0' }] } : { rows: [] }));
    const before = await call('create_booking_request', { ...ARGS.create_booking_request, tour: 'Несуществующий тур' });
    const now = await call('create_trip_request', { ...SAME.create_booking_request, tour: 'Несуществующий тур' });
    expect(now.content[0]!.text).toBe(before.content[0]!.text);
    expect((now.structuredContent as { error?: { code: string } }).error?.code).toBe('tour_not_found');
  });

  it('исполнитель отказал исключением — у одной части это отказ вызова с тем же кодом, а не «готово» с текстом отказа', async () => {
    const before = await call('create_lead', { ...ARGS.create_lead, comment: 'мало' });
    const now = await call('create_trip_request', { ...PERSON, selection: 'мало' });
    expect(before.isError).toBe(true);
    expect(now.isError).toBe(true);
    expect(now.content[0]!.text).toBe(before.content[0]!.text);
    nothingSent();
  });

  it('две части, одна отказана: вторая создана, отказ назван', async () => {
    const draft = await call('create_trip_request', {
      ...PERSON, tour: '27', tour_date: DATE, participants: 2, car: 'Нет такой машины', car_date_from: DATE, car_date_to: inDays(33),
    });
    expect(isDraft(draft.content[0]!.text), draft.content[0]!.text).toBe(true);
    const out = await sendAsHuman(draft.content[0]!.text, '10.8.251.1');
    expect(out).toMatchObject({ kind: 'ok', recorded: true });
    const text = out.kind === 'ok' ? out.text : '';
    expect(text).toMatch(/создано частей 1 из 2/);
    expect(text).toMatch(/— Тур: создано\./);
    expect(text).toMatch(/— Прокат: НЕ создано\. .*Нет такой машины/);
    expect(createLeadMock).toHaveBeenCalledTimes(1);
  });

  it('согласие — ровно тем, кому уйдут выбранные части', async () => {
    const purposes = async (args: Record<string, unknown>) =>
      [...await pendingPurposesOf((await call('create_trip_request', { ...PERSON, ...args })).content[0]!.text)].sort();
    const tour = { tour: '27', tour_date: DATE, participants: 2 };
    const car = { car: 'Suzuki Jimny', car_date_from: DATE, car_date_to: inDays(33) };
    expect(await purposes(tour)).toEqual(['operator']);
    expect(await purposes(car)).toEqual(['rental']);
    expect(await purposes({ selection: 'Хотим на вулкан в августе, четверо' })).toEqual(['operators']);
    expect(await purposes({ ...tour, ...car })).toEqual(['operator', 'rental']);
  });

  it('черновик без записанных текстов согласия: получатели — по частям заявки', async () => {
    const { consentPurposesForTool } = await import('@/lib/mcp/pending-confirm');
    expect(consentPurposesForTool('create_trip_request', { car: 'Suzuki Jimny' })).toEqual(['rental']);
    expect(consentPurposesForTool('create_trip_request', { selection: 'вулкан' })).toEqual(['operators']);
    expect(consentPurposesForTool('create_trip_request', { tour: '27', car: 'Suzuki Jimny' })).toEqual(['operator', 'rental']);
  });

  it('каждый свободный текст агента, который уйдёт адресату, человек видит до отправки (ревью #5117)', async () => {
    const shown = async (args: Record<string, unknown>) => {
      const r = await call('create_trip_request', { ...PERSON, ...args });
      expect(isDraft(r.content[0]!.text), r.content[0]!.text).toBe(true);
      const { readPendingRequest } = await import('@/lib/mcp/pending-request');
      const page = await readPendingRequest(confirmTokenOf(r.content[0]!.text));
      return page.kind === 'found' ? `${page.draftText}\n${page.comment}` : '';
    };
    const car = { car: 'Suzuki Jimny', car_date_from: DATE, car_date_to: inDays(33), car_pickup: 'у гостиницы ПОМЕТКА-ГДЕ' };
    const charter = { transfer_destination: 'Вулкан Авачинский ПОМЕТКА-КУДА', transfer_date: DATE, participants: 4 };
    const selection = { selection: 'Хотим на вулкан, ПОМЕТКА-ПОДБОР', comment: 'ПОМЕТКА-КОММЕНТАРИЙ' };
    expect(await shown(selection)).toMatch(/ПОМЕТКА-ПОДБОР[\s\S]*ПОМЕТКА-КОММЕНТАРИЙ/);
    expect(await shown(car)).toContain('ПОМЕТКА-ГДЕ');
    expect(await shown(charter)).toContain('ПОМЕТКА-КУДА');
    const all = await shown({ ...car, ...charter, ...selection });
    for (const mark of ['ГДЕ', 'КУДА', 'ПОДБОР', 'КОММЕНТАРИЙ']) expect(all, mark).toContain(`ПОМЕТКА-${mark}`);
    // Прокат исполнитель отклонит (название длиннее 120 знаков) и слов не повторит, но они едут партнёру в строке поездки.
    const rejected = await shown({ ...charter, car: `Машина ПОМЕТКА-ОТКАЗ ${'а'.repeat(150)}`, car_date_from: DATE, car_date_to: inDays(33) });
    expect(rejected).toMatch(/уйдёт частей 1 из 2\./);
    expect(rejected).toMatch(/— Прокат: НЕ уйдёт\./);
    expect(rejected).toMatch(/— Машина: уйдёт — заявка на машину/);
    expect(rejected).not.toMatch(/test: true|проба|НЕ создано/);
    expect(rejected).toContain('ПОМЕТКА-ОТКАЗ');
  });

  it('журнал: прежнее имя у чужого агента — «алиас: старое имя», каким бы написанием ни пришло', async () => {
    for (const old of OLD) {
      await call(old, ARGS[old]!);
      expect(journal(), old).toEqual({ tool: old, requested: 'алиас: старое имя' });
    }
    await call('vedar:create_lead', ARGS.create_lead!);
    expect(journal()).toEqual({ tool: 'create_lead', requested: 'алиас: старое имя' });
    await call('create_trip_request', SAME.create_booking_request!);
    expect(journal()).toEqual({ tool: 'create_trip_request', requested: null });
  });

  it('нажатие человека на /confirm прежним именем не помечается: имя из черновика, а не от агента', async () => {
    const draft = await call('create_booking_request', ARGS.create_booking_request!);
    await sendAsHuman(draft.content[0]!.text, '10.8.251.2');
    expect(journal()).toEqual({ tool: 'create_booking_request', requested: null });
  });

  it('прокат понимает имена полей, которыми исполнитель называет их в отказе', async () => {
    const { car_date_from: from, car_date_to: to, ...rest } = SAME.create_car_rental_request!;
    const r = await call('create_trip_request', { ...rest, date_from: from, date_to: to, company: 'test-prokat' });
    expect(isDraft(r.content[0]!.text), r.content[0]!.text).toBe(true);
  });
});
