/**
 * lib/routes/collect-signals.ts
 *
 * Сбор сигналов для вердикта: зоны маршрута → предупреждения, коридор →
 * коды вулканов.
 *
 * Здесь живёт единственное различение, ради которого всё затевалось:
 *
 *   `null` — НЕ СМОГЛИ УЗНАТЬ (запрос упал, зоны неизвестны);
 *   `[]`   — УЗНАЛИ, И ТАМ НИЧЕГО НЕТ.
 *
 * Первое запрещает зелёный вердикт, второе разрешает. Весь сегодняшний день
 * был про то, как эти два состояния сливаются в одно: `catch` возвращал
 * пустой массив, и отказ базы становился неотличим от спокойного дня.
 *
 * Поэтому каждый источник берётся отдельным запросом со своим `catch`, и
 * `catch` возвращает `null`. Ни одна ветка здесь не имеет права вернуть `[]`
 * по ошибке — за этим следит тест, а не дисциплина.
 *
 * Зависимости внедряются: запрос и месяц приходят снаружи. Так различение
 * проверяется юнит-тестом без базы, а не остаётся обещанием в комментарии.
 */

import { pool } from '@/lib/db-pool';
import type { RouteSignals, Acc } from '@/lib/routes/go-verdict';
import { TOURIST_BAN_SQL } from '@/lib/services/safety/tourist-ban';
import { ALERT_MATCH_SQL, ALERT_ZONAL_ONLY_SQL } from '@/lib/services/safety/alert-place-scope';
import { alertLineWithQuakeDepth } from '@/lib/safety/quake-depth';
import { CORRIDOR_VOLCANO_KM } from '@/lib/safety/corridor';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import { PARK_STATUS_FRESH_HOURS, routeParkStatus, type ParkRouteStatus } from '@/lib/parks/park-route-status';
import { roadAlertNamesRoute, routeRoadKind } from '@/lib/safety/road-route-alert';
import { isInlandRoute, ROUTE_ARK_LOCATION_TYPE } from '@/lib/safety/marine-inland';
import { extractTrackpoints } from '@/lib/routes/track';
import { isMarineAlert } from '@/lib/safety/marine-alert';
import { isMchsEmergency } from '@/lib/safety/mchs-emergency';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { kraiAvalancheKey } from '@/lib/safety/feed-filter';
import { isVolcanoObservationStale } from '@/lib/services/safety/kvert-vona';
import { kfegsIsFresh } from '@/lib/services/safety/volcano-scales';

/** Минимальный контракт запроса — ровно то, что нужно сборщику. */
export type QueryFn = <T>(sql: string, params: unknown[]) => Promise<{ rows: T[] }>;

export interface CollectDeps {
  query: QueryFn;
  /** Месяц 1..12. Приходит снаружи: обращение к часам ломает воспроизводимость. */
  month: number;
}

export { CORRIDOR_VOLCANO_KM };

/*
 * Кого из маршрутов накрывает предупреждение — то же правило, что у мест
 * (`ALERT_MATCH_SQL`, lib/services/safety/alert-place-scope), а не своё.
 *
 * До 03.10 здесь жила своя редакция: всё с координатой — в 60 км от любой
 * опорной точки, всё без координаты — по зоне. Правило мест за это время
 * ушло вперёд решениями владельца, а маршрут остался на старом:
 *
 *   15.09 — дорожное ограничение судится в 30 км от своей точки;
 *   27.09 — дорога, пожар, извержение и закрытие парка, не привязанные к
 *           месту, не красят никого: «не установлено» ≠ «везде»;
 *   03.10 — землетрясение судится силой сотрясения, а не зоной (#2195).
 *
 * Скрин владельца 03.10, маршрут «Гора Замок», блок «Осторожно · на
 * сегодня»: «Халактырский пляж: дорога со стороны Дальнего перекрыта» (пляж
 * в 40 км, по другую сторону города) и «Вилючинский перевал: проезд по
 * пропускам» (привязки нет вовсе — висел зоной). Карточка места «Гора Замок»
 * обоих уже не показывала, карточка маршрута к ней — показывала. Две копии
 * одного правила разошлись молча, ровно как предупреждает шапка
 * alert-place-scope.
 *
 * Поэтому здесь нет ни своего радиуса, ни своей ветки зоны: маршрут
 * предъявляется предикату как набор «мест» — каждая опорная точка с каждой
 * зоной маршрута, — и предупреждение относится к маршруту, если относится
 * хоть к одной.
 *
 * Своя ветка у маршрута одна, и у мест её быть не может: дорожное
 * ограничение, которое называет дорогу самого маршрута («Зимник Анавгай -
 * Тигиль», #3858). Место — не дорога. Правило — lib/safety/road-route-alert.
 */

