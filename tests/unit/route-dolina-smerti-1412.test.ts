/**
 * 14.12.2026: описание /routes/tropa-medvedya-dolina-smerti-2 называло маршрут
 * «одним из самых необычных объектов Кроноцкого заповедника», хотя трек идёт у
 * Мутновского и Горелого, к Малой долине смерти (разбор 20.08,
 * data/audit/route-link-review-queue-2026-08-20.json: «Не привязывать никогда»
 * к /places/dolina-smerti — кихпинычской, за 250 км). Владелец: «работай».
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROUTE_SEARCH_META } from '@/lib/seo/route-search-meta';

const root = join(__dirname, '..', '..');
const sql = readFileSync(join(root, 'migrations/1555_route_tropa_medvedya_dolina_smerti_description.sql'), 'utf8');
const newDesc = (sql.match(/SET description = '([^']*)'/) ?? [])[1] ?? '';

describe('миграция 1555: описание «Тропа медведя (Долина смерти)»', () => {
  it('пишет новое описание только этому маршруту и только поверх текста про Кроноцкий', () => {
    expect(sql).toContain("WHERE kr.slug = 'tropa-medvedya-dolina-smerti-2'");
    expect(sql).toContain("AND kr.description LIKE '%один из самых необычных объектов Кроноцкого заповедника%'");
    const sets = [...sql.matchAll(/\bSET\s+(\w+)\s*=/g)].map((m) => m[1]);
    expect(sets).toEqual(['description']);
  });

  it('новое описание называет Мутновский, Горелый и Малую долину смерти, без Кроноцкого', () => {
    expect(newDesc).toContain('Мутновск');
    expect(newDesc).toContain('Горел');
    expect(newDesc).toContain('Малой долине смерти');
    expect(newDesc).not.toMatch(/Кроноцк/i);
    expect(newDesc).not.toMatch(/инспектор|заповедн/i);
  });

  it('не привязывает маршрут к /places/dolina-smerti', () => {
    const stmts = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    expect(stmts).not.toContain('/places/dolina-smerti');
    expect(stmts).not.toMatch(/INSERT INTO\s+route_places|UPDATE\s+route_places/i);
  });

  it('записывает правку как решение владельца, чтобы очереди описаний её не переписали', () => {
    expect(sql).toContain("'owner-decision'");
  });
});

describe('сниппет /routes/tropa-medvedya-dolina-smerti-2', () => {
  const meta = ROUTE_SEARCH_META['tropa-medvedya-dolina-smerti-2'];
  it('meta description и og:description без «Авачинский» и Кроноцкого, с Мутновским', () => {
    expect(meta).toBeDefined();
    expect(meta.description).toContain('Мутновского');
    expect(meta.description).not.toMatch(/Авачинск|Кроноцк/);
    expect(meta.description.length).toBeLessThanOrEqual(160);
  });
  it('title остаётся прежним', () => {
    expect(meta.title).toBe('Тропа медведя (Долина смерти) — маршрут на Камчатке');
  });
});
