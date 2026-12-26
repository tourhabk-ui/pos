/**
 * lib/routes/route-card-status.ts — что карточка маршрута говорит о «сегодня»
 * (редизайн /routes/[slug] по макету Эскиза v2, слово владельца 12.12).
 *
 * Владелец 12.12: на карточке маршрута — только правдивые ограничения ЭТОГО
 * маршрута и его мест, без шума про неизвестный статус и без глобальной
 * ленты всех ограничений края. Живая карточка «Авачинского перевала» четыре
 * раза подряд повторяла «Статус парка «Налычево» не известен…» — блок
 * вердикта, его факты, строка у навигации и сводка «Безопасность».
 *
 * Правило карточки (сам вердикт — lib/routes/go-verdict — не меняется: его
 * же читают Кузьмич и MCP):
 *   1. Из сигналов убираются строки «статус не известен» (тип
 *      `park_status_unknown`) и региональные предупреждения, пришедшие к
 *      маршруту только по зоне края (`zonal: true`), кроме важности 3
 *      (цунами и подобное — запрет при любой зоне).
 *   2. «Не смогли узнать» (`null`) карточка не предъявляет: незнание — не
 *      ограничение. Вердикт пересчитывается по тому, что известно.
 *   3. Пересчёт дал «Идти» — блока нет. Иначе блок показывает настоящую
 *      причину: закрытую точку, закрытие парком, запрет МЧС, код KVERT,
 *      опасную погоду, межсезонье.
 *
 * Сторож: tests/unit/route-detail-v2.test.tsx.
 */
import { goVerdict, VERDICT_LABELS, type RouteSignals, type Verdict } from '@/lib/routes/go-verdict';

/** Ответ /api/routes/[id]/verdict — та же форма, что у RouteVerdict. */
export interface CardVerdictInput {
  verdict: Verdict & { label: string };
  signals: RouteSignals;
}

/** Типы строк, которые говорят «не знаем», а не «ограничено». */
export const UNKNOWN_STATUS_ALERT_TYPES: ReadonlySet<string> = new Set(['park_status_unknown']);

/** Предупреждение — про этот маршрут, а не «статус не известен» и не лента края. */
export function isRouteSpecificAlert(a: { severity: number; type?: string | null; zonal?: boolean }): boolean {
  if (a.type && UNKNOWN_STATUS_ALERT_TYPES.has(a.type)) return false;
  if (a.zonal === true && a.severity < 3) return false;
  return true;
}

/**
 * Вердикт для карточки маршрута или null — показывать нечего.
 * null на входе (ответа ещё нет) — тоже null: пустого места под скелетон нет.
 *
 * Вердикт считается по ИЗВЕСТНОМУ (null → «нет ограничений» только внутри
 * расчёта: незнание — не ограничение). Но в сигналы, которые карточка
 * показывает под вердиктом, null уходит как null: «не смогли узнать» остаётся
 * словами «не смогли узнать», а не превращается в «предупреждений нет»,
 * «вулканов нет», «закрытий нет», пока другое настоящее ограничение держит
 * блок на экране (Bugbot к #4321).
 */
export function routeCardVerdict(data: CardVerdictInput | null | undefined): CardVerdictInput | null {
  if (!data) return null;
  const s = data.signals;
  const alerts = s.alerts == null ? null : s.alerts.filter(isRouteSpecificAlert);
  // undefined — поле старого ответа сервера: строки о нём нет вовсе.
  const shown: RouteSignals = {
    alerts,
    volcanoes: s.volcanoes ?? null,
    inSeason: s.inSeason,
    weather: s.weather,
    closures: s.closures,
    // undefined — сигнала нет; null («не прочитан») карточка не предъявляет.
    ...(s.park ? { park: s.park } : {}),
  };
  const known: RouteSignals = {
    ...shown,
    alerts: alerts ?? [],
    volcanoes: shown.volcanoes ?? [],
    closures: s.closures ?? [],
  };
  const v = goVerdict(known);
  if (v.status === 'go') return null;
  const unknown: string[] = [];
  if (alerts === null) unknown.push('предупреждения');
  if (shown.volcanoes === null) unknown.push('вулканы на маршруте');
  if (s.closures === null) unknown.push('закрытые точки');
  return { verdict: { ...v, unknown, label: VERDICT_LABELS[v.status] }, signals: shown };
}

/**
 * Километры для подписи человеку: «3,8 км», а не «3.841648953943846 км»
 * (живая карточка Авачинского перевала, 12.12).
 */
export function kmWords(km: number): string {
  const digits = km < 10 ? 1 : 0;
  return `${km.toLocaleString('ru-RU', { maximumFractionDigits: digits })} км`;
}