const KM_PER_DEG_LAT = 111.32;

/**
 * Месяцы по-русски в порядке года. Корень без окончания: «июня», «июне»,
 * «июнь». «Март» — раньше «мая»: иначе «ма» поймало бы «март».
 */
const RU_MONTH_STEMS: ReadonlyArray<readonly [RegExp, number]> = [
  [/^январ/, 1], [/^феврал/, 2], [/^март/, 3], [/^апрел/, 4], [/^ма[йяею]$/, 5], [/^июн/, 6],
  [/^июл/, 7], [/^август/, 8], [/^сентябр/, 9], [/^октябр/, 10], [/^ноябр/, 11], [/^декабр/, 12],
];

/**
 * Окно сезона из записи вида «июль - октябрь», «конец мая – конец сентября»,
 * «декабрь - май» (22.11, слово владельца: «если закрыт значит закрыт не хрен
 * судьбу испытывать»). До этого разбирались только «лето/зима/круглый год», и
 * Долина гейзеров с сезоном «конец мая – конец сентября (…)» получала «Идти»
 * 22 ноября: сезон «не задан». Оговорка в скобках («в мае–июне ограничения»)
 * в окно не входит. Месяц границы — в сезоне целиком: «конец мая» — май.
 * Меньше двух месяцев — окна нет (null), а не догадка.
 */
export function seasonMonthWindow(season: string): { from: number; to: number } | null {
  const head = season.toLowerCase().replace(/ё/g, 'е').replace(/\([^)]*\)?/g, ' ');
  const months: number[] = [];
  for (const word of head.split(/[^а-я]+/)) {
    const hit = RU_MONTH_STEMS.find(([re]) => re.test(word));
    if (hit) months.push(hit[1]);
  }
  if (months.length < 2) return null;
  return { from: months[0], to: months[months.length - 1] };
}

/** Месяцы, в которые маршрут считается сезонным. */
export function isInSeason(season: string | null, month: number): boolean | null {
  if (!season) return null; // сезон в данных не задан — судить не по чему
  const s = season.toLowerCase();
  if (s.includes('all') || s.includes('круглогод') || s.includes('круглый год')) return true;
  const window = seasonMonthWindow(season);
  if (window) {
    // «декабрь - май» идёт через Новый год.
    return window.from <= window.to
      ? month >= window.from && month <= window.to
      : month >= window.from || month <= window.to;
  }
  const summer = month >= 6 && month <= 9;
  if (s.includes('summer') || s.includes('лет')) return summer;
  if (s.includes('winter') || s.includes('зим')) return !summer;
  return null;
}

interface RouteRow { id: string | null; zone: string | null; season: string | null; lat: string | null; lng: string | null; title?: string | null }
interface PointRow { zone: string | null; lat: string | null; lng: string | null }
interface AlertRow {
  title: string; severity: number | null; alert_type: string | null; zonal: boolean | null;
  /** Глубина очага (NUMERIC приходит строкой); у дорожных ограничений её нет. */
  depth_km?: string | number | null;
  /** По ним узнаётся лента записи (lib/safety/alert-origin); у дорожных ограничений их нет. */
  external_id?: string | null;
  source_url?: string | null;
}
interface VolcanoRow { name: string; acc: string; observed_at?: string | null; kfegs_color?: string | null; kfegs_date?: string | null }
interface ClosureRow { name: string; reason: string | null }

/** Опорные точки маршрута: он сам плюс его путевые точки. */
export interface RouteShape {
  /** `kamchatka_routes.id` найденной строки: на нём живут путевые точки. */
  dbId: string;
  /** Название маршрута: по нему дорожное ограничение узнаёт свою дорогу (#3858). */
  title: string | null;
  zones: string[];
  season: string | null;
  points: Array<{ lat: number; lng: number }>;
  /**
   * Весь маршрут — опоры и трек — далеко от моря (#3932,
   * lib/safety/marine-inland): морская тревога его не касается. Трека нет,
   * он не распознан или не прочитался — false: «не знаем» тревогу не гасит.
   */
  marineInland: boolean;
}

