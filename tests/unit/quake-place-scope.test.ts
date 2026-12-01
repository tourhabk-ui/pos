/**
 * Сторож: землетрясение накрывает место силой сотрясения, а не зоной (03.10, #2195).
 *
 * Карточка Никольской сопки в Петропавловске: «Сегодня сюда — нет» из-за
 * ML 6.2 в океане за 182 км. Форму SQL судит настоящий PostgreSQL
 * (tests/integration/alert-place-scope.pg.test.ts); здесь — связка и числа.
 *
 * С 28.11 (#3904, «оно страшно в моменте»): глубина очага, когда известна, и
 * окно окраски места от времени толчка.
 */
import { describe, it, expect } from 'vitest';
import { ALERT_MATCH_SQL, ALERT_ZONAL_ONLY_SQL, QUAKE_SCOPED_SQL } from '@/lib/services/safety/alert-place-scope';
import {
  hypocentralKm,
  MAX_HYPOCENTER_DEPTH_KM,
  QUAKE_PLACE_WINDOW_HOURS,
  quakePlaceWindowHours,
  quakePlaceWindowHoursSql,
  shakingIntensity,
  shakingIntensitySql,
  SEISMIC_PLACE_MIN_INTENSITY,
} from '@/lib/services/safety/shaking';
import { shakingIntensity as fromAnalyst } from '@/lib/agents/agencies/danger-analyst-agency';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';

