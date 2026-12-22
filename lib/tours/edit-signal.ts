/**
 * Сигнал администратору о новых правках туров на проверку (#3959, шаг 2 плана
 * #3957, третий PR).
 *
 * О новой правке на модерацию администратор не узнавал: очередь открывали
 * «когда вспомнят», а на десятках операторов это неделя ожидания. Здесь — раз
 * в час на оператора одно сообщение: компания, сколько новых туров и правок,
 * их названия и ссылка на очередь. Не сообщение на каждую правку.
 *
 * Механика:
 *  - захват — одним UPDATE: правки «ждут», о версии которых администратору
 *    ещё не сообщалось (`admin_signalled_at` — `updated_at` названной версии,
 *    миграция 1534), получают отметку той версии, что прочитана. Правка,
 *    которую владелец дописал после захвата, попадёт в следующий час;
 *  - на оператора — одно сообщение со всем захваченным;
 *  - не доставлено — захват снимается с этих правок, и они уйдут в
 *    следующий прогон; причина — в ответе и в логе, без текста правок.
 * Захват идёт после фиксации правки владельцем — в отдельном прогоне, —
 * поэтому сообщение никогда не называет правку, которую откатили.
 *
 * Раз в час — аренда окна 60 мин в роуте /api/cron/tour-edit-signal.
 */
import { pool } from '@/lib/db-pool';
import { escapeHtml, escapeLine } from '@/lib/text/escape-html';
import { notifyAdminTourEdits } from '@/lib/telegram/admin-notify';

/** Сколько названий тура в одном сообщении; остальные — числом. */
export const SIGNAL_TITLES_MAX = 5;

export const EDIT_SIGNAL_CLAIM_SQL = `WITH claimed AS (
  UPDATE operator_tour_edits e
     SET admin_signalled_at = e.updated_at
   WHERE e.moderation_status = 'pending'
     AND (e.admin_signalled_at IS NULL OR e.updated_at > e.admin_signalled_at)
     AND EXISTS (SELECT 1 FROM operator_tours ot WHERE ot.id = e.tour_id AND ot.deleted_at IS NULL)
  RETURNING e.id, e.partner_id, e.tour_id, e.wants_publish, e.patch, e.updated_at
)
SELECT c.id::text AS id, c.partner_id::text AS partner_id,
       (c.wants_publish AND ot.is_published IS NOT TRUE) AS is_new,
       COALESCE(NULLIF(btrim(c.patch->>'title'), ''), ot.title) AS title,
       p.name AS partner_name
  FROM claimed c
  JOIN operator_tours ot ON ot.id = c.tour_id
  LEFT JOIN partners p ON p.id = c.partner_id
 ORDER BY c.partner_id, c.updated_at, c.id`;

/** Снять захват, если версия правки та же: недоставленное уйдёт в следующий прогон. */
export const EDIT_SIGNAL_RELEASE_SQL = `UPDATE operator_tour_edits
    SET admin_signalled_at = NULL
  WHERE id = ANY($1::uuid[]) AND admin_signalled_at = updated_at`;

interface ClaimedRow {
  id: string;
  partner_id: string;
  is_new: boolean;
  title: string | null;
  partner_name: string | null;
}

export interface PartnerEdits {
  partnerName: string | null;
  items: Array<{ title: string | null; isNew: boolean }>;
}

/** Текст одного сообщения об одном операторе. Название компании и туров — экранированы. */
export function tourEditSignalText(p: PartnerEdits): string {
  const fresh = p.items.filter((i) => i.isNew).length;
  const edits = p.items.length - fresh;
  const counts = [
    fresh > 0 ? `новых туров на публикацию: ${fresh}` : '',
    edits > 0 ? `правок туров на сайте: ${edits}` : '',
  ].filter(Boolean).join(', ');
  const titles = p.items.slice(0, SIGNAL_TITLES_MAX)
    .map((i) => `«${i.title?.trim() ? escapeHtml(i.title.trim()) : 'без названия'}»`);
  const rest = p.items.length - SIGNAL_TITLES_MAX;
  return [
    '<b>Туры ждут проверки</b>',
    `Компания: ${p.partnerName?.trim() ? escapeLine(p.partnerName.trim()) : 'без названия'}`,
    `${counts.charAt(0).toUpperCase()}${counts.slice(1)}.`,
    ...titles,
    ...(rest > 0 ? [`и ещё ${rest}`] : []),
  ].join('\n');
}

export type EditSignalRun =
  | { status: 'ok'; claimed: number; partners: number; delivered: number; failed: number; reasons: string[] }
  | { status: 'db_error' };

function sqlState(err: unknown): string {
  return (err as { code?: string })?.code ?? 'нет';
}

export async function runTourEditSignal(): Promise<EditSignalRun> {
  let rows: ClaimedRow[];
  try {
    rows = (await pool.query<ClaimedRow>(EDIT_SIGNAL_CLAIM_SQL)).rows;
  } catch (err) {
    console.error('[tour-edit-signal] правки не захвачены, SQLSTATE', sqlState(err));
    return { status: 'db_error' };
  }

  const byPartner = new Map<string, PartnerEdits & { ids: string[] }>();
  for (const r of rows) {
    const group = byPartner.get(r.partner_id) ?? { partnerName: r.partner_name, items: [], ids: [] };
    group.items.push({ title: r.title, isNew: r.is_new === true });
    group.ids.push(r.id);
    byPartner.set(r.partner_id, group);
  }

  let delivered = 0;
  const reasons: string[] = [];
  // По одному: сообщения уходят в одну личку, и порядок сохраняется.
  for (const [partnerId, group] of byPartner) {
    const sent = await notifyAdminTourEdits(tourEditSignalText(group));
    if (sent.ok) {
      delivered++;
      continue;
    }
    reasons.push(sent.reason);
    console.error('[tour-edit-signal] сообщение о правках не доставлено, компания', partnerId, 'причина', sent.reason);
    try {
      await pool.query(EDIT_SIGNAL_RELEASE_SQL, [group.ids]);
    } catch (err) {
      // Захват остался: эти правки в следующий час не попадут, но видны в очереди.
      console.error('[tour-edit-signal] захват не снят, компания', partnerId, 'SQLSTATE', sqlState(err));
    }
  }

  return {
    status: 'ok',
    claimed: rows.length,
    partners: byPartner.size,
    delivered,
    failed: byPartner.size - delivered,
    reasons: [...new Set(reasons)],
  };
}