/**
 * Техническая заглушка «статус не известен» — строка, которую платформа
 * сочиняет сама, когда сводку парка не нашла: «Статус парка «Налычево» не
 * известен: …», «Природный парк X: статус не известен», «Статус парка на этот
 * день не известен: …», либо сообщение, целиком состоящее из «не известен» /
 * «нет данных». Настоящие тексты места («Дорога размыта, данных об открытии
 * нет», «Закрыто до июня, статус тропы не известен») заглушкой не считаются:
 * совпадение только с НАЧАЛА строки и по точной форме (Bugbot к #4321).
 */
const UNKNOWN_STATUS_STUB = new RegExp(
  '^\\s*(?:'
  + '(?:природный\\s+парк|парк)(?![а-яё])[^:.]{0,80}:\\s*статус\\s+(?:не\\s+известен|неизвестен)'
  + '|статус\\s+(?:парка|маршрута|места)(?![а-яё])[^:.]{0,100}?\\s+(?:не\\s+известен|неизвестен)'
  + '|(?:статус\\s+)?(?:не\\s+известен|не\\s+известно|неизвестен|нет\\s+данных)[\\s.:;…!-]*$'
  + ')',
  'i',
);

/** Строка — техническая заглушка «статус не известен», а не настоящий текст. */
export function isUnknownStatusStub(text: string | null | undefined): boolean {
  return typeof text === 'string' && UNKNOWN_STATUS_STUB.test(text);
}

/**
 * Ограничения мест этого маршрута для карточки: закрытие точки и её
 * собственные сообщения. Снимаются только заглушки «статус не известен»
 * (isUnknownStatusStub); точка, у которой после этого нечего сказать и
 * которая открыта, уходит из списка. Настоящие сообщения не трогаются.
 */
export function routePlaceAlerts<T extends { isOpen: boolean; message: string | null; activeAlerts: string[] }>(list: readonly T[]): T[] {
  return list
    .map((a) => ({
      ...a,
      message: a.message && isUnknownStatusStub(a.message) ? null : a.message,
      activeAlerts: a.activeAlerts.filter((t) => !isUnknownStatusStub(t)),
    }))
    .filter((a) => !a.isOpen || a.message !== null || a.activeAlerts.length > 0);
}

/**
 * Попадёт ли тур оператора на карту линией маршрута (#4678).
 *
 * Четыре исхода, не три: «на карте», «маршрут без линии», «нет маршрута»,
 * «не смогли проверить». Четвёртый не равен третьему: отказ запроса — не
 * «маршрута нет» (§4.0). Линия любого рода (трек, набросок, импорт) — уже
 * «на карте»: турист видит черту. Пустая геометрия и маршрут, которого нет
 * в выдаче карты, — «без линии».
 *
 * Производитель — GET /api/hub/operator/tours. Потребитель — список туров
 * кабинета. Сторож — tests/unit/tour-map-readiness.test.ts.
 */
export type TourMapReadiness = 'on_map' | 'route_without_line' | 'no_route' | 'unknown';

export const TOUR_MAP_READINESS_CHECK = 'tour-map-readiness';

/** Слова оператору. Английский код исхода на экран не выходит. */
export const TOUR_MAP_READINESS_LABELS: Record<Exclude<TourMapReadiness, 'on_map'>, string> = {
  no_route: 'Нет маршрута',
  route_without_line: 'Маршрут без линии',
  unknown: 'Не смогли проверить',
};

export interface TourMapReadinessCounts {
  on_map: number;
  route_without_line: number;
  no_route: number;
  unknown: number;
}

export interface TourMapProblem {
  tour_id: string;
  title: string | null;
  readiness: Exclude<TourMapReadiness, 'on_map'>;
  href: string;
}

export interface TourMapReadinessReport extends TourMapReadinessCounts {
  /** false — запрос фактов не выполнился: цифры «без маршрута» выдумывать нельзя. */
  checked: boolean;
  problems: TourMapProblem[];
}

export interface OperatorTourMapFact {
  tour_id: string;
  title: string | null;
  route_id: string | null;
}

const EMPTY_COUNTS = (): TourMapReadinessCounts => ({
  on_map: 0,
  route_without_line: 0,
  no_route: 0,
  unknown: 0,
});

/** Куда вести оператора, чтобы привязать маршрут. Якорь — секция на странице тура. */
export function tourRouteBindHref(tourId: string): string {
  return `/hub/operator/tours/${encodeURIComponent(tourId)}#route`;
}

function isLngLat(point: unknown): boolean {
  return Array.isArray(point)
    && point.length >= 2
    && typeof point[0] === 'number'
    && typeof point[1] === 'number'
    && Number.isFinite(point[0])
    && Number.isFinite(point[1]);
}

function lineOf(coords: unknown): boolean {
  return Array.isArray(coords) && coords.length >= 2 && coords.every(isLngLat);
}

/**
 * Есть ли в геометрии черта, которую карта может нарисовать.
 * Меньше двух точек — линии нет (`trackLine` вернёт null). Не объект и не
 * LineString/MultiLineString — тоже нет: пустой jsonb не становится «на карте».
 */