/**
 * Строка маршрута по ЛЮБОМУ из двух его id (12.11, #3302).
 *
 * У маршрута два id, и до этого дня сборщик знал один. Карточка маршрута
 * живёт на id представления — `COALESCE(ark_id, id)` (миграция 677): он стоит
 * в её адресе, и им же она зовёт `/api/routes/<id>/verdict`. А путевые точки,
 * закрытия и сам этот запрос живут на `kamchatka_routes.id`. У маршрута с
 * заполненным `ark_id` запрос `WHERE id = <id карточки>` не находил ничего:
 * форма маршрута «неизвестна», все сигналы — `null`, и карточка показывала
 * «Осторожно — данных мало: не знаем предупреждения, вулканы, закрытые точки»
 * при любом дне. Закрытие парка и закрытая точка до человека не доходили.
 * Ровно та же развилка, на которой карточка уже теряла трек и МЧС-поля
 * (lib/routes/route-detail: `kr.id = ark.id OR kr.ark_id = ark.id`).
 *
 * Строка ищется по обоим id; свой id строки — первым: перепись и страж
 * (lib/routes/route-today) передают именно его. Дальше все запросы идут по
 * id найденной строки.
 */
export const ROUTE_ROW_BY_ANY_ID_SQL = `
  SELECT id::text AS id, zone, season, lat::text, lng::text, title
    FROM kamchatka_routes
   WHERE id::text = $1 OR ark_id::text = $1
   ORDER BY (id::text = $1) DESC
   LIMIT 1`;

export async function loadRouteShape(routeId: string, q: QueryFn): Promise<RouteShape | null> {
  try {
    const route = await q<RouteRow>(ROUTE_ROW_BY_ANY_ID_SQL, [routeId]);
    const r = route.rows[0];
    if (!r) return null; // маршрута нет — это не «пустые зоны», это незнание
    const dbId = r.id || routeId;

    const points = await q<PointRow>(
      // «Рядом» не опора маршрута (§4.1): место в 15 км от центра (миграция
      // 167) расширяло коридор, по которому меряются вулканы и тревоги, на
      // то, куда маршрут не ходит. Тем же приёмом, что закрытия ниже.
      `SELECT DISTINCT p.zone, p.lat::text, p.lng::text
         FROM route_waypoints rw
         JOIN places p ON p.id = rw.place_id
        WHERE rw.route_id = $1
          AND COALESCE(to_jsonb(rw)->>'link_kind', 'unknown') <> 'nearby'`,
      [dbId],
    );

    const zones = new Set<string>();
    if (r.zone) zones.add(r.zone);
    for (const p of points.rows) if (p.zone) zones.add(p.zone);

    const coords: Array<{ lat: number; lng: number }> = [];
    const push = (lat: string | null, lng: string | null) => {
      // `Number(null)` — это 0, а не NaN. Пустить сюда пустую координату
      // значило бы поставить опорную точку маршрута в Гвинейский залив и
      // спросить, какие вулканы рядом: ответ «никаких» пришёл бы уверенно.
      if (lat === null || lng === null || lat === '' || lng === '') return;
      const a = Number(lat), b = Number(lng);
      if (Number.isFinite(a) && Number.isFinite(b)) coords.push({ lat: a, lng: b });
    };
    push(r.lat, r.lng);
    for (const p of points.rows) push(p.lat, p.lng);

    const marineInland = await loadMarineInland(dbId, coords, q);
    return { dbId, title: r.title ?? null, zones: [...zones], season: r.season, points: coords, marineInland };
  } catch (err) {
    // Форма маршрута неизвестна — значит неизвестно и всё, что от неё зависит.
    // Молчать при этом нельзя (§4.0): отказ чтения — в лог с SQLSTATE.
    const code = (err as { code?: string }).code ?? 'нет SQLSTATE';
    console.error(`[collect-signals] строка или точки маршрута не прочитаны, SQLSTATE ${code}`);
    return null;
  }
}

/**
 * Трек маршрута — только для правила «далеко от моря» (#3932). Опорные точки
 * — начало и места пути; сплав или зимник может начинаться в глубине края и
 * кончаться у моря, и это видно только по треку. Опорами трек не становится:
 * коридор вулканов и радиусы тревог он не меняет. Трек — из всех мест
 * хранения, что знает общий читатель (geometry и прежние metadata.geometry /
 * metadata.track, lib/routes/track).
 */
export const ROUTE_TRACK_SQL = `SELECT geometry, metadata FROM kamchatka_routes WHERE id::text = $1`;

