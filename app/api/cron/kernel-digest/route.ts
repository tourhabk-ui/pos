/**
 * GET /api/cron/kernel-digest — утренняя сводка ядра владельцу в Telegram
 * (шаг 5 серии «ядро», 30.11). Сборка текста — lib/agents/kernel-digest.ts;
 * модель не зовётся.
 *
 * Ног две: супервизор контейнера (start.js) и шаг cron-safety-heartbeat.yml,
 * обе каждые 30 минут. Сама сводка уходит раз в камчатские сутки, в окно
 * 08:30–12:00 КМЧ. От дубля держат две вещи: аренда получасового окна и
 * отметка «отправлено» в журнале прогонов (`metadata.delivered`).
 *
 * `?dry=1` — собрать и вернуть текст, ничего не отправляя. Идёт до аренды:
 * иначе пробный вызов утром занял бы окно, и настоящая сводка в этом получасе
 * не ушла бы.
 *
 * Исход:
 *  - 401 — нет секрета;
 *  - 200 — отправлено, либо названный пропуск: выключено, окно занято другим
 *    планировщиком, вне окна, уже отправлено сегодня. У отправленного
 *    `marked: false` значит, что отметка в журнал не записалась и через
 *    полчаса сводка придёт второй раз;
 *  - 502 — Telegram не принял, журнал отправок не прочитался или сводка не
 *    собралась. Прогон `failed`, следующий вызов в окне повторит.
 *
 * Тело ответа печатается в лог Actions, поэтому текста сводки в нём нет.
 */
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { getCronSecret, diagnoseCronAuth } from '@/lib/auth/cron';
import { claimCronWindow, shouldRun, leaseSkipBody } from '@/lib/agents/cron-lease';
import { recordCronRun } from '@/lib/agents/cron-heartbeat';
import { logAgentRun } from '@/lib/agents/run-logger';
import { notifyOwnerKernelDigest } from '@/lib/telegram/admin-notify';
import {
  KERNEL_DIGEST_AGENT_ID, buildKernelDigest, isKernelDigestWindow, kernelDigestAlreadySent,
  kernelDigestCounts, kernelDigestDate, kernelDigestEnabled, readKernelDigestData,
} from '@/lib/agents/kernel-digest';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const WINDOW_MIN = 30;

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 300);

export async function GET(req: Request) {
  const secret = getCronSecret(req);
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return Response.json({ error: 'CRON_SECRET not configured' }, { status: 500 });
  if (!timingSafeCompare(secret, cronSecret)) {
    return Response.json({ error: 'Unauthorized', ...diagnoseCronAuth(req) }, { status: 401 });
  }

  const startedMs = Date.now();
  if (!kernelDigestEnabled()) {
    recordCronRun(KERNEL_DIGEST_AGENT_ID, startedMs, 'success', { items: 0, metadata: { skip_reason: 'disabled' } });
    return Response.json({ ok: true, skipped: 'disabled' });
  }

  // Пробный прогон — до аренды: окно он не занимает и ничего не пишет.
  if (new URL(req.url).searchParams.get('dry') === '1') {
    try {
      const now = new Date();
      const { text, quiet } = buildKernelDigest(await readKernelDigestData(now), now);
      return Response.json({ ok: true, dry: true, quiet, text });
    } catch (err) {
      console.error('[kernel-digest] пробная сводка не собрана:', errText(err));
      return Response.json({ ok: false, dry: true, error: 'Сводка не собрана' }, { status: 502 });
    }
  }

  // `held` — окно отрабатывает другой планировщик. `unknown` (база не ответила
  // при аренде) — работаем: от дубля держит отметка «отправлено» ниже.
  const lease = await claimCronWindow(KERNEL_DIGEST_AGENT_ID, WINDOW_MIN, 'external');
  if (!shouldRun(lease)) return Response.json(leaseSkipBody(KERNEL_DIGEST_AGENT_ID, WINDOW_MIN));

  const now = new Date();
  if (!isKernelDigestWindow(now)) {
    recordCronRun(KERNEL_DIGEST_AGENT_ID, startedMs, 'success', { items: 0, metadata: { skip_reason: 'outside_window' } });
    return Response.json({ ok: true, skipped: 'outside_window' });
  }

  const digestDate = kernelDigestDate(now);
  const notDelivered = { digest_date: digestDate, delivered: false };

  try {
    let alreadySent: boolean;
    try {
      alreadySent = await kernelDigestAlreadySent(digestDate);
    } catch (err) {
      // Не знаем, уходила ли сводка: лучше пропустить, чем прислать дважды.
      const code = (err as { code?: string })?.code ?? 'нет';
      console.error(`[kernel-digest] журнал отправок не прочитался: sqlstate=${code}`, errText(err));
      recordCronRun(KERNEL_DIGEST_AGENT_ID, startedMs, 'failed', {
        error: `журнал отправок не прочитался: sqlstate=${code}`, metadata: notDelivered,
      });
      return Response.json({ ok: false, error: 'Журнал отправок не прочитался' }, { status: 502 });
    }
    if (alreadySent) {
      recordCronRun(KERNEL_DIGEST_AGENT_ID, startedMs, 'success', {
        items: 0, metadata: { skip_reason: 'already_sent', digest_date: digestDate },
      });
      return Response.json({ ok: true, skipped: 'already_sent', digest_date: digestDate });
    }

    const data = await readKernelDigestData(now);
    const { text, quiet } = buildKernelDigest(data, now);
    const sent = await notifyOwnerKernelDigest(text);
    if (!sent.ok) {
      recordCronRun(KERNEL_DIGEST_AGENT_ID, startedMs, 'failed', { error: sent.reason, metadata: notDelivered });
      return Response.json({ ok: false, reason: sent.reason }, { status: 502 });
    }
    // Отметка пишется после ответа Telegram и до ответа крона: следующий вызов
    // обязан её увидеть. Текста сводки в ней нет — только числа и флаги.
    const marked = await logAgentRun({
      agent_id: KERNEL_DIGEST_AGENT_ID, status: 'success', started_at: new Date(startedMs), duration_ms: Date.now() - startedMs,
      items_processed: 1, items_created: 1,
      metadata: { digest_date: digestDate, delivered: true, quiet, ...kernelDigestCounts(data) },
    });
    // Отметка не записалась — следующий вызов в окне пришлёт сводку ещё раз.
    // Причину отказа записи пишет в лог сам журнал; здесь исход назван в ответе.
    if (!marked) console.error('[kernel-digest] сводка доставлена, отметка не записалась: возможен повтор в следующем получасе');
    return Response.json({ ok: true, delivered: true, quiet, digest_date: digestDate, marked });
  } catch (err) {
    console.error('[kernel-digest] сводка не собрана:', errText(err));
    recordCronRun(KERNEL_DIGEST_AGENT_ID, startedMs, 'failed', { error: errText(err), metadata: notDelivered });
    return Response.json({ ok: false, error: 'Сводка не собрана' }, { status: 502 });
  }
}
