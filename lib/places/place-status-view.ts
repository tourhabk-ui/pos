/**
 * Что карточка места говорит о его статусе — чистая логика без вёрстки
 * (ревью Bugbot к #4322; уточнение 19.12 — разделение локальной опасности и
 * краевого предупреждения МЧС, без пустой заглушки).
 *
 *  - административное закрытие (is_open = false) показывается ВСЕГДА, даже
 *    когда у места есть проверенная запись closure без запрета (Ключевская:
 *    closed: false) — запись «статус места» его не заменяет;
 *  - когда проверенная запись сама «закрыто», второй такой же красный блок не
 *    рисуем;
 *  - свежий красный или жёлтый цвет пересчёта (в том числе жёлтый от
 *    межсезонного закрытия троп парка или краевого предупреждения МЧС)
 *    показывается плашкой с реальной причиной;
 *  - на спокойных (green) местах плашка не рисуется и краевые сводки МЧС /
 *    Росгидромета карточку не захламляют (правило 12.12);
 *  - причина административного закрытия — запись человека, а если её нет —
 *    действующие предупреждения самого места, и только потом «не записана».
 */
import type { PlaceDay } from '@/lib/safety/place-day-status';
import { PARK_SEASON_ANSWER, PARK_SEASON_NOTE } from '@/lib/safety/place-day-status';
import { placeDayAnswer } from '@/lib/safety/place-day-words';

const KVERT_WORD: Record<string, string> = { yellow: 'жёлтый', orange: 'оранжевый', red: 'красный' };

export const CLOSURE_REASON_UNKNOWN = 'Причина не записана — уточните у МЧС перед выходом.';
export const REGIONAL_MCHS_YELLOW_TITLE = 'По краю действует предупреждение МЧС';
export const REGIONAL_MCHS_RED_TITLE = 'Экстренное предупреждение МЧС по краю';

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
  /** Пояснение к цвету: причина, а не повтор строк предупреждений самого места (они рисуются отдельно). */
  lines: string[];
  /** Причина из краевой сводки или шкал — карточка ведёт на /svodka. */
  toSvodka: boolean;
}

/**
 * Плашка свежего красного/жёлтого дня места. Зелёный, неизвестный и «закрыто»
 * плашки не дают (закрытие — свой красный блок).
 */
export function placeDayNotice(
  day: Pick<PlaceDay, 'level' | 'parkSeason' | 'reason'>,
  input: {
    ownAlerts: readonly string[];
    /** Все активные предупреждения точки (уже отсортированы по опасности: первые — главные). */
    activeAlerts?: readonly string[] | null;
    note?: string | null;
    linkedVolcanoes?: string | null;
    /** Место — вулкан: его шкалы (KVERT, КФ ЕГС) поднимают уровень места. */
    isVolcano?: boolean;
    /** Код KVERT самого места, если он известен. */
    volcanoColor?: string | null;
  },
): PlaceDayNotice | null {
  if (day.level !== 'red' && day.level !== 'yellow') return null;

  const lines: string[] = [];
  const note = input.note?.trim();
  if (note && !input.ownAlerts.includes(note)) lines.push(note);

  const regionalAlerts = (input.activeAlerts ?? [])
    .map((a) => a.trim())
    .filter((a) => Boolean(a) && !input.ownAlerts.includes(a) && a !== note);
  const topRegional = regionalAlerts.slice(0, 2);

  if (day.parkSeason) {
    lines.push(PARK_SEASON_NOTE);
    return {
      tone: 'yellow',
      title: PARK_SEASON_ANSWER,
      lines,
      toSvodka: false,
    };
  }

  const kvert = input.volcanoColor ? KVERT_WORD[input.volcanoColor] : undefined;

  // Жёлтый от краевого предупреждения МЧС / Росгидромета (или переходный кэш без своих строк, но с краевыми).
  if (
    day.level === 'yellow' &&
    (day.reason === 'regional_mchs' ||
      (input.ownAlerts.length === 0 &&
        topRegional.length > 0 &&
        !kvert &&
        day.reason !== 'volcano_kvert' &&
        day.reason !== 'volcano_kfegs' &&
        day.reason !== 'capacity' &&
        day.reason !== 'park_unknown'))
  ) {
    if (topRegional.length > 0) {
      lines.push(...topRegional);
    } else if (lines.length === 0) {
      lines.push('По Камчатскому краю действует предупреждение МЧС. Подробности — в сводке Ведара.');
    }
    return {
      tone: 'yellow',
      title: REGIONAL_MCHS_YELLOW_TITLE,
      lines,
      toSvodka: true,
    };
  }

  // Красный от краевого запрета МЧС на горном/лавиноопасном маршруте или
  // краевой тревоги уровня 3 (цунами, красный уровень Росгидромета): показываем
  // всегда, даже если у места есть более слабые локальные строки ownAlerts.
  if (
    day.level === 'red' &&
    (day.reason === 'regional_ban' ||
      day.reason === 'regional_critical' ||
      (input.ownAlerts.length === 0 && !day.reason && !kvert && topRegional.length > 0))
  ) {
    if (day.reason === 'regional_ban') {
      lines.push('Горный или лавиноопасный маршрут — МЧС рекомендует воздержаться от выходов.');
    }
    if (topRegional.length > 0) {
      lines.push(...topRegional);
    } else if (lines.length === 0) {
      lines.push(
        day.reason === 'regional_critical'
          ? 'По Камчатскому краю действует экстренное предупреждение (красный уровень). Подробности — в сводке Ведара.'
          : 'По Камчатскому краю действует экстренное предупреждение МЧС. Подробности — в сводке Ведара.',
      );
    }
    return {
      tone: 'red',
      title: REGIONAL_MCHS_RED_TITLE,
      lines,
      toSvodka: true,
    };
  }

  let toSvodka = false;
  if (lines.length === 0 && input.ownAlerts.length === 0) {
    if (day.reason === 'volcano_kfegs') {
      // Первой: код KVERT здесь ниже или его нет, цвет дал не он (#4542).
      lines.push('Повышена вулканическая активность по сводке КФ ЕГС РАН. Подробности — в сводке Ведара.');
      toSvodka = true;
    } else if (kvert) {
      // Блока вулкана на карточке v2 нет: подробности — в сводке.
      lines.push('Код вулкана KVERT — ' + kvert + '. Подробности — в сводке Ведара.');
      toSvodka = true;
    } else if (day.reason === 'volcano_kvert') {
      lines.push('Повышена вулканическая активность по данным KVERT. Подробности — в сводке Ведара.');
      toSvodka = true;
    } else if (day.reason === 'capacity') {
      lines.push(day.level === 'red' ? 'Достигнут дневной предел посещаемости места.' : 'Высокая дневная загрузка места.');
      toSvodka = true;
    } else if (day.reason === 'park_unknown') {
      lines.push('Статус открытия троп природного парка не подтверждён — уточните перед выходом.');
      toSvodka = true;
    } else if (day.reason === 'place_alert' && topRegional.length > 0) {
      lines.push(...topRegional);
      toSvodka = true;
    } else if (topRegional.length > 0) {
      lines.push(...topRegional);
      toSvodka = true;
    } else {
      lines.push(
        day.level === 'red'
          ? 'Действует предупреждение безопасности — подробности в сводке Ведара.'
          : 'По сводкам есть предупреждение — подробности в сводке Ведара.',
      );
      toSvodka = true;
    }
  }

  return {
    tone: day.level,
    title: placeDayAnswer({ level: day.level, parkSeason: day.parkSeason }, input.ownAlerts.length),
    lines,
    toSvodka,
  };
}
