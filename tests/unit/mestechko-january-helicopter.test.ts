/**
 * Миграция 1576: два вертолётных облёта «Местечка Камчатка» по объявлению
 * оператора от 25.12.2026 (слово владельца 25.12 «правь»).
 *
 * Сторож держит смысл правки: меняется только записанное 1217, правка
 * оператора на проверке не перетирается, а того, чего объявление не говорит
 * (даты, сезон, расписание, единица цены), миграция не записывает (§4.0).
 * Само исполнение проверено на настоящем PostgreSQL: первый проход меняет
 * строки, повтор — ноль.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(join(process.cwd(), 'migrations', '1576_mestechko_january_helicopter.sql'), 'utf8');
/** Только команды: шапка-комментарий объясняет, чего миграция НЕ делает. */
const code = sql.split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n');
const updates = code.split(/\n(?=UPDATE operator_tours)/).filter((s) => s.startsWith('UPDATE operator_tours'));

describe('1576: облёты «Местечка» по объявлению о январских праздниках', () => {
  it('каждая правка — только туру «Местечка» и только без правки того же поля на проверке', () => {
    expect(updates).toHaveLength(4);
    for (const u of updates) {
      expect(u).toContain("p.slug = 'mestechko'");
      expect(u).toContain("e.moderation_status = 'pending'");
      expect(u).toMatch(/e\.patch \? '/);
    }
  });

  it('цена меняется только с записанных 55 000 и только у облёта Корякского и Авачинского', () => {
    const priced = updates.filter((u) => /SET base_price/.test(u));
    expect(priced).toHaveLength(1);
    expect(priced[0]).toContain("t.slug = 'mestechko-oblet-koryakskiy-avachinskiy'");
    expect(priced[0]).toContain('t.base_price = 55000');
    expect(priced[0]).toContain('SET base_price = 60000');
  });

  it('дат, сезона, расписания и единицы цены миграция не записывает: объявление их не называет', () => {
    for (const column of ['season_start', 'season_end', 'seasonal_only', 'schedule_kind', 'price_unit', 'is_published', 'main_place_id']) {
      expect(code).not.toContain(column);
    }
    expect(code).not.toMatch(/INSERT INTO/i);
  });

  it('состав дописывается, записанное оператором не удаляется', () => {
    const composed = updates.find((u) => /SET included/.test(u)) ?? '';
    expect(composed).toContain('t.included ||');
    expect(composed).toContain('WHERE NOT (x = ANY(t.included))');
    expect(composed).not.toMatch(/array_remove/);
  });
});
