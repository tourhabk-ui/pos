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
 * Длительность берётся из `duration_type`: «полдня» и «день» — однодневные,
 * `multi_day` — несколько дней. Тур без записанной длительности в группу по
 * догадке не кладётся: у него своя группа «Длительность уточняется» (§4.0).
 */

export interface LandingTourDuration {
  duration_type: string | null;
}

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
    if (t.duration_type === 'multi_day') groups.multiDay.push(t);
    else if (t.duration_type === 'day' || t.duration_type === 'half_day') groups.oneDay.push(t);
    else groups.unknown.push(t);
  }
  return groups;
}
