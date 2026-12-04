/**
 * Летний маршрут Вачкажца (миграция 1542): описание по паспорту и странице
 * портала вместо текста модели («10-12 км в одну сторону», «набор около
 * 700 метров», координаты 52.911, 158.173).
 *
 * Держится поведением: числа текста не спорят с записью (12 км в обе
 * стороны при 12,2 км в колонке; 4 часа), обещания трека нет; журнал
 * происхождения — fact-correction, у каждого факта назван паспорт или
 * страница портала.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseClaimedNumbers, compareFacts, claimsTrack } from '@/lib/routes/desc-facts';

const SQL = readFileSync(
  join(process.cwd(), 'migrations/1542_vachkazhets_summer_passport_text.sql'),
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

const [DESC] = descriptions();
const PDF = 'https://visitkamchatka.ru/upload/route_passports/vachkazh_summer.pdf';
const PAGE = 'https://visitkamchatka.ru/routes/gornyy-massiv-vachkazhets/';

describe('миграция 1542: летний маршрут Вачкажца по паспорту и порталу', () => {
  it('в миграции одно описание летнего маршрута', () => {
    expect(descriptions()).toHaveLength(1);
    expect(DESC).toMatch(/^Пешеходный радиальный маршрут «Горный массив Вачкажец»/);
  });

  it('числа текста не спорят с записью: 12 км в обе стороны, 4 часа', () => {
    const claims = parseClaimedNumbers(DESC);
    expect(claims.distanceKm).toBe(12);
    expect(claims.distanceRoundTrip).toBe(true);
    expect(claims.durationH).toBe(4);
    expect(claims.gainM).toBeNull();
    expect(compareFacts(claims, { distanceKm: 12.2, durationH: 4, gainM: 791 })).toEqual([]);
  });

  it('перепись описаний не увидит в тексте обещания трека', () => {
    expect(claimsTrack(DESC)).toBe(false);
  });

  it('неправды модели в тексте нет: 10-12 км в одну сторону, набор около 700, координаты 52.911', () => {
    expect(DESC).not.toMatch(/10-12|10–12/);
    expect(DESC).not.toMatch(/в одну сторону/);
    expect(DESC).not.toMatch(/набор высоты/);
    expect(DESC).not.toMatch(/около 700/);
    expect(DESC).not.toMatch(/52\.911/);
    expect(DESC).not.toMatch(/158\.173/);
    expect(DESC).not.toMatch(/\d{3}[- ]?\d{3}|\+7|8\s?\(/);
    expect(DESC).toMatch(/12 км в обе стороны/);
    expect(DESC).toMatch(/4 часа/);
    expect(DESC).toMatch(/Сложность — 2 из 4/);
    expect(DESC).toMatch(/перепад высот 262 м/);
    expect(DESC).toMatch(/Источник: паспорт туристского маршрута/);
  });

  it('в описании нет размера группы; запрет не мягче паспорта; после источника — погода из прежнего текста', () => {
    expect(DESC).not.toMatch(/\d[^\n.]*человек|человек[^\n.]*\d/);
    expect(DESC).toMatch(/запрещен/);
    expect(DESC).not.toMatch(/не прокладывать/);
    const afterSource = DESC.split(/Источник: паспорт/)[1] ?? '';
    expect(afterSource).toMatch(/дождевик/);
    expect(afterSource).toMatch(/15 минут/);
  });

  it('журнал происхождения — fact-correction; у каждого факта — паспорт или страница портала', () => {
    expect(BODY).toMatch(/'fact-correction'/);
    expect(BODY).not.toMatch(/'owner-decision'/);
    const blocks = factBlocks();
    expect(blocks).toHaveLength(1);
    expect(blocks[0].facts).toHaveLength(blocks[0].count);
    for (const f of blocks[0].facts) {
      const fromPassport = /\(паспорт, (?:титул|п\. [\d.]+)/.test(f) && f.includes(PDF);
      const fromPortal = /страница портала/.test(f) && f.includes(PAGE);
      expect(fromPassport || fromPortal, f).toBe(true);
    }
  });

  it('заменяется только текст модели; 12,2 км, набор 791 и координаты записи не трогаются', () => {
    expect(BODY).toMatch(/kr\.description LIKE 'Горный массив Вачкажец — один из самых доступных и живописных треккинговых маршрутов%'/);
    expect(BODY).toMatch(/distance_note = 'в обе стороны'/);
    expect(BODY).toMatch(/duration_hours = 4/);
    expect(BODY).toMatch(/difficulty = 'medium'/);
    expect(BODY).toMatch(/slug = 'gornyy-massiv-vachkazhets-e9ed7989'/);
    expect(BODY).not.toMatch(/SET[\s\S]{0,80}\blat\b/);
    expect(BODY).not.toMatch(/SET[\s\S]{0,80}\blng\b/);
    expect(BODY).not.toMatch(/distance_km\s*=/);
    expect(BODY).not.toMatch(/elevation_gain_m\s*=/);
    expect(BODY).not.toMatch(/geometry\s*=/);
  });
});
