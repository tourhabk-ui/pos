/**
 * «Число мест назвал Ведар» — чаты оператора и гида (MAX, Telegram) и
 * помощник партнёра (метка 1543, план броней, пункт 0.8, сторона оператора).
 *
 * Оператору число не прячем: это места его тура. Но Ведар назвал ОБЩЕЕ число
 * мест на дате, а чат чаще показывает СВОБОДНЫЕ (общее за вычетом броней).
 * Поэтому пометка `VEDAR_SEATS_OPERATOR_TAG` стоит только у общего числа:
 * «свободно 5 (всего мест 7 — число назвал Ведар)», и ни разу — у свободных
 * (находка проверки 06.12: иначе оператор принял бы 5 за число Ведара и
 * вписал бы на сайте не то). Объяснение в чате —
 * `VEDAR_SEATS_OPERATOR_CHAT_NOTE`, одно на сообщение; оно называет кабинет на
 * сайте и не обещает, что чат открытую дату не переписывает (устаревшая
 * кнопка «Открыть» переписывает). На дате оператора — ни пометки, ни
 * объяснения. Семь мест — вызовом: карточка «Входящих», черновик ответа,
 * «Другая дата», отказ «Занять места», перенос даты туристом, расписание
 * помощнику партнёра, экран «Даты» тура. Что чтения отдают метку и общее
 * число с настоящей базы — сцена «чаты оператора» в
 * tests/integration/tour-dates-open.pg.test.ts.
 *
 * Исход «уже открыта» (фраза «открой …» открытую дату не переписывает):
 * превью и итог в чате продавца, превью и итог у администратора в MAX,
 * помощник кабинета на сайте и список «даты» администратора называют у даты
 * Ведара общее число с пометкой; объяснение одно на сообщение. Администратору
 * — свои слова (`VEDAR_SEATS_ADMIN_CHAT_NOTE`): «а не вы» ему неправда. Итог,
 * записанный до 06.12, поля `vedar` не знает: «не знаю» — без пометки. Что
 * исход несёт метку с настоящей базы, в том числе при гонке писателей, —
 * сцена «исход «уже открыта»» там же.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => query(...a) } }));
const avail = vi.fn();
vi.mock('@/lib/planner', async (orig) => ({
  ...(await orig<typeof import('@/lib/planner')>()),
  createPlannerCache: () => new Map(),
  fetchAvailabilityForTour: (...a: unknown[]) => avail(...a),
}));

import {
  VEDAR_SEATS_ADMIN_CHAT_NOTE, VEDAR_SEATS_OPERATOR_CHAT_NOTE, VEDAR_SEATS_OPERATOR_NOTE, VEDAR_SEATS_OPERATOR_TAG, vedarSeatsChatTag,
} from '@/lib/tours/seats-origin';
import type { DateOpenResult } from '@/lib/tours/availability-open';
import { MAX_MESSAGE_CHARS, outcomeText, proposalText, readStoredOutcome, type StoredOutcome } from '@/lib/operators/chat-dates/texts';
import { datesOutcomeText } from '@/lib/max/admin-dates';
import { ADMIN_MAX_MESSAGE_CHARS, readOpenDates } from '@/lib/max/admin-read';
import { addSlotsReport } from '@/lib/agents/agencies/operator-agency';
import { itemCardScreen, liveSeatsLine, type CabinetPartner } from '@/lib/chat-cabinet/screens';
import { forgetLiveSeats, liveFreeSeats, nextOpenDates, openDatesLine } from '@/lib/operators/live-seats';
import { operatorPredraft, predraftLines } from '@/lib/requests/operator-predraft';
import { holdPress } from '@/lib/operators/seat-holds';
import { operatorDateText } from '@/lib/requests/my-trip-date';
import { runMyToursSchedule } from '@/lib/kuzmich/operator-tours-tool';
import { datesScreen } from '@/lib/guides/tour-edit/screens';
import type { ChatTour, TourDay } from '@/lib/guides/tour-edit/store';
import type { InboxItem } from '@/lib/crm/inbox';

const count = (text: string, part: string) => text.split(part).length - 1;

/**
 * Пометка в тексте стоит только у общего числа мест: каждое её вхождение вне
 * объяснения и вне кавычек «…» идёт сразу после «всего мест N — ». Пометок
 * должно быть `n`.
 */
function tagsOnTotal(text: string, n: number, note: string = VEDAR_SEATS_OPERATOR_CHAT_NOTE): void {
  const rest = text.split(note).join('').split(`«${VEDAR_SEATS_OPERATOR_TAG}»`).join('');
  const before = rest.split(VEDAR_SEATS_OPERATOR_TAG).slice(0, -1);
  expect(before).toHaveLength(n);
  for (const b of before) expect(b).toMatch(/всего мест \d+ — $/);
}

beforeEach(() => {
  query.mockReset();
  avail.mockReset();
  forgetLiveSeats();
});

