/**
 * #3959: что видит и что проверяет одобрение тура (решения в #3957).
 *
 * Судится правило целиком, без базы: пробелы — все, по правилу готовности и
 * сезону; запрет — только у публикации и только по сезону и профилю.
 * Механика на настоящей базе — tests/integration/tour-moderation.pg.test.ts.
 */
import { describe, it, expect } from 'vitest';
import {
  PROFILE_BLOCKER, SEASON_BLOCKER_LABEL, SEASON_GAP, SEASON_GAP_LABEL,
  profileStatusWords, readinessOfContent, seasonRecorded, tourModerationGate, type TourGateInput,
} from '@/lib/tours/moderation-gate';
import { missingFields } from '@/lib/tours/readiness';
import { seasonDates } from '@/lib/tours/season';

/** Тур, готовый по правилу готовности, с сезоном. */
const FULL: TourGateInput['content'] = {
  title: 'Вулкан Горелый',
  description: 'Описание. '.repeat(40),
  photos: ['/images/tours/a.jpg'],
  base_price: '10000.00',
  duration_hours: '8.00',
  pickup_type: 'hotel_pickup',
  cancellation_policy: 'Бесплатная отмена за 3 дня.',
  latitude: '52.558',
  longitude: '158.03',
  season_start: '2027-06-01',
  season_end: '2027-09-30',
};

const gate = (o: Partial<TourGateInput> = {}) => tourModerationGate({
  tourId: '51', kind: 'publish', content: FULL, hasSchedule: false, profileStatus: 'approved', hasOperatorContact: true, ...o,
});
const codes = (list: Array<{ code: string }>) => list.map((g) => g.code);

describe('пробелы — правило готовности целиком', () => {
  it('готовый тур с сезоном: пробелов и запретов нет', () => {
    expect(gate()).toEqual({ gaps: [], blockers: [], profileStatus: 'approved' });
  });

  it('пробелы совпадают с missingFields на той же строке — правило одно', () => {
    const content = { ...FULL, photos: [], tour_image: null, cancellation_policy: '  ', latitude: null };
    const row = readinessOfContent('51', content, false);
    expect(codes(gate({ content, hasOperatorContact: false }).gaps)).toEqual(missingFields(row));
    expect(missingFields(row)).toEqual(['photos', 'cancellation_policy', 'coordinates', 'operator_contact']);
  });

  it('пробел говорит словами для человека, а не кодом поля', () => {
    const g = gate({ content: { ...FULL, photos: null } });
    expect(g.gaps).toEqual([{ code: 'photos', label: 'Нет ни одной фотографии' }]);
  });

  it('строка готовности из содержания: числа из базы строкой, главное фото без галереи, «как встречаются»', () => {
    const row = readinessOfContent('51', {
      ...FULL, photos: [], tour_image: '/images/tours/main.jpg', base_price: 'нет', duration_hours: null, pickup_type: 'вертолёт',
    }, true);
    expect(row).toMatchObject({ id: 51, photo_count: 1, base_price: null, duration_hours: null, pickup_type: null, has_coords: true });
    expect(readinessOfContent('51', FULL, true)).toMatchObject({ base_price: 10000, duration_hours: 8, pickup_type: 'hotel_pickup' });
  });

  it('правка тура на сайте показывает все пробелы, но не запирается ими', () => {
    const g = gate({ kind: 'edit', content: { ...FULL, photos: [], season_start: null }, profileStatus: 'pending' });
    expect(codes(g.gaps)).toEqual(['photos', SEASON_GAP]);
    expect(g.blockers).toEqual([]);
  });
});

describe('сезон: новый тур без календаря публикуется только с датами сезона', () => {
  it('нет календаря и нет сезона — пробел и запрет публикации', () => {
    const g = gate({ content: { ...FULL, season_start: null, season_end: null } });
    expect(g.gaps).toEqual([{ code: SEASON_GAP, label: SEASON_GAP_LABEL }]);
    expect(g.blockers).toEqual([{ code: SEASON_GAP, label: SEASON_BLOCKER_LABEL }]);
  });

  it('половина сезона — не сезон', () => {
    expect(codes(gate({ content: { ...FULL, season_end: null } }).blockers)).toEqual([SEASON_GAP]);
    expect(codes(gate({ content: { ...FULL, season_start: '' } }).blockers)).toEqual([SEASON_GAP]);
  });

  it('будущие даты в календаре — сезон не нужен', () => {
    const g = gate({ content: { ...FULL, season_start: null, season_end: null }, hasSchedule: true });
    expect(g.gaps).toEqual([]);
    expect(g.blockers).toEqual([]);
  });

  it('отметки «круглый год» нет: «только в сезон: нет» сезон не заменяет', () => {
    expect(codes(gate({ content: { ...FULL, season_start: null, season_end: null, seasonal_only: false } }).blockers)).toEqual([SEASON_GAP]);
  });

  it('конец раньше начала, битая дата, месяц без года — не сезон: правило одно с карточкой (seasonDates)', () => {
    for (const [start, end] of [['2027-11-01', '2027-02-28'], ['2027-02-30', '2027-09-30'], ['06', '09']]) {
      expect(seasonRecorded({ season_start: start, season_end: end }), `${start}…${end}`).toBe(false);
      expect(seasonRecorded({ season_start: start, season_end: end })).toBe(seasonDates(start, end) !== null);
      expect(codes(gate({ content: { ...FULL, season_start: start, season_end: end } }).blockers)).toEqual([SEASON_GAP]);
    }
    // Зимний сезон через Новый год — с годами, как в базе, — сезон.
    expect(seasonRecorded({ season_start: '2026-11-15', season_end: '2027-01-15' })).toBe(true);
  });

  it('сезон читается днём календаря из строки базы, формы и объекта времени', () => {
    expect(seasonRecorded({ season_start: '2027-06-01', season_end: '2027-09-30T00:00:00.000Z' })).toBe(true);
    expect(seasonRecorded({ season_start: new Date(2027, 5, 1), season_end: new Date(2027, 8, 30) })).toBe(true);
    expect(seasonRecorded({ season_start: 'июнь', season_end: '2027-09-30' })).toBe(false);
  });
});

describe('профиль: новый тур публикуется только у одобренного профиля', () => {
  it.each([
    ['pending', 'на проверке'],
    ['none', 'не подан на проверку'],
    ['rejected', 'отклонён'],
  ])('профиль «%s» — запрет публикации со словами «%s»', (status, words) => {
    const g = gate({ profileStatus: status });
    expect(g.blockers).toEqual([{
      code: PROFILE_BLOCKER,
      label: `Профиль владельца ${words}. Новый тур публикуется только после одобрения профиля.`,
    }]);
    // Профиль — запрет, а не пробел тура: в «Чего не хватает» его нет.
    expect(g.gaps).toEqual([]);
  });

  it('статус не записан или незнаком — запрет; «не записан» не равно «одобрен»', () => {
    expect(codes(gate({ profileStatus: null }).blockers)).toEqual([PROFILE_BLOCKER]);
    expect(profileStatusWords(null)).toBe('не записан');
    expect(profileStatusWords('active')).toBe('записан как «active»');
    expect(codes(gate({ profileStatus: 'active' }).blockers)).toEqual([PROFILE_BLOCKER]);
  });

  it('обе причины сразу — обе названы', () => {
    const g = gate({ profileStatus: 'pending', content: { ...FULL, season_start: null } });
    expect(codes(g.blockers)).toEqual([SEASON_GAP, PROFILE_BLOCKER]);
  });
});
