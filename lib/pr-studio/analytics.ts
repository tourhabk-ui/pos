/**
 * Вкладка «Аналитика» PR-студии: чтение и сборка. Счёт — analytics-calc.ts.
 *
 * Каждый блок читается сам по себе: сбой одного назван в нём словами и других
 * не роняет (§4.0). Сутки — камчатские. Просмотров и реакций на самих площадках
 * в базе нет, поэтому их нет и здесь.
 *
 * Хост сайта, с которого пришли, в page_views не хранится отдельной колонкой:
 * его берём из referrer тем же правилом, что журнал визитов — только имя хоста,
 * без пути и параметров.
 */
import { pool } from '@/lib/db-pool';
import { OWN_REFERRER_HOSTS } from '@/lib/analytics/bot-detect';
import { kamchatkaDayBounds, kamchatkaDayStart, shiftDate } from '@/lib/analytics/kamchatka-day';
import { TARGET_STEP_KINDS } from '@/lib/analytics/target-step';
import { referrerHost } from '@/lib/analytics/referrer-host';
import {
  aiPart, crawlersPart, keyOwners, platformRows, publicationsPart, referrerPlatform, referrersPart, stepRows, topPublications, visitPlatform, visitsPart,
  type AiFact, type AiPart, type CrawlerFact, type CrawlersPart, type Periods, type PlatformRow, type PublicationsPart,
  type ReferrerFact, type ReferrersPart, type StepFact, type StepRow, type TopPublication, type VisitFact, type VisitsPart,
} from './analytics-calc';
import { analyticsPlatform, analyticsPlatformLabel } from './platforms';
import { block, loadPublications, type Block } from './registry';
import { platformSlots, visitSlots } from './series';
import { utmKey, type UtmVisitKey } from './utm-sets';
import { UTM_VISITS_CTE } from './utm-visits';

export const ANALYTICS_DAYS = [7, 30, 90] as const;
export type AnalyticsDays = (typeof ANALYTICS_DAYS)[number];
/** Сколько строк показывают «топы»; сколько всего — говорит total. */
const TOP = 10;

export interface Top<T> {
  rows: T[];
  total: number;
}

export interface Analytics {
  /** Длина текущего периода в камчатских сутках. */
  days: number;
  platform: string | null;
  periods: Periods;
  /** Площадки фильтра: реестр и источники переходов; пусто, если ничего не прочиталось. */
  platforms: Array<{ code: string; label: string | null }>;
  /** Площадки со своим цветом на графике публикаций. */
  slots: string[];
  /** Площадки со своим цветом на графике UTM-переходов. */
  visitSlots: string[];
  /** Площадки со своим цветом на графике переходов без меток. */
  referrerSlots: string[];
  publications: Block<PublicationsPart>;
  /**
   * linkRead false — реестр не прочитался, и связь перехода с публикацией
   * неизвестна. Площадка при этом всё равно берётся из источника меток.
   */
  visits: Block<Omit<VisitsPart, 'pages' | 'unlinked'> & { pages: Top<VisitsPart['pages'][number]>; unlinked: Top<VisitsPart['unlinked'][number]>; linkRead: boolean; since: string | null }>;
  table: Block<PlatformRow[]>;
  top: Block<Top<TopPublication>>;
  steps: Block<StepRow[]>;
  referrers: Block<ReferrersPart & { since: string | null }>;
  ai: Block<AiPart>;
  crawlers: Block<CrawlersPart & { since: string | null }>;
}

interface TagRow { utm_source: string; utm_medium: string | null; utm_campaign: string | null }
const tagged = (r: TagRow): UtmVisitKey => {
  const set = { source: r.utm_source, medium: r.utm_medium, campaign: r.utm_campaign };
  return { ...set, key: utmKey(set) };
};
const DAY = `to_char(first_at AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD')`;
const TAGS = 'utm_source, utm_medium, utm_campaign';

async function loadVisits(from: string, to: string): Promise<VisitFact[]> {
  const { rows } = await pool.query<TagRow & { day: string; landing: string; visits: number }>(
    `${UTM_VISITS_CTE} SELECT ${DAY} AS day, ${TAGS}, landing, COUNT(*)::int AS visits FROM v GROUP BY 1, 2, 3, 4, 5`, [from, to]);
  return rows.map((r) => ({ ...tagged(r), day: r.day, landing: r.landing || '/', visits: r.visits }));
}

/** Визит с одним шагом дважды — один визит: шаги визита сначала разбираются без повторов. */
async function loadSteps(from: string, to: string): Promise<StepFact[]> {
  const { rows } = await pool.query<TagRow & { day: string; step: string; visits: number }>(
    `${UTM_VISITS_CTE},
     s AS (SELECT DISTINCT visit, first_at, ${TAGS}, unnest(string_to_array(steps, '+')) AS step FROM v WHERE steps IS NOT NULL)
     SELECT ${DAY} AS day, ${TAGS}, step, COUNT(*)::int AS visits FROM s GROUP BY 1, 2, 3, 4, 5`, [from, to]);
  return rows.map((r) => ({ ...tagged(r), day: r.day, step: r.step, visits: r.visits }));
}

