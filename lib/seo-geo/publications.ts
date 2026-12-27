/**
 * Публикации Гло на экране «SEO и ИИ-поиск»: сколько вышло и какие дали переходы.
 *
 * Своего чтения и своего правила «чей это переход» здесь нет: и то и другое —
 * из реестра PR-студии, иначе два экрана назвали бы разные числа.
 */
import { platformLabel } from '@/lib/pr-studio/platforms';
import { loadRegistry, type Registry, type RegistryRow } from '@/lib/pr-studio/registry';
import { sharedIds, sortRows, visitTotals, visitsOf } from '@/lib/pr-studio/registry-view';
import type { Block, PublicationsSummary } from './types';

/** Окно то же, что у переходов по меткам на этом экране. */
const WINDOW_DAYS = 30;
/** Сколько публикаций показать; остальные — в реестре. */
const TOP = 5;
const WAITING = new Set(['pending_approval', 'approved', 'scheduled', 'moderation']);

/** Статье на самом сайте метки не нужны: переход с сайта на сайт не считают. */
const needsTags = (r: RegistryRow): boolean => r.platform !== 'articles';

export function summarizePublications(reg: Registry): Block<PublicationsSummary> {
  if (!reg.rows.ok) return { ok: false };
  const rows = reg.rows.data;
  const published = rows.filter((r) => r.status === 'published');
  const totals = visitTotals(reg.visits);
  const shared = sharedIds(rows);
  const waiting = rows.filter((r) => WAITING.has(r.status)).length;
  const withVisits = published.filter((r) => (visitsOf([r], totals) ?? 0) > 0);
  return {
    ok: true,
    data: {
      window_days: reg.utmWindowDays,
      published: published.length,
      waiting,
      other: rows.length - published.length - waiting,
      tagged: published.filter((r) => r.utmSets.length > 0).length,
      untagged: published.filter((r) => needsTags(r) && r.utmSets.length === 0).length,
      with_visits: reg.utmRead ? withVisits.length : null,
      top: sortRows(withVisits, { key: 'utm', dir: 'desc' }, totals).slice(0, TOP).map((r) => ({
        id: r.id, title: r.title, platform: platformLabel(r.platform, r.platformLabel), date: r.date, url: r.url,
        visits: visitsOf([r], totals) ?? 0, shared: shared.has(r.id),
      })),
    },
  };
}

export async function loadPublicationsSummary(): Promise<Block<PublicationsSummary>> {
  return summarizePublications(await loadRegistry(new Date(), WINDOW_DAYS));
}
