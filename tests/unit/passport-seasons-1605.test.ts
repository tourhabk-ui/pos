// @vitest-environment node
/**
 * Миграция 1605: сезоны и длины по паспортам. Сезон из неё читает оценка дня,
 * поэтому каждая запись проверяется тем же кодом, что красит карточку.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isInSeason, seasonMonthWindow } from '@/lib/routes/collect-signals';
import { seasonLabel } from '@/lib/routes/season-label';

const sql = readFileSync(join(process.cwd(), 'migrations/1605_passport_seasons_lengths.sql'), 'utf-8');
const block = sql.slice(sql.indexOf('INSERT INTO _season_1605'), sql.indexOf('UPDATE kamchatka_routes kr'));
const seasons = new Map([...block.matchAll(/\('(visitkamchatka-[a-z0-9-]+)',\s*'([^']+)'\)/g)].map((m) => [m[1], m[2]]));

describe('миграция 1605', () => {
  it('у всех двадцати двух маршрутов сезон читается окном месяцев и виден человеку', () => {
    expect(seasons.size).toBe(22);
    for (const [slug, season] of seasons) {
      expect(seasonMonthWindow(season), slug).not.toBeNull();
      expect(seasonLabel(season), slug).toBe(season);
    }
  });

  it('зимний маршрут не в сезоне в июле, летний — в январе', () => {
    expect(isInSeason('all', 7)).toBe(true); // так было: код импорта читался круглым годом
    const winter = seasons.get('visitkamchatka-kanyon-opasnyi') ?? null;
    expect([1, 5, 7, 11, 12].map((m) => isInSeason(winter, m))).toEqual([true, true, false, false, true]);
    const summer = seasons.get('visitkamchatka-tupikin') ?? null;
    expect([1, 5, 6, 10, 11].map((m) => isInSeason(summer, m))).toEqual([false, false, true, true, false]);
    expect(isInSeason(seasons.get('visitkamchatka-uzon-valley-death') ?? null, 6)).toBe(false);
  });

  it('правку человека не затирает: сезон — только из кода импорта, длина — только из сверенной', () => {
    for (const place of [String.raw`kr\.season`, String.raw`kr\.metadata->>'season'`]) {
      expect(sql).toMatch(new RegExp(`lower\\(${place}\\)\\), ''\\) IN \\('', 'all', 'summer', 'winter', 'лето', 'зима'\\)`));
    }
    expect(sql).toMatch(/kr\.distance_km IS NOT DISTINCT FROM l\.was\s+AND COALESCE\(btrim\(kr\.distance_note\), ''\) = ''/);
  });
});
