/**
 * get_tour_availability с people: группа больше свободных мест (30.10).
 *
 * До этого строка даты звучала «свободно 2, …; итого за 4 чел.: 72 000 ₽» —
 * агент пересказывал сумму как готовую к заявке, а гейт create_booking_request
 * такую заявку отклоняет. Теперь на такой дате итог не называется, сказано
 * «мест не хватит», и названа ближайшая дата, где мест хватит на всех, — в
 * окне или после него тем же движком (fetchAvailabilityForTour).
 *
 * Судит вызов инструмента на подложенных базе, движке занятости и расчёте цены.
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
import { getTourAvailabilityForKuzmich, type AvailabilityCheck } from '@/lib/kuzmich/tour-availability-tool';
import { parseAvailabilityText } from '@/lib/quality/channel-parity';
import { HOW_CONFIRMED_SQL } from '@/lib/bookings/how-confirmed';

const q = pool.query as unknown as ReturnType<typeof vi.fn>;
const TOUR = { id: 37, title: 'Зимняя рыбалка', operator_id: 'op', base_price: 18000, price_unit: 'per_day_per_person', slug: 'zimnyaya', multi_day_count: null, duration_hours: null };

const slotLine = (out: string, iso: string) => out.split('\n').find((l) => l.includes(`(${iso})`)) ?? '';

/**
 * Тур с календарём и пределом группы 12: группа из 4 в предел входит, и гейт
 * заявки на дате, где мест меньше, её отклоняет (shortDateOutcome). Расписание
 * и потолок читаются настоящими запросами, а не падают: иначе тест шёл бы
 * путём «не прочиталось» (находка разбора #4193).
 */
const calendarTour = (row: Record<string, unknown> = TOUR) => q.mockImplementation(async (sql: string) => {
  if (/ta_sched/.test(sql)) return { rows: [{ has: true }] };
  if (/SELECT max_participants, group_size_unlimited, activity_type FROM operator_tours/.test(sql)) {
    return { rows: [{ max_participants: 12, group_size_unlimited: false, activity_type: 'fishing' }] };
  }
  if (/closed_by/.test(sql)) return { rows: [] };
  return { rows: [row] };
});

