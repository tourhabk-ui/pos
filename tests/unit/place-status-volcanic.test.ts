/**
 * Сторож: статус места — максимум по всем шкалам, включая вулканические (26.09).
 *
 * Внешняя сверка 26.09, подтверждена на проде через MCP: «Шивелуч (вулкан)
 * [ЗЕЛЁНЫЙ]», а строкой ниже — «KVERT: ОРАНЖЕВЫЙ — высокая активность. Пепел
 * до 12.0 км». Мутновский — [ЗЕЛЁНЫЙ] при жёлтом КФ ЕГС (242 события).
 * `recommender_status`, который читают карточка, маршруты, загрузка и
 * Кузьмич, считался по алертам и загрузке — коды вулканов в нём не
 * участвовали.
 *
 * Поведение SQL проверено на PostgreSQL 16 (26.09): оранжевый KVERT — red,
 * жёлтый КФ ЕГС — yellow, устаревшие коды не голосуют, алерт severity 2 —
 * red по-прежнему. Здесь держится форма, которая это даёт.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const SRC = read('app/api/cron/safety-ingest/route.ts');
const FN = SRC.slice(SRC.indexOf('async function updateRealTimeStatus'), SRC.indexOf('async function dispatchPushAlerts'));

describe('recommender_status поднимается вулканическими шкалами', () => {
  it('функция найдена', () => {
    expect(FN.length).toBeGreaterThan(200);
  });

  it('обе шкалы читаются: KVERT и сводка КФ ЕГС', () => {
    expect(FN).toMatch(/FROM volcano_status vs/);
    expect(FN).toMatch(/FROM volcano_bulletin_kfegs b/);
  });

  it('оранжевый/красный — red, жёлтый — yellow (правило радара levelForColor)', () => {
    expect(FN).toMatch(/WHEN volc\.level >= 2 THEN 'red(?::[a-z_]+)?'/);
    expect(FN).toMatch(/WHEN volc\.level >= 1 THEN 'yellow(?::[a-z_]+)?'/);
    expect(FN).toMatch(/WHEN 'orange' THEN 2/);
  });

  it('красный по вулкану стоит до веток загрузки: пустое место под пеплом не зелёное', () => {
    const red = FN.search(/WHEN volc\.level >= 2 THEN 'red(?::[a-z_]+)?'/);
    const crowd = FN.indexOf('WHEN lrs.tourists_today >=');
    expect(red).toBeGreaterThan(0);
    expect(red).toBeLessThan(crowd);
  });

  it('устаревшая шкала не голосует — пороги из тех же констант, что у остальной платформы', () => {
    expect(FN).toMatch(/\[VOLCANO_STALE_DAYS, KFEGS_MAX_AGE_DAYS \+ 1(?:, [\w.]+)*\]/);
    expect(FN).toMatch(/vs\.observed_at > NOW\(\) - INTERVAL '1 day' \* \$1::int/);
    expect(FN).toMatch(/NOW\(\) - INTERVAL '1 day' \* \$2::int/);
  });
});

// Дата наблюдения KVERT у Кузьмича — по Камчатке, как в get_volcano_status и
// на карточке места. До 17.11 здесь сверялся текст исходника guardian-context;
// с #3487 день считает один хелпер (volcanoObservationDate), а поведение —
// вывод guardian, get_volcano_status и рендер бейджа на дате около полуночи —
// держит tests/unit/volcano-observation-day.test.tsx.

/**
 * Места у вулкана — поимённая привязка (миграция 1029, «да» владельца 26.09).
 * Проверено на PostgreSQL 16: «Скитур на Мутновский» жёлтый вслед за
 * Мутновским, посторонняя точка зелёная, повторный прогон миграции — no-op.
 */
describe('место у вулкана получает его уровень', () => {
  const MIG = read('migrations/1029_place_volcano_links.sql');

  it('статус спрашивает шкалы и своего вулкана, и привязанного', () => {
    expect(FN).toMatch(/volc_arks AS \(/);
    expect(FN).toMatch(/JOIN place_volcano_links l ON l\.place_id = p\.id::text/);
    expect(FN).toMatch(/FROM volc_arks va\s+\) s\s+GROUP BY s\.lrs_id/);
  });

  it('радиуса в правиле нет — числа с источником у вулканологов не нашлось', () => {
    expect(FN).not.toMatch(/radius|радиус_км|distanceKm/);
  });

  it('миграция кладёт привязку, только если совпали и id, и название — и причину словами', () => {
    expect(MIG).toMatch(/JOIN places p ON p\.id::text = w\.place_id::text AND p\.name = w\.place_name/);
    expect(MIG).toMatch(/JOIN places v ON v\.id::text = w\.volcano_place_id::text AND v\.name = w\.volcano_name/);
    expect(MIG).toMatch(/reason\s+TEXT NOT NULL CHECK \(length\(trim\(reason\)\) > 0\)/);
    expect(MIG).toMatch(/ON CONFLICT \(place_id, volcano_place_id\) DO NOTHING/);
  });

  it('Кузьмич называет вулкан, по которому поднят статус места', () => {
    const g = read('lib/kuzmich/guardian-context.ts');
    expect(g).toContain('AS linked_volcanoes');
    expect(g).toContain('Место у вулкана ${p.linked_volcanoes}: статус учитывает его шкалы KVERT и КФ ЕГС. ');
    // Два цвета двух шкал рядом читались как расхождение (канал, 08.10).
    expect(g).toContain('Цвет в скобках — статус места для выхода, а не код KVERT');
  });
});
