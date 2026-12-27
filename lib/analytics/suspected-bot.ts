/**
 * «Автоматика / подозрение на бот» — пометка при чтении журнала, без перезаписи строк.
 *
 * is_bot и is_self остаются как записаны. Признак считается по окну выборки плюс
 * сутки до него, чтобы повтор на границе окна не потерялся. ip_hash наружу не отдаётся.
 *
 * Три причины, видны в журнале (suspected_reason), в CSV остаётся прежний булев столбец:
 *   - empty — прежнее правило: пустой одностраничный заход (нет источника, нет
 *     предыдущей страницы, нет видимого времени, один просмотр) повторён с одного
 *     адреса за камчатские сутки не меньше SUSPECTED_MIN_REPEATS раз;
 *   - series — та же страница с того же адреса за сутки не меньше порога раз,
 *     даже если время на странице записано или предыдущая страница есть.
 *     Одиночный заход порога не достигает и автоматикой не считается;
 *   - probe — адрес проверки, который вернул 404 (шаблон, лишний знак, известный
 *     проверочный путь). Обычный 404 живого посетителя сам по себе не метит.
 *
 * Сильный признак человека снимает series и probe (empty и так требует пустой источник
 * и отсутствие времени): переход из поиска, ChatGPT или Дзена, несколько разных
 * страниц за визит, долгое чтение. Метка ссылки (utm) учитывается только в запросах,
 * где колонки меток есть: запасной запрос без них её не видит и не должен на неё ссылаться.
 *
 * Проверки команды по тем же меткам, что у зрителей ролика, отдельно не помечаются:
 * надёжного признака «это команда, а не зритель» в строке нет. Свой заход уже лежит в is_self.
 */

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

export type SuspectReason = 'probe' | 'series' | 'empty';

export const SUSPECT_REASON_LABEL: Record<SuspectReason, string> = {
  probe: 'проверочный адрес с ответом 404',
  series: 'серия повторов одной страницы с того же адреса',
  empty: 'пустой одностраничный заход, повторённый с того же адреса',
};