describe('землетрясение и место', () => {
  it('ML 6.2 за 182 км — ниже порога места, ML 6.5 за 20 км — выше', () => {
    expect(shakingIntensity(6.2, 182)).toBeLessThan(SEISMIC_PLACE_MIN_INTENSITY);
    expect(shakingIntensity(6.5, 20)).toBeGreaterThanOrEqual(SEISMIC_PLACE_MIN_INTENSITY);
  });

  it('у толчка с координатой и магнитудой своя ветка, и в зональную он не падает', () => {
    expect(QUAKE_SCOPED_SQL).toMatch(/ea\.alert_type = 'earthquake'/);
    expect(QUAKE_SCOPED_SQL).toMatch(/ea\.magnitude IS NOT NULL/);
    expect(ALERT_MATCH_SQL).toContain(`>= ${SEISMIC_PLACE_MIN_INTENSITY}`);
    expect(ALERT_MATCH_SQL).toMatch(/AND NOT \(\s*ea\.alert_type = 'earthquake'/);
  });

  it('формула одна: риск зоны и привязка к месту считают одинаково', () => {
    expect(fromAnalyst).toBe(shakingIntensity);
  });
});

describe('глубина очага (28.11, #3904)', () => {
  it('ML 6.2 на 189 км в 60 км от эпицентра — ниже порога; без глубины — нет', () => {
    expect(shakingIntensity(6.2, 60, 189.1)).toBeLessThan(SEISMIC_PLACE_MIN_INTENSITY);
    expect(shakingIntensity(6.2, 60, 189.1)).toBeCloseTo(4.26, 1);
    expect(shakingIntensity(6.2, 60)).toBeGreaterThanOrEqual(SEISMIC_PLACE_MIN_INTENSITY);
    expect(shakingIntensity(6.2, 60)).toBeCloseTo(6.08, 1);
  });

  it('ML 7.0 на эпицентре: на 189 км — ниже порога, на 100 км — нет', () => {
    expect(shakingIntensity(7.0, 0, 189)).toBeLessThan(SEISMIC_PLACE_MIN_INTENSITY);
    expect(shakingIntensity(7.0, 0, 189)).toBeCloseTo(5.53, 1);
    expect(shakingIntensity(7.0, 0, 100)).toBeGreaterThanOrEqual(SEISMIC_PLACE_MIN_INTENSITY);
    expect(shakingIntensity(7.0, 0, 100)).toBeCloseTo(6.5, 1);
  });

  it('мелкий очаг: ML 6.2 на 30 км в 50 км — не ниже порога', () => {
    expect(shakingIntensity(6.2, 50, 30)).toBeGreaterThanOrEqual(SEISMIC_PLACE_MIN_INTENSITY);
    expect(shakingIntensity(6.2, 50, 30)).toBeCloseTo(6.12, 1);
  });

  it.each([null, undefined, 0, -3, Number.NaN, Number.POSITIVE_INFINITY, 900])(
    'глубина %s — «не знаю»: тот же балл, что без глубины',
    (depth) => {
      expect(shakingIntensity(6.2, 60, depth)).toBe(shakingIntensity(6.2, 60));
      expect(hypocentralKm(60, depth)).toBe(60);
    },
  );

  it('hypocentralKm: 60 км и 189.1 км — около 198.4; потолок 700 — включительно', () => {
    expect(hypocentralKm(60, 189.1)).toBeCloseTo(198.4, 1);
    expect(hypocentralKm(60)).toBe(60);
    expect(MAX_HYPOCENTER_DEPTH_KM).toBe(700);
    expect(hypocentralKm(0, 700)).toBe(700);
    expect(hypocentralKm(0, 700.1)).toBe(0);
  });

  it('SQL-двойник: глубина в (0; 700], потолок из той же константы', () => {
    const sql = shakingIntensitySql('m', 'd', 'h');
    expect(sql).toContain(`(h)::float8 > 0 AND (h)::float8 <= ${MAX_HYPOCENTER_DEPTH_KM}`);
    expect(sql).toContain('ELSE 0 END');
    expect(shakingIntensitySql('m', 'd')).not.toContain('sqrt');
  });
});

describe('окно окраски места (28.11, #3904)', () => {
  // Решение владельца 28.11 по #3908: «3 ч при ML<6.5, 6 ч при 6.5–7, 12 ч при ML≥7».
  it('3 ч ниже ML 6.5, 6 ч до ML 7, 12 ч от ML 7; не больше 12 ч', () => {
    expect(QUAKE_PLACE_WINDOW_HOURS).toBe(3);
    expect(quakePlaceWindowHours(6.2)).toBe(3);
    expect(quakePlaceWindowHours(6.49)).toBe(3);
    expect(quakePlaceWindowHours(6.5)).toBe(6);
    expect(quakePlaceWindowHours(6.9)).toBe(6);
    expect(quakePlaceWindowHours(7.0)).toBe(12);
    expect(quakePlaceWindowHours(8.5)).toBe(12);
    expect(quakePlaceWindowHours(Number.NaN)).toBe(3);
    for (let m = 0; m <= 9.5; m += 0.1) expect(quakePlaceWindowHours(m)).toBeLessThanOrEqual(12);
  });

  it('SQL-окно собрано из тех же чисел: NULL магнитуды — базовое окно', () => {
    const sql = quakePlaceWindowHoursSql('ea.magnitude');
    expect(sql).toContain('WHEN (ea.magnitude)::float8 >= 7 THEN 12');
    expect(sql).toContain('WHEN (ea.magnitude)::float8 >= 6.5 THEN 6');
    expect(sql).toContain('ELSE 3 END');
    expect(sql).toContain(`ELSE ${QUAKE_PLACE_WINDOW_HOURS} END`);
    expect(sql).toContain("INTERVAL '1 hour'");
  });

  it('ALERT_MATCH_SQL: глубина и окно у толчка с точкой, окно у зональной копии earthquake', () => {
    const windowCond = `ea.created_at > ${UTC_WALL_NOW_SQL} - ${quakePlaceWindowHoursSql('ea.magnitude')}`;
    expect(ALERT_MATCH_SQL).toContain('ea.depth_km');
    expect(ALERT_MATCH_SQL.split(windowCond)).toHaveLength(3);
    const zonalWindow = ALERT_MATCH_SQL.indexOf(`ea.alert_type IS DISTINCT FROM 'earthquake'`);
    expect(zonalWindow).toBeGreaterThan(0);
    const zonalCond = ALERT_MATCH_SQL.slice(zonalWindow, ALERT_MATCH_SQL.indexOf(')', ALERT_MATCH_SQL.indexOf(windowCond, zonalWindow) + windowCond.length));
    expect(zonalCond).toContain(windowCond);
    expect(zonalCond).not.toMatch(/tsunami/);
    // Окно — после исключения толчков с точкой: зональная ветка их не берёт.
    expect(ALERT_MATCH_SQL.lastIndexOf(`AND NOT (${QUAKE_SCOPED_SQL})`)).toBeLessThan(zonalWindow);
  });

  it('ALERT_ZONAL_ONLY_SQL по-прежнему исключает толчок с точкой и окна не держит', () => {
    expect(ALERT_ZONAL_ONLY_SQL).toContain(`AND NOT (${QUAKE_SCOPED_SQL})`);
    expect(ALERT_ZONAL_ONLY_SQL).not.toContain('created_at');
    expect(QUAKE_SCOPED_SQL).not.toContain('created_at');
  });
});
