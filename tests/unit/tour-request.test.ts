// @vitest-environment node
/**
 * Короткая заявка гостя на тур (30.12) — сервис и дверь вызовом:
 *  - заявка уходит оператору тура и ждёт подтверждения контакта;
 *  - дата по желанию; с датой — те же правила, что у заявки ИИ-агента;
 *  - «мест нет», «вне сезона», «парк закрыт» и «не прочиталось» — разные
 *    отказы, и заявки нет ни в одном;
 *  - вход дверь не просит, согласия требует; на повтор второй раз не уведомляет.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  query: vi.fn(), avail: vi.fn(), schedule: vi.fn(), closed: vi.fn(), park: vi.fn(), facts: vi.fn(),
  recent: vi.fn(), create: vi.fn(), notify: vi.fn(), verify: vi.fn(), entry: vi.fn(), key: vi.fn(), user: vi.fn(),
}));
/** Закрыл ли дату сам партнёр (#5013): по умолчанию — нет. */
const partnerClosed = vi.hoisted(() => ({ hit: false as boolean | null }));
vi.mock('@/lib/tours/closed-days', async (original) => ({
  ...(await original<typeof import('@/lib/tours/closed-days')>()), hitsPartnerClosure: async () => partnerClosed.hit,
}));
vi.mock('@/lib/db-pool', () => ({ pool: { query: m.query } }));
vi.mock('@/lib/planner/data', () => ({ createPlannerCache: () => ({}), fetchAvailabilityForTour: m.avail }));
vi.mock('@/lib/seat-requests/service', () => ({ tourKeepsSchedule: m.schedule }));
vi.mock('@/lib/tours/date-closure', () => ({ isClosedByPlatform: m.closed }));
vi.mock('@/lib/mcp/booking-park-note', () => ({ checkBookingPark: m.park }));
vi.mock('@/lib/mcp/booking-capacity', async (orig) => ({ ...(await orig<object>()), loadTourGroupFacts: m.facts }));
vi.mock('@/lib/leads/create', () => ({ createLeadDetailed: m.create, findRecentLeadByCommentPrefix: m.recent }));
vi.mock('@/lib/notifications/lead-notify', () => ({ notifyOperatorNewLead: m.notify }));
vi.mock('@/lib/leads/contact-verify-service', () => ({ issueLeadContactVerify: m.verify, releaseLeadVerifiedAtEntry: m.entry }));
vi.mock('@/lib/auth/jwt', async (orig) => ({ ...(await orig<object>()), getUserFromRequest: m.user }));
vi.mock('@/lib/mcp/request-status', async (orig) => ({ ...(await orig<object>()), issueRequestKey: m.key }));

import { sendTourRequest, tourRequestRefusal, type TourRequestInput } from '@/lib/requests/tour-request';
import { tourRequestPrefix } from '@/lib/requests/tour-date-question';
import { PLATFORM_CLOSED_LEAD_NOTE } from '@/lib/mcp/booking-closed-date';
import { POST } from '@/app/api/leads/tour-request/route';

const TOUR = {
  id: '27', title: 'Мутновский', operator_id: 'op-1', operator_name: 'Берег',
  season_start: null as string | null, season_end: null as string | null, duration_type: 'day', multi_day_count: null, duration_hours: 10,
};
const DAY = '2099-07-10';
const INPUT: TourRequestInput = {
  tourId: 27, date: DAY, participants: 2, name: 'Анна', phone: '+79141234567', comment: 'с детьми',
  consent: { at: new Date(), ip: '203.0.113.5', source: 'tour-form', version: 'v' } as TourRequestInput['consent'],
};
const lead = () => m.create.mock.calls[0]![0] as { comment: string; source_data: Record<string, unknown> } & Record<string, unknown>;

