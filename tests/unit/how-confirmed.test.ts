/**
 * Как подтвердится заявка (#4478): агент узнаёт до заявки, а не после.
 * Судится ответ инструментов вызовом, а не текст исходника.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({
  pool: { query, connect: vi.fn(async () => ({ query, release: vi.fn() })) },
}));

import { HOW_CONFIRMED_SQL, howConfirmedLine } from '@/lib/bookings/how-confirmed';
import { getTourAvailabilityForKuzmich } from '@/lib/kuzmich/tour-availability-tool';
import { getTourDetails } from '@/lib/kuzmich/core';

const TOUR = {
  id: 46, title: 'Восхождение на вулкан Ключевская Сопка', operator_id: 'op', slug: null,
  base_price: 320000, price_unit: 'person', multi_day_count: 12, duration_hours: null,
};
const ROW = { telegram_chat_id: null, user_telegram_id: null, max_chat_id: '777000111', has_calendar: true, dates_confirmed_on: '14.12.2026' };

function mockDb(row: Record<string, unknown> | Error) {
  query.mockImplementation(async (sql: string) => {
    if (sql === HOW_CONFIRMED_SQL) {
      if (row instanceof Error) throw row;
      return { rows: [row] };
    }
    if (/FROM operator_tours/.test(sql) && /(WHERE|AND) (ot\.)?id = \$1/.test(sql)) return { rows: [TOUR] };
    if (/SELECT EXISTS/.test(sql)) return { rows: [{ has: false }] };
    return { rows: [] };
  });
}

const TOOLS: Array<[string, () => Promise<string>]> = [
  ['get_tour_availability', () => getTourAvailabilityForKuzmich({ tour: '46', date_from: '2027-07-10', days: '3' })],
  ['get_tour_details', () => getTourDetails('46')],
];

let spy: ReturnType<typeof vi.spyOn>;
beforeEach(() => { spy = vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { spy.mockRestore(); query.mockReset(); });

describe.each(TOOLS)('%s говорит, как подтвердится заявка', (_name, call) => {
  it('оператор в мессенджере, запись о датах есть', async () => {
    mockDb(ROW);
    const text = await call();
    expect(text).toContain(howConfirmedLine({ kind: 'operator', reach: 'channel', hasCalendar: true, datesConfirmedOn: '14.12.2026' }));
    expect(text).toContain('последний раз подтверждал 14.12.2026');
    // Адрес чата оператора агенту не уходит.
    expect(text).not.toContain('777000111');
  });

  it('мессенджера нет — заявку передаёт команда Ведара; записи о датах нет — так и сказано', async () => {
    mockDb({ ...ROW, max_chat_id: null, dates_confirmed_on: null });
    const text = await call();
    expect(text).toContain('заявку ему передаст команда Ведара');
    expect(text).toContain('не записано');
    expect(text).not.toContain('приходит ему в мессенджер');
  });

  it('база не ответила — «проверить не удалось», остальной ответ цел', async () => {
    mockDb(Object.assign(new Error('boom'), { code: '57014' }));
    const text = await call();
    expect(text).toContain(TOUR.title);
    expect(text).toContain('проверить не удалось');
    expect(text).not.toMatch(/Мессенджер он пока не подключил/);
    expect(spy.mock.calls.flat().join(' ')).toContain('57014');
  });
});

describe('одна строка о пути заявки на ответ', () => {
  // Живая проверка 22.12, тур ID46: рядом стояли «отправит ему заявку в
  // мессенджер, ответ — до 2 часов» и «мессенджер он пока не подключил».
  it('тур без расписания, оператор без мессенджера — мессенджер и срок не обещаны', async () => {
    mockDb({ ...ROW, max_chat_id: null, has_calendar: false, dates_confirmed_on: null });
    const text = await getTourAvailabilityForKuzmich({ tour: '46', date_from: '2027-07-10', days: '3' });
    expect(text).toContain('Мессенджер он пока не подключил');
    expect(text).not.toMatch(/заявку в мессенджер|до 2 часов/);
    expect(text).toContain('Не обещай, что место закреплено');
  });
});

describe('howConfirmedLine', () => {
  it('ни один исход не обещает мгновенного подтверждения и срока', () => {
    const all = [
      howConfirmedLine({ kind: 'unknown' }),
      ...(['channel', 'none'] as const).flatMap((reach) => [true, false].map((hasCalendar) =>
        howConfirmedLine({ kind: 'operator', reach, hasCalendar, datesConfirmedOn: null }))),
    ];
    for (const line of all) {
      expect(line).toContain('подтверждает сам оператор');
      expect(line).not.toMatch(/\d+\s*(час|мин|дн)/);
    }
  });

  it('мессенджер есть — приход заявки оговорён подтверждением контакта (ревью #4498)', () => {
    expect(howConfirmedLine({ kind: 'operator', reach: 'channel', hasCalendar: true, datesConfirmedOn: null }))
      .toMatch(/подтвердить контакт в боте — только после этого/);
  });

  it('ни расписания, ни мессенджера — запрос мест может не уйти: ни отказ, ни передачу командой не обещаем (ревью #4498)', () => {
    const line = howConfirmedLine({ kind: 'operator', reach: 'none', hasCalendar: false, datesConfirmedOn: null });
    expect(line).toContain('если create_trip_request ответит, что запрос мест не отправлен');
    expect(line).toContain('create_trip_request с selection');
    expect(line).not.toContain('заявку ему передаст команда');
  });

  it('у тура без календаря о свежести дат речи нет', () => {
    expect(howConfirmedLine({ kind: 'operator', reach: 'channel', hasCalendar: false, datesConfirmedOn: null }))
      .not.toMatch(/Даты этого тура|даты этого тура/);
  });
});
