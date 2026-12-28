/**
 * Хроника извержений ГВП → очередь проверки свидетельств (#4780). Сеть и база.
 *
 * Берёт извержения вулканов из подтверждённых пар (`lib/geo/gvp-confirmed-pairs.ts`),
 * собирает выписки (`lib/history/gvp-eruptions.ts`) и кладёт их в
 * `place_history_attestations` (1611) со статусом «ждёт проверки» или «не
 * сопоставлено». На сайт ничего не попадает: решает человек на экране
 * /hub/admin/history.
 *
 * Повторный прогон не трогает рассмотренное человеком: одобренная или
 * отклонённая выписка остаётся как есть, даже если ГВП с тех пор поправил
 * запись. Такие расхождения возвращаются числом и списком — их видно, а не
 * переписывает автомат.
 */
import { pool } from '@/lib/db-pool';
import { GVP_CONFIRMED_PAIRS } from '@/lib/geo/gvp-confirmed-pairs';
import {
  buildGvpAttestations,
  buildGvpEruptionsUrl,
  parseGvpEruptions,
  type GvpAttestationRow,
} from '@/lib/history/gvp-eruptions';

const GVP_HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'KamchatourHub-GVP-Eruptions/1.0 (+https://vedarai.ru)',
};
const GVP_TIMEOUT_MS = 60_000;
const CHUNK = 400;

export interface GvpEruptionsRun {
  dryRun: boolean;
  volcanoesAsked: number;
  features: number;
  unparsed: number;
  confirmedRows: number;
  uncertainSkipped: number;
  foreignSkipped: number;
  byStatus: Record<string, number>;
  /** Вулканы пар, по которым ГВП не вернул ни одного подтверждённого извержения. */
  volcanoesWithoutEruptions: Array<{ volcanoNumber: number; gvpName: string }>;
  inserted: number;
  updatedPending: number;
  unchanged: number;
  /** Рассмотрено человеком, а ГВП поменял запись: не тронуто, нужен взгляд. */
  changedAfterReview: Array<{ placeId: string; locator: string; status: string }>;
}

export class GvpEmptyAnswer extends Error {}

