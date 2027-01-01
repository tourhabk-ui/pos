/**
 * Нажатия на контакты исполнителей за окно, по видам канала (#4951).
 *
 * Источник — шаг `partner_contact` маяка: карточка тура, страница компании,
 * планер. Нажатие — не звонок и не заявка: что было дальше, Ведар не знает.
 * Повтор того же канала за час тем же визитом вторым не пишется (приёмник).
 * До выката #4951 канал не записывался — такие строки идут числом `unnamed`.
 */
import { pool } from '@/lib/db-pool';
import { CONTACT_CHANNELS, type ContactChannel } from '@/lib/funnel/contact-channel';
import { WINDOW_SQL, measure, windowParams, type FunnelExecutor, type FunnelWindow } from '@/lib/analytics/funnel-window';

export interface ContactClicks {
  total: number;
  by_channel: Array<{ channel: ContactChannel; n: number }>;
  /** Нажатия, у которых вид канала не записан. */
  unnamed: number;
}

/** null — замер не удался; ноль нажатий — это `total: 0`. */
export async function loadContactClicks(w: FunnelWindow, exec: FunnelExecutor = pool): Promise<ContactClicks | null> {
  const res = await measure('funnel_events.partner_contact', async () => (await exec.query<{ channel: string | null; n: number }>(
    `SELECT source AS channel, COUNT(*)::int AS n FROM funnel_events
      WHERE step = 'partner_contact' AND is_self = FALSE AND ${WINDOW_SQL}
      GROUP BY source`,
    windowParams(w),
  )).rows);
  if (res.failed || !res.value) return null;
  const rows = res.value;
  const total = rows.reduce((s, r) => s + r.n, 0);
  const by_channel = CONTACT_CHANNELS
    .map((channel) => ({ channel, n: rows.find((r) => r.channel === channel)?.n ?? 0 }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n);
  return { total, by_channel, unnamed: total - by_channel.reduce((s, x) => s + x.n, 0) };
}
