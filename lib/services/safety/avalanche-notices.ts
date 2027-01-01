/**
 * lib/services/safety/avalanche-notices.ts — живые лавинные объявления по краю
 * и ключ каждого (#5108).
 *
 * 01.01 одна лавинная опасность 2–5 января стояла у каждого места тремя
 * строками: МЧС, УГМС и канал назвали её разными словами. У Шивелуча повторы
 * занимали половину списка, и «не приближаться» тонуло между ними. Лента края
 * такие повторы сводит (filterAndDedupeFeedRows), пересчёт статусов мест —
 * тем же ключом.
 */
import { kraiAvalancheKey } from '@/lib/safety/feed-filter';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import type { QueryFn } from '@/lib/services/safety/alert-prune';

interface Row { id: string; title: string }

/** Ключи — тем же порядком, что номера. Отказ — пусто: повторы остаются, тревоги не теряются. */
export async function kraiAvalancheKeys(query: QueryFn): Promise<{ ids: string[]; keys: string[] }> {
  try {
    const { rows } = await query<Row>(
      `SELECT id::text AS id, title
         FROM external_alerts
        WHERE alert_type = 'avalanche'
          AND expires_at > ${UTC_WALL_NOW_SQL}`,
      [],
    );
    const ids: string[] = [];
    const keys: string[] = [];
    for (const r of rows) {
      const key = kraiAvalancheKey(r.title);
      if (key) { ids.push(r.id); keys.push(key); }
    }
    return { ids, keys };
  } catch (e) {
    const code = (e as { code?: string }).code ?? null;
    console.error('[safety-ingest] лавинные объявления не прочитались — повторы у мест не сведены:', code ?? (e as Error).message);
    return { ids: [], keys: [] };
  }
}
