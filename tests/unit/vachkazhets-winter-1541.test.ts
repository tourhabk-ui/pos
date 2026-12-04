/**
 * Зимние маршруты Вачкажца (миграция 1541, 04.12): описание по паспорту
 * вместо текста модели («6-8 часов», «80 км», «сложность средняя» у
 * снегоходного).
 *
 * Держится поведением: текст прогоняется теми же функциями, что перепись
 * описаний (route-desc-census, lib/routes/desc-facts) — числа текста не
 * спорят с записью маршрута (лыжный 16 км / 4 ч, снегоходный 32 км / 3 ч),
 * обещания трека нет; журнал происхождения — фактов столько, сколько в
 * списке, у каждого назван пункт паспорта и его адрес.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseClaimedNumbers, compareFacts, claimsTrack } from '@/lib/routes/desc-facts';

const SQL = readFileSync(
  join(process.cwd(), 'migrations/1541_vachkazhets_winter_passport_text.sql'),
  'utf-8',
);
const BODY = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

function descriptions(): string[] {
  const out: string[] = [];
  const re = /SET description = '([\s\S]*?)',\s+updated_at/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(BODY)) !== null) out.push(m[1].replace(/''/g, "'"));
  return out;
}

function factBlocks(): { facts: string[]; count: number }[] {
  const re = /'fact-correction',\s+'(\[[\s\S]*?\])'::jsonb,\s+(\d+),/g;
  const out: { facts: string[]; count: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(BODY)) !== null) {
    out.push({ facts: JSON.parse(m[1].replace(/''/g, "'")) as string[], count: Number(m[2]) });
  }
  return out;
}

const [SKI, SNOW] = descriptions();
const SKI_PDF = 'https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_ski.pdf';
const SNOW_PDF = 'https://visitkamchatka.ru/upload/route_passports/vachkazhets_mountain_range_snowmobile.pdf';

describe('миграция 1541: зимние маршруты Вачкажца по паспортам', () => {
  it('в миграции два описания — лыжное и снегоходное', () => {
    expect(descriptions()).toHaveLength(2);
    expect(SKI).toMatch(/^Лыжный радиальный маршрут/);
    expect(SNOW).toMatch(/^Снегоходный радиальный маршрут/);
  });

  it('числа лыжного текста не спорят с записью: 16 км в обе стороны, 4 часа', () => {
    const claims = parseClaimedNumbers(SKI);
    expect(claims.distanceKm).toBe(16);
    expect(claims.distanceRoundTrip).toBe(true);
    expect(claims.durationH).toBe(4);
    expect(compareFacts(claims, { distanceKm: 16, durationH: 4, gainM: null })).toEqual([]);
  });

  it('числа снегоходного текста не спорят с записью: 32 км в обе стороны, 3 часа', () => {
    const claims = parseClaimedNumbers(SNOW);
    expect(claims.distanceKm).toBe(32);
    expect(claims.distanceRoundTrip).toBe(true);
    expect(claims.durationH).toBe(3);
    expect(compareFacts(claims, { distanceKm: 32, durationH: 3, gainM: null })).toEqual([]);
  });

  it('перепись описаний не увидит в тексте обещания трека', () => {
    expect(claimsTrack(SKI)).toBe(false);
    expect(claimsTrack(SNOW)).toBe(false);
  });

  it('неправды модели в тексте нет: 6-8 часов, «80 км» как длина, телефонов', () => {
    for (const desc of [SKI, SNOW]) {
      expect(desc).not.toMatch(/6-8|6–8/);
      expect(desc).not.toMatch(/\d{3}[- ]?\d{3}|\+7|8\s?\(/);
      expect(desc).toMatch(/Источник: паспорт туристского маршрута/);
    }
    expect(SKI).not.toMatch(/80 км/);
    expect(SKI).toMatch(/16 км в обе стороны/);
    expect(SKI).toMatch(/4 часа/);
    expect(SKI).toMatch(/Сложность — 2 из 4/);
    expect(SNOW).toMatch(/32 км в обе стороны/);
    expect(SNOW).toMatch(/3 часа/);
    expect(SNOW).toMatch(/Сложность — 1 из 4/);
    expect(SNOW).not.toMatch(/Сложность средняя/);
  });

  it('журнал происхождения: фактов столько, сколько в списке, у каждого — пункт паспорта и его адрес', () => {
    const blocks = factBlocks();
    expect(blocks).toHaveLength(2);
    const pdfs = [SKI_PDF, SNOW_PDF];
    blocks.forEach((b, i) => {
      expect(b.facts).toHaveLength(b.count);
      for (const f of b.facts) {
        expect(f, f).toMatch(/\(паспорт, (?:титул|п\. [\d.]+)/);
        expect(f, f).toContain(pdfs[i]);
      }
    });
  });

  it('в описаниях нет размера группы; в лыжном после строки источника есть лавинное предупреждение; запрет не мягче паспорта', () => {
    for (const desc of [SKI, SNOW]) {
      expect(desc).not.toMatch(/\d[^\n.]*человек|человек[^\n.]*\d/);
      expect(desc).toMatch(/запрещен/);
      expect(desc).not.toMatch(/Группы до 6/);
    }
    expect(SKI).toMatch(/лавин/);
    const afterSource = SKI.split(/Источник: паспорт/)[1] ?? '';
    expect(afterSource).toMatch(/лавин/);
    expect(afterSource).toMatch(/бипер/);
  });

  it('журнал происхождения — fact-correction, не owner-decision', () => {
    expect(BODY).toMatch(/'fact-correction'/);
    expect(BODY).not.toMatch(/'owner-decision'/);
  });

  it('заменяется только текст модели; сложность лыжного — только с easy/лёгкий; сторона длины — «в обе стороны»', () => {
    expect(BODY).toMatch(/kr\.description LIKE 'Горный массив Вачкажец — одно из самых популярных мест для лыжного туризма%'/);
    expect(BODY).toMatch(/kr\.description LIKE 'Маршрут на снегоходе к горному массиву Вачкажец — один из самых зрелищных зимних треков%'/);
    expect(BODY).toMatch(/distance_note = 'в обе стороны'/);
    expect(BODY).toMatch(/difficulty = 'medium'/);
    expect(BODY).toMatch(/IN \('easy', 'легкий'\)/);
    const diffUpdate = BODY.slice(BODY.indexOf("SET difficulty = 'medium'"));
    expect(diffUpdate).toMatch(/WHERE slug = 'visitkamchatka-vachkazhets-mountain-range-ski'/);
    expect(diffUpdate.slice(0, 900)).not.toMatch(/mountain-range-snowmobile/);
  });
});
