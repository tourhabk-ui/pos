/**
 * «Автоматика / подозрение на бот» — пометка при чтении журнала, без перезаписи строк.
 *
 * is_bot и is_self остаются как записаны. Признак считается по окну выборки плюс
 * сутки до него, чтобы повтор на границе окна не потерялся. ip_hash наружу не отдаётся.
 *
 * Четыре причины, видны в журнале (suspected_reason), в CSV остаётся прежний булев столбец:
 *   - empty — прежнее правило: пустой одностраничный заход (нет источника, нет
 *     предыдущей страницы, нет видимого времени, один просмотр) повторён с одного
 *     адреса за камчатские сутки не меньше SUSPECTED_MIN_REPEATS раз;
 *   - series — та же страница с того же адреса за сутки не меньше чем в стольких же
 *     разных визитах, даже если время на странице записано или предыдущая страница
 *     есть. Обновления страницы в одной вкладке — один визит, а не серия;
 *   - probe — адрес проверки, который вернул 404 (шаблон, лишний знак, известный
 *     проверочный путь). Обычный 404 живого посетителя сам по себе не метит;
 *   - seo — визит пришёл из сервиса SEO-аналитики (SEO_TOOL_SUFFIXES, #4944).
 *     Сильный признак человека эту причину не снимает.
 *
 * Сильный признак человека снимает все три и действует на весь визит, а не на одну его
 * строку: переход из поиска, ChatGPT или Дзена (адрес источника или метка ссылки),
 * несколько разных страниц, долгое чтение. Такой визит не идёт и в счёт повторов соседям
 * по адресу.
 *
 * Проверки команды по тем же меткам, что у зрителей ролика, отдельно не помечаются:
 * надёжного признака «это команда, а не зритель» в строке нет. Свой заход уже лежит в is_self.
 */

/**
 * Правило «живой турист» (#4944): одно на все отчёты о людях — Пульс, сводку
 * суток в админке, дайджест в Telegram и вкладку «Люди» журнала. Не бот (сюда же
 * аномалия по адресу: она ставит is_bot), не свой заход (владелец, а также
 * админ или оператор с живой сессией — `staff-visit`), не подозрение на
 * автоматику (серия, пустой повтор, проверка, SEO-сервис).
 *
 * Читается только поверх SUSPECTED_CTE: колонки suspected_bot в page_views нет,
 * её считает запрос. До 31.12 Пульс и сводка брали лишь is_bot и is_self, а
 * дайджест — ещё и подозрение: одна неделя «людей» давала три числа.
 */
export const LIVE_TOURIST = `(NOT is_bot AND NOT is_self AND NOT COALESCE(suspected_bot, FALSE))`;

/** Столько повторов с одного адреса за сутки — уже серия, а не одиночный заход. */
export const SUSPECTED_MIN_REPEATS = 3;

/**
 * Долгое чтение: минута и больше видимого времени. Короткая отметка маяка
 * (несколько секунд) серию не снимает — иначе повтор с записанным временем
 * снова прячется в «Людях».
 */
export const LONG_READ_MS = 60_000;

/** Хост источника, по которому переход — человек: поиск, ChatGPT, Дзен. */
export const HUMAN_SOURCE_SUFFIXES = [
  'yandex.ru', 'yandex.com', 'yandex.by', 'yandex.kz',
  'ya.ru',
  'google.com', 'google.ru',
  'bing.com',
  'duckduckgo.com',
  'chatgpt.com',
  'openai.com',
  'dzen.ru',
] as const;

/** Короткие метки ссылки без точки: utm_source=dzen, а не хост. */
export const HUMAN_UTM_EXACT = ['dzen', 'yandex', 'google', 'bing', 'chatgpt', 'ya'] as const;

/**
 * Сервисы SEO-аналитики (#4944). Переход оттуда — специалист, который смотрит
 * сайт в отчёте о конкурентах, или проверка самого сервиса, но не турист.
 * В выгрузке 31.12 шесть визитов из `keys.so` стояли среди людей. Метка — на
 * весь визит, и сильный признак человека её не снимает: долгое чтение
 * SEO-специалиста туристом его не делает.
 */
export const SEO_TOOL_SUFFIXES = [
  'keys.so',
  'serpstat.com',
  'semrush.com',
  'ahrefs.com',
  'pr-cy.ru',
  'be1.ru',
  'megaindex.ru',
  'spywords.ru',
  'rush-analytics.ru',
  'arsenkin.ru',
  'xtool.ru',
  'similarweb.com',
  'seranking.com',
  'sitechecker.pro',
  'majestic.com',
  'spyfu.com',
] as const;

