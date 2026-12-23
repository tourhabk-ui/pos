/**
 * Закрытие в прошлом — не закрытие сегодня: «открыли часть закрытого ранее
 * автозимника», «ранее перекрытая дорога» (лента 26.11, #3858). Обороты
 * вырезаются до того, как по словам решают, закрыта ли дорога.
 *
 * Правило одно на уровень тревоги (`detectRoadRestriction`,
 * lib/services/safety/seismic-parser) и на слово о проезде в пересказе сводки
 * (`roadStateOf`, lib/safety/mchs-bulletin). Чистый модуль.
 */
export const PAST_CLOSURE_RE = /(?:закрыт|перекрыт)[а-яё]*\s+ранее|ранее\s+(?:был[аои]?\s+)?(?:закрыт|перекрыт)[а-яё]*/gi;

/** «Ограниченная видимость» — о погоде, а не о проезде. */
export const LIMITED_VISIBILITY_RE = /ограниченн[а-яё]*\s+видимост[а-яё]*/gi;

export function withoutPastClosure(text: string): string {
  return text.replace(PAST_CLOSURE_RE, ' ');
}