export function geometryHasLine(geometry: unknown): boolean {
  if (geometry == null) return false;
  if (typeof geometry === 'string') {
    const trimmed = geometry.trim();
    if (!trimmed) return false;
    try {
      return geometryHasLine(JSON.parse(trimmed) as unknown);
    } catch {
      return false;
    }
  }
  if (typeof geometry !== 'object' || Array.isArray(geometry)) return false;
  const g = geometry as { type?: unknown; coordinates?: unknown; geometry?: unknown; geometries?: unknown };
  if (g.type === 'Feature') return geometryHasLine(g.geometry);
  if (g.type === 'GeometryCollection' && Array.isArray(g.geometries)) {
    return g.geometries.some((child) => geometryHasLine(child));
  }
  if (g.type === 'LineString') return lineOf(g.coordinates);
  if (g.type === 'MultiLineString' && Array.isArray(g.coordinates)) {
    return g.coordinates.some((ring) => lineOf(ring));
  }
  return false;
}

/**
 * Исход одного тура по уже прочитанным фактам.
 * `line` — null, когда геометрию не прочитали: у тура с маршрутом это
 * «не смогли проверить», а не «без линии».
 */
export function classifyTourMapReadiness(
  fact: { route_id: string | null },
  line: boolean | null,
): TourMapReadiness {
  if (fact.route_id == null || fact.route_id === '') return 'no_route';
  if (line == null) return 'unknown';
  return line ? 'on_map' : 'route_without_line';
}

/** Отказ проверки — в лог с именем и SQLSTATE. Пустой catch здесь запрещён. */
export function logTourMapReadinessFailure(error: unknown): void {
  const code = error && typeof error === 'object' && 'code' in error && typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : 'нет';
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[${TOUR_MAP_READINESS_CHECK}] не выполнился: sqlstate=${code}`, message);
}

/**
 * Один маршрут: есть ли линия на карте.
 * `$1` — id маршрута. Ошибка запроса — `unknown`, не `no_route`.
 * Нет строки во вьюхе — маршрут на карту не выходит (`route_without_line`).
 */
export const TOUR_MAP_READINESS_SQL = `
  SELECT id, geometry
  FROM v_kamchatka_routes_api
  WHERE id = $1
`;

type Lookup = (sql: string, params: unknown[]) => Promise<{ rows: unknown[] }>;

export async function tourMapReadiness(
  routeId: string | null | undefined,
  lookup: Lookup,
): Promise<TourMapReadiness> {
  if (routeId == null || routeId === '') return 'no_route';
  try {
    const result = await lookup(TOUR_MAP_READINESS_SQL, [routeId]);
    const row = result.rows[0];
    if (!row || typeof row !== 'object') return 'route_without_line';
    const geometry = (row as { geometry?: unknown }).geometry;
    return geometryHasLine(geometry) ? 'on_map' : 'route_without_line';
  } catch (error) {
    logTourMapReadinessFailure(error);
    return 'unknown';
  }
}

function problemOf(fact: OperatorTourMapFact, readiness: Exclude<TourMapReadiness, 'on_map'>): TourMapProblem {
  return {
    tour_id: fact.tour_id,
    title: fact.title,
    readiness,
    href: tourRouteBindHref(fact.tour_id),
  };
}

/**
 * Сводка по всем турам оператора. Сумма четырёх исходов равна `total`
 * (число туров в списке). Недостачу не записываем как «нет маршрута» —
 * это `unknown`. Лишние строки фактов не выкидываем: они уже прочитаны.
 */
export function buildTourMapReport(
  facts: readonly OperatorTourMapFact[] | null,
  lineByRouteId: ReadonlyMap<string, boolean> | null,
  total: number,
): { report: TourMapReadinessReport; byTourId: Map<string, TourMapReadiness> } {
  const byTourId = new Map<string, TourMapReadiness>();
  if (facts == null) {
    const counts = EMPTY_COUNTS();
    counts.unknown = total;
    return {
      report: { ...counts, checked: false, problems: [] },
      byTourId,
    };
  }

  const counts = EMPTY_COUNTS();
  const problems: TourMapProblem[] = [];
  for (const fact of facts) {
    const line = fact.route_id == null
      ? false
      : (lineByRouteId == null ? null : (lineByRouteId.get(fact.route_id) ?? false));
    const readiness = classifyTourMapReadiness(fact, fact.route_id == null ? false : line);
    counts[readiness] += 1;
    byTourId.set(fact.tour_id, readiness);
    if (readiness !== 'on_map') problems.push(problemOf(fact, readiness));
  }
  const seen = facts.length;
  if (total > seen) counts.unknown += total - seen;
  return {
    report: { ...counts, checked: true, problems },
    byTourId,
  };
}

/** Сколько туров в четырёх исходах. Сторож сверяет это с числом туров оператора. */
export function tourMapReadinessSum(counts: TourMapReadinessCounts): number {
  return counts.on_map + counts.route_without_line + counts.no_route + counts.unknown;
}
