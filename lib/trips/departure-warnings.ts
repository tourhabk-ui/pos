/**
 * Предупреждения одного выезда: «тур + дата» по Камчатке (#5013, раздел 1).
 *
 * Предупреждение относится к выезду, только когда совпали И время, И место:
 *  - место судит тот же предикат, что красит карточку места
 *    (`ALERT_MATCH_SQL`): вулкан — вулканом и связанными с ним местами, дорога
 *    — координатой, остальное — зоной. Своей копии правила здесь нет;
 *  - время — период, который назвал автор («на 2–4 января», «06:00 24.10–06:00
 *    25.10»); не назвал — от публикации до конца срока записи. Многодневный тур
 *    проверяется на каждый день поездки.
 *
 * Три исхода (§4.0): предупреждение есть; проверено, предупреждений нет;
 * проверить не удалось. Отказ, устаревшая лента и предупреждение без места
 * «спокойно» не дают. Опасность вместе с непрочитанным источником остаётся
 * опасностью, а `unchecked` говорит, что проверка неполная.
 */
import { pool } from '@/lib/db-pool';
import { logText } from '@/lib/log/log-text';
import { kamchatkaDate, kamchatkaDayStart, shiftDate } from '@/lib/analytics/kamchatka-day';
import { judgeForecastDay, type OfficialAlert } from '@/lib/agents/evo/rescue-judge';
import type { ForecastResult } from '@/lib/planner/intelligence';
import { UTC_WALL_NOW_SQL, utcWallIsoSql } from '@/lib/db/timestamp-iso';
import { alertOrigin, UNKNOWN_ORIGIN_TEXT } from '@/lib/safety/alert-origin';
import { decodeAlertText, decodeAlertTextOpt } from '@/lib/safety/alert-text';
import { parseBulletinPeriod } from '@/lib/safety/bulletin-period';
import { publicSourceUrl } from '@/lib/text/source-attribution';
import { ZONE_NAMES, zoneName } from '@/lib/safety/zone-names';
import { ALERT_MATCH_SQL } from '@/lib/services/safety/alert-place-scope';
import { unplacedAlertsOn } from '@/lib/trips/date-check';
import { SITUATION_FORECAST_DAYS } from '@/lib/trips/situation';
import { liveSources, loadTourSite, type SituationSources, type TourSite } from '@/lib/trips/situation-store';
import { TOUR_SITE_COLUMNS_SQL, TOUR_SITE_JOINS_SQL } from '@/lib/trips/tour-site-sql';

export type WarningSource = 'mchs' | 'kvert' | 'weather' | 'other';
export type WarningLevel = 'red' | 'yellow';

/** Связь «выезд — предупреждение»; она же ложится снимком в предложение переноса. */
export interface DepartureWarning {
  source: WarningSource;
  /** Номер записи ленты; у прогноза — «forecast:<дата>». */
  alertId: string;
  level: WarningLevel;
  title: string;
  /** Исходный текст источника. */
  text: string;
  /** Дни действия по Камчатке, включительно. */
  from: string;
  to: string;
  territory: string;
  sourceTitle: string;
  sourceUrl: string | null;
  /** ISO; null — источник времени не назвал. */
  publishedAt: string | null;
}

export type DepartureState = 'warning' | 'clear' | 'unchecked';

export interface DepartureCheck {
  partnerId: string | null;
  tourId: number;
  date: string;
  /** Последний день поездки. */
  endDate: string;
  state: DepartureState;
  /** Сначала красные. */
  warnings: DepartureWarning[];
  /** Чего проверить не удалось, словами. */
  unchecked: string[];
  /** Когда сводка Ведара прочитана (ISO). */
  checkedAt: string;
}

// ── Период предупреждения ────────────────────────────────────────────────────

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MONTH = `(${MONTHS.join('|')})`;
const PART = '(?:(?:ночь|день|утро|вечер|сутки)\\s+)?';
/** «на 2-4 января», «со 2 по 5 января», «на 30 ноября - 2 декабря», «на ночь 3 и день 4 октября», «на 3 октября 2026 г.». */
const DAYS_RE = new RegExp(
  `(?:^|[^а-яё])(?:на|со?)\\s+${PART}(\\d{1,2})(?:\\s+${MONTH}(?:\\s+(\\d{4})(?:\\s*г(?:ода|\\.)?)?)?)?`
  + `(?:\\s*(?:[-–—]|и|по)\\s*${PART}(\\d{1,2})(?=\\s+[а-я]))?(?:\\s+${MONTH}(?:\\s+(\\d{4}))?)?`,
);

