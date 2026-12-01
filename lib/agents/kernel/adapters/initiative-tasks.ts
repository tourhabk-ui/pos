/**
 * Volcano OS — контур инициатив: enqueue и worker.
 *
 * Модель автономии 27.08: человек не подтверждает повседневные действия.
 * Инициатива с capability `initiative.<action_type>` либо разрешена явной
 * строкой реестра policy и исполняется worker'ом автоматически, либо
 * отклоняется со следом (rejected-задача + policy_denied). Generic-safe
 * `initiative.execute` удалён: за одним именем скрывались действия разных
 * классов риска — от Telegram-дайджеста до блокировки пользователей.
 *
 * Payload остаётся в agent_approvals (legacy-хранилище): kernel-задача
 * держит устойчивую ссылку resource=agent_approval:<id>, а worker перед
 * эффектом СВЕРЯЕТ action_type и input_hash — изменившийся контекст не
 * исполняется.
 *
 * Идемпотентность: ключ initiative:<approval_id>. Пока задача активна или
 * успешна — второй enqueue возвращает существующую (двойного исполнения
 * нет по построению БД, миграция 918); после провала ключ свободен, и
 * следующий проход честно заводит новую попытку (ретрай-бюджет держит
 * бухгалтерия agent_approvals: retry_count, статусы done/failed).
 *
 * Суточный стоп трат LLM (PR 1b серии «ядро», 29.11) — временный отказ, не
 * запрет: инициатива, чей исполнитель зовёт модель (spendsLlm в реестре),
 * при закрытом стопе ОТКЛАДЫВАЕТСЯ. Строка agent_approvals остаётся
 * assigned, в execution_notes дописывается маркер deferred_by=llm_budget
 * (прежние заметки не теряются), а sweep берёт такие строки и за окном 168 ч.
 * Стоп открылся — инициатива встаёт в очередь, маркер снимается.
 */

import { pool } from '@/lib/db-pool';
import { hashInput } from '../governed-action';
import { beginEffect, commitEffect, failEffect } from '../effects';
import {
  appendEvent,
  claimNextTask,
  createTask,
  transition,
} from '../kernel';
import { decidePolicy, CAPABILITY_REGISTRY } from '../policy';
import { readBudgetState } from '../llm-budget';
import { llmBudgetKernelEnabled } from '@/lib/ai/daily-budget';
import type { TrustedPrincipal } from '../types';

export interface ApprovalPayload {
  id: string;
  action_type: string;
  description: string;
  context: Record<string, unknown>;
  executor_agent_id: string | null;
  executor_name: string | null;
  due_date: string | null;
  /**
   * Заметки исполнения (TEXT). Нужны, чтобы отложить по бюджету, не затерев
   * прежнее, и снять маркер потом. Нет поля — читаются одним SELECT.
   */
  execution_notes?: string | null;
}

export type EnqueueOutcome =
  | { outcome: 'enqueued'; taskId: string }
  | { outcome: 'already_active'; taskId: string }
  | { outcome: 'already_done'; taskId: string }
  | { outcome: 'rejected'; taskId: string; reason: string }
  /** Закрыт суточный стоп LLM: строка осталась assigned, задачи нет. */
  | { outcome: 'deferred_budget'; reason: string };

const WORKER_PRINCIPAL: TrustedPrincipal = { type: 'cron', id: 'kernel-worker' };

export function initiativeCapability(actionType: string): string {
  return `initiative.${actionType}`;
}

export function initiativeInputHash(p: Pick<ApprovalPayload, 'action_type' | 'context'>): string {
  return hashInput({ action_type: p.action_type, context: p.context });
}

/** Разрешённые capabilities инициатив — производная реестра policy. */
export function allowedInitiativeCapabilities(): string[] {
  return Object.keys(CAPABILITY_REGISTRY).filter((c) => c.startsWith('initiative.'));
}

// ── Маркер отложенного по бюджету ─────────────────────────────────────────

const BUDGET_MARK = 'llm_budget';
const MARK_KEYS = ['deferred_by', 'deferred_reason', 'deferred_at', 'deferred_prev_notes'] as const;

function parseNotesObject(notes: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(notes);
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    // Не JSON — обычный текст заметок; это не отказ, а другой вид заметок.
    return null;
  }
}

/**
 * Заметки с маркером «отложено по бюджету». Прежнее не теряется: JSON-объект
 * получает ключи deferred_*, иной текст оборачивается целиком в
 * deferred_prev_notes. Маркер уже стоит — null: писать нечего, повторный
 * sweep ничего не накапливает.
 */
