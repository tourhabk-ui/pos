/**
 * Заявка — только после входа (слово владельца 11.12: «человек без регистрации
 * не может запрашивать лид потому что возможен спам», «на всех страницах»).
 *
 * Судится вызовом дверей заявок без сессии (401 с понятными словами и кодом,
 * в базу ничего не пишется) и с сессией (заявка принимается), чистыми
 * правилами возврата после входа и сторожем: каждая форма, что шлёт заявку,
 * показывает просьбу войти, а экран входа возвращает к форме.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const { poolQuery, getUser } = vi.hoisted(() => ({ poolQuery: vi.fn(), getUser: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: poolQuery } }));
vi.mock('@/lib/auth/jwt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/jwt')>()),
  getUserFromRequest: getUser,
}));
vi.mock('@/lib/notifications/telegram', () => ({ telegramService: { sendMessage: vi.fn(async () => null) } }));
vi.mock('@/lib/notifications/telegram-channel', () => ({ notifyAdminNewLead: vi.fn(async () => undefined) }));
vi.mock('@/lib/notifications/lead-notify', () => ({
  notifyOperatorNewLead: vi.fn(async () => ({ channel: 'max', delivered: true, reason: '' })),
  notifyPartnerNewLeadPersonally: vi.fn(async () => ({ state: 'no_channel' })),
}));
vi.mock('@/lib/leads/delivery-outcome', () => ({ recordPartnerDelivery: vi.fn(async () => undefined) }));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: vi.fn(async () => ({ channel: 'max', delivered: true, reason: '' })) }));
vi.mock('@/lib/crm/contacts', () => ({ linkContactQuietly: vi.fn(async () => undefined) }));
vi.mock('@/lib/services/operators/lead-processor.service', () => ({
  leadProcessor: { process: vi.fn(async () => { throw new Error('не нужен в этом тесте'); }) },
}));
vi.mock('@/lib/mcp/handoff', () => ({ attachMcpAttribution: vi.fn(async () => null), MCP_ATTRIBUTION: { cookieName: 'mcp_h' } }));
const askOperator = vi.fn();
vi.mock('@/lib/requests/tour-date-question', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/requests/tour-date-question')>()),
  askOperatorAboutDate: (...a: unknown[]) => askOperator(...a),
}));

import {
  LEAD_SIGN_IN_CODE, LEAD_SIGN_IN_ERROR, safeLeadReturn, leadLoginHref, isLeadSignInRefusal,
} from '@/lib/leads/sign-in-gate';

let ipSeq = 0;
function req(url: string, body: Record<string, unknown>) {
  ipSeq += 1;
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.9.0.${ipSeq}` },
    body: JSON.stringify(body),
  });
}

const LEAD_BODY = { name: 'Анна Петрова', phone: '+79001234567', comment: 'Вулканы в июле, двое', pd_consent: true };

beforeEach(() => {
  poolQuery.mockReset().mockImplementation(async (sql: string) => {
    if (/INSERT INTO leads/.test(sql)) return { rows: [{ id: 'lead-1' }] };
    return { rows: [] };
  });
  getUser.mockReset();
  askOperator.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('POST /api/leads — без входа заявку не оставить', () => {
  it('аноним: 401, слова «войдите в аккаунт» и код; в базу ничего не пишется', async () => {
    getUser.mockResolvedValue(null);
    const { POST } = await import('@/app/api/leads/route');
    const res = await POST(req('https://vedarai.ru/api/leads', LEAD_BODY));
    expect(res.status).toBe(401);
    const body = await res.json() as { success: boolean; error: string; code: string };
    expect(body).toMatchObject({ success: false, error: LEAD_SIGN_IN_ERROR, code: LEAD_SIGN_IN_CODE });
    expect(body.error).toBe('Чтобы оставить заявку, войдите в аккаунт');
    expect(poolQuery.mock.calls.some((c) => /INSERT INTO leads/.test(String(c[0])))).toBe(false);
  });

  it('вошедший: заявка принимается (201) и записывается', async () => {
    getUser.mockResolvedValue({ userId: 'u-1', email: 'a@test', role: 'tourist' });
    const { POST } = await import('@/app/api/leads/route');
    const res = await POST(req('https://vedarai.ru/api/leads', LEAD_BODY));
    expect(res.status).toBe(201);
    expect(poolQuery.mock.calls.some((c) => /INSERT INTO leads/.test(String(c[0])))).toBe(true);
  });
});

describe('остальные двери заявок — то же правило', () => {
  it('вопрос оператору о дате: аноним — 401, вопрос не задаётся', async () => {
    getUser.mockResolvedValue(null);
    const { POST } = await import('@/app/api/leads/tour-date-question/route');
    const res = await POST(req('https://vedarai.ru/api/leads/tour-date-question', {
      tour_id: 7, date: '2027-07-10', participants: 2, name: 'Анна', phone: '+79001234567', pd_consent: true,
    }));
    expect(res.status).toBe(401);
    expect((await res.json() as { code: string }).code).toBe(LEAD_SIGN_IN_CODE);
    expect(askOperator).not.toHaveBeenCalled();
  });

  it('заявка на машину и на прокат: аноним — 401', async () => {
    getUser.mockResolvedValue(null);
    const charter = await import('@/app/api/charter-requests/route');
    const rental = await import('@/app/api/car-rental-requests/route');
    const a = await charter.POST(req('https://vedarai.ru/api/charter-requests', { carrier: 'x' }));
    const b = await rental.POST(req('https://vedarai.ru/api/car-rental-requests', { company: 'x' }));
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(poolQuery).not.toHaveBeenCalled();
  });
});

describe('возврат к форме после входа', () => {
  it('путь внутри сайта — да; чужой хост, схема, обратная косая, кодированные косые и вход — нет', () => {
    expect(safeLeadReturn('/contact')).toBe('/contact');
    expect(safeLeadReturn('/request?tour=12&from=home')).toBe('/request?tour=12&from=home');
    expect(safeLeadReturn('/widget/lead-form/mestechko')).toBe('/widget/lead-form/mestechko');
    expect(safeLeadReturn('/catalog/tours/42')).toBe('/catalog/tours/42');
    for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', 'evil.example', '/%2F%2Fevil',
      '/%5Cevil', '/auth/login', '/api/leads', '/a/../b', '', null, undefined, `/${'a'.repeat(400)}`]) {
      expect(safeLeadReturn(bad as string | null | undefined)).toBeNull();
    }
  });

  it('ссылка входа и регистрации несёт возврат; база — для формы на чужом домене', () => {
    expect(leadLoginHref('/contact')).toBe('/auth/login?next=%2Fcontact');
    expect(leadLoginHref('/contact', 'register')).toBe('/auth/login?mode=register&next=%2Fcontact');
    expect(leadLoginHref('//evil.example')).toBe('/auth/login?next=%2F');
    expect(leadLoginHref('/operators/kam', 'login', 'https://vedarai.ru')).toBe('https://vedarai.ru/auth/login?next=%2Foperators%2Fkam');
  });

  it('отказ «нужен вход» узнаётся по коду, а не по любому 401', () => {
    expect(isLeadSignInRefusal(401, { code: LEAD_SIGN_IN_CODE })).toBe(true);
    expect(isLeadSignInRefusal(401, null)).toBe(true);
    expect(isLeadSignInRefusal(401, { code: 'OTHER' })).toBe(false);
    expect(isLeadSignInRefusal(422, { code: LEAD_SIGN_IN_CODE })).toBe(false);
  });

  it('экран входа возвращает к форме заявки (и после входа, и после регистрации)', () => {
    const src = readFileSync(join(process.cwd(), 'app/auth/login/_AuthPageClient.tsx'), 'utf8');
    expect(src).toMatch(/safePlannerReturn\(next\) \?\? safeLeadReturn\(next\)/);
    expect(src).toMatch(/safePlannerReturn\(returnTo\) \?\? safeLeadReturn\(returnTo\)/);
  });
});

describe('сторож: каждая форма заявки просит войти', () => {
  /** Формы, которые шлют заявку анонимной публике: просьба войти вместо полей. */
  const GATED = [
    'app/contact/_ContactClient.tsx',
    'app/request/_RequestClient.tsx',
    'app/_home/_HomeV8Client.tsx',
    'components/operators/OperatorLeadForm.tsx',
    'components/routes/LeadModal.tsx',
    'app/widget/lead-form/[slug]/page.tsx',
    'components/marketplace/BookingFormClient.tsx',
    'components/transfers/CharterRequestForm.tsx',
    'components/rental/RentalRequestForm.tsx',
  ];
  /** Формы за входом целиком (страница открывается только вошедшему). */
  const BEHIND_LOGIN = [
    'app/planner/_PlannerClient.tsx',
    'app/hub/tourist/trips/[id]/_TripDetailClient.tsx',
  ];
  const DOOR = /fetch\(\s*['"`]\/api\/(leads(\/tour-date-question)?|charter-requests|car-rental-requests)['"`]\s*,\s*\{\s*method:\s*['"]POST/;

  function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p, out);
      else if (/\.tsx?$/.test(name)) out.push(p);
    }
    return out;
  }

  it('каждая форма из списка зовёт проверку входа, берёт просьбу войти и ловит 401 (вид — lead-sign-in-gate.test.tsx)', () => {
    for (const f of GATED) {
      const src = readFileSync(join(process.cwd(), f), 'utf8');
      expect(src, f).toMatch(/useLeadSignIn\(\)/);
      expect(src, f).toMatch(/import \{ LeadSignInGate \} from '@\/components\/leads\/LeadSignInGate'/);
      expect(src, f).toMatch(/isLeadSignInRefusal\(/);
    }
  });

  it('никакая другая форма не шлёт заявку мимо списка', () => {
    const root = process.cwd();
    const senders = [...walk(join(root, 'app')), ...walk(join(root, 'components'))]
      .filter((p) => !p.includes(`${join('app', 'api')}`))
      .filter((p) => DOOR.test(readFileSync(p, 'utf8')))
      .map((p) => relative(root, p).split('\\').join('/'))
      .sort();
    expect(senders).toEqual([...GATED, ...BEHIND_LOGIN].sort());
  });

  it('у модалки маршрута нет обещания «без регистрации»', () => {
    expect(readFileSync(join(process.cwd(), 'components/routes/LeadModal.tsx'), 'utf8')).not.toMatch(/без регистрации/);
  });
});
