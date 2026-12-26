/**
 * PR-студия: реестр публикаций — чтение с переходами по UTM и загрузка списка.
 *
 * «Цитирует ИИ» по отдельной публикации показать нечем: замеры ИИ-поиска
 * считают ссылки на сайт в целом (seo_geo_measurements). Поэтому реестр отдаёт
 * одну строку о последнем замере, а не выдуманное число в каждой строке (§4.0).
 */
import { pool } from '@/lib/db-pool';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import {
  parsePublicationsList, PUBLICATION_INSERT_SQL, publicationInsertParams,
  type ImportedPublication, type SkippedLine,
} from './publications-import';

export type Block<T> = { ok: true; data: T } | { ok: false };

/** За сколько дней считаются переходы: журнал посещений длиннее не читается одним запросом. */
export const UTM_WINDOW_DAYS = 90;

export interface RegistryRow {
  id: number;
  title: string;
  platform: string;
  status: string;
  /** День публикации по Камчатке, YYYY-MM-DD. */
  publishedOn: string | null;
  url: string | null;
  canonicalUrl: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  notes: string | null;
  /**
   * Визиты людей с метками этой публикации за UTM_WINDOW_DAYS дней.
   * null — меток у публикации нет или переходы не прочитались (см. utmRead).
   */
  utmVisits: number | null;
  /** Те же три метки стоят у нескольких публикаций: визиты у них общие. */
  utmShared: boolean;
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
  /** Прочитались ли переходы; false — колонка «UTM-клики» пишет «не прочитано», а не ноль. */
  utmRead: boolean;
  utmWindowDays: number;
  /** Последний состоявшийся замер ИИ-поиска; data null — замеров ещё не было. */
  aiCitation: Block<AiCitation | null>;
}

const ROWS_SQL = `
  SELECT id::text AS id, title, platform, status,
         to_char(published_at AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD') AS published_on,
         url, canonical_url, utm_source, utm_medium, utm_campaign, notes
    FROM pr_publications
   ORDER BY published_at DESC NULLS LAST, id DESC
   LIMIT 500`;

/** Визиты людей с метками: свои заходы и роботы не в счёт — как на экране «SEO и ИИ-поиск». */
const UTM_SQL = `
  SELECT utm_source, utm_medium, utm_campaign,
         COUNT(DISTINCT COALESCE(session_id, id::text))::int AS visits
    FROM page_views
   WHERE utm_source = ANY($1::text[]) AND is_bot IS NOT TRUE AND is_self IS NOT TRUE
     AND created_at >= NOW() - make_interval(days => $2::int)
   GROUP BY 1, 2, 3`;

const AI_SQL = `
  SELECT to_char(measured_on, 'YYYY-MM-DD') AS measured_on, engine, answers_total, cited_link, cited_domain
    FROM seo_geo_measurements
   WHERE kind = 'ai' AND status = 'measured' AND answers_total IS NOT NULL
     AND measured_on = (SELECT MAX(measured_on) FROM seo_geo_measurements
                         WHERE kind = 'ai' AND status = 'measured' AND answers_total IS NOT NULL)
   ORDER BY engine`;

interface DbRow {
  id: string; title: string; platform: string; status: string; published_on: string | null; url: string | null;
  canonical_url: string | null; utm_source: string | null; utm_medium: string | null; utm_campaign: string | null; notes: string | null;
}

const key = (s: string | null, m: string | null, c: string | null) => `${s ?? ''}\u0000${m ?? ''}\u0000${c ?? ''}`;

async function block<T>(name: string, load: () => Promise<T>): Promise<Block<T>> {
  try {
    return { ok: true, data: await load() };
  } catch (err) {
    logSwallowedFailure('pr-studio/registry', name, err);
    return { ok: false };
  }
}

