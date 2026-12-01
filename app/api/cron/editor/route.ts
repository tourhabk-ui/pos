import { runEditor } from '@/lib/agents/editor';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { logAgentRun } from '@/lib/agents/run-logger';
import { getCronSecret } from '@/lib/auth/cron';
import { readAgentBriefing } from '@/lib/agents/warmup';
import { smokeTestEditorWrites } from '@/lib/agents/smoke-test';
import { runWithUsageTracking } from '@/lib/ai/usage-context';
import { BUDGET_STOP_SKIP_REASON, isCronBudgetStopped } from '@/lib/agents/budget-stop-skip';

/**
 * GET /api/cron/editor
 * AI-редактор описаний туров: находит туры с короткими описаниями,
 * переписывает через AI, сохраняет в route_description_cache.
 * Запускать раз в сутки (ночью, ~02:00 UTC).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const secret = getCronSecret(req);

  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return Response.json({ error: 'CRON_SECRET not configured' }, { status: 500 });
  }
  if (!timingSafeCompare(secret, cronSecret)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const started_at = new Date();
  try {
    // Суточный стоп LLM закрыт (шаг 3 серии «ядро»): модель не напишет ни одного
    // описания. Редактор и дымовая проверка не запускаются — иначе каждый
    // маршрут очереди записал бы «все провайдеры отказали», а проверка подняла
    // бы тревогу о том, чего не было.
    if (await isCronBudgetStopped('editor')) {
      void logAgentRun({
        agent_id: 'editor',
        status: 'partial',
        started_at,
        duration_ms: Date.now() - started_at.getTime(),
        items_processed: 0,
        items_created: 0,
        metadata: { skip_reason: BUDGET_STOP_SKIP_REASON },
      });
      return Response.json({ success: true, skipped: BUDGET_STOP_SKIP_REASON });
    }

    // Warm-up: read platform briefing + own run history before editing.
    // Provides context so the agent knows what was already processed.
    const briefing = await readAgentBriefing('editor');
    const { result, usage } = await runWithUsageTracking('editor', () => runEditor(briefing));

    // Smoke test: проверяет конкретные строки по ID — не просто updated_at за период.
    // Telegram fire-and-forget внутри, logAgentRun пишет в DB независимо от Telegram.
    const smoke = await smokeTestEditorWrites(
      result.improved ?? 0,
      result.improved_ids ?? [],
      result.processed ?? 0,
      result.errors ?? 0,
      result.error_samples ?? [],
      result.no_source ?? 0,
    );

    // DB-запись всегда, независимо от результата Telegram (он уже ушёл выше как void)
    void logAgentRun({
      agent_id: 'editor',
      // Три исхода, а не два (§4.0). Прежде здесь стояло smoke.passed, и
      // отказ БД, непроверяемое заявление и полный провал генерации все
      // записывались как 'success' — а эта же строка кормит проверки
      // Watchdog, так что сломанный Editor выглядел работающим до конца пути.
      status: smoke.verdict === 'passed' ? 'success'
        : smoke.verdict === 'unknown' ? 'partial'
        : 'failed',
      started_at,
      duration_ms: Date.now() - started_at.getTime(),
      items_processed: result.processed,
      items_created: result.improved,
      error_msg: smoke.verdict === 'passed' ? undefined : smoke.message,
      metadata: { ...result as unknown as Record<string, unknown>, smoke_kind: smoke.kind } as Record<string, unknown>,
      prompt_tokens: usage.prompt_tokens,
      completion_tokens: usage.completion_tokens,
      llm_calls: usage.llm_calls,
      estimated_cost_usd: usage.estimated_cost_usd,
    });
    return Response.json({
      success: smoke.verdict !== 'failed',
      smoke: smoke.kind,
      smoke_verdict: smoke.verdict,
      ...result,
    });
  } catch (err) {
    void logAgentRun({
      agent_id: 'editor',
      status: 'failed',
      started_at,
      duration_ms: Date.now() - started_at.getTime(),
      errors_count: 1,
      error_msg: err instanceof Error ? err.message : String(err),
    });
    return Response.json(
      { error: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 },
    );
  }
}
