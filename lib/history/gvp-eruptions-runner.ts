/**
 * Хроника извержений ГВП → очередь проверки свидетельств (#4780). Сеть и база.
 *
 * Берёт извержения вулканов из подтверждённых пар (`lib/geo/gvp-confirmed-pairs.ts`),
 * собирает выписки (`lib/history/gvp-eruptions.ts`) и кладёт их в
 * `place_history_attestations` (1611) со статусом «ждёт проверки» или «не
 * сопоставлено». На сайт ничего не попадает: решает человек на экране
 * /hub/admin/history.
 *
 * Повторный прогон не трогает рассмотренное человеком. Признак решения
 * человека — `reviewed_at`: у машинного «не сопоставлено» его нет, у «не наше
 * место» с экрана проверки он есть, хотя статус тот же (Bugbot к #4785).
 * Одобренная, отклонённая или помеченная человеком выписка остаётся как есть,
 * даже если ГВП с тех пор поправил запись; такие расхождения возвращаются
 * списком — их видно, а не переписывает автомат.
 *
 * Извержение, которое ГВП убрал или перевёл в неподтверждённые, из очереди
 * уходит: нерассмотренная выписка получает «отклонено» с причиной словами и
 * без проверяющего (Bugbot к #4785). Вернёт ГВП запись — выписка снова «ждёт
 * проверки». Рассмотренную человеком выписку это не трогает, она попадает в
 * список расхождений. Снятие идёт только по полному ответу
 * (`gvpWithdrawalBlocker`): неполный ответ снятие пропускает и называет причину
 * в `withdrawSkipped`.
 */
import { pool } from '@/lib/db-pool';
import { GVP_CONFIRMED_PAIRS } from '@/lib/geo/gvp-confirmed-pairs';
import {
  buildGvpAttestations,
  buildGvpEruptionsUrl,
  GVP_KNOWN_ACTIVITY,
  gvpWithdrawalBlocker,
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
  /** Рассмотрено человеком, а ГВП поменял или убрал запись: не тронуто, нужен взгляд. */
  changedAfterReview: Array<{ placeId: string; locator: string; status: string; gone?: true }>;
  /** Нерассмотренные выписки, чьего извержения в ответе ГВП больше нет: сняты из очереди. */
  withdrawn: number;
  /**
   * Почему по этому ответу нельзя снимать: ответ неполон или пропало слишком
   * много сразу. Заполняется и тогда, когда снимать было нечего
   * (`wouldWithdraw: 0`). null — ответ полон, снято всё, чего в нём нет.
   */
  withdrawSkipped: { reason: string; wouldWithdraw: number } | null;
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

  const existing = await pool.query<{
    place_id: string; locator: string; status: string; original_text: string; signals: string; reviewed: boolean;
  }>(
    `SELECT place_id, locator, status, original_text, match_signals::text AS signals,
            reviewed_at IS NOT NULL AS reviewed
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
    if (!prev.reviewed) { updatedPending++; toWrite.push(row); continue; }
    if (prev.original_text !== row.original_text) {
      changedAfterReview.push({ placeId: row.place_id, locator: row.locator, status: prev.status });
    } else {
      unchanged++;
    }
  }

  // Чего нет в свежем ответе. Только по местам из пар: у места, ушедшего из
  // реестра пар, выписки не трогаются — там не о чем судить по этому ответу.
  const fresh = new Set(built.rows.map((r) => `${r.place_id}|${r.locator}`));
  const pairPlaces = new Set(GVP_CONFIRMED_PAIRS.map((p) => p.placeId));
  const gone: Array<{ place_id: string; locator: string }> = [];
  for (const prev of existing.rows) {
    if (!pairPlaces.has(prev.place_id) || fresh.has(`${prev.place_id}|${prev.locator}`)) continue;
    if (prev.reviewed) {
      changedAfterReview.push({ placeId: prev.place_id, locator: prev.locator, status: prev.status, gone: true });
    } else if (prev.status !== 'rejected') {
      gone.push({ place_id: prev.place_id, locator: prev.locator });
    }
  }

  // Снимать по отсутствию можно только по полному ответу (Bugbot к #4791).
  // Предел считается только по выпискам мест из пар: выписки мест, ушедших из
  // реестра пар, снять нельзя, и поднимать предел им незачем (Bugbot к #5147).
  const pendingBefore = existing.rows
    .filter((r) => pairPlaces.has(r.place_id) && !r.reviewed && r.status !== 'rejected').length;
  // Полнота судится всегда, даже когда снимать нечего: иначе неполный ответ,
  // в котором случайно нашлось всё старое, выглядел бы полным (Bugbot к #5147).
  const withdrawReason = gvpWithdrawalBlocker({
    features: parsed.features,
    unparsed: parsed.unparsed,
    declared: parsed.declared,
    unknownActivity: parsed.eruptions.filter((e) => !GVP_KNOWN_ACTIVITY.has(e.Activity_Type ?? '')).length,
    gone: gone.length,
    pendingBefore,
  });
  const withdraw = withdrawReason == null ? gone : [];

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
                reject_reason  = NULL,
                fetched_at     = NOW()
          WHERE place_history_attestations.reviewed_at IS NULL`,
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
    if (withdraw.length > 0) {
      await pool.query(
        `UPDATE place_history_attestations a
            SET status = 'rejected',
                reject_reason = $3,
                fetched_at = NOW()
           FROM unnest($1::text[], $2::text[]) AS g(place_id, locator)
          WHERE a.source_key = 'gvp-votw'
            AND a.place_id = g.place_id AND a.locator = g.locator
            AND a.reviewed_at IS NULL`,
        [
          withdraw.map((g) => g.place_id),
          withdraw.map((g) => g.locator),
          `В ответе ГВП от ${today()} этого подтверждённого извержения нет: запись убрана или стала неподтверждённой. Снято автоматом, без проверяющего.`,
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
    withdrawn: withdraw.length,
    withdrawSkipped: withdrawReason == null ? null : { reason: withdrawReason, wouldWithdraw: gone.length },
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