const pad = (n: number): string => String(n).padStart(2, '0');

/** Год, при котором день ближе всего к публикации: предупреждение 31 декабря «на 2 января» — про следующий год. */
function nearestDay(day: number, month: number, year: string | undefined, published: string): string | null {
  if (day < 1 || day > 31) return null;
  if (year) return `${year}-${pad(month)}-${pad(day)}`;
  const at = Date.parse(`${published}T00:00:00Z`);
  const base = Number(published.slice(0, 4));
  return [base - 1, base, base + 1]
    .map((y) => `${y}-${pad(month)}-${pad(day)}`)
    .sort((a, b) => Math.abs(Date.parse(a) - at) - Math.abs(Date.parse(b) - at))[0]!;
}

/** Дни, которые назвал заголовок; null — не назвал. */
export function namedDays(title: string, publishedDay: string): { from: string; to: string } | null {
  const m = DAYS_RE.exec(title.toLowerCase());
  if (!m) return null;
  const lastMonth = m[5] ?? m[2];
  if (!lastMonth) return null;
  const firstMonth = m[2] ?? lastMonth;
  const year2 = m[6];
  const from = nearestDay(Number(m[1]), MONTHS.indexOf(firstMonth) + 1, m[3] ?? (firstMonth === lastMonth ? year2 : undefined), publishedDay);
  const to = m[4] ? nearestDay(Number(m[4]), MONTHS.indexOf(lastMonth) + 1, year2 ?? (firstMonth === lastMonth ? m[3] : undefined), publishedDay) : from;
  return from && to && from <= to ? { from, to } : null;
}

/** Дни действия записи ленты. Ошибиться в сторону «дольше» безопаснее: конец — поздний из названного и срока записи. */
export function warningDays(a: { title: string; text: string; publishedAt: string; expiresAt: string }): { from: string; to: string } {
  const published = kamchatkaDate(new Date(a.publishedAt));
  // Срок «до полуночи» кончается в последний день, а не в следующий.
  const expires = kamchatkaDate(new Date(Date.parse(a.expiresAt) - 1));
  const label = parseBulletinPeriod(`${a.title} ${a.text}`)?.label;
  const lm = label ? /^\d{2}:\d{2} (\d{2})\.(\d{2})–\d{2}:\d{2} (\d{2})\.(\d{2})$/.exec(label) : null;
  const named = namedDays(a.title, published) ?? (lm ? {
    from: nearestDay(Number(lm[1]), Number(lm[2]), undefined, published)!,
    to: nearestDay(Number(lm[3]), Number(lm[4]), undefined, published)!,
  } : null);
  if (!named) return { from: published < expires ? published : expires, to: expires };
  return { from: named.from, to: named.to > expires ? named.to : expires };
}

// ── Предупреждения по месту тура ─────────────────────────────────────────────

/**
 * `ark` — места тура глазами предиката: главное место, маршрут и «точка тура»
 * без своей записи. Координаты и зона у всех — из правила `loadTourSite`.
 */
export const DEPARTURE_ALERTS_SQL = `
  SELECT DISTINCT ON (ea.id)
         ea.id::text AS id, ea.alert_type, COALESCE(ea.severity, 1)::int AS severity,
         ea.title, ea.description, ea.external_id, ea.source_url, ea.volcano_name,
         ea.affected_zones, ea.affected_parks,
         ${utcWallIsoSql('COALESCE(ea.last_published_at, ea.created_at)')} AS published_at,
         ${utcWallIsoSql('ea.expires_at')} AS expires_at
    FROM (
      SELECT ot.id, ot.main_place_id, ot.route_id, ${TOUR_SITE_COLUMNS_SQL}
        FROM operator_tours ot
        ${TOUR_SITE_JOINS_SQL}
       WHERE ot.id = $1::bigint
    ) site
    JOIN LATERAL (
      SELECT mp.ark_id AS id, mp.name AS title, site.lat, site.lng, site.zone, mp.location_type::text AS location_type
        FROM places mp
       WHERE mp.id = site.main_place_id AND mp.merged_into_id IS NULL
      UNION ALL
      SELECT COALESCE(r.ark_id, r.id), r.title, site.lat, site.lng, site.zone, 'route'
        FROM kamchatka_routes r
       WHERE r.id = site.route_id
      UNION ALL
      SELECT NULL::uuid, NULL, site.lat, site.lng, site.zone, NULL
       WHERE site.main_place_id IS NULL AND site.route_id IS NULL
    ) ark ON TRUE
    JOIN external_alerts ea
      ON ea.expires_at > ${UTC_WALL_NOW_SQL}
     AND COALESCE(ea.severity, 1) >= 1
     AND (${ALERT_MATCH_SQL})
   ORDER BY ea.id
   LIMIT 200`;

