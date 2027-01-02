import { describe, expect, it } from 'vitest';
import { todayScreen } from '@/lib/chat-cabinet/screens';
import type { InboxItem } from '@/lib/crm/inbox';

const today = '2027-01-01';
const tomorrow = '2027-01-02';
const nowMs = Date.parse('2027-01-01T00:00:00Z');

describe('«Сегодня» партнёра в боте: выезды без числа людей', () => {
  it('у каждого выезда сегодня и завтра пишет «выезд есть» и сохраняет обстановку', () => {
    const departures = [
      { date: today, tourId: 1, title: 'Зеленовские озерки', people: 3, bookings: 1, situation: null },
      { date: tomorrow, tourId: 2, title: 'Два <вулкана>', people: 7, bookings: 2, situation: { kind: 'risk' as const, line: 'предупреждение МЧС.', checkedAt: '2027-01-01T00:00:00Z' } },
      { date: tomorrow, tourId: 3, title: 'Рыбалка', people: 0, bookings: 1, situation: null },
    ];
    const item = {
      kind: 'lead', id: '1', created_at: '2027-01-01T00:00:00Z', title: 'Мыс Маячный', date: tomorrow, people: 5,
      contact_id: null, contact_name: null, waiting_minutes: 5,
    } as unknown as InboxItem;
    const s = todayScreen({
      inbox: { category: 'operator', items: [item], failed: [], response: {} as never, chat: { state: 'none' }, not_here: [] },
      departures, today, tomorrow, nowMs,
    });
    expect(s.text).toContain('«Зеленовские озерки» — выезд есть.');
    expect(s.text).toContain('«Два &lt;вулкана&gt;» — выезд есть; «Рыбалка» — выезд есть.');
    expect(s.text).toContain('Мыс Маячный');
    expect(s.text).not.toMatch(/\d+\s*чел/);
    expect(s.text).toContain('— обстановка «Два &lt;вулкана&gt;»: предупреждение МЧС.');
    expect(departures[0]!.people).toBe(3);
    expect(item.people).toBe(5);
  });

  it('без выездов не пишет, что выезд есть', () => {
    const s = todayScreen({
      inbox: { items: [], failed: [] } as never,
      departures: [], today, tomorrow, nowMs,
    });
    expect(s.text).toContain('подтверждённых выездов нет.');
    expect(s.text).not.toContain('выезд есть');
  });
});
