/**
 * Глубина очага землетрясения словами — одна формулировка на строку тревоги
 * места (SQL), на список тревог маршрута и на сводку по краю (код) — #3904,
 * слово владельца 30.11: «3б».
 *
 * Зачем. 28.11 толчок ML 6.2 с очагом на глубине 189 км назывался в ответах
 * только заголовком «Землетрясение ML 6.2 — 72 км от Петропавловска-
 * Камчатского». Заголовок говорит о расстоянии до эпицентра и молчит о
 * глубине, а она решает, как трясло у поверхности. Глубина лежит в базе
 * своей колонкой (`external_alerts.depth_km`, миграция 1517) — здесь она
 * дописывается к заголовку при показе; сам заголовок в базе не меняется.
 *
 * Про «не знаю» (§4.0). Глубина известна, только когда это число в
 * (0; MAX_HYPOCENTER_DEPTH_KM] — то же правило, по которому она входит в
 * расчёт балла (`hypocentralKm`). Всё прочее — «не записана»: фраза не
 * строится, и ноль в тексте не появляется.
 *
 * Официальной оценки балльности здесь нет намеренно. Ленты землетрясений
 * (таблица emsd.ru, канал EQKam, USGS, посты КБГС) её не передают. Суточная
 * сводка МЧС называет «ощущалось силой до N баллов» — за сутки, без привязки
 * к толчку и месту, поэтому к записи о землетрясении её приложить нечем. Балл
 * по нашей формуле — оценка для охвата мест, туристу он не показывается.
 */

import { ALERT_HAZARD_SEPARATOR } from '@/lib/safety/alert-line';
import { MAX_HYPOCENTER_DEPTH_KM } from '@/lib/services/safety/shaking';

/** Род записи о землетрясении в `external_alerts.alert_type`. */
export const QUAKE_ALERT_TYPE = 'earthquake';

/**
 * Глубина очага, км, если она известна; иначе null. NUMERIC из базы драйвер
 * отдаёт строкой — строка с числом принимается.
 */
export function knownQuakeDepthKm(raw: unknown): number | null {
  const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  if (n <= 0 || n > MAX_HYPOCENTER_DEPTH_KM) return null;
  return n;
}

/**
 * Названа ли глубина словами в тексте самой записи (заголовок, описание).
 * У постов, разобранных из свободного текста, колонка глубины пуста, а текст
 * её называет: «на глубине 60 км», «Глубина (КМ): 0».
 */
export function quakeTextNamesDepth(...texts: Array<string | null | undefined>): boolean {
  return texts.some((t) => typeof t === 'string' && /глубин/iu.test(t));
}

/** «глубина очага 189 км»; глубина не известна — null. */
export function quakeDepthPhrase(depthKm: unknown): string | null {
  const d = knownQuakeDepthKm(depthKm);
  if (d === null) return null;
  const km = Math.round(d);
  return km < 1 ? 'глубина очага менее 1 км' : `глубина очага ${km} км`;
}

/**
 * Та же фраза в SQL: текст или NULL. `depthExpr` — выражение из кода
 * вызывающего модуля (имя колонки), не данные (§4). Округление — по numeric:
 * у float8 `round` идёт к чётному и разошёлся бы с `Math.round` на «…,5».
 */
export function quakeDepthPhraseSql(depthExpr: string): string {
  const d = `(${depthExpr})::numeric`;
  return `(CASE WHEN ${d} > 0 AND ${d} <= ${MAX_HYPOCENTER_DEPTH_KM}
        THEN CASE WHEN round(${d}) < 1 THEN 'глубина очага менее 1 км'
                  ELSE 'глубина очага ' || round(${d})::int::text || ' км' END
      END)`;
}

/** Заголовок землетрясения с глубиной: «…: глубина очага 189 км». Не землетрясение или глубина не известна — заголовок как есть. */
export function alertLineWithQuakeDepth(title: string, alertType: string | null | undefined, depthKm: unknown): string {
  if (alertType !== QUAKE_ALERT_TYPE) return title;
  const phrase = quakeDepthPhrase(depthKm);
  return phrase ? `${title}${ALERT_HAZARD_SEPARATOR}${phrase}` : title;
}

/**
 * То же в SQL. Разделитель — тот же `: `, что у дописанной опасности
 * закрытия парка: читатель, который ищет тревогу места по заголовку,
 * сравнивает правилом `alertLineIsTitle`, и строка с глубиной под него
 * подходит. NULL заголовка остаётся NULL (точка без тревог).
 */
export function alertLineWithQuakeDepthSql(titleExpr: string, typeExpr: string, depthExpr: string): string {
  return `(${titleExpr} || COALESCE('${ALERT_HAZARD_SEPARATOR}' || CASE WHEN ${typeExpr} = '${QUAKE_ALERT_TYPE}' THEN ${quakeDepthPhraseSql(depthExpr)} END, ''))`;
}

/**
 * Строка тревоги для запросов, где запись тревоги стоит под псевдонимом
 * `ea`: её пишет пересчёт статуса мест и по ней же сводка узнаёт свою запись
 * в строках мест. Список тревог маршрута (lib/routes/collect-signals.ts)
 * строит ту же строку в коде — `alertLineWithQuakeDepth`: об одном толчке
 * место и маршрут говорят одними словами. Совпадение держит
 * tests/integration/alert-place-scope.pg.test.ts.
 */
export const ALERT_LINE_WITH_QUAKE_DEPTH_SQL = alertLineWithQuakeDepthSql('ea.title', 'ea.alert_type', 'ea.depth_km');
