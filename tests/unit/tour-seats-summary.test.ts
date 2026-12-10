/**
 * Места по турам оператора одной строкой (план броней, пункт 0.8):
 * сводка туров помощника кабинета и инструмент помощника `my_tours`.
 *
 * Запросы проверяет сцена «туры помощника кабинета и my_tours» в
 * tests/integration/tour-dates-open.pg.test.ts на настоящей базе. Здесь —
 * слова вызовом: разбор строки драйвера, строка тура, пометка Ведара у
 * общего числа мест и одно объяснение, тур «в любой день сезона» — окном
 * сезона, лишние туры названы числом, отказ чтения — словами о сбое, а не
 * «туров нет».
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const operatorAccess = vi.fn();
const query = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => query(...a), connect: vi.fn() } }));
vi.mock('@/lib/operators/team-access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/operators/team-access')>()),
  operatorAccess: (...a: unknown[]) => operatorAccess(...a),
}));

const { parseTourSeats, tourSeatsLine } = await import('@/lib/operators/tour-seats-summary');
type TourSeats = import('@/lib/operators/tour-seats-summary').TourSeats;
const { OperatorAgency } = await import('@/lib/agents/agencies/operator-agency');
const { getOperatorTools, MY_TOURS_SEATS_RULE } = await import('@/lib/agents/sdk/operator-tools');
const { VEDAR_SEATS_OPERATOR_CHAT_NOTE } = await import('@/lib/tours/seats-origin');

const CABINET = '00000000-0000-4000-8000-0000000000c1';
const ctx = {
  user: { userId: '00000000-0000-4000-8000-0000000000a1', role: 'operator' },
  task: {},
  platform: { routesCount: 0, activeOperators: 0, toursCount: 0 },
  execution: { agentName: 't', startedAt: new Date() },
} as unknown as Parameters<InstanceType<typeof OperatorAgency>['getToursSummary']>[0];

const row = (title: string, extra: Record<string, unknown> = {}) => ({
  id: title.length, title, base_price: 5000, tours_total: 2,
  upcoming_bookings: 0, open_dates: 0, free_dates: 0, vedar_dates: 0,
  next_date: null, next_free: null, next_slots: null, next_vedar: null,
  ...extra,
});

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  operatorAccess.mockReset();
  query.mockReset();
  operatorAccess.mockResolvedValue({ kind: 'owner', partnerId: CABINET });
  errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('разбор строки драйвера', () => {
  it('числа строками — числа; дата с временем — день; пустое — ноль, а не NaN', () => {
    expect(parseTourSeats({
      upcoming_bookings: '3', open_dates: '2', free_dates: '1', vedar_dates: '1', closed_dates: '2',
      next_date: '2027-07-05T00:00:00', next_free: '4', next_slots: '9', next_vedar: true, ts_schedule_kind: 'departures',
    })).toEqual({
      upcomingBookings: 3, scheduleKind: 'departures', anyDayWindow: null, openDates: 2, freeDates: 1, vedarDates: 1, closedDates: 2,
      next: { date: '2027-07-05', free: 4, slots: 9, vedar: true },
    });
    expect(parseTourSeats({})).toEqual({
      upcomingBookings: 0, scheduleKind: null, anyDayWindow: null, openDates: 0, freeDates: 0, vedarDates: 0, closedDates: 0, next: null,
    });
  });

  it('общее число не прочиталось — null, а не ноль; пометка — только при true', () => {
    const s = parseTourSeats({ open_dates: 1, next_date: '2027-07-05', next_free: 2, next_slots: null, next_vedar: null });
    expect(s.next).toEqual({ date: '2027-07-05', free: 2, slots: null, vedar: false });
  });

  it('дата не в виде дня — ближайшей даты нет', () => {
    expect(parseTourSeats({ open_dates: 1, next_date: 'завтра' }).next).toBeNull();
  });

  it('«в любой день сезона» — окно выезда тем же правилом, что у витрин: от сегодня по базе, последний выезд успевает в сезон', () => {
    const anyDay = (extra: Record<string, unknown>) => parseTourSeats({
      ts_schedule_kind: 'any_day', ts_season_start: '2027-06-01', ts_season_end: '2027-09-30', ts_today: '2027-07-10', ...extra,
    }).anyDayWindow;
    expect(anyDay({ ts_duration_hours: 8 })).toEqual({ kind: 'season', from: '2027-07-10', to: '2027-09-30', seasonStart: '2027-06-01', seasonEnd: '2027-09-30' });
    expect(anyDay({ ts_multi_day_count: '5' })).toMatchObject({ kind: 'season', to: '2027-09-26' });
    expect(anyDay({ ts_season_start: null })).toEqual({ kind: 'unbounded', why: 'not_recorded' });
    expect(anyDay({ ts_today: '2027-10-01' })).toEqual({ kind: 'unbounded', why: 'past' });
    expect(anyDay({ ts_season_end: '2027-06-02', ts_multi_day_count: 5 })).toEqual({ kind: 'unbounded', why: 'too_short' });
    // Тур по своим датам и «не указано» окна не получают.
    expect(parseTourSeats({ ts_schedule_kind: 'departures', ts_season_start: '2027-06-01', ts_season_end: '2027-09-30' }).anyDayWindow).toBeNull();
    expect(parseTourSeats({ ts_schedule_kind: 'что-то', ts_season_start: '2027-06-01', ts_season_end: '2027-09-30' })).toMatchObject({ scheduleKind: null, anyDayWindow: null });
  });
});

describe('строка тура', () => {
  const seats = (
    next: Partial<{ free: number; slots: number | null; vedar: boolean }> | null, openDates = 3, freeDates = 2,
    extra: Partial<TourSeats> = {},
  ): TourSeats => ({
    upcomingBookings: 0, scheduleKind: null, anyDayWindow: null, openDates, freeDates, vedarDates: 0, closedDates: 0,
    next: next ? { date: '2027-07-05', free: 4, slots: 9, vedar: false, ...next } : null,
    ...extra,
  });
  const season = { kind: 'season', from: '2027-06-10', to: '2027-09-26', seasonStart: '2027-06-01', seasonEnd: '2027-09-30' } as const;

  it('открытых дат нет — так и сказано, пометки нет', () => {
    expect(tourSeatsLine(seats(null, 0, 0))).toEqual({ text: 'открытых дат впереди нет', vedarShown: false });
  });

  it('дата оператора — свободные места без общего числа и пометки', () => {
    expect(tourSeatsLine(seats({}))).toEqual({
      text: 'ближайшая дата 05.07 (свободно 4); открыто дат: 3, со свободными местами: 2', vedarShown: false,
    });
  });

  it('дата Ведара — пометка у общего числа, а не у свободных', () => {
    const line = tourSeatsLine(seats({ vedar: true }));
    expect(line.text).toBe('ближайшая дата 05.07 (свободно 4, всего мест 9 — число назвал Ведар); открыто дат: 3, со свободными местами: 2');
    expect(line.vedarShown).toBe(true);
    expect(line.text).not.toMatch(/свободно 4 — число назвал Ведар/);
  });

  it('мест нет — «мест нет», а не «свободно 0»; общее число Ведара не прочиталось — словами', () => {
    expect(tourSeatsLine(seats({ free: 0, slots: null, vedar: true })).text)
      .toBe('ближайшая дата 05.07 (мест нет, общее число мест на дате назвал Ведар); открыто дат: 3, со свободными местами: 2');
  });

  it('одна открытая дата — «других открытых дат нет»', () => {
    expect(tourSeatsLine(seats({}, 1, 1)).text).toBe('ближайшая дата 05.07 (свободно 4); других открытых дат нет');
  });

  it('«в любой день сезона» без строк календаря — окно выезда, а не «открытых дат нет»', () => {
    const line = tourSeatsLine(seats(null, 0, 0, { scheduleKind: 'any_day', anyDayWindow: season }));
    expect(line).toEqual({ text: 'в любой день сезона, выезд с 10.06.2027 по 26.09.2027', vedarShown: false });
  });

  it('«в любой день сезона» со строками — закрытые дни и строки-исключения с местами; пометка Ведара у общего числа', () => {
    const line = tourSeatsLine(seats({ vedar: true }, 1, 1, { scheduleKind: 'any_day', anyDayWindow: season, closedDates: 2 }));
    expect(line.text).toBe('в любой день сезона, выезд с 10.06.2027 по 26.09.2027; закрыто дней впереди: 2; '
      + 'дней с записанным числом мест: 1, ближайший 05.07 (свободно 4, всего мест 9 — число назвал Ведар)');
    expect(line.vedarShown).toBe(true);
    expect(line.text).not.toMatch(/других открытых дат нет|открытых дат впереди нет/);
  });

  it('«в любой день сезона» без окна — почему туристы этого не видят', () => {
    const why = (w: 'not_recorded' | 'past' | 'too_short') =>
      tourSeatsLine(seats(null, 0, 0, { scheduleKind: 'any_day', anyDayWindow: { kind: 'unbounded', why: w } })).text;
    expect(why('not_recorded')).toBe('в любой день сезона, но сезон не записан — туристы этого не видят; начало и конец сезона ставятся в карточке тура');
    expect(why('past')).toBe('в любой день сезона, но сезон кончился — туристы этого не видят; новый сезон ставится в карточке тура');
    expect(why('too_short')).toBe('в любой день сезона, но сезон короче самого тура — туристы этого не видят');
  });

  it('закрытые дни у тура по своим датам в строку не идут: закрытая дата — не открытая', () => {
    expect(tourSeatsLine(seats({}, 3, 2, { scheduleKind: 'departures', closedDates: 4 })).text).not.toMatch(/закрыто/);
  });
});

describe('сводка туров помощника кабинета', () => {
  it('объяснение Ведара — одно под списком, сколько бы дат Ведара ни было; запрос — по кабинету', async () => {
    query.mockResolvedValueOnce({ rows: [
      row('Тур 1', { open_dates: 2, free_dates: 2, vedar_dates: 2, next_date: '2027-07-05', next_free: 4, next_slots: 9, next_vedar: true }),
      row('Тур 2', { open_dates: 1, free_dates: 1, vedar_dates: 1, next_date: '2027-07-06', next_free: 7, next_slots: 7, next_vedar: true }),
    ] });
    const res = await new OperatorAgency().getToursSummary(ctx);
    expect(query.mock.calls[0]![1]).toEqual([CABINET]);
    expect(res.response).toContain('ближайшая дата 05.07 (свободно 4, всего мест 9 — число назвал Ведар)');
    expect(res.response).toContain('ближайшая дата 06.07 (свободно 7, всего мест 7 — число назвал Ведар); других открытых дат нет');
    expect(res.response.split(VEDAR_SEATS_OPERATOR_CHAT_NOTE).length - 1).toBe(1);
    expect(res.response).not.toContain('Показаны');
  });

  it('дата Ведара не ближайшая — пометки в строке нет, и объяснения нет', async () => {
    query.mockResolvedValueOnce({ rows: [
      row('Тур 1', { open_dates: 2, free_dates: 2, vedar_dates: 1, next_date: '2027-07-05', next_free: 4, next_slots: 4, next_vedar: false }),
    ] });
    const res = await new OperatorAgency().getToursSummary(ctx);
    expect(res.response).not.toContain('число назвал Ведар');
    expect(res.response).not.toContain(VEDAR_SEATS_OPERATOR_CHAT_NOTE);
  });

  it('туров больше показанных — названо число, а не отрезано молча', async () => {
    query.mockResolvedValueOnce({ rows: [row('Тур 1', { tours_total: 14 }), row('Тур 2', { tours_total: '14' })] });
    const res = await new OperatorAgency().getToursSummary(ctx);
    expect(res.response).toContain('Показаны 2 из 14 туров по алфавиту — остальные в разделе «Туры».');
    expect(res.response).toContain('Тур 1 — от');
    expect(res.response).toContain('| открытых дат впереди нет');
  });

  it('туров нет — «не найдены»; чтение упало — сбой словами и SQLSTATE в лог, а не «туров нет»', async () => {
    query.mockResolvedValueOnce({ rows: [] });
    expect((await new OperatorAgency().getToursSummary(ctx)).response).toMatch(/Туры не найдены/);

    query.mockRejectedValueOnce(Object.assign(new Error('boom'), { code: '42703' }));
    const res = await new OperatorAgency().getToursSummary(ctx);
    expect(res.response).toBe('Туры сейчас не прочитались. Попробуйте ещё раз через минуту или откройте раздел «Туры».');
    expect(res.response).not.toMatch(/не найдены/);
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('сводка туров не прочиталась'), '42703');
  });
});

describe('my_tours помощника на сайте', () => {
  const tool = () => getOperatorTools(CABINET).find((t) => t.name === 'my_tours')!;

  it('места ближайшей даты отдельными полями, правило пересказа; объяснение Ведара — только когда есть его даты', async () => {
    query.mockResolvedValueOnce({ rows: [
      { ...row('Тур 1', { id: 101, upcoming_bookings: 3, open_dates: 3, free_dates: 2, vedar_dates: 1, next_date: '2027-07-05', next_free: 4, next_slots: 9, next_vedar: true }),
        is_published: true, activity_type: 'hiking', duration_hours: 8 },
    ] });
    const out = JSON.parse(await tool().execute({})) as Record<string, unknown> & { tours: Array<Record<string, unknown>> };
    expect(query.mock.calls[0]![1]).toEqual([CABINET]);
    expect(out.tours[0]).toEqual({
      id: 101, title: 'Тур 1', base_price: 5000, is_published: true, activity_type: 'hiking', duration_hours: 8,
      upcoming_bookings: 3, schedule_kind: null, open_dates_ahead: 3, dates_with_free_seats: 2, dates_total_seats_by_vedar: 1,
      closed_dates_ahead: 0, next_date: '2027-07-05', next_date_free_seats: 4, next_date_total_seats: 9, next_date_total_seats_by_vedar: true,
    });
    expect(out.seats_rule).toBe(MY_TOURS_SEATS_RULE);
    expect(out.vedar_seats_note).toBe(VEDAR_SEATS_OPERATOR_CHAT_NOTE);
    // Прежние поля с суммой мест по датам и счётом всех броней не возвращаются.
    expect(out.tours[0]).not.toHaveProperty('available_slots');
    expect(out.tours[0]).not.toHaveProperty('bookings_count');

    query.mockResolvedValueOnce({ rows: [row('Тур 2')] });
    const plain = JSON.parse(await tool().execute({})) as Record<string, unknown> & { tours: Array<Record<string, unknown>> };
    expect(plain).not.toHaveProperty('vedar_seats_note');
    expect(plain.tours[0]).toMatchObject({ next_date: null, next_date_free_seats: null, next_date_total_seats: null, next_date_total_seats_by_vedar: null });
  });

  it('тур «в любой день сезона» — окно или причина, почему его нет; правило объясняет оба поля', async () => {
    const anyDay = { ts_schedule_kind: 'any_day', ts_season_start: '2027-06-01', ts_season_end: '2027-09-30', ts_today: '2027-07-10', ts_duration_hours: 8 };
    query.mockResolvedValueOnce({ rows: [
      { ...row('Тур 1', anyDay), is_published: true, activity_type: 'hiking', duration_hours: 8 },
      { ...row('Тур 2', { ...anyDay, ts_today: '2027-10-01' }), is_published: true, activity_type: 'hiking', duration_hours: 8 },
      { ...row('Тур 3', { ts_schedule_kind: 'departures' }), is_published: true, activity_type: 'hiking', duration_hours: 8 },
    ] });
    const out = JSON.parse(await tool().execute({})) as { tours: Array<Record<string, unknown>> };
    expect(out.tours[0]).toMatchObject({ schedule_kind: 'any_day', any_day_window: { from: '2027-07-10', to: '2027-09-30' } });
    expect(out.tours[0]).not.toHaveProperty('any_day_not_open');
    expect(out.tours[1]).toMatchObject({ schedule_kind: 'any_day', any_day_not_open: 'season_over' });
    expect(out.tours[1]).not.toHaveProperty('any_day_window');
    expect(out.tours[2]).toMatchObject({ schedule_kind: 'departures' });
    expect(out.tours[2]).not.toHaveProperty('any_day_window');
    expect(out.tours[2]).not.toHaveProperty('any_day_not_open');
    for (const field of ['any_day_window', 'any_day_not_open', 'season_not_recorded', 'season_over', 'season_shorter_than_tour', 'upcoming_bookings']) {
      expect(MY_TOURS_SEATS_RULE).toContain(field);
    }
  });

  it('правило запрещает складывать места по датам и требует пометку Ведара', () => {
    expect(MY_TOURS_SEATS_RULE).toContain('Не складывай места по датам');
    expect(MY_TOURS_SEATS_RULE).toContain('число назвал Ведар');
  });

  it('чтение упало — ошибка словами о сбое и SQLSTATE в лог, а не пустой список', async () => {
    query.mockRejectedValueOnce(Object.assign(new Error('boom'), { code: '57014' }));
    const out = JSON.parse(await tool().execute({})) as { error?: string; tours?: unknown };
    expect(out.error).toMatch(/сбой чтения, а не «туров нет»/);
    expect(out.tours).toBeUndefined();
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('my_tours не прочитался'), '57014');
  });
});