export function withBudgetDeferMark(notes: string | null | undefined, reason: string, atIso: string): string | null {
  const mark = { deferred_by: BUDGET_MARK, deferred_reason: reason, deferred_at: atIso };
  if (notes == null || notes.trim() === '') return JSON.stringify(mark);
  const obj = parseNotesObject(notes);
  if (obj) return obj.deferred_by === BUDGET_MARK ? null : JSON.stringify({ ...obj, ...mark });
  return JSON.stringify({ ...mark, deferred_prev_notes: notes });
}

/**
 * Заметки без маркера или null, если снимать нечего. Обёртка возвращает
 * исходный текст; у JSON-объекта остаются все прежние поля (retry_scheduled
 * и т. п.), пустой объект — NULL. Не разобралось — не трогаем.
 */
export function withoutBudgetDeferMark(notes: string | null | undefined): { notes: string | null } | null {
  if (notes == null) return null;
  const obj = parseNotesObject(notes);
  if (!obj || obj.deferred_by !== BUDGET_MARK) return null;
  const rest: Record<string, unknown> = { ...obj };
  for (const k of MARK_KEYS) delete rest[k];
  const prev = obj.deferred_prev_notes;
  if (typeof prev === 'string') {
    // Обёртка: вернуть сырой текст. Если рядом появились чужие поля —
    // вернуть текст значило бы их потерять, поэтому не трогаем.
    return Object.keys(rest).length === 0 ? { notes: prev } : null;
  }
  return { notes: Object.keys(rest).length === 0 ? null : JSON.stringify(rest) };
}

async function currentNotes(approval: ApprovalPayload): Promise<string | null> {
  if (approval.execution_notes !== undefined) return approval.execution_notes;
  const { rows } = await pool.query<{ execution_notes: string | null }>(
    `SELECT execution_notes FROM agent_approvals WHERE id = $1`,
    [approval.id],
  );
  return rows[0]?.execution_notes ?? null;
}

/** Записать заметки, только пока строка assigned: исполнитель мог сменить статус. */
async function writeNotesIfAssigned(approvalId: string, notes: string | null, what: string): Promise<void> {
  try {
    await pool.query(
      `UPDATE agent_approvals SET execution_notes = $2
       WHERE id = $1 AND execution_status = 'assigned'`,
      [approvalId, notes],
    );
  } catch (err) {
    console.error(`[initiative-tasks] ${what} не записан для ${approvalId}:`, err instanceof Error ? err.message : String(err));
  }
}

async function deferByBudget(approval: ApprovalPayload, reason: string): Promise<void> {
  let notes: string | null;
  try {
    notes = await currentNotes(approval);
  } catch (err) {
    // Не прочитали прежние заметки — не пишем: затёрли бы их. Строка всё
    // равно остаётся assigned и не помечена failed.
    console.error(`[initiative-tasks] заметки ${approval.id} не прочитаны — маркер бюджета не поставлен:`, err instanceof Error ? err.message : String(err));
    return;
  }
  const next = withBudgetDeferMark(notes, reason, new Date().toISOString());
  if (next !== null) await writeNotesIfAssigned(approval.id, next, 'маркер бюджета');
}

async function clearBudgetDefer(approval: ApprovalPayload): Promise<void> {
  let notes: string | null;
  try {
    notes = await currentNotes(approval);
  } catch (err) {
    console.error(`[initiative-tasks] заметки ${approval.id} не прочитаны — маркер бюджета не снят:`, err instanceof Error ? err.message : String(err));
    return;
  }
  const cleared = withoutBudgetDeferMark(notes);
  if (cleared) await writeNotesIfAssigned(approval.id, cleared.notes, 'снятие маркера бюджета');
}

/**
 * Поставить одобренную инициативу в очередь ядра. Идемпотентно: повторный
 * вызов при живой/успешной задаче ничего не создаёт. Закрыт суточный стоп
 * LLM, а исполнитель зовёт модель — отложить: задачи нет, строка остаётся
 * assigned с маркером, не failed.
 */
