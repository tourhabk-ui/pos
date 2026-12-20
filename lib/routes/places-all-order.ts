/**
 * Порядок вкладки «Все места» каталога /places (слово владельца 13.12 через
 * Эскиза: «одобрено»).
 *
 * Было: первая страница из 24 карточек — одни вулканы, и многие за 320–533 км:
 * ключ «значимый тип» ставил вулканы (вес 6) выше всего остального, а внутри
 * типа шла длина описания. Подзаголовок обещает «вулканы, озёра, источники и
 * бухты», а первый экран показывал только вулканы.
 *
 * Стало, в порядке ключей:
 *  1. место без снимка — в конец (решение владельца 20.09, не менялось);
 *  2. место, к которому идёт тур витрины, — раньше места без тура
 *     (то же число, что на плитке: lib/places/place-tours → placeHasToursSql);
 *  3. внутри этих двух групп — ЧЕРЕДОВАНИЕ ВИДОВ: места делятся на семейства
 *     (вулканы, источники, озёра, побережье, воды, горы, заповедные, прочее),
 *     в каждом семействе места упорядочены по прежнему «весу»
 *     (значимый тип → длина описания → название), а общий порядок — по
 *     дробному номеру внутри семейства, как круговая очередь. Вулканам номер
 *     делится на два (их в базе втрое больше остальных и они главные
 *     достопримечательности), поэтому на 24 карточках их несколько, но не 24;
 *  4. хвост — название и номер места: порядок полный, без одинаковых ключей,
 *     поэтому страницы не пересекаются и не дублируют места.
 *
 * Только для выдачи «все места» без фильтров (kind=place, sort=recommended,
 * без запроса, вида, сложности, радиуса,
 * фильтра координат hasCoords=true и пр.): отобранные пользователем
 * выдачи (тип, поиск, «рядом») идут прежним порядком, фильтры по вулканам,
 * озёрам и термальным честны как были. Окно считается по отфильтрованному
 * множеству и до LIMIT, то есть номер страницы на порядок не влияет.
 */
import type { CatalogFilters } from './catalog-query';

/** Семейства видов места: ключ → виды (`ark.location_type`) и вес очереди. */
export const PLACE_FAMILIES: ReadonlyArray<{ key: string; weight: number; types: readonly string[] }> = [
  { key: 'volcano',  weight: 2, types: ['volcano'] },
  { key: 'thermal',  weight: 1, types: ['hot_spring', 'geyser'] },
  { key: 'lake',     weight: 1, types: ['lake'] },
  { key: 'coast',    weight: 1, types: ['bay', 'cape', 'beach', 'island'] },
  { key: 'water',    weight: 1, types: ['waterfall', 'river'] },
  { key: 'mountain', weight: 1, types: ['mountain', 'rock', 'valley', 'cave', 'pass'] },
  { key: 'reserve',  weight: 1, types: ['park', 'national_park', 'reserve', 'zakaznik', 'forest'] },
];

/** Номер семейства для порядка при равенстве очереди; «прочее» — последним. */
export function familyRankSql(col: string): string {
  const whens = PLACE_FAMILIES.map((f, i) => `WHEN ${col} IN (${f.types.map((t) => `'${t}'`).join(', ')}) THEN ${i + 1}`);
  return `CASE ${whens.join(' ')} ELSE ${PLACE_FAMILIES.length + 1} END`;
}

/** Вес семейства: во сколько раз «быстрее» идёт его очередь. */
export function familyWeightSql(col: string): string {
  const whens = PLACE_FAMILIES.filter((f) => f.weight !== 1).map(
    (f) => `WHEN ${col} IN (${f.types.map((t) => `'${t}'`).join(', ')}) THEN ${f.weight}`,
  );
  return whens.length ? `CASE ${whens.join(' ')} ELSE 1 END` : '1';
}

/** Выдача «все места» без фильтров пользователя — только для неё этот порядок. */
export function isAllPlacesFeed(f: CatalogFilters, pinned = false): boolean {
  return f.kind === 'place' && f.sort === 'recommended' && !pinned
    && !f.q && !f.category && !f.location_type && !f.activity_type && !f.difficulty
    && f.price_min == null && f.price_max == null
    && f.near_lat == null && f.near_lng == null && f.radius_km == null
    && !f.has_waypoints && !f.has_tours && !(f.place_type && f.place_type.length > 0)
    && f.hasCoords !== 'true';
}

/**
 * ORDER BY для «Все места». `noPhoto` — SQL-выражение 0/1 «места без
 * показываемого снимка», `hasTours` — SQL-выражение boolean «к месту идёт
 * тур», `typeTier` — прежний вес типа (CASE из catalog-query).
 */
export function allPlacesOrderSql(o: { noPhoto: string; hasTours: string; typeTier: string }): string {
  const loc = 'ark.location_type';
  const toured = `(CASE WHEN ${o.hasTours} THEN 1 ELSE 0 END)`;
  const queue = `((row_number() OVER (
        PARTITION BY ${o.noPhoto}, ${toured}, ${familyRankSql(loc)}
        ORDER BY ${o.typeTier} DESC, length(COALESCE(ark.description, '')) DESC, ark.title ASC, ark.id ASC
      ) - 0.5) / ${familyWeightSql(loc)})`;
  return `${o.noPhoto} ASC,
    ${toured} DESC,
    ${queue} ASC,
    ${familyRankSql(loc)} ASC,
    ark.title ASC,
    ark.id ASC`;
}
