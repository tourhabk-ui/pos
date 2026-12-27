/**
 * PR-студия: реестр публикаций — чтение с переходами по UTM.
 * Загрузка списка — registry-import.ts, аналитика — analytics.ts.
 *
 * «Цитирует ИИ» по отдельной публикации показать нечем: замеры ИИ-поиска
 * считают ссылки на сайт в целом (seo_geo_measurements). Поэтому реестр отдаёт
 * одну строку о последнем замере, а не выдуманное число в каждой строке (§4.0).
 */
import { pool } from '@/lib/db-pool';
import { kamchatkaDayBounds, kamchatkaDayStart, shiftDate } from '@/lib/analytics/kamchatka-day';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { keyOwners } from './analytics-calc';
import { UNLINKED_SERIES } from './series';
import { matchedKeys, type UtmSet } from './utm-sets';
import { loadUtmDays, visitKeys } from './utm-visits';

export type Block<T> = { ok: true; data: T } | { ok: false };

/** За сколько камчатских суток, считая сегодня, реестр показывает переходы. */
export const UTM_WINDOW_DAYS = 90;

export interface Publication {
  id: number;
  /** null — заголовок в списке не записан. */
  title: string | null;
  platform: string;
  /** Как площадка названа в списке. */
  platformLabel: string | null;
  status: string;
  /** День по Камчатке, YYYY-MM-DD. У неопубликованной — план выхода или день подачи. */
  date: string | null;
  url: string | null;
  utmSets: UtmSet[];
}

export interface RegistryRow extends Publication {
  /**
   * Сочетания меток визитов, которые относятся к публикации (ключи Registry.visits).
   * null — меток у публикации нет или переходы не прочитались (см. utmRead).
   */
  utmKeys: string[] | null;
}

/** Визиты с одним сочетанием меток по дням. */
export interface RegistryVisits {
  key: string;
  /** Чьи метки: код площадки или SHARED_SERIES — то же правило, что в аналитике. */
  owner: string;
  days: Array<{ day: string; visits: number }>;
}

export interface AiCitation {
  measuredOn: string;
  answersTotal: number;
  citedLink: number;
  citedDomain: number;
  engines: string[];
}

export interface Registry {
  rows: Block<RegistryRow[]>;
  /** Прочитались ли переходы; false — экран пишет «не прочитано», а не ноль. */
  utmRead: boolean;
  /** Только сочетания, которые относятся хотя бы к одной публикации. Каждое — один раз. */
  visits: RegistryVisits[];
  utmWindowDays: number;
  /** Сегодня по Камчатке: последний день графика и окна переходов. */
  today: string;
  /** Последний состоявшийся замер ИИ-поиска; data null — замеров ещё не было. */
  aiCitation: Block<AiCitation | null>;
}

// Без LIMIT: реестр пополняет человек, а счёт по группам обязан видеть все записи.
const PUBLICATIONS_SQL = `
  SELECT id::text AS id, title, platform, platform_label, status, url, utm_sets,
         to_char(COALESCE(published_at, planned_at) AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD') AS day
    FROM pr_publications
   ORDER BY COALESCE(published_at, planned_at) DESC NULLS LAST, id DESC`;

const AI_SQL = `
  SELECT to_char(measured_on, 'YYYY-MM-DD') AS measured_on, engine, answers_total, cited_link, cited_domain
    FROM seo_geo_measurements
   WHERE kind = 'ai' AND status = 'measured' AND answers_total IS NOT NULL
     AND measured_on = (SELECT MAX(measured_on) FROM seo_geo_measurements
                         WHERE kind = 'ai' AND status = 'measured' AND answers_total IS NOT NULL)
   ORDER BY engine`;

export async function loadPublications(): Promise<Publication[]> {
  const { rows } = await pool.query<{
    id: string; title: string | null; platform: string; platform_label: string | null; status: string; url: string | null; utm_sets: UtmSet[]; day: string | null;
  }>(PUBLICATIONS_SQL);
  return rows.map((r) => ({
    id: Number(r.id), title: r.title, platform: r.platform, platformLabel: r.platform_label, status: r.status, date: r.day, url: r.url, utmSets: r.utm_sets,
  }));
}

export async function block<T>(name: string, load: () => Promise<T>): Promise<Block<T>> {
  try {
    return { ok: true, data: await load() };
  } catch (err) {
    logSwallowedFailure('pr-studio/registry', name, err);
    return { ok: false };
  }
}

async function lastAiCitation(): Promise<AiCitation | null> {
  const r = await pool.query<{ measured_on: string; engine: string; answers_total: number; cited_link: number | null; cited_domain: number | null }>(AI_SQL);
  if (r.rows.length === 0) return null;
  return {
    measuredOn: r.rows[0].measured_on,
    answersTotal: r.rows.reduce((n, x) => n + Number(x.answers_total), 0),
    citedLink: r.rows.reduce((n, x) => n + Number(x.cited_link ?? 0), 0),
    citedDomain: r.rows.reduce((n, x) => n + Number(x.cited_domain ?? 0), 0),
    engines: r.rows.map((x) => x.engine),
  };
}

export async function loadRegistry(now: Date = new Date(), windowDays: number = UTM_WINDOW_DAYS): Promise<Registry> {
  const { day: today, end } = kamchatkaDayBounds(now);
  const [rows, utm, aiCitation] = await Promise.all([
    block('реестр публикаций', loadPublications),
    block('переходы по UTM', () => loadUtmDays(kamchatkaDayStart(shiftDate(today, 1 - windowDays)), end)),
    block('замер ИИ-поиска', lastAiCitation),
  ]);
  const days = utm.ok ? utm.data : [];
  const keys = visitKeys(days);
  const withKeys: Block<RegistryRow[]> = rows.ok
    ? { ok: true, data: rows.data.map((r) => ({ ...r, utmKeys: r.utmSets.length > 0 && utm.ok ? matchedKeys(keys, r.utmSets, r.platform) : null })) }
    : rows;
  const owners = keyOwners(keys, rows.ok ? rows.data : []);
  const used = new Set(withKeys.ok ? withKeys.data.flatMap((r) => r.utmKeys ?? []) : []);
  return {
    rows: withKeys,
    utmRead: utm.ok,
    visits: [...used].map((key) => ({ key, owner: owners.get(key) ?? UNLINKED_SERIES, days: days.filter((d) => d.key === key).map(({ day, visits }) => ({ day, visits })) })),
    utmWindowDays: windowDays,
    today,
    aiCitation,
  };
}