async function loadMarineInland(
  dbId: string, points: Array<{ lat: number; lng: number }>, q: QueryFn,
): Promise<boolean> {
  if (!isInlandRoute(points)) return false;
  try {
    const { rows } = await q<{ geometry: unknown; metadata: unknown }>(ROUTE_TRACK_SQL, [dbId]);
    const track = extractTrackpoints(
      rows[0]?.geometry as Parameters<typeof extractTrackpoints>[0],
      rows[0]?.metadata as Parameters<typeof extractTrackpoints>[1],
    );
    // Трека нет или он не распознан — куда маршрут уходит, не знаем: опоры
    // в глубине края не доказывают, что сплав не кончается у моря. Тревога
    // остаётся (ревью PR, «пустой трек ≠ трек на суше»).
    if (track.length === 0) return false;
    return isInlandRoute([...points, ...track]);
  } catch (err) {
    const code = (err as { code?: string }).code ?? 'нет SQLSTATE';
    console.error(`[collect-signals] трек маршрута не прочитан, SQLSTATE ${code}: морская тревога остаётся`);
    return false;
  }
}

/**
 * Важность предупреждения, у которого важность не проставлена.
 *
 * Ноль здесь был бы ровно тем дефектом, который мы ловим весь день:
 * `Number(null) || 0` превращает «неизвестно, насколько опасно» в «безопасно»,
 * и алерт с пустым severity молча выпадает из вердикта. Предупреждение,
 * которое кто-то счёл нужным завести, — как минимум повод сказать
 * «Осторожно». Классификатор МЧС важность проставляет всегда, так что это
 * пол для редкого случая, а не источник желтизны.
 */
const SEVERITY_WHEN_UNSET = 1;

/**
 * Предупреждения, накрывающие зоны маршрута.
 *
 * Алерт без зон (`affected_zones` пуст или NULL) НЕ накрывает ни один маршрут
 * (17.09) — та же договорённость, по которой с этого дня живёт
 * `location_real_time_status` (safety-ingest). Прежняя редакция читала
 * пустоту как «общерегиональное», чтобы нераспознанное «дошло хоть до
 * кого-то», — и оно доходило до всех: паводок на западном побережье висел на
 * маршрутах Авачинской группы. «Не установлено» ≠ «везде» (§4.0): такое
 * предупреждение остаётся в общекраевой ленте, а тексты, которые сами
 * говорят «по краю», получают все зоны в mchs_zones. Сторож обоих
 * предикатов — tests/unit/alert-zone-unknown.test.ts.
 *
 * Бессрочный алерт (`expires_at IS NULL`) — действующий. Так же его читают
 * Кузьмич и guardian-context; условие «expires_at > NOW()» в одиночку молча
 * выкидывает целый класс записей.
 *
 * С 03.10 отбор — предикатом мест (`ALERT_MATCH_SQL`), см. шапку файла.
 */
/**
 * Отпечаток для дедупликации.
 *
 * Один и тот же документ приходит дважды, когда у поста нет заголовка и он
 * достраивается из тела: проба 10.08 показала на маршруте две копии новости о
 * переправе — с severity 2 и 1, у второй к заголовку приклеен кусок текста.
 * Сравнение по полному заголовку их не сводит, сравнение по началу — сводит.
 */
function alertFingerprint(title: string, type: string | null): string {
  // Одно лавинное объявление по краю в разных словах (#5108) — только лавинного рода.
  const avalanche = type === 'avalanche' ? kraiAvalancheKey(title) : null;
  if (avalanche) return `лавины ${avalanche}`;
  return title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 60);
}

/**
 * Дорожные ограничения, которые называют дорогу самого маршрута (#3858).
 *
 * Маршрут «Зимник Анавгай - Тигиль» — это дорога. Ограничение «закрыт проезд
 * … автозимника, между селом Тигиль и посёлком Палана» не нашло в каталоге
 * мест ни Тигиля, ни Паланы, координаты не получило и потому не дошло ни до
 * кого. Заголовок при этом называет дорогу маршрута, и это и есть привязка.
 * Правило — `lib/safety/road-route-alert.ts`. Такое ограничение — не зональное:
 * место в нём названо.
 */
export const ROAD_ALERTS_FOR_ROUTE_SQL = `
  SELECT ea.title, ea.severity::int AS severity, ea.alert_type
    FROM external_alerts ea
   WHERE ea.alert_type = 'road_closure'
     AND (ea.expires_at IS NULL OR ea.expires_at > ${UTC_WALL_NOW_SQL})
   ORDER BY ea.severity DESC NULLS LAST, ea.created_at DESC
   LIMIT 200`;

