// @vitest-environment node
/**
 * 1596: /articles/zima получает таблицу средних температур декабря–марта
 * и два источника, уже указанные на страницах месяцев. Миграция идемпотентна.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const sql = readFileSync(join(process.cwd(), 'migrations/1596_zima_winter_month_temperatures.sql'), 'utf8');

describe('1596 температуры зимних месяцев на /articles/zima', () => {
  it('ставит таблицу с числами страниц месяцев и источники 27–28', () => {
    for (const n of ['−5,0 °C', '−16,2 °C', '−6,5 °C', '−18,3 °C', '−6,1 °C', '−15,9 °C', '−3,4 °C', '−11,1 °C']) {
      expect(sql).toContain(n);
    }
    expect(sql).toContain('https://pogodaiklimat.ru/climate/32583.htm');
    expect(sql).toContain('https://ru.wikipedia.org/wiki/Эссо');
    expect(sql).toContain("/kamchatka-v-dekabre");
    expect(sql).toContain("/kamchatka-v-marte");
    expect(sql).toContain("slug = 'zima'");
  });

  it('не трогает цены и повторно не дописывает источники', () => {
    expect(sql).not.toMatch(/₽/);
    expect(sql).toContain("body NOT LIKE '%27. «Погода и климат»%'");
  });
});