export interface DepartureAlertRow {
  id: string;
  alert_type: string | null;
  severity: number;
  title: string;
  description: string | null;
  external_id: string | null;
  source_url: string | null;
  volcano_name: string | null;
  affected_zones: string[] | null;
  affected_parks: string[] | null;
  published_at: string;
  expires_at: string;
}

export async function loadDepartureAlerts(tourId: number): Promise<DepartureAlertRow[]> {
  const { rows } = await pool.query<DepartureAlertRow>(DEPARTURE_ALERTS_SQL, [tourId]);
  return rows.map((r) => ({ ...r, title: decodeAlertText(r.title ?? ''), description: decodeAlertTextOpt(r.description) }));
}

/** Какие ленты сейчас не читаются: устаревшая сводка «предупреждений нет» не доказывает. */
export const FEED_FRESH_SQL = `
  SELECT (SELECT MAX(ended_at) FROM agent_run_history WHERE agent_id = 'safety-ingest' AND status = 'success')
           > NOW() - INTERVAL '60 minutes' AS ingest,
         (SELECT BOOL_OR(last_status IN ('ok', 'empty') AND last_run_at > NOW() - INTERVAL '60 minutes')
            FROM safety_source_health WHERE source_key IN ('mchs_rss', 'vk_mchs')) AS mchs,
         (SELECT MAX(ended_at) FROM agent_run_history WHERE agent_id = 'kvert-acc' AND status = 'success')
           > NOW() - INTERVAL '18 hours' AS kvert`;

export async function loadStaleFeeds(): Promise<string[]> {
  const { rows } = await pool.query<{ ingest: boolean | null; mchs: boolean | null; kvert: boolean | null }>(FEED_FRESH_SQL);
  const r = rows[0];
  return [
    !r?.ingest || !r.mchs ? 'предупреждения МЧС' : null,
    !r?.kvert ? 'сводка KVERT по вулканам' : null,
  ].filter((x): x is string => x !== null);
}

const URGENT_RE = /^\s*(?:объявлено\s+)?экстренн[а-яё]*\s+предупрежден/i;
const AVALANCHE_RE = /лавин/i;
const CLOSURE_TYPES: ReadonlySet<string> = new Set(['road_closure', 'park_closure']);
const MOUNTAIN_SNOW_RE = /ski|snow|freeride|winter|climb|alpin|лыж|снег|скитур|фрирайд/i;

/** Тур по лавинному рельефу: зимний или горнолыжный вид занятия либо слова в названии. */
export function isAvalancheTour(t: Pick<TourSite, 'activityType' | 'title'>): boolean {
  return MOUNTAIN_SNOW_RE.test(`${t.activityType ?? ''} ${t.title}`);
}

function sourceOf(a: DepartureAlertRow): WarningSource {
  const key = alertOrigin(a.external_id, a.source_url)?.key ?? '';
  if (key === 'kvert-acc') return 'kvert';
  return key.includes('mchs') ? 'mchs' : 'other';
}

const isKraiWide = (a: DepartureAlertRow): boolean => {
  const zones = new Set(a.affected_zones ?? []);
  return Object.keys(ZONE_NAMES).every((z) => zones.has(z));
};

/**
 * Красное — то, что касается самого тура: шкала вулкана и запрет у него,
 * закрытие, экстренное предупреждение по району тура, предупреждение высшего
 * уровня. Экстренное «по всему краю» — жёлтое, кроме лавинного у тура по
 * лавинному рельефу. Остальное по зоне — жёлтое, как на сайте.
 */
