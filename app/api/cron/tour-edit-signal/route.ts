/**
 * GET /api/cron/tour-edit-signal (Authorization: Bearer <CRON_SECRET>)
 *
 * Раз в час на оператора — одно сообщение администратору о новых правках
 * туров на проверку (#3959, шаг 2 плана #3957, третий PR; lib/tours/edit-signal).
 *
 * Зовут два планировщика — супервизор start.js (SAFETY_JOBS, раз в час) и
 * шаг cron-safety-heartbeat.yml (каждые 30 мин); аренда окна 60 мин не даёт
 * прогнать сигнал дважды за час.
 *
 * Исходы: отказ базы — 500; хоть одно сообщение не доставлено — 502
 * (недоставленные правки уйдут в следующий час); иначе 200, и ноль правок —
 * норма.
 */
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { recordCronRun } from '@/lib/agents/cron-heartbeat';
import { getCronSecret, diagnoseCronAuth } from '@/lib/auth/cron';
import { claimCronWindow, shouldRun, leaseSkipBody } from '@/lib/agents/cron-lease';
import { runTourEditSignal } from '@/lib/tours/edit-signal';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const KEY = 'tour-edit-signal';
const WINDOW_MIN = 60;

export async function GET(req: Request) {
  const secret = getCronSecret(req);
  if (!process.env.CRON_SECRET) return Response.json({ error: 'CRON_SECRET not configured' }, { status: 500 });
  if (!timingSafeCompare(secret, process.env.CRON_SECRET)) return Response.json({ error: 'Unauthorized', ...diagnoseCronAuth(req) }, { status: 401 });

  const lease = await claimCronWindow(KEY, WINDOW_MIN, 'external');
  if (!shouldRun(lease)) return Response.json(leaseSkipBody(KEY, WINDOW_MIN));

  const started = Date.now();
  const r = await runTourEditSignal();
  if (r.status !== 'ok') {
    // SQLSTATE — в логе модуля; прогон с отказом базы не «успех».
    recordCronRun(KEY, started, 'failed', { error: 'db_error' });
    return Response.json({ success: false, duration_ms: Date.now() - started, ...r }, { status: 500 });
  }
  if (r.failed > 0) {
    recordCronRun(KEY, started, r.delivered > 0 ? 'partial' : 'failed', { items: r.delivered, error: 'not_delivered' });
    return Response.json({ success: false, duration_ms: Date.now() - started, ...r }, { status: 502 });
  }
  recordCronRun(KEY, started, 'success', { items: r.delivered });
  return Response.json({ success: true, duration_ms: Date.now() - started, ...r });
}
