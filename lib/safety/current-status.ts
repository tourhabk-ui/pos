/**
 * Обстановка по краю прямо сейчас — один источник на всех потребителей.
 *
 * Читают: главная (`/api/public/safety-status` → плитка «Обстановка в крае»),
 * карточка тура и MCP-инструмент `safety_status` для внешних агентов.
 *
 * Про `null`. Функция возвращает его, когда СПРОСИТЬ НЕ УДАЛОСЬ, и это не то
 * же самое, что «тревог нет». Публичный эндпоинт исторически на ошибке отдаёт
 * «спокойно» — для плитки на главной это терпимо (пустая плитка не пугает), но
 * внешнему агенту такой ответ прямо опасен: он спросит «безопасно ли сейчас на
 * Камчатке», получит «спокойно» и передаст это человеку, который поедет. Тут
 * разница между «мы знаем, что тихо» и «мы не знаем» — это разница между
 * информацией и выдумкой, поэтому она поднята в тип.
 *
 * Про `source`. До 17.09 это была константа «КБГС РАН» на любой ответ, при
 * том что таблицу кормят пять лент, и верхней тревогой в момент проверки был
 * паводок от МЧС. Теперь источник — происхождение ВЕРХНЕЙ тревоги, выведенное
 * из её `external_id` (`lib/safety/alert-origin.ts`); тревог нет — ленты
 * перечислены как есть; происхождение не узнано — так и сказано.
 */