async function loadNamedRoadAlerts(routeTitle: string | null, q: QueryFn): Promise<AlertRow[]> {
  if (!routeRoadKind(routeTitle)) return [];
  const { rows } = await q<Omit<AlertRow, 'zonal'>>(ROAD_ALERTS_FOR_ROUTE_SQL, []);
  return rows
    .filter((r) => roadAlertNamesRoute(routeTitle, r.alert_type, r.title))
    .map((r) => ({ ...r, zonal: false }));
}

async function loadAlerts(
  zones: string[], points: Array<{ lat: number; lng: number }>, routeId: string, routeTitle: string | null, q: QueryFn,
  marineInland = false,
): Promise<Array<{ title: string; severity: number; type: string | null; zonal: boolean; emergency?: string }> | null> {
  try {
    const lats = points.map((p) => p.lat);
    const lngs = points.map((p) => p.lng);
    const { rows } = await q<AlertRow>(
      // Маршрут предъявляется предикату мест как набор псевдо-мест `ark`:
      // каждая опорная точка × каждая зона маршрута. Нет опорных точек —
      // одна строка без координаты (зональные тревоги доходят, привязанные к
      // месту — нет: мерить нечем, и это то же «не установлено ≠ везде»,
      // что у мест). Нет зон — зона NULL, зональная ветка молчит (17.09).
      //
      // `id` — в пространстве VIEW (COALESCE(ark_id, id)): так закрытие
      // парка находит маршрут по park_name тем же условием, что у мест.
      `WITH anchor AS (
         SELECT unnest($2::float8[]) AS lat, unnest($3::float8[]) AS lng
       ),
       ark AS (
         -- Тип места у маршрута NULL: правило «морская тревога не висит на
         -- горных местах» (#2293) судит тип, а у маршрута его нет. Маршрут,
         -- весь лежащий далеко от моря (#3932), получает тип 'route' ($5) —
         -- тогда морская тревога его не касается (MARINE_INLAND_EXEMPT_SQL).
         SELECT kr.view_id AS id, kr.title, z.zone, a.lat, a.lng,
                $5::text AS location_type
           FROM (SELECT COALESCE(ark_id, id) AS view_id, title
                   FROM kamchatka_routes WHERE id::text = $4) kr
          CROSS JOIN unnest(
                 CASE WHEN cardinality($1::text[]) > 0 THEN $1::text[] ELSE ARRAY[NULL]::text[] END
               ) AS z(zone)
          CROSS JOIN (
                 SELECT lat, lng FROM anchor
                 UNION ALL
                 SELECT NULL::float8, NULL::float8 WHERE NOT EXISTS (SELECT 1 FROM anchor)
               ) a
       )
       SELECT ea.title, ea.severity::int AS severity, ea.alert_type, ea.depth_km,
              ea.external_id, ea.source_url,
              -- Пришёл ли алерт к маршруту только по зоне (решение владельца
              -- 03.10, #2195): такой уровня 2 даёт «Осторожно», а не «нет».
              -- Прямой запрет туристам зональным не считается. Признак тот
              -- же, что у статуса места (safety-ingest).
              bool_and(COALESCE(${ALERT_ZONAL_ONLY_SQL} AND NOT ${TOURIST_BAN_SQL}, false)) AS zonal
         FROM external_alerts ea
         JOIN ark ON (${ALERT_MATCH_SQL})
        WHERE (ea.expires_at IS NULL OR ea.expires_at > ${UTC_WALL_NOW_SQL})
        GROUP BY ea.id, ea.title, ea.severity, ea.alert_type, ea.depth_km, ea.external_id, ea.source_url, ea.created_at
        ORDER BY severity DESC NULLS LAST, ea.created_at DESC
        LIMIT 50`,
      [zones, lats, lngs, routeId, marineInland ? ROUTE_ARK_LOCATION_TYPE : null],
    );
    // Запросы идут по одному: оба — на одном `q`, а он может быть клиентом
    // транзакции (CLAUDE.md §4).
    const named = await loadNamedRoadAlerts(routeTitle, q);
    // Порядок — важность, затем своё раньше зонального. Морское — после
    // сухопутного той же важности (#5106): маршрут у берега тревогу о море
    // получает, но причиной «Осторожно» на суше стояла она, а не метель и
    // лавины. Первой остаётся
    // самая тяжёлая копия дубля, а не случайная. Названное ограничение того же
    // текста идёт раньше зонального: оно не зональное.
    const merged = [...named, ...rows]
      .map((r, i) => ({ r, i }))
      .sort((a, b) => (Number(b.r.severity ?? -1) - Number(a.r.severity ?? -1))
        || Number(a.r.zonal === true) - Number(b.r.zonal === true)
        || Number(isMarineAlert(a.r.alert_type, a.r.title)) - Number(isMarineAlert(b.r.alert_type, b.r.title))
        || a.i - b.i)
      .map(({ r }) => r);
    // Порядок показа не должен решать, какое предупреждение исчезнет.
    // Убираем повтор, только если оставшаяся запись того же рода не слабее:
    // важность не меньше, прямой запрет и видимость на карточке сохранены.
    // Несравнимые записи остаются обе (#5109): сомнение — в сторону охвата.
    type Out = { title: string; severity: number; type: string | null; zonal: boolean; emergency?: string };
    const covers = (a: AlertRow & { sourceTitle: string }, b: AlertRow & { sourceTitle: string }): boolean =>
      (a.alert_type ?? null) === (b.alert_type ?? null)
      && Number(a.severity) >= Number(b.severity)
      && (a.zonal !== true || b.zonal === true)
      && (a.alert_type !== 'road_closure' || a.sourceTitle === b.sourceTitle);
    const selected: Array<{ key: string; r: AlertRow & { sourceTitle: string }; alert: Out }> = [];
    for (const r of merged) {
      const key = alertFingerprint(r.title, r.alert_type);
      if (key === '') continue;
      const alert: Out = {
        // Землетрясение с записанной глубиной очага называется с ней (#3904):
        // та же строка, что пересчёт статуса пишет месту. Дописывается после
        // отсева дублей — отпечаток считается по заголовку, как раньше.
        title: alertLineWithQuakeDepth(r.title, r.alert_type, r.depth_km),
        severity: Number.isFinite(Number(r.severity)) && r.severity !== null
          ? Number(r.severity)
          : SEVERITY_WHEN_UNSET,
        type: r.alert_type,
        // «Не установлено» не равно «зональное»: без ответа сервера алерт
        // судится как свой, то есть строже (§4.0).
        zonal: r.zonal === true,
        ...(isMchsEmergency(r.title, r.external_id, r.source_url) ? { emergency: r.title } : {}),
      };
      const norm = { ...r, severity: alert.severity, zonal: alert.zonal, sourceTitle: r.title };
      // Сведённый повтор отдаёт оставшейся записи экстренный заголовок МЧС: то же
      // лавинное объявление публикуется и с этими словами, и без них.
      const kept = selected.find((k) => k.key === key && covers(k.r, norm));
      if (kept) {
        if (alert.emergency) kept.alert.emergency ??= alert.emergency;
        continue;
      }
      for (let i = selected.length - 1; i >= 0; i--) {
        if (selected[i].key !== key || !covers(norm, selected[i].r)) continue;
        if (selected[i].alert.emergency) alert.emergency ??= selected[i].alert.emergency;
        selected.splice(i, 1);
      }
      selected.push({ key, r: norm, alert });
    }
    const out: Out[] = selected.map((k) => k.alert);
    return out;
  } catch (err) {
    // «Не смогли узнать» возвращается вызывающему как null — и это верно.
    // Но молчать при этом нельзя: пустой catch превращает поломку в «данных
    // нет», и отказ проверки читается как её успех (§4.0).
    const code = (err as { code?: string }).code ?? 'нет SQLSTATE';
    console.error(`[collect-signals] предупреждения по маршруту не прочитаны, SQLSTATE ${code}:`, err);
    return null;
  }
}