describe('слова в чате', () => {
  it('объяснение говорит об общем числе мест, называет кабинет на сайте и не обещает, что чат дату не перепишет', () => {
    const n = VEDAR_SEATS_OPERATOR_CHAT_NOTE;
    expect(n).toContain(`«${VEDAR_SEATS_OPERATOR_TAG}»`);
    expect(n).toMatch(/^Всего мест на дате с пометкой «число назвал Ведар» поставил Ведар по вместимости тура, а не вы; /);
    expect(n).toMatch(/свободные места считаются от этого числа\./);
    // Обещание — с условием: число меньше записанного сайт не пишет (сцена на настоящей базе).
    expect(n).toMatch(/откройте её заново с верным общим числом мест в расписании тура в кабинете на сайте: если записано не больше этого числа, места перепишутся, и пометка снимется\./);
    expect(VEDAR_SEATS_OPERATOR_NOTE).toMatch(/откройте её заново с верным числом в расписании тура: если записано не больше этого числа, места перепишутся, и пометка снимется\./);
    expect(n).toMatch(/То же число пометку не снимает\.$/);
    // Устаревшая кнопка «Открыть» переписывает открытую дату — обещания про чат нет.
    expect(n).not.toMatch(/чат/i);
    // Слова кабинета на сайте — другие: в чате они звали бы на экран «Даты».
    expect(n).not.toBe(VEDAR_SEATS_OPERATOR_NOTE);
    // Ни разметки, ни символов, которые чат прочтёт как HTML.
    expect(n).not.toMatch(/[<>&]/);
  });

  it('пометка рядом со свободными называет общее число; нет числа — говорит о нём словами', () => {
    expect(vedarSeatsChatTag(7)).toBe(`всего мест 7 — ${VEDAR_SEATS_OPERATOR_TAG}`);
    for (const none of [null, undefined, Number.NaN]) {
      const t = vedarSeatsChatTag(none);
      expect(t).toBe('общее число мест на дате назвал Ведар');
      expect(t).not.toMatch(/\d/);
    }
  });
});

describe('чтение мест чата (live-seats)', () => {
  it('метка и общее число из базы доходят до чтения; нет даты — null', async () => {
    query.mockResolvedValueOnce({ rows: [{ free: 6, vedar_seats: true, slots: 8 }] });
    expect(await liveFreeSeats(1, '2099-07-10', 0)).toEqual({ free: 6, vedar: true, slots: 8 });
    query.mockResolvedValueOnce({ rows: [{ free: 4, vedar_seats: false, slots: '4' }] });
    expect(await liveFreeSeats(2, '2099-07-10', 0)).toEqual({ free: 4, vedar: false, slots: 4 });
    query.mockResolvedValueOnce({ rows: [{ free: 4, vedar_seats: true, slots: null }] });
    expect(await liveFreeSeats(4, '2099-07-10', 0)).toEqual({ free: 4, vedar: true, slots: null });
    query.mockResolvedValueOnce({ rows: [{ free: null, vedar_seats: null, slots: null }] });
    expect(await liveFreeSeats(3, '2099-07-10', 0)).toBeNull();
    const [sql] = query.mock.calls[0] as [string];
    expect(sql).toMatch(/bool_or\(ta\.slots_origin IS NOT DISTINCT FROM 'platform_capacity'\) AS vedar_seats/);
    expect(sql).toMatch(/MAX\(ta\.available_slots\)::int AS slots/);
  });

  it('«Другая дата»: у даты Ведара рядом со свободными — общее число с пометкой; объяснение одно, после списка', async () => {
    query.mockResolvedValueOnce({ rows: [
      { d: '2099-07-10', free: 5, vedar_seats: true, slots: 7 },
      { d: '2099-07-11', free: 3, vedar_seats: false, slots: 4 },
      { d: '2099-07-12', free: 6, vedar_seats: true, slots: 7 },
    ] });
    const dates = await nextOpenDates('p1', '42');
    expect(dates).toEqual([
      { date: '2099-07-10', free: 5, vedar: true, slots: 7 },
      { date: '2099-07-11', free: 3, vedar: false, slots: 4 },
      { date: '2099-07-12', free: 6, vedar: true, slots: 7 },
    ]);
    const [sql] = query.mock.calls[0] as [string];
    expect(sql).toMatch(/MAX\(ta\.available_slots\)::int AS slots/);
    const line = openDatesLine(dates);
    expect(line).toBe(
      `Открыто в календаре: 10.07 (свободно 5, всего мест 7 — ${VEDAR_SEATS_OPERATOR_TAG}); 11.07 (свободно 3); `
      + `12.07 (свободно 6, всего мест 7 — ${VEDAR_SEATS_OPERATOR_TAG}).\n${VEDAR_SEATS_OPERATOR_CHAT_NOTE}`,
    );
    tagsOnTotal(line, 2);
  });

  it('«Другая дата» без дат Ведара — ни пометки, ни объяснения', () => {
    const line = openDatesLine([{ date: '2099-07-11', free: 3, vedar: false, slots: 4 }, { date: '2099-07-12', free: 2 }]);
    expect(line).toBe('Открыто в календаре: 11.07 (свободно 3); 12.07 (свободно 2).');
  });
});

