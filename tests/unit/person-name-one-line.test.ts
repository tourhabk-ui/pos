/**
 * Имя в заявке — одной строкой у каждой двери сайта (ревью безопасности #4473).
 *
 * В уведомлении имя стоит над телефоном: «Иван⏎Тел: +7999…» подделывал бы
 * строку номера. Судится вызовом: в дверь приходит имя с переносом, U+2028 и
 * знаком, меняющим порядок букв, а смотрим на то, что ушло в запись и в
 * уведомление. Двери с отказом («имя — одной строкой») судятся ответом.
 * MCP — в mcp-write-path-truth.test.ts, ядро заявки — в lead-entry-stamp.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const seen = vi.hoisted(() => ({ written: [] as unknown[] }));
const catching = vi.hoisted(() => (result: unknown) => vi.fn(async (...a: unknown[]) => { seen.written.push(...a); return result; }));

vi.mock('@/lib/leads/lead-session', async (orig) => ({
  ...(await orig<typeof import('@/lib/leads/lead-session')>()),
  requireLeadSession: vi.fn(async () => ({ user: { userId: 'u-test', email: 'tourist@example.test', role: 'tourist' }, messenger: null })),
}));
vi.mock('@/lib/auth/middleware', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth/middleware')>()),
  requireAuth: vi.fn(async () => ({ userId: 'u-test', role: 'tourist' })),
}));
vi.mock('@/lib/auth/jwt', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth/jwt')>()),
  getUserFromRequest: vi.fn(async () => ({ userId: 'u-test', role: 'tourist' })),
}));
vi.mock('@/lib/leads/create', () => ({ createLeadDetailed: catching(null) }));
vi.mock('@/lib/seat-requests/service', async (orig) => ({
  ...(await orig<typeof import('@/lib/seat-requests/service')>()),
  createSeatRequest: catching({ ok: false, reason: 'check_failed' }),
}));
vi.mock('@/lib/stay/stay-request-service', async (orig) => ({
  ...(await orig<typeof import('@/lib/stay/stay-request-service')>()),
  submitStayRequest: catching({ ok: false, reason: 'not_accepting' }),
}));
vi.mock('@/lib/bookings/reserve', async (orig) => {
  const real = await orig<typeof import('@/lib/bookings/reserve')>();
  return {
    ...real,
    reserveBooking: vi.fn(async (a: unknown) => { seen.written.push(a); throw new Error('дальше записи тест не идёт'); }),
  };
});
// Бронь с формы Ведара: токен погашен (lib/bookings/form-token, #4477).
vi.mock('@/lib/bookings/form-token', async (orig) => ({
  ...(await orig<typeof import('@/lib/bookings/form-token')>()),
  claimBookingFormToken: vi.fn(async () => 'ok' as const),
}));
vi.mock('@/lib/funnel/record', async (orig) => ({
  ...(await orig<typeof import('@/lib/funnel/record')>()),
  recordFunnelEvent: vi.fn(async () => undefined),
}));
vi.mock('@/lib/mcp/handoff', () => ({ attachMcpAttribution: vi.fn(async () => null), MCP_ATTRIBUTION: { cookieName: 'mcp_h' } }));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: catching({ ok: true }) }));
const ROW = vi.hoisted(() => ({
  id: 'r-1', repeat: false, name: 'Палатка', quantity: 5, price_per_day: '100', price_per_week: null,
  price_per_month: null, insurance_cost_per_day: null, partner_id: null, open_requests: 0, peak_rented: '0',
}));
vi.mock('@/lib/database', () => {
  const q = catching({ rows: [ROW] });
  return { query: q, transaction: vi.fn(async (fn: (c: { query: typeof q }) => unknown) => fn({ query: q })) };
});
vi.mock('@/lib/notifications/gear-rental', () => ({ notifyNewGearRental: catching(undefined) }));

import { POST as leads } from '@/app/api/leads/route';
import { POST as seats } from '@/app/api/seat-requests/route';
import { POST as stay } from '@/app/api/accommodations/[id]/request/route';
import { POST as booking } from '@/app/api/hub/bookings/create/route';
import { POST as gear } from '@/app/api/gear/rentals/route';
import { POST as partner } from '@/app/api/partner-applications/route';
import { POST as charter } from '@/app/api/charter-requests/route';
import { POST as rental } from '@/app/api/car-rental-requests/route';
import { POST as question } from '@/app/api/leads/tour-date-question/route';
import { oneLine, ONE_LINE } from '@/lib/security/one-line';
import { ClientFieldsSchema } from '@/lib/agent-cabinet/client-fields';
import { UpdateGuideProfileSchema } from '@/lib/guides/profile-write';
import { readdirSync, readFileSync } from 'node:fs';

const FORGED = 'Иван\nТел: +7\u20289990000000\u202E';
const CLEAN = 'Иван Тел: +7 9990000000';
const PHONE = '+79001234567';
const soon = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const req = (body: unknown) => new NextRequest('https://vedarai.ru/api/x', {
  method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
});
const ID = '00000000-0000-4000-8000-000000000001';

beforeEach(() => { seen.written.length = 0; vi.spyOn(console, 'error').mockImplementation(() => undefined); });

describe('двери, которые приводят имя к одной строке', () => {
  const doors: Record<string, () => Promise<Response>> = {
    'заявка с сайта': () => leads(req({ name: FORGED, phone: PHONE, route_title: FORGED, source_url: FORGED, pd_consent: true })),
    'место в группе': () => seats(req({
      tour_id: 1, date: soon(30), participants: 1, tourist_name: FORGED, tourist_phone: PHONE, reply_channel: 'max', pd_consent: true,
    })),
    'жильё': () => stay(req({
      check_in: soon(30), check_out: soon(32), guests: 1, name: FORGED, phone: PHONE, pd_consent: true,
    }), { params: Promise.resolve({ id: ID }) }),
    'бронь тура': () => booking(req({
      tour_id: 1, tourist_name: FORGED, tourist_phone: PHONE, tourist_email: 't@example.test',
      participants_count: 1, booking_date: soon(30), pd_consent: true,
    })),
    'снаряжение': () => gear(req({
      gearId: ID, customer: { name: FORGED, email: 't@example.test', phone: PHONE },
      rental: { startDate: soon(30), endDate: soon(32), quantity: 1 }, pd_consent: true,
    })),
    'заявка партнёра': () => partner(req({
      company: FORGED, business_type: 'tours', contact_name: FORGED, contact: FORGED, utm: { utm_source: FORGED }, pd_consent: true,
    })),
  };
  for (const [name, call] of Object.entries(doors)) {
    it(name, async () => {
      const res = await call();
      const text = JSON.stringify(seen.written);
      expect(text, `${name}: ${res.status} ${await res.text()}`).toContain(CLEAN);
      // JSON пишет перенос как \\n; строка SQL и сборка уведомления переносы держат сами — судится имя.
      expect(text).not.toMatch(/Иван(\\n|\u2028)|\u202E/u);
    });
  }
});

describe('двери, которые имя с переносом не принимают', () => {
  for (const bad of ['Иван\nТел: 1', 'Иван\u2028Тел: 1', 'Иван\u2029Тел: 1', 'Иван\u202E321']) {
    it(JSON.stringify(bad), async () => {
      const common = { name: bad, phone: PHONE, pd_consent: true };
      const answers = await Promise.all([
        charter(req({ ...common, carrier: 'c', destination: 'Горелый', date_from: soon(30), passengers: 2 })),
        rental(req({ ...common, company: 'c', car: 'Машина', date_from: soon(30), date_to: soon(32) })),
        question(req({ ...common, tour_id: 1, date: soon(30), participants: 1 })),
      ]);
      for (const r of answers) {
        expect(r.status).toBe(400);
        expect(await r.text()).toContain('Имя — одной строкой');
      }
      expect(seen.written).toEqual([]);
    });
  }
});

it('карточка клиента у агента: из неё имя уходит в бронь', () => {
  expect(ClientFieldsSchema.parse({ name: FORGED, phone: PHONE }).name).toBe(CLEAN);
});

/** Запрет: дверь, которая принимает имя клиента строкой как есть. Вызовом выше судятся главные, полноту держит код. */
it('схемы дверей: имя клиента без приведения к строке не принимает ни одна', () => {
  const REASON: Record<string, string> = {
    'app/api/mesh/sos-relay/route.ts': 'тревога SOS — защищённая зона, правка по слову владельца',
    'app/api/safety/sos/route.ts': 'тревога SOS — защищённая зона, правка по слову владельца',
    'app/api/safety/register/route.ts': 'контроль выхода — защищённая зона, правка по слову владельца',
  };
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith('.ts') ? [`${dir}/${e.name}`] : []);
  const NAME = /\b(tourist_name|client_name|customer_name|guest_name|full_name|leader_name|emergency_contact_name)\s*:\s*z\.string\(\)(?!.*(oneLine|ONE_LINE))/;
  const open = [...walk('app/api'), ...walk('lib')].filter((f) => readFileSync(f, 'utf8').split('\n').some((l) => NAME.test(l)));
  expect(open.sort()).toEqual(Object.keys(REASON).sort());
});

