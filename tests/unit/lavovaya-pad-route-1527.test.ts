/**
 * Маршрут «Лавовая падь» (миграция 1527, 01.12): описание по паспорту
 * маршрута вместо текста модели («для снегоходов», «министерство обеспечивает
 * безопасность»).
 *
 * Держится поведением: текст прогоняется теми же функциями, что перепись
 * описаний (route-desc-census, lib/routes/desc-facts) — числа текста не
 * спорят с записью маршрута (36 км, 7 ч), обещания трека нет; журнал
 * происхождения — фактов столько, сколько в списке, у каждого назван пункт
 * паспорта и его адрес.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseClaimedNumbers, compareFacts, claimsTrack } from '@/lib/routes/desc-facts';

const SQL = readFileSync(join(process.cwd(), 'migrations/1527_lavovaya_pad_route_passport_text.sql'), 'utf-8');
const BODY = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const DESC = BODY.match(/SET description = '([\s\S]*?)',\s+updated_at/)![1];
const PASSPORT = 'https://visitkamchatka.ru/upload/route_passports/lavovaya_pad_winter.PDF';

describe('миграция 1527: описание маршрута «Лавовая падь» по паспорту', () => {
  it('числа текста не спорят с записью маршрута: 36 км туда и обратно, 7 часов', () => {
    const claims = parseClaimedNumbers(DESC);
    expect(claims.distanceKm).not.toBeNull();
    expect(claims.durationH).not.toBeNull();
    expect(compareFacts(claims, { distanceKm: 36, durationH: 7, gainM: null })).toEqual([]);
  });

  it('перепись описаний не увидит в тексте обещания трека', () => {
    expect(claimsTrack(DESC)).toBe(false);
  });

  it('неправды модели в тексте нет: снегоходов, «министерство обеспечивает», телефонов (запрет)', () => {
    expect(DESC).not.toMatch(/снегоход/i);
    expect(DESC).not.toMatch(/обеспечива/i);
    expect(DESC).not.toMatch(/\d{3}[- ]?\d{3}|\+7|8\s?\(/);
    expect(DESC).toMatch(/лыжный/);
    expect(DESC).toMatch(/Источник: паспорт туристского маршрута/);
  });

  it('журнал происхождения: фактов столько, сколько в списке, у каждого — пункт паспорта и его адрес', () => {
    const m = BODY.match(/'owner-decision',\s+'(\[[\s\S]*?\])'::jsonb,\s+(\d+),/);
    expect(m).not.toBeNull();
    const facts = JSON.parse(m![1]) as string[];
    expect(facts).toHaveLength(Number(m![2]));
    for (const f of facts) {
      expect(f, f).toMatch(/\(паспорт, (?:титул|п\. [\d.]+)/);
      expect(f, f).toContain(PASSPORT);
    }
  });

  it('заменяется только текст модели; набор высоты — только если там всё ещё 4318', () => {
    expect(BODY).toMatch(/kr\.description LIKE 'Лавовая падь — зимний маршрут для снегоходов%'/);
    expect(BODY).toMatch(/AND elevation_gain_m = 4318;/);
  });
});
