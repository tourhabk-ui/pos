import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  MINIAPP_PARTNER_CARDS_SQL, monthBounds, parseWrite, readPartnerView, telPhone, writePartner,
} from '@/lib/miniapp/partner';
import { issueMiniappSession, MINIAPP_SESSION_COOKIE } from '@/lib/miniapp/session';

vi.mock('@/lib/stay/busy-flow', () => ({ setObjectBusy: vi.fn(async () => ({ outcome: 'saved', name: 'Дом' })) }));
vi.mock('@/lib/rental/car-calendar-store', () => ({
  setOperatorMark: vi.fn(async () => 'saved'),
  loadCalendarCars: vi.fn(async () => ({ outcome: 'ok', cars: [] })),
}));
vi.mock('@/lib/tours/availability-close', () => ({ closeTourDates: vi.fn(async () => ({ ok: true, closed: 1 })) }));

import { setObjectBusy } from '@/lib/stay/busy-flow';
import { closeTourDates } from '@/lib/tours/availability-close';

const SECRET = 'x'.repeat(48);
const env = { ...process.env, JWT_SECRET: SECRET } as NodeJS.ProcessEnv;
const NOW = new Date('2026-12-22T00:00:00Z');
const GUIDE = '11111111-1111-4111-8111-111111111111';
const STAY = '22222222-2222-4222-8222-222222222222';
const ACC = '33333333-3333-4333-8333-333333333333';

function cookie(userId: string | null = GUIDE): Headers {
  const issued = issueMiniappSession({ platform: 'max', messengerId: 777, userId }, { env });
  if (!issued) throw new Error('no session secret in test env');
  return new Headers({ cookie: MINIAPP_SESSION_COOKIE + '=' + issued.token });
}

type Call = { sql: string; params: unknown[] };

function fakeQuery(handler: (sql: string, params: unknown[]) => unknown[]) {
  const calls: Call[] = [];
  const q = async <T,>(sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    return { rows: handler(sql, params) as T[] };
  };
  return { q, calls };
}

beforeEach(() => { vi.clearAllMocks(); });

describe('P1b: помощники', () => {
  it('границы месяца и сетка', () => {
    expect(monthBounds('2027-02')).toEqual({ from: '2027-02-01', to: '2027-02-28' });
  });

  it('владение карточками — то же правило, что у ролей /api/miniapp/me, telegram_chat_id через IN ($2::bigint)', () => {
    expect(MINIAPP_PARTNER_CARDS_SQL).toContain('p.telegram_chat_id IN ($2::bigint)');
    expect(MINIAPP_PARTNER_CARDS_SQL).toContain('m.telegram_chat_id IN ($2::bigint)');
    expect(MINIAPP_PARTNER_CARDS_SQL).not.toMatch(/telegram_chat_id\s*=\s*\$2/);
  });

  it('телефон для tel: нормализуется, мусор отбрасывается', () => {
    expect(telPhone('8 (415) 200-00-01')).toBe('+74152000001');
    expect(telPhone('+7 415 200-00-01')).toBe('+74152000001');
    expect(telPhone('нет')).toBeNull();
  });

  it('разбор записи: только известные роли, действия и настоящие даты', () => {
    expect(parseWrite({ role: 'guide', action: 'toggle_day', date: '2027-07-05' })).toMatchObject({ role: 'guide' });
    expect(parseWrite({ role: 'guide', action: 'toggle_day', date: '2027-02-30' })).toBeNull();
    expect(parseWrite({ role: 'stay', action: 'toggle_day', date: '2027-07-05' })).toBeNull();
    expect(parseWrite({ role: 'stay', action: 'toggle_day', date: '2027-07-05', resource: ACC })).toMatchObject({ role: 'stay', resource: ACC });
    expect(parseWrite({ role: 'carrier', action: 'toggle_vehicle', resource: 'bad' })).toBeNull();
    expect(parseWrite({ role: 'tourist', action: 'toggle_day', date: '2027-07-05' })).toBeNull();
  });
});

describe('P1b: чтение экрана роли', () => {
  it('без сессии — guest, база не спрашивается кроме ничего', async () => {
    const { q, calls } = fakeQuery(() => []);
    const v = await readPartnerView(new Headers(), { role: 'guide' }, { query: q, now: NOW, env });
    expect(v.outcome).toBe('guest');
    expect(calls).toHaveLength(0);
  });

  it('сессия есть, своей карточки роли нет — not_partner', async () => {
    const { q } = fakeQuery((sql) => (sql.includes('FROM partners p') ? [{ id: STAY, category: 'stay', title: 'Дом' }] : []));
    const v = await readPartnerView(cookie(), { role: 'operator' }, { query: q, now: NOW, env });
    expect(v.outcome).toBe('not_partner');
  });

  it('гид: дни, выезд сегодня и телефон оператора; без размера группы', async () => {
    const { q } = fakeQuery((sql) => {
      if (sql.includes('FROM partners p')) return [{ id: GUIDE, category: 'guide', title: 'Гид' }];
      if (sql.includes('FROM operator_tours t')) return [{ id: '10', title: 'Авачинский' }];
      if (sql.includes('is_cancelled IS TRUE AND ta.deleted_at')) return [{ d: '2026-12-25', n: 1 }];
      if (sql.includes('t.meeting_point')) return [{ tour: 'Авачинский вулкан', meeting_point: 'Петропавловск', operator_name: 'Оператор', operator_phone: '8 415 200-00-01' }];
      return [];
    });
    const v = await readPartnerView(cookie(), { role: 'guide', month: '2026-12' }, { query: q, now: NOW, env });
    expect(v.outcome).toBe('ok');
    expect(v.days).toHaveLength(31);
    expect(v.days.find((d) => d.date === '2026-12-25')?.state).toBe('closed');
    expect(v.guideToday).toMatchObject({ tour: 'Авачинский вулкан', operatorPhone: '+74152000001' });
    expect(JSON.stringify(v)).not.toMatch(/participants|max_participants|maxGroupSize/);
  });

  it('сбой базы — failed, не исключение', async () => {
    const q = async () => { throw Object.assign(new Error('db'), { code: '42P01' }); };
    const v = await readPartnerView(cookie(), { role: 'stay' }, { query: q as never, now: NOW, env });
    expect(v.outcome).toBe('failed');
  });
});

