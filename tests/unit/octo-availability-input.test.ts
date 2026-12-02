// @vitest-environment node
/**
 * OCTO: что канал реселлеров принимает о туре и датах (проверка пишущих
 * маршрутов 02.12, lib/octo/availability-input).
 *
 * До этого дня диапазон дат наличия не был ограничен, дата 2026-02-30
 * проходила проверку вида и падала в SQL, а дата брони бралась тремя
 * последними кусками `availabilityId` по дефисам. Здесь — чистые правила;
 * отбор по ключу, календарь и холды на настоящем PostgreSQL —
 * tests/integration/octo-key-binding.pg.test.ts.
 */
import { describe, it, expect } from 'vitest';
import {
  OCTO_AVAILABILITY_MAX_DAYS, availabilityIdOf, dateOfAvailabilityId, daySpan, freesaleDays, isRowId,
} from '@/lib/octo/availability-input';
import { AvailabilityCheckSchema, BookingCreateSchema } from '@/lib/octo/schemas';
import { mapAvailability, mapFreesaleAvailability } from '@/lib/octo/mappers';

const ONE_DAY = { duration_type: null, multi_day_count: null, duration_hours: 6 };
const NO_SEASON = { season_start: null, season_end: null, ...ONE_DAY };

describe('номер тура и опции', () => {
  it('строка цифр — номер; всё остальное — нет', () => {
    for (const ok of ['1', '62', '123456789012345678']) expect(isRowId(ok), ok).toBe(true);
    for (const bad of ['', 'abc', '12a', '-1', '1.5', ' 1', '1 ', '1234567890123456789', "1'; DROP TABLE x;--", 'default']) {
      expect(isRowId(bad), bad).toBe(false);
    }
  });

  it('ведущие нули — не номер: «007» база прочла бы как 7, а строки сравнились бы как разные', () => {
    for (const bad of ['0', '07', '007', '00']) expect(isRowId(bad), bad).toBe(false);
    // Арабско-индийские цифры — тоже не номер: в базу идут только ASCII-цифры.
    expect(isRowId('٧')).toBe(false);
    expect(isRowId('7\n')).toBe(false);
  });
});

describe('номер наличия: строит и читает одна пара функций', () => {
  it('выданный номер читается обратно в день выезда', () => {
    const id = availabilityIdOf('62', '7', '2031-07-15');
    expect(id).toBe('62-7-2031-07-15');
    expect(dateOfAvailabilityId(id, '62', '7')).toBe('2031-07-15');
  });

  it('тот же номер выдают мапперы наличия', () => {
    const row = { date: '2031-07-15', available_slots: 8, booked_slots: 0, base_price_override: null, base_price: 100 };
    expect(mapAvailability(row, '62', '7').id).toBe(availabilityIdOf('62', '7', '2031-07-15'));
    expect(mapFreesaleAvailability('2031-07-15', '62', '7', 100).id).toBe(availabilityIdOf('62', '7', '2031-07-15'));
  });

  it('чужой тур, чужая опция, мусор, хвост и несуществующий день — не номер', () => {
    for (const id of [
      'abc',
      'x-2020-01-01',
      '63-7-2031-07-15',
      '62-8-2031-07-15',
      '62-7-2031-02-30',
      '62-7-2031-07-15-хвост',
      '62-7-2031-7-5',
      '62-7-',
      '62-72031-07-15',
      '',
    ]) {
      expect(dateOfAvailabilityId(id, '62', '7'), id).toBeNull();
    }
  });

  it('номер тура — часть номера наличия целиком, а не его начало', () => {
    // «6» — начало «62»: наличие тура 62 не должно читаться как наличие тура 6.
    expect(dateOfAvailabilityId('62-7-2031-07-15', '6', '7')).toBeNull();
    expect(dateOfAvailabilityId('6-27-2031-07-15', '6', '2')).toBeNull();
  });
});