export async function loadRegistry(): Promise<Registry> {
  const rows = await block('реестр публикаций', async () => (await pool.query<DbRow>(ROWS_SQL)).rows);
  const sources = rows.ok ? [...new Set(rows.data.map((r) => r.utm_source).filter((s): s is string => !!s))] : [];
  const utm = sources.length === 0 ? { ok: true as const, data: new Map<string, number>() } : await block('переходы по UTM', async () => {
    const r = await pool.query<{ utm_source: string; utm_medium: string | null; utm_campaign: string | null; visits: number }>(
      UTM_SQL, [sources, UTM_WINDOW_DAYS]);
    return new Map(r.rows.map((x) => [key(x.utm_source, x.utm_medium, x.utm_campaign), x.visits]));
  });
  const aiCitation = await block('замер ИИ-поиска', async () => {
    const r = await pool.query<{ measured_on: string; engine: string; answers_total: number; cited_link: number | null; cited_domain: number | null }>(AI_SQL);
    if (r.rows.length === 0) return null;
    return {
      measuredOn: r.rows[0].measured_on,
      answersTotal: r.rows.reduce((n, x) => n + Number(x.answers_total), 0),
      citedLink: r.rows.reduce((n, x) => n + Number(x.cited_link ?? 0), 0),
      citedDomain: r.rows.reduce((n, x) => n + Number(x.cited_domain ?? 0), 0),
      engines: r.rows.map((x) => x.engine),
    };
  });

  if (!rows.ok) return { rows, utmRead: utm.ok, utmWindowDays: UTM_WINDOW_DAYS, aiCitation };
  const shared = new Map<string, number>();
  for (const r of rows.data) if (r.utm_source) shared.set(key(r.utm_source, r.utm_medium, r.utm_campaign), (shared.get(key(r.utm_source, r.utm_medium, r.utm_campaign)) ?? 0) + 1);
  return {
    rows: {
      ok: true,
      data: rows.data.map((r) => {
        const k = key(r.utm_source, r.utm_medium, r.utm_campaign);
        return {
          id: Number(r.id), title: r.title, platform: r.platform, status: r.status, publishedOn: r.published_on, url: r.url,
          canonicalUrl: r.canonical_url, utmSource: r.utm_source, utmMedium: r.utm_medium, utmCampaign: r.utm_campaign, notes: r.notes,
          // Метки есть, визитов в журнале нет — ноль. Меток нет или журнал не прочитался — null.
          utmVisits: r.utm_source && utm.ok ? utm.data.get(k) ?? 0 : null,
          utmShared: !!r.utm_source && (shared.get(k) ?? 0) > 1,
        };
      }),
    },
    utmRead: utm.ok,
    utmWindowDays: UTM_WINDOW_DAYS,
    aiCitation,
  };
}

export interface ImportPreviewRecord extends ImportedPublication {
  /** Запись с таким ключом уже лежит в реестре: загрузка её не тронет. */
  exists: boolean;
}

export interface ImportPreview {
  records: ImportPreviewRecord[];
  skipped: SkippedLine[];
  unparsed: SkippedLine[];
  duplicates: number;
}

/** Разбор вставленного списка: что будет записано. В базу ничего не пишет. */
export async function previewImport(text: string): Promise<ImportPreview> {
  const parsed = parsePublicationsList(text);
  const keys = parsed.records.map((r) => r.sourceKey);
  const have = keys.length === 0 ? new Set<string>() : new Set(
    (await pool.query<{ source_key: string }>(`SELECT source_key FROM pr_publications WHERE source_key = ANY($1::text[])`, [keys]))
      .rows.map((r) => r.source_key));
  return {
    records: parsed.records.map((r) => ({ ...r, exists: have.has(r.sourceKey) })),
    skipped: parsed.skipped,
    unparsed: parsed.unparsed,
    duplicates: parsed.duplicates.length,
  };
}

export interface ImportResult {
  /** Записано новых строк. */
  inserted: number;
  /** Уже были в реестре — не тронуты. */
  existed: number;
  /** Подтверждённые ключи, которых в разобранном тексте нет. */
  unknownKeys: number;
}

/**
 * Запись подтверждённых строк. Текст разбирается заново на сервере, и пишутся
 * только записи, ключи которых человек подтвердил: поля из запроса в базу не идут.
 */
export async function applyImport(text: string, sourceKeys: readonly string[]): Promise<ImportResult> {
  const parsed = parsePublicationsList(text);
  const wanted = new Set(sourceKeys);
  const chosen = parsed.records.filter((r) => wanted.has(r.sourceKey));
  const known = new Set(parsed.records.map((r) => r.sourceKey));
  let inserted = 0;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // По одному запросу: соединение транзакции параллельно не исполняет.
    for (const rec of chosen) {
      const r = await client.query(PUBLICATION_INSERT_SQL, publicationInsertParams(rec));
      inserted += r.rowCount ?? 0;
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch((e: unknown) => logSwallowedFailure('pr-studio/registry', 'откат загрузки списка', e));
    throw err;
  } finally {
    client.release();
  }
  return { inserted, existed: chosen.length - inserted, unknownKeys: [...wanted].filter((k) => !known.has(k)).length };
}
