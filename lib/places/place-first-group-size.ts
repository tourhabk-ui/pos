/**
 * Размер группы туров к месту — для образца сравнения на Авачинском перевале.
 * max_participants и group_size_unlimited — те же колонки, что отдаёт
 * /api/tours/[id] (maxGroupSize, groupSizeUnlimited). Только сервер.
 */
import { pool } from '@/lib/db-pool';
import { placeTourLinksSql } from '@/lib/places/place-tours';

export interface TourGroupSize {
  maxParticipants: number | null;
  unlimited: boolean;
}

/**
 * То же по месту (places.id): если серверный снимок карточки не загрузился,
 * клиент дочитает туры сам, а размеры групп уже будут на странице.
 */
export async function loadPlaceTourGroupSizes(placePk: string): Promise<Map<string, TourGroupSize>> {
  try {
    const { rows } = await pool.query<{ id: string }>(
      `SELECT DISTINCT l.tour_id::text AS id FROM ${placeTourLinksSql('$1')} l`,
      [placePk],
    );
    return loadTourGroupSizes(rows.map((r) => String(r.id)));
  } catch (err) {
    console.error('[place-first-sample] связи туров места не прочитаны:', err instanceof Error ? err.message : String(err));
    return new Map();
  }
}

export async function loadTourGroupSizes(ids: string[]): Promise<Map<string, TourGroupSize>> {
  const out = new Map<string, TourGroupSize>();
  const numeric = ids.filter((id) => /^\d+$/.test(id));
  if (numeric.length === 0) return out;
  try {
    const { rows } = await pool.query<{ id: string; max_participants: number | null; group_size_unlimited: boolean | null }>(
      `SELECT id::text AS id, max_participants, group_size_unlimited
         FROM operator_tours
        WHERE id = ANY($1::bigint[])`,
      [numeric],
    );
    for (const r of rows) {
      const max = r.max_participants != null && Number(r.max_participants) > 0 ? Number(r.max_participants) : null;
      out.set(String(r.id), { maxParticipants: max, unlimited: r.group_size_unlimited === true });
    }
  } catch (err) {
    console.error('[place-first-sample] размер группы не прочитан:', err instanceof Error ? err.message : String(err));
  }
  return out;
}

