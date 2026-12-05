import { describe, it, expect } from 'vitest';
import { acceptableRequestDate, isRealIsoDate, kamchatkaTodayIso, urlWithDate } from '@/lib/booking/date-param';
import { dateCardLabel } from '@/lib/tours/compact-dates';

describe('дата заявки в адресе', () => {
  it('сегодня по Камчатке — UTC+12', () => {
    expect(kamchatkaTodayIso(Date.parse('2026-12-05T13:00:00Z'))).toBe('2026-12-06');
    expect(kamchatkaTodayIso(Date.parse('2026-12-05T11:00:00Z'))).toBe('2026-12-05');
  });
  it('настоящая календарная дата', () => {
    expect(isRealIsoDate('2026-12-18')).toBe(true);
    expect(isRealIsoDate('2026-02-30')).toBe(false);
    expect(isRealIsoDate('18.12.2026')).toBe(false);
  });
  it('принимается дата не раньше сегодня и внутри сезона', () => {
    const today = '2026-12-06';
    expect(acceptableRequestDate('2026-12-18', { today })).toBe(true);
    expect(acceptableRequestDate('2026-12-06', { today })).toBe(true);
    expect(acceptableRequestDate('2026-12-05', { today })).toBe(false);
    expect(acceptableRequestDate('2026-12-18', { today, season: { from: '2027-06-01', to: '2027-09-30' } })).toBe(false);
    expect(acceptableRequestDate('2027-07-10', { today, season: { from: '2027-06-01', to: '2027-09-30' } })).toBe(true);
    expect(acceptableRequestDate('', { today })).toBe(false);
    expect(acceptableRequestDate(null, { today })).toBe(false);
    expect(acceptableRequestDate('<script>', { today })).toBe(false);
  });
  it('адрес: дата ставится и снимается, остальное и якорь не из #booking сохраняются', () => {
    expect(urlWithDate('/catalog/tours/x', '2026-12-18')).toBe('/catalog/tours/x?date=2026-12-18');
    expect(urlWithDate('/catalog/tours/x?date=2026-12-18#booking', '2026-12-20')).toBe('/catalog/tours/x?date=2026-12-20');
    expect(urlWithDate('/catalog/tours/x?utm_source=a&date=2026-12-18', '')).toBe('/catalog/tours/x?utm_source=a');
    expect(urlWithDate('/catalog/tours/x?date=2026-12-18#reviews', '2026-12-19')).toBe('/catalog/tours/x?date=2026-12-19#reviews');
  });
});

describe('дата для человека', () => {
  const now = Date.parse('2026-12-05T12:00:00Z');
  it('«18 декабря, пт» — год только если он не текущий', () => {
    expect(dateCardLabel('2026-12-18', now)).toBe('18 декабря, пт');
    expect(dateCardLabel('2027-01-15', now)).toBe('15 января 2027, пт');
  });
  it('мусор — пустая строка', () => {
    expect(dateCardLabel('', now)).toBe('');
    expect(dateCardLabel('2026-13-40', now)).toBe('');
  });
});
