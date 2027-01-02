/**
 * «Сообщить, когда появится выезд» (#5034, часть 2): куда писать, что написано,
 * прогон по трём исходам каталога, дверь просьбы и кнопка — вызовом и рендером.
 * SQL — в tests/integration/tourist-cabinet.pg.test.ts.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({ query: vi.fn(), trip: vi.fn(), max: vi.fn(), tg: vi.fn(), mail: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: h.query } }));
vi.mock('@/lib/database', () => ({ query: h.query }));
vi.mock('@/lib/tours/trip-dates', () => ({ loadToursForTrip: h.trip }));
vi.mock('@/lib/notifications/max-channel', () => ({ maxSendToUser: h.max }));
vi.mock('@/lib/notifications/tg-send', () => ({ tgSend: h.tg }));
vi.mock('@/lib/notifications/email-service', () => ({ emailService: { sendEmail: h.mail } }));
vi.mock('@/lib/auth/middleware', () => ({ requireAuth: async () => ({ userId: 'u1', role: 'tourist' }) }));
vi.mock('@/lib/auth/tourist-helpers', () => ({ getTouristProfile: async () => ({ id: 'p1' }) }));

import { DepartureNotice } from '@/components/tours/DepartureNotice';
import { kamchatkaDate, shiftDate } from '@/lib/analytics/kamchatka-day';
import {
  ASK_NOTICE_SQL, CANCEL_NOTICE_SQL, CONTACTS_SQL, DONE_SQL, EXPIRE_SQL, MAX_TRIPS_PER_PERSON, OTHER_TRIPS_SQL, TAKE_SQL, WAITING_SQL,
  noticeText, runDepartureNotices, startAt,
} from '@/lib/wishlist/departure-notice';
import { noticeChannels } from '@/lib/wishlist/notice-delivery';

const nobody = { max_user_id: null, tg_chat_id: null, email: null };
const trip = { from: '2027-07-10', to: '2027-07-20' };
const wait = (id: string, person: string, tour_id: string, over: object = {}) =>
  ({ id, person, tour_id, title: `Тур ${tour_id}`, ...trip, ...nobody, max_user_id: '77', ...over });

/** Ответы базы по самому запросу; что взяли в работу — по списку номеров. */
function db(waiting: unknown[], over: Record<string, unknown> = {}) {
  h.query.mockImplementation(async (sql: string, args: unknown[]) => {
    if (sql in over) return over[sql];
    if (sql === WAITING_SQL) return { rows: waiting };
    if (sql === TAKE_SQL) return { rows: (args[0] as string[]).map((id) => ({ id })) };
    return { rows: [], rowCount: 0 };
  });
}
const calls = (sql: string) => h.query.mock.calls.filter(([s]) => s === sql).map(([, a]) => a);