import { isoUtcSql, utcWallIsoSql, UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import { query } from '@/lib/database';
import { alertOrigin, SAFETY_FEEDS, UNKNOWN_ORIGIN_TEXT } from '@/lib/safety/alert-origin';
import {
  ALERT_LINE_WITH_QUAKE_DEPTH_SQL, knownQuakeDepthKm, quakeDepthPhrase, quakeTextNamesDepth, QUAKE_ALERT_TYPE,
} from '@/lib/safety/quake-depth';
import { PLACE_STATUS_FRESH_MS } from '@/lib/safety/place-day-status';
import { quakePlaceWindowHoursSql } from '@/lib/services/safety/shaking';
import { onshoreWithoutTsunamiSql } from '@/lib/safety/quake-onshore';
import { basisLine, basisOf, type AlertBasis } from '@/lib/safety/alert-basis';
import { isResolutionNotice, RESOLUTION_SQL_PATTERN } from '@/lib/safety/resolution-notice';
import { alertDayLabel } from '@/lib/safety/alert-dates';
import { decodeAlertText, decodeAlertTextOpt } from '@/lib/safety/alert-text';
import { PARK_UNKNOWN_MAX_DAYS } from '@/lib/safety/park-closure-terms';
import { APPROACH_TITLE_RE } from '@/lib/safety/approach-title';
import { FEED_ALERT_TYPES, isFeedAlertType } from '@/lib/services/safety/feed-types';
import { filterAndDedupeFeedRows, isNonTravelDomesticIncident } from '@/lib/safety/feed-filter';
import { isUnnamedRoadClosure, namedRoadsFirst, UNNAMED_ROAD_NOTE } from '@/lib/safety/unnamed-road-closure';

export interface CurrentSafetyStatus {
  hasAlert: boolean;
  maxSeverity: number;
  activeCount: number;
  topTitle: string | null;
  topType: string | null;
  /** Когда последний раз обновлялись реалтайм-данные точек. */
  dataUpdatedAt: string | null;
  /**
   * Откуда верхняя тревога. Тревог нет — перечень лент; тревога есть, но
   * происхождение не узнано — `UNKNOWN_ORIGIN_TEXT`. Строка, а не null: её
   * показывает плитка главной и пакет офлайн-карты.
   */
  source: string;
  /**
   * Сколько из активных предупреждений меняют решение туриста сегодня — те же
   * типы, что показывает лента сайта (`FEED_ALERT_TYPES`), одна тема — одна
   * строка. `null` — не смогли посчитать (это не «ноль»): активные считаются
   * ВСЕ типы, лента сайта — только эти, и без разбивки «14 против 5» читалось
   * как расхождение двух каналов (сверка 29.09).
   */
  feedCount: number | null;
  /** Заголовки этих предупреждений в порядке ленты сайта; `null` — не смогли прочитать. */
  feedTitles: string[] | null;
  /**
   * Запреты подходить к вулканам из ВСЕЙ ленты, а не из первых
   * `AGENT_FEED_TITLES_LIMIT`: в день с двумя десятками предупреждений запрет
   * уходил за предел списка (25.12). `null` — лента не прочитана. Optional:
   * старые места, собирающие статус руками, его не знают.
   */
  approachBans?: string[] | null;
  /**
   * Основание каждого пункта ленты (приказ, распоряжение) — тем же порядком,
   * что feedTitles; null у пункта — основания не нашли (10.10). Optional:
   * старые места, собирающие статус руками, его не знают.
   */
  feedBasis?: (AlertBasis | null)[] | null;
  /**
   * Когда пункт ленты появился и до какого срока он в ленте — тем же
   * порядком, что feedTitles (#2495, 15.10). Без этого «Вилючинский перевал:
   * проезд по пропускам с 15 июля» в октябре читался как свежее
   * предупреждение, а «дорога перекрыта» — без единой даты. `manual` — запись
   * внесена руками (`manual-…`): её `expires_at` ставят на годы вперёд, когда
   * окончание не объявлено. Optional: старые места его не знают.
   */
  feedWhen?: (FeedWhen | null)[] | null;
  /**
   * Районы пункта ленты так, как их назвала сводка (`affected_zones`), — тем
   * же порядком, что feedTitles (#2930, панель «Угрозы по районам» на карте).
   * У повторов одной темы районы объединены. Пустой массив — район в сводке
   * не указан; это не «весь край». Optional: старые места его не знают.
   */
  feedZones?: string[][] | null;
  /**
   * Районы верхней тревоги (`affected_zones`), как их записала лента. Верхняя
   * тревога бывает вне ленты (землетрясение): без её районов шапка плана
   * /trip угадывала зону по заголовку «… км от Петропавловска-Камчатского» и
   * прятала северный эпицентр (ревью #3690). Пусто — не записаны. Optional:
   * старые места его не знают.
   */
  topZones?: string[] | null;
  /**
   * Глубина очага верхней тревоги, км (#3904): число — у землетрясения с
   * записанной глубиной; `null` — глубины нет ни в колонке, ни в тексте
   * записи, либо верхняя тревога не землетрясение. Не задано — о глубине
   * ответ молчит: поле не знают старые места, либо глубина названа в тексте
   * самой записи (пост без разобранной глубины), а колонкой не записана —
   * «не записана» спорило бы с заголовком рядом.
   */
  topDepthKm?: number | null;
  /**
   * Сколько действующих записей о землетрясениях сейчас стоит в
   * предупреждениях хотя бы одного места (#3904) — по строкам
   * `active_alerts`, как их записал последний пересчёт, и только в окне
   * окраски (вне окна запись у мест не стоит по правилу). Такое
   * землетрясение строка «вне ленты туриста» не называет: место по нему уже
   * предупреждено. `null` — проверить не удалось: запрос отказал, пересчёт
   * мест устарел или ещё не видел самый новый толчок; это не ноль.
   * Optional: не задано — значит не проверяли, читается как `null`.
   */
  quakesOnPlaces?: number | null;
  /**
   * Что входит в общее число, но не в ленту туриста (#2495): типы вне ленты
   * со счётом и повторы одной темы (лента — одна строка на заголовок).
   * Ответ называл «7 активных, меняют решение 5» и пять строк — две записи
   * оставались невидимыми, и это читалось как обрезанный список. `null` — не
   * смогли посчитать.
   */
  outsideFeed?: OutsideFeed | null;
}

export interface FeedWhen {
  /**
   * Дата последней сводки, подтвердившей запись (ISO, UTC):
   * COALESCE(last_published_at, created_at), миграция 1394. У ручной записи —
   * когда внесли.
   */
  createdAt: string | null;
  /** До какого момента запись держится в ленте (ISO, UTC). */
  expiresAt: string | null;
  manual: boolean;
  /**
   * Запись — вывод Ведара, а не пост ленты: «статус парка не известен»
   * (06.11). Её никто не публиковал, и «опубликовано» о ней неправда.
   * Только когда true: прежние места поля не знают.
   */
  derived?: boolean;
}

export interface OutsideFeed {
  byType: Array<{ type: string | null; count: number }>;
  /** Сколько записей ленты повторяют уже названный заголовок. */
  repeats: number;
}

/** Типы вне ленты словами — для строки «остальные N». */
const OUTSIDE_FEED_WORDS: Record<string, string> = {
  earthquake: 'землетрясения',
  seismic_bulletin: 'сейсмические сводки',
  info: 'сводки и сообщения',
  fire_danger: 'класс пожарной опасности',
};

function outsideFeedWord(type: string | null): string {
  if (!type) return 'без типа';
  return OUTSIDE_FEED_WORDS[type] ?? type;
}

/** Сколько заголовков лент MCP называет: столько же, сколько видно на сайте, с запасом. */
export const AGENT_FEED_TITLES_LIMIT = 8;

/** Перечень лент одной строкой — для ответа без верхней тревоги. */
export const SAFETY_FEEDS_TEXT = SAFETY_FEEDS.join('; ');

/**
 * Глубина очага верхней тревоги — три исхода (#3904): число из колонки;
 * `null` — глубины нет нигде в записи; поле не задано — глубина названа
 * словами в самой записи, а колонкой не записана (о глубине ответ молчит).
 */
function topDepthField(
  top: { title: string | null; alert_type: string | null; depth_km: string | number | null; description: string | null } | null,
): { topDepthKm?: number | null } {
  if (!top || top.alert_type !== QUAKE_ALERT_TYPE) return { topDepthKm: null };
  const known = knownQuakeDepthKm(top.depth_km);
  if (known === null && quakeTextNamesDepth(decodeAlertTextOpt(top.title) ?? '', decodeAlertTextOpt(top.description))) return {};
  return { topDepthKm: known };
}

/** `null` — данные недоступны. Не путать с «тревог нет». */
export async function getCurrentSafetyStatus(): Promise<CurrentSafetyStatus | null> {
  try {
    const [aggResult, topResult, ingestResult] = await Promise.all([
      query<{ max_severity: string; active_count: string }>(`
        SELECT
          COALESCE(MAX(severity), 0)::text AS max_severity,
          COUNT(*)::text                   AS active_count
        FROM external_alerts
        WHERE expires_at > ${UTC_WALL_NOW_SQL}
      `),
      // Верхняя тревога целиком, одной строкой: заголовок, тип и то, по чему
      // узнаётся её происхождение.
      //
      // Отбой («стабилизировалась паводковая обстановка») сортируется ПОСЛЕ
      // действующих тревог независимо от severity/свежести — иначе он же
      // почти всегда и побеждал: отбой приходит позже самой тревоги по
      // определению, а сегодня вся лента плоская (severity=1 у всех 13),
      // и тай-брейк `created_at DESC` отдавал строку «Наиболее значимое»
      // именно ему (issue #1984). Строка не выбрасывается — отбой остаётся
      // кандидатом, если ничего другого нет.
      //
      // depth_km и description (#3904): глубина очага — колонкой, а у постов,
      // разобранных из свободного текста, колонка пуста и глубину называет
      // сам текст записи.
      //
      // Не одна строка, а первые двадцать: если верхняя — закрытие без
      // названия дороги, ниже выбирается закрытие той же важности с названием.
      query<{ title: string | null; severity?: number | string | null; alert_type: string | null; external_id: string | null; source_url: string | null; affected_zones: string[] | null; depth_km: string | number | null; description: string | null }>(`
        SELECT title, alert_type, external_id, source_url, affected_zones, depth_km, description, severity
        FROM external_alerts
        WHERE expires_at > ${UTC_WALL_NOW_SQL}
        ORDER BY (title ~* $1) ASC, severity DESC, created_at DESC
        LIMIT 20
      `, [RESOLUTION_SQL_PATTERN]),
      // Время последнего запуска ingest-крона — маркер свежести данных
      query<{ last_update: string | null }>(`
        SELECT ${isoUtcSql('MAX(updated_at)')} AS last_update FROM location_real_time_status
      `),
    ]);

    // Лента — отдельным запросом со своим отказом: не смогли её прочитать —
    // общее число всё равно верно, и обнулять ответ целиком незачем. Условие и
    // порядок те же, что у ленты сайта (app/_home/data.ts, fetchSafety). На /safety потолок — SAFETY_PAGE_ALERTS_LIMIT, на главной — HOME_ALERTS_LIMIT.
    let feedCount: number | null = null;
    let domesticDropped = 0;
    let feedTitles: string[] | null = null;
    let approachBans: string[] | null = null;
    let feedBasis: (AlertBasis | null)[] | null = null;
    let feedWhen: (FeedWhen | null)[] | null = null;
    let feedZones: string[][] | null = null;
    try {
      const feed = await query<{
        title: string; severity: number | null; basis_title: string | null; basis_url: string | null; basis_origin: string | null;
        created_iso: string | null; expires_iso: string | null;
        external_id: string | null; source_url: string | null;
        zones: string[] | null;
      }>(`
        SELECT title, severity, basis_title, basis_url, basis_origin, external_id, source_url,
               ${utcWallIsoSql('COALESCE(last_published_at, created_at)')} AS created_iso, ${utcWallIsoSql('expires_at')} AS expires_iso,
               -- Районы темы — у всех её действующих записей: лента держит
               -- одну строку на заголовок, а «юг края» и «север края» одного
               -- штормового могут прийти двумя записями.
               ARRAY(
                 SELECT DISTINCT z
                   FROM external_alerts e2, unnest(COALESCE(e2.affected_zones, ARRAY[]::text[])) z
                  WHERE lower(e2.title) = lower(t.title)
                    AND e2.expires_at > ${UTC_WALL_NOW_SQL}
                    AND e2.alert_type = ANY($1::text[])
                  ORDER BY z
               ) AS zones FROM (
          SELECT DISTINCT ON (lower(title)) title, severity::int AS severity, created_at, last_published_at, expires_at,
                 external_id, source_url,
                 basis_title, basis_url, basis_origin
            FROM external_alerts
           WHERE expires_at > ${UTC_WALL_NOW_SQL}
             AND alert_type = ANY($1::text[])
           ORDER BY lower(title), severity DESC, created_at DESC
        ) t
        ORDER BY severity DESC, created_at DESC
      `, [[...FEED_ALERT_TYPES]]);
      const decodedFeed = feed.rows.map((r) => ({ ...r, title: decodeAlertText(r.title) }));
      domesticDropped = decodedFeed.filter((r) => isNonTravelDomesticIncident(r.title)).length;
      const cleanedFeed = namedRoadsFirst(filterAndDedupeFeedRows(decodedFeed));
      feedCount = cleanedFeed.length;
      const topFeed = cleanedFeed.slice(0, AGENT_FEED_TITLES_LIMIT);
      feedTitles = topFeed.map((r) => r.title);
      approachBans = cleanedFeed.map((r) => r.title).filter((t) => APPROACH_TITLE_RE.test(t.trim()));
      feedBasis = topFeed.map((r) => basisOf(r));
      // Время в external_alerts — стенное UTC у всех писателей (миграция
      // external_alerts_utc_wall перевела ручные записи, писавшие NOW() в
      // поясе сессии; UTC_WALL_NOW_SQL держит это дальше).
      feedWhen = topFeed.map((r) => {
        const origin = alertOrigin(r.external_id, r.source_url)?.key;
        return {
          createdAt: r.created_iso,
          expiresAt: r.expires_iso,
          manual: origin === 'manual',
          ...(origin === 'park_unknown' ? { derived: true } : {}),
        };
      });
      feedZones = topFeed.map((r) => (Array.isArray(r.zones) ? r.zones : []));
    } catch (err) {
      console.error('[current-status] лента предупреждений не прочитана:', err instanceof Error ? err.message : err);
    }

    // Что входит в общее число, но не в ленту (#2495) — своим отказом, как и
    // лента: не посчитали остаток — общее число всё равно верно.
    let outsideFeed: OutsideFeed | null = null;
    try {
      const byType = await query<{ alert_type: string | null; n: number }>(`
        SELECT alert_type, COUNT(*)::int AS n
          FROM external_alerts
         WHERE expires_at > ${UTC_WALL_NOW_SQL}
         GROUP BY alert_type
         ORDER BY n DESC, alert_type
      `);
      const feedRows = byType.rows
        .filter((r) => isFeedAlertType(r.alert_type))
        .reduce((s, r) => s + r.n, 0);
      outsideFeed = {
        byType: byType.rows
          .filter((r) => !isFeedAlertType(r.alert_type))
          .map((r) => ({ type: r.alert_type, count: r.n })),
        repeats: feedCount === null ? 0 : Math.max(0, feedRows - feedCount - domesticDropped),
      };
    } catch (err) {
      console.error('[current-status] остаток вне ленты не посчитан:', err instanceof Error ? err.message : err);
    }

    // Землетрясения, которые сейчас стоят в предупреждениях мест (#3904) —
    // своим отказом: не проверили — так и скажет строка остатка, а счёт и
    // лента всё равно верны. Читается записанное пересчётом состояние мест,
    // а не повтор его правила: вопрос — «предупреждено ли место», и ответ на
    // него лежит в строке места.
    //
    // Запись сверяется со СВОЕЙ строкой — той, что пересчёт пишет именно ей
    // (заголовок с глубиной): заголовки землетрясений не уникальны, и два
    // толчка «ML 5.0 — Камчатка» иначе считались бы оба по строке одного.
    // Окно — то же, что у пересчёта: вне окна запись у мест не стоит.
    let quakesOnPlaces: number | null = null;
    try {
      const onPlaces = await query<{ n: number; in_window: number; newest_iso: string | null }>(`
        SELECT COUNT(*) FILTER (WHERE EXISTS (
                 SELECT 1
                   FROM location_real_time_status lrs, unnest(lrs.active_alerts) AS line
                  WHERE line = ${ALERT_LINE_WITH_QUAKE_DEPTH_SQL}
               ))::int AS n,
               COUNT(*)::int AS in_window,
               ${utcWallIsoSql('MAX(ea.created_at)')} AS newest_iso
          FROM external_alerts ea
         WHERE ea.expires_at > ${UTC_WALL_NOW_SQL}
           AND ea.alert_type = $1
           AND ea.created_at > ${UTC_WALL_NOW_SQL} - ${quakePlaceWindowHoursSql('ea.magnitude', onshoreWithoutTsunamiSql('ea.lat', 'ea.lng'))}
      `, [QUAKE_ALERT_TYPE]);
      const row = onPlaces.rows[0];
      const n = row?.n;
      if (typeof n === 'number' && Number.isFinite(n)) {
        // Толчков в окне нет — у мест их нет по правилу, давность пересчёта
        // не важна. Есть — счёту можно верить, только если пересчёт свежий
        // (тот же порог, после которого место само не показывает цвет) и
        // прошёл после самого нового толчка.
        const recomputedMs = Date.parse(ingestResult.rows[0]?.last_update ?? '');
        const newestMs = Date.parse(row?.newest_iso ?? '');
        const seen = Number.isFinite(recomputedMs)
          && Date.now() - recomputedMs <= PLACE_STATUS_FRESH_MS
          && (!Number.isFinite(newestMs) || newestMs <= recomputedMs);
        if (row?.in_window === 0 || seen) quakesOnPlaces = n;
        else console.error('[current-status] землетрясения в предупреждениях мест: пересчёт мест устарел или не видел новый толчок — счёт не выдан');
      }
    } catch (err) {
      console.error('[current-status] землетрясения в предупреждениях мест не посчитаны:', err instanceof Error ? err.message : err);
    }

    const agg = aggResult.rows[0];
    const topRows = topResult.rows.filter((r) => !isResolutionNotice(r.title));
    const first = topResult.rows[0] ?? null;
    const top = first && isUnnamedRoadClosure(first.title)
      ? namedRoadsFirst(topRows.map((row) => ({ title: decodeAlertText(row.title ?? ''), severity: Number(row.severity ?? 0), row })))[0]?.row ?? first
      : first;
    const activeCount = parseInt(agg?.active_count ?? '0');

    return {
      hasAlert: activeCount > 0,
      maxSeverity: parseInt(agg?.max_severity ?? '0'),
      activeCount,
      // Бытовой городской выезд не называем «наиболее значимым»: берём
      // первую строку очищенной ленты (тот же порядок severity DESC).
      topTitle: top?.title != null
        ? (isNonTravelDomesticIncident(decodeAlertText(top.title))
            ? (feedTitles?.[0] ?? null)
            : decodeAlertText(top.title))
        : null,
      topType: top?.alert_type ?? null,
      topZones: top ? (Array.isArray(top.affected_zones) ? top.affected_zones : []) : null,
      ...topDepthField(top),
      dataUpdatedAt: ingestResult.rows[0]?.last_update ?? null,
      source: top
        ? (alertOrigin(top.external_id, top.source_url)?.label ?? UNKNOWN_ORIGIN_TEXT)
        : SAFETY_FEEDS_TEXT,
      feedCount,
      feedTitles,
      approachBans,
      feedBasis,
      feedWhen,
      feedZones,
      outsideFeed,
      quakesOnPlaces,
    };
  } catch (err) {
    // null — честное «не знаю» для вызывающего, но отказ чтения виден в логе (§4.0).
    console.error('[current-status] статус не прочитан:', err instanceof Error ? err.message : err);
    return null;
  }
}

// Шкала тяжести словами — lib/safety/severity-words (одна на сервер и экран).
import { ALERT_SEVERITY_WORDS, alertSeverityWord } from '@/lib/safety/severity-words';
export { ALERT_SEVERITY_WORDS, alertSeverityWord };

/**
 * Подробность пункта ленты: когда появился и до какого числа стоит в ленте
 * (#2495). Ручная запись называется ручной. Срок — «в ленте до», а не
 * «действует до»: это окно платформы, а не объявленное окончание (разбор —
 * lib/safety/alert-dates).
 */
export function feedWhenLine(when: FeedWhen | null | undefined, nowMs: number = Date.now()): string | null {
  if (!when) return null;
  const day = alertDayLabel(when.createdAt, nowMs);
  // «Статус парка не известен»: дата — сводки-основания (сезонное закрытие
  // или «открыта часть маршрутов», #4566), а держится запись, пока мы не
  // найдём сводку об открытии парка целиком (не дольше предела от той сводки).
  if (when.derived) {
    return `вывод Ведара по сводке о парке${day ? ` от ${day}` : ', дата не записана'}; держится, пока не найдём сводку об открытии парка целиком, но не дольше ${PARK_UNKNOWN_MAX_DAYS} суток от той сводки`;
  }
  const origin = when.manual ? 'внесено вручную' : 'опубликовано';
  const since = day ? `${origin} ${day}` : `${origin}, дата не записана`;
  const until = alertDayLabel(when.expiresAt, nowMs);
  return `${since}; ${until ? `в ленте до ${until}` : 'срок в ленте не записан'}`;
}

/**
 * Остаток вне ленты, разложенный на две части (#3904): землетрясения, которые
 * сейчас стоят в предупреждениях мест, и всё прочее. `onPlaces` — `null`,
 * когда проверить не удалось или не проверяли.
 */
function outsideFeedSplit(status: CurrentSafetyStatus): {
  rest: number;
  onPlaces: number | null;
  quakes: number | null;
} | null {
  if (status.feedCount === null) return null;
  const rest = status.activeCount - status.feedCount;
  if (rest <= 0) return null;
  const quakes = status.outsideFeed
    ? status.outsideFeed.byType.filter((t) => t.type === QUAKE_ALERT_TYPE).reduce((s, t) => s + t.count, 0)
    : null;
  const raw = status.quakesOnPlaces;
  // Счёт по типам и счёт по местам читают базу в разные мгновения: на местах
  // не может стоять больше землетрясений, чем их в остатке.
  const onPlaces = typeof raw === 'number' && Number.isFinite(raw)
    ? Math.max(0, Math.min(raw, rest, quakes ?? rest))
    : null;
  return { rest, onPlaces, quakes };
}

/**
 * «Землетрясений в предупреждениях мест сейчас: N…» (#3904). 28.11 сводка
 * назвала «вне ленты туриста» толчок, который в ту же минуту красил перевал
 * и парк красным. Такое землетрясение называется своей строкой: в ленту края
 * оно не входит, но место по нему предупреждено.
 */
export function quakesOnPlacesLine(status: CurrentSafetyStatus): string | null {
  const split = outsideFeedSplit(status);
  if (!split || split.onPlaces === null || split.onPlaces <= 0) return null;
  return `Землетрясений в предупреждениях мест сейчас: ${split.onPlaces}. В ленту края они не входят; что с конкретным местом — get_guardian_context.`;
}

/**
 * «Остальные N — вне ленты туриста: …» (#2495). Общее число и лента
 * считаются по-разному, и разница обязана быть названа: иначе две записи из
 * семи выглядят обрезанными, а не отобранными. Землетрясение, которое сейчас
 * стоит в предупреждениях мест, сюда не входит (`quakesOnPlacesLine`); не
 * смогли проверить — так и сказано рядом со счётом землетрясений (#3904).
 */
export function outsideFeedLine(status: CurrentSafetyStatus): string | null {
  const split = outsideFeedSplit(status);
  if (!split) return null;
  const rest = split.rest - (split.onPlaces ?? 0);
  if (rest <= 0) return null;
  const o = status.outsideFeed;
  if (!o) {
    // Не знаем ни типов, ни того, стоят ли землетрясения у мест, — названо и то, и другое.
    return split.onPlaces === null
      ? `Остальные ${rest} — вне ленты туриста; разбивку по типам посчитать не удалось, и стоят ли среди них землетрясения в предупреждениях мест — тоже.`
      : `Остальные ${rest} — вне ленты туриста; разбивку по типам посчитать не удалось.`;
  }
  const parts: string[] = [];
  for (const t of o.byType) {
    if (t.type !== QUAKE_ALERT_TYPE) {
      parts.push(`${outsideFeedWord(t.type)} — ${t.count}`);
      continue;
    }
    const count = t.count - (split.onPlaces ?? 0);
    if (count <= 0) continue;
    parts.push(
      split.onPlaces === null
        ? `${outsideFeedWord(t.type)} — ${count} (стоят ли они сейчас в предупреждениях мест, проверить не удалось)`
        : `${outsideFeedWord(t.type)} — ${count}`,
    );
  }
  if (o.repeats > 0) parts.push(`повторы уже названной темы — ${o.repeats}`);
  return `Остальные ${rest} — вне ленты туриста${parts.length > 0 ? `: ${parts.join(', ')}` : ''}.`;
}

/** Вулканы в ответе: строки сводок, а не прочитать не смогли — так и сказано. */
function volcanoBlock(volcanoes: string[] | null | undefined): string[] {
  if (volcanoes === undefined) return [];
  if (volcanoes === null) {
    return ['Вулканы: сводки KVERT и КФ ЕГС прочитать не удалось — это не «спокойно»; по вулканам спросите get_volcano_status.'];
  }
  return volcanoes;
}

/**
 * Глубина очага у верхней тревоги (#3904): заголовок землетрясения называет
 * расстояние до эпицентра, а как трясло у поверхности, решает глубина.
 * Не записана — так и сказано; поле не задано или тревога не землетрясение —
 * пусто.
 */
function topDepthClause(status: CurrentSafetyStatus): string {
  if (status.topType !== QUAKE_ALERT_TYPE || status.topDepthKm === undefined) return '';
  return `, ${quakeDepthPhrase(status.topDepthKm) ?? 'глубина очага не записана'}`;
}

/**
 * Текст для внешнего агента. Отдельно от формы для UI: агент передаёт ответ
 * человеку словами, и «данных нет» обязано звучать как «данных нет».
 *
 * `volcanoes` — строки вулканов (KVERT, КФ ЕГС) от `volcanoLinesForSafetyStatus`
 * (#2495: оранжевый Шивелуч красил место в красный, а в краевой ленте его не
 * было — общий статус по краю недооценивал обстановку). `null` — сводки не
 * прочитаны; не передан — блока нет.
 */
export function formatSafetyStatusForAgent(
  status: CurrentSafetyStatus | null,
  volcanoes?: string[] | null,
  nowMs: number = Date.now(),
): string {
  if (!status) {
    return [
      'Данных об обстановке сейчас нет — источник недоступен. Это НЕ означает, что опасности нет: проверьте оперативную информацию МЧС Камчатского края (телефон 112).',
      ...volcanoBlock(volcanoes),
    ].join('\n');
  }

  const lines: string[] = [];
  lines.push(
    status.hasAlert
      ? `Активных предупреждений по Камчатскому краю: ${status.activeCount} (наивысший уровень — «${alertSeverityWord(status.maxSeverity)}», ${status.maxSeverity} по шкале 0–${ALERT_SEVERITY_WORDS.length - 1}).`
      : 'Активных предупреждений по Камчатскому краю нет.',
  );
  // Разбивка: общее число включает и то, что решения туриста не меняет.
  // Без неё внешний агент читал «14» как «14 опасностей» и расходился с
  // лентой сайта, где их пять (сверка каналов 29.09).
  if (status.feedCount !== null) {
    lines.push(`Из них меняют решение туриста сегодня (закрытия, вулканы, стихии, погода, медведи): ${status.feedCount}.`);
    const onPlaces = quakesOnPlacesLine(status);
    if (onPlaces) lines.push(onPlaces);
    const rest = outsideFeedLine(status);
    if (rest) lines.push(rest);
  }
  if (status.topTitle) {
    lines.push(`Наиболее значимое: ${status.topTitle}${status.topType ? ` (${status.topType})` : ''}${topDepthClause(status)}.`);
    // Источник — у верхней тревоги, а не у ответа: разные тревоги приходят
    // из разных лент, и подпись обязана принадлежать той, что названа.
    lines.push(`Источник этого предупреждения: ${status.source}.`);
  } else {
    lines.push(`Ленты, по которым собирается обстановка: ${status.source}.`);
  }
  if (status.feedTitles && status.feedTitles.length > 0) {
    lines.push('Лента предупреждений (как на сайте):');
    status.feedTitles.forEach((t, i) => {
      lines.push(`- ${t}`);
      // Когда появилось и до какого срока — строкой под пунктом (#2495):
      // летнее объявление без даты читалось как сегодняшнее.
      const when = feedWhenLine(status.feedWhen?.[i] ?? null, nowMs);
      if (when) lines.push(`  ${when}`);
      if (isUnnamedRoadClosure(t)) lines.push(`  ${UNNAMED_ROAD_NOTE}: какой участок закрыт, неизвестно.`);
      // Основание — документом, а не пересказом: агент обязан различать
      // «внесено вручную» и «распознано со снимка» и так и передать человеку.
      const basis = basisLine(status.feedBasis?.[i] ?? null);
      if (basis) lines.push(`  ${basis}`);
    });
    if (status.feedCount !== null && status.feedCount > status.feedTitles.length) {
      lines.push(`…и ещё ${status.feedCount - status.feedTitles.length}.`);
    }
  }
  lines.push(...volcanoBlock(volcanoes));
  if (status.dataUpdatedAt) {
    lines.push(`Данные обновлены: ${status.dataUpdatedAt}.`);
  }
  lines.push(
    'Это обстановка по краю целиком, а не оценка конкретного маршрута: по месту спрашивайте get_guardian_context. Экстренный телефон — 112.',
  );
  return lines.join('\n');
}