/**
 * Коды KVERT вулканов на коридоре.
 *
 * Ищутся не только вулканы-путевые точки: маршрут может идти мимо горы, не
 * заходя на неё, и оранжевый код от этого не перестаёт значить. Отбор по
 * расстоянию от любой опорной точки маршрута — и вулкан, к которому маршрут
 * привязан поимённо (`route_volcano_links`, 1538, #4087), независимо от
 * расстояния.
 *
 * Известное ограничение, названное здесь прямо, чтобы не выглядеть полнотой:
 * сводка KVERT покрывает и Курилы, и строка без `place_ark_id` координат не
 * имеет — такой вулкан на коридор не положить ничем, кроме имени. Отбор идёт
 * по расстоянию, а не по совпадению названий: похожее имя дало бы уверенный
 * ответ там, где его нет. Правильное лечение — связать имена KVERT с
 * `places` при синке, и оно живёт отдельной задачей.
 */
async function loadVolcanoes(
  points: Array<{ lat: number; lng: number }>,
  routeDbId: string,
  q: QueryFn,
): Promise<RouteSignals['volcanoes']> {
  if (points.length === 0) return null; // не от чего мерить — значит не знаем
  try {
    const lats = points.map((p) => p.lat);
    const lngs = points.map((p) => p.lng);
    const { rows } = await q<VolcanoRow>(
      `WITH anchor AS (
         SELECT unnest($1::float8[]) AS lat, unnest($2::float8[]) AS lng
       )
       SELECT DISTINCT p.name, vs.aviation_color_code AS acc, vs.observed_at::text AS observed_at,
              kb.color AS kfegs_color, kb.observed_date::text AS kfegs_date
         FROM volcano_status vs
         JOIN places p ON p.ark_id = vs.place_ark_id
         -- Вторая шкала — только для слов (#5107): вердикт судит код KVERT.
         LEFT JOIN LATERAL (
           SELECT b.color, b.observed_date
             FROM volcano_bulletin_kfegs b
            WHERE b.place_ark_id = p.ark_id
            ORDER BY b.observed_date DESC
            LIMIT 1
         ) kb ON TRUE
        WHERE (
                p.lat IS NOT NULL AND p.lng IS NOT NULL
                AND EXISTS (
                  SELECT 1 FROM anchor a
                   WHERE 2 * 6371 * asin(sqrt(
                           power(sin(radians((p.lat - a.lat) / 2)), 2)
                           + cos(radians(a.lat)) * cos(radians(p.lat))
                             * power(sin(radians((p.lng - a.lng) / 2)), 2)
                         )) <= $3
                )
              )
           -- Вулкан, к которому маршрут привязан поимённо (1538, #4087), —
           -- на коридоре, как бы далеко ни легли опорные точки.
           OR EXISTS (
                SELECT 1 FROM route_volcano_links rvl
                 WHERE rvl.route_id = $4 AND rvl.volcano_place_id = p.id::text
              )`,
      [lats, lngs, CORRIDOR_VOLCANO_KM, routeDbId],
    );
    const allowed: Acc[] = ['green', 'yellow', 'orange', 'red', 'unassigned'];
    return rows.map((r) => ({
      name: r.name,
      // Неизвестный код не выдаём за зелёный: у него своё значение.
      acc: (allowed as string[]).includes(r.acc) ? (r.acc as Acc) : 'unassigned',
      ...(isVolcanoObservationStale(r.observed_at) ? { accStale: true } : {}),
      // Устаревшая сводка о сегодняшнем дне не говорит — её цвета нет.
      ...(r.kfegs_color && r.kfegs_date && kfegsIsFresh(r.kfegs_date)
        ? { kfegs: { color: r.kfegs_color, date: r.kfegs_date } } : {}),
    }));
  } catch (err) {
    logSwallowedFailure('collect-signals', 'коды вулканов маршрута', err);
    return null;
  }
}