export const SUSPECT_REASON_SHORT: Record<SuspectReason, string> = {
  probe: 'проверка 404',
  series: 'серия',
  empty: 'пустой повтор',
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

/** Прежнее правило: пустой заход, повторённый с адреса. Серию и 404 считает markVisitRows. */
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

/** Хост без порта и www. Пустая строка — не ссылка. */
export function referrerHost(referrer: string | null | undefined): string | null {
  if (!referrer) return null;
  const m = referrer.trim().toLowerCase().match(/^[a-z][a-z0-9+.-]*:\/\/([^/?#:]+)/);
  if (!m?.[1]) return null;
  const host = m[1].replace(/^www\./, '');
  return host || null;
}

export function isHumanSourceHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const h = host.trim().toLowerCase().replace(/^www\./, '');
  if (!h) return false;
  return HUMAN_SOURCE_SUFFIXES.some((s) => h === s || h.endsWith(`.${s}`));
}

export function isHumanReferrer(referrer: string | null | undefined): boolean {
  return isHumanSourceHost(referrerHost(referrer));
}

export function isHumanUtmSource(source: string | null | undefined): boolean {
  if (!source) return false;
  const s = source.trim().toLowerCase();
  if (!s) return false;
  if ((HUMAN_UTM_EXACT as readonly string[]).includes(s)) return true;
  return isHumanSourceHost(s);
}

/** Путь как в журнале: без параметров и решётки. */
export function journalPath(path: string | null | undefined): string {
  if (!path) return '';
  const noQuery = path.split('?')[0] ?? '';
  return (noQuery.split('#')[0] ?? '').trim();
}

/** Знаки и куски, которых нет у страницы живого гостя, но есть у проверки. */
const PROBE_CHARS = ['$', '{', '}', '(', ')', '<', '>', '*', '..', '%24', '%7b', '%7d', '%28', '%29', '%2e%2e'] as const;
const PROBE_PREFIXES = [
  '/.well-known', '/wp-admin', '/wp-login', '/wp-content', '/phpmyadmin',
  '/.env', '/server-status', '/.git',
] as const;
const PROBE_EXTENSIONS = ['php', 'asp', 'aspx', 'env', 'xml', 'cgi', 'jsp'] as const;

/**
 * Адрес проверки, а не опечатка гостя. Обычный отсутствующий слаг места или
 * маршрута сюда не входит: сам по себе 404 человека автоматикой не делает.
 */
export function isProbeNotFoundPath(path: string | null | undefined): boolean {
  const norm = journalPath(path);
  if (!norm) return false;
  const p = norm.toLowerCase();
  if (PROBE_CHARS.some((c) => p.includes(c))) return true;
  if (norm.includes('/:')) return true;
  if (norm.includes('\\')) return true;
  if (PROBE_PREFIXES.some((prefix) => p.startsWith(prefix))) return true;
  if (p === '/a2a' || p.startsWith('/a2a/')) return true;
  if (PROBE_EXTENSIONS.some((ext) => p.endsWith(`.${ext}`))) return true;
  if (p.includes('/phpinfo')) return true;
  return false;
}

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

function humanReferrerSql(referrerExpr: string): string {
  const host = `regexp_replace(substring(lower(COALESCE(${referrerExpr}, '')) from '^[a-z][a-z0-9+.-]*://([^/?#:]+)'), '^www\\.', '')`;
  return humanHostSql(host);
}

/** Метка ссылки человека. Только там, где колонка utm_source есть: запасной запрос её не называет. */
export function humanUtmSql(sourceExpr: string): string {
  const exact = HUMAN_UTM_EXACT.map(sqlLiteral).join(', ');
  const host = `regexp_replace(lower(btrim(COALESCE(${sourceExpr}, ''))), '^www\\.', '')`;
  return `(lower(btrim(COALESCE(${sourceExpr}, ''))) = ANY(ARRAY[${exact}]::text[]) OR ${humanHostSql(host)})`;
}

function shieldedBotSql(sourceExpr: string, botExpr: string): string {
  return `CASE WHEN ${humanUtmSql(sourceExpr)} THEN false ELSE ${botExpr} END`;
}

function shieldedReasonSql(sourceExpr: string, reasonExpr: string): string {
  return `CASE WHEN ${humanUtmSql(sourceExpr)} THEN NULL::text ELSE ${reasonExpr} END`;
}

export interface VisitMarkInput {
  id: string;
  path: string;
  is_bot: boolean;
  is_self: boolean;
  client_beacon: boolean | null;
  referrer: string | null;
  from_path: string | null;
  dwell_ms: number | null;
  session_id: string | null;
  ip_hash: string | null;
  is_not_found: boolean;
  utm_source?: string | null;
  /** Камчатские сутки. Без значения все строки делят одни сутки — так у теста. */
  kday?: string | null;
}

export interface VisitMark {
  suspected: boolean;
  reasons: SuspectReason[];
}

/**
 * Та же пометка, что в SQL журнала, на уже прочитанных строках.
 * Нужна сторожу: сервер судит запрос, а этот разбор — те же правила на синтетике.
 * Метку ссылки снимает всегда: у теста колонка есть. Запасной SQL без колонки её не видит.
 */
export function markVisitRows(rows: VisitMarkInput[]): VisitMark[] {
  const sessionKey = (r: VisitMarkInput) => (r.session_id && r.session_id.trim() !== '' ? r.session_id : `id:${r.id}`);
  const bySession = new Map<string, VisitMarkInput[]>();
  for (const r of rows) {
    const key = sessionKey(r);
    const list = bySession.get(key);
    if (list) list.push(r);
    else bySession.set(key, [r]);
  }
  const viewsOf = new Map<string, number>();
  const pathsOf = new Map<string, Set<string>>();
  for (const [key, list] of bySession) {
    viewsOf.set(key, list.length);
    pathsOf.set(key, new Set(list.map((r) => journalPath(r.path))));
  }

  const flagged = rows.map((r) => {
    const key = sessionKey(r);
    const views = viewsOf.get(key) ?? 1;
    const multi = (pathsOf.get(key)?.size ?? 1) > 1;
    const human = isHumanReferrer(r.referrer);
    const longRead = r.dwell_ms != null && r.dwell_ms >= LONG_READ_MS;
    const norm = journalPath(r.path);
    const empty = !r.is_bot && !r.is_self && r.client_beacon === true
      && blank(r.referrer) && blank(r.from_path)
      && r.dwell_ms == null
      && views <= 1;
    const seriesCandidate = !r.is_bot && !r.is_self && r.client_beacon === true
      && !multi && !human && !longRead;
    const probe = !r.is_bot && !r.is_self && r.is_not_found
      && !multi && !human && !longRead
      && isProbeNotFoundPath(norm);
    return { ...r, empty, seriesCandidate, probe, norm, day: r.kday ?? '' };
  });

  const emptyCount = new Map<string, number>();
  const seriesCount = new Map<string, number>();
  for (const r of flagged) {
    if (!r.ip_hash) continue;
    if (r.empty) {
      const key = `${r.ip_hash}\0${r.day}`;
      emptyCount.set(key, (emptyCount.get(key) ?? 0) + 1);
    }
    if (r.seriesCandidate) {
      const key = `${r.ip_hash}\0${r.norm}\0${r.day}`;
      seriesCount.set(key, (seriesCount.get(key) ?? 0) + 1);
    }
  }

  return flagged.map((r) => {
    if (isHumanUtmSource(r.utm_source)) return { suspected: false, reasons: [] };
    const reasons: SuspectReason[] = [];
    const emptyRepeat = r.empty && !!r.ip_hash && (emptyCount.get(`${r.ip_hash}\0${r.day}`) ?? 0) >= SUSPECTED_MIN_REPEATS;
    const seriesRepeat = r.seriesCandidate && !!r.ip_hash && (seriesCount.get(`${r.ip_hash}\0${r.norm}\0${r.day}`) ?? 0) >= SUSPECTED_MIN_REPEATS;
    if (r.probe) reasons.push('probe');
    if (seriesRepeat) reasons.push('series');
    if (emptyRepeat) reasons.push('empty');
    return { suspected: reasons.length > 0, reasons };
  });
}

/**
 * CTE для журнала: строки окна [$1 часов] вместе с сутками до окна.
 * Колонки наружу: всё из page_views + suspected_bot + suspected_reason.
 * ip_hash наружу не отдаётся. $2 — SUSPECTED_MIN_REPEATS.
 * Колонок меток здесь нет: запасной запрос без них обязан выполняться.
 */
export const SUSPECTED_CTE = `
  WITH win AS (
    SELECT p.*,
           COALESCE(p.session_id, 'id:' || p.id::text) AS session_key,
           split_part(split_part(p.path, '?', 1), '#', 1) AS norm_path,
           (p.created_at AT TIME ZONE 'Asia/Kamchatka')::date AS kday,
           COUNT(*) OVER (PARTITION BY COALESCE(p.session_id, 'id:' || p.id::text)) AS session_views,
           COUNT(*) OVER (
             PARTITION BY COALESCE(p.session_id, 'id:' || p.id::text),
                          split_part(split_part(p.path, '?', 1), '#', 1)
           ) AS session_same_path
      FROM page_views p
     WHERE p.created_at >= NOW() - make_interval(hours => $1::int) - INTERVAL '24 hours'
  ),
  marked AS (
    SELECT w.*,
           (w.session_views > w.session_same_path) AS multi_page,
           ${humanReferrerSql('w.referrer')} AS human_source,
           (w.dwell_ms IS NOT NULL AND w.dwell_ms >= ${LONG_READ_MS}) AS long_read
      FROM win w
  ),
  flagged AS (
    SELECT m.*,
           (NOT m.is_bot AND NOT m.is_self AND m.client_beacon
            AND COALESCE(m.referrer, '') = '' AND COALESCE(m.from_path, '') = ''
            AND m.dwell_ms IS NULL AND m.session_views <= 1) AS empty_landing,
           (NOT m.is_bot AND NOT m.is_self AND m.client_beacon
            AND NOT m.multi_page AND NOT m.human_source AND NOT m.long_read) AS series_candidate,
           (NOT m.is_bot AND NOT m.is_self AND m.is_not_found
            AND NOT m.multi_page AND NOT m.human_source AND NOT m.long_read
            AND ${probePathSql('m.norm_path')}) AS probe_hit
      FROM marked m
  ),
  counted AS (
    SELECT f.*,
           CASE WHEN f.ip_hash IS NULL THEN 0
                ELSE COUNT(*) FILTER (WHERE f.empty_landing) OVER (PARTITION BY f.ip_hash, f.kday)
           END AS address_empty_hits,
           CASE WHEN f.ip_hash IS NULL THEN 0
                ELSE COUNT(*) FILTER (WHERE f.series_candidate) OVER (PARTITION BY f.ip_hash, f.norm_path, f.kday)
           END AS series_hits
      FROM flagged f
  ),
  judged AS (
    SELECT c.*,
           (c.empty_landing AND c.ip_hash IS NOT NULL AND c.address_empty_hits >= $2::int) AS empty_repeat,
           (c.series_candidate AND c.ip_hash IS NOT NULL AND c.series_hits >= $2::int) AS series_repeat,
           c.probe_hit AS probe_404,
           ((c.empty_landing AND c.ip_hash IS NOT NULL AND c.address_empty_hits >= $2::int)
             OR (c.series_candidate AND c.ip_hash IS NOT NULL AND c.series_hits >= $2::int)
             OR c.probe_hit) AS suspected_bot,
           NULLIF(concat_ws('+',
             CASE WHEN c.probe_hit THEN 'probe' END,
             CASE WHEN c.series_candidate AND c.ip_hash IS NOT NULL AND c.series_hits >= $2::int THEN 'series' END,
             CASE WHEN c.empty_landing AND c.ip_hash IS NOT NULL AND c.address_empty_hits >= $2::int THEN 'empty' END
           ), '') AS suspected_reason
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
         created_at, utm_source, utm_medium, utm_campaign, target_step,
         ${shieldedBotSql('utm_source', 'suspected_bot')} AS suspected_bot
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
 * Метку ссылки здесь не снять: колонки нет, ссылаться на неё нельзя.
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
  const suspectedExpr = withUtm
    ? shieldedBotSql('utm_source', 'suspected_bot')
    : 'suspected_bot';
  const reasonExpr = withUtm
    ? shieldedReasonSql('utm_source', 'suspected_reason')
    : 'suspected_reason';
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
           dwell_ms, session_id, ${suspectedExpr} AS suspected_bot,
           ${reasonExpr} AS suspected_reason,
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

/** Счётчики вкладок. $1 часы, $2 порог, $3 семейства ИИ. Метку снимает только если колонка есть. */
export function visitLogCountsSql(withUtm: boolean): string {
  const flag = withUtm ? shieldedBotSql('utm_source', 'suspected_bot') : 'suspected_bot';
  return `${SUSPECTED_CTE}
  SELECT COUNT(*) FILTER (WHERE NOT is_self AND NOT is_bot AND NOT (${flag}))::int AS people,
         COUNT(*) FILTER (WHERE NOT is_self AND ((${flag}) OR anomaly_bot))::int AS suspected,
         COUNT(*) FILTER (WHERE NOT is_self AND is_bot AND ua_family = ANY ($3::text[]))::int AS ai,
         COUNT(*) FILTER (WHERE NOT is_self AND NOT (${flag}) AND (is_bot OR anomaly_bot) AND (ua_family IS NULL OR NOT (ua_family = ANY ($3::text[]))))::int AS search,
         COUNT(*) FILTER (WHERE is_self)::int AS self
    FROM judged
   WHERE created_at >= NOW() - make_interval(hours => $1::int)`;
}

export const VISIT_LOG_COUNTS_SQL = visitLogCountsSql(false);
