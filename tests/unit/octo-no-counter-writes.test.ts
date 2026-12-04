/**
 * tests/unit/octo-no-counter-writes.test.ts
 *
 * OCTO-канал (внешние реселлеры) был единственным живым писателем
 * унифицированного счётчика tour_availability.booked_slots помимо
 * payment-webhook: инкремент на НЕОПЛАЧЕННОМ холде смешивал семантику
 * «оплаченные участники» (#336) и грозил переполнением CHECK на смешанных
 * каналах. Контракт: createBooking/cancelBooking не выполняют UPDATE
 * счётчика; гейт createBooking и availability считают занятость из
 * operator_bookings (NOT IN cancelled/rejected).
 *
 * С 15.10 (аудит, P2-01) гейт createBooking — общий с reserveBooking
 * (`readTourDays`: календарь и занятость по каждому дню диапазона одним
 * запросом). Многодневность и прочее поведение гейта —
 * tests/unit/booking-doors-one-writer.test.ts.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const clientQueryMock = vi.fn();
const poolQueryMock = vi.fn();
vi.mock('@/lib/db-pool', () => ({
  pool: {
    query: (...args: unknown[]) => poolQueryMock(...args),
    connect: () => Promise.resolve({
      query: (...args: unknown[]) => clientQueryMock(...args),
      release: () => {},
    }),
  },
}));

vi.mock('@/lib/octo/webhooks', () => ({
  notifyOctoWebhooks: vi.fn().mockResolvedValue(undefined),
}));

import { createBooking, checkAvailability, cancelBooking } from '@/lib/octo/service';

// Номер опции — строка цифр, как в базе (bigint): «opt-1» настоящий сервер не
// принял бы, и с 02.12 дверь отвечает на такой «нет опции» до запроса.
const BOOKING_DATA = {
  tourId: '7',
  optionId: '11',
  availabilityId: 'avail-1',
  bookingDate: '2026-08-01',
  adultCount: 2,
  childCount: 0,
  apiKeyId: 'key-1',
};

beforeEach(() => {
  vi.clearAllMocks();
  // Даты сцен записаны литералами (август 2026), а дверь с 02.12 не ставит
  // холд на прошедший день: «сегодня» здесь — 1 июля 2026.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-07-01T00:00:00Z'));
});

afterEach(() => { vi.useRealTimers(); });

describe('OCTO createBooking — счётчик не пишется', () => {
  function mockHappyPath(taken: number) {
    clientQueryMock.mockImplementation((sql: string) => {
      if (sql.startsWith('BEGIN') || sql.startsWith('COMMIT') || sql.startsWith('ROLLBACK')) {
        return Promise.resolve({ rows: [] });
      }
      if (sql.includes('octo_uuid FROM operator_bookings')) return Promise.resolve({ rows: [] });
      if (sql.includes('FROM operator_tours')) return Promise.resolve({ rows: [{ id: '7', base_price: 5000, title: 'Тур' }] });
      if (sql.includes('FROM tour_options')) return Promise.resolve({ rows: [{ id: '11', price_adult: 5000, price_child: 3500 }] });
      if (sql.includes('generate_series')) {
        return Promise.resolve({ rows: [{ date: '2026-08-01', occupied: String(taken), available_slots: 10, is_cancelled: false }] });
      }
      if (sql.includes('INSERT INTO operator_bookings')) {
        return Promise.resolve({ rows: [{ id: 'b-1', octo_uuid: 'uuid-1', booking_status: 'new', created_at: '2026-07-07' }] });
      }
      if (sql.includes('INSERT INTO octo_booking_log')) return Promise.resolve({ rows: [] });
      // getBookingByUuid и прочее
      return Promise.resolve({ rows: [] });
    });
    poolQueryMock.mockResolvedValue({ rows: [] });
  }

  it('холд создаётся БЕЗ UPDATE tour_availability (счётчик не инкрементится)', async () => {
    mockHappyPath(0);

    await createBooking(BOOKING_DATA);

    const counterWrites = clientQueryMock.mock.calls.filter(([sql]) =>
      String(sql).includes('UPDATE tour_availability'));
    expect(counterWrites).toHaveLength(0);
  });

  it('гейт считает занятость из operator_bookings: 9 занято из 10 → холд на 2 отклонён', async () => {
    mockHappyPath(9);

    const result = await createBooking(BOOKING_DATA);
    expect(result).toEqual({ error: 'AVAILABILITY_SOLD_OUT' });

    const occCall = clientQueryMock.mock.calls.find(([sql]) =>
      String(sql).includes('generate_series')) as [string];
    expect(occCall[0]).toContain('FROM operator_bookings');
    expect(occCall[0]).toContain("NOT IN ('cancelled', 'rejected')");
    expect(clientQueryMock.mock.calls.some(([sql]) =>
      String(sql).includes('INSERT INTO operator_bookings'))).toBe(false);
  });
});

describe('OCTO checkAvailability — занятость из реальных броней', () => {
  it('booked_slots в строках availability — из LATERAL по operator_bookings', async () => {
    poolQueryMock.mockResolvedValue({
      // is_cancelled — как отдаёт запрос календаря: открытые строки идут в ответ.
      rows: [{ id: 'ta-1', date: '2026-08-01', available_slots: 10, booked_slots: 4, base_price_override: null, base_price: 5000, is_cancelled: false }],
    });

    const result = await checkAvailability('7', '11', '2026-08-01', '2026-08-05', null);
    expect(result.mode).toBe('calendar');

    // Первым запросом тур проходит шлюз витрины (02.12); календарь — вторым.
    const [sql] = poolQueryMock.mock.calls.find(([q]) => String(q).includes('FROM tour_availability ta')) as [string];
    expect(sql).toContain('FROM operator_bookings');
    expect(sql).toContain("NOT IN ('cancelled', 'rejected')");
    expect(sql).not.toContain('ta.booked_slots');
  });
});

describe('OCTO cancelBooking — счётчик не декрементится', () => {
  it('отмена меняет статус брони, но не трогает tour_availability', async () => {
    clientQueryMock.mockImplementation((sql: string) => {
      if (sql.includes('UPDATE operator_bookings')) {
        return Promise.resolve({ rows: [{ id: 'b-1', octo_uuid: 'uuid-1', operator_tour_id: '7', booking_date: '2026-08-01', participants: 2 }] });
      }
      return Promise.resolve({ rows: [] });
    });
    poolQueryMock.mockResolvedValue({ rows: [] });

    await cancelBooking('uuid-1', 'key-1');

    const counterWrites = clientQueryMock.mock.calls.filter(([sql]) =>
      String(sql).includes('UPDATE tour_availability'));
    expect(counterWrites).toHaveLength(0);
  });
});
