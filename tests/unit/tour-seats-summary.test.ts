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
type AnyDayState = import('@/lib/operators/tour-seats-summary').AnyDayState;
const { ANY_DATE_LINE, acceptsAnyDate, pastSeasonNote } = await import('@/lib/tours/request-window');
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
      upcomingBookings: 3, scheduleKind: 'departures', anyDay: null, openDates: 2, freeDates: 1, vedarDates: 1, closedDates: 2,
      next: { date: '2027-07-05', free: 4, slots: 9, vedar: true },
    });
    expect(parseTourSeats({})).toEqual({
      upcomingBookings: 0, scheduleKind: null, anyDay: null, openDates: 0, freeDates: 0, vedarDates: 0, closedDates: 0, next: null,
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
    }).anyDay;
    expect(anyDay({ ts_duration_hours: 8 })).toEqual({ kind: 'window', from: '2027-07-10', to: '2027-09-30' });
    expect(anyDay({ ts_multi_day_count: '5' })).toEqual({ kind: 'window', from: '2027-07-10', to: '2027-09-26' });
    expect(anyDay({ ts_season_start: null })).toEqual({ kind: 'season_not_recorded' });
    expect(anyDay({ ts_today: '2027-10-01' })).toEqual({ kind: 'season_over', seasonEnd: '2027-09-30' });
    expect(anyDay({ ts_season_end: '2027-06-02', ts_multi_day_count: 5 })).toEqual({ kind: 'season_shorter_than_tour' });
    // Тур по своим датам и «не указано» окна не получают.
    expect(parseTourSeats({ ts_schedule_kind: 'departures', ts_season_start: '2027-06-01', ts_season_end: '2027-09-30' }).anyDay).toBeNull();
    expect(parseTourSeats({ ts_schedule_kind: 'что-то', ts_season_start: '2027-06-01', ts_season_end: '2027-09-30' })).toMatchObject({ scheduleKind: null, anyDay: null });
  });

  it('сезон ещё идёт, а поездка до его конца не успевает — не «сезон кончился» (как у витрины)', () => {
    const row = { ts_schedule_kind: 'any_day', ts_season_start: '2026-06-01', ts_season_end: '2026-12-12', ts_today: '2026-12-10', ts_multi_day_count: 5 };
    expect(parseTourSeats(row).anyDay).toEqual({ kind: 'trip_no_longer_fits', seasonEnd: '2026-12-12' });
    // Витрина различает те же два случая.
    expect(pastSeasonNote({ season_start: '2026-06-01', season_end: '2026-12-12', multi_day_count: 5 }, '2026-12-10')).toMatch(/поездка уже не успевает/);
    // Последний день сезона — ещё не «кончился».
    expect(parseTourSeats({ ...row, ts_today: '2026-12-12' }).anyDay).toEqual({ kind: 'trip_no_longer_fits', seasonEnd: '2026-12-12' });
    expect(parseTourSeats({ ...row, ts_today: '2026-12-13' }).anyDay).toEqual({ kind: 'season_over', seasonEnd: '2026-12-12' });
  });
});

