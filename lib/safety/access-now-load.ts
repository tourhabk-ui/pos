/**
 * Живая фраза «можно ли сейчас» (lib/safety/access-now) по slug места — для
 * серверных страниц: статьи, карточка маршрута, карточка тура, подборка туров.
 * Одно чтение на рендер. Отказ базы и пропавшее место — «не знаем» и строка в
 * лог, а не «предупреждений нет» (§4.0).
 */
import { cache } from 'react';
import { pool } from '@/lib/db-pool';
import { isoUtcSql } from '@/lib/db/timestamp-iso';
import { decodeAlertLines } from '@/lib/safety/alert-text';
import { isOutsideKraiSources } from '@/lib/safety/kuril-north';
import { latestSnapshotIso } from '@/lib/seo/live-page-jsonld';
import { ACCESS_UNREAD, accessMarkSlugs, accessNow, fillAccessMarks, type AccessNow } from '@/lib/safety/access-now';
import type { RouteClosure } from '@/lib/routes/closures';

export const ACCESS_NOW_SQL = `
  SELECT p.slug, p.name, p.zone, rs.is_open, rs.recommender_status, rs.status_reason, rs.active_alerts, rs.alert_message,
         ${isoUtcSql('rs.updated_at')} AS updated_at,
         (SELECT string_agg(v.name, ', ' ORDER BY v.name)
            FROM place_volcano_links l
            JOIN places v ON v.id::text = l.volcano_place_id
           WHERE l.place_id = p.id::text) AS linked_volcanoes
    FROM places p
    LEFT JOIN location_real_time_status rs ON rs.agent_route_id = p.ark_id
   WHERE p.slug = ANY($1::text[]) AND p.is_visible = TRUE AND p.merged_into_id IS NULL`;

interface AccessRow {
  slug: string; name: string; zone: string | null; is_open: boolean | null;
  recommender_status: string | null; status_reason: string | null; active_alerts: string[] | null;
  alert_message: string | null; updated_at: string | null; linked_volcanoes: string | null;
}

/** Ключ — строкой: React.cache сравнивает аргументы по ссылке, и массив чтение бы не сложил. */
const load = cache(async (key: string): Promise<ReadonlyMap<string, AccessNow>> => {
  const slugs = key.split(',');
  const out = new Map<string, AccessNow>();
  try {
    const { rows } = await pool.query<AccessRow>(ACCESS_NOW_SQL, [slugs]);
    for (const r of rows) {
      out.set(r.slug, accessNow({
        name: r.name,
        isOpen: r.is_open,
        status: r.recommender_status,
        reason: r.status_reason,
        updatedAt: r.updated_at,
        outsideKraiSources: isOutsideKraiSources(r.zone),
        activeAlerts: r.active_alerts == null ? null : decodeAlertLines(r.active_alerts),
        note: r.alert_message,
        linkedVolcanoes: r.linked_volcanoes,
      }));
    }
    const missing = slugs.filter((s) => !out.has(s));
    if (missing.length > 0) console.error('[access-now] мест нет в каталоге:', missing.join(', '));
  } catch (err) {
    const code = (err as { code?: string } | null)?.code ?? 'нет SQLSTATE';
    console.error('[access-now] сводка по местам не прочитана, SQLSTATE', code);
  }
  return out;
});

export async function loadAccessNow(slugs: readonly string[]): Promise<ReadonlyMap<string, AccessNow>> {
  const key = [...new Set(slugs)].sort().join(',');
  return key ? load(key) : new Map();
}

/** Посадочная с подставленными фразами и временем самой свежей из них (null — ни одной или меток нет). */
export async function landingWithAccessNow<T extends { before: string; after: string }>(l: T): Promise<{ landing: T; at: string | null }> {
  const slugs = accessMarkSlugs(l.before + l.after);
  if (slugs.length === 0) return { landing: l, at: null };
  const bySlug = await loadAccessNow(slugs);
  return {
    landing: { ...l, before: fillAccessMarks(l.before, bySlug), after: fillAccessMarks(l.after, bySlug) },
    at: latestSnapshotIso(...[...bySlug.values()].map((a) => a.at)),
  };
}

/** Плашка о закрытии с живой строкой о сегодняшнем дне; нет плашки — null. */
export async function closureWithNow(c: RouteClosure | null): Promise<RouteClosure | null> {
  if (!c) return null;
  return { ...c, now: ((await loadAccessNow([c.placeSlug])).get(c.placeSlug) ?? ACCESS_UNREAD).text };
}
