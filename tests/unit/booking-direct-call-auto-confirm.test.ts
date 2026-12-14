/**
 * Бронь прямого вызова адреса брони автомат не подтверждает (пункт 0.1 плана
 * броней, docs/BOOKING_SYSTEM_PLAN.md; ответ владельца 06.12 на вопрос 5).
 *
 * Дверь `POST /api/hub/bookings/create` открыта и для программы, которая
 * зовёт её напрямую, а не через форму Ведара. Такая бронь остаётся `new`,
 * даже когда оператор включил автоподтверждение и дата есть в его
 * расписании; оператор получает её с отдельной строкой источника, турист и
 * агент — слова «оператор подтвердит», а не «подтверждена автоматически».
 *
 * Канал — заявление клиента (заголовок `X-Vedar-Client`), а не
 * доказательство: программа, подставившая заголовок формы, этим правилом не
 * остановлена (вариант 2 вопроса 5 не выбран). Сторож держит то, что правило
 * обещает: без заголовка формы автомата нет.
 *
 * Судит вызов роута: настоящие `autoConfirmIfAllowed` и `bookingConsentSource`,
 * подложены база (настройка оператора «включено»), подтверждение брони,
 * общий модуль брони и рассылки.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const { queryMock, confirmMock, reserveMock, notifyMock, mailMock, pdAlertMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  confirmMock: vi.fn(),
  reserveMock: vi.fn(),
  notifyMock: vi.fn(),
  mailMock: vi.fn(),
  pdAlertMock: vi.fn(),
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
vi.mock('@/lib/auth/jwt', () => ({ getUserFromRequest: vi.fn(async () => null), createToken: vi.fn() }));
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
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: (...a: unknown[]) => pdAlertMock(...a) }));
vi.mock('@/lib/config', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/config')>();
  return { ...real, getPublicBaseUrl: () => 'https://vedarai.ru' };
});

import { POST } from '@/app/api/hub/bookings/create/route';
import { AUTO_CONFIRM_COMMENT } from '@/lib/bookings/auto-confirm';
import { BOOKING_DIRECT_CALL_SOURCE } from '@/lib/legal/pd-consent';
// Заявка — только после входа (слово владельца 14.12): в этих проверках турист вошёл по почте.
vi.mock('@/lib/leads/lead-session', async (orig) => ({
  ...(await orig<typeof import('@/lib/leads/lead-session')>()),
  requireLeadSession: vi.fn(async () => ({ user: { userId: 'u-test', email: 'tourist@example.test', role: 'tourist' }, messenger: null })),
}));


const BODY = {
  tour_id: 79, tourist_name: 'Анна', tourist_email: 'a@example.com', tourist_phone: '+79140001122',
  participants_count: 2, booking_date: '2031-07-10', pd_consent: true,
};

function post(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('https://vedarai.ru/api/hub/bookings/create', {
    method: 'POST',
    body: JSON.stringify(BODY),
    headers: { 'content-type': 'application/json', ...headers },
  });
}

interface Answer { created: boolean; booking_status: string; message: string }

async function book(headers: Record<string, string> = {}) {
  const res = await POST(post(headers));
  expect(res.status).toBe(200);
  const body = (await res.json()) as Answer;
  const reserved = reserveMock.mock.calls[0]?.[0] as { pdConsent: { source: string } | null } | undefined;
  const notified = notifyMock.mock.calls[0]?.[0] as { via: string; bookingStatus: string } | undefined;
  const mail = mailMock.mock.calls[0]?.[2] as { subject: string; html: string } | undefined;
  return { body, reserved, notified, mail };
}

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [{ allowed: true }] });
  confirmMock.mockReset().mockResolvedValue({});
  reserveMock.mockReset().mockResolvedValue({
    bookingId: 5, accessToken: 'tok', totalPrice: 60000, operatorId: 'op', tourTitle: 'Толбачик',
    agentUserId: null, referralLinkId: null,
  });
  notifyMock.mockReset().mockResolvedValue(undefined);
  mailMock.mockReset().mockResolvedValue(undefined);
});

describe('форма Ведара: автоподтверждение по настройке оператора работает, как раньше', () => {
  it.each(['tour-form', 'cart', 'kuzmich', 'kuzmich-widget', 'selection'])('форма %s — бронь подтверждена автоматом', async (client) => {
    const { body, reserved, notified, mail } = await book({ 'X-Vedar-Client': client });
    expect(body.booking_status).toBe('confirmed');
    expect(confirmMock).toHaveBeenCalledWith('5', null, AUTO_CONFIRM_COMMENT);
    expect(reserved?.pdConsent?.source).not.toBe(BOOKING_DIRECT_CALL_SOURCE);
    expect(notified?.via).toBe('website_auto_confirmed');
    expect(mail?.subject).toMatch(/подтверждена оператором/);
  });
});

describe('прямой вызов адреса брони: автомата нет, бронь ждёт оператора', () => {
  it.each([
    ['без заголовка формы', {}],
    ['с чужим значением заголовка', { 'X-Vedar-Client': 'my-agent' }],
  ] as const)('%s — new, настройка оператора не читается, подтверждения нет', async (_name, headers) => {
    const { body, reserved, notified, mail } = await book(headers);
    expect(body.created).toBe(true);
    expect(body.booking_status).toBe('new');
    expect(body.message).not.toMatch(/автоматически|подтверждена/i);
    expect(body.message).toMatch(/Оператор подтвердит дату/);
    expect(queryMock).not.toHaveBeenCalled();
    expect(confirmMock).not.toHaveBeenCalled();
    // Согласие подписано тем же каналом, которым решено «без автомата».
    expect(reserved?.pdConsent?.source).toBe(BOOKING_DIRECT_CALL_SOURCE);
    // Оператор видит, откуда бронь, и что подтверждать её ему самому.
    expect(notified).toMatchObject({ via: 'website_direct', bookingStatus: 'new' });
    expect(mail?.subject).not.toMatch(/подтверждена/);
    expect(mail?.html).toMatch(/свяжется с вами, чтобы подтвердить дату/);
  });
});

describe('строка источника в сообщении оператору', () => {
  it('прямой вызов назван словами и говорит, что подтверждать оператору', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    pdAlertMock.mockReset().mockResolvedValue({ delivered: true, channel: 'max' });
    const { notifyNewBooking } = await vi.importActual<typeof import('@/lib/notifications/operator-booking')>(
      '@/lib/notifications/operator-booking',
    );
    // Канала у оператора нет: сообщение о брони уходит админу платформы тем же
    // текстом, что получил бы оператор, — строку источника читаем из него.
    await notifyNewBooking({
      booking_id: '5', tour_title: 'Толбачик', operator_name: 'Оператор', booking_date: '2031-07-10',
      participants: 2, final_price: 60000, via: 'website_direct', booking_status: 'new',
    });
    const first = pdAlertMock.mock.calls[0]?.[0] as { text: string; stub: string } | undefined;
    for (const t of [first?.text ?? '', first?.stub ?? '']) {
      expect(t).toMatch(/Источник: Прислана программой напрямую, а не с формы сайта — подтвердите сами/);
    }
  });
});
