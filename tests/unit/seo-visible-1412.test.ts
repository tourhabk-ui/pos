/**
 * Три видимые SEO-правки 14.12.2026 (Сыщик · SEO и GEO, спецификация Эскиза):
 *  1. H1 тура «Мыс маячный и халактырский пляж» — регистр имени в данных (миграция 1553);
 *  2. /routes/tropa-medvedya-dolina-smerti-2 — строка-ссылка на /places/dolina-smerti;
 *  3. /articles/zima — ссылка на /kamchatka-v-yanvare в тексте про январь (миграция 1553).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { relatedPlaceLineForRoute } from '@/lib/routes/related-place-line';

const re_sets = (sql: string) => [...sql.matchAll(/\bSET\s+(\w+)\s*=/g)].map((m) => m[1]);
const root = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('миграция 1553', () => {
  const sql = read('migrations/1553_tour_mayachny_title_case_zima_january_link.sql');
  it('меняет только регистр имени тура по slug', () => {
    expect(sql).toContain("SET title = 'Мыс Маячный и Халактырский пляж'");
    expect(sql).toContain("WHERE slug = 'mys-mayachnyj-i-halaktyrskij-plyazh'");
    expect(sql).toContain("AND title = 'Мыс маячный и халактырский пляж'");
    const sets = re_sets(sql)
    expect(sets).toEqual(['title', 'body'])
  });
  it('добавляет одну ссылку на /kamchatka-v-yanvare в статью zima', () => {
    expect(sql).toContain('[Камчатка в январе: погода, что открыто →](/kamchatka-v-yanvare)');
    expect(sql).toContain("WHERE slug = 'zima'");
    expect(sql).toContain("body NOT LIKE '%/kamchatka-v-yanvare%'");
  });
});

describe('строка-ссылка на место с карточки маршрута', () => {
  it('есть только у «Тропы медведя (Долина смерти)»', () => {
    expect(relatedPlaceLineForRoute('tropa-medvedya-dolina-smerti-2')).toEqual({
      href: '/places/dolina-smerti',
      text: 'Долина Смерти — место, безопасность и как не попасть в газ →',
    });
    expect(relatedPlaceLineForRoute(null, 'tropa-medvedya-dolina-smerti-2')?.href).toBe('/places/dolina-smerti');
    for (const s of [null, undefined, '', 'voshozhdenie-na-avachinskij-vulkan', 'tropa-medvedya-dolina-smerti']) {
      expect(relatedPlaceLineForRoute(s)).toBeNull();
    }
  });
  it('страница передаёт ссылку, карточка рисует обычный <a> под описанием', () => {
    const page = read('app/routes/[id]/page.tsx');
    expect(page).toContain('relatedPlaceLine={relatedPlaceLineForRoute(route.slug, decodeSlug(id))}');
    const client = read('app/routes/[id]/_RouteDetailClient.tsx');
    const desc = client.indexOf('<RouteDescription\n');
    const link = client.indexOf('data-testid="route-related-place-line"');
    const points = client.indexOf('Точки маршрута.');
    expect(desc).toBeGreaterThan(0);
    expect(link).toBeGreaterThan(desc);
    expect(points).toBeGreaterThan(link);
    expect(client).toMatch(/<a\s+href=\{relatedPlaceLine\.href\}/);
  });
});
