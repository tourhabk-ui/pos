/**
 * Каким дверям нужен вход. Заявки без входа (30.12) — в конце файла; остальные
 * — только после входа (слово владельца 14.12: «делай мне кажеться это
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

describe('заявка без входа: от спама держат два условия', () => {
  const PHONE = '+79141234567';
  const TEXT = 'Пишите мне в мессенджер, срочно нужен тур на двоих в июле';
  const lead = (ip: string, body: unknown = {}) => new NextRequest('https://vedarai.ru/api/leads', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': ip }, body: JSON.stringify(body),
  });
  beforeEach(() => { query.mockReset(); });

  it('/api/leads, вопрос о дате и короткая заявка на тур гостя ко входу не отправляют', async () => {
    query.mockResolvedValue({ rows: [] });
    for (const [path, mod] of [
      ['leads', await import('@/app/api/leads/route')],
      ['leads/tour-date-question', await import('@/app/api/leads/tour-date-question/route')],
      ['leads/tour-request', await import('@/app/api/leads/tour-request/route')],
    ] as const) {
      // Пустая заявка: до проверки полей гость дошёл, значит вход не спросили.
      const res = await mod.POST(post(`https://vedarai.ru/api/${path}`, {}));
      expect([path, res.status]).toEqual([path, path === 'leads' ? 422 : 400]);
    }
  });

  it('сверх суточного предела адреса — вход; другой адрес и вошедший проходят', async () => {
    const { leadVisitor, GUEST_LEADS_PER_DAY } = await import('@/lib/leads/lead-session');
    for (let i = 0; i < GUEST_LEADS_PER_DAY; i += 1) expect(await leadVisitor(lead('203.0.113.7'))).toEqual({ user: null, messenger: null });
    await expectLoginRequired(await leadVisitor(lead('203.0.113.7')) as Response);
    expect(await leadVisitor(lead('203.0.113.8'))).toEqual({ user: null, messenger: null });
    const { getUserFromRequest } = await import('@/lib/auth/jwt');
    vi.mocked(getUserFromRequest).mockResolvedValueOnce({ userId: 'u1' } as never);
    query.mockResolvedValue({ rows: [{ mx: true, tg: false }] });
    expect(await leadVisitor(lead('203.0.113.7'))).toMatchObject({ user: { userId: 'u1' }, messenger: 'max' });
  });

  it('один текст с двух других телефонов — вход и ни одной записи; с одного — нет', async () => {
    const { guestTextNeedsLogin } = await import('@/lib/leads/lead-session');
    const from = (n: number) => ({ rows: Array.from({ length: n }, (_, i) => ({ phone: `+7914000000${i}`, comment: `[Заявка на тур] Тур "Х" (ID1). ${TEXT}` })) });
    query.mockResolvedValue(from(1));
    expect(await guestTextNeedsLogin(TEXT, PHONE)).toBe(false);
    // Две заявки одного чужого телефона — один человек, не рассылка.
    query.mockResolvedValue({ rows: [from(1).rows[0], from(1).rows[0]] });
    expect(await guestTextNeedsLogin(TEXT, PHONE)).toBe(false);
    query.mockResolvedValue(from(2));
    expect(await guestTextNeedsLogin(TEXT, PHONE)).toBe(true);
    // Хвост, регистр, знаки и лишнее слово рассылку не прячут; другой текст — не она.
    expect(await guestTextNeedsLogin(`${TEXT.toUpperCase()} 17!!`, PHONE)).toBe(true);
    expect(await guestTextNeedsLogin(`${TEXT.replace(/,? /g, ' - ')} пожалуйста`, PHONE)).toBe(true);
    expect(await guestTextNeedsLogin('Хотим увидеть медведей и вулканы, едем семьёй с ребёнком в августе', PHONE)).toBe(false);
    // Короткая заявка из общих слов с длинными чужими не совпадает: слова те же, текст другой.
    query.mockResolvedValue({ rows: ['1', '2'].map((n) => ({ phone: `+7914000000${n}`, comment: 'Едем вдвоём в августе, хотим вулканы, а ещё медведи и океан: увидеть бы всё за неделю' })) });
    expect(await guestTextNeedsLogin('Хотим увидеть вулканы, медведи, океан в августе', PHONE)).toBe(false);
    query.mockResolvedValue(from(2));
    // Короткое у разных людей совпадает: его не сверяем вовсе.
    query.mockClear();
    expect(await guestTextNeedsLogin('Вулканы, 2 человека', PHONE)).toBe(false);
    expect(query).not.toHaveBeenCalled();
    for (const [path, mod, body] of [
      ['leads', await import('@/app/api/leads/route'), { ...BODY, phone: PHONE, comment: TEXT }],
      ['leads/tour-request', await import('@/app/api/leads/tour-request/route'), { tour_id: 1, participants_count: 1, tourist_name: 'Анна', tourist_phone: PHONE, special_requests: TEXT, pd_consent: true }],
      ['leads/tour-date-question', await import('@/app/api/leads/tour-date-question/route'), { tour_id: 1, date: '2027-07-01', participants: 1, name: 'Анна', phone: PHONE, comment: TEXT, pd_consent: true }],
    ] as const) {
      await expectLoginRequired(await mod.POST(post(`https://vedarai.ru/api/${path}`, body)));
    }
    expect(query.mock.calls.every(([sql]) => /^\s*SELECT/i.test(String(sql)))).toBe(true);
  });

  it('повтор текста не проверился — заявка идёт дальше, отказ в логе', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { guestTextNeedsLogin } = await import('@/lib/leads/lead-session');
    query.mockRejectedValue(new Error('база'));
    expect(await guestTextNeedsLogin(TEXT, PHONE)).toBe(false);
    expect(log.mock.calls.flat().join(' ')).toMatch(/не проверен/);
    log.mockRestore();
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