describe('P1b: запись в 1 тап', () => {
  it('без сессии — guest, ничего не пишется', async () => {
    const { q, calls } = fakeQuery(() => []);
    const r = await writePartner(new Headers(), { role: 'guide', action: 'toggle_day', date: '2026-12-25', resource: null }, { query: q, now: NOW, env });
    expect(r.outcome).toBe('guest');
    expect(calls).toHaveLength(0);
  });

  it('прошедший день не меняется', async () => {
    const { q } = fakeQuery(() => []);
    const r = await writePartner(cookie(), { role: 'guide', action: 'toggle_day', date: '2026-12-01', resource: null }, { query: q, now: NOW, env });
    expect(r.outcome).toBe('past');
  });

  it('гид: открытый день закрывается по всем своим турам', async () => {
    const { q } = fakeQuery((sql) => {
      if (sql.includes('FROM partners p')) return [{ id: GUIDE, category: 'guide', title: 'Гид' }];
      if (sql.includes('t.operator_id::text AS owner')) return [{ id: '10', title: 'A', owner: GUIDE }, { id: '11', title: 'B', owner: GUIDE }];
      return [];
    });
    const r = await writePartner(cookie(), { role: 'guide', action: 'toggle_day', date: '2026-12-25', resource: null }, { query: q, now: NOW, env });
    expect(r).toEqual({ outcome: 'saved', state: 'closed' });
    expect(closeTourDates).toHaveBeenCalledTimes(2);
  });

  it('жильё: чужой объект — not_partner, занятость не пишется', async () => {
    const { q } = fakeQuery((sql) => (sql.includes('FROM partners p') ? [{ id: STAY, category: 'stay', title: 'Дом' }] : []));
    const r = await writePartner(cookie(), { role: 'stay', action: 'toggle_day', date: '2026-12-25', resource: ACC }, { query: q, now: NOW, env });
    expect(r.outcome).toBe('not_partner');
    expect(setObjectBusy).not.toHaveBeenCalled();
  });

  it('жильё: свой свободный день становится «занято»', async () => {
    const { q } = fakeQuery((sql) => {
      if (sql.includes('FROM partners p')) return [{ id: STAY, category: 'stay', title: 'Дом' }];
      if (sql.includes('SELECT a.partner_id::text')) return [{ partner_id: STAY }];
      return [{ n: 0 }];
    });
    const r = await writePartner(cookie(), { role: 'stay', action: 'toggle_day', date: '2026-12-25', resource: ACC }, { query: q, now: NOW, env });
    expect(r).toEqual({ outcome: 'saved', state: 'busy' });
    expect(setObjectBusy).toHaveBeenCalledWith(expect.objectContaining({ partnerId: STAY, accommodationId: ACC, action: 'block' }));
  });

  it('перевозчик: чужая машина не переключается', async () => {
    const { q } = fakeQuery((sql) => {
      if (sql.includes('FROM partners p')) return [{ id: STAY, category: 'transfer', title: 'Т' }];
      return [];
    });
    const r = await writePartner(cookie(), { role: 'carrier', action: 'toggle_vehicle', resource: ACC }, { query: q, now: NOW, env });
    expect(r.outcome).toBe('not_partner');
  });
});

describe('P1b: экраны и реестр', () => {
  it('роут в реестре публичных API, вход проверяется внутри', () => {
    const reg = readFileSync('lib/auth/public-api-routes.ts', 'utf8');
    expect(reg).toContain("'/api/miniapp/partner': ['GET', 'POST']");
    const route = readFileSync('app/api/miniapp/partner/route.ts', 'utf8');
    expect(route).toContain('readPartnerView');
    expect(route).toContain('createRateLimiter');
  });

  it('у гида есть обе кнопки «Написать» и «Позвонить» и «Тур»', () => {
    const src = readFileSync('components/miniapp/app/partner-roles.tsx', 'utf8');
    expect(src).toContain('data-guide-write');
    expect(src).toContain('data-guide-call');
    expect(src).toContain('<span>Написать</span>');
    expect(src).toContain('<span>Позвонить');
    expect(src).toContain('data-guide-tour');
    expect(src).not.toMatch(/max_participants|maxGroupSize|minGroupSize|Проверенный оператор|verified_only/);
    expect(src).not.toMatch(/catch\s*\{\s*\}/);
  });

  it('startapp и кнопки ролей ведут на свои экраны', () => {
    const sp = readFileSync('lib/miniapp/start-param.ts', 'utf8');
    expect(sp).toContain("stay_cal: '/m/cabinet/stay'");
    expect(sp).toContain("rental_cal: '/m/cabinet/carrier'");
    const me = readFileSync('lib/miniapp/me.ts', 'utf8');
    expect(me).toContain("stay: '/m/cabinet/stay'");
    expect(me).toContain("carrier: '/m/cabinet/carrier'");
  });
});