it('название компании: профиль гида — вызовом, прочие двери — запретом', () => {
  const guide = UpdateGuideProfileSchema.parse({ name: FORGED, partnerName: FORGED });
  expect([guide.name, guide.partnerName]).toEqual([CLEAN, CLEAN]);
  expect(UpdateGuideProfileSchema.safeParse({ partnerName: '\n\u202E' }).success).toBe(false);

  const REASON: Record<string, string> = {
    'app/api/admin/operators/[id]/account/route.ts': 'вход оператора — защищённая зона; пишет администратор',
    'app/api/admin/operators/create/route.ts': 'вход оператора — защищённая зона; пишет администратор',
    'app/api/admin/users/create-agent/route.ts': 'роли — защищённая зона; пишет администратор',
    'app/api/auth/register/route.ts': 'регистрация — защищённая зона, правка по слову владельца',
    'app/api/hub/operator/payouts/route.ts': 'получатель выплаты в реквизитах, не название компании',
  };
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith('.ts') ? [`${dir}/${e.name}`] : []);
  const open = [...walk('app/api'), ...walk('lib')].filter((f) => {
    const src = readFileSync(f, 'utf8');
    return /(UPDATE|INSERT INTO) (partners|accommodations)\b/.test(src)
      && src.split('\n').some((l) => /\b(name|partnerName|company_name)\s*:\s*z\.string\((?!.*(oneLine|ONE_LINE))/.test(l));
  });
  expect(open.sort()).toEqual(Object.keys(REASON).sort());
});

it('обычные имена не меняются и проходят', () => {
  for (const ok of ['Анна-Мария О’Коннор', '王小明', 'محمد', 'Иван Петров (WhatsApp)', '39\u00a0000\u202f₽']) {
    expect(oneLine(ok)).toBe(ok);
    expect(ONE_LINE.test(ok)).toBe(true);
  }
});