describe('диапазон дат наличия', () => {
  const body = (localDateStart: string, localDateEnd: string) =>
    AvailabilityCheckSchema.safeParse({ productId: '62', optionId: '7', localDateStart, localDateEnd });
  const words = (r: ReturnType<typeof body>) => (r.success ? [] : r.error.issues.map((i) => i.message));

  it('число дней считается с обоими краями; кривая дата — не число', () => {
    expect(daySpan('2031-07-01', '2031-07-01')).toBe(1);
    expect(daySpan('2031-01-01', '2031-12-31')).toBe(365);
    expect(daySpan('2032-01-01', '2032-12-31')).toBe(366);
    expect(Number.isNaN(daySpan('2031-02-30', '2031-03-01'))).toBe(true);
  });

  it('обычный запрос проходит; ровно предел дней — тоже', () => {
    expect(body('2031-07-01', '2031-07-31').success).toBe(true);
    expect(body('2031-07-01', '2031-07-01').success).toBe(true);
    expect(daySpan('2031-01-01', '2032-01-01')).toBe(OCTO_AVAILABILITY_MAX_DAYS);
    expect(body('2031-01-01', '2032-01-01').success).toBe(true);
  });

  it('на день больше предела — отказ; «с первого года по 9999-й» — отказ', () => {
    expect(words(body('2031-01-01', '2032-01-02')).join()).toContain(`must not exceed ${OCTO_AVAILABILITY_MAX_DAYS} days`);
    expect(words(body('0001-01-01', '9999-12-31')).join()).toContain('must not exceed');
  });

  it('несуществующий день — отказ словами «не дата», а не ошибка сервера', () => {
    for (const [a, b] of [['2031-02-01', '2031-02-30'], ['2031-13-01', '2031-13-05'], ['2031-00-10', '2031-01-10']]) {
      const r = body(a, b);
      expect(r.success, `${a}..${b}`).toBe(false);
      expect(words(r).join()).toContain('Not a calendar date');
    }
  });

  it('начало позже конца — отказ', () => {
    expect(words(body('2031-07-31', '2031-07-01')).join()).toContain('must not be after');
  });

  it('длина номеров ограничена', () => {
    const long = 'x'.repeat(200);
    expect(AvailabilityCheckSchema.safeParse({ productId: long, optionId: '7', localDateStart: '2031-07-01', localDateEnd: '2031-07-02' }).success).toBe(false);
    expect(BookingCreateSchema.safeParse({
      productId: '62', optionId: '7', availabilityId: long,
      unitItems: [{ unitId: 'ADULT' }], contact: { fullName: 'Турист', phoneNumber: '+70000000000' },
    }).success).toBe(false);
  });
});

describe('свободные дни тура без календаря', () => {
  it('прошедшие дни не называются: счёт идёт от сегодняшнего', () => {
    expect(freesaleDays(NO_SEASON, '2031-07-01', '2031-07-05', '2031-07-03')).toEqual(['2031-07-03', '2031-07-04', '2031-07-05']);
    expect(freesaleDays(NO_SEASON, '2020-01-01', '2020-01-10', '2031-07-03')).toEqual([]);
  });

  it('сезон записан и впереди — только его дни', () => {
    const tour = { season_start: '2031-06-01', season_end: '2031-09-30', ...ONE_DAY };
    expect(freesaleDays(tour, '2031-05-30', '2031-06-02', '2031-01-10')).toEqual(['2031-06-01', '2031-06-02']);
    expect(freesaleDays(tour, '2031-09-29', '2031-10-03', '2031-01-10')).toEqual(['2031-09-29', '2031-09-30']);
    expect(freesaleDays(tour, '2031-11-01', '2031-11-10', '2031-01-10')).toEqual([]);
  });

  it('многодневный тур: последний день выезда — тот, с которого поездка кончится в сезоне', () => {
    const tour = { season_start: '2031-06-01', season_end: '2031-09-30', duration_type: 'multi_day', multi_day_count: 8, duration_hours: null };
    expect(freesaleDays(tour, '2031-09-20', '2031-09-30', '2031-01-10')).toEqual(['2031-09-20', '2031-09-21', '2031-09-22', '2031-09-23']);
  });

  it('сезон не записан или прошёл — окна нет, дни идут от сегодняшнего', () => {
    const past = { season_start: '2030-06-01', season_end: '2030-09-30', ...ONE_DAY };
    expect(freesaleDays(past, '2031-07-01', '2031-07-02', '2031-01-10')).toEqual(['2031-07-01', '2031-07-02']);
    expect(freesaleDays(NO_SEASON, '2031-07-01', '2031-07-02', '2031-01-10')).toEqual(['2031-07-01', '2031-07-02']);
  });

  it('число дней ограничено и здесь, не только в схеме запроса', () => {
    const days = freesaleDays(NO_SEASON, '2031-01-01', '2099-12-31', '2031-01-01');
    expect(days).toHaveLength(OCTO_AVAILABILITY_MAX_DAYS);
    expect(days[0]).toBe('2031-01-01');
  });

  it('день, закрытый в календаре, свободным не называется', () => {
    const closed = new Set(['2031-07-02', '2031-07-04']);
    expect(freesaleDays(NO_SEASON, '2031-07-01', '2031-07-05', '2031-01-10', closed))
      .toEqual(['2031-07-01', '2031-07-03', '2031-07-05']);
    // Закрытые дни не дают обойти предел работы цикла.
    const all = new Set<string>();
    for (let ms = Date.parse('2031-01-01T00:00:00Z'), i = 0; i < 400; i++, ms += 86_400_000) {
      all.add(new Date(ms).toISOString().slice(0, 10));
    }
    expect(freesaleDays(NO_SEASON, '2031-01-01', '2099-12-31', '2031-01-01', all).length)
      .toBeLessThanOrEqual(OCTO_AVAILABILITY_MAX_DAYS);
    expect(freesaleDays(NO_SEASON, '2031-01-01', '2099-12-31', '2031-01-01', all)).toEqual([]);
  });

  it('кривые даты на входе — пустой список, а не исключение', () => {
    expect(freesaleDays(NO_SEASON, '2031-02-30', '2031-03-05', '2031-01-01')).toEqual([]);
    expect(freesaleDays(NO_SEASON, 'abc', 'def', '2031-01-01')).toEqual([]);
  });
});
