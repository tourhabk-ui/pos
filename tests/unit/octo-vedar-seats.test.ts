// @vitest-environment node
/**
 * OCTO: на дате, которую открыл Ведар, реселлер не получает числа мест
 * (план броней, пункт 0.8, последняя часть; решение владельца 06.12, вопрос 3,
 * вариант 1).
 *
 * Метка `slots_origin = 'platform_capacity'` (1543) значит: число мест на дате —
 * вместимость тура, которой оператор не подтверждал. Сайт, ИИ-агенты и
 * публичные API это число уже не называют (lib/tours/seats-origin), а канал
 * перепродавцов отдавал его как остаток (`vacancies`), вместимость (`capacity`)
 * и статус LIMITED — и реселлер перепродавал его туристу как «осталось N».
 *
 * Здесь — правило мапперов и оба роута вызовом с подменённым ключом и
 * календарём. Настоящий SQL (метка читается из строки календаря) и холд
 * сверх числа Ведара — сцена «число мест назвал Ведар» в
 * tests/integration/octo-key-binding.pg.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { VEDAR_SEATS_DATE_TEXT } from '@/lib/tours/seats-origin';

const checkAvailability = vi.fn();

vi.mock('@/lib/octo/auth', () => ({
  requireOctoAuth: vi.fn(async () => ({
    id: 'key-1', name: 'Реселлер', operatorId: null,
    canReadProducts: true, canReadAvailability: true, canCreateBookings: true,
    rateLimitPerMinute: 1000, webhookUrl: null, rateLimitRemaining: 999, rateLimitReset: 0,
  })),
  applyOctoRateLimitHeaders: (res: NextResponse) => res,
}));
vi.mock('@/lib/octo/service', () => ({ checkAvailability: (...a: unknown[]) => checkAvailability(...a) }));
vi.mock('@/lib/services/tours/dynamic-pricing', () => ({ bulkDynamicPrices: vi.fn(async () => ({})) }));

import { mapAvailability, mapCalendarDay } from '@/lib/octo/mappers';
import { assertDaysOpen, ReserveError } from '@/lib/bookings/reserve';

type Row = Parameters<typeof mapAvailability>[0];
const row = (over: Partial<Row>): Row => ({
  date: '2031-07-15', available_slots: 6, booked_slots: 0, base_price_override: null, base_price: 10000, ...over,
});

/** Числа ответа о местах: всё, что реселлер может прочесть как «мест». */
const seatNumbers = (o: Record<string, unknown>) => [o.vacancies, o.capacity].filter((v) => typeof v === 'number');

describe('мапперы: дата Ведара — без числа мест', () => {
  it('места есть: AVAILABLE, без остатка и вместимости, со словами формы сайта', () => {
    for (const map of [
      (r: Row) => mapAvailability(r, '62', '7') as Record<string, unknown>,
      (r: Row) => mapCalendarDay(r, '62', '7') as Record<string, unknown>,
    ]) {
      const out = map(row({ vedar: true }));
      expect(out).toMatchObject({ status: 'AVAILABLE', vacancies: null, capacity: null, seatsNote: VEDAR_SEATS_DATE_TEXT });
      expect(seatNumbers(out)).toEqual([]);
    }
    expect(mapCalendarDay(row({ vedar: true }), '62', '7').available).toBe(true);
  });

  it('мест мало: не LIMITED — он выведен из остатка, а остаток — число Ведара', () => {
    for (const booked of [3, 4, 5]) {
      const a = mapAvailability(row({ vedar: true, booked_slots: booked }), '62', '7') as Record<string, unknown>;
      const c = mapCalendarDay(row({ vedar: true, booked_slots: booked }), '62', '7') as Record<string, unknown>;
      for (const out of [a, c]) {
        expect(out.status, `занято ${booked}`).toBe('AVAILABLE');
        expect(seatNumbers(out), `занято ${booked}`).toEqual([]);
      }
    }
  });

  it('всё занято: SOLD_OUT с нулём — холд не встанет, а ноль не число Ведара; вместимости нет', () => {
    for (const booked of [6, 9]) {
      const a = mapAvailability(row({ vedar: true, booked_slots: booked }), '62', '7') as Record<string, unknown>;
      const c = mapCalendarDay(row({ vedar: true, booked_slots: booked }), '62', '7') as Record<string, unknown>;
      for (const out of [a, c]) {
        expect(out).toMatchObject({ status: 'SOLD_OUT', vacancies: 0, capacity: null, seatsNote: VEDAR_SEATS_DATE_TEXT });
      }
      expect(c.available).toBe(false);
    }
  });

  it('id наличия, срок и цена на дате Ведара те же, что на дате оператора', () => {
    const v = mapAvailability(row({ vedar: true }), '62', '7', 12000);
    const o = mapAvailability(row({ vedar: false }), '62', '7', 12000);
    expect([v.id, v.localDate, v.utcCutoffAt, v.pricing]).toEqual([o.id, o.localDate, o.utcCutoffAt, o.pricing]);
  });
});

