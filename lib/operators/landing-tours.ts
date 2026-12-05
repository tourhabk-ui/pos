/**
 * Туры на странице компании /operators/[slug] — часть 2 шаблона лендинга
 * (задание Фло 05.12, слово владельца 04.12 «Да, передавай Фло»).
 *
 * Одна главная карточка и компактные строки в группах «Однодневные» /
 * «Несколько дней». Главная — первый тур запроса страницы: он уже ставит
 * закреплённые компанией туры вперёд (`pinned_at`, 1267 — на своей странице
 * оператор вправе ставить свои туры вперёд, CLAUDE.md §0), остальные — по
 * сезону. Порядок не меняется, туры только раскладываются.
 *
 * Группа — то же правило, что подпись длительности на карточке тура
 * (`cardDuration`, lib/tours/card-facts): больше одного дня по правилу брони
 * (`cardDays` — записанные дни или часы от суток) — «Несколько дней», при
 * любом `duration_type`; остальное с записанной длительностью — однодневные.
 * До ревью #4182 группа читала только `duration_type`, и тур с типом `day` и
 * записанными тремя сутками стоял в «Однодневных» с подписью «1 день», а его
 * карточка говорила «3 дня». Тур без записанной длительности в группу по
 * догадке не кладётся: у него своя группа «Длительность уточняется» (§4.0).
 */
import { cardDays, cardDuration, type CardFactsInput } from '@/lib/tours/card-facts';

export type LandingTourDuration = CardFactsInput;

export interface LandingTourGroups<T> {
  main: T | null;
  oneDay: T[];
  multiDay: T[];
  /** Длительность не записана — не однодневный и не многодневный по догадке. */
  unknown: T[];
}

export function landingTourGroups<T extends LandingTourDuration>(tours: readonly T[]): LandingTourGroups<T> {
  const [main = null, ...rest] = tours;
  const groups: LandingTourGroups<T> = { main, oneDay: [], multiDay: [], unknown: [] };
  for (const t of rest) {
    if (cardDuration(t) === null) groups.unknown.push(t);
    else if (cardDays(t) > 1) groups.multiDay.push(t);
    else groups.oneDay.push(t);
  }
  return groups;
}
