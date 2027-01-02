/**
 * GET /api/cron/retention-purge — уборка технических журналов старше срока
 * хранения (#3388, п. 2, шаг 2). Правило и список таблиц —
 * `lib/legal/retention-purge.ts`.
 *
 * По умолчанию сухой прогон: только счёт, сколько строк попало бы под
 * удаление или обезличивание, — в базу ничего не пишется. `?apply=1` —
 * уборка пачками и запись в журнал `retention_purge_log`. В ответе только
 * таблицы и числа.
 *
 * До уборки досчитывается суточный итог ИИ-программ (#4947): имя программы
 * уборка удаляет, и сутки, не попавшие в итог, посчитать потом не по чему.
 * Упавшие сутки — отказ прогона, не «никто не приходил».
 *
 * Под CRON_SECRET; зовётся суточным шагом `.github/workflows/cron-client-errors.yml`.
 */
import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db-pool';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { getCronSecret } from '@/lib/auth/cron';
import { runRetentionPurge } from '@/lib/legal/retention-purge';
import { rollupAgentClients, type RollupResult } from '@/lib/mcp/agent-clients';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function GET(request: NextRequest) {
  const secret = getCronSecret(request);
  if (!timingSafeCompare(secret, process.env.CRON_SECRET ?? '')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const apply = request.nextUrl.searchParams.get('apply') === '1';
  let agents: (RollupResult & { state: 'done' | 'failed' }) | { state: 'dry' | 'failed'; reason?: string } = { state: 'dry' };
  if (apply) {
    try {
      const r = await rollupAgentClients(new Date());
      agents = { state: r.failed.length > 0 ? 'failed' : 'done', ...r };
    } catch (err) {
      const reason = `${(err as { code?: string })?.code ?? 'нет SQLSTATE'}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200);
      console.error('[retention-purge] итог ИИ-программ не досчитан:', reason);
      agents = { state: 'failed', reason };
    }
  }
  const run = await runRetentionPurge((sql, params) => pool.query(sql, params), { apply });
  return NextResponse.json({ ok: run.failed === 0 && agents.state !== 'failed', probe: 'retention_purge_v1', collected_at: new Date().toISOString(), ...run, agent_clients: agents });
}
