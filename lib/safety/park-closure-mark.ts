/**
 * Пометка «маршруты парка закрыты» для карты и списка мест (#4807, слово
 * владельца 29.12).
 *
 * До неё о закрытии парка говорила только карточка места: список `/places` и
 * карта знали одно закрытие — `is_open = false`, которое ставит человек. Место
 * в закрытом парке выглядело там как любое другое.
 *
 * Своего правила закрытия здесь нет. Какие места задело закрытие, решает
 * пересчёт сводок (safety-ingest) и пишет в `active_alerts` места; что строка
 * говорит именно о закрытии парка, судит тот же распознаватель, что читает
 * ленты (`detectParkClosure`); свежесть — порог карточки (`placeDayStatus`).
 *
 * null — пометки нет. Это не «парк открыт»: пересчёт мог устареть, места могло
 * не быть в сводках. Поэтому об открытости карта и список молчат (§4.0).
 */
import { decodeAlertLines } from '@/lib/safety/alert-text';
import { detectParkClosure } from '@/lib/safety/park-closure';
import { PARK_SEASON_ANSWER, placeDayStatus, type PlaceDayInput } from '@/lib/safety/place-day-status';

export const PARK_CLOSED_MARK = 'Маршруты парка закрыты';

export function parkClosureMark(
  rt: PlaceDayInput & { activeAlerts?: readonly string[] | null },
  now: number = Date.now(),
): string | null {
  // Закрытие самого места ставит человек, у него своя пометка «Закрыто»; о
  // парке пересчёт судит отдельно от неё.
  const day = placeDayStatus({ ...rt, isOpen: null }, now);
  if (day.level === 'unknown' || day.stale) return null;
  if (day.parkSeason) return PARK_SEASON_ANSWER;
  return decodeAlertLines(rt.activeAlerts).some((line) => detectParkClosure(line) !== null)
    ? PARK_CLOSED_MARK
    : null;
}
