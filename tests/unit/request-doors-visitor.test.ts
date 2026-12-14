/**
 * Двери сайта для жилья и запроса мест передают заголовки браузера (#4237):
 * из них учёт воронки считает тот же суточный хэш визита, что у брони тура и
 * page_views, — и заявку можно сопоставить с тем, откуда человек пришёл.
 *
 * Судится вызовом самих роутов: служба заявки подменена и запоминает, с чем её
 * позвали. Что служба делает с заголовками (хэш, NULL у клиента без браузера),
 * держат tests/unit/funnel-record.test.ts, tests/unit/seat-requests.test.ts и
 * сцены tests/integration/funnel-requests.pg.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({
  seat: vi.fn(),
  stay: vi.fn(),
}));

vi.mock('@/lib/seat-requests/service', () => ({
  createSeatRequest: h.seat,
  statusUrl: () => 'https://vedarai.ru/seat-status',
  touristBotLinks: () => ({}),
}));
vi.mock('@/lib/stay/stay-request-service', async (orig) => ({
  ...(await orig<typeof import('@/lib/stay/stay-request-service')>()),
  submitStayRequest: h.stay,
}));
vi.mock('@/lib/mcp/request-status', () => ({
  STAY_FORM_KEY_NAME: 'stay_form',
  issueRequestKey: vi.fn(async () => null),
  requestPageLinks: () => ({}),
}));

import { POST as seatPost } from '@/app/api/seat-requests/route';
import { POST as stayPost } from '@/app/api/accommodations/[id]/request/route';
// Заявка — только после входа (слово владельца 14.12): в этих проверках турист вошёл по почте.
vi.mock('@/lib/leads/lead-session', async (orig) => ({
  ...(await orig<typeof import('@/lib/leads/lead-session')>()),
  requireLeadSession: vi.fn(async () => ({ user: { userId: 'u-test', email: 'tourist@example.test', role: 'tourist' }, messenger: null })),
}));


const UA = 'Mozilla/5.0 (Linux; Android 14)';
const headers = (ip: string) => ({ 'content-type': 'application/json', 'x-forwarded-for': ip, 'x-real-ip': ip, 'user-agent': UA });
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

beforeEach(() => {
  h.seat.mockReset().mockResolvedValue({ ok: true, requestId: 'r-1', statusToken: 't', deadlineAt: new Date() });
  h.stay.mockReset().mockResolvedValue({ ok: true, requestId: 'r-2', owner: { channel: 'max', reason: 'ok' }, platform: { channel: 'max', reason: 'ok' } });
});

describe('двери сайта передают заголовки браузера в учёт визита', () => {
  it('запрос мест на тур (POST /api/seat-requests)', async () => {
    await seatPost(new NextRequest('https://vedarai.ru/api/seat-requests', {
      method: 'POST', headers: headers('198.51.100.21'),
      body: JSON.stringify({ tour_id: 7, date: inDays(30), participants: 2, tourist_name: 'Тест Тестов', tourist_phone: '+79990000000', reply_channel: 'max', pd_consent: true }),
    }));
    expect(h.seat).toHaveBeenCalledTimes(1);
    expect(h.seat.mock.calls[0]![0]).toMatchObject({ visitor: { ip: '198.51.100.21', userAgent: UA } });
  });

  it('заявка на жильё (POST /api/accommodations/[id]/request)', async () => {
    const id = '3b2551c7-ed5c-47c8-bb93-41ca6a278c1e';
    await stayPost(new NextRequest(`https://vedarai.ru/api/accommodations/${id}/request`, {
      method: 'POST', headers: headers('198.51.100.22'),
      body: JSON.stringify({ check_in: inDays(30), check_out: inDays(33), guests: 2, name: 'Тест Тестов', phone: '+79990000000', pd_consent: true }),
    }), { params: Promise.resolve({ id }) });
    expect(h.stay).toHaveBeenCalledTimes(1);
    expect(h.stay.mock.calls[0]![0]).toMatchObject({ door: 'form', visitor: { ip: '198.51.100.22', userAgent: UA } });
  });
});
