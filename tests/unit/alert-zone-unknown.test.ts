/**
 * Сторож: «зона не установлена» ≠ «везде» (17.09).
 *
 * Паводковая сводка МЧС 17.09 (западное побережье, ~300 км от Петропавловска)
 * красила в красный обе городские сопки в центре города. Сводка режется по
 * темам (mintur-bulletin-split), и у трёх кусков округ не назван: «река
 * Большой Воровской», «северо-восточное побережье», «подтопление придомовых
 * территорий». Механизм: (1) в куске нет ни вулкана, ни округа из списка;
 * (2) не нашли → дефолт ['avachinsky'] — зона Петропавловска; (3) SQL в
 * safety-ingest читал пустые зоны как «весь край»; (4) severity >= 2 → red.
 * Тот же дефолт латали по округу за раз трижды (29.07, 06.08, 10.08).
 *
 * Правило одно на три места, и держится оно здесь: mchs_zones возвращает []
 * когда не знает; оба SQL-предиката (safety-ingest, collect-signals) пустоту
 * НЕ считают совпадением; журнал пишет geo_unmatched. Явное «по краю» в
 * тексте — данные, не дефолт, и даёт весь край: четыре зоны и метки дальних
 * округов (15.10 — без них «по всему краю» не доходило до Командор).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mchs_zones } from '@/lib/services/safety/seismic-parser';
import { KRAI_FAR_ZONES } from '@/lib/safety/krai-far';

const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf-8');
const ALL = new Set(['avachinsky', 'eastern', 'western', 'northern', ...KRAI_FAR_ZONES]);

describe('mchs_zones — три исхода', () => {
  it('округ из списка → его зона (Усть-Большерецкий — западная)', () => {
    expect(mchs_zones('дорога мыс Левашова — посёлок Октябрьский в Усть-Большерецком округе')).toEqual(['western']);
  });

  it('округ, добавленный по прошлому инциденту, узнаётся (Соболевский — западная, 06.08)', () => {
    expect(mchs_zones('Камчатские спасатели МЧС России выдвинулись в Соболевский округ, где может сложиться непростая гидрологическая обстановка')).toEqual(['western']);
  });

  it('три куска сводки 17.09 без округа → [] — не Авачинская (они и красили сопки)', () => {
    // Большая Воровская с 25.09 в карте рек (источник — УГМС 13.09: «в районе
    // села Соболево»), и этот кусок получает свою зону, западную. Смысл сторожа
    // не меняется: Авачинской здесь нет.
    expect(mchs_zones('При достижении уровней неблагоприятного явления на реке Большой Воровской, а также при выходе воды на пойму, подтоплений населённых пунктов не прогнозируется')).toEqual(['western']);
    expect(mchs_zones('На северо-восточном побережье Камчатки ожидался размыв песчаных кос морской водой, а также подтопление низменных участков')).toEqual([]);
    expect(mchs_zones('При достижении уровня опасного явления возможно частичное подтопление придомовых и дворовых территорий, расположенных в прибрежной зоне реки')).toEqual([]);
  });

  it('склонённое имя вулкана узнаётся — раньше это маскировал дефолт', () => {
    expect(mchs_zones('не приближаться к вулкану Мутновскому')).toEqual(['avachinsky']);
    expect(mchs_zones('пепловый выброс на Ключевском')).toEqual(['northern']);
    expect(mchs_zones('в районе Шивелуча')).toEqual(['northern']);
  });

  it('«по Камчатскому краю» / «по всему краю» / «на территории края» → весь край, с дальними округами', () => {
    expect(new Set(mchs_zones('По Камчатскому краю ожидается усиление ветра до 25 м/с'))).toEqual(ALL);
    expect(new Set(mchs_zones('штормовое предупреждение по всему краю'))).toEqual(ALL);
    expect(new Set(mchs_zones('на территории края сохраняется высокая пожарная опасность'))).toEqual(ALL);
  });

  it('конкретный округ побеждает «по краю»: текст про Соболевский с оборотом «по краю» — не все зоны', () => {
    // Специфика важнее общности: если округ назван, общекраевой оборот не
    // расширяет предупреждение на чужие зоны.
    expect(mchs_zones('По Камчатскому краю: в Мильковском округе ожидается подъём воды')).toEqual(['northern']);
  });

  it('«Камчатские спасатели» — не «по Камчатскому краю»: слово «Камчатск» само по себе не общекраевое', () => {
    expect(mchs_zones('Камчатские спасатели провели учения')).toEqual([]);
  });
});

describe('оба SQL-предиката читают пустые зоны как «никого»', () => {
  // Предикат мест переехал из крон-роута в свой модуль 27.09: внутри роута его
  // нельзя было прогнать без походов за сводками, и два дефекта дожили до
  // прода (пепел Шивелуча на Ключевском; дорожный алерт на полкрая). Правило
  // от переезда не изменилось, и этот сторож держит его там, где оно теперь
  // живёт. Исполняет его tests/integration/alert-place-scope.pg.test.ts.
  const FILES = ['lib/services/safety/alert-place-scope.ts', 'lib/routes/collect-signals.ts'];

  for (const f of FILES) {
    it(`${f}: нет ветки affected_zones IS NULL / = '{}'`, () => {
      const src = read(f);
      // Комментарии могут цитировать старую форму — смотрим только SQL внутри
      // шаблонных строк: убираем строки, начинающиеся с -- или *.
      const sqlOnly = src.split('\n').filter(l => !/^\s*(--|\*|\/\/)/.test(l)).join('\n');
      expect(sqlOnly, `${f} снова считает пустые зоны общекраевыми`).not.toMatch(/affected_zones\s+IS\s+NULL/);
      expect(sqlOnly, `${f} снова считает пустые зоны общекраевыми`).not.toMatch(/affected_zones\s*=\s*'\{\}'/);
    });
  }

  it('незональная ветка совпадает только по ark.zone = ANY(ea.affected_zones)', () => {
    expect(read(FILES[0])).toMatch(/AND \(\s*ark\.zone = ANY\(ea\.affected_zones\)/);
  });

  it('рода с точным местом в зональную ветку не падают (27.09)', () => {
    // Дорожный алерт, вулканическое извержение и пожар знают своё место
    // точно. Не привязалось — не красит никого; зона им не замена, иначе
    // возвращается «Вилючинский перевал» на Курильском озере.
    const src = read(FILES[0]);
    expect(src).toMatch(/AND NOT \(\$\{PLACE_SCOPED_SQL\}\)/);
    expect(src).toMatch(/PLACE_SCOPED_TYPES = \['road_closure', 'fire_danger', 'volcanic_eruption', 'park_closure', 'park_status_unknown'\]/);
  });

  it('collect-signals: зональная ветка — та же, что у мест (03.10)', () => {
    // До 03.10 у маршрута была своя копия предиката (`ea.affected_zones &&
    // зоны маршрута`), и она разошлась с правилом мест. Теперь маршрут
    // предъявляет ALERT_MATCH_SQL псевдо-места со своими зонами: совпадение
    // зоны — `ark.zone = ANY(ea.affected_zones)` из FILES[0], а нет зон —
    // зона NULL, и ветка молчит.
    const cs = read(FILES[1]);
    expect(cs).toMatch(/JOIN ark ON \(\$\{ALERT_MATCH_SQL\}\)/);
    expect(cs).toMatch(/ELSE ARRAY\[NULL\]::text\[\]/);
  });
});

describe('журнал называет пустые зоны своим именем', () => {
  it('saveEvent эмитит geo_unmatched, когда зон нет', () => {
    expect(read('lib/services/safety/seismic-parser.ts'))
      .toMatch(/affected_zones\.length > 0 \? 'geo_matched' : 'geo_unmatched'/);
  });

  it('в mchs_zones больше нет дефолта в Авачинскую', () => {
    const src = read('lib/services/safety/seismic-parser.ts');
    const fn = src.slice(src.indexOf('export function mchs_zones'), src.indexOf('export function titleFingerprint'));
    expect(fn).not.toMatch(/:\s*\['avachinsky'\]/);
    expect(fn).toMatch(/return \[\];/);
  });
});

describe('уже сохранённые строки со старым дефолтом лечатся на следующем инжесте', () => {
  // Правка парсера проспективна: INSERT гасит ON CONFLICT, а дедуп-UPDATE
  // продлевает срок через GREATEST, пока лента републикует сводку. Без этого
  // шага строки с ['avachinsky'] жили бы до пяти суток (flood = 120 ч), и
  // «я же починил» не доходило бы до сопок.
  const src = read('lib/services/safety/seismic-parser.ts');
  // Запрос сверки обёрнут в функцию (#4942): повтор сверяется по двум заголовкам.
  const DEDUP_START = 'const dedupBy = (title: string) => query(';
  const upd = src.slice(src.indexOf(DEDUP_START), src.indexOf("return 'skipped';", src.indexOf(DEDUP_START)));

  it('дедуп-UPDATE переписывает зоны ТОЛЬКО с подписью старого дефолта и только если классификатор даёт другое', () => {
    expect(upd).toMatch(/affected_zones = CASE/);
    expect(upd).toMatch(/external_alerts\.affected_zones = ARRAY\['avachinsky'\]::text\[\]/);
    expect(upd).toMatch(/IS DISTINCT FROM \$6::text\[\]/);
    expect(upd).toMatch(/ELSE external_alerts\.affected_zones/);
  });

  it('смена зон возвращается как rezoned и уходит в журнал с «откуда → куда»', () => {
    expect(upd).toMatch(/AS rezoned/);
    // «Откуда» — зоны строки до записи (prev), а не подставленный дефолт:
    // с 09.10 лечатся и строки, разобранные до меток дальних округов (#2293).
    expect(upd).toMatch(/prev\.affected_zones AS prev_zones/);
    expect(upd).toMatch(/rezoned_from: dup\.rows\[0\]\?\.prev_zones \?\? null, rezoned_to: event\.affected_zones/);
  });

  it('строка, разобранная до меток дальних округов, получает их один раз (#2293)', () => {
    expect(upd).toMatch(/OR \(\$6::text\[\] && \$7::text\[\] AND NOT \(external_alerts\.affected_zones && \$7::text\[\]\)\)/);
    // $6 — зоны события, $7 — метки дальних округов (дальше — дата и парки, 1394).
    expect(upd).toMatch(/event\.affected_zones, \[\.\.\.KRAI_FAR_ZONES\]/);
  });
});