/** День первого записанного перехода с метками: раньше него сравнивать не с чем. */
async function utmSince(): Promise<string | null> {
  const { rows } = await pool.query<{ day: string | null }>(
    `SELECT to_char(MIN(created_at) AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD') AS day
       FROM page_views WHERE utm_source IS NOT NULL AND is_bot IS NOT TRUE AND is_self IS NOT TRUE`);
  return rows[0]?.day ?? null;
}

function ownHost(host: string): boolean {
  return OWN_REFERRER_HOSTS.some((own) => host === own || host.endsWith(`.${own}`));
}

/**
 * Визиты без меток. Сессия, у которой хоть один просмотр с utm_source, сюда
 * не входит: иначе один визит попал бы и в метки, и в реферер.
 * Внутренний переход с своего сайта отбрасывается.
 */
async function loadReferrers(from: string, to: string): Promise<{ facts: ReferrerFact[]; since: string | null }> {
  const { rows } = await pool.query<{ day: string; referrer: string | null; visits: number }>(
    `WITH human AS (
       SELECT COALESCE(session_id, id::text) AS visit, created_at, id, referrer, utm_source
         FROM page_views
        WHERE is_bot IS NOT TRUE AND is_self IS NOT TRUE
          AND created_at >= $1::timestamptz AND created_at < $2::timestamptz
     ),
     tagged AS (SELECT DISTINCT visit FROM human WHERE utm_source IS NOT NULL),
     firsts AS (
       SELECT DISTINCT ON (visit) visit, created_at AS first_at, referrer
         FROM human
        WHERE visit NOT IN (SELECT visit FROM tagged)
        ORDER BY visit, created_at, id
     )
     SELECT to_char(first_at AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD') AS day, referrer, COUNT(*)::int AS visits
       FROM firsts GROUP BY 1, 2`, [from, to]);
  const grouped = new Map<string, ReferrerFact>();
  for (const r of rows) {
    const host = referrerHost(r.referrer);
    if (host && ownHost(host)) continue;
    const key = `${r.day}\u0000${host ?? ''}`;
    const have = grouped.get(key) ?? { day: r.day, host, visits: 0 };
    have.visits += r.visits;
    grouped.set(key, have);
  }
  const since = (await pool.query<{ day: string | null }>(
    `SELECT to_char(MIN(created_at) AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD') AS day
       FROM page_views WHERE is_bot IS NOT TRUE AND is_self IS NOT TRUE`)).rows[0]?.day ?? null;
  return { facts: [...grouped.values()], since };
}

async function loadAi(from: string, periods: Periods): Promise<AiPart> {
  const { rows } = await pool.query<{ day: string; engine: string; answers: number; link: number; domain: number; web: boolean | null }>(
    `SELECT to_char(measured_on, 'YYYY-MM-DD') AS day, engine, answers_total AS answers, cited_link AS link, cited_domain AS domain, web_search AS web
       FROM seo_geo_measurements
      WHERE kind = 'ai' AND status = 'measured' AND measured_on >= $1::date
        AND answers_total IS NOT NULL AND cited_link IS NOT NULL AND cited_domain IS NOT NULL`, [from]);
  const last = await pool.query<{ day: string | null }>(
    `SELECT to_char(MAX(measured_on), 'YYYY-MM-DD') AS day FROM seo_geo_measurements WHERE kind = 'ai' AND status = 'measured'`);
  return aiPart(rows satisfies AiFact[], periods, last.rows[0]?.day ?? null);
}