export async function enqueueInitiative(
  approval: ApprovalPayload,
  principal: TrustedPrincipal,
): Promise<EnqueueOutcome> {
  const capability = initiativeCapability(approval.action_type);
  const admission = await decidePolicy({ principal, capability, phase: 'admission' });

  if (admission.decision === 'deny' && admission.code === 'llm_budget') {
    await deferByBudget(approval, admission.reason);
    return { outcome: 'deferred_budget', reason: admission.reason };
  }

  if (admission.decision === 'deny') {
    const denied = await createTask({
      principal: `${principal.type}:${principal.id}`,
      capability,
      risk: 'forbidden',
      state: 'rejected',
      resource: { type: 'agent_approval', id: approval.id },
      details: { policy: admission.reason },
    });
    const task = denied.created ? denied.task : denied.existing;
    await appendEvent(task.id, 'kernel', 'policy_denied', { reason: admission.reason, phase: 'admission' });
    // Строка approvals помечается failed с причиной — очередь не копит
    // навечно то, что policy не пропустит никогда.
    await pool.query(
      `UPDATE agent_approvals
       SET execution_status = 'failed', execution_notes = $2, completed_at = NOW()
       WHERE id = $1`,
      [approval.id, JSON.stringify({ rejected_by_policy: admission.reason, kernel_task_id: task.id })],
    ).catch(() => undefined);
    return { outcome: 'rejected', taskId: task.id, reason: admission.reason };
  }

  const created = await createTask({
    principal: `${principal.type}:${principal.id}`,
    capability,
    risk: 'safe',
    state: 'queued',
    resource: { type: 'agent_approval', id: approval.id },
    idempotencyKey: `initiative:${approval.id}`,
    inputHash: initiativeInputHash(approval),
  });
  // Стоп открылся (или не закрывался): маркер прошлого отлагательства не
  // нужен. Снимается и при already_active / already_done — строка могла
  // стоять в очереди ещё до стопа и получить маркер на sweep при стопе.
  await clearBudgetDefer(approval);
  if (created.created) return { outcome: 'enqueued', taskId: created.task.id };
  return created.existing.state === 'succeeded'
    ? { outcome: 'already_done', taskId: created.existing.id }
    : { outcome: 'already_active', taskId: created.existing.id };
}

/**
 * Sweep: все одобренные ЧЕЛОВЕКОМ и назначенные инициативы — в очередь
 * ядра. Читается без FOR UPDATE намеренно: дедуп держит идемпотентность
 * ядра (ключ initiative:<id>), два конкурентных sweep'а не создадут двух
 * задач по построению.
 *
 * Отложенные по бюджету берутся и за окном windowHours, но после остальных:
 * LIMIT 50 не отдаётся целиком давно отложенным LLM-строкам, пока стоп
 * закрыт. Маркер ищется LIKE, без регэкспа и ::jsonb — невалидный текст
 * заметок запрос не роняет; «_» в LIKE — любой символ, шаблон чуть шире
 * задуманного, это безвредно.
 */
export async function sweepApprovedInitiatives(
  principal: TrustedPrincipal,
  windowHours = 168,
): Promise<{ scanned: number; outcomes: EnqueueOutcome[] }> {
  const { rows } = await pool.query<ApprovalPayload>(
    `SELECT id, action_type, description, context,
            executor_agent_id, executor_name, due_date, execution_notes
     FROM agent_approvals
     WHERE status = 'approved'
       AND execution_status = 'assigned'
       AND (
         created_at >= NOW() - ($1 || ' hours')::interval
         OR (
           execution_notes IS NOT NULL
           AND execution_notes LIKE '{%'
           AND execution_notes LIKE '%"deferred_by":"llm_budget"%'
         )
       )
     ORDER BY CASE
       WHEN execution_notes LIKE '%"deferred_by":"llm_budget"%' THEN 1
       ELSE 0
     END ASC, created_at ASC
     LIMIT 50`,
    [windowHours],
  );
  const outcomes: EnqueueOutcome[] = [];
  for (const row of rows) {
    outcomes.push(await enqueueInitiative(row, principal));
  }
  return { scanned: rows.length, outcomes };
}

export interface WorkerItemResult {
  taskId: string;
  approvalId: string | null;
  capability: string;
  ok: boolean;
  detail: string;
}

/**
 * Дренаж очереди: claimNextTask по каждой разрешённой capability (SKIP
 * LOCKED — два worker'а не возьмут одну задачу), payload из agent_approvals
 * со сверкой хэша, pre_commit policy, эффект ВНЕ транзакций, независимое
 * завершение каждого item.
 *
 * Закрыт суточный стоп LLM — capability, чей исполнитель зовёт модель, не
 * захватывается: её задачи ждут в queued, а не уходят в failed_terminal.
 * Остаётся узкое окно: стоп закрылся между этой проверкой и вызовом модели —
 * исполнитель вернёт ошибку, задача уйдёт в failed_terminal, как и раньше.
 */
async function llmBudgetStoppedForDrain(): Promise<boolean> {
  if (!llmBudgetKernelEnabled()) return false;
  try {
    return (await readBudgetState()).stopped;
  } catch (err) {
    console.error('[kernel-worker] снимок бюджета LLM не прочитан — очередь без проверки бюджета:', err instanceof Error ? err.message : String(err));
    return false;
  }
}

