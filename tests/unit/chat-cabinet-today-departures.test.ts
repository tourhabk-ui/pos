import { describe, expect, it } from 'vitest';
import { todayScreen } from '@/lib/chat-cabinet/screens';
import type { InboxItem } from '@/lib/crm/inbox';
import { parseCabinetPress } from '@/lib/chat-cabinet/payload';
import type { DepartureCheck, DepartureWarning } from '@/lib/trips/departure-warnings';

const today = '2027-01-01';
const tomorrow = '2027-01-02';
const nowMs = Date.parse('2027-01-01T00:00:00Z');

const warning: DepartureWarning = {
  source: 'mchs', alertId: 'a1', level: 'red', title: 'Экстренное предупреждение (сильный ветер)', text: 'Ветер до 45 м/с.',
  from: tomorrow, to: '2027-01-04', territory: 'юг Елизовского округа', sourceTitle: 'МЧС по краю', sourceUrl: null, publishedAt: null,
};
const check = (over: Partial<DepartureCheck>): DepartureCheck => ({
  partnerId: 'p', tourId: 1, date: tomorrow, endDate: tomorrow, state: 'clear', warnings: [], unchecked: [], checkedAt: '2027-01-01T08:00:00Z', ...over,
});

describe('«Сегодня» партнёра в боте: выезды без числа людей', () => {
  it('у каждого выезда сегодня и завтра пишет «выезд есть» и сохраняет обстановку', () => {
    const departures = [
      { date: today, tourId: 1, title: 'Зеленовские озерки', confirmed: true, check: null, offerId: null },
      { date: tomorrow, tourId: 2, title: 'Два <вулкана>', confirmed: true, check: check({ state: 'warning', warnings: [warning] }), offerId: 'b3a1c2d4-0000-4000-8000-000000000001' },
      { date: tomorrow, tourId: 3, title: 'Рыбалка', confirmed: false, check: check({}), offerId: null },
    ];
    const item = {
      kind: 'lead', id: '1', created_at: '2027-01-01T00:00:00Z', title: 'Мыс Маячный', date: tomorrow, people: 5,
      contact_id: null, contact_name: null, waiting_minutes: 5,
    } as unknown as InboxItem;
    const s = todayScreen({
      inbox: { category: 'operator', items: [item], failed: [], response: {} as never, chat: { state: 'none' }, not_here: [] },
      departures, today, tomorrow, nowMs, owner: true, channel: 'max',
    });
    expect(s.text).toContain('«Зеленовские озерки» — выезд есть.');
    expect(s.text).toContain('«Два &lt;вулкана&gt;» — выезд есть; «Рыбалка» — есть заявки.');
    expect(s.text).toContain('Мыс Маячный');
    expect(s.text).not.toMatch(/\d+\s*чел/);
    expect(s.text).toContain('— обстановка: не прочиталась, это не «спокойно».');
    expect(s.text).toContain('— обстановка «Два &lt;вулкана&gt;»: <b>экстренное предупреждение МЧС на 2–4 января</b>: Сильный ветер. Ветер до 45 м/с. Источник: МЧС по краю, сводка Ведара 01.01 20:00. Решение о выезде — за вами.');
    expect(s.text).toContain('— обстановка «Рыбалка»: Предупреждений МЧС и KVERT и опасной погоды на эти дни нет.');
    // Перенос — только у выезда под предупреждением; календарь открывает мини-приложение.
    const move = s.rows.flat().filter((b) => b.text.startsWith('Перенести выезд'));
    expect(move.map((b) => b.text)).toEqual(['Перенести выезд 2 января']);
    expect('payload' in move[0]! && parseCabinetPress(move[0].payload)).toEqual({ kind: 'reschedule_start', tourId: '2', date: tomorrow });
    expect(s.rows.flat()).toContainEqual({ text: 'Календарь в приложении', app: 'op_cal' });
    expect(item.people).toBe(5);
  });

  it('менеджеру команды перенос не предлагается, в Telegram нет кнопки мини-приложения', () => {
    const d = [{ date: tomorrow, tourId: 2, title: 'Тур', confirmed: true, check: check({ state: 'warning', warnings: [warning] }), offerId: null }];
    const base = { inbox: { items: [], failed: [] } as never, departures: d, today, tomorrow, nowMs };
    expect(JSON.stringify(todayScreen({ ...base, owner: false, channel: 'max' }).rows)).not.toMatch(/Перенести|приложении/);
    const tg = JSON.stringify(todayScreen({ ...base, owner: true, channel: 'telegram' }).rows);
    expect(tg).toContain('Перенести выезд 2 января');
    expect(tg).not.toContain('приложении');
  });

  it('без выездов не пишет, что выезд есть', () => {
    const s = todayScreen({
      inbox: { items: [], failed: [] } as never,
      departures: [], today, tomorrow, nowMs,
    });
    expect(s.text).toContain('выездов и заявок нет.');
    expect(s.text).not.toContain('выезд есть');
  });
});