beforeEach(() => {
  for (const f of Object.values(h)) f.mockReset();
  h.max.mockResolvedValue({ ok: true });
  h.tg.mockResolvedValue({ ok: true });
  h.mail.mockResolvedValue({ success: true });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('куда писать', () => {
  it('MAX, затем Telegram, затем почта; выданный при входе адрес почтой не считается', () => {
    expect(noticeChannels({ max_user_id: '1', tg_chat_id: '2', email: 'a@mail.ru' })).toEqual(['max', 'telegram', 'email']);
    expect(noticeChannels({ ...nobody, email: 'max_1@max.local' })).toEqual([]);
    expect(noticeChannels({ ...nobody, email: 'tg_1@telegram.local' })).toEqual([]);
    expect(noticeChannels({ ...nobody, email: 'deleted-1@deleted.invalid' })).toEqual([]);
  });
});

describe('сообщение', () => {
  it('дата и ссылка с датой; без даты — «подтвердит оператор»; это не бронь', () => {
    const t = noticeText(trip, [{ id: '5', title: 'Горелый', date: '2027-07-12' }, { id: '6', title: 'Сплав', date: null }]);
    expect(t).toContain('10–20 июля');
    expect(t).toMatch(/Горелый — выезд 12 июля\n\S+\/catalog\/tours\/5\?date=2027-07-12/);
    expect(t).toMatch(/Сплав — дату в эти дни подтвердит оператор\n\S+\/catalog\/tours\/6\n/);
    expect(t).toContain('Место не забронировано');
  });
  it('длинный список обрывается словами, а не молча', () => {
    const t = noticeText(trip, Array.from({ length: 13 }, (_, i) => ({ id: String(i), title: `Т${i}`, date: null })));
    expect(t).toContain('И ещё 3 — в избранном');
  });
});

describe('прогон', () => {
  it('одному человеку о двух турах — одно сообщение; тур без выезда ждёт дальше', async () => {
    db([wait('a', 'p1', '1'), wait('b', 'p1', '2'), wait('c', 'p1', '3'), wait('d', 'p2', '3')]);
    h.trip.mockResolvedValue({ state: 'ok', tours: { 1: '2027-07-12', 2: null } });
    const run = await runDepartureNotices();
    expect(h.trip).toHaveBeenCalledTimes(1);
    expect(h.max).toHaveBeenCalledTimes(1);
    expect(h.max.mock.calls[0][1]).toContain('Тур 1');
    expect(h.max.mock.calls[0][1]).toContain('Тур 2');
    expect(h.max.mock.calls[0][1]).not.toContain('Тур 3');
    expect(calls(DONE_SQL)).toEqual([[['a', 'b'], trip.from, trip.to]]);
    expect(run).toMatchObject({ waiting: 4, trips: 1, sent: 1, failed: 0, unread: 0 });
  });

  it('туры не прочитались — никому не пишем и просьбу не снимаем', async () => {
    db([wait('a', 'p1', '1')]);
    h.trip.mockResolvedValue({ state: 'failed' });
    expect(await runDepartureNotices()).toMatchObject({ trips: 1, unread: 1, sent: 0 });
    expect(h.max).not.toHaveBeenCalled();
    expect(calls(DONE_SQL)).toEqual([]);
  });

  it('MAX не принял — пишем на почту; не принял никто — просьба остаётся, адреса в логе нет', async () => {
    db([wait('a', 'p1', '1', { email: 'ivan@mail.ru' })]);
    h.trip.mockResolvedValue({ state: 'ok', tours: { 1: '2027-07-12' } });
    h.max.mockResolvedValue({ ok: false, error: 'нет диалога' });
    expect(await runDepartureNotices()).toMatchObject({ sent: 1, failed: 0 });
    expect(h.mail.mock.calls[0][0].to).toBe('ivan@mail.ru');

    h.query.mockClear();
    h.mail.mockResolvedValue({ success: false, error: '550 <ivan@mail.ru>: user unknown' });
    expect(await runDepartureNotices()).toMatchObject({ sent: 0, failed: 1 });
    expect(calls(DONE_SQL)).toEqual([]);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('ivan@mail.ru');
  });

  it('просьбу уже взял другой прогон — второго сообщения нет', async () => {
    db([wait('a', 'p1', '1')], { [TAKE_SQL]: { rows: [] } });
    h.trip.mockResolvedValue({ state: 'ok', tours: { 1: '2027-07-12' } });
    expect(await runDepartureNotices()).toMatchObject({ sent: 0, failed: 0 });
    expect(h.max).not.toHaveBeenCalled();
  });

  it('просьба берётся вместе с её днями: сменил или снял — прежнее сообщение не уйдёт', async () => {
    db([wait('a', 'p1', '1')]);
    h.trip.mockResolvedValue({ state: 'ok', tours: { 1: null } });
    await runDepartureNotices();
    expect(calls(TAKE_SQL)).toEqual([[['a'], trip.from, trip.to]]);
  });

  it('отметка не записалась — вторая попытка, остальные люди своё получают', async () => {
    db([wait('a', 'p1', '1'), wait('b', 'p2', '1')]);
    const base = h.query.getMockImplementation()!;
    let down = 2;
    h.query.mockImplementation(async (sql: string, args: unknown[]) => {
      if (sql === DONE_SQL && down-- > 0) throw Object.assign(new Error('x'), { code: '57P01' });
      return base(sql, args);
    });
    h.trip.mockResolvedValue({ state: 'ok', tours: { 1: null } });
    expect(await runDepartureNotices()).toMatchObject({ sent: 2, unmarked: 1 });
    expect(calls(DONE_SQL)).toHaveLength(3);
  });

  it('начинает каждый день с другой поездки: за месяц каждая из десяти бывает первой', () => {
    const firsts = new Set(Array.from({ length: 30 }, (_, i) => startAt(shiftDate('2027-01-01', i), 10)));
    expect(firsts.size).toBe(10);
    expect(startAt('2027-01-01', 0)).toBe(0);
  });

  it('название тура в письме и Telegram — текст, а не разметка', async () => {
    db([wait('a', 'p1', '1', { title: '<b>Тур</b>', max_user_id: null, tg_chat_id: '9' })]);
    h.trip.mockResolvedValue({ state: 'ok', tours: { 1: null } });
    await runDepartureNotices();
    expect(h.tg.mock.calls[0][1]).toContain('&lt;b&gt;Тур');
    expect(h.tg.mock.calls[0][2]).toEqual({ chatId: '9' });
  });
});

describe('крон', () => {
  const call = async (auth?: string) => {
    process.env.CRON_SECRET = 's3cret';
    const { GET } = await import('@/app/api/cron/wishlist-departures/route');
    return GET(new Request('http://localhost/api/cron/wishlist-departures', { headers: auth ? { Authorization: auth } : {} }) as never);
  };
  it('без ключа — 401; ни одна поездка не прочиталась — отказ, а не «выездов нет»', async () => {
    expect((await call()).status).toBe(401);
    db([wait('a', 'p1', '1')]);
    h.trip.mockResolvedValue({ state: 'failed' });
    expect((await call('Bearer s3cret')).status).toBe(500);
    h.trip.mockResolvedValue({ state: 'ok', tours: {} });
    expect((await call('Bearer s3cret')).status).toBe(200);
  });
});

describe('просьба', () => {
  const today = kamchatkaDate(new Date());
  const days = `${shiftDate(today, 30)}_${shiftDate(today, 40)}`;
  const patch = async (body: unknown) => {
    const { PATCH } = await import('@/app/api/tourist/wishlist/route');
    const res = await PATCH(new Request('http://localhost/api/tourist/wishlist', { method: 'PATCH', body: JSON.stringify(body) }) as never);
    return { status: res.status, json: await res.json() };
  };
  const contact = (c: object) => ({ rows: [{ ...nobody, ...c }] });

  it('записана и называет канал', async () => {
    db([], { [CONTACTS_SQL]: contact({ tg_chat_id: '9' }), [OTHER_TRIPS_SQL]: { rows: [{ n: 0 }] }, [ASK_NOTICE_SQL]: { rows: [], rowCount: 1 } });
    const r = await patch({ itemId: '5', trip: days });
    expect(r).toMatchObject({ status: 200, json: { data: { channel: 'telegram', notify_from: shiftDate(today, 30) } } });
    expect(calls(ASK_NOTICE_SQL)[0]).toEqual(['p1', '5', shiftDate(today, 30), shiftDate(today, 40)]);
  });
  it('писать некуда, поездок слишком много, тура нет в избранном — отказ словами, не «сообщим»', async () => {
    db([], { [CONTACTS_SQL]: contact({ email: 'max_1@max.local' }) });
    expect(await patch({ itemId: '5', trip: days })).toMatchObject({ status: 409, json: { error: expect.stringContaining('некуда') } });
    expect(calls(ASK_NOTICE_SQL)).toEqual([]);
    db([], { [CONTACTS_SQL]: contact({ max_user_id: '1' }), [OTHER_TRIPS_SQL]: { rows: [{ n: MAX_TRIPS_PER_PERSON }] } });
    expect((await patch({ itemId: '5', trip: days })).status).toBe(409);
    db([], { [CONTACTS_SQL]: contact({ max_user_id: '1' }), [OTHER_TRIPS_SQL]: { rows: [{ n: 0 }] } });
    expect((await patch({ itemId: '5', trip: days })).status).toBe(404);
  });
  it('прошедшие дни и чужой номер не принимаются; null снимает просьбу', async () => {
    db([], { [CANCEL_NOTICE_SQL]: { rows: [], rowCount: 1 } });
    expect((await patch({ itemId: '5', trip: '2020-01-01_2020-01-05' })).status).toBe(400);
    expect((await patch({ itemId: 'x', trip: days })).status).toBe(400);
    expect(await patch({ itemId: '5', trip: null })).toMatchObject({ status: 200, json: { data: { notify_from: null } } });
  });
});

describe('кнопка', () => {
  const show = (over: Partial<React.ComponentProps<typeof DepartureNotice>> = {}) => {
    const onChange = vi.fn();
    render(<DepartureNotice tourId="5" trip={trip} noDeparture waiting={null} onChange={onChange} {...over} />);
    return onChange;
  };
  const answer = (status: number, body: unknown) => {
    const f = vi.fn(async () => ({ ok: status < 400, status, json: async () => body }));
    vi.stubGlobal('fetch', f);
    return f;
  };

  it('есть только там, где на дни поездки выезда нет', () => {
    show({ noDeparture: false });
    show({ trip: null, noDeparture: false });
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('нажатие шлёт дни поездки и говорит родителю', async () => {
    const f = answer(200, { success: true, data: { channel: 'max' } });
    const onChange = show();
    fireEvent.click(screen.getByRole('button', { name: 'Сообщить, если появится выезд' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(trip));
    const [, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ itemId: '5', trip: '2027-07-10_2027-07-20' });
  });
  it('отказ сервера — его словами, просьба записанной не считается', async () => {
    answer(409, { success: false, error: 'Ведару некуда вам написать.' });
    const onChange = show();
    fireEvent.click(screen.getByRole('button'));
    expect((await screen.findByRole('alert')).textContent).toContain('некуда');
    expect(onChange).not.toHaveBeenCalled();
  });
  it('вход устарел — сказано войти снова, английский ответ Edge человеку не показан', async () => {
    answer(401, { error: 'Unauthorized' });
    const onChange = show();
    fireEvent.click(screen.getByRole('button'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Войдите снова');
    expect(alert.textContent).not.toContain('Unauthorized');
    expect(onChange).not.toHaveBeenCalled();
  });
  it('просьба видна без выбранных дней и отменяется', async () => {
    answer(200, { success: true, data: {} });
    const onChange = show({ trip: null, noDeparture: false, waiting: trip });
    expect(screen.getByRole('status').textContent).toContain('Ждём выезд 10–20 июля');
    fireEvent.click(screen.getByRole('button', { name: 'Не сообщать' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(null));
  });
  it('выезд на эти дни нашёлся — «ждём» рядом с ним нет', () => {
    show({ noDeparture: false, waiting: trip });
    expect(screen.queryByText(/Ждём/)).toBeNull();
  });
});

it('прошедшие просьбы снимаются до чтения', async () => {
  db([]);
  await runDepartureNotices();
  expect(h.query.mock.calls.map(([s]) => s).slice(0, 2)).toEqual([EXPIRE_SQL, WAITING_SQL]);
});