describe('get_tour_availability: группа больше свободных мест', () => {
  beforeEach(() => {
    q.mockReset(); availability.mockReset(); honest.mockReset();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-30T00:00:00Z'));
  });
  afterEach(() => { vi.useRealTimers(); });

  it('на дате «свободно 2» при 4 чел. итога нет, сказано «не хватит»; ближайшая дата в окне названа', async () => {
    calendarTour();
    availability.mockResolvedValueOnce([{ date: '2027-01-15', remaining: 2 }, { date: '2027-01-16', remaining: 6 }]);
    honest.mockResolvedValue({ total: 72000 });
    const out = await getTourAvailabilityForKuzmich({ tour: '37', date_from: '2027-01-15', days: '2', people: '4' });

    const short = slotLine(out, '2027-01-15');
    expect(short).toContain('свободно 2');
    expect(short).toContain('на 4 чел. мест не хватит');
    expect(short).not.toContain('итого');
    // Расчёт цены на короткую дату не зовётся вовсе — только на подходящую.
    expect(honest).toHaveBeenCalledTimes(1);
    expect(honest).toHaveBeenCalledWith(expect.objectContaining({ tourDate: '2027-01-16', participants: 4 }));
    expect(slotLine(out, '2027-01-16')).toContain('итого за 4 чел.: 72');

    expect(out).toContain('На даты, где сказано «на 4 чел. мест не хватит», не называй итог и не отправляй заявку на всю группу.');
    expect(out).toMatch(/Ближайшая дата, где хватит мест на 4 чел\., — 16\.01\.2027, свободно 6\./);
    // Окно не ищется второй раз: подходящая дата уже в нём.
    expect(availability).toHaveBeenCalledTimes(1);
    // Сверка каналов читает обе даты как даты окна — строка слота прежнего вида.
    expect(parseAvailabilityText(out)?.dates.map((d) => [d.date, d.free])).toEqual([['2027-01-15', 2], ['2027-01-16', 6]]);
  });

  it('в окне мест на группу нет нигде — ближайшая дата после окна тем же движком', async () => {
    calendarTour();
    availability
      .mockResolvedValueOnce([{ date: '2027-01-15', remaining: 2 }, { date: '2027-01-16', remaining: 3 }])
      .mockResolvedValueOnce([{ date: '2027-01-20', remaining: 3 }, { date: '2027-02-02', remaining: 8 }]);
    const out = await getTourAvailabilityForKuzmich({ tour: '37', date_from: '2027-01-15', days: '2', people: '4' });

    expect(honest).not.toHaveBeenCalled();
    expect(out).not.toContain('итого');
    expect(slotLine(out, '2027-01-15')).toContain('на 4 чел. мест не хватит');
    expect(slotLine(out, '2027-01-16')).toContain('на 4 чел. мест не хватит');
    // Поиск после окна — со следующего дня до горизонта в год.
    expect(availability).toHaveBeenNthCalledWith(2, '37', '2027-01-17', '2027-10-30', expect.anything());
    expect(out).toMatch(/В этом окне такой даты нет; ближайшая дата после окна, где хватит мест на 4 чел\., — 02\.02\.2027, свободно 8; её покажет get_tour_availability с date_from=2027-02-02\./);
    // Дата после окна — не строкой слота: сверка каналов не примет её за дату окна.
    expect(parseAvailabilityText(out)?.dates.map((d) => d.date)).toEqual(['2027-01-15', '2027-01-16']);
  });

  it('после окна тоже нет — так и сказано; не смог проверить — не «нет»', async () => {
    calendarTour();
    availability.mockResolvedValueOnce([{ date: '2027-01-15', remaining: 2 }]).mockResolvedValueOnce([]);
    const none = await getTourAvailabilityForKuzmich({ tour: '37', date_from: '2027-01-15', days: '1', people: '4' });
    expect(none).toMatch(/даты, где хватит мест на 4 чел\., нет — предложи разделить группу или другой тур/);

    calendarTour();
    availability.mockResolvedValueOnce([{ date: '2027-01-15', remaining: 2 }]).mockRejectedValueOnce(Object.assign(new Error('x'), { code: '57014' }));
    const failed = await getTourAvailabilityForKuzmich({ tour: '37', date_from: '2027-01-15', days: '1', people: '4' });
    expect(failed).toMatch(/проверить не смог — не говори, что её нет/);
    expect(failed).toContain('на 4 чел. мест не хватит');
  });

  const checkTourAvailability = async (args: Parameters<typeof getTourAvailabilityForKuzmich>[0]) => {
    const seen: AvailabilityCheck = { outcome: 'none' };
    return { text: await getTourAvailabilityForKuzmich(args, seen), outcome: seen.outcome };
  };
  it('исход проверки называет инструмент, а не слова ответа (#5032)', async () => {
    const ask = { tour: '37', date_from: '2027-01-15', days: '1', people: '4' };
    calendarTour();
    availability.mockResolvedValueOnce([{ date: '2027-01-15', remaining: 4 }]);
    honest.mockResolvedValueOnce({ total: 72000 });
    expect((await checkTourAvailability(ask)).outcome).toBe('checked');

    calendarTour();
    availability.mockRejectedValueOnce(Object.assign(new Error('x'), { code: '57014' }));
    const broken = await checkTourAvailability(ask);
    expect(broken.text).toContain('этим запросом не получены');
    expect(broken.outcome).toBe('failed');

    calendarTour();
    availability.mockResolvedValueOnce([{ date: '2027-01-15', remaining: 2 }]).mockRejectedValueOnce(Object.assign(new Error('x'), { code: '57014' }));
    const beyond = await checkTourAvailability(ask);
    // Дата, о которой спросили, прочитана; не вышло заглянуть дальше — это говорит сам ответ.
    expect(beyond.text).toContain('после этого окна проверить не смог');
    expect(beyond.outcome).toBe('checked');

    expect((await checkTourAvailability({ tour: ' ' })).outcome).toBe('none');
  });

  it('группа помещается везде — ответ прежний, без строки о нехватке и без лишнего поиска', async () => {
    calendarTour();
    availability.mockResolvedValueOnce([{ date: '2027-01-15', remaining: 4 }]);
    honest.mockResolvedValueOnce({ total: 72000 });
    const out = await getTourAvailabilityForKuzmich({ tour: '37', date_from: '2027-01-15', days: '1', people: '4' });
    expect(out).toContain('итого за 4 чел.: 72');
    expect(out).not.toMatch(/не хватит/);
    expect(availability).toHaveBeenCalledTimes(1);
  });

  it('без people «не хватит» не говорится: группа неизвестна', async () => {
    calendarTour();
    availability.mockResolvedValueOnce([{ date: '2027-01-15', remaining: 1 }]);
    const out = await getTourAvailabilityForKuzmich({ tour: '37', date_from: '2027-01-15', days: '1' });
    expect(out).toContain('свободно 1');
    expect(out).not.toMatch(/не хватит/);
  });

  it('у тура без цены нехватка мест всё равно названа', async () => {
    calendarTour({ ...TOUR, base_price: null });
    availability.mockResolvedValueOnce([{ date: '2027-01-15', remaining: 2 }, { date: '2027-01-16', remaining: 5 }]);
    const out = await getTourAvailabilityForKuzmich({ tour: '37', date_from: '2027-01-15', days: '2', people: '4' });
    expect(slotLine(out, '2027-01-15')).toContain('на 4 чел. мест не хватит');
    expect(slotLine(out, '2027-01-16')).not.toMatch(/не хватит|итого/);
    expect(honest).not.toHaveBeenCalled();
  });
});

