// @vitest-environment jsdom
/**
 * Бронь без ответа и обещания кабинета (#3960, план #3957, шаг 3, первый PR).
 *
 * Решение 30.11 в #3957: срок — 24 часа, автоотмены нет, «ответ поддержки за
 * 4 часа» убрать; справка пересказывает настоящую лестницу; подсказка
 * «партнер и почта» заменена общим текстом привязки канала в обоих местах;
 * оператору с Telegram — только правдивая строка «ответить во „Входящих“ чата
 * или в кабинете».
 *
 * Здесь — рендером и вызовом:
 *  - справка оператора называет те же часы, что исполняют кроны: порог
 *    напоминания и тихие часы — из тех же констант, что у кронов, порог
 *    Watchdog — из параметра его запроса;
 *  - заглушка брони оператору в Telegram — без «в MAX», со строкой ответа,
 *    только когда бронь ждёт его ответа;
 *  - подсказка администратору о брони без канала и находка Growth Scan — один
 *    текст, и названные в нём кнопки есть на экранах.
 * Тревогу владельцу с именами операторов судит настоящий PostgreSQL
 * (tests/integration/leads-followup.pg.test.ts).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

const { pdMock, teamMock, poolQuery } = vi.hoisted(() => ({ pdMock: vi.fn(), teamMock: vi.fn(), poolQuery: vi.fn() }));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: (...a: unknown[]) => pdMock(...a) }));
vi.mock('@/lib/operators/team-notify', () => ({ notifyTeam: (...a: unknown[]) => teamMock(...a) }));
vi.mock('@/lib/config', async (orig) => ({ ...(await orig<typeof import('@/lib/config')>()), getPublicBaseUrl: () => 'https://vedarai.ru' }));

import OperatorHelpClient from '@/app/hub/operator/help/_OperatorHelpClient';
import ChannelLinkPanel from '@/components/admin/ChannelLinkPanel';
import { PartnerChannelBanner } from '@/components/hub/PartnerChannelBanner';
import { notifyNewBooking } from '@/lib/notifications/operator-booking';
import {
  BOOKING_ANSWER_DEADLINE_HOURS, BOOKING_ANSWER_TELEGRAM_LINE, BOOKING_OPERATOR_NUDGE_HOURS, bookingAnswerLadder,
} from '@/lib/bookings/answer-ladder';
import { INBOX_REMIND_AFTER_MINUTES } from '@/lib/crm/inbox-reminders';
import { QUIET_FROM_HOUR, QUIET_TO_HOUR, isQuietHour } from '@/lib/crm/reminders';
import {
  ADMIN_CHANNEL_LINK_BUTTON, CONNECT_MAX_BUTTON, CONNECT_TELEGRAM_BUTTON, OPERATOR_CHANNEL_HOWTO,
} from '@/lib/partners/channel-howto';
import { PARTNER_EMAIL_BIND_CLOSED } from '@/lib/kuzmich/operator-chat';

const BOOKING = {
  booking_id: '77', tour_title: 'Авачинский', tourist_name: 'Анна Петрова', tourist_phone: '+79990001122',
  booking_date: '2099-07-01', participants: 2, final_price: 24000, operator_name: 'Вулкан Тур', via: 'website',
};
type Sent = { text: string; stub: string; buttons?: unknown; to?: unknown };
const sent = () => pdMock.mock.calls.map((c) => c[0] as Sent);

beforeEach(() => {
  pdMock.mockReset();
  teamMock.mockReset();
  pdMock.mockResolvedValue({ channel: 'telegram', delivered: true, reason: 'stub' });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('справка оператора: настоящая лестница, без автоотмены и без «ответа за 4 часа»', () => {
  const helpText = () => render(<OperatorHelpClient />).container.textContent ?? '';

  it('в «Важно знать» — ровно лестница: срок, напоминание, администратор, повтор, бронь не отменяется', () => {
    const t = helpText();
    for (const line of bookingAnswerLadder()) expect(t).toContain(line);
    expect(t).not.toMatch(/автоотмен/i);
    expect(t).not.toMatch(/в течение 4 часов|ответ в течение/i);
    expect(t).toContain('Подтвердите или отклоните в течение 24 часов');
    expect(bookingAnswerLadder()).toEqual([
      'Ответьте на бронь в течение 24 часов: подтвердите или отклоните.',
      'Через 2 часа без ответа — одно напоминание в ваш чат (MAX или Telegram). С 22:00 до 08:00 по Камчатке напоминания не уходят — придёт утром.',
      'Через 24 часа о брони без ответа узнаёт администратор Ведара.',
      'Через 48 часов — напоминание вам в чат, раз в сутки и не ночью.',
      'Сама бронь не отменяется: подтверждаете или отклоняете её вы.',
    ]);
  });

  it('часы справки — те, что исполняют кроны: напоминание «Входящих» и тихие часы', () => {
    expect(INBOX_REMIND_AFTER_MINUTES).toBe(120);
    // Тихие часы, которые называет справка, — те, что проверяет крон.
    const at = (kamHour: number) => new Date(Date.UTC(2026, 11, 2, (kamHour + 24 - 12) % 24));
    expect(isQuietHour(at(QUIET_FROM_HOUR))).toBe(true);
    expect(isQuietHour(at(QUIET_FROM_HOUR - 1))).toBe(false);
    expect(isQuietHour(at(QUIET_TO_HOUR - 1))).toBe(true);
    expect(isQuietHour(at(QUIET_TO_HOUR))).toBe(false);
  });

  it('часы справки — те, что исполняет Watchdog: срок и повтор оператору идут параметром его запросов', async () => {
    vi.resetModules();
    vi.doMock('@/lib/db-pool', () => ({ pool: { query: poolQuery } }));
    poolQuery.mockReset();
    poolQuery.mockResolvedValue({ rows: [] });
    const { runWatchdog } = await import('@/lib/agents/watchdog');
    await runWatchdog();
    const bookingQueries = poolQuery.mock.calls.filter(([sql]) => /booking_status = 'new'/.test(String(sql)) && /operator_bookings ob/.test(String(sql)));
    const params = bookingQueries.map(([, p]) => p as unknown[] | undefined);
    expect(params).toContainEqual([BOOKING_ANSWER_DEADLINE_HOURS]);
    expect(params).toContainEqual([BOOKING_OPERATOR_NUDGE_HOURS]);
    for (const [sql] of bookingQueries) expect(String(sql)).not.toMatch(/INTERVAL '(24|48) hours'/);
    vi.doUnmock('@/lib/db-pool');
  });
});

describe('оператору с Telegram — правдивая строка, где ответить', () => {
  it('бронь ждёт ответа: заглушка без «в MAX», контакты — в кабинете, строка ответа — одна', async () => {
    await notifyNewBooking({ ...BOOKING, booking_status: 'new', operator_category: 'operator', operator_telegram_chat_id: '555' });
    const op = sent().find((s) => s.to)!;
    expect(op.stub).toContain(BOOKING_ANSWER_TELEGRAM_LINE);
    expect(BOOKING_ANSWER_TELEGRAM_LINE).toBe('Ответить — во «Входящих» чата или в кабинете.');
    expect(op.stub).toContain('Имя и телефон туриста — в кабинете.');
    expect(op.stub).not.toMatch(/MAX/);
    expect(op.stub).not.toContain('Анна Петрова');
    expect(op.stub).not.toContain('+79990001122');
    // Текст для MAX — прежний, с контактами.
    expect(op.text).toContain('Анна Петрова');
  });

  it('бронь уже подтверждена (автоподтверждение) — отвечать не на что, строки нет', async () => {
    await notifyNewBooking({ ...BOOKING, booking_status: 'confirmed', operator_category: 'operator', operator_telegram_chat_id: '555' });
    expect(sent().find((s) => s.to)!.stub).not.toContain(BOOKING_ANSWER_TELEGRAM_LINE);
  });

  it('копии администратору и команде — прежняя заглушка, строки ответа оператору в ней нет', async () => {
    teamMock.mockResolvedValue({ state: 'sent', members: 1, delivered: 1, stubbed: 0 });
    await notifyNewBooking({ ...BOOKING, booking_status: 'new', operator_category: 'operator', operator_telegram_chat_id: '555', operator_partner_id: 'cab-1' });
    const admin = sent().find((s) => !s.to)!;
    expect(admin.stub).not.toContain(BOOKING_ANSWER_TELEGRAM_LINE);
    const [, team] = teamMock.mock.calls[0] as [string, Sent];
    expect(team.stub).toBe(admin.stub);
  });
});

describe('как подключить канал оператора — один текст, кнопки из него есть на экранах', () => {
  it('бронь без канала: администратору — действующий путь, без «партнер» и почты', async () => {
    await notifyNewBooking({ ...BOOKING, operator_phone: '+79990000000' });
    const handoff = sent().find((s) => s.text.includes('нет канала'))!;
    expect(handoff.text).toContain(OPERATOR_CHANNEL_HOWTO);
    expect(handoff.text).not.toMatch(/«партнер»|почту из профиля/);
  });

  it('находка Growth Scan о недостижимых операторах советует тот же текст', async () => {
    const { pickMoneyPathFindings } = await import('@/lib/agents/evo/growth-agent');
    const [finding] = pickMoneyPathFindings({
      unreachable_operators: [{ name: 'Вулкан Тур', live_tours: 3 }], operators_with_live_tours: 5, no_payment_way: false,
    });
    expect(finding?.suggestion).toBe(OPERATOR_CHANNEL_HOWTO);
  });

  it('кнопка, названная подсказкой, есть в карточке оператора в админке', () => {
    render(<ChannelLinkPanel partnerId="p-1" initialBound={{ telegram: false, max: false }} />);
    expect(screen.getByRole('button', { name: ADMIN_CHANNEL_LINK_BUTTON })).toBeTruthy();
    expect(OPERATOR_CHANNEL_HOWTO).toContain(`«${ADMIN_CHANNEL_LINK_BUTTON}»`);
  });

  it('кнопки, названные подсказкой и ответом бота, есть вверху кабинета', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const data = String(url).endsWith('/channel/link')
        ? { max: 'https://max.ru/vedar?start=x', telegram: 'https://t.me/vedar?start=x' }
        : { reachable: false, max: false, telegram: false };
      return { ok: true, status: 200, json: async () => ({ success: true, data }) };
    }));
    render(<PartnerChannelBanner />);
    expect(await screen.findByRole('link', { name: CONNECT_MAX_BUTTON })).toBeTruthy();
    expect(screen.getByRole('link', { name: CONNECT_TELEGRAM_BUTTON })).toBeTruthy();
    for (const label of [CONNECT_MAX_BUTTON, CONNECT_TELEGRAM_BUTTON]) {
      expect(OPERATOR_CHANNEL_HOWTO).toContain(`«${label}»`);
      expect(PARTNER_EMAIL_BIND_CLOSED).toContain(`«${label}»`);
    }
  });
});
