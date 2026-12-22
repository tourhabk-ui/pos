/**
 * GET /api/cron/seat-requests-expire (Authorization: Bearer <CRON_SECRET>)
 *
 * Закрыть запросы мест, на которые оператор не ответил за 2 часа, и сообщить
 * туристам (lib/seat-requests/service, expireOverdue). Зовёт
 * cron-safety-heartbeat.yml каждые 30 минут.
 *
 * Срок и без уборщика виден читателям — страница статуса считает его от
 * deadline_at, — поэтому опоздание планировщика не показывает туристу «ждём»
 * через три часа. Уборщик нужен для базы и для сообщения в мессенджер.
 *
 * Здесь же — заявки на жильё, на которые хозяин не ответил в срок (#4479,
 * lib/stay/owner-silence-notice). Отказ одной половины другую не отменяет, но
 * прогон с отказом — не «успех».
 */

import { timingSafeCompare } from '@/lib/security/timing-safe';
import { recordCronRun } from '@/lib/agents/cron-heartbeat';
import { getCronSecret, diagnoseCronAuth } from '@/lib/auth/cron';
import { expireOverdue } from '@/lib/seat-requests/service';
import { runStayOwnerSilence } from '@/lib/stay/owner-silence-notice';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: Request) {
  const secret = getCronSecret(req);
  if (!process.env.CRON_SECRET) return Response.json({ error: 'CRON_SECRET not configured' }, { status: 500 });
  if (!timingSafeCompare(secret, process.env.CRON_SECRET)) return Response.json({ error: 'Unauthorized', ...diagnoseCronAuth(req) }, { status: 401 });

  const started = Date.now();
  const staysRun = runStayOwnerSilence().catch((e: unknown) => {
    const code = (e as { code?: unknown })?.code;
    console.error('[seat-requests-expire] заявки на жильё без ответа не обработаны, SQLSTATE', typeof code === 'string' ? code : 'нет');
    return null;
  });
  try {
    const r = await expireOverdue();
    const stays = await staysRun;
    if (!stays) {
      recordCronRun('seat-requests-expire', started, 'failed', { error: 'stay_silence' });
      return Response.json({ success: false, error: 'stay_silence', duration_ms: Date.now() - started, ...r }, { status: 500 });
    }
    // Не дошло туристу — не провал прогона: страница статуса честна и без
    // сообщения. Но число названо, а не спрятано.
    recordCronRun('seat-requests-expire', started, 'success', { items: r.expired + stays.picked });
    return Response.json({ success: true, duration_ms: Date.now() - started, ...r, stays });
  } catch (e) {
    await staysRun;
    const msg = (e as Error).message;
    console.error('[seat-requests-expire] прогон не удался:', msg);
    recordCronRun('seat-requests-expire', started, 'failed', { error: msg });
    return Response.json({ success: false, error: msg, duration_ms: Date.now() - started }, { status: 500 });
  }
}