let ip = 0;
const send = (body: Record<string, unknown>) => {
  ip += 1;
  return POST(new NextRequest('https://vedarai.ru/api/leads/tour-request', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': `10.78.0.${ip}` },
    body: JSON.stringify({ tour_id: 27, booking_date: null, participants_count: 2, tourist_name: 'Анна', tourist_phone: '8 914 123-45-67', pd_consent: true, ...body }),
  }));
};

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset();
  m.query.mockResolvedValue({ rows: [TOUR] });
  m.avail.mockResolvedValue([{ remaining: 5, vedarSeats: false }]);
  m.schedule.mockResolvedValue(true);
  m.closed.mockResolvedValue(false);
  m.park.mockResolvedValue({ closed: null, note: '' });
  m.facts.mockResolvedValue({ max: 8, unlimited: false, activityType: 'jeep' });
  m.recent.mockResolvedValue(null);
  m.create.mockResolvedValue({ id: 'l1', created: true });
  m.notify.mockResolvedValue({ delivered: true });
  m.entry.mockResolvedValue(undefined);
  m.verify.mockResolvedValue({ max_link: 'https://max.ru/b?start=lv_x', telegram_link: 'https://t.me/b?start=lv_x', code: 'lv_x' });
  m.key.mockResolvedValue('k'.repeat(32));
  m.user.mockResolvedValue(null);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('что записано', () => {
  it('без даты: оператору тура, контакт ждёт подтверждения, календарь не спрашивается', async () => {
    expect(await sendTourRequest({ ...INPUT, date: null })).toMatchObject({ state: 'sent', created: true, operatorId: 'op-1' });
    expect(m.avail).not.toHaveBeenCalled();
    expect(lead()).toMatchObject({ operator_id: 'op-1', contact_verify: 'required', phone: INPUT.phone, source_data: { form: 'tour-request', tour_id: '27', participants: 2 } });
    expect(lead().source_data).not.toHaveProperty('date');
    expect(lead().comment).toBe('[Заявка на тур] Тур "Мутновский" (ID27), дата не выбрана, участников 2. с детьми');
  });

  it('с датой: общий с ИИ-агентом префикс — повтор узнаётся между дверями', async () => {
    await sendTourRequest(INPUT);
    expect(lead().comment.startsWith(tourRequestPrefix('Мутновский', '27', DAY))).toBe(true);
    m.create.mockClear();
    m.recent.mockResolvedValue('l0');
    expect(await sendTourRequest({ ...INPUT, verifiedVia: 'max' })).toMatchObject({ state: 'sent', leadId: 'l0', created: false });
    expect(m.recent).toHaveBeenCalledWith(INPUT.phone, tourRequestPrefix('Мутновский', '27', DAY), { releasedOnly: true });
    expect(m.create).not.toHaveBeenCalled();
  });

  it('дату закрыл сам партнёр: заявки нет и у тура без расписания; не прочиталось — «не знаю»; закрыл в миг записи — тоже отказ', async () => {
    m.schedule.mockResolvedValue(false);
    partnerClosed.hit = true;
    expect(await sendTourRequest(INPUT)).toEqual({ state: 'no_seats', remaining: 0 });
    partnerClosed.hit = null;
    expect(await sendTourRequest(INPUT)).toEqual({ state: 'unknown' });
    partnerClosed.hit = false;
    expect(m.create).not.toHaveBeenCalled();
    const { TourDateClosedError } = await import('@/lib/tours/closed-days');
    m.create.mockRejectedValueOnce(new TourDateClosedError());
    expect(await sendTourRequest(INPUT)).toMatchObject({ state: 'no_seats' });
  });

  it('гость чужую заявку по телефону не находит: своя заявка каждый раз', async () => {
    m.recent.mockResolvedValue('l0');
    expect(await sendTourRequest(INPUT)).toMatchObject({ leadId: 'l1', created: true });
    expect(m.recent).not.toHaveBeenCalled();
    expect(lead().distinct).toBe(true);
  });

  it('дату закрыл Ведар — вопрос оператору; календаря нет — заявка; группа больше тура — запрос на всю группу', async () => {
    m.avail.mockResolvedValue([]);
    m.closed.mockResolvedValue(true);
    await sendTourRequest(INPUT);
    expect(lead().comment).toContain(PLATFORM_CLOSED_LEAD_NOTE);
    expect(lead().source_data).toMatchObject({ date_closed_by: 'platform' });
    m.create.mockClear();
    m.closed.mockResolvedValue(false);
    m.schedule.mockResolvedValue(false);
    expect(await sendTourRequest(INPUT)).toMatchObject({ state: 'sent' });
    m.create.mockClear();
    m.schedule.mockResolvedValue(true);
    m.avail.mockResolvedValue([{ remaining: 5, vedarSeats: false }]);
    await sendTourRequest({ ...INPUT, participants: 20 });
    expect(lead().source_data).toMatchObject({ group_over_seats: true, seats_on_date: 5 });
  });
});

