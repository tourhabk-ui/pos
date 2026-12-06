/**
 * Дата, где число мест назвал Ведар (метка 1543, план броней, пункт 0.8):
 * ИИ-агенту и Кузьмичу — пометка без числа и одно объяснение на ответ.
 *
 * Судит вызов инструментов на подложенных базе и движке занятости:
 * get_tour_availability (окно, пустое окно, группа больше мест) и блок
 * «Свободные места» в промпте Кузьмича. Каталог get_tours —
 * tests/unit/mcp-server-instructions.test.ts, сравнение — compare-tours,
 * заявка — mcp-booking-vedar-seats, сверка каналов — channel-parity;
 * настоящая база — сцена «число мест назвал Ведар» в public-tour-gate.pg.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn() } }));
const availability = vi.fn();
vi.mock('@/lib/planner', () => ({
  createPlannerCache: () => ({}),
  fetchAvailabilityForTour: (...a: unknown[]) => availability(...a),
}));
const honest = vi.fn();
vi.mock('@/lib/tours/honest-price', () => ({ honestTourPrice: (...a: unknown[]) => honest(...a) }));

import { pool } from '@/lib/db-pool';
import { getTourAvailabilityForKuzmich } from '@/lib/kuzmich/tour-availability-tool';
import { searchOperatorAvailability } from '@/lib/telegram/operator-availability';
import { SEATS_BY_VEDAR, parseAvailabilityText } from '@/lib/quality/channel-parity';
import { VEDAR_SEATS_AGENT_NOTE, VEDAR_SEATS_TAG, seatsForAgent } from '@/lib/tours/seats-origin';

const q = pool.query as unknown as ReturnType<typeof vi.fn>;
const TOUR = { id: 51, title: 'Лагуна: бухты', operator_id: 'op', base_price: 9000, price_unit: 'per_person', slug: 'laguna', multi_day_count: null, duration_hours: null };

const slotLine = (out: string, iso: string) => out.split('\n').find((l) => l.includes(`(${iso})`)) ?? '';
const notes = (out: string) => out.split('\n').filter((l) => l === VEDAR_SEATS_AGENT_NOTE).length;

describe('seatsForAgent: число или пометка', () => {
  it('метка — пометка без числа; нет метки или не прочитана — «свободно N»', () => {
    expect(seatsForAgent(8, true)).toBe(VEDAR_SEATS_TAG);
    expect(seatsForAgent(8, false)).toBe('свободно 8');
    expect(seatsForAgent(8, undefined)).toBe('свободно 8');
    expect(seatsForAgent(8, null)).toBe('свободно 8');
    expect(VEDAR_SEATS_TAG).not.toMatch(/\d/);
    expect(VEDAR_SEATS_AGENT_NOTE).not.toMatch(/\d/);
  });
});

describe('get_tour_availability: дата с меткой', () => {
  beforeEach(() => {
    q.mockReset(); availability.mockReset(); honest.mockReset();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-06T00:00:00Z'));
  });
  afterEach(() => { vi.useRealTimers(); });

  it('строка даты с меткой — пометка без числа, без метки — «свободно N»; объяснение одно; сверка читает обе', async () => {
    q.mockResolvedValueOnce({ rows: [TOUR] });
    availability.mockResolvedValueOnce([
      { date: '2027-01-15', remaining: 8, vedarSeats: true },
      { date: '2027-01-16', remaining: 3 },
      { date: '2027-01-17', remaining: 8, vedarSeats: true },
    ]);
    const out = await getTourAvailabilityForKuzmich({ tour: '51', date_from: '2027-01-15', days: '3' });

    const marked = slotLine(out, '2027-01-15');
    expect(marked.startsWith(`- 15.01 (2027-01-15): ${VEDAR_SEATS_TAG}, 9`)).toBe(true);
    expect(marked.replace(/\(2027-01-15\)|15\.01/g, '')).not.toMatch(/\b8\b/);
    expect(slotLine(out, '2027-01-16')).toContain('свободно 3');
    expect(slotLine(out, '2027-01-17')).toContain(VEDAR_SEATS_TAG);
    expect(out).not.toMatch(/свободно 8/);
    expect(notes(out)).toBe(1);
    expect(parseAvailabilityText(out)?.dates.map((d) => [d.date, d.free])).toEqual([
      ['2027-01-15', SEATS_BY_VEDAR], ['2027-01-16', 3], ['2027-01-17', SEATS_BY_VEDAR],
    ]);
  });

  it('без метки объяснения нет и строки прежние', async () => {
    q.mockResolvedValueOnce({ rows: [TOUR] });
    availability.mockResolvedValueOnce([{ date: '2027-01-15', remaining: 8, vedarSeats: false }]);
    const out = await getTourAvailabilityForKuzmich({ tour: '51', date_from: '2027-01-15', days: '3' });
    expect(slotLine(out, '2027-01-15')).toContain('свободно 8');
    expect(out).not.toContain(VEDAR_SEATS_TAG);
    expect(notes(out)).toBe(0);
  });

  it('пустое окно: ближайшая дата после окна с меткой — пометка и объяснение, числа нет', async () => {
    q.mockImplementation(async (sql: string) => (/ta_sched/.test(sql) ? { rows: [{ has: true }] } : { rows: [TOUR] }));
    availability
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ date: '2027-02-10', remaining: 8, vedarSeats: true }]);
    const out = await getTourAvailabilityForKuzmich({ tour: '51', date_from: '2026-12-06', days: '3' });
    expect(out).toContain(`Ближайшая свободная дата после этого окна — 10.02.2027, ${VEDAR_SEATS_TAG}; её и следующие покажет`);
    expect(out).not.toMatch(/свободно 8/);
    expect(notes(out)).toBe(1);
    // Сверка каналов читает пустое окно как «мест нет», без дат.
    expect(parseAvailabilityText(out)).toMatchObject({ dates: [], none_free: true });
  });

  it('группа больше мест: ближайшая дата на всех с меткой — пометка, а не «свободно N»', async () => {
    q.mockResolvedValueOnce({ rows: [TOUR] });
    availability.mockResolvedValueOnce([
      { date: '2027-01-15', remaining: 2 },
      { date: '2027-01-16', remaining: 8, vedarSeats: true },
    ]);
    honest.mockResolvedValue({ total: 36000 });
    const out = await getTourAvailabilityForKuzmich({ tour: '51', date_from: '2027-01-15', days: '2', people: '4' });
    expect(out).toContain(`Ближайшая дата, где хватит мест на 4 чел., — 16.01.2027, ${VEDAR_SEATS_TAG}.`);
    expect(slotLine(out, '2027-01-15')).toMatch(/свободно 2, .*; на 4 чел\. мест не хватит$/);
    expect(out).not.toMatch(/свободно 8/);
    expect(notes(out)).toBe(1);
  });
});

describe('блок «Свободные места» в промпте Кузьмича', () => {
  beforeEach(() => { q.mockReset(); });

  it('дата с меткой — пометка и одно объяснение; без метки — число мест', async () => {
    q.mockResolvedValueOnce({
      rows: [
        { title: 'Бухты', date: '2026-12-10', available_slots: 8, company_name: 'Лагуна', vedar_seats: true },
        { title: 'Сплав', date: '2026-12-11', available_slots: 4, company_name: 'Река', vedar_seats: false },
      ],
    });
    const block = await searchOperatorAvailability('свободные места');
    expect(block.split('\n')).toEqual([
      '=== Свободные места (из базы) ===',
      `Бухты — 2026-12-10 — ${VEDAR_SEATS_TAG} (Лагуна)`,
      'Сплав — 2026-12-11 — 4 мест (Река)',
      VEDAR_SEATS_AGENT_NOTE,
    ]);
    const [sql] = q.mock.calls[0] as [string];
    expect(sql).toContain("(ta.slots_origin IS NOT DISTINCT FROM 'platform_capacity') AS vedar_seats");
  });

  it('меток нет — объяснения нет', async () => {
    q.mockResolvedValueOnce({ rows: [{ title: 'Сплав', date: '2026-12-11', available_slots: 4, company_name: 'Река', vedar_seats: false }] });
    const block = await searchOperatorAvailability('свободные места');
    expect(block).not.toContain(VEDAR_SEATS_AGENT_NOTE);
    expect(block).toContain('4 мест');
  });
});
