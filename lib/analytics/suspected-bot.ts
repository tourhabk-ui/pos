/**
 * «Автоматика / подозрение на бот» — пустые одностраничные заходы, которые
 * повторяются с одного адреса.
 *
 * Разбор журнала 19–21.12 (Сыщик): 103 из 173 «человеческих» заходов — без
 * источника, без предыдущей страницы, без видимого времени, один просмотр на
 * визит; с 20.12 07:00 КМЧ они идут почти по метроному (шаг 17–21 мин) пачками
 * по одной странице. Кто это, по CSV не узнать: в выгрузке нет ни ip_hash, ни
 * ua_family, а доступа к прод-БД у разбора не было.
 *
 * Поэтому строки НЕ переписываются (is_bot остаётся как записан), а признак
 * считается при чтении журнала и только по повтору:
 *   - строка «человек» (не бот, не свой), маяк браузера был;
 *   - пустой источник, нет предыдущей страницы, нет видимого времени;
 *   - визит из одного просмотра;
 *   - есть суточный хэш адреса (ip_hash), и с ЭТОГО адреса за камчатские сутки
 *     таких же пустых одностраничных заходов не меньше SUSPECTED_MIN_REPEATS.
 * Живой человек, открывший одну страницу с телефона и ушедший до доклада
 * времени, один — он остаётся в «Людях». Адрес без хэша не судим.
 *
 * Считается по строкам, которые лежат в окне выборки плюс сутки до него,
 * чтобы повтор на границе окна не потерялся.
 */

/** Столько пустых одностраничных заходов с одного адреса за сутки — уже повтор. */
export const SUSPECTED_MIN_REPEATS = 3;

export interface SuspectedInput {
  is_bot: boolean;
  is_self: boolean;
  client_beacon: boolean | null;
  referrer: string | null;
  from_path: string | null;
  dwell_ms: number | null;
  session_views: number;
  ip_hash: string | null;
  /** Сколько пустых одностраничных заходов того же адреса за те же сутки. */
  address_empty_hits: number;
}

function blank(v: string | null | undefined): boolean {
  return v == null || v.trim() === '';
}

/** Сама строка похожа на пустой одностраничный заход. */
export function isEmptyLanding(r: Omit<SuspectedInput, 'address_empty_hits'>): boolean {
  return !r.is_bot && !r.is_self && r.client_beacon === true
    && blank(r.referrer) && blank(r.from_path)
    && r.dwell_ms == null
    && r.session_views <= 1;
}

export function isSuspectedBot(r: SuspectedInput): boolean {
  if (!isEmptyLanding(r)) return false;
  if (!r.ip_hash) return false;
  return r.address_empty_hits >= SUSPECTED_MIN_REPEATS;
}

/**
 * CTE для журнала: строки окна [$1 часов] вместе с сутками до окна.
 * Колонки наружу: всё из page_views + suspected_bot. ip_hash наружу не отдаётся.
 * $2 — SUSPECTED_MIN_REPEATS.
 */
export const SUSPECTED_CTE = `
  WITH win AS (
    SELECT p.*,
           COUNT(*) OVER (PARTITION BY COALESCE(p.session_id, 'id:' || p.id::text)) AS session_views,
           (p.created_at AT TIME ZONE 'Asia/Kamchatka')::date AS kday
      FROM page_views p
     WHERE p.created_at >= NOW() - make_interval(hours => $1::int) - INTERVAL '24 hours'
  ),
  empty AS (
    SELECT w.*,
           (NOT w.is_bot AND NOT w.is_self AND w.client_beacon
            AND COALESCE(w.referrer, '') = '' AND COALESCE(w.from_path, '') = ''
            AND w.dwell_ms IS NULL AND w.session_views <= 1) AS empty_landing
      FROM win w
  ),
  counted AS (
    SELECT e.*,
           CASE WHEN e.ip_hash IS NULL THEN 0
                ELSE COUNT(*) FILTER (WHERE e.empty_landing) OVER (PARTITION BY e.ip_hash, e.kday)
           END AS address_empty_hits
      FROM empty e
  ),
  judged AS (
    SELECT c.*,
           (c.empty_landing AND c.ip_hash IS NOT NULL AND c.address_empty_hits >= $2::int) AS suspected_bot
      FROM counted c
  )`;