describe('карточка «Входящих» в чате', () => {
  const item: InboxItem = {
    kind: 'operator_booking', id: '501', created_at: '2099-07-01T00:00:00.000Z', title: 'Сплав',
    date: '2099-07-10', people: 2, contact_id: null, contact_name: null, waiting_minutes: 30,
  };
  const partner: CabinetPartner = {
    partnerId: '11111111-1111-4111-8111-111111111111', role: 'operator', seat: 'owner', bookingActions: true, leadActions: false,
    operatorAnswers: true, sellsTours: true, summary: false,
  };
  const card = (free: { free: number; vedar: boolean; slots: number | null }, channel: 'max' | 'telegram') =>
    itemCardScreen({ item, partner, channel, base: 'https://vedarai.ru', seats: { date: '2099-07-10', free } }).text;

  it('дата Ведара — свободные, рядом общее число с пометкой и одно объяснение; дата оператора — без них; в обоих чатах', () => {
    for (const channel of ['max', 'telegram'] as const) {
      const v = card({ free: 6, vedar: true, slots: 8 }, channel);
      expect(v).toContain(`Свободно на 10.07: 6 (сейчас, из календаря; всего мест 8 — ${VEDAR_SEATS_OPERATOR_TAG}).`);
      tagsOnTotal(v, 1);
      expect(count(v, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
      const o = card({ free: 4, vedar: false, slots: 6 }, channel);
      expect(o).toContain('Свободно на 10.07: 4 (сейчас, из календаря).');
      expect(o).not.toContain(VEDAR_SEATS_OPERATOR_TAG);
      expect(o).not.toContain(VEDAR_SEATS_OPERATOR_CHAT_NOTE);
    }
  });

  it('общее число не прочиталось — пометка словами, а не у свободных', () => {
    const v = card({ free: 6, vedar: true, slots: null }, 'max');
    expect(v).toContain('Свободно на 10.07: 6 (сейчас, из календаря; общее число мест на дате назвал Ведар).');
    expect(count(v, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
  });

  it('места не прочитались или даты нет — ни пометки, ни объяснения', () => {
    expect(liveSeatsLine({ date: '2099-07-10', free: 'failed' })).toMatch(/не прочитались/);
    expect(liveSeatsLine({ date: '2099-07-10', free: null })).toMatch(/даты в календаре нет/);
    for (const free of ['failed', null] as const) {
      const t = itemCardScreen({ item, partner, channel: 'max', base: 'https://vedarai.ru', seats: { date: '2099-07-10', free } }).text;
      expect(t).not.toContain(VEDAR_SEATS_OPERATOR_CHAT_NOTE);
    }
  });
});

describe('черновик ответа на заявку', () => {
  it('дата Ведара, мест хватает: общее число с пометкой, «хватает» — по числу Ведара и об общем числе, объяснение одно', () => {
    const t = predraftLines('2099-07-10', 3, { seatsOnDate: { free: 7, vedar: true, slots: 9 }, nearest: null }).join('\n');
    expect(t).toContain(`- Свободно на 2099-07-10: 7 (просят 3; всего мест 9 — ${VEDAR_SEATS_OPERATOR_TAG}).`);
    expect(t).toContain('- По числу Ведара мест хватает — если у вас на деле столько мест всего, можно «Подтвердить».');
    expect(t).not.toContain('- Мест хватает — можно «Подтвердить».');
    tagsOnTotal(t, 1);
    expect(count(t, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
  });

  it('дата Ведара, мест мало, ближайшая — тоже Ведара: общие числа с пометкой у обеих, объяснение одно', () => {
    const t = predraftLines('2099-07-10', 5, {
      seatsOnDate: { free: 2, vedar: true, slots: 9 }, nearest: { date: '2099-07-12', seats: 7, vedar: true, slots: 9 },
    }).join('\n');
    expect(t).toContain(`- Свободно на 2099-07-10: 2 (просят 5; всего мест 9 — ${VEDAR_SEATS_OPERATOR_TAG}).`);
    expect(t).toContain(`- Ближайшая свободная дата: 2099-07-12 (свободно 7, всего мест 9 — ${VEDAR_SEATS_OPERATOR_TAG}) — можно «Другая дата».`);
    tagsOnTotal(t, 2);
    expect(count(t, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
  });

  it('дата Ведара, мест мало, ближайшая — дата оператора: пометка у общего числа дня и объяснение одно', () => {
    const t = predraftLines('2099-07-10', 5, {
      seatsOnDate: { free: 2, vedar: true, slots: 9 }, nearest: { date: '2099-07-12', seats: 4, vedar: false, slots: 4 },
    }).join('\n');
    expect(t).toContain(`- Свободно на 2099-07-10: 2 (просят 5; всего мест 9 — ${VEDAR_SEATS_OPERATOR_TAG}).`);
    expect(t).toContain('- Ближайшая свободная дата: 2099-07-12 (мест 4) — можно «Другая дата».');
    tagsOnTotal(t, 1);
    expect(count(t, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
  });

  it('ближайшая дата Ведара при дате оператора — пометка только у неё; ближайшая без числа — без пометки', () => {
    const t = predraftLines('2099-07-10', 5, {
      seatsOnDate: { free: 2, vedar: false, slots: 2 }, nearest: { date: '2099-07-12', seats: 7, vedar: true, slots: 9 },
    }).join('\n');
    expect(t).toContain('- Свободно на 2099-07-10: 2 (просят 5).');
    expect(t).toContain(`(свободно 7, всего мест 9 — ${VEDAR_SEATS_OPERATOR_TAG})`);
    tagsOnTotal(t, 1);
    expect(count(t, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
    const noSeats = predraftLines('2099-07-10', 5, {
      seatsOnDate: 'failed', nearest: { date: '2099-07-12', seats: null, vedar: true, slots: 9 },
    }).join('\n');
    expect(noSeats).toContain('- Ближайшая свободная дата: 2099-07-12 — можно «Другая дата».');
    expect(noSeats).not.toContain(VEDAR_SEATS_OPERATOR_CHAT_NOTE);
  });

  it('черновик из базы: метка и общее число дня и ближайшей даты доходят до текста', async () => {
    query.mockResolvedValueOnce({ rows: [{ free: 2, vedar_seats: false, slots: 2 }] });
    query.mockResolvedValueOnce({ rows: [{ id: '5', nearest_free_date: '2099-07-12', nearest_free_seats: 7, nearest_free_vedar: true, nearest_free_slots: 9 }] });
    const t = (await operatorPredraft(5, '2099-07-10', 5)).join('\n');
    expect(t).toContain('- Свободно на 2099-07-10: 2 (просят 5).');
    expect(t).toContain(`(свободно 7, всего мест 9 — ${VEDAR_SEATS_OPERATOR_TAG})`);
    expect(count(t, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
    const [nearSql] = query.mock.calls[1] as [string];
    // Ближайшая дата оператора из базы — его число без пометки: признак
    // Ведара берётся из базы, а не из того, что дата нашлась.
    query.mockResolvedValueOnce({ rows: [{ free: 2, vedar_seats: false, slots: 2 }] });
    query.mockResolvedValueOnce({ rows: [{ id: '7', nearest_free_date: '2099-07-12', nearest_free_seats: 4, nearest_free_vedar: false, nearest_free_slots: 4 }] });
    const op = (await operatorPredraft(7, '2099-07-10', 5)).join('\n');
    expect(op).toContain('- Ближайшая свободная дата: 2099-07-12 (мест 4) — можно «Другая дата».');
    expect(op).not.toContain(VEDAR_SEATS_OPERATOR_TAG);
    expect(op).not.toContain(VEDAR_SEATS_OPERATOR_CHAT_NOTE);
    expect(nearSql).toMatch(/SELECT ta_fn\.available_slots[\s\S]*AS nearest_free_slots/);
    query.mockResolvedValueOnce({ rows: [{ free: 6, vedar_seats: true, slots: 8 }] });
    query.mockResolvedValueOnce({ rows: [{ id: '6', nearest_free_date: '2099-07-10', nearest_free_seats: 6, nearest_free_vedar: true, nearest_free_slots: 8 }] });
    const v = (await operatorPredraft(6, '2099-07-10', 2)).join('\n');
    expect(v).toContain(`- Свободно на 2099-07-10: 6 (просят 2; всего мест 8 — ${VEDAR_SEATS_OPERATOR_TAG}).`);
    tagsOnTotal(v, 1);
    expect(count(v, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
  });

  it('даты оператора — прежний черновик без пометки и объяснения', () => {
    const t = predraftLines('2099-07-10', 3, { seatsOnDate: { free: 7, vedar: false, slots: 7 }, nearest: null }).join('\n');
    expect(t).toContain('- Свободно на 2099-07-10: 7 (просят 3).');
    expect(t).toContain('- Мест хватает — можно «Подтвердить».');
    expect(t).not.toContain(VEDAR_SEATS_OPERATOR_TAG);
    expect(t).not.toContain(VEDAR_SEATS_OPERATOR_CHAT_NOTE);
  });
});

describe('отказ «Занять места»', () => {
  const ID = '0f0e0d0c-0b0a-4908-8706-050403020100';
  const P = '11111111-2222-4333-8444-555555555555';
  const press = () => holdPress({ partnerId: P, userId: null, payload: `sh:y:${ID}`, via: 'max', dialog: true });

  it('мест не хватает на дате Ведара — отказ называет общее число Ведара и объясняет; ничего не пишет', async () => {
    query.mockResolvedValueOnce({ rows: [{ tour_id: '5', d: '2099-07-10', participants: 8, held: null }] });
    query.mockResolvedValueOnce({ rows: [{ free: 6, vedar_seats: true, slots: 7 }] });
    const r = await press();
    expect(r?.text).toContain(`Свободно только 6 на 10.07 (всего мест 7 — ${VEDAR_SEATS_OPERATOR_TAG}), а нужно 8. Ничего не занял.`);
    tagsOnTotal(r?.text ?? '', 1);
    expect(count(r?.text ?? '', VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('мест не хватает на дате оператора — прежний отказ без пометки', async () => {
    query.mockResolvedValueOnce({ rows: [{ tour_id: '5', d: '2099-07-10', participants: 8, held: null }] });
    query.mockResolvedValueOnce({ rows: [{ free: 6, vedar_seats: false, slots: 6 }] });
    const r = await press();
    expect(r?.text).toBe('Свободно только 6 на 10.07, а нужно 8. Ничего не занял.');
  });
});

describe('перенос даты туристом — сообщение оператору', () => {
  const u = { title: 'Сплав', from: '2099-07-09', to: '2099-07-10', people: 2, free: 6 };
  it('на новой дате общее число назвал Ведар — оно рядом со свободными с пометкой и объяснение, во всех трёх видах сообщения', () => {
    const texts = [
      operatorDateText('changed', { ...u, vedar: true, slots: 8 }),
      operatorDateText('changed', { ...u, vedar: true, slots: 8, refusedOn: '2099-07-09' }),
      operatorDateText('request', { ...u, vedar: true, slots: 8 }),
    ];
    for (const t of texts) {
      expect(t).toContain(`свободно мест: 6 (всего мест 8 — ${VEDAR_SEATS_OPERATOR_TAG}).`);
      tagsOnTotal(t, 1);
      expect(count(t, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
    }
  });
  it('на новой дате число оператора — без пометки и объяснения', () => {
    for (const t of [operatorDateText('changed', u), operatorDateText('request', { ...u, vedar: false, slots: 6 })]) {
      expect(t).toContain('свободно мест: 6.');
      expect(t).not.toContain(VEDAR_SEATS_OPERATOR_TAG);
    }
  });
});

describe('расписание своих туров помощнику партнёра', () => {
  const NOW = Date.parse('2099-07-01T00:00:00Z');
  const tour = { id: 68, title: 'Лагуна', is_active: true, is_published: true, max_participants: 7, season_start: null, season_end: null, nearest_free: null };
  const slot = (date: string, remaining: number, availableSlots: number, vedarSeats?: boolean) =>
    ({ date, availableSlots, bookedSlots: availableSlots - remaining, remaining, priceOverride: null, vedarSeats });

  it('даты Ведара — общее число с пометкой рядом со свободными и одно объяснение на ответ; даты оператора — без неё', async () => {
    query.mockResolvedValue({ rows: [tour] });
    avail.mockResolvedValue([slot('2099-07-10', 5, 7, true), slot('2099-07-11', 3, 4, false)]);
    const out = await runMyToursSchedule('p1', {}, NOW);
    expect(out).toContain(`  2099-07-10: свободно 5 (всего мест 7 — ${VEDAR_SEATS_OPERATOR_TAG}); 2099-07-11: свободно 3\n`);
    // Помощнику сказано, что пометка — у общего числа, а не у свободных.
    expect(out).toMatch(/стоит у ОБЩЕГО числа мест на дате, а не у свободных/);
    expect(count(out, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
    const [, ...rest] = out.split(`всего мест 7 — ${VEDAR_SEATS_OPERATOR_TAG}`);
    expect(rest).toHaveLength(1);
  });

  it('окно пусто, даты Ведара дальше — та же пометка у общего числа в строке «ОТКРЫТЫ дальше»', async () => {
    query.mockResolvedValue({ rows: [{ ...tour, nearest_free: '2099-12-01' }] });
    avail.mockResolvedValueOnce([]).mockResolvedValueOnce([slot('2099-12-01', 6, 7, true)]);
    const out = await runMyToursSchedule('p1', {}, NOW);
    expect(out).toContain(`2099-12-01: свободно 6 (всего мест 7 — ${VEDAR_SEATS_OPERATOR_TAG})`);
    expect(count(out, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
  });

  it('дат Ведара нет — ни пометки, ни объяснения', async () => {
    query.mockResolvedValue({ rows: [tour] });
    avail.mockResolvedValue([slot('2099-07-11', 3, 4)]);
    const out = await runMyToursSchedule('p1', {}, NOW);
    expect(out).not.toContain(VEDAR_SEATS_OPERATOR_TAG);
    expect(out).not.toContain(VEDAR_SEATS_OPERATOR_CHAT_NOTE);
  });
});

describe('экран «Даты» тура в чате', () => {
  const TOUR: ChatTour = {
    id: '77', title: 'Лагуна', slug: null, isActive: true, isPublished: true,
    basePrice: 15000, priceUnit: 'per_person', maxParticipants: 7,
    scheduleKind: 'departures', seasonStart: null, seasonEnd: null,
    fields: {} as ChatTour['fields'],
  };
  const day = (date: string, over: Partial<TourDay> = {}): TourDay => ({ date, slots: null, closed: false, taken: 0, ...over });

  it('открытые даты Ведара — общее число с пометкой у каждой и одно объяснение после всех дат; кнопка «Закрыть», не «Открыть»', () => {
    const s = datesScreen({ tour: TOUR, page: 0, days: [
      day('2099-07-10', { slots: 7, vedarSeats: true, taken: 2 }),
      day('2099-07-11', { slots: 4, vedarSeats: false }),
      day('2099-07-12', { slots: 7, vedarSeats: true, closed: true }),
      day('2099-07-13', { slots: 7, vedarSeats: true }),
    ] });
    expect(s.text).toContain(`открыта: всего мест 7 — ${VEDAR_SEATS_OPERATOR_TAG}, записано 2`);
    expect(s.text).toContain('открыта: мест 4\n');
    expect(s.text).toContain(`открыта: всего мест 7 — ${VEDAR_SEATS_OPERATOR_TAG}\n`);
    tagsOnTotal(s.text, 2);
    expect(count(s.text, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
    expect(s.text.indexOf(VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBeGreaterThan(s.text.lastIndexOf('• '));
    const labels = s.rows.flat().map((b) => b.text);
    expect(labels).toEqual(expect.arrayContaining(['Закрыть 10.07', 'Закрыть 13.07', 'Открыть 12.07']));
    expect(labels).not.toContain('Открыть 10.07');
    expect(labels).not.toContain('Открыть 13.07');
    // Фраза под объяснением — не второй способ поправить число Ведара: открытую дату она не переписывает.
    expect(s.text).toContain(`«Открыть» — на всю группу, ${TOUR.maxParticipants} мест. Другое число — фразой «открой 5 августа, 4 места» (в MAX). Уже открытую дату фраза не переписывает.`);
    expect(s.text.indexOf('Уже открытую дату фраза не переписывает.')).toBeGreaterThan(s.text.indexOf(VEDAR_SEATS_OPERATOR_CHAT_NOTE));
  });

  it('размер группы не записан, дата Ведара открыта — у фразы та же оговорка', () => {
    const s = datesScreen({ tour: { ...TOUR, maxParticipants: null }, page: 0, days: [
      day('2099-07-10', { slots: 7, vedarSeats: true }),
    ] });
    expect(s.text).toContain('Фразой «открой 5 августа, 4 места» — в MAX. Уже открытую дату фраза не переписывает.');
    expect(count(s.text, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
  });

  it('открытых дат Ведара нет — объяснения нет, даже если закрытая дата помечена', () => {
    const s = datesScreen({ tour: TOUR, page: 0, days: [
      day('2099-07-11', { slots: 4, vedarSeats: false }),
      day('2099-07-12', { slots: 7, vedarSeats: true, closed: true }),
    ] });
    expect(s.text).not.toContain(VEDAR_SEATS_OPERATOR_TAG);
    expect(s.text).not.toContain(VEDAR_SEATS_OPERATOR_CHAT_NOTE);
    expect(s.text).toContain('Другое число — фразой «открой 5 августа, 4 места» (в MAX).\n');
    expect(s.text).not.toContain('Уже открытую дату фраза не переписывает.');
  });
});

describe('исход «уже открыта»: чаты продавца, администратор, помощник кабинета', () => {
  const PER: DateOpenResult[] = [
    { date: '2027-08-09', result: 'opened' },
    { date: '2027-08-10', result: 'already_open', slots: 9, vedar: true },
    { date: '2027-08-11', result: 'already_open', slots: 4, vedar: false },
    { date: '2027-08-12', result: 'already_open', slots: 9, vedar: true },
  ];
  // Итог, записанный до 06.12: поля `vedar` в нём нет.
  const OLD: DateOpenResult[] = [
    { date: '2027-08-10', result: 'already_open', slots: 9 },
    { date: '2027-08-11', result: 'already_open', slots: 4 },
  ];
  const view = (seller: 'operator' | 'guide' | 'admin', perDate: DateOpenResult[] | null = PER) => ({
    tourTitle: 'Лагуна', seats: 6, dates: ['2027-08-09', '2027-08-10', '2027-08-11', '2027-08-12'], perDate,
    facts: { maxParticipants: 9, isPublished: true, days: 1 }, autoConfirm: false,
    priceMentioned: false, weekdayWords: false, seller,
  });
  const done = (perDate: DateOpenResult[], written = 1): StoredOutcome => ({ kind: 'done', tourTitle: 'Лагуна', seats: 6, written, perDate });

  it('слова администратору: о числе Ведара и свободных, без «а не вы», с тем, что фраза не переписывает, и где ставится другое число', () => {
    const n = VEDAR_SEATS_ADMIN_CHAT_NOTE;
    expect(n).toContain(`«${VEDAR_SEATS_OPERATOR_TAG}»`);
    expect(n).toMatch(/^Всего мест на дате с пометкой «число назвал Ведар» поставил Ведар по вместимости тура; /);
    expect(n).toMatch(/оператор это число не подтверждал, свободные места считаются от него\./);
    expect(n).toMatch(/Не передавайте его туристу как слово оператора\./);
    expect(n).toMatch(/Фраза «открой …» уже открытую дату не переписывает/);
    expect(n).toMatch(/в расписании тура в кабинете на сайте, и не меньше уже записанного\.$/);
    expect(n).not.toMatch(/а не вы/);
    expect(n).not.toMatch(/[<>&]/);
  });

  it('превью продавца: у даты Ведара — общее число с пометкой, у даты оператора — без неё; объяснение одно, под датами и до вопроса', () => {
    for (const seller of ['operator', 'guide'] as const) {
      const { text, canOpen } = proposalText(view(seller));
      expect(canOpen).toBe(true);
      expect(text).toContain(`Уже открыты, не трогаю (3): 10 августа 2027 — всего мест 9 — ${VEDAR_SEATS_OPERATOR_TAG}, `
        + `11 августа 2027 — 4 места, 12 августа 2027 — всего мест 9 — ${VEDAR_SEATS_OPERATOR_TAG}.`);
      tagsOnTotal(text, 2);
      expect(count(text, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
      expect(text).not.toContain(VEDAR_SEATS_ADMIN_CHAT_NOTE);
      expect(text.indexOf(VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBeGreaterThan(text.indexOf('Уже открыты'));
      expect(text.indexOf(VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBeLessThan(text.indexOf('Пока ничего не изменилось'));
    }
  });

  it('превью администратора — те же пометки и свои слова; открывать нечего — объяснение тоже стоит', () => {
    const { text } = proposalText({ ...view('admin'), operatorName: 'Лагуна-тур' });
    tagsOnTotal(text, 2, VEDAR_SEATS_ADMIN_CHAT_NOTE);
    expect(count(text, VEDAR_SEATS_ADMIN_CHAT_NOTE)).toBe(1);
    expect(text).not.toContain(VEDAR_SEATS_OPERATOR_CHAT_NOTE);
    const nothing = proposalText(view('operator', PER.slice(1)));
    expect(nothing.canOpen).toBe(false);
    expect(count(nothing.text, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
    expect(nothing.text).toMatch(/Открывать нечего — ничего не меняю\.$/);
  });

  it('итог «Открыть» в чате продавца: пометка у общего числа, объяснение одно — перед «Проверить»', () => {
    const t = outcomeText(done(PER), 'operator');
    expect(t).toContain(`Уже были открыты, не менял (3): 10 августа 2027 — всего мест 9 — ${VEDAR_SEATS_OPERATOR_TAG}, 11 августа 2027 — 4 места`);
    tagsOnTotal(t, 2);
    expect(count(t, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
    expect(t.indexOf(VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBeLessThan(t.indexOf('Проверить: '));
    expect(t.indexOf(VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBeGreaterThan(t.indexOf('Уже были открыты'));
  });

  it('итог из базы: с полем `vedar` — с пометкой; записанный до 06.12 без него — «не знаю», без пометки и объяснения', () => {
    const fresh = readStoredOutcome(JSON.parse(JSON.stringify(done(PER))));
    expect(fresh).not.toBeNull();
    expect(count(outcomeText(fresh!, 'guide'), VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
    const old = readStoredOutcome(JSON.parse(JSON.stringify(done(OLD, 0))));
    expect(old).not.toBeNull();
    const t = outcomeText(old!, 'operator');
    expect(t).toContain('Уже были открыты, не менял (2): 10 августа 2027 — 9 мест, 11 августа 2027 — 4 места.');
    expect(t).not.toContain(VEDAR_SEATS_OPERATOR_TAG);
    expect(t).not.toContain(VEDAR_SEATS_OPERATOR_CHAT_NOTE);
    // Поле не `true` (испорченная запись) — тоже «не знаю».
    const odd = readStoredOutcome({ ...done(OLD, 0), perDate: [{ date: '2027-08-10', result: 'already_open', slots: 9, vedar: 'да' }] });
    expect(outcomeText(odd!, 'operator')).not.toContain(VEDAR_SEATS_OPERATOR_TAG);
  });

  it('31 дата Ведара — сообщение не длиннее предела, объяснение на месте и одно', () => {
    const many: DateOpenResult[] = Array.from({ length: 31 }, (_, i) =>
      ({ date: `2027-07-${String(i + 1).padStart(2, '0')}`, result: 'already_open', slots: 9, vedar: true }));
    for (const text of [proposalText({ ...view('operator', many), dates: many.map((r) => r.date) }).text, outcomeText(done(many, 0), 'operator')]) {
      expect(text.length).toBeLessThanOrEqual(MAX_MESSAGE_CHARS);
      expect(count(text, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
      tagsOnTotal(text, 31);
    }
  });

  it('итог «Да» администратора в MAX: пометка у общего числа и его слова, одно объяснение; без дат Ведара — без них', () => {
    const t = datesOutcomeText(done(PER), 'Лагуна-тур', 'max');
    expect(t).toContain(`10 августа 2027 — всего мест 9 — ${VEDAR_SEATS_OPERATOR_TAG}`);
    tagsOnTotal(t, 2, VEDAR_SEATS_ADMIN_CHAT_NOTE);
    expect(count(t, VEDAR_SEATS_ADMIN_CHAT_NOTE)).toBe(1);
    expect(t).not.toContain(VEDAR_SEATS_OPERATOR_CHAT_NOTE);
    const plain = datesOutcomeText(done(OLD, 0), 'Лагуна-тур', null);
    expect(plain).not.toContain(VEDAR_SEATS_OPERATOR_TAG);
    expect(plain).not.toContain(VEDAR_SEATS_ADMIN_CHAT_NOTE);
  });

  it('помощник кабинета: общее число Ведара с пометкой и объяснение кабинета одно; дата оператора и старые исходы — без них', () => {
    const tour = { title: 'Лагуна', maxParticipants: 9, isPublished: true, isActive: true };
    const t = addSlotsReport({ ok: true, tour, written: 1, perDate: PER }, 6);
    expect(t).toContain(`10 августа 2027 — всего мест 9 — ${VEDAR_SEATS_OPERATOR_TAG}`);
    expect(t).toMatch(/11 августа 2027 — 4 места/);
    tagsOnTotal(t, 2, VEDAR_SEATS_OPERATOR_NOTE);
    expect(count(t, VEDAR_SEATS_OPERATOR_NOTE)).toBe(1);
    // Помощник — на сайте: слова кабинета, а не чата.
    expect(t).not.toContain(VEDAR_SEATS_OPERATOR_CHAT_NOTE);
    const plain = addSlotsReport({ ok: true, tour, written: 0, perDate: OLD }, 6);
    expect(plain).not.toContain(VEDAR_SEATS_OPERATOR_TAG);
    expect(plain).not.toContain(VEDAR_SEATS_OPERATOR_NOTE);
  });

  it('помощник кабинета: даты Ведара только в «и ещё N» — объяснения нет; среди показанных — есть', () => {
    const tour = { title: 'Лагуна', maxParticipants: 9, isPublished: true, isActive: true };
    const day = (d: number, vedar: boolean): DateOpenResult =>
      ({ date: `2027-08-${String(d).padStart(2, '0')}`, result: 'already_open', slots: vedar ? 9 : 4, vedar });
    // 1–10 августа — даты оператора, 11–12 — Ведара: строка показывает первые 10 и «и ещё 2».
    const hidden = addSlotsReport({ ok: true, tour, written: 0, perDate: Array.from({ length: 12 }, (_, i) => day(i + 1, i >= 10)) }, 6);
    expect(hidden).toMatch(/и ещё 2/);
    expect(hidden).not.toContain(VEDAR_SEATS_OPERATOR_TAG);
    expect(hidden).not.toContain(VEDAR_SEATS_OPERATOR_NOTE);
    const shown = addSlotsReport({ ok: true, tour, written: 0, perDate: Array.from({ length: 12 }, (_, i) => day(i + 1, i === 9 || i >= 10)) }, 6);
    tagsOnTotal(shown, 1, VEDAR_SEATS_OPERATOR_NOTE);
    expect(count(shown, VEDAR_SEATS_OPERATOR_NOTE)).toBe(1);
  });
});

describe('список «даты» администратора в MAX', () => {
  const NOW = Date.parse('2099-07-01T00:00:00Z');
  const slot = (date: string, remaining: number, availableSlots: number, vedarSeats?: boolean) =>
    ({ date, availableSlots, bookedSlots: availableSlots - remaining, remaining, priceOverride: null, vedarSeats });

  it('у даты Ведара рядом со свободными — общее число с пометкой; объяснение одно, в шапке; у даты оператора — без них', async () => {
    query.mockResolvedValue({ rows: [{ id: '1', title: 'Лагуна', operator: 'Лагуна-тур' }, { id: '2', title: 'Горелый', operator: 'Вулкан' }] });
    avail.mockImplementation(async (id: string) => (id === '1'
      ? [slot('2099-07-10', 5, 7, true), slot('2099-07-11', 6, 6, false)]
      : [slot('2099-07-12', 3, 4)]));
    const { text } = await readOpenDates(NOW);
    expect(text).toContain(`10.07 — 5 (всего мест 7 — ${VEDAR_SEATS_OPERATOR_TAG}), 11.07 — 6`);
    expect(text).toContain('Горелый: 12.07 — 3');
    tagsOnTotal(text, 1, VEDAR_SEATS_ADMIN_CHAT_NOTE);
    expect(count(text, VEDAR_SEATS_ADMIN_CHAT_NOTE)).toBe(1);
    expect(text.indexOf(VEDAR_SEATS_ADMIN_CHAT_NOTE)).toBeLessThan(text.indexOf('• '));
    expect(text).not.toContain(VEDAR_SEATS_OPERATOR_CHAT_NOTE);
  });

  it('перевод строки в названии тура — пометка всё равно с объяснением', async () => {
    query.mockResolvedValue({ rows: [{ id: '1', title: 'Лагуна\nэкспедиция', operator: 'Лагуна-тур' }] });
    avail.mockResolvedValue([slot('2099-07-10', 5, 7, true)]);
    const { text } = await readOpenDates(NOW);
    expect(text).toContain(`— ${VEDAR_SEATS_OPERATOR_TAG}`);
    expect(count(text, VEDAR_SEATS_ADMIN_CHAT_NOTE)).toBe(1);
  });

  it('дат Ведара нет — ни пометки, ни объяснения', async () => {
    query.mockResolvedValue({ rows: [{ id: '2', title: 'Горелый', operator: 'Вулкан' }] });
    avail.mockResolvedValue([slot('2099-07-12', 3, 4, false)]);
    const { text } = await readOpenDates(NOW);
    expect(text).not.toContain(VEDAR_SEATS_OPERATOR_TAG);
    expect(text).not.toContain(VEDAR_SEATS_ADMIN_CHAT_NOTE);
  });

  it('строка с пометкой не вошла в сообщение — объяснения нет', async () => {
    const filler = Array.from({ length: 59 }, (_, i) => ({ id: String(100 + i), title: `Тур ${'о'.repeat(40)} ${i}`, operator: 'Аборигены' }));
    query.mockResolvedValue({ rows: [...filler, { id: '1', title: 'Лагуна', operator: 'Яр' }] });
    avail.mockImplementation(async (id: string) => (id === '1'
      ? [slot('2099-07-10', 5, 7, true)]
      : Array.from({ length: 8 }, (_, d) => slot(`2099-07-${String(10 + d).padStart(2, '0')}`, 3, 4))));
    const cut = (await readOpenDates(NOW)).text;
    expect(cut.length).toBeLessThanOrEqual(ADMIN_MAX_MESSAGE_CHARS);
    expect(cut).toMatch(/…и ещё \d+ — откройте админку\./);
    expect(cut).not.toContain(VEDAR_SEATS_OPERATOR_TAG);
    expect(cut).not.toContain(VEDAR_SEATS_ADMIN_CHAT_NOTE);
  });

  it('у любой длины списка пометка не стоит без объяснения; вошла бы только без объяснения — объяснение остаётся', async () => {
    avail.mockImplementation(async (id: string) => (id === '1' ? [slot('2099-07-10', 5, 7, true)] : [slot('2099-07-12', 3, 4)]));
    const seen = new Set<string>();
    for (let len = 3700; len >= 2800; len -= 20) {
      query.mockResolvedValue({ rows: [{ id: '2', title: 'о'.repeat(len), operator: 'А' }, { id: '1', title: 'Лагуна', operator: 'Я' }] });
      const { text } = await readOpenDates(NOW);
      expect(text.length).toBeLessThanOrEqual(ADMIN_MAX_MESSAGE_CHARS);
      const tag = text.includes(`— ${VEDAR_SEATS_OPERATOR_TAG}`);
      const note = text.includes(VEDAR_SEATS_ADMIN_CHAT_NOTE);
      if (tag) expect(note, `длина ${len}: пометка без объяснения`).toBe(true);
      seen.add(`${tag}/${note}`);
    }
    // Встретились все три случая: строка не вошла ни с объяснением, ни без
    // него; вошла бы только без него; вошла с ним.
    expect([...seen].sort()).toEqual(['false/false', 'false/true', 'true/true']);
  });
});
