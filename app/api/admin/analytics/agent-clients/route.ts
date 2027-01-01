/**
 * GET /api/admin/analytics/agent-clients — какие ИИ-программы возвращаются за 30
 * закрытых камчатских суток, что зовут и что из выданного открыл человек (#4947).
 * Счёт — lib/mcp/agent-clients. Только администратору, только чтение.
 */
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/middleware';
import { loadAgentClients } from '@/lib/mcp/agent-clients';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;
  try {
    return NextResponse.json(await loadAgentClients(new Date()));
  } catch (err) {
    logSwallowedFailure('agent-clients', 'отчёт об ИИ-программах', err);
    return NextResponse.json({ error: 'Отчёт об ИИ-программах не прочитан' }, { status: 500 });
  }
}