describe('мапперы: дата оператора — как раньше', () => {
  it('остаток, вместимость, LIMITED при трёх и меньше, SOLD_OUT при нуле; слов о Ведаре нет', () => {
    const cases: Array<[number, string, number]> = [[0, 'AVAILABLE', 6], [3, 'LIMITED', 3], [5, 'LIMITED', 1], [6, 'SOLD_OUT', 0]];
    for (const vedar of [false, null, undefined]) {
      for (const [booked, status, left] of cases) {
        for (const out of [
          mapAvailability(row({ vedar, booked_slots: booked }), '62', '7') as Record<string, unknown>,
          mapCalendarDay(row({ vedar, booked_slots: booked }), '62', '7') as Record<string, unknown>,
        ]) {
          expect(out, `vedar=${String(vedar)} занято ${booked}`).toMatchObject({ status, vacancies: left, capacity: 6 });
          expect('seatsNote' in out, `vedar=${String(vedar)}`).toBe(false);
        }
      }
    }
  });

  it('строка без числа мест — FREESALE и у даты с меткой: числа нет, называть нечего', () => {
    for (const vedar of [true, false]) {
      const out = mapAvailability(row({ vedar, available_slots: null }), '62', '7') as Record<string, unknown>;
      expect(out).toMatchObject({ status: 'FREESALE', vacancies: null, capacity: null });
    }
  });
});

describe('вместимость дня — как у холда: меньшее из мест даты и предела группы тура', () => {
  const holdOneRefused = (slots: number, max: number | null, booked: number, vedar: boolean): boolean => {
    try {
      assertDaysOpen(
        [{ date: '2031-07-15', occupied: String(booked), available_slots: slots, is_cancelled: false, slots_origin: vedar ? 'platform_capacity' : null }],
        { participants: 1, maxParticipants: max, durationDays: 1 },
      );
      return false;
    } catch (e) {
      if (e instanceof ReserveError) return true;
      throw e;
    }
  };

  it('SOLD_OUT ровно там, где холд на одного не встаёт, — на дате Ведара и на дате оператора', () => {
    for (const vedar of [true, false]) {
      for (const slots of [1, 4, 8, 10]) {
        for (const max of [null, 1, 4, 8, 12]) {
          for (let booked = 0; booked <= 12; booked++) {
            const r = row({ vedar, available_slots: slots, max_participants: max, booked_slots: booked });
            const label = `vedar=${vedar} мест ${slots}, предел ${String(max)}, занято ${booked}`;
            const refused = holdOneRefused(slots, max, booked, vedar);
            for (const out of [
              mapAvailability(r, '62', '7') as Record<string, unknown>,
              mapCalendarDay(r, '62', '7') as Record<string, unknown>,
            ]) {
              expect(out.status === 'SOLD_OUT', label).toBe(refused);
            }
            expect(mapCalendarDay(r, '62', '7').available, label).toBe(!refused);
          }
        }
      }
    }
  });

  it('дата Ведара, предел группы снижен после открытия: всё занято по пределу — SOLD_OUT, числа Ведара нет', () => {
    // 1543 ставила метку там, где мест столько же, сколько предел группы (8);
    // оператор снизил предел до 4, метка и 8 мест на дате остались.
    const r = row({ vedar: true, available_slots: 8, max_participants: 4, booked_slots: 4 });
    for (const out of [mapAvailability(r, '62', '7') as Record<string, unknown>, mapCalendarDay(r, '62', '7') as Record<string, unknown>]) {
      expect(out).toMatchObject({ status: 'SOLD_OUT', vacancies: 0, capacity: null, seatsNote: VEDAR_SEATS_DATE_TEXT });
    }
    const free = row({ vedar: true, available_slots: 8, max_participants: 4, booked_slots: 1 });
    expect(mapAvailability(free, '62', '7')).toMatchObject({ status: 'AVAILABLE', vacancies: null, capacity: null });
  });

  it('дата оператора: мест на дате больше, чем берёт тур, — остаток и вместимость по пределу группы', () => {
    const cases: Array<[number, string, number]> = [[0, 'AVAILABLE', 8], [5, 'LIMITED', 3], [8, 'SOLD_OUT', 0], [9, 'SOLD_OUT', 0]];
    for (const [booked, status, left] of cases) {
      const r = row({ vedar: false, available_slots: 10, max_participants: 8, booked_slots: booked });
      for (const out of [mapAvailability(r, '62', '7') as Record<string, unknown>, mapCalendarDay(r, '62', '7') as Record<string, unknown>]) {
        expect(out, `занято ${booked}`).toMatchObject({ status, vacancies: left, capacity: 8 });
      }
    }
    // Предел шире мест даты — решают места даты, как раньше.
    expect(mapAvailability(row({ available_slots: 6, max_participants: 20, booked_slots: 2 }), '62', '7'))
      .toMatchObject({ status: 'AVAILABLE', vacancies: 4, capacity: 6 });
  });
});

