/**
 * Координаты Сосновских (Киселевских) водопадов (Сыщик 26.12): миграция 1589.
 * Тест держит: ровно один UPDATE places для этого slug, точные новые
 * координаты, гейт по старым координатам (повтор — no-op), и что slug, name,
 * description и видимость не меняются.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const SQL = readFileSync(join(__dirname, '../../migrations/1589_fix_coords_sosnovskie_kiselevskie_vodopady.sql'), 'utf-8');
const CODE = SQL.replace(/^\s*--.*$/gm, '');

const FIX = {
  slug: 'sosnovskie-kiselevskie-vodopady',
  oldLat: '53.0667', oldLng: '158',
  lat: '53.0786100', lng: '158.0031417',
} as const;

const DEFERRED = [
  'muzej-lososya',
  'itelmenskaya-derevnya-etnoturizm',
  'termalnye-istochniki-nalycheva',
  'reka-kamchatka-rybalka',
  'reka-hakytsyn-sezon-medvedej',
];

function statements(): string[] {
  return CODE.split(';').map((s) => s.trim()).filter(Boolean);
}

describe('миграция 1589: координаты Сосновских (Киселевских) водопадов', () => {
  it('ровно 1 UPDATE places для утверждённого slug', () => {
    const stmts = statements();
    expect(stmts).toHaveLength(1);
    expect(stmts[0]).toMatch(/^UPDATE places\b/);
    const slugs = [...CODE.matchAll(/WHERE slug = '([^']+)'/g)].map((m) => m[1]);
    expect(slugs).toEqual([FIX.slug]);
  });

  it('новые координаты — OSM node 4112912921, гейт по текущим координатам из 749', () => {
    const stmt = statements()[0];
    expect(stmt).toContain(`WHERE slug = '${FIX.slug}'`);
    expect(stmt).toContain(`SET lat = ${FIX.lat},`);
    expect(stmt).toContain(`lng = ${FIX.lng}`);
    expect(stmt).toContain(`AND lat = ${FIX.oldLat}`);
    expect(stmt).toMatch(new RegExp(`AND lng = ${FIX.oldLng}\\s*$`));
  });

  it('идемпотентна: после первого прогона гейт по старым координатам больше не совпадает', () => {
    const stmt = statements()[0];
    // Гейт требует ровно старую точку, а SET записывает новую — повторный запуск не найдёт строку.
    expect(stmt).toMatch(/AND lat = 53\.0667\b/);
    expect(stmt).toMatch(/AND lng = 158\s*$/);
    expect(stmt).not.toMatch(/AND lat = 53\.0786100/);
    expect(FIX.lat).not.toBe(FIX.oldLat);
    expect(FIX.lng).not.toBe(FIX.oldLng);
  });

  it('slug, name, description, видимость и другие таблицы не трогаются', () => {
    const setClauses = [...CODE.matchAll(/\bSET\b([\s\S]*?)\bWHERE\b/g)].map((m) => m[1]);
    expect(setClauses).toHaveLength(1);
    for (const set of setClauses) {
      const cols = [...set.matchAll(/(\w+)\s*=/g)].map((m) => m[1]).sort();
      expect(cols).toEqual(['lat', 'lng']);
    }
    expect(CODE).not.toMatch(/\b(INSERT|DELETE|ALTER|DROP|TRUNCATE)\b/i);
    expect(CODE).not.toMatch(/\b(name|description|is_visible|merged_into_id|coord_source)\s*=/);
    expect(CODE).not.toMatch(/kamchatka_routes|place_aliases/);
  });

  it('спорные карточки аудита в миграцию не входят', () => {
    for (const slug of DEFERRED) expect(CODE).not.toContain(`'${slug}'`);
  });

  it('источники эталона названы в миграции', () => {
    expect(SQL).toContain('OSM node 4112912921');
    expect(SQL).toContain('OSM node 2521925873');
    expect(SQL).toContain('миграции 749');
    expect(SQL).toContain('GPX');
  });

  it('в строковых литералах нет точки с запятой (урок миграции 843)', () => {
    for (const m of SQL.matchAll(/'([^']*)'/g)) {
      expect(m[1]).not.toContain(';');
    }
  });
});
