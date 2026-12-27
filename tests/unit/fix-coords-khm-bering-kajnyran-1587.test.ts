/**
 * Координаты трёх городских точек Партии 1 (Сыщик 26.12): миграция 1587.
 * Краевой художественный музей, памятник Витусу Берингу, стойбище Кайныран.
 * Фло утвердил правку только координат. Тест держит: ровно эти 3 slug,
 * точные новые координаты, гейт по старым координатам, и что slug, name,
 * description и видимость не меняются.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const SQL = readFileSync(join(__dirname, '../../migrations/1587_fix_coords_khm_bering_kajnyran.sql'), 'utf-8');
const CODE = SQL.replace(/^\s*--.*$/gm, '');

const FIXES = [
  {
    slug: 'kraevoj-hudozhestvennyj-muzej',
    oldLat: '53.0378259', oldLng: '158.6585345',
    lat: '53.0211985', lng: '158.6474986',
  },
  {
    slug: 'pamyatnik-vitusu-beringu',
    oldLat: '53.011', oldLng: '158.653',
    lat: '53.018058', lng: '158.649052',
  },
  {
    slug: 'etnicheskoe-stojbishche-kajnyran-2',
    oldLat: '53.291725', oldLng: '158.340071',
    lat: '53.281218', lng: '158.339005',
  },
] as const;

const DEFERRED = [
  'muzej-lososya',
  'itelmenskaya-derevnya-etnoturizm',
  'kraevedcheskij-muzej',
  'muzej-partunskogo-poseleniya',
];

function statements(): string[] {
  return CODE.split(';').map((s) => s.trim()).filter(Boolean);
}

describe('миграция 1587: координаты художественного музея, Беринга и Кайнырана', () => {
  it('ровно 3 UPDATE places — по одному на каждый утверждённый slug', () => {
    const stmts = statements();
    expect(stmts).toHaveLength(3);
    for (const s of stmts) expect(s).toMatch(/^UPDATE places\b/);
    const slugs = [...CODE.matchAll(/WHERE slug = '([^']+)'/g)].map((m) => m[1]).sort();
    expect(slugs).toEqual(FIXES.map((f) => f.slug).sort());
  });

  it('новые координаты — утверждённые Фло, гейт по текущим координатам', () => {
    for (const f of FIXES) {
      const stmt = statements().find((s) => s.includes(`WHERE slug = '${f.slug}'`));
      expect(stmt, f.slug).toBeDefined();
      expect(stmt).toContain(`SET lat = ${f.lat},`);
      expect(stmt).toContain(`lng = ${f.lng}`);
      expect(stmt).toContain(`AND lat = ${f.oldLat}`);
      expect(stmt).toContain(`AND lng = ${f.oldLng}`);
    }
  });

  it('slug, name, description, видимость и другие таблицы не трогаются', () => {
    const setClauses = [...CODE.matchAll(/\bSET\b([\s\S]*?)\bWHERE\b/g)].map((m) => m[1]);
    expect(setClauses).toHaveLength(3);
    for (const set of setClauses) {
      const cols = [...set.matchAll(/(\w+)\s*=/g)].map((m) => m[1]).sort();
      expect(cols).toEqual(['lat', 'lng']);
    }
    expect(CODE).not.toMatch(/\b(INSERT|DELETE|ALTER|DROP|TRUNCATE)\b/i);
    expect(CODE).not.toMatch(/\b(name|description|is_visible|merged_into_id|coord_source)\s*=/);
    expect(CODE).not.toMatch(/kamchatka_routes|place_aliases/);
  });

  it('спорные карточки, отложенные Фло, в миграцию не входят', () => {
    for (const slug of DEFERRED) expect(CODE).not.toContain(`'${slug}'`);
  });

  it('источники эталонов названы в миграции', () => {
    expect(SQL).toContain('kamartmuseum.gosuslugi.ru');
    expect(SQL).toContain('ar.culture.ru');
    expect(SQL).toContain('OSM node 5824613653');
    expect(SQL).toContain('Википедия');
    expect(SQL).toContain('OSM node 2162496488');
  });

  it('в строковых литералах нет точки с запятой (урок миграции 843)', () => {
    for (const m of SQL.matchAll(/'([^']*)'/g)) {
      expect(m[1]).not.toContain(';');
    }
  });
});
