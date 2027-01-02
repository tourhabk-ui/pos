/**
 * lib/routes/route-card-status.ts — что карточка маршрута говорит о «сегодня»
 * (редизайн /routes/[slug] по макету Эскиза v2, слово владельца 12.12).
 *
 * Владелец 12.12: на карточке маршрута — только правдивые ограничения ЭТОГО
 * маршрута и его мест, без шума про неизвестный статус и без глобальной
 * ленты всех ограничений края. Живая карточка «Авачинского перевала» четыре
 * раза подряд повторяла «Статус парка «Налычево» не известен…» — блок
 * вердикта, его факты, строка у навигации и сводка «Безопасность».
 *
 * Правило карточки (сам вердикт — lib/routes/go-verdict — не меняется: его
 * же читают Кузьмич и MCP):
 *   1. Из сигналов убираются строки «статус не известен» (тип
 *      `park_status_unknown`) и региональные предупреждения, пришедшие к
 *      маршруту только по зоне края (`zonal: true`), кроме важности 3
 *      (цунами и подобное — запрет при любой зоне).
 *   2. «Не смогли узнать» (`null`) карточка не предъявляет: незнание — не
 *      ограничение. Вердикт пересчитывается по тому, что известно.
 *   3. Пересчёт дал «Идти» — блока нет. Иначе блок показывает настоящую
 *      причину: закрытую точку, закрытие парком, запрет МЧС, код KVERT,
 *      опасную погоду, межсезонье.
 *   4. Экстренное предупреждение МЧС для района маршрута — одна строка рядом
 *      с вердиктом (`routeEmergencyLine`, слово владельца 02.01.2027).
 *
 * Сторож: tests/unit/route-detail-v2.test.tsx.
 */
import { goVerdict, VERDICT_LABELS, type RouteSignals, type Verdict } from '@/lib/routes/go-verdict';

/** Ответ /api/routes/[id]/verdict — та же форма, что у RouteVerdict. */
export interface CardVerdictInput {
  verdict: Verdict & { label: string };
  signals: RouteSignals;
}

/** Типы строк, которые говорят «не знаем», а не «ограничено». */
export const UNKNOWN_STATUS_ALERT_TYPES: ReadonlySet<string> = new Set(['park_status_unknown']);

/** Предупреждение — про этот маршрут, а не «статус не известен» и не лента края. */
export function isRouteSpecificAlert(a: { severity: number; type?: string | null; zonal?: boolean }): boolean {
  if (a.type && UNKNOWN_STATUS_ALERT_TYPES.has(a.type)) return false;
  if (a.zonal === true && a.severity < 3) return false;
  return true;
}

/**
 * Вердикт для карточки маршрута или null — показывать нечего.
 * null на входе (ответа ещё нет) — тоже null: пустого места под скелетон нет.
 *
 * Вердикт считается по ИЗВЕСТНОМУ (null → «нет ограничений» только внутри
 * расчёта: незнание — не ограничение). Но в сигналы, которые карточка
 * показывает под вердиктом, null уходит как null: «не смогли узнать» остаётся
 * словами «не смогли узнать», а не превращается в «предупреждений нет»,
 * «вулканов нет», «закрытий нет», пока другое настоящее ограничение держит
 * блок на экране (Bugbot к #4321).
 */
export function routeCardVerdict(data: CardVerdictInput | null | undefined): CardVerdictInput | null {
  if (!data) return null;
  const s = data.signals;
  const alerts = s.alerts == null ? null : s.alerts.filter(isRouteSpecificAlert);
  // undefined — поле старого ответа сервера: строки о нём нет вовсе.
  const shown: RouteSignals = {
    alerts,
    volcanoes: s.volcanoes ?? null,
    inSeason: s.inSeason,
    weather: s.weather,
    closures: s.closures,
    // undefined — сигнала нет; null («не прочитан») карточка не предъявляет.
    ...(s.park ? { park: s.park } : {}),
  };
  const known: RouteSignals = {
    ...shown,
    alerts: alerts ?? [],
    volcanoes: shown.volcanoes ?? [],
    closures: s.closures ?? [],
  };
  const v = goVerdict(known);
  if (v.status === 'go') return null;
  const unknown: string[] = [];
  if (alerts === null) unknown.push('предупреждения');
  if (shown.volcanoes === null) unknown.push('вулканы на маршруте');
  if (s.closures === null) unknown.push('закрытые точки');
  return { verdict: { ...v, unknown, label: VERDICT_LABELS[v.status] }, signals: shown };
}

export interface RouteEmergencyLineData { text: string; /** Сколько экстренных ещё, кроме названного. */ more: number }

