/**
 * Когда платформа последний раз прочла ленты предупреждений (#5003).
 *
 * У вулканов в ответе стоит дата наблюдения, у цвета места — время пересчёта,
 * а «предупреждений нет» времени не имело: замолчавшая лента читалась как
 * тишина. Время берётся из журнала опроса (`safety_source_health`, 768): это
 * «когда прочли», а не «когда вышло последнее предупреждение».
 */
import { pool } from '@/lib/db-pool';
import { kamchatkaStamp } from '@/lib/safety/place-day-status';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

/** Лента считается прочитанной недавно, если опрошена не раньше. */
export const WARNING_SOURCE_FRESH_MS = 3 * 3_600_000;

/** У МЧС две ленты с одними предупреждениями: достаточно одной прочитанной. */
const WARNING_SOURCES: ReadonlyArray<{ name: string; keys: readonly string[] }> = [
  { name: 'МЧС', keys: ['mchs_rss', 'vk_mchs'] },
  { name: 'Росгидромет', keys: ['meteoalert'] },
  { name: 'сводка Минтура о парках', keys: ['visitkamchatka'] },
];

export interface SourceRunRow { source_key: string; last_status: string | null; last_run_at: string | Date | null }

const READ_STATUSES: ReadonlySet<string> = new Set(['ok', 'empty']);

/** Чистая сборка строки. */
export function warningSourcesLine(rows: readonly SourceRunRow[], now: number = Date.now()): string {
  const fresh: string[] = [];
  const behind: string[] = [];
  for (const src of WARNING_SOURCES) {
    const times = rows
      .filter((r) => src.keys.includes(r.source_key) && READ_STATUSES.has(r.last_status ?? '') && r.last_run_at !== null)
      .map((r) => new Date(r.last_run_at as string | Date).getTime())
      .filter((t) => Number.isFinite(t));
    const last = times.length > 0 ? Math.max(...times) : null;
    if (last !== null && now - last <= WARNING_SOURCE_FRESH_MS) fresh.push(`${src.name} — ${kamchatkaStamp(new Date(last).toISOString())}`);
    else behind.push(last === null ? src.name : `${src.name} (прочитано ${kamchatkaStamp(new Date(last).toISOString())})`);
  }
  return [
    fresh.length > 0 ? `Ленты предупреждений прочитаны (время Камчатки): ${fresh.join('; ')}.` : '',
    behind.length > 0
      ? `Свежих данных нет от: ${behind.join('; ')} — новое предупреждение могло сюда не попасть, «предупреждений нет» не говорите.`
      : '',
  ].filter(Boolean).join(' ');
}

export const WARNING_SOURCES_NOT_READ = 'Когда прочитаны ленты предупреждений, проверить не удалось — «предупреждений нет» не говорите.';

/** Строки журнала опроса. null — прочитать не удалось, это не «ленты молчат». */
export async function loadSourceRuns(): Promise<SourceRunRow[] | null> {
  try {
    const { rows } = await pool.query<SourceRunRow>(
      'SELECT source_key, last_status, last_run_at FROM safety_source_health WHERE source_key = ANY($1::text[])',
      [WARNING_SOURCES.flatMap((s) => s.keys)],
    );
    return rows;
  } catch (err) {
    logSwallowedFailure('safety', 'время опроса лент предупреждений', err);
    return null;
  }
}

export async function loadWarningSourcesLine(now: number = Date.now()): Promise<string> {
  const rows = await loadSourceRuns();
  return rows ? warningSourcesLine(rows, now) : WARNING_SOURCES_NOT_READ;
}
