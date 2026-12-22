/**
 * Бронь тура заводит только форма Ведара, и решает это сервер (#4477; решение
 * владельца 22.12 — вариант 2 вопроса 5, docs/BOOKING_SYSTEM_PLAN.md).
 *
 * До 22.12 дверь `POST /api/hub/bookings/create` судила по заголовку
 * `X-Vedar-Client`, который пишет сам клиент: программа называла себя формой,
 * и её бронь подтверждалась автоматом. Теперь форма берёт у сервера токен, а
 * дверь его гасит. Нет токена — брони нет, места не заняты: заявка ложится
 * черновиком, и человек сам отправляет её на /confirm.
 *
 * Судит вызов роута: настоящие проверка токена, черновик, автоподтверждение и
 * канал согласия. Подложены база (таблица токенов — в памяти; настоящий SQL —
 * tests/integration/booking-writers.pg.test.ts), общий модуль брони и рассылки.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';
import { NextRequest } from 'next/server';

const { queryMock, confirmMock, reserveMock, notifyMock, mailMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  confirmMock: vi.fn(),
  reserveMock: vi.fn(),
  notifyMock: vi.fn(),
  mailMock: vi.fn(),
}));

vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => queryMock(...a) }));
vi.mock('@/lib/bookings/booking.service', () => ({ confirmBooking: (...a: unknown[]) => confirmMock(...a) }));
vi.mock('@/lib/bookings/reserve', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/bookings/reserve')>();
  return { ...real, reserveBooking: (...a: unknown[]) => reserveMock(...a) };
});
vi.mock('@/lib/funnel/record', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/funnel/record')>();
  return { ...real, recordFunnelEvent: vi.fn(async () => 'ok' as const) };
});
vi.mock('@/lib/mcp/pending-request', async (orig) =>
  (await import('../helpers/mcp-two-step')).memoryPendingModule(await orig()));
vi.mock('@/lib/rate-limit', () => ({
  createRateLimiter: () => ({ check: () => true }),
  getTrustedClientIp: () => '203.0.113.9',
  getClientIp: () => '203.0.113.9',
}));
vi.mock('@/lib/bookings/notify-operator', () => ({
  notifyOperatorOfNewBooking: (...a: unknown[]) => notifyMock(...a),
}));
vi.mock('@/lib/notifications/tourist-mail', () => ({
  sendTouristMail: (...a: unknown[]) => mailMock(...a),
}));
vi.mock('@/lib/telegram/booking-notify', () => ({ notifyTouristBookingCreated: vi.fn() }));
vi.mock('@/lib/config', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/config')>();
  return { ...real, getPublicBaseUrl: () => 'https://vedarai.ru' };
});

import { POST } from '@/app/api/hub/bookings/create/route';
import { AUTO_CONFIRM_COMMENT } from '@/lib/bookings/auto-confirm';
import * as pending from '@/lib/mcp/pending-request';
// Заявка — только после входа (слово владельца 14.12): в этих проверках турист вошёл по почте.
vi.mock('@/lib/leads/lead-session', async (orig) => ({
  ...(await orig<typeof import('@/lib/leads/lead-session')>()),
  requireLeadSession: vi.fn(async () => ({ user: { userId: 'u-test', email: 'tourist@example.test', role: 'tourist' }, messenger: null })),
}));

interface Draft { tool: string; via: string; args: Record<string, unknown>; draftText: string; consentPurposes: string[]; isSelf?: boolean }
/** Черновики заявок — в памяти (memoryPendingModule). */
const draftRows = () => (pending as unknown as { __rows: Map<string, Draft> }).__rows;

const BODY = {
  tour_id: 79, tourist_name: 'Анна', tourist_email: 'a@example.com', tourist_phone: '+79140001122',
  participants_count: 2, booking_date: '2031-07-10', pd_consent: true, special_requests: 'Едем с ребёнком',
};

/** Таблица токенов: строка живёт, пока её не погасили. Ключ — sha256, как в базе. */
interface TokenRow { user: string; tour: number; expired?: boolean; used?: boolean }
let tokens: Map<string, TokenRow>;
const TOKEN = 'T'.repeat(32);
const issue = (token: string, row: TokenRow) => tokens.set(createHash('sha256').update(token).digest('hex'), row);
/** База не отвечает на запрос, в котором есть эти слова. */
let down: string | null;
let tourPublic: boolean;

