/**
 * Что карточка места говорит о его статусе — чистая логика без вёрстки
 * (ревью Bugbot к #4322: закрытие, дневной цвет и предупреждения места не
 * должны пропадать друг из-за друга).
 *
 *  - административное закрытие (is_open = false) показывается ВСЕГДА, даже
 *    когда у места есть проверенная запись closure без запрета (Ключевская:
 *    closed: false) — запись «статус места» его не заменяет;
 *  - когда проверенная запись сама «закрыто», второй такой же красный блок не
 *    рисуем;
 *  - свежий красный или жёлтый цвет пересчёта (в том числе жёлтый от
 *    межсезонного закрытия троп парка) показывается плашкой, независимо от
 *    того, названо ли место в тексте предупреждения;
 *  - причина административного закрытия — запись человека, а если её нет —
 *    действующие предупреждения самого места, и только потом «не записана».
 */
import type { PlaceDay } from '@/lib/safety/place-day-status';
import { PARK_SEASON_ANSWER, PARK_SEASON_NOTE } from '@/lib/safety/place-day-status';
import { placeDayAnswer } from '@/lib/safety/place-day-words';

const KVERT_WORD: Record<string, string> = { yellow: 'жёлтый', orange: 'оранжевый', red: 'красный' };

export const CLOSURE_REASON_UNKNOWN = 'Причина не записана — уточните у МЧС перед выходом.';

/** Рисовать ли красный блок административного закрытия. */
export function showAdminClosure(statusClosed: boolean, officialClosed: boolean): boolean {
  return statusClosed && !officialClosed;
}

/** Предупреждения места, которые стали причиной закрытия (записи человека нет): первые три. */
export function adminClosureUsedAlerts(note: string | null | undefined, ownAlerts: readonly string[]): string[] {
  if (note?.trim()) return [];
  return ownAlerts.filter(Boolean).slice(0, 3);
}

/** Причина закрытия: запись человека → предупреждения места → честное «не записана». */
export function adminClosureReason(note: string | null | undefined, ownAlerts: readonly string[]): string {
  const n = note?.trim();
  if (n) return n;
  const alerts = adminClosureUsedAlerts(note, ownAlerts);
  if (alerts.length > 0) return alerts.join('; ');
  return CLOSURE_REASON_UNKNOWN;
}

export interface PlaceDayNotice {
  tone: 'red' | 'yellow';
  title: string;
  /** Пояснение к цвету: причина, а не повтор строк предупреждений (они рисуются отдельно). */
  lines: string[];
  /** Причины в самом месте нет — карточка ведёт в сводку. */
  toSvodka: boolean;
}

/**
 * Плашка свежего красного/жёлтого дня места. Зелёный, неизвестный и «закрыто»
 * плашки не дают (закрытие — свой красный блок).
 */
export function placeDayNotice(
  day: Pick<PlaceDay, 'level' | 'parkSeason'>,
  input: {
    ownAlerts: readonly string[];
    note?: string | null;
    linkedVolcanoes?: string | null;
    /** Место — вулкан: его шкалы (KVERT, КФ ЕГС) поднимают уровень места. */
    isVolcano?: boolean;
    /** Код KVERT самого места, если он известен. */
    volcanoColor?: string | null;
    /** В сводках есть строки НЕ о самом месте (краевые) — hasRegionalAlerts. */
    regionalAlerts?: boolean;
  },
): PlaceDayNotice | null {
  if (day.level !== 'red' && day.level !== 'yellow') return null;
  const lines: string[] = [];
  const note = input.note?.trim();
  if (note && !input.ownAlerts.includes(note)) lines.push(note);
  if (day.parkSeason) lines.push(PARK_SEASON_NOTE);
  let toSvodka = false;
  if (lines.length === 0 && input.ownAlerts.length === 0) {
    // Причину называем только ту, что подтверждена (Bugbot, третий проход):
    // шкалы вулкана — только при повышенном коде KVERT самого места. Пустой
    // список «своих» строк не значит, что уровень подняли вулканы: его могли
    // дать краевые предупреждения, загрузка или неизвестный статус парка.
    const kvert = input.volcanoColor ? KVERT_WORD[input.volcanoColor] : undefined;
    if (kvert) {
      // Блока вулкана на карточке v2 нет: подробности — в сводке.
      lines.push('Код вулкана KVERT — ' + kvert + '. Подробности — в сводке Ведара.');
      toSvodka = true;
    } else if (input.regionalAlerts) {
      lines.push('Повышенный режим действует по сводкам края — подробности в сводке Ведара.');
      toSvodka = true;
    } else {
      lines.push('Причину пересчёт не записал — уточните обстановку у МЧС.');
      toSvodka = true;
    }
  }
  return {
    tone: day.level,
    title: day.parkSeason ? PARK_SEASON_ANSWER : placeDayAnswer({ level: day.level, parkSeason: day.parkSeason }, input.ownAlerts.length),
    lines,
    toSvodka,
  };
}
