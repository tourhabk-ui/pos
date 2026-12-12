import { describe, expect, it } from 'vitest';
import { isIceMonth, isSalmonMonth, kamchatkaDateLabel, kamchatkaMonth } from '@/lib/fish/kamchatka-now';

describe('дата по Камчатке не зависит от пояса сервера', () => {
  it('вечер по UTC уже следующий день на Камчатке', () => {
    const d = new Date('2026-12-05T20:00:00Z');
    expect(kamchatkaDateLabel(d)).toBe('6 декабря');
    expect(kamchatkaMonth(d)).toBe(12);
  });
  it('граница месяца', () => {
    expect(kamchatkaMonth(new Date('2026-06-30T13:00:00Z'))).toBe(7);
    expect(kamchatkaDateLabel(new Date('2026-06-30T11:00:00Z'))).toBe('30 июня');
  });
  it('зима — декабрь–апрель, лосось — июнь–октябрь', () => {
    expect([12, 1, 4].every(isIceMonth) && !isIceMonth(5) && !isIceMonth(11)).toBe(true);
    expect(isSalmonMonth(6) && isSalmonMonth(10) && !isSalmonMonth(11) && !isSalmonMonth(5)).toBe(true);
  });
});
