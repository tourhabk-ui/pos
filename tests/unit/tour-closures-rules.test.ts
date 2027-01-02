/** Календарь занятости (#5013): дни правила, слова, разбор «занят …» и строгий вход — без базы. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CLOSURE_MAX_TOURS, closedSummary, closureDatesWords, dayView, expandDates, isBusyCommand, parseBusyText, shortDates, type MonthData,
} from '@/lib/tours/closures/rules';
import { CalendarWrite } from '@/lib/tours/closures/schema';
import { closedTitle, conflictTitle, leftWords, reopenedWords, reopenLabel, requestLine } from '@/lib/tours/closures/views';
import { cabinetPayload, parseCabinetPress } from '@/lib/chat-cabinet/payload';
import { isWritePayload, unwrapPress } from '@/lib/chat-cabinet/signed-payload';

const TODAY = '2027-01-02'; // суббота
const PERIOD = { mode: 'period' as const, from: '2027-01-12', to: '2027-01-15', weekdays: [] };
const WEEKLY = { mode: 'weekly' as const, from: TODAY, to: '2027-01-31', weekdays: [6, 7] };

describe('дни правила', () => {
  it('день, период с обеими границами и повтор по дням недели', () => {
    expect(expandDates({ mode: 'day', from: '2027-01-09', to: '2027-01-09', weekdays: [] }, TODAY)).toEqual({ ok: true, dates: ['2027-01-09'] });
    expect(expandDates(PERIOD, TODAY)).toEqual({ ok: true, dates: ['2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15'] });
    const w = expandDates(WEEKLY, TODAY);
    expect(w.ok && w.dates).toEqual(['02', '03', '09', '10', '16', '17', '23', '24', '30', '31'].map((d) => `2027-01-${d}`));
  });

  it.each([
    ['прошлое', { ...PERIOD, from: '2027-01-01' }, /прошла/], ['обратный порядок', { ...PERIOD, to: '2027-01-11' }, /раньше первого/],
    ['нет такой даты', { ...PERIOD, to: '2027-02-30' }, /нет в календаре/], ['дальше года', { ...PERIOD, to: '2028-06-01' }, /дальше года/],
    ['повтор без дней', { ...WEEKLY, weekdays: [] }, /день недели/],
    ['в отрезке нет выбранных дней', { ...WEEKLY, from: '2027-01-04', to: '2027-01-08' }, /нет выбранных дней/],
  ])('%s — отказ словами', (_n, d, why) => {
    const r = expandDates(d, TODAY);
    expect(r.ok === false && r.why).toMatch(why);
  });
});

describe('текст «занят …»', () => {
  it.each([
    ['занят 9 января', 'day', '2027-01-09', '2027-01-09', []],
    ['Занята завтра', 'day', '2027-01-03', '2027-01-03', []],
    ['занят с 12 по 15 января', 'period', '2027-01-12', '2027-01-15', []],
    ['занят 12–15 января', 'period', '2027-01-12', '2027-01-15', []],
    ['занят с 30.12 по 02.01', 'period', '2027-12-30', '2028-01-02', []],
    ['занят по субботам до 28 февраля', 'weekly', TODAY, '2027-02-28', [6]],
    ['занят по выходным с 10 января', 'weekly', '2027-01-10', null, [6, 7]],
  ])('%s', (text, mode, from, to, weekdays) => {
    expect(isBusyCommand(text)).toBe(true);
    expect(parseBusyText(text, TODAY)).toMatchObject({ ok: true, value: { mode, from, to, weekdays } });
  });

  it('разговор — не команда', () => {
    for (const t of ['занят, отвечу позже', 'спасибо', 'день занят гостями', 'буду 9 января']) expect(isBusyCommand(t), t).toBe(false);
  });

  it('непонятное не угадывается', () => {
    for (const t of ['занят 9', 'занят 31 февраля', 'занят 9, 12 и 20 января']) expect(parseBusyText(t, TODAY).ok, t).toBe(false);
  });
});

describe('слова', () => {
  it('даты, причина, итог и открытие', () => {
    expect(closureDatesWords(PERIOD)).toBe('12–15 января');
    expect(closureDatesWords(WEEKLY)).toBe('по субботам и воскресеньям с 2 января по 31 января');
    expect(closedTitle(PERIOD, 'not_working')).toBe('12–15 января закрыты · «Не работаю»');
    expect(reopenLabel(PERIOD)).toBe('Открыть 12–15 января снова');
    expect(reopenedWords(PERIOD, ['2027-01-13'])).toMatch(/13 янв остаются закрытыми/);
    expect(shortDates(['2027-01-30', '2027-01-31', '2027-02-01', '2027-01-10'])).toBe('10 янв, 30 янв – 1 фев'.replace('10 янв,', '10,'));
    expect(conflictTitle([{ date: '2027-01-13' }, { date: '2027-01-13' }])).toBe('На 13 января уже есть заявки');
  });

  it('ждущие и подтверждённые заявки не смешиваются', () => {
    expect(leftWords([{ date: '2027-01-13', waiting: true }, { date: '2027-01-14', waiting: false }])).toBe('1 заявка на 13 января осталась у вас и ждёт ответа. Подтверждённые вами ранее: 1, они остаются в силе.');
    expect(leftWords([])).toBe('');
  });

  it('имя — только когда разрешено; начавшийся выезд и просьба о переносе не переносятся', () => {
    const a = { kind: 'booking', tourId: '7', tourTitle: 'Бухта', date: '2027-01-13', endDate: '2027-01-13', name: 'Вера', confirmed: true };
    expect(requestLine(a, TODAY, true).who).toBe('Вера');
    expect(requestLine(a, TODAY, false).who).toBe('Бронь');
    expect(requestLine({ ...a, date: '2027-01-01' }, TODAY, true).move).toBe(false);
    expect(requestLine({ ...a, kind: 'reschedule_request', confirmed: false }, TODAY, true)).toMatchObject({ move: false, waiting: true });
  });
});

describe('месяц', () => {
  const m: MonthData = {
    tours: [{ id: '1', title: 'Вулкан' }, { id: '2', title: 'Бухта' }],
    closed: [
      { date: '2027-01-09', by: 'partner', reason: 'no_seats', words: 'Нет мест', tours: 'all' },
      { date: '2027-01-10', by: 'partner', reason: 'weather', words: 'Погода', tours: ['1'] },
      { date: '2027-01-11', by: 'vedar', reason: null, words: 'закрыто Ведаром', tours: ['1', '2'] },
    ],
    requests: [{ date: '2027-01-10', tours: ['2'] }], warnings: [{ date: '2027-01-10', tours: ['1'] }],
  };
  it('состояние дня — по выбранным турам, словом, а не цветом', () => {
    expect(dayView(m, ['1', '2'], '2027-01-09')).toMatchObject({ state: 'closed', cell: '× нет мест' });
    expect(dayView(m, ['1', '2'], '2027-01-10')).toMatchObject({ state: 'part', cell: 'часть закрыта', requests: true, warning: true });
    expect(dayView(m, ['2'], '2027-01-10')).toMatchObject({ state: 'open', requests: true, warning: false });
    expect(dayView(m, ['1'], '2027-01-10')).toMatchObject({ state: 'closed', cell: '× погода' });
    expect(closedSummary(m, ['1', '2'], ['2027-01-09', '2027-01-10', '2027-01-11'])).toEqual(['9 янв — нет мест', '10 янв — погода («Вулкан»)', '11 янв — закрыто Ведаром']);
  });
});

describe('вход сервера строгий', () => {
  const ID = '11111111-1111-4111-8111-111111111111';
  const ok = { action: 'apply', role: 'guide', id: ID, reason: 'weather', seen: 'none', tours: ['7'], ...PERIOD };
  it('пропускает только названные поля', () => {
    expect(CalendarWrite.safeParse(ok).success).toBe(true);
    const bad: unknown[] = [
      { ...ok, partnerId: ID }, { ...ok, reason: 'ремонт' }, { ...ok, role: 'stay' }, { ...ok, seen: 'да' }, { ...ok, tours: [] }, { ...ok, tours: ['1;DROP'] },
      { ...ok, from: '2027-02-30' }, { ...ok, weekdays: [8] }, { ...ok, weekdays: [6, 6] }, { ...ok, id: 'x' },
      { ...ok, tours: Array.from({ length: CLOSURE_MAX_TOURS + 1 }, (_, i) => String(i + 1)) }, { action: 'reopen', role: 'guide', id: ID, force: true }, null, 'x',
    ];
    for (const b of bad) expect(CalendarWrite.safeParse(b).success, JSON.stringify(b)?.slice(0, 90)).toBe(false);
  });
  it('самый длинный список туров помещается в 2000 байт', () => {
    const body = { ...ok, tours: Array.from({ length: CLOSURE_MAX_TOURS }, (_, i) => String(123456789012 + i)), weekdays: [1, 2, 3, 4, 5, 6, 7] };
    expect(Buffer.byteLength(JSON.stringify(body))).toBeLessThanOrEqual(2000);
  });
});

describe('кнопки чата', () => {
  const ID = '11111111-1111-4111-8111-111111111111';
  const P = cabinetPayload;
  afterEach(() => { vi.unstubAllEnvs(); });
  it('каждая разбирается в своё нажатие; выбор записью не считается, закрытие и открытие — считаются', () => {
    const picks: Array<[string, object]> = [
      [P.closureNew(), { kind: 'closure_new' }], [P.closureList(), { kind: 'closure_list' }], [P.closureAll(ID), { kind: 'closure_all', id: ID }],
      [P.closureTours(ID, 2), { kind: 'closure_tours', id: ID, page: 2 }], [P.closureTour(ID, '987654321'), { kind: 'closure_tour', id: ID, tourId: '987654321' }],
      [P.closureMode(ID, 'weekly'), { kind: 'closure_mode', id: ID, mode: 'weekly' }], [P.closureDays(ID, 3), { kind: 'closure_days', id: ID, page: 3 }],
      [P.closureDay(ID, '2027-01-09'), { kind: 'closure_day', id: ID, date: '2027-01-09' }], [P.closureUntil(ID, '2027-02-28'), { kind: 'closure_until', id: ID, date: '2027-02-28' }],
      [P.closureWeekday(ID, 6), { kind: 'closure_weekday', id: ID, weekday: 6 }], [P.closureRequests(ID, 1), { kind: 'closure_requests', id: ID, page: 1 }],
      [P.closureCancel(ID), { kind: 'closure_cancel', id: ID }],
    ];
    for (const [raw, press] of picks) {
      expect(parseCabinetPress(raw), raw).toEqual(press);
      expect(isWritePayload(raw), raw).toBe(false);
      expect(Buffer.byteLength(raw)).toBeLessThanOrEqual(64);
    }
    vi.stubEnv('CALLBACK_SIGNING_SECRET', 'k'.repeat(32));
    for (const raw of [P.closureReason(ID, 'weather'), P.closureKeep(ID), P.closureMove(ID), P.closureReopen(ID)]) {
      expect(Buffer.byteLength(raw), raw).toBeLessThanOrEqual(64);
      const open = unwrapPress(raw);
      expect(open.ok && open.payload !== raw, raw).toBe(true);
      expect(unwrapPress(`${raw.slice(0, -1)}${raw.endsWith('A') ? 'B' : 'A'}`).ok, raw).toBe(false);
    }
    for (const bare of [`cb:cl:r:${ID}:p`, `cb:cl:k:${ID}`, `cb:cl:v:${ID}`, `cb:cl:o:${ID}`]) expect(isWritePayload(bare), bare).toBe(true);
  });
});