/** «Экстренное предупреждение [на <даты>] (<явление>)» — и ничего после скобки. */
const EMERGENCY_SHAPE = /^экстренное\s+предупреждение(?:\s+на\s+(\d[^():]*?))?\s*\(([^()]+)\)\.?$/i;

/**
 * Заголовок МЧС словами короткой строки: на телефоне 390 px полный занимал три
 * строки (#5185). Уходят «предупреждение», год и скобки; «МЧС», «экстренно»,
 * даты и явление остаются словами МЧС. Заголовок другой формы (без явления,
 * с «отменено» в конце) не сокращается: что в нём лишнее, правило не знает.
 */
function emergencyWords(title: string): string {
  const m = EMERGENCY_SHAPE.exec(title);
  const what = m?.[2]?.trim();
  if (!what) return `МЧС: ${title.charAt(0).toLowerCase()}${title.slice(1)}`;
  const dates = m?.[1]
    ?.replace(/\s*\d{4}\s*(?:г\.|года)?/g, '')
    .replace(/(\d)\s*[-–—]\s*(?=\d)/g, '$1–')
    .replace(/\s+[-–—]\s*/g, '\u00a0– ')
    .replace(/(\d)\s+(?=[а-яё])/gi, '$1\u00a0')
    .trim();
  return `МЧС, экстренно: ${dates ? `${dates}, ` : ''}${what}`;
}

/**
 * Строка об экстренном предупреждении МЧС или null. Сборщик отдаёт только
 * предупреждения, дошедшие до маршрута, и по порядку: тяжёлое раньше, суша
 * раньше моря — называется первое. То, что уже стоит причиной вердикта на этой
 * же карточке, второй раз не повторяется.
 */
export function routeEmergencyLine(
  data: CardVerdictInput | null | undefined, card: CardVerdictInput | null,
): RouteEmergencyLineData | null {
  const reason = card?.verdict.reason ?? '';
  const list = (data?.signals.alerts ?? [])
    .filter((a) => a.emergency && !reason.includes(a.title) && !reason.includes(a.emergency));
  const first = list[0]?.emergency?.trim();
  if (!first) return null;
  return { text: emergencyWords(first), more: list.length - 1 };
}

/**
 * Километры для подписи человеку: «3,8 км», а не «3.841648953943846 км»
 * (живая карточка Авачинского перевала, 12.12).
 */
export function kmWords(km: number): string {
  const digits = km < 10 ? 1 : 0;
  return `${km.toLocaleString('ru-RU', { maximumFractionDigits: digits })} км`;
}

/**
 * Техническая заглушка «статус не известен» — строка, которую платформа
 * сочиняет сама, когда сводку парка не нашла: «Статус парка «Налычево» не
 * известен: …», «Природный парк X: статус не известен», «Статус парка на этот
 * день не известен: …», либо сообщение, целиком состоящее из «не известен» /
 * «нет данных». Настоящие тексты места («Дорога размыта, данных об открытии
 * нет», «Закрыто до июня, статус тропы не известен») заглушкой не считаются:
 * совпадение только с НАЧАЛА строки и по точной форме (Bugbot к #4321).
 */
const UNKNOWN_STATUS_STUB = new RegExp(
  '^\\s*(?:'
  + '(?:природный\\s+парк|парк)(?![а-яё])[^:.]{0,80}:\\s*статус\\s+(?:не\\s+известен|неизвестен)'
  + '|статус\\s+(?:парка|маршрута|места)(?![а-яё])[^:.]{0,100}?\\s+(?:не\\s+известен|неизвестен)'
  + '|(?:статус\\s+)?(?:не\\s+известен|не\\s+известно|неизвестен|нет\\s+данных)[\\s.:;…!-]*$'
  + ')',
  'i',
);

/** Строка — техническая заглушка «статус не известен», а не настоящий текст. */
export function isUnknownStatusStub(text: string | null | undefined): boolean {
  return typeof text === 'string' && UNKNOWN_STATUS_STUB.test(text);
}

/**
 * Ограничения мест этого маршрута для карточки: закрытие точки и её
 * собственные сообщения. Снимаются только заглушки «статус не известен»
 * (isUnknownStatusStub); точка, у которой после этого нечего сказать и
 * которая открыта, уходит из списка. Настоящие сообщения не трогаются.
 */
export function routePlaceAlerts<T extends { isOpen: boolean; message: string | null; activeAlerts: string[] }>(list: readonly T[]): T[] {
  return list
    .map((a) => ({
      ...a,
      message: a.message && isUnknownStatusStub(a.message) ? null : a.message,
      activeAlerts: a.activeAlerts.filter((t) => !isUnknownStatusStub(t)),
    }))
    .filter((a) => !a.isOpen || a.message !== null || a.activeAlerts.length > 0);
}
