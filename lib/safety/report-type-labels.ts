/** Названия типов наблюдений туристов (trail_reports.report_type) — одно на все поверхности. */

/**
 * Состояние пути (#5040, часть 2, миграция 1676): снег, брод, дорога — по три
 * ступени. Отметка — это и есть наблюдение: текст к ней необязателен, форма
 * подставляет название отметки. Значения — в CHECK миграции и в Zod приёмника.
 */
export const TRAIL_CONDITION_GROUPS = [
  { key: 'snow', title: 'Снег на тропе', options: [
    { value: 'snow_none', word: 'нет', hazard: false },
    { value: 'snow_patchy', word: 'местами', hazard: true },
    { value: 'snow_full', word: 'сплошной', hazard: true },
  ] },
  { key: 'ford', title: 'Брод', options: [
    { value: 'ford_ankle', word: 'по щиколотку', hazard: false },
    { value: 'ford_knee', word: 'по колено', hazard: true },
    { value: 'ford_no', word: 'не перейти', hazard: true },
  ] },
  { key: 'road', title: 'Дорога', options: [
    { value: 'road_car', word: 'проходит легковая', hazard: false },
    { value: 'road_4x4', word: 'только 4x4', hazard: true },
    { value: 'road_no', word: 'не проехать', hazard: true },
  ] },
] as const;

export type TrailConditionType = (typeof TRAIL_CONDITION_GROUPS)[number]['options'][number]['value'];

export interface TrailConditionOption { value: string; word: string; hazard: boolean }
/** Ступени группы одним типом: методы массива на объединении кортежей TS вызывает не всегда. */
export const optionsOf = (g: (typeof TRAIL_CONDITION_GROUPS)[number]): readonly TrailConditionOption[] => g.options;

/** Все значения отметок, в порядке групп. */
export const TRAIL_CONDITION_TYPES: readonly string[] = TRAIL_CONDITION_GROUPS.flatMap((g) => optionsOf(g).map((o) => o.value));

const CONDITION_LABELS: Record<string, string> = Object.fromEntries(
  TRAIL_CONDITION_GROUPS.flatMap((g) => optionsOf(g).map((o) => [o.value, `${g.title}: ${o.word}`])),
);

/**
 * Отметки, которые не говорят об опасности («снега нет», «брод по щиколотку»,
 * «проходит легковая»). На странице маршрута они нужны — это тоже новость о
 * тропе, — а на радаре опасностей главной им не место: там точка читается
 * как предупреждение.
 */
export const TRAIL_CONDITIONS_CLEAR: readonly string[] = TRAIL_CONDITION_GROUPS
  .flatMap((g) => optionsOf(g).filter((o) => !o.hazard).map((o) => o.value));

/** Идёт ли наблюдение этого типа точкой на радар опасностей главной. */
export function showsOnHazardRadar(type: string): boolean {
  return !TRAIL_CONDITIONS_CLEAR.includes(type);
}

export function isTrailCondition(type: string): type is TrailConditionType {
  return Object.prototype.hasOwnProperty.call(CONDITION_LABELS, type);
}

export const REPORT_TYPE_LABELS: Record<string, string> = {
  bear: 'Медведь',
  rockfall: 'Камнепад',
  weather: 'Опасная погода',
  other: 'Другое',
  // Категории полевой формы с экрана маршрута (владелец 27.08, миграция 917).
  // Старые значения остаются: их используют радар и существующие записи.
  animal: 'Животное',
  plant: 'Растение',
  hazard: 'Опасность',
  trail: 'Состояние тропы',
  ...CONDITION_LABELS,
};