export async function drainInitiativeQueue(limit = 10): Promise<WorkerItemResult[]> {
  const { executeInitiativeEffect } = await import('@/lib/agents/execution/initiative-executor');
  const results: WorkerItemResult[] = [];
  let budgetStopped: boolean | null = null;

  for (const capability of allowedInitiativeCapabilities()) {
    if (CAPABILITY_REGISTRY[capability]?.spendsLlm) {
      budgetStopped ??= await llmBudgetStoppedForDrain();
      if (budgetStopped) continue;
    }
    while (results.length < limit) {
      const task = await claimNextTask(capability, 'cron:kernel-worker', 240);
      if (!task) break;

      const finish = async (ok: boolean, detail: string, terminal: 'succeeded' | 'failed_terminal') => {
        await transition(task.id, 'running', terminal, 'cron:kernel-worker', { summary: detail });
        results.push({ taskId: task.id, approvalId: task.resource_id, capability, ok, detail });
      };

      const approvalId = task.resource_id;
      if (!approvalId) {
        await finish(false, 'у задачи нет ссылки на payload (resource_id пуст)', 'failed_terminal');
        continue;
      }

      const { rows } = await pool.query<ApprovalPayload>(
        `SELECT id, action_type, description, context,
                executor_agent_id, executor_name, due_date
         FROM agent_approvals WHERE id = $1`,
        [approvalId],
      );
      const payload = rows[0];
      if (!payload) {
        await finish(false, `payload agent_approvals ${approvalId} не найден`, 'failed_terminal');
        continue;
      }
      if (initiativeCapability(payload.action_type) !== capability) {
        await finish(false, `action_type '${payload.action_type}' не совпадает с capability задачи`, 'failed_terminal');
        continue;
      }
      if (task.input_hash && initiativeInputHash(payload) !== task.input_hash) {
        await finish(false, 'контекст инициативы изменился после постановки в очередь', 'failed_terminal');
        continue;
      }

      const precommit = await decidePolicy({
        principal: WORKER_PRINCIPAL,
        capability,
        resource: { type: 'agent_approval', id: approvalId },
        taskId: task.id,
        phase: 'pre_commit',
      });
      if (precommit.decision === 'deny') {
        await appendEvent(task.id, 'kernel', 'policy_denied', { reason: precommit.reason, phase: 'pre_commit' });
        await finish(false, `policy отклонила перед эффектом: ${precommit.reason}`, 'failed_terminal');
        continue;
      }

      await appendEvent(task.id, 'cron:kernel-worker', 'effect_started', { approval_id: approvalId });
      // Durable intent ДО вызова эффекта (P3, 922): один эффект на задачу —
      // claimNextTask (SKIP LOCKED) уже гарантирует, что задачу забирает
      // ровно один worker, поэтому effectKey = id задачи.
      const beginResult = await beginEffect(task.id, task.id, { approval_id: approvalId, action_type: payload.action_type });
      try {
        const result = await executeInitiativeEffect({
          approval_id: payload.id,
          executor_agent_id: payload.executor_agent_id ?? 'kernel-worker',
          action_type: payload.action_type,
          description: payload.description,
          context: payload.context ?? {},
          due_date: payload.due_date ?? '',
        });
        await appendEvent(task.id, 'cron:kernel-worker', 'effect_committed', {
          approval_id: approvalId,
          changes: result.changes_made.length,
          errors: result.errors.length,
        });
        if (result.success) {
          // Инициатива породила PR → child-задача code.merge с общим trace:
          // жизненный цикл PR ведёт merge-gate, связь видна в панели.
          const prLine = result.changes_made.find((c) => /^PR #\d+ создан/.test(c));
          const prNum = prLine ? parseInt(prLine.match(/^PR #(\d+)/)?.[1] ?? '', 10) : NaN;
          if (!Number.isNaN(prNum)) {
            const { ensureCodeMergeTask } = await import('./code-merge-task');
            const repo = `${process.env.GITHUB_OWNER ?? 'tourhabk-ui'}/${process.env.GITHUB_REPO ?? 'pos'}`;
            await ensureCodeMergeTask(repo, prNum, payload.description.slice(0, 120), {
              parentTaskId: task.id,
              traceId: task.trace_id,
            }).catch((err) => console.error('[kernel-worker] child code.merge не заведён:', err instanceof Error ? err.message : err));
          }
          if (beginResult.outcome === 'started') {
            await commitEffect(beginResult.effect.id, Number.isNaN(prNum) ? null : `PR #${prNum}`, { changes: result.changes_made.length });
          }
          await finish(true, `${payload.action_type}: изменений ${result.changes_made.length}`, 'succeeded');
        } else {
          if (beginResult.outcome === 'started') {
            await failEffect(beginResult.effect.id, result.errors[0] ?? 'инициатива провалена без описания');
          }
          await finish(false, result.errors[0] ?? 'инициатива провалена без описания', 'failed_terminal');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (beginResult.outcome === 'started') {
          await failEffect(beginResult.effect.id, msg);
        }
        await finish(false, `эффект упал: ${msg}`, 'failed_terminal');
      }
    }
  }
  return results;
}
