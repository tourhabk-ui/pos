/**
 * GET /api/cron/kernel-worker
 *
 * Volcano OS — worker очереди ядра (вариант B задания 27.08: GitHub
 * Actions — только будильник, каноническое состояние и конкуренцию держит
 * PostgreSQL Kernel).
 *
 * Каждый прогон: sweep одобренных человеком инициатив в очередь ядра
 * (идемпотентно по ключу initiative:<id>) → дренаж очереди: захват через
 * FOR UPDATE SKIP LOCKED (два worker'а не возьмут одну задачу), сверка
 * payload по input_hash, pre_commit policy, эффект вне DB-транзакций,
 * независимое завершение каждого item.
 *
 * Честный контракт (как у /api/cron/evo): completed — всё исполненное
 * успешно; partial — часть items провалилась (HTTP 200, workflow краснеет
 * по телу); failed — сам worker упал. force-режимов и повышения класса
 * риска через query-параметры НЕТ по построению.
 *
 * URL: https://vedarai.ru/api/cron/kernel-worker?secret=<CRON_SECRET>
 */

import { NextRequest, NextResponse } from 'next/server';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { getCronSecret, diagnoseCronAuth } from '@/lib/auth/cron';
import { logAgentRun } from '@/lib/agents/run-logger';
import {
  drainInitiativeQueue,
  sweepApprovedInitiatives,
} from '@/lib/agents/kernel/adapters/initiative-tasks';
import { reapExpiredLeases } from '@/lib/agents/kernel/kernel';
import { claimCronWindow, shouldRun, leaseSkipBody } from '@/lib/agents/cron-lease';
import { withSpendAgent } from '@/lib/ai/usage-context';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const BATCH_LIMIT = 10;

export async function GET(request: NextRequest) {
  return withSpendAgent('kernel_worker', async () => {
  const secret = getCronSecret(request);

  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return NextResponse.json({ error: 'CRON_SECRET not configured' }, { status: 500 });
  }
  if (!timingSafeCompare(secret, cronSecret)) {
    return NextResponse.json({ error: 'Unauthorized', ...diagnoseCronAuth(request) }, { status: 401 });
  }

  const lease = await claimCronWindow('kernel-worker', 30, 'external');
  if (!shouldRun(lease)) return NextResponse.json(leaseSkipBody('kernel-worker', 30));

  const startedAt = new Date();

  try {
    // Жнец идёт ПЕРВЫМ: брошенная задача держит (capability, ресурс) по
    // индексу 920, и пока она висит, новая по тому же ресурсу не создастся.
    // Убрать её до sweep'а значит дать очереди шанс в этом же прогоне, а не
    // через полчаса.
    const reaped = await reapExpiredLeases();
    const sweep = await sweepApprovedInitiatives({ type: 'cron', id: 'kernel-worker' });
    const items = await drainInitiativeQueue(BATCH_LIMIT);

    const failedItems = items.filter((i) => !i.ok);
    const status = failedItems.length === 0 ? 'completed' : 'partial';
    const success = status === 'completed';

    const runLogged = await logAgentRun({
      agent_id: 'kernel_worker',
      status: success ? 'success' : 'partial',
      started_at: startedAt,
      duration_ms: Date.now() - startedAt.getTime(),
      items_processed: items.length,
      errors_count: failedItems.length,
      metadata: {
        swept: sweep.scanned,
        enqueued: sweep.outcomes.filter((o) => o.outcome === 'enqueued').length,
        rejected: sweep.outcomes.filter((o) => o.outcome === 'rejected').length,
        // Отложено суточным стопом LLM (PR 1b): строки остались assigned, это
        // не отказ — статус прогона от них не краснеет.
        deferred_budget: sweep.outcomes.filter((o) => o.outcome === 'deferred_budget').length,
        // Прибранные задачи видны в истории: их число — мера того, как часто
        // контейнер умирает посреди работы. Ноль здесь тоже факт.
        reaped: reaped.length,
        reaped_tasks: reaped.map((r) => r.id),
        task_ids: items.map((i) => i.taskId),
      },
    });

    return NextResponse.json({
      success,
      status,
      run_logged: runLogged,
      reaped,
      swept: sweep.scanned,
      enqueue_outcomes: sweep.outcomes,
      executed: items.filter((i) => i.ok).length,
      failed: failedItems.length,
      items,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const runLogged = await logAgentRun({
      agent_id: 'kernel_worker',
      status: 'failed',
      started_at: startedAt,
      duration_ms: Date.now() - startedAt.getTime(),
      errors_count: 1,
      error_msg: msg,
    });
    return NextResponse.json(
      { success: false, status: 'failed', run_logged: runLogged, error: msg },
      { status: 500 },
    );
  }
  });
}
