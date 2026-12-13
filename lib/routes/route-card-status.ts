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
 */
export function routeCardVerdict(data: CardVerdictInput | null | undefined): CardVerdictInput | null {
  if (!data) return null;
  const s = data.signals;
  const signals: RouteSignals = {
    alerts: (s.alerts ?? []).filter(isRouteSpecificAlert),
    volcanoes: s.volcanoes ?? [],
    inSeason: s.inSeason,
    weather: s.weather,
    closures: s.closures ?? [],
    // undefined — сигнала нет; null («не прочитан») карточка не предъявляет.
    ...(s.park ? { park: s.park } : {}),
  };
  const v = goVerdict(signals);
  if (v.status === 'go') return null;
  return { verdict: { ...v, unknown: [], label: VERDICT_LABELS[v.status] }, signals };
}

/**
 * Километры для подписи человеку: «3,8 км», а не «3.841648953943846 км»
 * (живая карточка Авачинского перевала, 12.12).
 */
export function kmWords(km: number): string {
  const digits = km < 10 ? 1 : 0;
  return `${km.toLocaleString('ru-RU', { maximumFractionDigits: digits })} км`;
}

/** Строка «статус не известен / нет данных» — незнание, а не ограничение места. */
const UNKNOWN_STATUS_TEXT = /не\s+известен|не\s+известно|нет\s+данных/i;

/**
 * Ограничения мест этого маршрута для карточки: закрытие точки и её
 * собственные сообщения. Строки «статус не известен» снимаются; точка, у
 * которой после этого нечего сказать и которая открыта, уходит из списка.
 */
export function routePlaceAlerts<T extends { isOpen: boolean; message: string | null; activeAlerts: string[] }>(list: readonly T[]): T[] {
  return list
    .map((a) => ({
      ...a,
      message: a.message && UNKNOWN_STATUS_TEXT.test(a.message) ? null : a.message,
      activeAlerts: a.activeAlerts.filter((t) => !UNKNOWN_STATUS_TEXT.test(t)),
    }))
    .filter((a) => !a.isOpen || a.message !== null || a.activeAlerts.length > 0);
}

