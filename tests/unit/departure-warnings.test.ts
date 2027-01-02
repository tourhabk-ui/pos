/**
 * Предупреждения выезда (#5013): совпадает и время, и место; отказ источника
 * и устаревшая сводка не читаются как «спокойно».
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn() } }));

import {
  checkDeparture, checkTourDepartures, daysWords, namedDays, situationWords, warningLevel, warningReason, warningTitle,
  type DepartureAlertRow, type DepartureCheckDeps,
} from '@/lib/trips/departure-warnings';
import type { ForecastResult } from '@/lib/planner/intelligence';

const NOW = Date.parse('2027-01-01T08:00:00Z'); // 20:00 по Камчатке
const SITE = { tourId: 7, title: 'Два вулкана', operatorId: 'p1', activityType: 'jeep', locationType: null, zone: 'avachinsky', lat: 53.2, lng: 158.8 };
const calm = (...dates: string[]): ForecastResult => ({
  ok: true, fetchedAt: '2027-01-01T07:00:00Z',
  days: dates.map((date) => ({ date, weatherCode: 1, windKmh: 10, description: 'ясно' })),
} as unknown as ForecastResult);
const WEEK = ['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05'];

const alert = (over: Partial<DepartureAlertRow> = {}): DepartureAlertRow => ({
  id: '1', alert_type: 'weather', severity: 2,
  title: 'Экстренное предупреждение на 2-4 января 2027 г. (комплекс метеоявлений)',
  description: 'Ветер в порывах до 45–50 м/с.', external_id: 'mchs/1', source_url: 'https://41.mchs.gov.ru/1',
  volcano_name: null, affected_zones: ['avachinsky'], affected_parks: null,
  published_at: '2027-01-01T05:00:00.000Z', expires_at: '2027-01-04T12:00:00.000Z', ...over,
});
const deps = (over: Partial<DepartureCheckDeps> & { rows?: DepartureAlertRow[]; forecast?: ForecastResult } = {}): DepartureCheckDeps => ({
  sources: { forecast: async () => over.forecast ?? calm(...WEEK), officials: async () => [], zone: async () => null },
  site: async () => SITE, alerts: async () => over.rows ?? [], staleFeeds: async () => [], now: () => NOW, ...over,
});

describe('дни предупреждения из заголовка', () => {
  it.each([
    ['Экстренное предупреждение на 2-4 января 2027 г. (ветер)', '2027-01-02', '2027-01-04'],
    ['О лавинной опасности, которая будет действовать со 2 по 5 января', '2027-01-02', '2027-01-05'],
    ['Экстренное предупреждение на 30 декабря - 2 января', '2026-12-30', '2027-01-02'],
    ['Экстренное предупреждение на 31 декабря 2026 г. - 2 января 2027 г.', '2026-12-31', '2027-01-02'],
    ['Предупреждение на ночь 3 и день 4 января', '2027-01-03', '2027-01-04'],
    ['Экстренное предупреждение на 2 января 2027 г. (метель)', '2027-01-02', '2027-01-02'],
  ])('%s', (title, from, to) => {
    expect(namedDays(title, '2027-01-01')).toEqual({ from, to });
  });
  it('числа, которые не даты, датами не становятся', () => {
    expect(namedDays('Подъём воды на 2 метра в реке', '2027-01-01')).toBeNull();
    expect(namedDays('Сильный ветер', '2027-01-01')).toBeNull();
  });
  it('период словами', () => {
    expect(daysWords('2027-01-02', '2027-01-04')).toBe('2–4 января');
    expect(daysWords('2026-12-30', '2027-01-02')).toBe('30 декабря – 2 января');
  });
});

describe('выезд и предупреждение', () => {
  it('пересеклись — предупреждение с источником, периодом и причиной словами', async () => {
    const c = await checkDeparture(7, '2027-01-02', 1, deps({ rows: [alert()] }));
    expect(c.state).toBe('warning');
    expect(c.partnerId).toBe('p1');
    expect(c.warnings[0]).toMatchObject({ source: 'mchs', alertId: '1', level: 'red', from: '2027-01-02', to: '2027-01-04', sourceUrl: 'https://41.mchs.gov.ru/1' });
    expect(warningTitle(c.warnings[0]!)).toBe('Экстренное предупреждение МЧС на 2–4 января');
    expect(warningReason(c.warnings[0]!)).toBe('экстренное предупреждение МЧС на 2–4 января (комплекс метеоявлений)');
  });
  it('другие дни — не относится; многодневный тур цепляет последним днём', async () => {
    expect((await checkDeparture(7, '2027-01-05', 1, deps({ rows: [alert()] }))).state).toBe('clear');
    expect((await checkDeparture(7, '2027-01-01', 1, deps({ rows: [alert()] }))).state).toBe('clear');
    expect((await checkDeparture(7, '2027-01-01', 2, deps({ rows: [alert()] }))).state).toBe('warning');
  });
  it('переизданное под новым номером — одно', async () => {
    const c = await checkDeparture(7, '2027-01-02', 1, deps({ rows: [alert(), alert({ id: '2' })] }));
    expect(c.warnings).toHaveLength(1);
  });
  it('опасный прогноз — на дату выезда, а не на сегодня', async () => {
    const forecast = calm(...WEEK) as Extract<ForecastResult, { ok: true }>;
    forecast.days[1]!.windKmh = 120;
    const m = await checkTourDepartures(7, ['2027-01-01', '2027-01-02'], 1, deps({ forecast }));
    expect(m.get('2027-01-01')!.state).toBe('clear');
    expect(m.get('2027-01-02')!.warnings[0]).toMatchObject({ source: 'weather', from: '2027-01-02' });
  });
});

describe('не прочиталось — не «спокойно»', () => {
  const boom = async () => { throw new Error('сбой'); };
  it.each<[string, Partial<DepartureCheckDeps> & { forecast?: ForecastResult }]>([
    ['предупреждения', { alerts: boom }],
    ['место тура', { site: boom }],
    ['время сводок', { staleFeeds: boom }],
    ['устаревшая сводка', { staleFeeds: async () => ['предупреждения МЧС'] }],
    ['прогноз', { forecast: { ok: false, reason: '429' } }],
    ['нет координат', { site: async () => ({ ...SITE, lat: null, lng: null }) }],
    ['нет района', { site: async () => ({ ...SITE, zone: null }) }],
  ])('%s', async (_n, over) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const c = await checkDeparture(7, '2027-01-02', 1, deps(over));
    expect(c.state).toBe('unchecked');
    expect(situationWords(c)).toContain('это не „спокойно“');
  });
  it('дальше прогноза — не проверено', async () => {
    const c = await checkDeparture(7, '2027-01-20', 1, deps());
    expect(c.state).toBe('unchecked');
    // Сводки прочитаны — «не прочиталась» было бы неправдой.
    expect(situationWords(c)).toBe('Предупреждений МЧС и KVERT на эти дни пока нет, прогноза погоды на эту дату ещё нет.');
  });
  it('опасность и непрочитанный источник — опасность с припиской', async () => {
    const c = await checkDeparture(7, '2027-01-02', 1, deps({ rows: [alert()], forecast: { ok: false, reason: '429' } }));
    expect(c.state).toBe('warning');
    expect(situationWords(c)).toContain('Проверка неполная');
  });
});

describe('уровень', () => {
  const ski = { activityType: 'ski', title: 'Скитур' };
  const jeep = { activityType: 'jeep', title: 'Выезд на джипе' };
  const all = ['avachinsky', 'northern', 'eastern', 'western'];
  const avalanche = alert({ alert_type: 'avalanche', title: 'Экстренное предупреждение на 2-5 января (лавинная опасность)', affected_zones: all });
  it('экстренное по району тура, KVERT и закрытие — красные', () => {
    expect(warningLevel(alert(), jeep)).toBe('red');
    expect(warningLevel(alert({ external_id: 'kvert-acc/x', severity: 1, title: 'Жёлтый код' }), jeep)).toBe('red');
    expect(warningLevel(alert({ alert_type: 'road_closure', title: 'Дорога закрыта' }), jeep)).toBe('red');
  });
  it('общее по краю — жёлтое; лавинное красное только лавинному туру', () => {
    expect(warningLevel(alert({ affected_zones: all }), jeep)).toBe('yellow');
    expect(warningLevel(avalanche, jeep)).toBe('yellow');
    expect(warningLevel(avalanche, ski)).toBe('red');
  });
});
