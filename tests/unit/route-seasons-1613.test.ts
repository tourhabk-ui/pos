// @vitest-environment node
/**
 * Миграция 1613: сезон двадцати маршрутов с кодом импорта `all` (слово владельца
 * 28.12). Каждая запись проверяется тем же кодом, что красит карточку. Запись в
 * базу держит pg-сцена `tests/integration/model-place-text.pg.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isInSeason } from '@/lib/routes/collect-signals';
import { seasonLabel } from '@/lib/routes/season-label';

const sql = readFileSync(join(process.cwd(), 'migrations/1613_route_seasons_import_code_20.sql'), 'utf-8');
const from = sql.indexOf('INSERT INTO _season_1613 VALUES');
const block = sql.slice(from, sql.indexOf('UPDATE kamchatka_routes', from));
const seasons = new Map([...block.matchAll(/\('([a-z0-9-]+)',\s*(?:'([^']+)'|NULL)\)/g)].map((m) => [m[1], m[2] ?? null]));

/** Месяцы, в которые карточка скажет «в своём сезоне»; null — о сезоне молчит. */
const months = (slug: string) => {
  const s = seasons.get(slug);
  if (s === undefined) throw new Error(`нет в миграции: ${slug}`);
  const all = Array.from({ length: 12 }, (_, i) => isInSeason(s, i + 1));
  return all.every((v) => v === null) ? null : all.flatMap((v, i) => (v ? [i + 1] : []));
};
const YEAR = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

describe('миграция 1613', () => {
  it('записанный сезон виден человеку словами, кода импорта не осталось', () => {
    expect(seasons.size).toBe(20);
    for (const [slug, season] of seasons) expect(seasonLabel(season), slug).toBe(season);
  });

  it('круглый год — там, где его называет паспорт; оговорка о посещении окно не сужает', () => {
    for (const slug of ['malkin-all-seasones', 'petr-all-seasones', 'kultuch-all-seasones', 'ukp-tranzit', 'pihta',
      'death-valley', 'uzon-land', 'living-water', 'viluch-volcano']) {
      expect(months(`visitkamchatka-${slug}`), slug).toEqual(YEAR);
    }
  });

  it('сезонные маршруты вне своих месяцев — не в сезоне', () => {
    expect(months('voshozhdenie-na-avachinskij-vulkan')).toEqual([6, 7, 8, 9, 10]);
    expect(months('sopka-pionerskaya')).toEqual([6, 7, 8, 9]);
    expect(months('visitkamchatka-poperech')).toEqual([7, 8, 9, 10]);
    expect(months('visitkamchatka-crystal-waters')).toEqual([7, 8, 9, 10]);
    expect(months('na-avachinskij-pereval-i-ekstruziyu-verblyud-marshrut')).toEqual([1, 2, 3, 4, 5, 12]);
  });

  it('без месяцев в источнике и без источника о сезоне молчим', () => {
    for (const slug of ['visitkamchatka-olga', 'visitkamchatka-morskie-obitateli', 'visitkamchatka-sem-liman-geyzers',
      'ganalskie-vostryaki-2', 'dikie-ozerki-marshrut', 'sopka-nikolskaya-2']) {
      expect(months(slug), slug).toBeNull();
    }
  });
});