async function db(sql: string, params: unknown[] = []): Promise<{ rows: unknown[] }> {
  if (down && sql.includes(down)) throw Object.assign(new Error('соединение оборвано'), { code: '57P01' });
  if (sql.includes('UPDATE booking_form_tokens')) {
    const [hash, user, tour] = params as [string, string, number];
    const t = tokens.get(hash);
    if (!t || t.user !== user || t.tour !== tour || t.used || t.expired) return { rows: [] };
    t.used = true;
    return { rows: [{ id: '1' }] };
  }
  if (sql.includes('SELECT ot.title FROM operator_tours')) return { rows: tourPublic ? [{ title: 'Толбачик' }] : [] };
  // Настройка оператора и дни тура в расписании — два чтения автоподтверждения.
  if (sql.includes('auto_confirm_bookings') || sql.includes('FROM tour_availability ta')) return { rows: [{ allowed: true }] };
  throw new Error('неизвестный запрос: ' + sql);
}
const askedSettings = () => queryMock.mock.calls.some(([sql]) => String(sql).includes('auto_confirm_bookings'));

function book(body: Record<string, unknown> = {}, headers: Record<string, string> = { 'X-Vedar-Client': 'tour-form' }) {
  return POST(new NextRequest('https://vedarai.ru/api/hub/bookings/create', {
    method: 'POST',
    body: JSON.stringify({ ...BODY, ...body }),
    headers: { 'content-type': 'application/json', ...headers },
  }));
}

beforeEach(() => {
  tokens = new Map();
  down = null;
  tourPublic = true;
  draftRows().clear();
  issue(TOKEN, { user: 'u-test', tour: 79 });
  queryMock.mockReset().mockImplementation(db);
  confirmMock.mockReset().mockResolvedValue({});
  reserveMock.mockReset().mockResolvedValue({
    bookingId: 5, accessToken: 'tok', totalPrice: 60000, operatorId: 'op', tourTitle: 'Толбачик',
    agentUserId: null, referralLinkId: null,
  });
  notifyMock.mockReset().mockResolvedValue(undefined);
  mailMock.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('форма Ведара с живым токеном: бронь и автоподтверждение, как раньше', () => {
  it.each([
    ['tour-form', 'tour-form'], ['cart', 'cart'], ['kuzmich', 'kuzmich-page'],
    ['kuzmich-widget', 'kuzmich-widget'], ['selection', 'selection'],
  ])('форма %s — бронь подтверждена автоматом, согласие подписано каналом %s', async (client, channel) => {
    const res = await book({ form_token: TOKEN }, { 'X-Vedar-Client': client });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ created: true, booking_status: 'confirmed' });
    expect(confirmMock).toHaveBeenCalledWith('5', null, AUTO_CONFIRM_COMMENT);
    expect(reserveMock.mock.calls[0]![0]).toMatchObject({ userId: 'u-test', pdConsent: { source: channel } });
    expect(notifyMock.mock.calls[0]![0]).toMatchObject({ via: 'website_auto_confirmed', bookingStatus: 'confirmed' });
    expect(mailMock.mock.calls[0]![2]).toMatchObject({ subject: expect.stringMatching(/подтверждена оператором/) });
    expect(draftRows().size).toBe(0);
  });

  it('токен решает и без заголовка: канал согласия тогда — «api», форма не выдумана', async () => {
    const res = await book({ form_token: TOKEN }, {});
    expect(res.status).toBe(200);
    expect(reserveMock.mock.calls[0]![0]).toMatchObject({ pdConsent: { source: 'api' } });
  });
});