export function warningLevel(a: DepartureAlertRow, tour: Pick<TourSite, 'activityType' | 'title'>): WarningLevel {
  if (a.severity >= 3 || sourceOf(a) === 'kvert') return 'red';
  if (a.alert_type === 'volcanic_eruption' || a.volcano_name) return 'red';
  if (CLOSURE_TYPES.has(a.alert_type ?? '')) return 'red';
  const avalanche = a.alert_type === 'avalanche' || AVALANCHE_RE.test(a.title);
  if (avalanche) return a.severity >= 2 && isAvalancheTour(tour) ? 'red' : 'yellow';
  return URGENT_RE.test(a.title) && !isKraiWide(a) ? 'red' : 'yellow';
}

function territoryOf(a: DepartureAlertRow): string {
  if (a.volcano_name) return `вулкан ${a.volcano_name}`;
  if (a.affected_parks?.length) return a.affected_parks.join(', ');
  const zones = a.affected_zones ?? [];
  if (zones.length === 0) return 'рядом с местом тура';
  return isKraiWide(a) ? 'весь Камчатский край' : zones.map(zoneName).join(', ');
}

// ── Проверка выезда ──────────────────────────────────────────────────────────

export interface DepartureCheckDeps {
  sources?: SituationSources;
  site?: (tourId: number) => Promise<TourSite | null>;
  alerts?: (tourId: number) => Promise<DepartureAlertRow[]>;
  staleFeeds?: () => Promise<string[]>;
  now?: () => number;
}

const LOG = '[departure-warnings]';
const errWords = (err: unknown): string => {
  const code = (err as { code?: unknown })?.code;
  return typeof code === 'string' ? `SQLSTATE=${logText(code, 10)}` : logText(err instanceof Error ? err.message : err, 120);
};

/** Дни поездки от первого до последнего. */
export function tripDays(date: string, durationDays: number): string[] {
  return Array.from({ length: Math.max(1, Math.min(durationDays, 60)) }, (_, i) => shiftDate(date, i));
}

/**
 * Прочитанные источники тура: одно чтение на все проверяемые даты (календарь
 * выбора спрашивает месяц сразу). 'failed' — не прочиталось.
 */
interface TourReads {
  site: TourSite | null | 'failed';
  alerts: DepartureAlertRow[] | 'failed';
  stale: string[];
  officials: OfficialAlert[] | 'failed';
  forecast: ForecastResult | null;
}

/** Дата дальше горизонта прогноза: сводки прочитаны, а погоду ещё никто не считал. */
const NO_FORECAST_YET = 'прогноза погоды на эту дату ещё нет';

/** Сколько ждём прогноз: «Сегодня» и вебхук не висят на чужом сервисе — «не проверено» честнее. */
const FORECAST_WAIT_MS = 5_000;

