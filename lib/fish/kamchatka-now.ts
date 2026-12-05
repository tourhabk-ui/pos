/** Текущий месяц по Камчатке (1–12) и названия для подписей. Страницы /fish — force-dynamic. */
export function kamchatkaMonth(now: Date = new Date()): number {
  const stamp = now.toLocaleString('en-US', { timeZone: 'Asia/Kamchatka' });
  return new Date(stamp).getMonth() + 1;
}

/** «в декабре»: предложный падеж. */
export const MONTH_PREPOSITIONAL = [
  'январе', 'феврале', 'марте', 'апреле', 'мае', 'июне',
  'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре',
] as const;
