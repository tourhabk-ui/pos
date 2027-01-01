import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('/articles/zima ведёт на 3 дня зимой', () => {
  it('миграция 1556 добавляет ссылку на 3 дня зимой идемпотентно', () => {
    const sql = readFileSync(join(process.cwd(), 'migrations/1556_zima_backlink_3_dnya_zimoy_1512.sql'), 'utf8');
    expect(sql).toContain('/kamchatka-za-3-dnya-zimoy');
    expect(sql).toContain("slug = 'zima'");
    expect(sql).toContain("NOT LIKE '%/kamchatka-za-3-dnya-zimoy%'");
    expect(sql).not.toMatch(/UPDATE\s+operator_tours/i);
  });
});