describe('роуты наличия и календаря: дата Ведара рядом с датой оператора', () => {
  const calendar = {
    mode: 'calendar' as const,
    slots: [
      { id: 1, date: '2031-07-15', available_slots: 6, booked_slots: 2, base_price_override: null, base_price: 10000, is_cancelled: false, vedar: true },
      { id: 2, date: '2031-07-16', available_slots: 5, booked_slots: 0, base_price_override: null, base_price: 10000, is_cancelled: false, vedar: false },
    ],
  };
  const body = { productId: '62', optionId: '7', localDateStart: '2031-07-01', localDateEnd: '2031-07-31' };
  const post = (url: string) => new NextRequest(`https://vedarai.ru${url}`, {
    method: 'POST', headers: { Authorization: 'Bearer k', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });

  beforeEach(() => {
    checkAvailability.mockReset();
    checkAvailability.mockResolvedValue(calendar);
  });

  it('POST /api/octo/availability: на дате Ведара нет ни остатка, ни вместимости; на дате оператора — есть', async () => {
    const { POST } = await import('@/app/api/octo/availability/route');
    const res = await POST(post('/api/octo/availability'));
    expect(res.status).toBe(200);
    const [v, o] = (await res.json()) as Array<Record<string, unknown>>;
    expect(v).toMatchObject({ localDate: '2031-07-15', status: 'AVAILABLE', vacancies: null, capacity: null, seatsNote: VEDAR_SEATS_DATE_TEXT });
    expect(o).toMatchObject({ localDate: '2031-07-16', status: 'AVAILABLE', vacancies: 5, capacity: 5 });
    expect('seatsNote' in o).toBe(false);
  });

  it('POST /api/octo/availability/calendar: то же правило', async () => {
    const { POST } = await import('@/app/api/octo/availability/calendar/route');
    const res = await POST(post('/api/octo/availability/calendar'));
    expect(res.status).toBe(200);
    const [v, o] = (await res.json()) as Array<Record<string, unknown>>;
    expect(v).toMatchObject({ localDate: '2031-07-15', available: true, status: 'AVAILABLE', vacancies: null, capacity: null, seatsNote: VEDAR_SEATS_DATE_TEXT });
    expect(o).toMatchObject({ localDate: '2031-07-16', available: true, status: 'AVAILABLE', vacancies: 5, capacity: 5 });
    expect('seatsNote' in o).toBe(false);
  });
});
