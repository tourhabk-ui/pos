/**
 * Прямой запрет туристам — один набор шаблонов для классификатора и для цвета.
 *
 * 03.10 (поправка к #2195): региональная двойка стала жёлтой, но прямой запрет
 * выхода туристам — тоже двойка, и понижать его нельзя. Признак считается в SQL
 * ТЕМИ ЖЕ шаблонами, что у классификатора. Сторож держит связку: шаблоны в
 * одном модуле, SQL несёт их дословно, оба правила цвета их спрашивают.
 * Совпадение JS и PostgreSQL на формулировках МЧС проверяет
 * tests/integration/alert-place-scope.pg.test.ts.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BAN_AUDIENCE, BAN_VERB, MOUNTAIN_BAN_PLACE_SQL, MOUNTAIN_BAN_PLACE_TYPES, TOURIST_BAN_SQL } from '@/lib/services/safety/tourist-ban';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');

describe('шаблоны запрета — один источник', () => {
  it('SQL несёт шаблоны дословно, в долларовых кавычках', () => {
    expect(TOURIST_BAN_SQL).toContain(`$ban_a$${BAN_AUDIENCE.source}$ban_a$`);
    expect(TOURIST_BAN_SQL).toContain(`$ban_v$${BAN_VERB.source}$ban_v$`);
  });
  it('классификатор берёт шаблоны из модуля, своей копии у него нет', () => {
    const parser = read('lib/services/safety/seismic-parser.ts');
    expect(parser).toMatch(/import \{ BAN_AUDIENCE, BAN_VERB \} from '@\/lib\/services\/safety\/tourist-ban'/);
    expect(parser).not.toMatch(/const BAN_AUDIENCE\s*=/);
    expect(parser).not.toMatch(/const BAN_VERB\s*=/);
  });
});

describe('запрет туристам не бывает зональным', () => {
  it('статус места: краевой запрет красит красным только горные/лавиноопасные места (19.12)', () => {
    const ingest = read('app/api/cron/safety-ingest/route.ts');
    expect(ingest).toMatch(/COALESCE\(\$\{ALERT_ZONAL_ONLY_SQL\}, false\) AS zonal/);
    expect(ingest).toMatch(/COALESCE\(\$\{ALERT_ZONAL_ONLY_SQL\} AND \$\{TOURIST_BAN_SQL\} AND \$\{MOUNTAIN_BAN_PLACE_SQL\}, false\) AS mountain_ban/);
    expect(ingest).toContain("'red:regional_ban'");
    expect(ingest).toContain("'yellow:regional_mchs'");
    expect(MOUNTAIN_BAN_PLACE_TYPES).toEqual(['volcano', 'mountain', 'pass', 'glacier', 'plateau', 'cave']);
    expect(MOUNTAIN_BAN_PLACE_SQL).toContain("'volcano'");
    expect(MOUNTAIN_BAN_PLACE_SQL).not.toContain("'beach'");
    expect(MOUNTAIN_BAN_PLACE_SQL).not.toContain("'bay'");
    expect(MOUNTAIN_BAN_PLACE_SQL).not.toContain("'hot_spring'");
  });
  it('вердикт маршрута: зональный признак исключает запрет и закрытие парка', () => {
    const cs = read('lib/routes/collect-signals.ts');
    // С 03.10 маршрут считает признак ТЕМ ЖЕ выражением, что статус места:
    // закрытие парка, дорога и пожар в ALERT_ZONAL_ONLY_SQL не зональные по
    // построению, запрет туристам — по TOURIST_BAN_SQL.
    expect(cs).toMatch(/import \{ TOURIST_BAN_SQL \} from '@\/lib\/services\/safety\/tourist-ban'/);
    expect(cs).toMatch(/bool_and\(COALESCE\(\$\{ALERT_ZONAL_ONLY_SQL\} AND NOT \$\{TOURIST_BAN_SQL\}, false\)\) AS zonal/);
    // Пропуск ответа сервера — не «зональное»: судится строже.
    expect(cs).toMatch(/zonal: r\.zonal === true/);
  });
});
