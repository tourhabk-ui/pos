/**
 * Дата и месяц по Камчатке (UTC+12) независимо от часового пояса сервера.
 * Берём части даты у Intl напрямую: разбор строки toLocaleString обратно в Date
 * сдвигает день на сервере в UTC. Страницы /fish — force-dynamic.
 */
function parts(now: Date): { month: number; day: number } {
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kamchatka', month: 'numeric', day: 'numeric',
  }).formatToParts(now);
  const get = (t: string) => Number(p.find((x) => x.type === t)?.value);
  return { month: get('month'), day: get('day') };
}

/** Текущий месяц по Камчатке (1–12). */
export function kamchatkaMonth(now: Date = new Date()): number {
  return parts(now).month;
}

/** «5 декабря» по Камчатке. */
export function kamchatkaDateLabel(now: Date = new Date()): string {
  const { month, day } = parts(now);
  return `${day} ${MONTH_GENITIVE[month - 1]}`;
}

/** Зима для подлёдного лова: с декабря по апрель (Visit Kamchatka). */
export function isIceMonth(month: number): boolean {
  return month === 12 || month <= 4;
}

/** Лососёвый лов идёт в официальные сроки с июня по октябрь. */
export function isSalmonMonth(month: number): boolean {
  return month >= 6 && month <= 10;
}

const MONTH_GENITIVE = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
] as const;

/** «в декабре»: предложный падеж. */
export const MONTH_PREPOSITIONAL = [
  'январе', 'феврале', 'марте', 'апреле', 'мае', 'июне',
  'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре',
] as const;
