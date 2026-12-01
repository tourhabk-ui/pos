/**
 * lib/safety/marine-inland.ts — «далеко от моря» по координатам (#3932).
 *
 * ── Зачем ──────────────────────────────────────────────────────────────────
 *
 * Морская тревога не висит на горных и внутренних МЕСТАХ (#2293, #3859) —
 * правило по типу места. У двух видов точек типа, который говорил бы о море,
 * нет:
 *
 *   • парк (`national_park`, `park`): «Ключевской» — в 80 км от берега, а
 *     Командоры и «Южно-Камчатский» — у самой воды. Тип один, берег разный;
 *   • маршрут: типа места у него нет вовсе (collect-signals), и 30.11
 *     «штормовой ветер на акваториях» и «район 11280 (Олюторский район)»
 *     висели на маршрутах к Шивелучу, Ключевской, Толбачику — за 70–100 км
 *     от моря, хотя сами вулканы их уже не получали.
 *
 * Тип здесь не помогает, а координаты есть. Берег тоже уже есть: контур
 * Natural Earth (lib/geo/coastline.ts), по которому аудит мест решает «суша
 * или море» (lib/geo/land.ts). Правило: точка далеко от моря, если она на
 * суше и до ближайшей линии контура не меньше MARINE_INLAND_MIN_KM.
 *
 * ── Почему сетка, а не расстояние в SQL ────────────────────────────────────
 *
 * Кого накрывает тревога, решает SQL (ALERT_MATCH_SQL), а контура в базе нет.
 * Поэтому край заранее режется на клетки CELL_DEG×CELL_DEG, и клетка считается
 * далёкой от моря, только если ВСЯ она далеко: центр на суше и от него до
 * контура не меньше порога плюс полудиагональ клетки (расстояние до линии
 * меняется не быстрее, чем сама точка). В SQL уходит список номеров таких
 * клеток; та же функция судит маршрут в TS. Одно правило, два исполнителя —
 * pg-тест держит их вместе.
 *
 * Ошибиться правило может только в сторону охвата: клетка у порога не
 * попадает в список — тревога остаётся, как было. Вне рамки контура, в море,
 * без координаты — «не знаем», тревога остаётся (§4.0). Края рамки, которыми
 * land.ts замыкает материк, считаются берегом — это тоже в сторону охвата.
 */
import { distanceToCoastKm, landVerdict } from '@/lib/geo/land';
import { COASTLINE } from '@/lib/geo/coastline';

/**
 * Ближе этого к берегу точка морскую тревогу получает, как раньше.
 *
 * Морские явления сводок — волнение, нагон, перелив кос, ветер на акваториях —
 * береговые: десятки метров, а не десятки километров. 50 км — с запасом: при
 * нём Налычево (точка парка в 40 км, сам парк выходит к океану), Авачинская и
 * Мутновская группы (15–27 км) тревогу сохраняют, а Ключевская группа и
 * Шивелуч (70+ км) — нет.
 */
export const MARINE_INLAND_MIN_KM = 50;

/** Клеток на градус: клетка 0,2° ≈ 22×13 км, полудиагональ ≈ 13 км. Мельче — список в SQL вчетверо длиннее (20 КБ против 4,6), а выигрыш — четыре маршрута у порога. */
export const CELLS_PER_DEG = 5;

const KM_PER_DEG_LAT = 111.32;

/** Номер клетки — одна формула для TS и SQL (float8 · целое, затем floor). */
export function inlandCellKey(lat: number, lng: number): number {
  return Math.floor(lat * CELLS_PER_DEG) * 10000 + Math.floor(lng * CELLS_PER_DEG);
}

function halfDiagonalKm(latCenter: number): number {
  const h = KM_PER_DEG_LAT / CELLS_PER_DEG;
  const w = (KM_PER_DEG_LAT * Math.cos((latCenter * Math.PI) / 180)) / CELLS_PER_DEG;
  return Math.hypot(h, w) / 2;
}

/**
 * Номера клеток, ЦЕЛИКОМ лежащих на суше не ближе `minKm` к берегу: центр на
 * суше и от него до контура не меньше `minKm` плюс полудиагональ клетки.
 * С `minKm = 0` — клетки, целиком лежащие на суше (эпицентр на суше,
 * lib/safety/quake-onshore.ts).
 */