export type SuspectReason = 'probe' | 'series' | 'empty' | 'seo';

export const SUSPECT_REASON_LABEL: Record<SuspectReason, string> = {
  probe: 'проверочный адрес с ответом 404',
  series: 'серия повторов одной страницы с того же адреса',
  empty: 'пустой одностраничный заход, повторённый с того же адреса',
  seo: 'переход из сервиса SEO-аналитики',
};

export const SUSPECT_REASON_SHORT: Record<SuspectReason, string> = {
  probe: 'проверка',
  series: 'серия',
  empty: 'пустой повтор',
  seo: 'SEO-сервис',
};

/** Подпись причины для журнала. Неизвестная метка — null, а не выдуманный текст. */
export function suspectReasonText(code: string | null | undefined, short = false): string | null {
  if (!code) return null;
  const labels = short ? SUSPECT_REASON_SHORT : SUSPECT_REASON_LABEL;
  const parts = code.split('+')
    .map((p) => labels[p as SuspectReason])
    .filter((x): x is string => !!x);
  if (parts.length === 0) return null;
  return parts.join(short ? ' · ' : '; ');
}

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

/** Сама строка похожа на пустой одностраничный заход. Прежнее правило, без серии и 404. */
export function isEmptyLanding(r: Omit<SuspectedInput, 'address_empty_hits'>): boolean {
  return !r.is_bot && !r.is_self && r.client_beacon === true
    && blank(r.referrer) && blank(r.from_path)
    && r.dwell_ms == null
    && r.session_views <= 1;
}

/** Прежнее правило: пустой заход, повторённый с адреса. Серию и 404 считает запрос (SUSPECTED_CTE). */
export function isSuspectedBot(r: SuspectedInput): boolean {
  if (!isEmptyLanding(r)) return false;
  if (!r.ip_hash) return false;
  return r.address_empty_hits >= SUSPECTED_MIN_REPEATS;
}

function sqlLiteral(s: string): string {
  if (!/^[a-z0-9.-]+$/.test(s)) throw new Error('литерал правила автоматики не константа');
  return `'${s}'`;
}

/** Кавычки для своих констант пути. Чужой текст сюда не класть. */
function sqlText(s: string): string {
  if (s.includes("'") || s.includes('\0')) throw new Error('литерал пути проверки не константа');
  return `'${s}'`;
}

/**
 * Знаки и куски, которых нет у страницы живого гостя, но есть у проверки. Скобки и точек
 * на конце здесь нет: так портится ссылка, скопированная из переписки, и нажал её человек.
 * Обычный отсутствующий слаг места или маршрута тоже не проверка.
 */
const PROBE_CHARS = ['$', '{', '}', '<', '>', '*', '/../', '%24', '%7b', '%7d', '/%2e%2e'] as const;
const PROBE_PREFIXES = [
  '/.well-known', '/mcp', '/wp-admin', '/wp-login', '/wp-content', '/phpmyadmin',
  '/.env', '/server-status', '/.git',
] as const;
const PROBE_EXTENSIONS = ['php', 'asp', 'aspx', 'env', 'xml', 'cgi', 'jsp'] as const;

function probePathSql(normExpr: string): string {
  const lower = `lower(${normExpr})`;
  const chars = PROBE_CHARS.map((c) => `strpos(${lower}, ${sqlText(c)}) > 0`).join(' OR ');
  const prefixes = PROBE_PREFIXES.map((p) => `${lower} LIKE ${sqlText(`${p}%`)}`).join(' OR ');
  const ext = PROBE_EXTENSIONS.join('|');
  return `(${chars}
    OR strpos(${normExpr}, '/:') > 0
    OR strpos(${normExpr}, chr(92)) > 0
    OR ${prefixes}
    OR ${lower} = '/a2a' OR ${lower} LIKE '/a2a/%'
    OR ${lower} ~ '\\.(${ext})$'
    OR strpos(${lower}, '/phpinfo') > 0)`;
}

function humanHostSql(hostExpr: string): string {
  const list = HUMAN_SOURCE_SUFFIXES.map(sqlLiteral).join(', ');
  return `EXISTS (SELECT 1 FROM unnest(ARRAY[${list}]::text[]) AS suf(s) WHERE ${hostExpr} = suf.s OR ${hostExpr} LIKE '%.' || suf.s)`;
}

function referrerHostSql(referrerExpr: string): string {
  return `regexp_replace(substring(lower(COALESCE(${referrerExpr}, '')) from '^[a-z][a-z0-9+.-]*://([^/?#:]+)'), '^www\\.', '')`;
}