async function loadCrawlers(from: string, periods: Periods): Promise<CrawlersPart & { since: string | null }> {
  const { rows } = await pool.query<CrawlerFact>(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, ua_family AS family, SUM(hits)::int AS hits,
            COALESCE(SUM(hits) FILTER (WHERE status_code = 404), 0)::int AS missing
       FROM ai_crawler_hits_daily WHERE day >= $1::date GROUP BY 1, 2`, [from]);
  const since = (await pool.query<{ day: string | null }>(`SELECT to_char(MIN(day), 'YYYY-MM-DD') AS day FROM ai_crawler_hits_daily`)).rows[0]?.day ?? null;
  return { ...crawlersPart(rows, periods, since !== null && since <= from), since };
}

function periodsFor(today: string, days: number): Periods {
  const range = (end: string) => Array.from({ length: days }, (_, i) => shiftDate(end, i - days + 1));
  return { current: range(today), previous: range(shiftDate(today, -days)) };
}

const top = <T>(rows: T[]): Top<T> => ({ rows: rows.slice(0, TOP), total: rows.length });
const both = <A, B, C>(a: Block<A>, b: Block<B>, make: (a: A, b: B) => C): Block<C> => (a.ok && b.ok ? { ok: true, data: make(a.data, b.data) } : { ok: false });

function filterPlatforms(
  all: ReadonlyArray<{ platform: string; platformLabel: string | null }>,
  visits: readonly VisitFact[],
  referrers: readonly ReferrerFact[],
): Array<{ code: string; label: string | null }> {
  const map = new Map<string, string | null>();
  for (const p of all) if (!map.has(p.platform)) map.set(p.platform, analyticsPlatformLabel(p.platform, p.platformLabel));
  for (const f of visits) {
    const code = analyticsPlatform(f.source);
    if (code && !map.has(code)) map.set(code, analyticsPlatformLabel(code));
  }
  for (const r of referrers) {
    if (!r.host) continue;
    const code = referrerPlatform(r.host);
    if (code !== 'direct' && !map.has(code)) map.set(code, analyticsPlatformLabel(code));
  }
  return [...map].map(([code, label]) => ({ code, label }));
}

function daysInclusive(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = shiftDate(d, 1)) out.push(d);
  return out;
}

function periodsForRange(date1: string, date2: string): Periods {
  const current = daysInclusive(date1, date2);
  const previousEnd = shiftDate(date1, -1);
  return { current, previous: daysInclusive(shiftDate(previousEnd, 1 - current.length), previousEnd) };
}

async function loadAnalyticsForPeriods(
  days: number,
  platform: string | null,
  periods: Periods,
  rangeEnd: Date,
): Promise<Analytics> {
  const from = periods.previous[0];
  const range = [kamchatkaDayStart(from).toISOString(), rangeEnd.toISOString()] as const;

  const [publications, visits, steps, referrers, ai, crawlers] = await Promise.all([
    block('публикации для аналитики', loadPublications),
    block('переходы для аналитики', async () => ({ facts: await loadVisits(...range), since: await utmSince() })),
    block('целевые шаги для аналитики', async () => ({ facts: await loadSteps(...range), since: await utmSince() })),
    block('переходы без меток для аналитики', () => loadReferrers(...range)),
    block('замеры ИИ для аналитики', () => loadAi(from, periods)),
    block('обход ИИ-роботами для аналитики', () => loadCrawlers(from, periods)),
  ]);

  const all = publications.ok ? publications.data : [];
  const facts = visits.ok ? visits.data.facts : [];
  const keys = [...new Map([...facts, ...(steps.ok ? steps.data.facts : [])].map((f) => [f.key, f])).values()];
  const owners = keyOwners(keys, all);
  const hasPrevious = (since: string | null) => since !== null && since <= from;
  const refFacts = referrers.ok ? referrers.data.facts : [];
  const platforms = filterPlatforms(all, facts, refFacts);
  const table = visits.ok || publications.ok
    ? { ok: true as const, data: platformRows(all, visits.ok ? facts : null, owners, periods, platform, publications.ok) }
    : { ok: false as const };
  const visitSlotRows = table.ok
    ? table.data.filter((r) => (r.visits ?? 0) > 0).map((r) => ({ platform: r.platform, visits: r.visits ?? 0 }))
    : facts.map((f) => ({ platform: visitPlatform(f, owners), visits: f.visits }));
  const referrerSlotRows = referrers.ok
    ? referrersPart(referrers.data.facts, periods, null, false).hosts.map((h) => ({ platform: h.platform, visits: h.visits }))
    : [];

  return {
    days, platform, periods, platforms,
    slots: platformSlots(all),
    visitSlots: visitSlots(visitSlotRows),
    referrerSlots: visitSlots(referrerSlotRows),
    publications: publications.ok ? { ok: true, data: publicationsPart(all, periods, platform) } : publications,
    visits: visits.ok ? (() => {
      const part = visitsPart(facts, owners, periods, platform, hasPrevious(visits.data.since));
      return { ok: true as const, data: { ...part, pages: top(part.pages), unlinked: top(part.unlinked), linkRead: publications.ok, since: visits.data.since } };
    })() : { ok: false },
    table,
    top: both(publications, visits, (p, v) => top(topPublications(p, v.facts, periods, platform))),
    steps: steps.ok ? { ok: true, data: stepRows(TARGET_STEP_KINDS, steps.data.facts, owners, periods, platform, hasPrevious(steps.data.since)) } : { ok: false },
    referrers: referrers.ok ? { ok: true, data: { ...referrersPart(referrers.data.facts, periods, platform, hasPrevious(referrers.data.since)), since: referrers.data.since } } : { ok: false },
    ai,
    crawlers,
  };
}

export async function loadAnalytics(days: AnalyticsDays, platform: string | null, now: Date = new Date()): Promise<Analytics> {
  const { day: today, end } = kamchatkaDayBounds(now);
  return loadAnalyticsForPeriods(days, platform, periodsFor(today, days), end);
}

/** Та же сводка, что вкладка «Аналитика», за произвольный камчатский отрезок date1…date2 включительно. */
export async function loadAnalyticsRange(date1: string, date2: string, platform: string | null): Promise<Analytics> {
  const periods = periodsForRange(date1, date2);
  return loadAnalyticsForPeriods(periods.current.length, platform, periods, kamchatkaDayStart(shiftDate(date2, 1)));
}
