/**
 * lib/services/safety/shaking.ts — насколько тряхнёт в точке. Одно правило
 * на платформу: им судят и риск зоны (danger-analyst), и то, какие места
 * накрывает землетрясение (alert-place-scope).
 *
 * ── Повод (03.10) ──────────────────────────────────────────────────────────
 *
 * Вопрос владельца 02.10 «как считает 100?» — рой в океане за 170-200 км
 * поставил Авачинской зоне «Немедленная эвакуацию». Наутро — карточка
 * Никольской сопки посреди Петропавловска: «Сегодня сюда — нет» из-за того же
 * ML 6.2 за 182 км (#2195). Причина одна: землетрясение судилось ЗОНОЙ, а
 * Авачинская зона — это и вулканы, и город, и всё в 250 км от них.
 *
 * Прежде зону здесь оставляли сознательно: «сузить — значит назвать
 * расстояние, на котором событие перестаёт иметь значение, а такого числа нет:
 * у землетрясения оно зависит от магнитуды и глубины». Это верно про РАДИУС.
 * Здесь не радиус, а сила сотрясения, которая сама растёт с магнитудой.
 *
 * ── Глубина и срок (28.11, #3904) ──────────────────────────────────────────
 *
 * 28.11 ML 6.2 на глубине 189 км, эпицентр на суше в 72 км от Петропавловска:
 * КФ ЕГС — до 3 баллов в городе, разрушений нет. Ведар покрасил красным
 * Авачинский перевал, кордон «Авачинский» и Налычево: расстояние бралось по
 * поверхности, и глубокий толчок считался мелким. Слово владельца: «нужно
 * смягчить безопасность по землетресениям оно страшно в моменте». Отсюда два
 * правила:
 *   • расстояние — до ОЧАГА, когда глубина известна (hypocentralKm); без неё
 *     или при значении вне (0; 700] км — прежний осторожный расчёт по
 *     эпицентральному: «не знаю» не превращается в «спокойно» (§4.0);
 *   • окраска места — только в окне от времени толчка (quakePlaceWindowHours).
 *     Запись остаётся в ленте до своего срока, места после окна не красятся.
 *
 * С 01.12 (слово владельца «землетресение согласен 3 часа»): толчок с
 * эпицентром на суше, пока нет тревоги цунами, красит места три часа при
 * любой магнитуде (QUAKE_ONSHORE_WINDOW_HOURS, lib/safety/quake-onshore.ts).
 */

/** Ближе этого расстояние не берётся: формула на нуле уходит в бесконечность. */
export const MIN_INTENSITY_KM = 10;

/**
 * Глубже этого очаг считается неизвестным: то же число отсекает таблица
 * emsd.ru (lib/services/safety/emsd-quakes.ts). Единственное место потолка —
 * им пользуются hypocentralKm, SQL-двойник, запись глубины в базу и бэкфилл
 * миграции 1518 (там число повторено с комментарием сюда).
 */
export const MAX_HYPOCENTER_DEPTH_KM = 700;

/**
 * С какого расчётного балла землетрясение касается места: MSK-64 6 — испуг,
 * лёгкие повреждения, на склонах возможны камнепады. Ниже — ощутимо, но
 * решения «идти ли сюда сегодня» не меняет. Глубина очага учитывается, когда
 * известна; без неё балл считается по эпицентральному расстоянию и выходит
 * выше настоящего — ошибка в сторону осторожности.
 */
export const SEISMIC_PLACE_MIN_INTENSITY = 6;

/**
 * Расстояние до очага, км: по эпицентральному и глубине. Глубина берётся,
 * только если это конечное число в (0; MAX_HYPOCENTER_DEPTH_KM]; иначе
 * (нет, 0, отрицательная, не число, глубже потолка) — эпицентральное как есть.
 */
export function hypocentralKm(epicentralKm: number, depthKm?: number | null): number {
  if (typeof depthKm !== 'number' || !Number.isFinite(depthKm)) return epicentralKm;
  if (depthKm <= 0 || depthKm > MAX_HYPOCENTER_DEPTH_KM) return epicentralKm;
  return Math.hypot(epicentralKm, depthKm);
}

/**
 * Балл сотрясения (MSK-64) в точке: уравнение макросейсмического поля
 * Шебалина в общем виде, I = 1.5M − 3.5·lg R + 3.0. Коэффициенты общие, не
 * калиброванные под Камчатку. R — расстояние до очага (hypocentralKm), когда
 * глубина известна; без неё — эпицентральное, то есть меньше настоящего, и
 * балл выходит ВЫШЕ: ошибка в сторону осторожности. Это оценка для
 * сравнения, не прогноз тряски.
 */
export function shakingIntensity(magnitude: number, km: number, depthKm?: number | null): number {
  const r = Math.max(hypocentralKm(km, depthKm), MIN_INTENSITY_KM);
  return 1.5 * magnitude - 3.5 * Math.log10(r) + 3.0;
}

