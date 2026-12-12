/**
 * Ответ на вопрос «что там сегодня?» — одни слова на карточку места
 * (`components/places/PlaceRealtimeStatus`) и на блок «Куда водит» страницы
 * компании (часть 3 шаблона лендинга, задание Фло 05.12).
 *
 * Слова — те, что карточка места печатает с 15.10 (§0 «честность»): зелёный
 * говорит ровно то, что посчитано, — предупреждений в сводках нет, а не
 * «можно идти». Межсезонное закрытие троп парка называется закрытием (#3487).
 * Две копии этих строк разошлись бы, и место на странице компании звучало бы
 * иначе, чем на своей карточке.
 */
import { PARK_SEASON_ANSWER, type PlaceDay, type PlaceDayLevel } from '@/lib/safety/place-day-status';

export const PLACE_DAY_ANSWER: Record<PlaceDayLevel, string> = {
  closed: 'Закрыто для посещения',
  red: 'Сегодня там опасно',
  yellow: 'Есть предупреждение — прочитайте, прежде чем ехать',
  green: 'Предупреждений по месту нет',
  // Не знаем — не тревога и не «спокойно».
  unknown: 'Обстановку сейчас не знаем',
};

/**
 * Оговорка зелёного: он — пересчёт лент, а не проверка места. На карточке
 * места стоит под каждым зелёным ответом, на странице компании — под списком.
 */
export const PLACE_DAY_GREEN_SCOPE =
  'Это пересчёт по лентам предупреждений, а не проверка самого места: погоду и тропу проверьте перед выходом.';

/** Зелёный при действующих предупреждениях слабее уровня места — не «предупреждений нет»: они есть. */
export const PLACE_DAY_GREEN_WITH_ALERTS = 'Серьёзных предупреждений нет';

export function placeDayAnswer(day: Pick<PlaceDay, 'level' | 'parkSeason'>, alertsCount: number): string {
  if (day.level === 'green' && alertsCount > 0) return PLACE_DAY_GREEN_WITH_ALERTS;
  if (day.parkSeason) return PARK_SEASON_ANSWER;
  return PLACE_DAY_ANSWER[day.level];
}