/**
 * Что говорит ответ на дате, где мест меньше, чем людей, — тем же правилом,
 * что гейт create_booking_request (shortDateOutcome, ревью #4193). Гейт
 * отправляет такую группу оператору запросом, если тур не ограничивает
 * группу, группа больше потолка тура или у тура нет календаря («в любой день
 * сезона»); тогда «не отправляй» и «разделить группу» — неправда. Сверку
 * правила с самим гейтом держит tests/unit/mcp-big-group.test.ts.
 */
describe('get_tour_availability: исход гейта на дате, где мест не хватит', () => {
  const REQUEST_TAIL = 'из-за мест заявку на всю группу не отклонят: оператору она уходит запросом';
  const DONT_SEND = 'не отправляй заявку на всю группу';
  type Db = { keeps: boolean | 'fail'; facts?: Record<string, unknown> | 'fail' };
  const db = (o: Db) => q.mockImplementation(async (sql: string) => {
    if (/ta_sched/.test(sql)) {
      if (o.keeps === 'fail') throw Object.assign(new Error('расписание не прочитано'), { code: '57P01' });
      return { rows: [{ has: o.keeps }] };
    }
    if (/SELECT max_participants, group_size_unlimited, activity_type FROM operator_tours/.test(sql)) {
      if (o.facts === 'fail') throw Object.assign(new Error('группа не прочитана'), { code: '57P01' });
      return { rows: [o.facts ?? { max_participants: 12, group_size_unlimited: false, activity_type: 'fishing' }] };
    }
    if (/closed_by/.test(sql)) return { rows: [] };
    return { rows: [TOUR] };
  });
  const ask = () => getTourAvailabilityForKuzmich({ tour: '37', date_from: '2027-01-15', days: '2', people: '4' });

  beforeEach(() => {
    q.mockReset(); availability.mockReset(); honest.mockReset();
    honest.mockResolvedValue({ total: 72000 });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-30T00:00:00Z'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('тур без предела группы: дата «уйдёт запросом», «не отправляй» и поиска даты для группы нет', async () => {
    db({ keeps: true, facts: { max_participants: 12, group_size_unlimited: true, activity_type: 'fishing' } });
    availability.mockResolvedValueOnce([{ date: '2027-01-15', remaining: 2 }, { date: '2027-01-16', remaining: 3 }]);
    const out = await ask();
    expect(slotLine(out, '2027-01-15')).toMatch(new RegExp(`свободно 2, .*; на 4 чел\\. мест по календарю не хватит, но ${REQUEST_TAIL}$`));
    expect(out).toContain(`На даты, где сказано «${REQUEST_TAIL}», create_booking_request не откажет группе на 4 чел. из-за мест`);
    // Что заявка ушла, ответ не обещает: у гейта есть отказы не из-за мест (ревью #4193).
    expect(out).toContain('ушла ли заявка, скажет ответ create_booking_request');
    expect(out).not.toMatch(/оператор получит|уйдёт оператору/);
    expect(out).not.toContain(DONT_SEND);
    expect(out).not.toMatch(/итого за 4/);
    // Окно не ищется второй раз: отказа нет, и «ближайшая дата на всех» не нужна.
    expect(availability).toHaveBeenCalledTimes(1);
  });

  it('группа больше потолка тура: запрос, а не «разделить группу»', async () => {
    db({ keeps: true, facts: { max_participants: 3, group_size_unlimited: false, activity_type: 'fishing' } });
    availability.mockResolvedValueOnce([{ date: '2027-01-15', remaining: 3 }]);
    const out = await ask();
    expect(slotLine(out, '2027-01-15')).toContain(REQUEST_TAIL);
    expect(out).not.toContain(DONT_SEND);
    expect(out).not.toMatch(/разделить группу/);
  });

  it('тур «в любой день сезона» (календаря нет): запрос; потолок группы не читается', async () => {
    db({ keeps: false, facts: 'fail' });
    availability.mockResolvedValueOnce([{ date: '2027-01-15', remaining: 2 }]);
    const out = await ask();
    expect(slotLine(out, '2027-01-15')).toContain(REQUEST_TAIL);
    expect(out).not.toContain(DONT_SEND);
    expect(q.mock.calls.some(([sql]) => /group_size_unlimited/.test(String(sql)))).toBe(false);
  });

  it('тур «в любой день сезона», дата вне сезона: гейт её отклоняет — запроса не обещаем (Bugbot #4193)', async () => {
    const season = { season_start: '2027-06-01', season_end: '2027-09-30' };
    q.mockImplementation(async (sql: string) => {
      if (/ta_sched/.test(sql)) return { rows: [{ has: false }] };
      if (/closed_by/.test(sql)) return { rows: [] };
      return { rows: [{ ...TOUR, ...season }] };
    });
    availability.mockResolvedValueOnce([{ date: '2027-01-15', remaining: 2 }, { date: '2027-06-10', remaining: 2 }]).mockResolvedValue([]);
    const out = await getTourAvailabilityForKuzmich({ tour: '37', date_from: '2027-01-15', days: '31', people: '4' });
    expect(slotLine(out, '2027-01-15')).toMatch(/; на 4 чел\. мест не хватит$/);
    expect(out).toContain(DONT_SEND);
    // Дата внутри сезона того же тура — запросом, как у гейта.
    expect(slotLine(out, '2027-06-10')).toContain(REQUEST_TAIL);
  });

  it('тур с пределом, группа в потолок входит: прежний отказ «не отправляй»', async () => {
    db({ keeps: true });
    availability.mockResolvedValueOnce([{ date: '2027-01-15', remaining: 2 }, { date: '2027-01-16', remaining: 6 }]);
    const out = await ask();
    expect(slotLine(out, '2027-01-15')).toMatch(/; на 4 чел\. мест не хватит$/);
    expect(out).toContain(DONT_SEND);
    expect(out).not.toContain(REQUEST_TAIL);
  });

  it('расписание или потолок не прочитались — исход гейта на этот случай: отказ, а не запрос', async () => {
    for (const o of [{ keeps: 'fail' as const }, { keeps: true, facts: 'fail' as const }]) {
      q.mockReset(); availability.mockReset();
      db(o);
      availability.mockResolvedValueOnce([{ date: '2027-01-15', remaining: 2 }]).mockResolvedValue([]);
      const out = await ask();
      expect(out).toContain(DONT_SEND);
      expect(out).not.toContain(REQUEST_TAIL);
    }
  });

  it('пустое окно, тур без предела группы: заявка на дату окна уйдёт запросом, «другой тур» не советуется', async () => {
    db({ keeps: true, facts: { max_participants: 12, group_size_unlimited: true, activity_type: 'fishing' } });
    availability.mockResolvedValue([]);
    const out = await ask();
    expect(out).toContain('свободных мест с 15.01.2027 по 16.01.2027 нет');
    expect(out).toContain('Группе на 4 чел. create_booking_request не откажет из-за мест на дату этого окна: заявка идёт оператору запросом на всю группу');
    expect(out).toContain('Ушла ли заявка, скажет ответ create_booking_request.');
    // Расписание уже прочитано до пустого окна — второй раз не читается. Строка
    // «как подтвердится» (#4478) — свой один запрос с тем же правилом внутри.
    expect(q.mock.calls.filter(([sql]) => /ta_sched/.test(String(sql)) && sql !== HOW_CONFIRMED_SQL)).toHaveLength(1);
    expect(out).not.toMatch(/предложи другой тур/);
  });

  it('пустое окно, тур с пределом: прежние слова «предложи другой тур»', async () => {
    db({ keeps: true });
    availability.mockResolvedValue([]);
    const out = await ask();
    expect(out).not.toContain('не откажет из-за мест на дату этого окна');
    expect(out).toMatch(/предложи другой тур/);
  });
});