/**
 * То же выражение для SQL. Аргументы — выражения из кода вызывающего модуля
 * (имена колонок), не данные: значения из запроса сюда не попадают (§4).
 * `log(x)` у PostgreSQL для double precision — десятичный. Глубина входит в
 * расстояние только в (0; MAX_HYPOCENTER_DEPTH_KM]; NULL и всё прочее дают
 * ноль добавки — прежнюю формулу.
 */
export function shakingIntensitySql(magnitudeExpr: string, distanceKmExpr: string, depthKmExpr?: string): string {
  const r = depthKmExpr
    ? `sqrt(power((${distanceKmExpr})::float8, 2) + power(CASE WHEN (${depthKmExpr})::float8 > 0 AND (${depthKmExpr})::float8 <= ${MAX_HYPOCENTER_DEPTH_KM} THEN (${depthKmExpr})::float8 ELSE 0 END, 2))`
    : `(${distanceKmExpr})::float8`;
  return `(1.5 * (${magnitudeExpr})::float8 - 3.5 * log(GREATEST(${r}, ${MIN_INTENSITY_KM})) + 3.0)`;
}

/**
 * Сколько часов от времени толчка землетрясение красит места (28.11, #3904):
 * «страшно в моменте». Базовое окно — для ML ниже 6.5. Решение владельца
 * 28.11 по #3908: «3 ч при ML<6.5, 6 ч при 6.5–7, 12 ч при ML≥7»; ступени ниже
 * производные и меняются здесь же.
 */
export const QUAKE_PLACE_WINDOW_HOURS = 3;

/**
 * Чем сильнее толчок, тем дольше возможны афтершоки: окно растёт ступенями.
 * Порядок — от сильного к слабому, берётся первая подходящая: 6 ч с ML 6.5,
 * 12 ч с ML 7. Окно всегда короче срока жизни записи землетрясения (24 ч, у
 * M6+ 48 ч): запись в ленте переживает окраску мест.
 */
export const QUAKE_PLACE_WINDOW_STEPS: ReadonlyArray<{ minMagnitude: number; factor: number }> = [
  { minMagnitude: 7, factor: 4 },
  { minMagnitude: 6.5, factor: 2 },
];

/**
 * Окно толчка с эпицентром на суше, пока в ленте нет тревоги цунами, — при
 * любой магнитуде (слово владельца 01.12 «землетресение согласен 3 часа»,
 * продолжение #3904: «толчок был не в океане, цунами не угрожало, поэтому
 * долгое окрашивание после события не нужно»). Как решается «на суше» и «без
 * цунами» — lib/safety/quake-onshore.ts. Ступени выше — для остальных.
 */
export const QUAKE_ONSHORE_WINDOW_HOURS = 3;

/**
 * Окно окраски мест, часы. Нет магнитуды (NaN) — базовое окно. Эпицентр на
 * суше и тревоги цунами нет — QUAKE_ONSHORE_WINDOW_HOURS при любой магнитуде.
 */
export function quakePlaceWindowHours(magnitude: number, onshoreWithoutTsunami = false): number {
  if (onshoreWithoutTsunami) return QUAKE_ONSHORE_WINDOW_HOURS;
  for (const step of QUAKE_PLACE_WINDOW_STEPS) {
    if (magnitude >= step.minMagnitude) return QUAKE_PLACE_WINDOW_HOURS * step.factor;
  }
  return QUAKE_PLACE_WINDOW_HOURS;
}

/**
 * То же окно для SQL — интервал, собранный из тех же констант. Магнитуда NULL
 * попадает в ELSE: базовое окно. Аргументы — выражения из кода модуля (§4).
 * `onshoreWithoutTsunamiExpr` — условие «эпицентр на суше и тревоги цунами
 * нет» (onshoreWithoutTsunamiSql из lib/safety/quake-onshore); без него —
 * лестница по магнитуде, как у толчка без координаты.
 */
export function quakePlaceWindowHoursSql(magnitudeExpr: string, onshoreWithoutTsunamiExpr?: string): string {
  const onshore = onshoreWithoutTsunamiExpr ? `WHEN ${onshoreWithoutTsunamiExpr} THEN ${QUAKE_ONSHORE_WINDOW_HOURS} ` : '';
  const whens = QUAKE_PLACE_WINDOW_STEPS
    .map((step) => `WHEN (${magnitudeExpr})::float8 >= ${step.minMagnitude} THEN ${QUAKE_PLACE_WINDOW_HOURS * step.factor}`)
    .join(' ');
  return `((CASE ${onshore}${whens} ELSE ${QUAKE_PLACE_WINDOW_HOURS} END) * INTERVAL '1 hour')`;
}