/**
 * Колонки строки журнала, посчитанные из page_views. Алиасов time_utc и
 * referrer_host в judged нет — их нельзя выбрать оттуда по имени (#4700).
 */
const SHAPED = `
  SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS time_utc,
         to_char(created_at AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD HH24:MI:SS') AS time_kamchatka,
         split_part(split_part(path, '?', 1), '#', 1) AS path,
         is_not_found, is_bot, anomaly_bot, is_self, client_beacon,
         ua_family, device,
         substring(referrer from '^[a-z]+://([^/?#]+)') AS referrer_host,
         split_part(split_part(from_path, '?', 1), '#', 1) AS from_path,
         dwell_ms, session_id`;

/**
 * Те же колонки после JOIN goals. session_id без имени таблицы — 42702:
 * у goals он тоже есть, и выгрузка отдавала 503 вместо CSV (#4700).
 */
const J_SHAPED = `
         j.time_utc, j.time_kamchatka, j.path, j.is_not_found, j.is_bot, j.anomaly_bot, j.is_self, j.client_beacon,
         j.ua_family, j.device, j.referrer_host, j.from_path, j.dwell_ms, j.session_id`;

/** Полный журнал CSV: метки ссылки, целевой шаг визита и признак подозрения. $1 часы, $2 порог, $3 потолок. */
export const EXPORT_SQL = `${SUSPECTED_CTE},
  j AS (
    ${SHAPED},
         created_at, utm_source, utm_medium, utm_campaign, target_step, suspected_bot
      FROM judged
     WHERE created_at >= NOW() - make_interval(hours => $1::int)
  ),
  goals AS (
    SELECT session_id, string_agg(DISTINCT step, '+') AS visit_target
      FROM (SELECT session_id, unnest(string_to_array(target_step, '+')) AS step
              FROM judged WHERE session_id IS NOT NULL AND target_step IS NOT NULL) gs
     GROUP BY session_id
  )
  SELECT ${J_SHAPED},
         j.utm_source, j.utm_medium, j.utm_campaign, j.target_step,
         g.visit_target, j.suspected_bot
    FROM j LEFT JOIN goals g ON g.session_id = j.session_id
   ORDER BY j.created_at
   LIMIT $3`;

/**
 * Колонок меток ещё нет (миграция 1565 не накатана): журнал без них, но с
 * признаком подозрения. Колонки считаются здесь же, а не выбираются по
 * алиасам из judged — тех алиасов в judged нет (#4700).
 */
export const EXPORT_SQL_NO_UTM = `${SUSPECTED_CTE}
  ${SHAPED},
         suspected_bot
    FROM judged
   WHERE created_at >= NOW() - make_interval(hours => $1::int)
   ORDER BY created_at
   LIMIT $3`;

export type VisitLogTab = 'people' | 'suspected' | 'ai' | 'search' | 'self';

const TAB_WHERE: Record<VisitLogTab, string> = {
  people: `NOT is_self AND NOT is_bot AND NOT suspected_bot`,
  suspected: `NOT is_self AND (suspected_bot OR anomaly_bot)`,
  ai: `NOT is_self AND is_bot AND ua_family = ANY ($4::text[])`,
  search: `NOT is_self AND NOT suspected_bot AND (is_bot OR anomaly_bot) AND (ua_family IS NULL OR NOT (ua_family = ANY ($4::text[])))`,
  self: `is_self`,
};

