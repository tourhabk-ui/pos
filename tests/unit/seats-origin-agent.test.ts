/**
 * Дата, где число мест назвал Ведар (метка 1543, план броней, пункт 0.8):
 * ИИ-агенту и Кузьмичу — пометка без числа и одно объяснение на ответ.
 *
 * Судит вызов инструментов на подложенных базе и движке занятости:
 * get_tour_availability (окно, пустое окно, группа больше мест). Каталог
 * get_tours — tests/unit/mcp-server-instructions.test.ts, сравнение —
 * compare-tours, заявка — mcp-big-group, сверка каналов — channel-parity;
 * настоящая база — сцена «число мест назвал Ведар» в public-tour-gate.pg.
 *
 * Блок «Свободные места» в промпте Кузьмича (lib/telegram/operator-availability)
 * пока называет число и на дате с меткой: файл в зоне §7 «Вход через
 * мессенджеры» (в нём же адрес вебхука Telegram), правка — отдельным PR по
 * слову владельца.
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
import { SEATS_BY_VEDAR, parseAvailabilityText } from '@/lib/quality/channel-parity';
import { VEDAR_SEATS_AGENT_NOTE, VEDAR_SEATS_NO_PEOPLE_NOTE, VEDAR_SEATS_SHORT_NOTE, VEDAR_SEATS_TAG, seatsForAgent } from '@/lib/tours/seats-origin';

const q = pool.query as unknown as ReturnType<typeof vi.fn>;
const TOUR = { id: 51, title: 'Лагуна: бухты', operator_id: 'op', base_price: 9000, price_unit: 'per_person', slug: 'laguna', multi_day_count: null, duration_hours: null };

const slotLine = (out: string, iso: string) => out.split('\n').find((l) => l.includes(`(${iso})`)) ?? '';
const notes = (out: string) => out.split('\n').filter((l) => l === VEDAR_SEATS_AGENT_NOTE).length;
const shortNotes = (out: string) => out.split('\n').filter((l) => l === VEDAR_SEATS_SHORT_NOTE).length;
const noPeopleNotes = (out: string) => out.split('\n').filter((l) => l === VEDAR_SEATS_NO_PEOPLE_NOTE).length;

describe('seatsForAgent: число или пометка', () => {
  it('метка — пометка без числа; нет метки или не прочитана — «свободно N»', () => {
    expect(seatsForAgent(8, true)).toBe(VEDAR_SEATS_TAG);
    expect(seatsForAgent(8, false)).toBe('свободно 8');
    expect(seatsForAgent(8, undefined)).toBe('свободно 8');
    expect(seatsForAgent(8, null)).toBe('свободно 8');
    expect(VEDAR_SEATS_TAG).not.toMatch(/\d/);
    expect(VEDAR_SEATS_AGENT_NOTE).not.toMatch(/\d/);
    expect(VEDAR_SEATS_SHORT_NOTE).not.toMatch(/\d/);
    expect(VEDAR_SEATS_NO_PEOPLE_NOTE).not.toMatch(/\d/);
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
    expect(shortNotes(out)).toBe(0);
    // Без числа людей: на дате с пометкой числа нет, а гейт заявки считает места им (ревью #4193).
    expect(noPeopleNotes(out)).toBe(1);
    expect(parseAvailabilityText(out)?.dates.map((d) => [d.date, d.free])).toEqual([
      ['2027-01-15', SEATS_BY_VEDAR], ['2027-01-16', 3], ['2027-01-17', SEATS_BY_VEDAR],
    ]);
  });

  it('число людей не распознано — ответ без группы: строка «спроси с параметром people» есть', async () => {
    q.mockResolvedValueOnce({ rows: [TOUR] });
    availability.mockResolvedValueOnce([{ date: '2027-01-15', remaining: 3, vedarSeats: true }]);
    const out = await getTourAvailabilityForKuzmich({ tour: '51', date_from: '2027-01-15', days: '3', people: 'много' });
    expect(out).toContain('Число людей «много» не распознано');
    expect(notes(out)).toBe(1);
    expect(noPeopleNotes(out)).toBe(1);
    expect(shortNotes(out)).toBe(0);
  });

  it('без метки объяснения нет и строки прежние', async () => {
    q.mockResolvedValueOnce({ rows: [TOUR] });
    availability.mockResolvedValueOnce([{ date: '2027-01-15', remaining: 8, vedarSeats: false }]);
    const out = await getTourAvailabilityForKuzmich({ tour: '51', date_from: '2027-01-15', days: '3' });
    expect(slotLine(out, '2027-01-15')).toContain('свободно 8');
    expect(out).not.toContain(VEDAR_SEATS_TAG);
    expect(notes(out)).toBe(0);
    // Число на дате видно — о группе агент судит сам.
    expect(noPeopleNotes(out)).toBe(0);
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
    expect(noPeopleNotes(out)).toBe(1);
    // Сверка каналов читает пустое окно как «мест нет», без дат.
    expect(parseAvailabilityText(out)).toMatchObject({ dates: [], none_free: true });
  });

  it('группа больше мест: ближайшая дата на всех с меткой — пометка, а не «свободно N»', async () => {
    // Тур с календарём и пределом группы, группа в него входит: гейт заявку на 15.01 отклонит.
    q.mockImplementation(async (sql: string) => (
      /ta_sched/.test(sql) ? { rows: [{ has: true }] }
        : /group_size_unlimited/.test(sql) ? { rows: [{ max_participants: 12, group_size_unlimited: false, activity_type: 'boat' }] }
          : { rows: [TOUR] }));
    availability.mockResolvedValueOnce([
      { date: '2027-01-15', remaining: 2 },
      { date: '2027-01-16', remaining: 8, vedarSeats: true },
    ]);
    honest.mockResolvedValue({ total: 36000 });
    const out = await getTourAvailabilityForKuzmich({ tour: '51', date_from: '2027-01-15', days: '2', people: '4' });
    // «Хватит мест» — обещание; на дате с меткой — «дата для заявки».
    expect(out).toContain(`Ближайшая дата для заявки на 4 чел. — 16.01.2027, ${VEDAR_SEATS_TAG}.`);
    expect(out).not.toContain('хватит мест на 4 чел., — 16.01');
    expect(slotLine(out, '2027-01-15')).toMatch(/свободно 2, .*; на 4 чел\. мест не хватит$/);
    expect(out).not.toMatch(/свободно 8/);
    expect(notes(out)).toBe(1);
    // Не хватает мест на дате без пометки — второй строки объяснения нет.
    expect(shortNotes(out)).toBe(0);
    expect(noPeopleNotes(out)).toBe(0);
  });

  it('группа больше мест на дате с пометкой: «заявку отправить можно» на неё не распространяется (ревью #4193)', async () => {
    // Тур с пределом группы, группа в него входит: гейт заявку отклонит (shortDateOutcome).
    q.mockImplementation(async (sql: string) => (
      /ta_sched/.test(sql) ? { rows: [{ has: true }] }
        : /group_size_unlimited/.test(sql) ? { rows: [{ max_participants: 12, group_size_unlimited: false, activity_type: 'boat' }] }
          : { rows: [TOUR] }));
    availability.mockResolvedValueOnce([
      { date: '2027-01-15', remaining: 3, vedarSeats: true },
      { date: '2027-01-16', remaining: 8, vedarSeats: true },
    ]);
    honest.mockResolvedValue({ total: 36000 });
    const out = await getTourAvailabilityForKuzmich({ tour: '51', date_from: '2027-01-15', days: '2', people: '4' });
    const shortLine = slotLine(out, '2027-01-15');
    expect(shortLine.startsWith(`- 15.01 (2027-01-15): ${VEDAR_SEATS_TAG}, `)).toBe(true);
    expect(shortLine.endsWith('; на 4 чел. мест не хватит')).toBe(true);
    expect(notes(out)).toBe(1);
    expect(shortNotes(out)).toBe(1);
    expect(noPeopleNotes(out)).toBe(0);
    // Строка группы узнаёт дату по словам строки, а не по «свободно N»: числа на дате с пометкой нет.
    expect(out).toContain('На даты, где сказано «на 4 чел. мест не хватит», не называй итог и не отправляй заявку на всю группу.');
    expect(out).not.toMatch(/свободно [38]|свободно меньше/);
    expect(parseAvailabilityText(out)?.dates.map((d) => [d.date, d.free])).toEqual([
      ['2027-01-15', SEATS_BY_VEDAR], ['2027-01-16', SEATS_BY_VEDAR],
    ]);
  });

  it('дата с пометкой, тур без предела группы: гейт отправит группу запросом — строки «не отправляй» нет', async () => {
    q.mockImplementation(async (sql: string) => (
      /ta_sched/.test(sql) ? { rows: [{ has: true }] }
        : /group_size_unlimited/.test(sql) ? { rows: [{ max_participants: 12, group_size_unlimited: true, activity_type: 'boat' }] }
          : { rows: [TOUR] }));
    availability.mockResolvedValueOnce([{ date: '2027-01-15', remaining: 3, vedarSeats: true }]);
    const out = await getTourAvailabilityForKuzmich({ tour: '51', date_from: '2027-01-15', days: '2', people: '4' });
    expect(slotLine(out, '2027-01-15')).toMatch(new RegExp(`^- 15\\.01 \\(2027-01-15\\): ${VEDAR_SEATS_TAG}, .*мест по календарю не хватит, но из-за мест заявку на всю группу не отклонят: оператору она уходит запросом$`));
    expect(notes(out)).toBe(1);
    expect(shortNotes(out)).toBe(0);
    expect(out).not.toMatch(/не отправляй|свободно 3/);
  });

  it('пустое окно с группой: даты до и после окна с меткой — «дата для заявки», без «хватит мест»', async () => {
    q.mockImplementation(async (sql: string) => (/ta_sched/.test(sql) ? { rows: [{ has: true }] } : { rows: [TOUR] }));
    availability
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ date: '2026-12-20', remaining: 6, vedarSeats: true }])
      .mockResolvedValueOnce([{ date: '2027-02-10', remaining: 6, vedarSeats: true }]);
    const out = await getTourAvailabilityForKuzmich({ tour: '51', date_from: '2027-01-15', days: '3', people: '4' });
    expect(out).toContain(`Раньше этого окна есть дата для заявки на 4 чел. — 20.12, ${VEDAR_SEATS_TAG};`);
    expect(out).toContain(`Ближайшая дата после этого окна для заявки на 4 чел. — 10.02.2027, ${VEDAR_SEATS_TAG};`);
    expect(out).not.toMatch(/хватит мест|свободно 6/);
    expect(notes(out)).toBe(1);
    expect(noPeopleNotes(out)).toBe(0);
  });

  it('пустое окно с группой без метки — прежние слова «где хватит мест»', async () => {
    q.mockImplementation(async (sql: string) => (/ta_sched/.test(sql) ? { rows: [{ has: true }] } : { rows: [TOUR] }));
    availability
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ date: '2026-12-20', remaining: 6 }])
      .mockResolvedValueOnce([{ date: '2027-02-10', remaining: 6 }]);
    const out = await getTourAvailabilityForKuzmich({ tour: '51', date_from: '2027-01-15', days: '3', people: '4' });
    expect(out).toContain('Раньше этого окна есть дата, где хватит мест на 4 чел., — 20.12, свободно 6;');
    expect(out).toContain('Ближайшая дата после этого окна, где хватит мест на 4 чел., — 10.02.2027, свободно 6;');
    expect(notes(out)).toBe(0);
  });

  it('группа больше мест во всём окне: дата после окна с меткой — «дата для заявки»', async () => {
    // Расписание у тура есть: иначе гейт отправил бы группу запросом (shortDateOutcome).
    q.mockImplementation(async (sql: string) => (/ta_sched/.test(sql) ? { rows: [{ has: true }] } : { rows: [TOUR] }));
    availability
      .mockResolvedValueOnce([{ date: '2027-01-15', remaining: 2 }])
      .mockResolvedValueOnce([{ date: '2027-03-01', remaining: 6, vedarSeats: true }]);
    honest.mockResolvedValue({ total: 36000 });
    const out = await getTourAvailabilityForKuzmich({ tour: '51', date_from: '2027-01-15', days: '2', people: '4' });
    expect(out).toContain(`В этом окне такой даты нет; ближайшая дата после окна для заявки на 4 чел. — 01.03.2027, ${VEDAR_SEATS_TAG};`);
    expect(out).not.toContain('свободно 6');
    expect(notes(out)).toBe(1);
  });
});