export function cellsFarFromCoast(minKm: number): number[] {
  const [w, s, e, n] = COASTLINE.bbox;
  const keys: number[] = [];
  for (let i = Math.floor(s * CELLS_PER_DEG); i < Math.ceil(n * CELLS_PER_DEG); i++) {
    const lat = (i + 0.5) / CELLS_PER_DEG;
    if (lat < s || lat > n) continue;
    const need = minKm + halfDiagonalKm(lat);
    for (let j = Math.floor(w * CELLS_PER_DEG); j < Math.ceil(e * CELLS_PER_DEG); j++) {
      const lng = (j + 0.5) / CELLS_PER_DEG;
      if (lng < w || lng > e) continue;
      if (landVerdict(lat, lng) !== 'land') continue;
      if (distanceToCoastKm(lat, lng) < need) continue;
      keys.push(i * 10000 + j);
    }
  }
  return keys;
}

/** Номера клеток, целиком лежащих далеко от моря. */
export const INLAND_CELLS: readonly number[] = cellsFarFromCoast(MARINE_INLAND_MIN_KM);
const INLAND_SET = new Set(INLAND_CELLS);

/** Точка далеко от моря. Нет координаты — «не знаем»: false. */
export function isInlandPoint(lat: number | null | undefined, lng: number | null | undefined): boolean {
  if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return INLAND_SET.has(inlandCellKey(lat, lng));
}

/**
 * Маршрут далеко от моря: есть хоть одна точка, и ВСЕ его точки (опоры и
 * трек) далеко. Одна точка у берега — маршрут прибрежный.
 */
export function isInlandRoute(points: ReadonlyArray<{ lat: number; lng: number }>): boolean {
  return points.length > 0 && points.every((p) => isInlandPoint(p.lat, p.lng));
}

/**
 * Та же проверка в SQL. Имена колонок — только из кода (§4). NULL координаты
 * дают false, а не NULL: внутри NOT(...) NULL выбросил бы тревогу совсем.
 */
export function inlandPointSql(latCol: string, lngCol: string): string {
  return cellInListSql(latCol, lngCol, INLAND_CELLS);
}

/**
 * Точка в одной из клеток списка — SQL-двойник inlandCellKey. Имена колонок —
 * только из кода (§4); NULL координаты дают false.
 */
export function cellInListSql(latCol: string, lngCol: string, cells: readonly number[]): string {
  return `COALESCE((
    floor((${latCol})::float8 * ${CELLS_PER_DEG})::int * 10000
    + floor((${lngCol})::float8 * ${CELLS_PER_DEG})::int
  ) = ANY('{${cells.join(',')}}'::int[]), false)`;
}

/**
 * Парки судятся координатой (#3932): тип один у «Ключевского» в 80 км от
 * моря и у Командоров на самом берегу. Точка парка в записи одна, сам парк —
 * площадь: поэтому порог с запасом, и Налычево (точка в 40 км, парк выходит к
 * океану) тревогу сохраняет. Заповедники и заказники не трогаем — не просили.
 */
export const MARINE_COORD_PLACE_TYPES = ['national_park', 'park'] as const;

/**
 * Тип строки маршрута в псевдо-месте `ark` (collect-signals). Ставится, только
 * если ВЕСЬ маршрут — опоры и трек — далеко от моря; иначе тип NULL, как было.
 */
export const ROUTE_ARK_LOCATION_TYPE = 'route';

/**
 * Место или маршрут `ark` далеко от моря — морская тревога его не касается.
 * Для маршрута проверяется каждая опорная строка: тревога доходит до маршрута,
 * если доходит хоть до одной.
 */
export const MARINE_INLAND_EXEMPT_SQL = `(
  COALESCE(ark.location_type, '') IN (${[...MARINE_COORD_PLACE_TYPES, ROUTE_ARK_LOCATION_TYPE].map((t) => `'${t}'`).join(', ')})
  AND ${inlandPointSql('ark.lat', 'ark.lng')}
)`;