/** Строки вкладки журнала админки. $1 часы, $2 порог, $3 потолок, $4 семейства ИИ. */
export function visitLogSql(tab: VisitLogTab, utmOnly: boolean, nfOnly: boolean, withUtm: boolean): string {
  const utmCols = withUtm
    ? 'utm_source, utm_medium, utm_campaign, target_step'
    : 'NULL::text AS utm_source, NULL::text AS utm_medium, NULL::text AS utm_campaign, NULL::text AS target_step';
  const filters = [
    TAB_WHERE[tab],
    utmOnly && withUtm ? '(utm_source IS NOT NULL OR utm_medium IS NOT NULL OR utm_campaign IS NOT NULL)' : 'TRUE',
    nfOnly ? 'is_not_found' : 'TRUE',
  ].join(' AND ');
  // $4 всегда в тексте: обработчик передаёт четыре значения на каждой вкладке.
  // Без ссылки на параметр вкладки «Люди», «Подозрение» и «Свои» отвечают 08P01
  // и журнал не открывается (#4700). Предикат истинен при любом массиве, включая
  // NULL, и строк не отсекает.
  const fourthBound = `($4::text[] IS NULL OR cardinality($4::text[]) >= 0)`;
  return `${SUSPECTED_CTE},
  j AS (
    SELECT id::text AS id, created_at,
           to_char(created_at AT TIME ZONE 'Asia/Kamchatka', 'DD.MM HH24:MI:SS') AS time_kamchatka,
           split_part(split_part(path, '?', 1), '#', 1) AS path,
           is_not_found, is_bot, anomaly_bot, is_self, device, ua_family,
           substring(referrer from '^[a-z]+://([^/?#]+)') AS referrer_host,
           split_part(split_part(from_path, '?', 1), '#', 1) AS from_path,
           dwell_ms, session_id, suspected_bot,
           ${utmCols}
      FROM judged
     WHERE created_at >= NOW() - make_interval(hours => $1::int)
  ),
  goals AS (
    SELECT session_id, string_agg(DISTINCT step, '+') AS visit_target
      FROM (SELECT session_id, unnest(string_to_array(target_step, '+')) AS step
              FROM j WHERE session_id IS NOT NULL AND target_step IS NOT NULL) gs
     GROUP BY session_id
  )
  SELECT j.id, j.time_kamchatka, j.path, j.is_not_found, j.device, j.referrer_host, j.from_path,
         j.dwell_ms, j.session_id, j.ua_family, j.utm_source, j.utm_medium, j.utm_campaign,
         j.target_step, g.visit_target, j.suspected_bot
    FROM j LEFT JOIN goals g ON g.session_id = j.session_id
   WHERE ${filters}
     AND ${fourthBound}
   ORDER BY j.created_at DESC
   LIMIT $3`;
}

/** Счётчики вкладок. $1 часы, $2 порог, $3 семейства ИИ. */
export const VISIT_LOG_COUNTS_SQL = `${SUSPECTED_CTE}
  SELECT COUNT(*) FILTER (WHERE NOT is_self AND NOT is_bot AND NOT suspected_bot)::int AS people,
         COUNT(*) FILTER (WHERE NOT is_self AND (suspected_bot OR anomaly_bot))::int AS suspected,
         COUNT(*) FILTER (WHERE NOT is_self AND is_bot AND ua_family = ANY ($3::text[]))::int AS ai,
         COUNT(*) FILTER (WHERE NOT is_self AND NOT suspected_bot AND (is_bot OR anomaly_bot) AND (ua_family IS NULL OR NOT (ua_family = ANY ($3::text[]))))::int AS search,
         COUNT(*) FILTER (WHERE is_self)::int AS self
    FROM judged
   WHERE created_at >= NOW() - make_interval(hours => $1::int)`;

/** Столько страница была открыта, чтобы назвать посещение чтением (дайджест владельцу). */
export const READING_MS = 10_000;

/**
 * Посещения за период: люди отдельно от роботов, подозрительных повторов и
 * своих. $1 — часов от начала периода до сейчас, $2 — порог повтора (оба для
 * SUSPECTED_CTE), $3 и $4 — границы периода, конец не входит.
 */
export const VISITS_IN_PERIOD_SQL = `${SUSPECTED_CTE}
  SELECT COUNT(DISTINCT visitor_hash) FILTER (WHERE human)::int                        AS people,
         COUNT(DISTINCT visitor_hash) FILTER (WHERE human AND dwell_ms >= ${READING_MS})::int AS readers,
         COUNT(*) FILTER (WHERE NOT human AND NOT is_self)::int                        AS robot_views,
         COUNT(*) FILTER (WHERE is_self)::int                                          AS own_views
    FROM (SELECT visitor_hash, dwell_ms, is_self,
                 (NOT is_bot AND NOT is_self AND NOT COALESCE(suspected_bot, FALSE)) AS human
            FROM judged
           WHERE created_at >= $3::timestamptz AND created_at < $4::timestamptz) v`;