async function fetchEruptionsJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: GVP_HEADERS, signal: AbortSignal.timeout(GVP_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`GVP WFS HTTP ${res.status}`);
  return res.json();
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function runGvpEruptions(opts: { dryRun: boolean }): Promise<GvpEruptionsRun> {
  const numbers = [...new Set(GVP_CONFIRMED_PAIRS.map((p) => p.volcanoNumber))];
  const parsed = parseGvpEruptions(await fetchEruptionsJson(buildGvpEruptionsUrl(numbers)));
  // Ноль строк на десятки вулканов — отказ, а не «извержений не было» (§4.0).
  if (parsed.features === 0) {
    throw new GvpEmptyAnswer(`ГВП вернул ноль строк на ${numbers.length} вулканов — ответ не похож на правду`);
  }
  if (parsed.eruptions.length === 0) {
    throw new GvpEmptyAnswer(`из ${parsed.features} строк ГВП не разобрана ни одна — поменялись поля слоя?`);
  }

  const built = buildGvpAttestations(parsed.eruptions, GVP_CONFIRMED_PAIRS, `Volcanoes of the World, выгрузка ${today()}`);
  const byStatus: Record<string, number> = {};
  for (const r of built.rows) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;

  const withEruptions = new Set(built.rows.map((r) => Number(r.locator.split('/')[0])));
  const seenVn = new Set<number>();
  const volcanoesWithoutEruptions: GvpEruptionsRun['volcanoesWithoutEruptions'] = [];
  for (const p of GVP_CONFIRMED_PAIRS) {
    if (withEruptions.has(p.volcanoNumber) || seenVn.has(p.volcanoNumber)) continue;
    seenVn.add(p.volcanoNumber);
    volcanoesWithoutEruptions.push({ volcanoNumber: p.volcanoNumber, gvpName: p.gvpName });
  }

  const existing = await pool.query<{ place_id: string; locator: string; status: string; original_text: string; signals: string }>(
    `SELECT place_id, locator, status, original_text, match_signals::text AS signals
       FROM place_history_attestations
      WHERE source_key = 'gvp-votw'`,
  );
  const known = new Map(existing.rows.map((r) => [`${r.place_id}|${r.locator}`, r]));

  const toWrite: GvpAttestationRow[] = [];
  const changedAfterReview: GvpEruptionsRun['changedAfterReview'] = [];
  let inserted = 0;
  let updatedPending = 0;
  let unchanged = 0;
  for (const row of built.rows) {
    const prev = known.get(`${row.place_id}|${row.locator}`);
    if (!prev) { inserted++; toWrite.push(row); continue; }
    const same = prev.original_text === row.original_text
      && prev.status === row.status
      && JSON.stringify(JSON.parse(prev.signals)) === JSON.stringify(row.match_signals);
    if (same) { unchanged++; continue; }
    if (prev.status === 'pending' || prev.status === 'unmatched') { updatedPending++; toWrite.push(row); continue; }
    if (prev.original_text !== row.original_text) {
      changedAfterReview.push({ placeId: row.place_id, locator: row.locator, status: prev.status });
    } else {
      unchanged++;
    }
  }

  if (!opts.dryRun) {
    for (let i = 0; i < toWrite.length; i += CHUNK) {
      const part = toWrite.slice(i, i + CHUNK);
      // По одному запросу на кусок; рассмотренное человеком ON CONFLICT не трогает.
      await pool.query(
        `INSERT INTO place_history_attestations
           (place_id, source_key, locator, source_version, scan_url, original_text, data,
            observed_year, name_in_source, match_signals, status)
         SELECT u.place_id, 'gvp-votw', u.locator, u.source_version, u.scan_url, u.original_text, u.data::jsonb,
                u.observed_year, u.name_in_source, u.signals::jsonb, u.status
           FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
                       $7::int[], $8::text[], $9::text[], $10::text[])
             AS u(place_id, locator, source_version, scan_url, original_text, data,
                  observed_year, name_in_source, signals, status)
         ON CONFLICT (place_id, source_key, locator) DO UPDATE
            SET source_version = EXCLUDED.source_version,
                scan_url       = EXCLUDED.scan_url,
                original_text  = EXCLUDED.original_text,
                data           = EXCLUDED.data,
                observed_year  = EXCLUDED.observed_year,
                name_in_source = EXCLUDED.name_in_source,
                match_signals  = EXCLUDED.match_signals,
                status         = EXCLUDED.status,
                fetched_at     = NOW()
          WHERE place_history_attestations.status IN ('pending', 'unmatched')`,
        [
          part.map((r) => r.place_id),
          part.map((r) => r.locator),
          part.map((r) => r.source_version),
          part.map((r) => r.scan_url),
          part.map((r) => r.original_text),
          part.map((r) => JSON.stringify(r.data)),
          part.map((r) => r.observed_year),
          part.map((r) => r.name_in_source),
          part.map((r) => JSON.stringify(r.match_signals)),
          part.map((r) => r.status),
        ],
      );
    }
  }

  return {
    dryRun: opts.dryRun,
    volcanoesAsked: numbers.length,
    features: parsed.features,
    unparsed: parsed.unparsed,
    confirmedRows: built.rows.length,
    uncertainSkipped: built.uncertainSkipped,
    foreignSkipped: built.foreignSkipped,
    byStatus,
    volcanoesWithoutEruptions,
    inserted,
    updatedPending,
    unchanged,
    changedAfterReview,
  };
}

/** Сколько выписок ГВП лежит в очереди, по статусам. Только чтение. */
export async function gvpAttestationCounts(): Promise<Record<string, number>> {
  const res = await pool.query<{ status: string; n: number }>(
    `SELECT status, COUNT(*)::int AS n
       FROM place_history_attestations
      WHERE source_key = 'gvp-votw'
      GROUP BY status`,
  );
  return Object.fromEntries(res.rows.map((r) => [r.status, r.n]));
}