function humanReferrerSql(referrerExpr: string): string {
  return humanHostSql(referrerHostSql(referrerExpr));
}

/** Источник визита — сервис SEO-аналитики: по хосту ссылки или по метке ссылки. */
function seoToolSql(referrerExpr: string, sourceExpr: string): string {
  const list = SEO_TOOL_SUFFIXES.map(sqlLiteral).join(', ');
  const match = (h: string) => `EXISTS (SELECT 1 FROM unnest(ARRAY[${list}]::text[]) AS seo(s) WHERE ${h} = seo.s OR ${h} LIKE '%.' || seo.s)`;
  const mark = `regexp_replace(lower(btrim(COALESCE(${sourceExpr}, ''))), '^www\\.', '')`;
  return `(${match(referrerHostSql(referrerExpr))} OR ${match(mark)})`;
}

/** Метка ссылки человека: короткое слово или хост из того же списка. */
function humanUtmSql(sourceExpr: string): string {
  const exact = HUMAN_UTM_EXACT.map(sqlLiteral).join(', ');
  const host = `regexp_replace(lower(btrim(COALESCE(${sourceExpr}, ''))), '^www\\.', '')`;
  return `(lower(btrim(COALESCE(${sourceExpr}, ''))) = ANY(ARRAY[${exact}]::text[]) OR ${humanHostSql(host)})`;
}

/**
 * CTE признака автоматики: строки окна вместе с сутками до него (повтор на
 * границе окна не теряется). Начало окна — выражение SQL `fromExpr` (номер
 * параметра или NOW() минус часы), порог повтора — номер параметра.
 * Колонки наружу: всё из page_views + suspected_bot + suspected_reason.
 * ip_hash наружу не отдаётся. Порог — SUSPECTED_MIN_REPEATS.
 * Признаки сессии (несколько страниц, источник, долгое чтение) копятся по
 * суткам по Камчатке: строка видит свои сутки и все прежние сутки сессии, но
 * не следующие. Вход из поиска или SEO-сервиса вчера действует и на сегодняшние
 * страницы той же вкладки, а сегодняшние просмотры не меняют закрытое «вчера»,
 * и оно одинаково во воронке, сводке и дайджесте (Bugbot на PR 4956).
 * Рамка окна при ORDER BY — от начала до текущих суток включительно (RANGE, с
 * равными), поэтому внутри суток сессия видна целиком.
 * Конец окна `untilExpr` — для закрытого окна (вчера, прошлая дата): без него
 * признаки сессии считались бы и по поздним просмотрам, и прошедший день
 * менял бы свои числа задним числом (Bugbot на PR 4956).
 * Метка ссылки берётся через to_jsonb: колонки может не быть (миграция 1565), и запрос
 * обязан выполниться без неё — тогда метки просто нет.
 */