describe('отказы: каждый своими словами, заявки нет', () => {
  const none = async (input: TourRequestInput, state: string, words: RegExp, status: number) => {
    const out = await sendTourRequest(input);
    expect(out.state).toBe(state);
    const r = tourRequestRefusal(out);
    expect(r?.status).toBe(status);
    expect(r?.error).toMatch(words);
    expect(m.create).not.toHaveBeenCalled();
  };
  it('закрытая дата — отказ без числа мест; людей больше записанных — заявка, не отказ', async () => {
    m.avail.mockResolvedValue([]);
    await none(INPUT, 'no_seats', /не принимает/, 422);
    expect(String(m.create.mock.calls)).not.toMatch(/свободно мест/);
    m.avail.mockResolvedValue([{ remaining: 1, vedarSeats: false }]);
    expect(await sendTourRequest(INPUT)).toMatchObject({ state: 'sent' });
    expect(lead().comment).not.toMatch(/свободно мест: \d/);
    m.create.mockClear();
    m.avail.mockResolvedValue([{ remaining: 1, vedarSeats: true }]);
    expect(await sendTourRequest(INPUT)).toMatchObject({ state: 'sent' });
    expect(lead().comment).not.toMatch(/свободно \d/);
  });
  it('вне сезона, парк закрыт, дата прошла, даты нет, тура нет', async () => {
    m.avail.mockResolvedValue([]);
    m.schedule.mockResolvedValue(false);
    m.query.mockResolvedValue({ rows: [{ ...TOUR, season_start: '2099-08-01', season_end: '2099-09-30' }] });
    await none(INPUT, 'out_of_season', /сезон/i, 422);
    m.park.mockResolvedValue({ closed: 'Парк закрыт до мая.', note: '' });
    await none(INPUT, 'route_closed', /Парк закрыт до мая/, 422);
    await none({ ...INPUT, date: '2020-01-01' }, 'past', /прошла/, 422);
    await none({ ...INPUT, date: '2099-02-30' }, 'bad_date', /нет в календаре/, 400);
    m.query.mockResolvedValue({ rows: [] });
    await none(INPUT, 'no_tour', /тура на Ведаре нет/, 404);
  });
  it('не прочиталось — «не удалось проверить», а не «мест нет»', async () => {
    m.query.mockRejectedValueOnce(Object.assign(new Error('x'), { code: '57014' }));
    await none(INPUT, 'unknown', /Не удалось проверить/, 503);
    m.avail.mockRejectedValueOnce(new Error('x'));
    await none(INPUT, 'unknown', /Не удалось проверить/, 503);
    m.avail.mockResolvedValue([]);
    m.schedule.mockResolvedValueOnce(null);
    await none(INPUT, 'unknown', /Не удалось проверить/, 503);
    m.closed.mockResolvedValueOnce(null);
    await none(INPUT, 'unknown', /Не удалось проверить/, 503);
  });
});

describe('дверь', () => {
  it('гость: 201, ссылки подтверждения и страница; рабочему чату — «контакт не подтверждён»', async () => {
    const res = await send({});
    expect(res.status).toBe(201);
    const { data } = await res.json() as { data: { message: string; page: string; verify: { code: string } } };
    expect(data.verify.code).toBe('lv_x');
    expect(data.page).toContain('k'.repeat(32));
    expect(data.message).toMatch(/когда вы подтвердите контакт.*не бронь/);
    expect(lead().phone).toBe('+79141234567');
    expect(m.notify).toHaveBeenCalledWith(expect.objectContaining({ leadId: 'l1', awaitingContact: true, forPartner: { name: 'Берег', outcome: null } }));
    expect(m.entry).not.toHaveBeenCalled();
  });

  it('вошедший через MAX: контакт подтверждён при записи и выдан оператору', async () => {
    m.user.mockResolvedValue({ userId: 'u1' });
    m.query.mockImplementation(async (sql: string) => ({ rows: /FROM users/.test(sql) ? [{ mx: true, tg: false }] : [TOUR] }));
    m.verify.mockResolvedValue(null);
    const res = await send({});
    expect(lead().contact_verify).toBe('max');
    expect(m.entry).toHaveBeenCalledWith('l1', 'max');
    expect((await res.json() as { data: { message: string } }).data.message).toMatch(/отправлена оператору/);
  });

  it('ключ подтверждения не создался — «оператор не видит», а не «отправлена»', async () => {
    m.verify.mockResolvedValue(null);
    const { data } = await (await send({})).json() as { data: { message: string } };
    expect(data.message).toMatch(/оператор заявку пока не видит/);
    expect(data.message).not.toMatch(/отправлена оператору/);
  });

  it('повтор вошедшего через MAX: ответ тот же, второго уведомления нет, ключ переписку не открывает', async () => {
    m.user.mockResolvedValue({ userId: 'u1' });
    m.query.mockImplementation(async (sql: string) => ({ rows: /FROM users/.test(sql) ? [{ mx: true, tg: false }] : [TOUR] }));
    m.verify.mockResolvedValue(null);
    const first = await (await send({})).json();
    m.notify.mockClear();
    m.recent.mockResolvedValue('l1');
    expect(await (await send({})).json()).toEqual(first);
    expect(m.notify).not.toHaveBeenCalled();
    expect(m.key).toHaveBeenLastCalledWith({ leadId: 'l1' }, expect.anything(), { opensChat: false });
  });

  it('без согласия и с негодным телефоном заявки нет, поле названо', async () => {
    for (const [body, field] of [[{ pd_consent: false }, 'pd_consent'], [{ tourist_phone: '0000000' }, 'tourist_phone'], [{ tourist_name: 'А' }, 'tourist_name']] as const) {
      const res = await send(body);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ success: false, created: false, field });
    }
    expect(m.create).not.toHaveBeenCalled();
  });
});
