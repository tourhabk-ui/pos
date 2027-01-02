/**
 * P1c, блок 4: «Нет мест → закрыть эту дату» в кабинетах ролей /m.
 * close_date — только жильё и только закрывает, чужой ресурс — not_partner,
 * день жилья с бронью не трогается; список ждущих заявок без ПД и без числа людей.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/stay/busy-flow', () => ({ setObjectBusy: vi.fn(async () => ({ outcome: 'saved', name: 'Дом' })) }));
vi.mock('@/lib/rental/car-calendar-store', () => ({
  setOperatorMark: vi.fn(async () => 'saved'),
  loadCalendarCars: vi.fn(async () => ({ outcome: 'ok', cars: [] })),
}));

import { parseWrite, readPartnerView, writePartner } from '@/lib/miniapp/partner';
import { issueMiniappSession, MINIAPP_SESSION_COOKIE } from '@/lib/miniapp/session';
import { setObjectBusy } from '@/lib/stay/busy-flow';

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
  it('принимает объект жилья UUID; дату тура, мусор и чужие роли отбрасывает', () => {
    // Дату тура закрывает календарь занятости: сначала показ заявок (#5013).
    expect(parseWrite({ role: 'operator', action: 'close_date', date: '2027-07-05', resource: '42' })).toBeNull();
    expect(parseWrite({ role: 'guide', action: 'close_date', date: '2027-07-05', resource: '42' })).toBeNull();
    expect(parseWrite({ role: 'stay', action: 'close_date', date: '2027-07-05', resource: ACC })).toMatchObject({ role: 'stay' });
    expect(parseWrite({ role: 'stay', action: 'close_date', date: '2027-07-05' })).toBeNull();
    expect(parseWrite({ role: 'stay', action: 'close_date', date: '2027-02-30', resource: ACC })).toBeNull();
    expect(parseWrite({ role: 'stay', action: 'close_date', date: '2027-07-05', resource: '42' })).toBeNull();
    expect(parseWrite({ role: 'carrier', action: 'close_date', date: '2027-07-05', resource: ACC })).toBeNull();
  });
});

describe('P1c блок 4: закрытие даты', () => {
  const cards = (cat: string, id: string) => (sql: string) => (sql.includes('FROM partners p') ? [{ id, category: cat, title: 'К' }] : []);

  it('без сессии — guest, ничего не пишется', async () => {
    const { q } = fakeQuery(() => []);
    const r = await writePartner(new Headers(), { role: 'stay', action: 'close_date', date: '2027-07-05', resource: ACC }, { query: q, now: NOW, env });
    expect(r.outcome).toBe('guest');
    expect(setObjectBusy).not.toHaveBeenCalled();
  });

  it('прошедшая дата — past', async () => {
    const { q } = fakeQuery(() => []);
    const r = await writePartner(cookie(), { role: 'stay', action: 'close_date', date: '2026-12-01', resource: ACC }, { query: q, now: NOW, env });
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
});