export function suspectedCte(fromExpr: string, thresholdParam: string, untilExpr?: string): string {
  if (!/^\$\d+$/.test(thresholdParam)) throw new Error('порог автоматики — номер параметра');
  return `
  WITH win AS (
    SELECT p.*,
           COALESCE(p.session_id, 'id:' || p.id::text) AS session_key,
           split_part(split_part(p.path, '?', 1), '#', 1) AS norm_path,
           (p.created_at AT TIME ZONE 'Asia/Kamchatka')::date AS kday,
           to_jsonb(p) ->> 'utm_source' AS link_mark,
           COALESCE((to_jsonb(p) ->> 'via_offline_sos')::boolean, FALSE) AS offline_sos,
           COUNT(*) OVER (
             PARTITION BY COALESCE(p.session_id, 'id:' || p.id::text)
             ORDER BY (p.created_at AT TIME ZONE 'Asia/Kamchatka')::date
           ) AS session_views,
           COUNT(*) OVER (
             PARTITION BY COALESCE(p.session_id, 'id:' || p.id::text),
                          split_part(split_part(p.path, '?', 1), '#', 1)
             ORDER BY (p.created_at AT TIME ZONE 'Asia/Kamchatka')::date
           ) AS session_same_path
      FROM page_views p
     WHERE p.created_at >= (${fromExpr}) - INTERVAL '24 hours'${untilExpr ? `
       AND p.created_at < (${untilExpr})` : ''}
  ),
  marked AS (
    SELECT w.*,
           (w.session_views > w.session_same_path) AS multi_page,
           BOOL_OR(${humanReferrerSql('w.referrer')} OR ${humanUtmSql('w.link_mark')}) OVER (PARTITION BY w.session_key ORDER BY w.kday) AS human_source,
           BOOL_OR(${seoToolSql('w.referrer', 'w.link_mark')}) OVER (PARTITION BY w.session_key ORDER BY w.kday) AS seo_source,
           COALESCE(MAX(w.dwell_ms) OVER (PARTITION BY w.session_key ORDER BY w.kday), 0) >= ${LONG_READ_MS} AS long_read
      FROM win w
  ),
  flagged AS (
    SELECT m.*,
           (NOT m.is_bot AND NOT m.is_self AND m.client_beacon
            AND COALESCE(m.referrer, '') = '' AND COALESCE(m.from_path, '') = ''
            AND m.dwell_ms IS NULL AND m.session_views <= 1 AND NOT m.human_source) AS empty_landing,
           (NOT m.is_bot AND NOT m.is_self AND m.client_beacon
            AND NOT m.multi_page AND NOT m.human_source AND NOT m.long_read) AS series_candidate,
           (NOT m.is_bot AND NOT m.is_self AND m.is_not_found
            AND NOT m.multi_page AND NOT m.human_source AND NOT m.long_read
            AND ${probePathSql('m.norm_path')}) AS probe_hit,
           ROW_NUMBER() OVER (PARTITION BY m.session_key, m.norm_path, m.kday ORDER BY m.created_at, m.id) AS visit_row
      FROM marked m
  ),
  counted AS (
    SELECT f.*,
           CASE WHEN f.ip_hash IS NULL THEN 0
                ELSE COUNT(*) FILTER (WHERE f.empty_landing) OVER (PARTITION BY f.ip_hash, f.kday)
           END AS address_empty_hits,
           CASE WHEN f.ip_hash IS NULL THEN 0
                ELSE COUNT(*) FILTER (WHERE f.series_candidate AND f.visit_row = 1) OVER (PARTITION BY f.ip_hash, f.norm_path, f.kday)
           END AS series_hits
      FROM flagged f
  ),
  judged AS (
    SELECT c.*,
           ((c.empty_landing AND c.ip_hash IS NOT NULL AND c.address_empty_hits >= ${thresholdParam}::int)
             OR (c.series_candidate AND c.ip_hash IS NOT NULL AND c.series_hits >= ${thresholdParam}::int)
             OR c.probe_hit
             OR (c.seo_source AND NOT c.is_bot AND NOT c.is_self)) AS suspected_bot,
           NULLIF(concat_ws('+',
             CASE WHEN c.probe_hit THEN 'probe' END,
             CASE WHEN c.seo_source AND NOT c.is_bot AND NOT c.is_self THEN 'seo' END,
             CASE WHEN c.series_candidate AND c.ip_hash IS NOT NULL AND c.series_hits >= ${thresholdParam}::int THEN 'series' END,
             CASE WHEN c.empty_landing AND c.ip_hash IS NOT NULL AND c.address_empty_hits >= ${thresholdParam}::int THEN 'empty' END
           ), '') AS suspected_reason
      FROM counted c
  )`;
}

/**
 * Имя последнего шага suspectedCte: строки окна с признаком автоматики.
 * Читатель вне этого файла пишет `FROM ${SUSPECTED_ROWS}` — CTE объявлен здесь,
 * и перепись схемы (lib/db/schema-coverage) не принимает его за таблицу.
 */
export const SUSPECTED_ROWS = 'judged';

/** CTE журнала: окно — последние $1 часов, порог повтора — $2. */
export const SUSPECTED_CTE = suspectedCte('NOW() - make_interval(hours => $1::int)', '$2');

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
         created_at, utm_source, utm_medium, utm_campaign, target_step, suspected_bot, offline_sos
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
         g.visit_target, j.suspected_bot, j.offline_sos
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
  people: LIVE_TOURIST,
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
           dwell_ms, session_id, suspected_bot, suspected_reason,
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
         j.target_step, g.visit_target, j.suspected_bot, j.suspected_reason
    FROM j LEFT JOIN goals g ON g.session_id = j.session_id
   WHERE ${filters}
     AND ${fourthBound}
   ORDER BY j.created_at DESC
   LIMIT $3`;
}

/** Счётчики вкладок. $1 часы, $2 порог, $3 семейства ИИ. */
export const VISIT_LOG_COUNTS_SQL = `${SUSPECTED_CTE}
  SELECT COUNT(*) FILTER (WHERE ${LIVE_TOURIST})::int AS people,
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
                 ${LIVE_TOURIST} AS human
            FROM judged
           WHERE created_at >= $3::timestamptz AND created_at < $4::timestamptz) v`;
