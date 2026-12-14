/**
 * Заявки — только после входа (слово владельца 14.12: «делай мне кажеться это
 * спам 3 лида с контактом в вацап и одним и тем же текстос с разными
 * номерами»). Каждая публичная дверь заявки отвечает анониму 401 с кодом
 * login_required и ничего не пишет в базу; возврат после входа — только путь
 * этого сайта.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';

const query = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => query(...a), connect: vi.fn() } }));
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => query(...a) }));
vi.mock('@/lib/auth/jwt', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth/jwt')>()),
  getUserFromRequest: vi.fn(async () => null),
}));

import { safeLeadReturn, leadLoginHref, LEAD_LOGIN_REQUIRED_CODE, isLeadLoginRequired } from '@/lib/leads/login-gate';

let ipSeq = 0;
function post(url: string, body: unknown): NextRequest {
  ipSeq += 1;
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': `10.77.0.${ipSeq}`, origin: 'https://vedarai.ru', referer: 'https://vedarai.ru/confirm' },
    body: JSON.stringify(body),
  });
}

const BODY = { name: 'Тест', phone: '+79000000000', comment: 'тест', pd_consent: true };

async function expectLoginRequired(res: Response) {
  expect(res.status).toBe(401);
  const j = await res.json() as { success?: boolean; code?: string; error?: string };
  expect(j.success).toBe(false);
  expect(j.code).toBe(LEAD_LOGIN_REQUIRED_CODE);
  expect(j.error).toMatch(/войдите/i);
}

describe('двери заявок: аноним — 401, в базу ничего', () => {
  beforeEach(() => { query.mockReset(); });

  it('POST /api/leads', async () => {
    const { POST } = await import('@/app/api/leads/route');
    await expectLoginRequired(await POST(post('https://vedarai.ru/api/leads', BODY)));
    expect(query).not.toHaveBeenCalled();
  });

  it('POST /api/leads/tour-date-question', async () => {
    const { POST } = await import('@/app/api/leads/tour-date-question/route');
    await expectLoginRequired(await POST(post('https://vedarai.ru/api/leads/tour-date-question', { ...BODY, tour_id: 1, date: '2027-07-01', participants: 2 })));
    expect(query).not.toHaveBeenCalled();
  });

  it('POST /api/hub/bookings/create (бронь тура)', async () => {
    const { POST } = await import('@/app/api/hub/bookings/create/route');
    await expectLoginRequired(await POST(post('https://vedarai.ru/api/hub/bookings/create', { tour_id: 1, booking_date: '2027-07-01', tourist_name: 'Тест', tourist_phone: '+79000000000', participants_count: 1, pd_consent: true })));
    expect(query).not.toHaveBeenCalled();
  });

  it('POST /api/accommodations/[id]/request (жильё)', async () => {
    const { POST } = await import('@/app/api/accommodations/[id]/request/route');
    const res = await POST(post('https://vedarai.ru/api/accommodations/1/request', BODY), { params: Promise.resolve({ id: '1' }) });
    await expectLoginRequired(res);
    expect(query).not.toHaveBeenCalled();
  });

  it('POST /api/car-rental-requests, /api/charter-requests, /api/seat-requests', async () => {
    for (const [path, mod] of [
      ['car-rental-requests', await import('@/app/api/car-rental-requests/route')],
      ['charter-requests', await import('@/app/api/charter-requests/route')],
      ['seat-requests', await import('@/app/api/seat-requests/route')],
    ] as const) {
      await expectLoginRequired(await mod.POST(post(`https://vedarai.ru/api/${path}`, BODY)));
    }
    expect(query).not.toHaveBeenCalled();
  });

  it('POST /api/requests/pending/send — шаг /confirm заявки ИИ-агента', async () => {
    const { POST } = await import('@/app/api/requests/pending/send/route');
    await expectLoginRequired(await POST(post('https://vedarai.ru/api/requests/pending/send', { token: 'a'.repeat(32), pd_consent: true })));
    expect(query).not.toHaveBeenCalled();
  });
});

describe('возврат после входа', () => {
  it('только путь этого сайта', () => {
    expect(safeLeadReturn('/catalog/tours/12?date=2027-07-01')).toBe('/catalog/tours/12?date=2027-07-01');
    expect(safeLeadReturn('/request')).toBe('/request');
    for (const bad of ['https://evil.example/', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '/auth/login', '/api/leads', '/a b', '', null, undefined, '/' + 'x'.repeat(600)]) {
      expect(safeLeadReturn(bad as string)).toBeNull();
    }
  });
  it('адрес входа ведёт назад к форме', () => {
    expect(leadLoginHref('/contact')).toBe('/auth/login?next=%2Fcontact');
    expect(leadLoginHref('//evil.example')).toBe('/auth/login');
  });
  it('форма узнаёт «нужен вход»', () => {
    expect(isLeadLoginRequired(401, null)).toBe(true);
    expect(isLeadLoginRequired(400, { code: LEAD_LOGIN_REQUIRED_CODE })).toBe(true);
    expect(isLeadLoginRequired(422, { code: 'x' })).toBe(false);
  });
});

describe('по исходнику', () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
  it('экран входа принимает возврат к форме заявки', () => {
    const src = read('app/auth/login/_AuthPageClient.tsx');
    expect(src).toMatch(/safeLeadReturn\(next\)/);
  });
  it('Кузьмич на сайте: «да» к сводке без входа — просьба войти, сводка ждёт', () => {
    const src = read('app/api/ai/chat/route.ts');
    expect(src).toMatch(/ans === 'yes' && !user\?\.userId\) \{[\s\S]{0,200}KUZMICH_LEAD_LOGIN_TEXT/);
  });
  it('вошёл через мессенджер — контакт подтверждён при записи, код второй раз не просим', () => {
    expect(read('app/api/leads/route.ts')).toMatch(/contact_verify: session\.messenger \?\? 'required'/);
    expect(read('app/api/leads/tour-date-question/route.ts')).toMatch(/verifiedVia: session\.messenger/);
  });
});