describe('без живого токена брони нет, какой бы заголовок ни стоял', () => {
  const OTHER = 'O'.repeat(32);
  const cases: Array<[string, () => Record<string, unknown>]> = [
    ['токена нет, заголовок формы подделан', () => ({})],
    ['токен выдуман', () => ({ form_token: OTHER })],
    ['токен другого аккаунта', () => { issue(OTHER, { user: 'u-other', tour: 79 }); return { form_token: OTHER }; }],
    ['токен другого тура', () => { issue(OTHER, { user: 'u-test', tour: 80 }); return { form_token: OTHER }; }],
    ['токен истёк', () => { issue(OTHER, { user: 'u-test', tour: 79, expired: true }); return { form_token: OTHER }; }],
    ['токен уже использован', () => { issue(OTHER, { user: 'u-test', tour: 79, used: true }); return { form_token: OTHER }; }],
  ];
  it.each(cases)('%s — черновик и ссылка на /confirm', async (_name, prepare) => {
    const res = await book(prepare());
    expect(res.status).toBe(428);
    const body = await res.json() as { created: boolean; code: string; error: string; confirm_url: string; expires_in_min: number };
    expect(body).toMatchObject({ created: false, code: 'CONFIRM_REQUIRED', expires_in_min: 60 });
    expect(body.confirm_url).toMatch(/^https:\/\/vedarai\.ru\/confirm#[A-Za-z0-9_-]{32}$/);
    // Старая форма из кэша покажет только текст ошибки: ссылка стоит и в нём.
    expect(body.error).toBe(`Заявка ещё не отправлена. Откройте страницу и нажмите «Отправить»: ${body.confirm_url}`);
    // Ни брони, ни мест, ни подтверждения, ни писем.
    expect(reserveMock).not.toHaveBeenCalled();
    expect(askedSettings()).toBe(false);
    expect(confirmMock).not.toHaveBeenCalled();
    expect(notifyMock).not.toHaveBeenCalled();
    expect(mailMock).not.toHaveBeenCalled();
    // Черновик — тот же, что у ИИ-агента MCP: человек увидит, что отправляет.
    const draft = draftRows().get(body.confirm_url.split('#')[1]!);
    expect(draft).toMatchObject({
      tool: 'create_booking_request', via: 'mcp', consentPurposes: ['operator'],
      args: { tour: '79', date: '2031-07-10', participants: 2, name: 'Анна', phone: '+79140001122', comment: 'Едем с ребёнком' },
    });
    expect(draft!.draftText).toContain('заявка оператору на тур "Толбачик" (ID79), 2031-07-10, участников 2');
    // Согласие даёт человек на странице, а не pd_consent программы.
    expect(JSON.stringify(draft!.args)).not.toMatch(/consent/);
  });

  it('свой вызов владельца помечен в черновике: в счёт чужих он не идёт (1145)', async () => {
    await book({}, { cookie: 'vedar_self=1' });
    await book();
    expect([...draftRows().values()].map((d) => d.isSelf)).toEqual([true, false]);
  });

  it('повтор того же токена — вторая бронь не заводится', async () => {
    expect((await book({ form_token: TOKEN })).status).toBe(200);
    expect((await book({ form_token: TOKEN })).status).toBe(428);
    expect(reserveMock).toHaveBeenCalledTimes(1);
  });

  // Дверь брони это пропускает, а заявка MCP — нет: без проверки человек получил
  // бы ссылку, а отказ — уже после «Отправить».
  it.each([
    ['tourist_phone', { tourist_phone: '000-000-000-0' }, /Проверьте телефон/],
    ['tourist_phone', { tourist_phone: 'позвоните мне' }, /Проверьте телефон/],
    ['booking_date', { booking_date: '2031-02-30' }, /Такой даты нет/],
    ['participants_count', { participants_count: 31 }, /Не больше 30/],
    ['tourist_name', { tourist_name: 'А'.repeat(121) }, /120/],
  ])('%s заявка не примет — отказ сразу, ссылки нет', async (field, body, words) => {
    const res = await book(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ created: false, field, error: expect.stringMatching(words) });
    expect(draftRows().size).toBe(0);
  });

  it('тур снят с витрины — 404, черновика нет', async () => {
    tourPublic = false;
    const res = await book();
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ created: false, code: 'NOT_FOUND' });
    expect(draftRows().size).toBe(0);
  });

  it.each([
    ['токен не проверен', 'UPDATE booking_form_tokens', { form_token: TOKEN }],
    ['тур для черновика не прочитан', 'SELECT ot.title', {}],
  ])('%s: база не ответила — 503 словами, ни брони, ни ссылки (§4.0)', async (_name, sql, body) => {
    down = sql;
    const res = await book(body);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ created: false, error: 'Не удалось отправить заявку. Попробуйте через минуту.' });
    expect(reserveMock).not.toHaveBeenCalled();
    expect(draftRows().size).toBe(0);
    expect(console.error).toHaveBeenCalled();
  });
});
