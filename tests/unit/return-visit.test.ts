/**
 * Возврат без идентификатора (#4945): ярлык и неделя считаются на устройстве,
 * наружу уходят только они. Чистые функции — вызовом; хранилище — подставным.
 */
import { describe, it, expect } from 'vitest';
import { isoWeek, kamchatkaDay, markVisitDay, returnBucketOf, RETURN_STORAGE_KEY, COHORT_WEEK_RE } from '@/lib/analytics/return-visit';

function memStore(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m };
}

describe('ярлык по прошлому визиту', () => {
  it.each([
    [null, '2027-01-10', 'new'],
    [{ first: '2027-01-01', last: '2027-01-10' }, '2027-01-10', 'same_day'],
    [{ first: '2027-01-01', last: '2027-01-09' }, '2027-01-10', 'd1_7'],
    [{ first: '2027-01-01', last: '2027-01-03' }, '2027-01-10', 'd1_7'],
    [{ first: '2026-12-01', last: '2027-01-02' }, '2027-01-10', 'd8_30'],
    [{ first: '2026-11-01', last: '2026-12-01' }, '2027-01-10', 'd30_plus'],
    [{ first: '2027-01-01', last: '2027-01-20' }, '2027-01-10', 'new'],
  ] as const)('%j, сегодня %s → %s', (prev, today, bucket) => {
    expect(returnBucketOf(prev, today)).toBe(bucket);
  });
});

describe('неделя и сутки', () => {
  it('ISO-неделя на стыке лет', () => {
    expect(isoWeek('2027-01-01')).toBe('2026-W53');
    expect(isoWeek('2027-01-04')).toBe('2027-W01');
    expect(isoWeek('2021-01-03')).toBe('2020-W53');
    expect(COHORT_WEEK_RE.test(isoWeek('2026-06-15'))).toBe(true);
  });

  it('сутки — камчатские: 12:30 UTC 31.12 — уже 1.01', () => {
    expect(kamchatkaDay(new Date('2026-12-31T12:30:00Z'))).toBe('2027-01-01');
    expect(kamchatkaDay(new Date('2026-12-31T11:30:00Z'))).toBe('2026-12-31');
  });
});

describe('устройство хранит две даты и ничего больше', () => {
  it('первый визит — new, неделя первого дня, в хранилище только first и last', () => {
    const s = memStore();
    expect(markVisitDay(s, new Date('2027-01-05T00:00:00Z'))).toEqual({ bucket: 'new', cohortWeek: '2027-W01' });
    expect(JSON.parse(s.m.get(RETURN_STORAGE_KEY)!)).toEqual({ first: '2027-01-05', last: '2027-01-05' });
  });

  it('возврат через 9 дней — d8_30, неделя первого визита не меняется', () => {
    const s = memStore({ [RETURN_STORAGE_KEY]: JSON.stringify({ first: '2027-01-05', last: '2027-01-05' }) });
    expect(markVisitDay(s, new Date('2027-01-14T00:00:00Z'))).toEqual({ bucket: 'd8_30', cohortWeek: '2027-W01' });
    expect(JSON.parse(s.m.get(RETURN_STORAGE_KEY)!)).toEqual({ first: '2027-01-05', last: '2027-01-14' });
  });

  it('испорченное значение — как новый, и переписывается', () => {
    const s = memStore({ [RETURN_STORAGE_KEY]: '{"first":"вчера"}' });
    expect(markVisitDay(s, new Date('2027-01-05T00:00:00Z')).bucket).toBe('new');
  });

  it('хранилища нет или оно бросает — unknown, не new', () => {
    expect(markVisitDay(null)).toEqual({ bucket: 'unknown', cohortWeek: null });
    const throwing = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => undefined };
    expect(markVisitDay(throwing)).toEqual({ bucket: 'unknown', cohortWeek: null });
  });
});
