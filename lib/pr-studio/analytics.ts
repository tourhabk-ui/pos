/**
 * Вкладка «Аналитика» PR-студии: чтение и сборка. Счёт — analytics-calc.ts.
 *
 * Каждый блок читается сам по себе: сбой одного назван в нём словами и других
 * не роняет (§4.0). Сутки — камчатские. Просмотров и реакций на самих площадках
 * в базе нет, поэтому их нет и здесь.
 */
import { pool } from '@/lib/db-pool';
import { kamchatkaDayBounds, kamchatkaDayStart, shiftDate } from '@/lib/analytics/kamchatka-day';
import { TARGET_STEP_KINDS } from '@/lib/analytics/target-step';
import {
  aiPart, crawlersPart, keyOwners, platformRows, publicationsPart, stepRows, topPublications, visitsPart,
  type AiFact, type AiPart, type CrawlerFact, type CrawlersPart, type Periods, type PlatformRow, type PublicationsPart,
  type StepFact, type StepRow, type TopPublication, type VisitFact, type VisitsPart,
} from './analytics-calc';
import { block, loadPublications, type Block } from './registry';
import { platformSlots } from './series';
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
  days: AnalyticsDays;
  platform: string | null;
  periods: Periods;
  /** Площадки реестра для фильтра; пусто, если реестр не прочитался. */
  platforms: Array<{ code: string; label: string | null }>;
  /** Площадки со своим цветом на графиках. */
  slots: string[];
  publications: Block<PublicationsPart>;
  /**
   * linkRead false — реестр не прочитался, и переходы не с чем связать: все
   * показаны без площадки, а не «не связанными».
   */
  visits: Block<Omit<VisitsPart, 'pages' | 'unlinked'> & { pages: Top<VisitsPart['pages'][number]>; unlinked: Top<VisitsPart['unlinked'][number]>; linkRead: boolean; since: string | null }>;
  table: Block<PlatformRow[]>;
  top: Block<Top<TopPublication>>;
  steps: Block<StepRow[]>;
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

export async function loadAnalytics(days: AnalyticsDays, platform: string | null, now: Date = new Date()): Promise<Analytics> {
  const { day: today, end } = kamchatkaDayBounds(now);
  const periods = periodsFor(today, days);
  const from = periods.previous[0];
  const range = [kamchatkaDayStart(from).toISOString(), end.toISOString()] as const;

  const [publications, visits, steps, ai, crawlers] = await Promise.all([
    block('публикации для аналитики', loadPublications),
    block('переходы для аналитики', async () => ({ facts: await loadVisits(...range), since: await utmSince() })),
    block('целевые шаги для аналитики', async () => ({ facts: await loadSteps(...range), since: await utmSince() })),
    block('замеры ИИ для аналитики', () => loadAi(from, periods)),
    block('обход ИИ-роботами для аналитики', () => loadCrawlers(from, periods)),
  ]);

  const all = publications.ok ? publications.data : [];
  const facts = visits.ok ? visits.data.facts : [];
  const keys = [...new Map([...facts, ...(steps.ok ? steps.data.facts : [])].map((f) => [f.key, f])).values()];
  const owners = keyOwners(keys, all);
  const hasPrevious = (since: string | null) => since !== null && since <= from;
  // Реестр не прочитался — площадку переходу не назвать, и отобрать по ней нельзя.
  const scope = publications.ok ? platform : null;
  const unscoped = platform !== null && !publications.ok;

  return {
    days, platform, periods,
    platforms: [...new Set(all.map((p) => p.platform))].map((code) => ({ code, label: all.find((p) => p.platform === code && p.platformLabel)?.platformLabel ?? null })),
    slots: platformSlots(all),
    publications: publications.ok ? { ok: true, data: publicationsPart(all, periods, platform) } : publications,
    visits: visits.ok && !unscoped ? (() => {
      const part = visitsPart(facts, owners, periods, scope, hasPrevious(visits.data.since));
      return { ok: true as const, data: { ...part, pages: top(part.pages), unlinked: top(part.unlinked), linkRead: publications.ok, since: visits.data.since } };
    })() : { ok: false },
    table: publications.ok ? { ok: true, data: platformRows(all, visits.ok ? facts : null, owners, periods, platform) } : { ok: false },
    top: both(publications, visits, (p, v) => top(topPublications(p, v.facts, periods, platform))),
    steps: steps.ok && !unscoped ? { ok: true, data: stepRows(TARGET_STEP_KINDS, steps.data.facts, owners, periods, scope, hasPrevious(steps.data.since)) } : { ok: false },
    ai,
    crawlers,
  };
}
