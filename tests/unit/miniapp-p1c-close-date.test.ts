/**
 * P1c, блок 4: «Нет мест → закрыть эту дату» в кабинетах ролей /m.
 * close_date только закрывает (повтор не открывает), чужой ресурс — not_partner,
 * день жилья с бронью не трогается; список ждущих заявок без ПД и без числа людей.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

vi.mock('@/lib/stay/busy-flow', () => ({ setObjectBusy: vi.fn(async () => ({ outcome: 'saved', name: 'Дом' })) }));
vi.mock('@/lib/rental/car-calendar-store', () => ({
  setOperatorMark: vi.fn(async () => 'saved'),
  loadCalendarCars: vi.fn(async () => ({ outcome: 'ok', cars: [] })),
}));
vi.mock('@/lib/tours/availability-close', () => ({ closeTourDates: vi.fn(async () => ({ ok: true, closed: 1 })) }));

import { parseWrite, readPartnerView, writePartner } from '@/lib/miniapp/partner';
import { issueMiniappSession, MINIAPP_SESSION_COOKIE } from '@/lib/miniapp/session';
import { setObjectBusy } from '@/lib/stay/busy-flow';
import { closeTourDates } from '@/lib/tours/availability-close';

const SECRET = 'x'.repeat(48);
const env = { ...process.env, JWT_SECRET: SECRET } as NodeJS.ProcessEnv;
const NOW = new Date('2026-12-22T00:00:00Z');
const OP = '11111111-1111-4111-8111-111111111111';
const STAY = '22222222-2222-4222-8222-222222222222';
const ACC = '33333333-3333-4333-8333-333333333333';

function cookie(): Headers {
  const issued = issueMiniappSession({ platform: 'max', messengerId: 777, userId: OP }, { env });
  if (!issued) throw new Error('no session');
  return new Headers({ cookie: MINIAPP_SESSION_COOKIE + '=' + issued.token });
}

function fakeQuery(handler: (sql: string, params: unknown[]) => unknown[]) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const q = async <T,>(sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    return { rows: handler(sql, params) as T[] };
  };
  return { q, calls };
}

beforeEach(() => { vi.clearAllMocks(); });

describe('P1c блок 4: разбор close_date', () => {
  it('принимает тур числом и объект UUID, отбрасывает мусор и чужие роли', () => {
    expect(parseWrite({ role: 'operator', action: 'close_date', date: '2027-07-05', resource: '42' })).toEqual({ role: 'operator', action: 'close_date', date: '2027-07-05', resource: '42' });
    expect(parseWrite({ role: 'guide', action: 'close_date', date: '2027-07-05', resource: '42' })).toMatchObject({ role: 'guide' });
    expect(parseWrite({ role: 'stay', action: 'close_date', date: '2027-07-05', resource: ACC })).toMatchObject({ role: 'stay' });
    expect(parseWrite({ role: 'operator', action: 'close_date', date: '2027-07-05' })).toBeNull();
    expect(parseWrite({ role: 'operator', action: 'close_date', date: '2027-02-30', resource: '42' })).toBeNull();
    expect(parseWrite({ role: 'operator', action: 'close_date', date: '2027-07-05', resource: "1;DROP" })).toBeNull();
    expect(parseWrite({ role: 'stay', action: 'close_date', date: '2027-07-05', resource: '42' })).toBeNull();
    expect(parseWrite({ role: 'carrier', action: 'close_date', date: '2027-07-05', resource: ACC })).toBeNull();
  });
});

describe('P1c блок 4: закрытие даты', () => {
  const cards = (cat: string, id: string) => (sql: string) => (sql.includes('FROM partners p') ? [{ id, category: cat, title: 'К' }] : []);

  it('без сессии — guest, ничего не пишется', async () => {
    const { q } = fakeQuery(() => []);
    const r = await writePartner(new Headers(), { role: 'operator', action: 'close_date', date: '2027-07-05', resource: '42' }, { query: q, now: NOW, env });
    expect(r.outcome).toBe('guest');
    expect(closeTourDates).not.toHaveBeenCalled();
  });

  it('свой тур — дата закрывается через closeTourDates, повтор тоже только закрывает', async () => {
    const { q } = fakeQuery((sql) => {
      const c = cards('operator', OP)(sql);
      if (c.length) return c;
      if (sql.includes('FROM operator_tours t')) return [{ id: '42', title: 'Тур', owner: OP }];
      return [];
    });
    for (let i = 0; i < 2; i++) {
      const r = await writePartner(cookie(), { role: 'operator', action: 'close_date', date: '2027-07-05', resource: '42' }, { query: q, now: NOW, env });
      expect(r).toEqual({ outcome: 'saved', state: 'closed' });
    }
    expect(closeTourDates).toHaveBeenCalledTimes(2);
    expect(vi.mocked(closeTourDates).mock.calls[0]![1]).toMatchObject({ operatorId: OP, tourId: '42', dates: ['2027-07-05'] });
  });

  it('IDOR: чужой тур — not_partner, closeTourDates не зовётся', async () => {
    const { q } = fakeQuery((sql) => cards('operator', OP)(sql));
    const r = await writePartner(cookie(), { role: 'operator', action: 'close_date', date: '2027-07-05', resource: '99' }, { query: q, now: NOW, env });
    expect(r.outcome).toBe('not_partner');
    expect(closeTourDates).not.toHaveBeenCalled();
  });

  it('прошедшая дата — past', async () => {
    const { q } = fakeQuery(() => []);
    const r = await writePartner(cookie(), { role: 'operator', action: 'close_date', date: '2026-12-01', resource: '42' }, { query: q, now: NOW, env });
    expect(r.outcome).toBe('past');
  });

  it('жильё: свой объект закрывается block, с бронью — locked, чужой — not_partner', async () => {
    let booked = 0;
    let own = true;
    const { q } = fakeQuery((sql) => {
      const c = cards('stay', STAY)(sql);
      if (c.length) return c;
      if (sql.includes('SELECT a.partner_id::text AS partner_id FROM accommodations')) return own ? [{ partner_id: STAY }] : [];
      if (sql.includes('FROM accommodation_bookings b')) return [{ n: booked }];
      return [];
    });
    const input = { role: 'stay' as const, action: 'close_date' as const, date: '2027-07-05', resource: ACC };
    expect(await writePartner(cookie(), input, { query: q, now: NOW, env })).toEqual({ outcome: 'saved', state: 'busy' });
    expect(vi.mocked(setObjectBusy).mock.calls[0]![0]).toMatchObject({ action: 'block', accommodationId: ACC });
    booked = 1;
    expect((await writePartner(cookie(), input, { query: q, now: NOW, env })).outcome).toBe('locked');
    own = false;
    expect((await writePartner(cookie(), input, { query: q, now: NOW, env })).outcome).toBe('not_partner');
    expect(setObjectBusy).toHaveBeenCalledTimes(1);
  });
});

describe('P1c блок 4: ждущие заявки на экране роли', () => {
  it('оператор видит ждущие заявки: тур, дата, закрыта ли дата — без ПД и числа людей', async () => {
    const { q } = fakeQuery((sql) => {
      if (sql.includes('FROM partners p')) return [{ id: OP, category: 'operator', title: 'Оп' }];
      if (sql.includes('FROM tour_seat_requests r')) return [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', resource: '42', title: 'Тур', date: '2027-07-05', closed: false }];
      if (sql.includes("b.booking_status = 'new'")) return [{ id: '7', resource: '42', title: 'Тур', date: '2027-07-03', closed: true }];
      if (sql.includes('FROM operator_tours t')) return [{ id: '42', title: 'Тур' }];
      return [];
    });
    const v = await readPartnerView(cookie(), { role: 'operator' }, { query: q, now: NOW, env });
    expect(v.outcome).toBe('ok');
    expect(v.waiting).toEqual([
      { id: 'b:7', resource: '42', title: 'Тур', date: '2027-07-03', closed: true },
      { id: 's:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', resource: '42', title: 'Тур', date: '2027-07-05', closed: false },
    ]);
    expect(JSON.stringify(v)).not.toMatch(/participants|phone|tourist_name|guests/);
  });

  it('экран: «Нет мест» предлагает «Закрыть эту дату в календаре» у гида, оператора и жилья', () => {
    const src = readFileSync('components/miniapp/app/partner-roles.tsx', 'utf-8');
    expect(src).toContain('data-no-seats');
    expect(src).toContain('Закрыть эту дату в календаре');
    expect(src).toContain("action: 'close_date'");
    expect((src.match(/<WaitingRequests /g) ?? []).length).toBe(3);
    expect(src).not.toMatch(/catch\s*\{\s*\}/);
  });
});
