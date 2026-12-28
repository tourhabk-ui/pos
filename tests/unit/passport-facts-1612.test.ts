// @vitest-environment node
/**
 * Миграция 1612: сезон, длина и сложность четырнадцати маршрутов по паспортам
 * (слово владельца 28.12 «1»). Сезон читает оценка дня, длину судит сверка с
 * паспортом — записи проверяются тем же кодом. Запись в базу держит pg-сцена
 * `tests/integration/model-place-text.pg.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isInSeason, seasonMonthWindow } from '@/lib/routes/collect-signals';
import { seasonLabel } from '@/lib/routes/season-label';
import { judgeCardLength, readPassportLength } from '@/lib/routes/passport-length';

const sql = readFileSync(join(process.cwd(), 'migrations/1612_passport_facts_14_routes.sql'), 'utf-8');
const insert = (table: string) => {
  const from = sql.indexOf(`INSERT INTO ${table} VALUES`);
  return sql.slice(from, sql.indexOf(';\n\nUPDATE', from));
};
const seasons = new Map([...insert('_season_1612').matchAll(/\('([a-z0-9-]+)',\s*'([^']+)'\)/g)].map((m) => [m[1], m[2]]));
const lengths = new Map([...insert('_length_1612').matchAll(/\('([a-z0-9-]+)',\s*(?:NULL|[\d.]+),\s*([\d.]+),\s*(NULL|'[^']+')\)/g)]
  .map((m) => [m[1], { km: Number(m[2]), note: m[3] === 'NULL' ? null : m[3].slice(1, -1) }]));

/** Строка длины из паспорта, как она там написана. */
const PASSPORT_ROW: Record<string, string> = {
  'visitkamchatka-5-stroyka': '41 км',
  'visitkamchatka-radyg-centre': '110 км (70 км по территории Парка)',
  'visitkamchatka-talov-ist': '46 км (23 км в одну сторону)',
  'vulkan-gorelyy-3d0e808c': '5 км (в одну сторону)',
  'visitkamchatka-tolbachik': '12 км (в одну сторону)',
  'visitkamchatka-calm-waterfall': '7 км (в обе стороны)',
  'visitkamchatka-petropavlovsky-light-house-vertical-cape': '5,3 км (в обе стороны)',
};

describe('миграция 1612', () => {
  it('сезон семи маршрутов читается окном месяцев и виден человеку', () => {
    expect(seasons.size).toBe(7);
    for (const [slug, season] of seasons) {
      expect(seasonMonthWindow(season), slug).not.toBeNull();
      expect(seasonLabel(season), slug).toBe(season);
    }
  });

  it('28 декабря летний поход не в сезоне, зимний — в сезоне', () => {
    for (const [slug, season] of seasons) {
      expect(isInSeason(season, 12), slug).toBe(slug === 'visitkamchatka-volcano-dygeren');
      expect(isInSeason(season, 7), slug).toBe(slug !== 'visitkamchatka-volcano-dygeren');
    }
    expect(isInSeason(seasons.get('visitkamchatka-radyg-centre') ?? null, 6)).toBe(false);
    expect(isInSeason(seasons.get('visitkamchatka-tolbachik-around') ?? null, 10)).toBe(false);
  });

  it('длина и её сторона сходятся со строкой паспорта', () => {
    expect([...lengths.keys()].sort()).toEqual(Object.keys(PASSPORT_ROW).sort());
    for (const [slug, { km, note }] of lengths) {
      const passport = readPassportLength(`Протяженность маршрута | ${PASSPORT_ROW[slug]} |`);
      expect(judgeCardLength(passport, km, note), slug).toBe('ok');
    }
  });
});
