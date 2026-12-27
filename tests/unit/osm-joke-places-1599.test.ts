/** Миграция 1599 скрывает ровно те записи, что названы, а три соседние не трогает. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync('migrations/1599_hide_osm_joke_places.sql', 'utf8');
const listed = [...sql.matchAll(/\('([0-9a-f-]{36})', '([^']+)'\)/g)].map((m) => ({ id: m[1], name: m[2] }));
const snapshot = JSON.parse(readFileSync('data/audit/places-snapshot-2026-08-15.json', 'utf8')) as Array<{ id: string; name: string }>;

describe('1599: точки-шутки с открытой карты', () => {
  it('у каждого id в списке — его собственное имя из снимка мест', () => {
    expect(listed).toHaveLength(11);
    for (const row of listed) expect(snapshot.find((p) => p.id === row.id)?.name).toBe(row.name);
  });

  it('Сосед, Близнец и Юпитер остаются на карте', () => {
    for (const name of ['кратер Сосед', 'сопка Близнец', 'Кратер Юпитер', 'кратер Келля']) {
      expect(listed.map((r) => r.name)).not.toContain(name);
    }
  });
});
