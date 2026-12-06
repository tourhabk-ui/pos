/**
 * «Число мест назвал Ведар» — чаты оператора и гида (MAX, Telegram) и
 * помощник партнёра (метка 1543, план броней, пункт 0.8, сторона оператора).
 *
 * Оператору число не прячем: это места его тура. На дате с меткой рядом с
 * числом — пометка `VEDAR_SEATS_OPERATOR_TAG`, а объяснение в чате —
 * `VEDAR_SEATS_OPERATOR_CHAT_NOTE`: оно называет кабинет на сайте, потому что
 * кнопки и фразы чата уже открытую дату не переписывают. На дате оператора —
 * ни пометки, ни объяснения. Семь мест — вызовом: карточка «Входящих»,
 * черновик ответа, «Другая дата», отказ «Занять места», перенос даты
 * туристом, расписание помощнику партнёра, экран «Даты» тура. Что чтения
 * отдают метку с настоящей базы — сцена «чаты оператора» в
 * tests/integration/tour-dates-open.pg.test.ts.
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
  VEDAR_SEATS_OPERATOR_CHAT_NOTE, VEDAR_SEATS_OPERATOR_NOTE, VEDAR_SEATS_OPERATOR_TAG,
} from '@/lib/tours/seats-origin';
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

beforeEach(() => {
  query.mockReset();
  avail.mockReset();
  forgetLiveSeats();
});

describe('слова в чате', () => {
  it('объяснение называет кабинет на сайте и то, что чат открытую дату не переписывает', () => {
    expect(VEDAR_SEATS_OPERATOR_CHAT_NOTE).toContain(`«${VEDAR_SEATS_OPERATOR_TAG}»`);
    expect(VEDAR_SEATS_OPERATOR_CHAT_NOTE).toMatch(/поставил Ведар по вместимости тура, а не вы/);
    expect(VEDAR_SEATS_OPERATOR_CHAT_NOTE).toMatch(/в расписании тура в кабинете на сайте/);
    expect(VEDAR_SEATS_OPERATOR_CHAT_NOTE).toMatch(/Кнопки и фразы чата уже открытую дату не переписывают/);
    expect(VEDAR_SEATS_OPERATOR_CHAT_NOTE).toMatch(/то же число пометку не снимает\./);
    // Слова кабинета на сайте — другие: в чате они звали бы на экран «Даты».
    expect(VEDAR_SEATS_OPERATOR_CHAT_NOTE).not.toBe(VEDAR_SEATS_OPERATOR_NOTE);
    // Ни разметки, ни символов, которые чат прочтёт как HTML.
    expect(VEDAR_SEATS_OPERATOR_CHAT_NOTE).not.toMatch(/[<>&]/);
  });
});

describe('чтение мест чата (live-seats)', () => {
  it('метка из базы доходит до числа; нет даты — null; не прочиталось — failed', async () => {
    query.mockResolvedValueOnce({ rows: [{ free: 6, vedar_seats: true }] });
    expect(await liveFreeSeats(1, '2099-07-10', 0)).toEqual({ free: 6, vedar: true });
    query.mockResolvedValueOnce({ rows: [{ free: 4, vedar_seats: false }] });
    expect(await liveFreeSeats(2, '2099-07-10', 0)).toEqual({ free: 4, vedar: false });
    query.mockResolvedValueOnce({ rows: [{ free: null, vedar_seats: null }] });
    expect(await liveFreeSeats(3, '2099-07-10', 0)).toBeNull();
    const [sql] = query.mock.calls[0] as [string];
    expect(sql).toMatch(/bool_or\(ta\.slots_origin IS NOT DISTINCT FROM 'platform_capacity'\) AS vedar_seats/);
  });

  it('«Другая дата»: метка у каждой даты, пометка у числа и одно объяснение после списка', async () => {
    query.mockResolvedValueOnce({ rows: [
      { d: '2099-07-10', free: 7, vedar_seats: true },
      { d: '2099-07-11', free: 3, vedar_seats: false },
      { d: '2099-07-12', free: 5, vedar_seats: true },
    ] });
    const dates = await nextOpenDates('p1', '42');
    expect(dates).toEqual([
      { date: '2099-07-10', free: 7, vedar: true },
      { date: '2099-07-11', free: 3, vedar: false },
      { date: '2099-07-12', free: 5, vedar: true },
    ]);
    const line = openDatesLine(dates);
    expect(line).toContain(`10.07 (свободно 7, ${VEDAR_SEATS_OPERATOR_TAG})`);
    expect(line).toContain('11.07 (свободно 3)');
    expect(line).toContain(`12.07 (свободно 5, ${VEDAR_SEATS_OPERATOR_TAG})`);
    expect(count(line, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
  });

  it('«Другая дата» без дат Ведара — ни пометки, ни объяснения', () => {
    const line = openDatesLine([{ date: '2099-07-11', free: 3, vedar: false }, { date: '2099-07-12', free: 2 }]);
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
  const card = (free: { free: number; vedar: boolean }, channel: 'max' | 'telegram') =>
    itemCardScreen({ item, partner, channel, base: 'https://vedarai.ru', seats: { date: '2099-07-10', free } }).text;

  it('число Ведара — пометка в строке мест и одно объяснение; число оператора — без них; в обоих чатах', () => {
    for (const channel of ['max', 'telegram'] as const) {
      const v = card({ free: 6, vedar: true }, channel);
      expect(v).toContain(`Свободно на 10.07: 6 (сейчас, из календаря; ${VEDAR_SEATS_OPERATOR_TAG}).`);
      expect(count(v, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
      const o = card({ free: 4, vedar: false }, channel);
      expect(o).toContain('Свободно на 10.07: 4 (сейчас, из календаря).');
      expect(o).not.toContain(VEDAR_SEATS_OPERATOR_TAG);
      expect(o).not.toContain(VEDAR_SEATS_OPERATOR_CHAT_NOTE);
    }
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
  it('дата Ведара, мест хватает: пометка у числа, «хватает» — по числу Ведара, объяснение одно', () => {
    const t = predraftLines('2099-07-10', 3, { seatsOnDate: { free: 7, vedar: true }, nearest: null }).join('\n');
    expect(t).toContain(`- Свободно на 2099-07-10: 7 (просят 3; ${VEDAR_SEATS_OPERATOR_TAG}).`);
    expect(t).toContain('По числу Ведара мест хватает — если у вас на деле столько мест, можно «Подтвердить».');
    expect(t).not.toContain('- Мест хватает — можно «Подтвердить».');
    expect(count(t, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
  });

  it('дата Ведара, мест мало, ближайшая — тоже Ведара: пометки у обоих чисел, объяснение одно', () => {
    const t = predraftLines('2099-07-10', 5, {
      seatsOnDate: { free: 2, vedar: true }, nearest: { date: '2099-07-12', seats: 7, vedar: true },
    }).join('\n');
    expect(t).toContain(`- Свободно на 2099-07-10: 2 (просят 5; ${VEDAR_SEATS_OPERATOR_TAG}).`);
    expect(t).toContain(`- Ближайшая свободная дата: 2099-07-12 (мест 7, ${VEDAR_SEATS_OPERATOR_TAG}) — можно «Другая дата».`);
    expect(count(t, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
  });

  it('ближайшая дата Ведара при дате оператора — пометка только у неё; ближайшая без числа — без пометки', () => {
    const t = predraftLines('2099-07-10', 5, {
      seatsOnDate: { free: 2, vedar: false }, nearest: { date: '2099-07-12', seats: 7, vedar: true },
    }).join('\n');
    expect(t).toContain('- Свободно на 2099-07-10: 2 (просят 5).');
    expect(t).toContain(`(мест 7, ${VEDAR_SEATS_OPERATOR_TAG})`);
    expect(count(t, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
    const noSeats = predraftLines('2099-07-10', 5, {
      seatsOnDate: 'failed', nearest: { date: '2099-07-12', seats: null, vedar: true },
    }).join('\n');
    expect(noSeats).toContain('- Ближайшая свободная дата: 2099-07-12 — можно «Другая дата».');
    expect(noSeats).not.toContain(VEDAR_SEATS_OPERATOR_CHAT_NOTE);
  });

  it('дата Ведара, мест мало, ближайшая — дата оператора: пометка у числа дня и объяснение одно', () => {
    const t = predraftLines('2099-07-10', 5, {
      seatsOnDate: { free: 2, vedar: true }, nearest: { date: '2099-07-12', seats: 4, vedar: false },
    }).join('\n');
    expect(t).toContain(`- Свободно на 2099-07-10: 2 (просят 5; ${VEDAR_SEATS_OPERATOR_TAG}).`);
    expect(t).toContain('- Ближайшая свободная дата: 2099-07-12 (мест 4) — можно «Другая дата».');
    expect(count(t, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
  });

  it('черновик из базы: метка дня и метка ближайшей даты доходят до текста', async () => {
    query.mockResolvedValueOnce({ rows: [{ free: 2, vedar_seats: false }] });
    query.mockResolvedValueOnce({ rows: [{ id: '5', nearest_free_date: '2099-07-12', nearest_free_seats: 7, nearest_free_vedar: true }] });
    const t = (await operatorPredraft(5, '2099-07-10', 5)).join('\n');
    expect(t).toContain('- Свободно на 2099-07-10: 2 (просят 5).');
    expect(t).toContain(`(мест 7, ${VEDAR_SEATS_OPERATOR_TAG})`);
    expect(count(t, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
    query.mockResolvedValueOnce({ rows: [{ free: 6, vedar_seats: true }] });
    query.mockResolvedValueOnce({ rows: [{ id: '6', nearest_free_date: '2099-07-10', nearest_free_seats: 6, nearest_free_vedar: true }] });
    const v = (await operatorPredraft(6, '2099-07-10', 2)).join('\n');
    expect(v).toContain(`- Свободно на 2099-07-10: 6 (просят 2; ${VEDAR_SEATS_OPERATOR_TAG}).`);
    expect(count(v, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
  });

  it('даты оператора — прежний черновик без пометки и объяснения', () => {
    const t = predraftLines('2099-07-10', 3, { seatsOnDate: { free: 7, vedar: false }, nearest: null }).join('\n');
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

  it('мест по числу Ведара не хватает — отказ называет, чьё число, и объясняет; ничего не пишет', async () => {
    query.mockResolvedValueOnce({ rows: [{ tour_id: '5', d: '2099-07-10', participants: 8, held: null }] });
    query.mockResolvedValueOnce({ rows: [{ free: 6, vedar_seats: true }] });
    const r = await press();
    expect(r?.text).toContain(`Свободно только 6 на 10.07 (${VEDAR_SEATS_OPERATOR_TAG}), а нужно 8. Ничего не занял.`);
    expect(count(r?.text ?? '', VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('мест не хватает на дате оператора — прежний отказ без пометки', async () => {
    query.mockResolvedValueOnce({ rows: [{ tour_id: '5', d: '2099-07-10', participants: 8, held: null }] });
    query.mockResolvedValueOnce({ rows: [{ free: 6, vedar_seats: false }] });
    const r = await press();
    expect(r?.text).toBe('Свободно только 6 на 10.07, а нужно 8. Ничего не занял.');
  });
});

describe('перенос даты туристом — сообщение оператору', () => {
  const u = { title: 'Сплав', from: '2099-07-09', to: '2099-07-10', people: 2, free: 6 };
  it('на новой дате число Ведара — пометка у числа и объяснение во всех трёх видах сообщения', () => {
    const texts = [
      operatorDateText('changed', { ...u, vedar: true }),
      operatorDateText('changed', { ...u, vedar: true, refusedOn: '2099-07-09' }),
      operatorDateText('request', { ...u, vedar: true }),
    ];
    for (const t of texts) {
      expect(t).toContain(`свободно мест: 6 (${VEDAR_SEATS_OPERATOR_TAG}).`);
      expect(count(t, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
    }
  });
  it('на новой дате число оператора — без пометки и объяснения', () => {
    for (const t of [operatorDateText('changed', u), operatorDateText('request', { ...u, vedar: false })]) {
      expect(t).toContain('свободно мест: 6.');
      expect(t).not.toContain(VEDAR_SEATS_OPERATOR_TAG);
    }
  });
});

describe('расписание своих туров помощнику партнёра', () => {
  const NOW = Date.parse('2099-07-01T00:00:00Z');
  const tour = { id: 68, title: 'Лагуна', is_active: true, is_published: true, max_participants: 7, season_start: null, season_end: null, nearest_free: null };

  it('даты Ведара — пометка у числа и одно объяснение на ответ; даты оператора — без неё', async () => {
    query.mockResolvedValue({ rows: [tour] });
    avail.mockResolvedValue([
      { date: '2099-07-10', remaining: 7, vedarSeats: true },
      { date: '2099-07-11', remaining: 3, vedarSeats: false },
    ]);
    const out = await runMyToursSchedule('p1', {}, NOW);
    expect(out).toContain(`2099-07-10: свободно 7 (${VEDAR_SEATS_OPERATOR_TAG})`);
    expect(out).toContain(`  2099-07-10: свободно 7 (${VEDAR_SEATS_OPERATOR_TAG}); 2099-07-11: свободно 3\n`);
    expect(count(out, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
  });

  it('окно пусто, даты Ведара дальше — та же пометка в строке «ОТКРЫТЫ дальше»', async () => {
    query.mockResolvedValue({ rows: [{ ...tour, nearest_free: '2099-12-01' }] });
    avail.mockResolvedValueOnce([]).mockResolvedValueOnce([{ date: '2099-12-01', remaining: 7, vedarSeats: true }]);
    const out = await runMyToursSchedule('p1', {}, NOW);
    expect(out).toContain(`2099-12-01: свободно 7 (${VEDAR_SEATS_OPERATOR_TAG})`);
    expect(count(out, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
  });

  it('дат Ведара нет — ни пометки, ни объяснения', async () => {
    query.mockResolvedValue({ rows: [tour] });
    avail.mockResolvedValue([{ date: '2099-07-11', remaining: 3 }]);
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

  it('открытая дата Ведара — пометка у числа и одно объяснение; дата оператора и закрытая — без пометки', () => {
    const s = datesScreen({ tour: TOUR, page: 0, days: [
      day('2099-07-10', { slots: 7, vedarSeats: true, taken: 2 }),
      day('2099-07-11', { slots: 4, vedarSeats: false }),
      day('2099-07-12', { slots: 7, vedarSeats: true, closed: true }),
    ] });
    expect(s.text).toContain(`открыта: мест 7 · ${VEDAR_SEATS_OPERATOR_TAG}, записано 2`);
    expect(s.text).toContain('открыта: мест 4\n');
    expect(count(s.text, VEDAR_SEATS_OPERATOR_TAG)).toBe(2); // одна пометка у числа и одна — в объяснении
    expect(count(s.text, VEDAR_SEATS_OPERATOR_CHAT_NOTE)).toBe(1);
  });

  it('открытых дат Ведара нет — объяснения нет, даже если закрытая дата помечена', () => {
    const s = datesScreen({ tour: TOUR, page: 0, days: [
      day('2099-07-11', { slots: 4, vedarSeats: false }),
      day('2099-07-12', { slots: 7, vedarSeats: true, closed: true }),
    ] });
    expect(s.text).not.toContain(VEDAR_SEATS_OPERATOR_TAG);
    expect(s.text).not.toContain(VEDAR_SEATS_OPERATOR_CHAT_NOTE);
  });
});
