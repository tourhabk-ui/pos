/**
 * Живая фраза «можно ли сейчас» (lib/safety/access-now) по slug места — для
 * серверных страниц: статьи, карточка маршрута, карточка тура, подборка туров.
 * Одно чтение на рендер. Отказ базы и пропавшее место — «не знаем» и строка в
 * лог, а не «предупреждений нет» (§4.0).
 */
import { cache } from 'react';
import { pool } from '@/lib/db-pool';
import { UTC_WALL_NOW_SQL, isoUtcSql } from '@/lib/db/timestamp-iso';
import { decodeAlertLines } from '@/lib/safety/alert-text';
import { isOutsideKraiSources } from '@/lib/safety/kuril-north';
import { latestSnapshotIso } from '@/lib/seo/live-page-jsonld';
import { ACCESS_UNREAD, accessMarkSlugs, accessNow, fillAccessMarks, type AccessNow } from '@/lib/safety/access-now';
import { REGION_UNREAD, fillRegionMarks, regionMarks, regionNow, volcanoCodesNow, type RegionAlertRow, type RegionNow } from '@/lib/safety/region-now';
import { loadVolcanoInput } from '@/lib/kuzmich/volcano-tool';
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

/** Живые закрытия парков и запреты подходить к вулканам; время — пересчёт сводки. */
export const REGION_NOW_SQL = `
  SELECT (SELECT ${isoUtcSql('MAX(updated_at)')} FROM location_real_time_status) AS at,
         COALESCE((
           SELECT json_agg(json_build_object('type', ea.alert_type, 'title', ea.title, 'parks',
                    (SELECT json_agg(pk.display_name) FROM parks pk WHERE pk.slug = ANY(ea.affected_parks))))
             FROM external_alerts ea
            WHERE ea.expires_at > ${UTC_WALL_NOW_SQL}
              AND ea.ended_by IS NULL
              AND (ea.alert_type IN ('park_closure', 'park_status_unknown') OR ea.title LIKE '%: не %')
         ), '[]'::json) AS alerts`;

export const loadRegionNow = cache(async (): Promise<RegionNow> => {
  try {
    const { rows } = await pool.query<{ at: string | null; alerts: RegionAlertRow[] }>(REGION_NOW_SQL);
    return rows[0] ? regionNow(rows[0]) : REGION_UNREAD;
  } catch (err) {
    const code = (err as { code?: string } | null)?.code ?? 'нет SQLSTATE';
    console.error('[access-now] закрытия по краю не прочитаны, SQLSTATE', code);
    return REGION_UNREAD;
  }
});

/** Посадочная с подставленными фразами и временем самой свежей из них (null — ни одной или меток нет). */
export async function landingWithAccessNow<T extends { before: string; after: string }>(l: T): Promise<{ landing: T; at: string | null }> {
  const text = l.before + l.after;
  const slugs = accessMarkSlugs(text);
  const marks = regionMarks(text);
  if (slugs.length === 0 && marks.length === 0) return { landing: l, at: null };
  const [bySlug, region, codes] = await Promise.all([
    loadAccessNow(slugs),
    marks.some((m) => m !== 'codes') ? loadRegionNow() : REGION_UNREAD,
    // loadVolcanoInput сам пишет отказ в лог и отдаёт null вместо строк.
    marks.includes('codes') ? loadVolcanoInput().then((v) => volcanoCodesNow(v)) : '',
  ]);
  const fill = (s: string) => fillRegionMarks(fillAccessMarks(s, bySlug), region, codes);
  return {
    landing: { ...l, before: fill(l.before), after: fill(l.after) },
    at: latestSnapshotIso(region.at, ...[...bySlug.values()].map((a) => a.at)),
  };
}

/** Плашка о закрытии с живой строкой о сегодняшнем дне; нет плашки — null. */
export async function closureWithNow(c: RouteClosure | null): Promise<RouteClosure | null> {
  if (!c) return null;
  return { ...c, now: ((await loadAccessNow([c.placeSlug])).get(c.placeSlug) ?? ACCESS_UNREAD).text };
}