/**
 * Закрытые точки пути маршрута (issue #2079).
 *
 * `is_open = false` в `location_real_time_status` ставит администратор
 * (PATCH /api/admin/places/[id]/status). Связи рода `nearby` не судят:
 * через «рядом» не идут. `to_jsonb(rw)->>'link_kind'` — тем же приёмом, что
 * карточка маршрута: чтение переживает базу без колонки (миграция 874).
 * Сообщение точки берётся, только пока оно действует.
 *
 * Пустой массив — узнали, закрытых нет; null — не смогли узнать (§4.0).
 */
async function loadClosures(
  routeId: string, q: QueryFn,
): Promise<Array<{ place: string; reason: string | null }> | null> {
  try {
    const { rows } = await q<ClosureRow>(
      `SELECT p.name,
              CASE WHEN rs.alert_expires_at IS NULL OR rs.alert_expires_at > ${UTC_WALL_NOW_SQL}
                   THEN NULLIF(btrim(rs.alert_message), '') END AS reason
         FROM route_waypoints rw
         JOIN places p ON p.id = rw.place_id
         JOIN location_real_time_status rs ON rs.agent_route_id = p.ark_id
        WHERE rw.route_id = $1
          AND p.is_visible = TRUE
          AND p.merged_into_id IS NULL
          AND COALESCE(to_jsonb(rw)->>'link_kind', 'unknown') <> 'nearby'
          AND rs.is_open = FALSE
        ORDER BY rw.position`,
      [routeId],
    );
    return rows.map((r) => ({ place: r.name, reason: r.reason }));
  } catch (err) {
    const code = (err as { code?: string }).code ?? 'нет SQLSTATE';
    console.error(`[collect-signals] закрытые точки маршрута не прочитаны, SQLSTATE ${code}:`, err);
    return null;
  }
}

