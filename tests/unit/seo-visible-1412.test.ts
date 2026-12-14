/**
 * Три видимые SEO-правки 14.12.2026 (Сыщик · SEO и GEO, спецификация Эскиза):
 *  1. H1 тура «Мыс маячный и халактырский пляж» — регистр имени в данных (миграция 1553);
 *  2. /routes/tropa-medvedya-dolina-smerti-2 — НЕ делаем: маршрут — тёзка у Мутновского
 *     («Малая долина смерти»), место /places/dolina-smerti — кихпинычское, за 250 км;
 *     аудит 20.08: «Не привязывать никогда» (data/audit/route-link-review-queue-2026-08-20.json).
 *  3. /articles/zima — ссылка на /kamchatka-v-yanvare в тексте про январь (миграция 1553).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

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
