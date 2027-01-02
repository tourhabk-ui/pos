/**
 * Запись и список публикаций для PR-агента: JSON вместо загрузки .md.
 * Нормализация площадки и меток — та же, что у разбора списка; запись —
 * applyImportedRecords (пустые поля заполняются, ручные правки целы).
 */
import { pool } from '@/lib/db-pool';
import { isRealDate } from '@/lib/analytics/kamchatka-day';
import { pageViewUtm } from '@/lib/analytics/utm';
import { platformCode } from './platforms';
import { dateFromUrl, PUBLICATION_STATUSES, publicationSourceKey, type ImportedPublication, type PrPublicationStatus } from './publications-import';
import { uniqueSets, utmSetsIn, type UtmSet } from './utm-sets';

export const AGENT_BODY_MAX = 64 * 1024;
export const AGENT_RECORDS_MAX = 50;
export const AGENT_LIST_MAX = 500;
export const AGENT_ANALYTICS_DAYS_MAX = 90;

export interface AgentPublicationInput {
  date?: string | null;
  platform: string;
  title?: string | null;
  url: string;
  utm_url?: string | null;
  utm_source?: string | null;
  utm_medium?: string | null;
  utm_campaign?: string | null;
  target_url?: string | null;
  status?: PrPublicationStatus;
}

/** Какие поля агент прислал: пропущенное на повторе не затирает записанное. */
export interface AgentProvided {
  title: boolean;
  status: boolean;
  date: boolean;
  canonicalUrl: boolean;
  utmSets: boolean;
}

export type AgentImportedPublication = ImportedPublication & { provided: AgentProvided };

export interface AgentPublicationRow {
  id: number;
  title: string | null;
  platform: string;
  platformLabel: string | null;
  status: string;
  date: string | null;
  url: string | null;
  canonicalUrl: string | null;
  utmSets: UtmSet[];
}

function httpUrl(raw: string): string | null {
  const s = raw.trim();
  if (!URL.canParse(s)) return null;
  const u = new URL(s);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  return s;
}

function utmFromParams(input: AgentPublicationInput): UtmSet | null {
  const source = pageViewUtm(input.utm_source);
  const medium = pageViewUtm(input.utm_medium);
  const campaign = pageViewUtm(input.utm_campaign);
  if (source === null && campaign === null) return null;
  return { source, medium, campaign };
}

/** JSON агента → запись того же вида, что даёт разбор publications-list.md. */
export function recordFromAgent(input: AgentPublicationInput, line: number): AgentImportedPublication | { error: string } {
  const url = httpUrl(input.url);
  if (!url) return { error: `Строка ${line}: нужен адрес публикации http(s)` };
  const platformLabel = input.platform.trim();
  if (!platformLabel) return { error: `Строка ${line}: площадка не названа` };
  if (input.date && !isRealDate(input.date)) return { error: `Строка ${line}: дата — YYYY-MM-DD` };
  const status = input.status ?? 'published';
  if (!(PUBLICATION_STATUSES as readonly string[]).includes(status)) {
    return { error: `Строка ${line}: неизвестный статус` };
  }
  const target = input.target_url ? httpUrl(input.target_url) : null;
  if (input.target_url && !target) return { error: `Строка ${line}: целевая страница — адрес http(s)` };
  const utmUrl = input.utm_url ? httpUrl(input.utm_url) : null;
  if (input.utm_url && !utmUrl) return { error: `Строка ${line}: UTM-ссылка — адрес http(s)` };

  const fromLinks = uniqueSets([
    ...(utmUrl ? utmSetsIn(utmUrl) : []),
    ...(target ? utmSetsIn(target) : []),
  ]);
  const fromParams = utmFromParams(input);
  const utmSets = uniqueSets([...fromLinks, ...(fromParams ? [fromParams] : [])]);
  const title = input.title?.trim() ? input.title.trim() : null;

  return {
    sourceKey: publicationSourceKey(url),
    title,
    platform: platformCode(platformLabel, url),
    platformLabel,
    status,
    // Дату не прислали — берётся из адреса, если он её называет.
    publishedDate: input.date || (status === 'published' ? dateFromUrl(url) : null),
    url,
    extraUrls: [],
    canonicalUrl: target ?? (utmUrl && /vedarai\.ru/i.test(utmUrl) ? utmUrl.split('?')[0] : null),
    utmSets,
    notes: `agent:${url}`.slice(0, 2000),
    section: 'agent',
    line,
    provided: {
      title: input.title !== undefined,
      status: input.status !== undefined,
      // null — «не знаю», а не «сотри»: записанную дату он не трогает.
      date: typeof input.date === 'string' && input.date !== '',
      canonicalUrl: input.target_url !== undefined || input.utm_url !== undefined,
      utmSets: Boolean(input.utm_url || input.target_url || input.utm_source || input.utm_medium || input.utm_campaign),
    },
  };
}

export function recordsFromAgent(items: readonly AgentPublicationInput[]): { records: AgentImportedPublication[] } | { error: string } {
  if (items.length === 0) return { error: 'Нет ни одной публикации' };
  if (items.length > AGENT_RECORDS_MAX) return { error: `За один запрос — не больше ${AGENT_RECORDS_MAX} публикаций` };
  const records: AgentImportedPublication[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < items.length; i += 1) {
    const rec = recordFromAgent(items[i], i + 1);
    if ('error' in rec) return rec;
    if (seen.has(rec.sourceKey)) return { error: `Строка ${i + 1}: этот адрес уже есть в запросе` };
    seen.add(rec.sourceKey);
    records.push(rec);
  }
  return { records };
}

const LIST_SQL = `
  SELECT id::text AS id, title, platform, platform_label, status, url, canonical_url, utm_sets,
         to_char(COALESCE(published_at, planned_at) AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD') AS day
    FROM pr_publications
   WHERE ($1::text IS NULL OR platform = $1)
     AND ($2::date IS NULL OR (COALESCE(published_at, planned_at) AT TIME ZONE 'Asia/Kamchatka')::date >= $2::date)
     AND ($3::date IS NULL OR (COALESCE(published_at, planned_at) AT TIME ZONE 'Asia/Kamchatka')::date <= $3::date)
   ORDER BY COALESCE(published_at, planned_at) DESC NULLS LAST, id DESC
   LIMIT $4 OFFSET $5`;

export interface AgentPublicationPage {
  publications: AgentPublicationRow[];
  /** Есть записи дальше этой страницы. */
  truncated: boolean;
  /** С какой записи просить следующую страницу; null — это последняя. */
  nextOffset: number | null;
}

export async function listAgentPublications(filter: {
  platform: string | null;
  date1: string | null;
  date2: string | null;
  limit: number;
  offset: number;
}): Promise<AgentPublicationPage> {
  const { rows } = await pool.query<{
    id: string; title: string | null; platform: string; platform_label: string | null; status: string;
    url: string | null; canonical_url: string | null; utm_sets: UtmSet[]; day: string | null;
  }>(LIST_SQL, [filter.platform, filter.date1, filter.date2, filter.limit + 1, filter.offset]);
  // Просим на одну больше страницы: она и говорит, есть ли что-то дальше.
  const truncated = rows.length > filter.limit;
  const publications = rows.slice(0, filter.limit).map((r) => ({
    id: Number(r.id), title: r.title, platform: r.platform, platformLabel: r.platform_label, status: r.status,
    date: r.day, url: r.url, canonicalUrl: r.canonical_url, utmSets: r.utm_sets,
  }));
  return { publications, truncated, nextOffset: truncated ? filter.offset + filter.limit : null };
}