/**
 * Статус утверждённого маршрута парка (20.11): связь маршрута с вариантами
 * списка парка (park_approved_route_links, 1468) и статус каждого варианта по
 * последнему чтению страницы парка (1469).
 *
 * Связей нет — `undefined`: маршрут не из списка парка, сигнала нет. Отказ
 * базы — `null` и строка в логе; статус не прочитан или старше
 * PARK_STATUS_FRESH_HOURS — тоже `null`, «не проверено» (§4.0).
 */
export const PARK_STATUS_FOR_ROUTE_SQL = `
  SELECT a.title, a.status,
         (a.status_read_at IS NOT NULL AND a.status_read_at > NOW() - make_interval(hours => $2::int)) AS fresh,
         to_char(a.status_read_at AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD') AS read_on
    FROM park_approved_route_links l
    JOIN park_approved_routes a ON a.id = l.approved_route_id
   WHERE l.route_id::text = $1::text
   ORDER BY a.title, a.season`;

interface ParkStatusRow { title: string; status: ParkRouteStatus | null; fresh: boolean | null; read_on: string | null }

async function loadParkStatus(routeId: string, q: QueryFn): Promise<RouteSignals['park']> {
  let rows: ParkStatusRow[];
  try {
    rows = (await q<ParkStatusRow>(PARK_STATUS_FOR_ROUTE_SQL, [routeId, PARK_STATUS_FRESH_HOURS])).rows;
  } catch (err) {
    const code = (err as { code?: string }).code ?? 'нет SQLSTATE';
    console.error(`[collect-signals] статус маршрута в парке не прочитан, SQLSTATE ${code}`);
    return null;
  }
  if (rows.length === 0) return undefined;
  const status = routeParkStatus(rows.map((r) => ({ status: r.status, fresh: r.fresh === true })));
  if (status === null) return null;
  // Название и дата — того варианта, по которому статус решён: открытого,
  // а у закрытого — любого (все закрыты и свежи).
  const by = rows.find((r) => r.fresh === true && r.status === status) ?? rows[0]!;
  return { status, title: by.title, readOn: by.read_on ?? '' };
}

/**
 * Собрать сигналы по маршруту.
 *
 * Погода намеренно не собирается: опасная погода доезжает до нас
 * предупреждением МЧС (циклон 10.08 пришёл именно так), а собственный прогноз
 * не является источником запрета. `weather: null` для вердикта не критично —
 * см. lib/routes/go-verdict.
 */
export async function collectRouteSignals(
  routeId: string,
  deps?: Partial<CollectDeps>,
): Promise<RouteSignals> {
  const q: QueryFn = deps?.query ?? ((sql, params) => pool.query(sql, params) as never);
  const month = deps?.month ?? new Date().getMonth() + 1;

  const shape = await loadRouteShape(routeId, q);

  // Форма неизвестна — неизвестно ВСЁ, что от неё зависит. Подставить сюда
  // пустые массивы значило бы сказать «узнали, там чисто».
  if (!shape) {
    return { alerts: null, volcanoes: null, inSeason: null, weather: null, closures: null };
  }

  // Тревоги и закрытия — по id найденной строки, а не по тому, что пришло:
  // пришёл мог id карточки (см. ROUTE_ROW_BY_ANY_ID_SQL).
  const [alerts, volcanoes, closures, park] = await Promise.all([
    loadAlerts(shape.zones, shape.points, shape.dbId, shape.title, q, shape.marineInland),
    loadVolcanoes(shape.points, shape.dbId, q),
    loadClosures(shape.dbId, q),
    loadParkStatus(shape.dbId, q),
  ]);

  return {
    alerts,
    volcanoes,
    inSeason: isInSeason(shape.season, month),
    weather: null,
    closures,
    // Поле только у маршрутов из списка парка: «нет поля» — сигнала нет.
    ...(park !== undefined ? { park } : {}),
  };
}