describe('строка тура', () => {
  const seats = (
    next: Partial<{ free: number; slots: number | null; vedar: boolean }> | null, openDates = 3, freeDates = 2,
    extra: Partial<TourSeats> = {},
  ): TourSeats => ({
    upcomingBookings: 0, scheduleKind: null, anyDay: null, openDates, freeDates, vedarDates: 0, closedDates: 0,
    next: next ? { date: '2027-07-05', free: 4, slots: 9, vedar: false, ...next } : null,
    ...extra,
  });
  const season = { kind: 'window', from: '2027-06-10', to: '2027-09-26' } as const;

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
    const line = tourSeatsLine(seats(null, 0, 0, { scheduleKind: 'any_day', anyDay: season }));
    expect(line).toEqual({ text: 'в любой день сезона, выезд с 10.06.2027 по 26.09.2027', vedarShown: false });
  });

  it('«в любой день сезона» со строками — закрытые дни и строки-исключения с местами; пометка Ведара у общего числа', () => {
    const line = tourSeatsLine(seats({ vedar: true }, 1, 1, { scheduleKind: 'any_day', anyDay: season, closedDates: 2 }));
    expect(line.text).toBe('в любой день сезона, выезд с 10.06.2027 по 26.09.2027; закрыто дней впереди: 2; '
      + 'дней с записанным числом мест: 1, ближайший 05.07 (свободно 4, всего мест 9 — число назвал Ведар)');
    expect(line.vedarShown).toBe(true);
    expect(line.text).not.toMatch(/других открытых дат нет|открытых дат впереди нет/);
  });

  it('«в любой день сезона» без окна — почему окна нет и что на деле видит турист', () => {
    const line = (anyDay: AnyDayState) => tourSeatsLine(seats(null, 0, 0, { scheduleKind: 'any_day', anyDay })).text;
    const seen = 'туристы видят «Любая дата — места подтвердит оператор» и оставляют заявку на любой незакрытый день';
    expect(line({ kind: 'season_not_recorded' }))
      .toBe(`в любой день сезона, но сезон не записан — ${seen}; чтобы заявки шли только в сезон, начало и конец сезона ставятся в карточке тура`);
    expect(line({ kind: 'season_over', seasonEnd: '2026-11-10' }))
      .toBe(`в любой день сезона, но записанный сезон кончился 10.11.2026 — ${seen}; новый сезон ставится в карточке тура`);
    expect(line({ kind: 'trip_no_longer_fits', seasonEnd: '2026-12-12' }))
      .toBe(`в любой день сезона, но до конца сезона (12.12.2026) поездка уже не успевает — ${seen}; новый сезон ставится в карточке тура`);
    expect(line({ kind: 'season_shorter_than_tour' }))
      .toBe(`в любой день сезона, но сезон короче самого тура — ${seen}; сезон и длительность правятся в карточке тура`);
  });

  it('что строка обещает о туристе, то и делает витрина: тур без окна сезона принимает любую дату', () => {
    // Те же записанные данные тура — в строку оператору и в правило витрины.
    const cases = [
      { season_start: null, season_end: null, multi_day_count: null, today: '2026-12-10' },
      { season_start: '2026-05-24', season_end: '2026-11-10', multi_day_count: null, today: '2026-12-10' },
      { season_start: '2026-06-01', season_end: '2026-12-12', multi_day_count: 5, today: '2026-12-10' },
      { season_start: '2027-06-01', season_end: '2027-06-02', multi_day_count: 5, today: '2026-12-10' },
    ];
    for (const c of cases) {
      const s = parseTourSeats({
        ts_schedule_kind: 'any_day', ts_season_start: c.season_start, ts_season_end: c.season_end,
        ts_multi_day_count: c.multi_day_count, ts_today: c.today,
      });
      expect(s.anyDay?.kind).not.toBe('window');
      expect(tourSeatsLine(s).text).toContain(`«${ANY_DATE_LINE}»`);
      // Тур «в любой день сезона» календаря не ведёт (keepsScheduleSql), и витрина берёт любую дату.
      expect(acceptsAnyDate({ ...c, keeps_schedule: false }, c.today)).toBe(true);
    }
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

  it('тур «в любой день сезона» — окно или почему его нет и что турист может; правило объясняет каждое поле', async () => {
    const anyDay = { ts_schedule_kind: 'any_day', ts_season_start: '2027-06-01', ts_season_end: '2027-09-30', ts_today: '2027-07-10', ts_duration_hours: 8 };
    const extra = { is_published: true, activity_type: 'hiking', duration_hours: 8 };
    query.mockResolvedValueOnce({ rows: [
      { ...row('Тур 1', anyDay), ...extra },
      { ...row('Тур 2', { ...anyDay, ts_today: '2027-10-01' }), ...extra },
      { ...row('Тур 3', { ts_schedule_kind: 'departures' }), ...extra },
      { ...row('Тур 4', { ...anyDay, ts_today: '2027-09-28', ts_duration_hours: null, ts_multi_day_count: 5 }), ...extra },
      { ...row('Тур 5', { ...anyDay, ts_season_end: null }), ...extra },
    ] });
    const out = JSON.parse(await tool().execute({})) as { tours: Array<Record<string, unknown>> };
    expect(out.tours[0]).toMatchObject({ schedule_kind: 'any_day', any_day_window: { from: '2027-07-10', to: '2027-09-30' } });
    expect(out.tours[0]).not.toHaveProperty('any_day_no_window');
    expect(out.tours[0]).not.toHaveProperty('accepts_any_date');
    expect(out.tours[1]).toMatchObject({ schedule_kind: 'any_day', any_day_no_window: 'season_over', accepts_any_date: true, season_end: '2027-09-30' });
    expect(out.tours[1]).not.toHaveProperty('any_day_window');
    expect(out.tours[2]).toMatchObject({ schedule_kind: 'departures' });
    for (const f of ['any_day_window', 'any_day_no_window', 'accepts_any_date', 'season_end']) expect(out.tours[2]).not.toHaveProperty(f);
    expect(out.tours[3]).toMatchObject({ any_day_no_window: 'trip_no_longer_fits', accepts_any_date: true, season_end: '2027-09-30' });
    expect(out.tours[4]).toMatchObject({ any_day_no_window: 'season_not_recorded', accepts_any_date: true });
    expect(out.tours[4]).not.toHaveProperty('season_end');
    for (const field of ['any_day_window', 'any_day_no_window', 'accepts_any_date', 'season_end', 'season_not_recorded', 'season_over',
      'trip_no_longer_fits', 'season_shorter_than_tour', 'upcoming_bookings', ANY_DATE_LINE]) {
      expect(MY_TOURS_SEATS_RULE).toContain(field);
    }
    expect(MY_TOURS_SEATS_RULE).not.toMatch(/туристы «любой день» не видят/);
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