function within(p: Promise<ForecastResult>, ms: number): Promise<ForecastResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<ForecastResult>((resolve) => { timer = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

async function readTour(tourId: number, deps: DepartureCheckDeps, src: SituationSources): Promise<TourReads> {
  const or = <T,>(p: Promise<T>, what: string): Promise<T | 'failed'> => p.catch((err: unknown) => {
    console.error(`${LOG} тур ${tourId}: ${what} не прочиталось:`, errWords(err));
    return 'failed' as const;
  });
  const [site, alerts, stale, officials] = await Promise.all([
    or((deps.site ?? loadTourSite)(tourId), 'место тура'),
    or((deps.alerts ?? loadDepartureAlerts)(tourId), 'предупреждения'),
    or((deps.staleFeeds ?? loadStaleFeeds)(), 'время сводок'),
    or(src.officials(), 'лента'),
  ]);
  let forecast: ForecastResult | null = null;
  if (site !== 'failed' && site && site.lat !== null && site.lng !== null) {
    forecast = await within(src.forecast(site.lat, site.lng), FORECAST_WAIT_MS)
      .catch((err: unknown): ForecastResult => ({ ok: false, reason: errWords(err) }));
  }
  return { site, alerts, stale: stale === 'failed' ? ['время последней сводки'] : stale, officials, forecast };
}

function judge(reads: TourReads, tourId: number, date: string, durationDays: number, nowMs: number): DepartureCheck {
  const days = tripDays(date, durationDays);
  const endDate = days[days.length - 1]!;
  const site = reads.site === 'failed' ? null : reads.site;
  const base = { partnerId: site?.operatorId ?? null, tourId, date, endDate, checkedAt: new Date(nowMs).toISOString() };
  if (!site) return { ...base, state: 'unchecked', warnings: [], unchecked: ['место тура'] };

  const unchecked: string[] = [...reads.stale];
  const byTitle = new Map<string, DepartureWarning>();

  if (reads.alerts === 'failed') {
    unchecked.push('предупреждения МЧС и KVERT');
  } else {
    for (const a of reads.alerts) {
      const text = (a.description ?? '').trim();
      const period = warningDays({ title: a.title, text, publishedAt: a.published_at, expiresAt: a.expires_at });
      if (period.to < date || period.from > endDate) continue;
      const w: DepartureWarning = {
        source: sourceOf(a), alertId: a.id, level: warningLevel(a, site), title: a.title.trim(), text,
        ...period, territory: territoryOf(a),
        sourceTitle: alertOrigin(a.external_id, a.source_url)?.label ?? UNKNOWN_ORIGIN_TEXT,
        sourceUrl: publicSourceUrl(a.source_url, null), publishedAt: a.published_at,
      };
      // Переизданное источником под новым номером — одно предупреждение.
      const key = w.title.replace(/\s+/g, ' ').toLowerCase();
      const was = byTitle.get(key);
      if (!was) byTitle.set(key, w);
      else {
        if (w.to > was.to) was.to = w.to;
        if (w.from < was.from) was.from = w.from;
        if (w.level === 'red') was.level = 'red';
      }
    }
  }

  if (!site.zone) unchecked.push('район тура не записан');
  if (reads.officials === 'failed') unchecked.push('общая лента предупреждений');
  else if (days.some((d) => unplacedAlertsOn(reads.officials as OfficialAlert[], d).length > 0)) {
    unchecked.push('есть предупреждение, у которого не установлено место');
  }

  const f = reads.forecast;
  const today = kamchatkaDate(new Date(nowMs));
  const horizon = shiftDate(today, SITUATION_FORECAST_DAYS - 1);
  if (!f) unchecked.push('погода: у тура не записаны координаты');
  else if (!f.ok) unchecked.push('прогноз погоды не прочитался');
  else {
    if (f.staleSince) unchecked.push('прогноз погоды устарел');
    if (endDate > horizon) unchecked.push(NO_FORECAST_YET);
    for (const day of days.filter((d) => d <= horizon)) {
      const v = judgeForecastDay(f, day);
      if (v.kind === 'unknown') unchecked.push('прогноз погоды неполный');
      if (v.kind !== 'hazard') continue;
      byTitle.set(`forecast:${day}`, {
        source: 'weather', alertId: `forecast:${day}`, level: 'yellow',
        title: `Опасная погода по прогнозу: ${v.labels.join(', ')}`, text: '',
        from: day, to: day, territory: 'место тура',
        sourceTitle: 'прогноз Open-Meteo по координатам тура', sourceUrl: 'https://open-meteo.com/',
        publishedAt: f.fetchedAt ?? null,
      });
    }
  }

  const warnings = [...byTitle.values()]
    .sort((a, b) => Number(b.level === 'red') - Number(a.level === 'red') || a.from.localeCompare(b.from) || a.title.localeCompare(b.title, 'ru'));
  const uniq = [...new Set(unchecked)];
  return { ...base, state: warnings.length > 0 ? 'warning' : uniq.length > 0 ? 'unchecked' : 'clear', warnings, unchecked: uniq };
}

/** Обстановка одного тура на несколько дат выезда. Не бросает: отказ источника — «не проверено». */
export async function checkTourDepartures(
  tourId: number, dates: readonly string[], durationDays: number, deps: DepartureCheckDeps = {},
): Promise<Map<string, DepartureCheck>> {
  const nowMs = (deps.now ?? Date.now)();
  const reads = await readTour(tourId, deps, deps.sources ?? liveSources());
  return new Map(dates.map((d) => [d, judge(reads, tourId, d, durationDays, nowMs)]));
}

export async function checkDeparture(
  tourId: number, date: string, durationDays: number, deps: DepartureCheckDeps = {},
): Promise<DepartureCheck> {
  return (await checkTourDepartures(tourId, [date], durationDays, deps)).get(date)!;
}

// ── Слова ────────────────────────────────────────────────────────────────────

const dm = (iso: string): { d: number; m: string } => ({ d: Number(iso.slice(8, 10)), m: MONTHS[Number(iso.slice(5, 7)) - 1]! });

/** «2–4 января», «30 декабря – 2 января», «2 января». */
export function daysWords(from: string, to: string): string {
  const a = dm(from);
  const b = dm(to);
  if (from === to) return `${a.d} ${a.m}`;
  return a.m === b.m ? `${a.d}–${b.d} ${a.m}` : `${a.d} ${a.m} – ${b.d} ${b.m}`;
}

/** Явление из скобок заголовка: «(сильный ветер)». */
const hazardOf = (title: string): string | null => /\(([^()]{3,160})\)\s*\.?$/.exec(title.trim())?.[1]?.trim() ?? null;

/** Название для карточки: «Экстренное предупреждение МЧС на 2–4 января»; остальные — словами источника. */
export function warningTitle(w: DepartureWarning): string {
  if (w.source === 'mchs' && URGENT_RE.test(w.title)) return `Экстренное предупреждение МЧС на ${daysWords(w.from, w.to)}`;
  return w.title.replace(/[.\s]+$/, '');
}

/** Текст под названием: явление и слова источника. */
export function warningText(w: DepartureWarning, max = 400): string {
  const hazard = warningTitle(w) === w.title.replace(/[.\s]+$/, '') ? null : hazardOf(w.title);
  const body = w.text.replace(/\s+/g, ' ').trim();
  const t = [hazard ? `${hazard.charAt(0).toUpperCase()}${hazard.slice(1)}.` : '', body].filter(Boolean).join(' ');
  if (t.length <= max) return t;
  const cut = t.lastIndexOf(' ', max);
  return `${t.slice(0, cut > max / 2 ? cut : max).replace(/[\s,.;:—-]+$/, '')}…`;
}

/** Причина одной фразой для партнёра и туриста: «экстренное предупреждение МЧС на 2–4 января (сильный ветер)». */
export function warningReason(w: DepartureWarning): string {
  const t = warningTitle(w);
  const hazard = t === w.title.replace(/[.\s]+$/, '') ? null : hazardOf(w.title);
  const lower = /^[А-ЯЁ][а-яё]/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t;
  return `${lower}${hazard ? ` (${hazard})` : ''}`.slice(0, 400);
}

/** «1 января, 20:00 по Камчатке». */
export function stampWords(iso: string): string {
  const day = kamchatkaDate(new Date(iso));
  const minutes = Math.floor((Date.parse(iso) - kamchatkaDayStart(day).getTime()) / 60_000);
  return `${dm(day).d} ${dm(day).m}, ${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)} по Камчатке`;
}

/** «Источник: … · сводка Ведара от 1 января, 20:00 по Камчатке.» */
export const warningSourceLine = (w: DepartureWarning, checkedAt: string): string =>
  `Источник: ${w.sourceTitle} · сводка Ведара от ${stampWords(checkedAt)}.`;

export const UNREAD_SITUATION = 'Обстановка не прочиталась, это не „спокойно“.';

/** Строка обстановки у выезда без предупреждений и приписка о неполной проверке. */
export function situationWords(c: DepartureCheck): string {
  const holes = c.unchecked.length > 0 ? ` Не проверено: ${c.unchecked.join('; ')}.` : '';
  if (c.state === 'warning') return c.unchecked.length > 0 ? `Проверка неполная.${holes}` : '';
  // Прочитано всё, что есть: «не прочиталась» тут неправда, «спокойно» — тоже.
  if (c.state === 'unchecked' && c.unchecked.every((x) => x === NO_FORECAST_YET)) {
    return 'Предупреждений МЧС и KVERT на эти дни пока нет, прогноза погоды на эту дату ещё нет.';
  }
  if (c.state === 'unchecked') return `${UNREAD_SITUATION}${holes}`;
  return `Предупреждений МЧС и KVERT и опасной погоды на эти дни нет. Проверено ${stampWords(c.checkedAt)}.`;
}
