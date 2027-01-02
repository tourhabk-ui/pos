/**
 * GET /api/admin/analytics/agent-refusals
 * Отказы ИИ-агентам по лимиту запросов (429) за две недели, по семействам
 * (#5041, шаг 1). Только администратору. Без IP и User-Agent (152-ФЗ):
 * источник — суточные счётчики ai_crawler_hits_daily.
 */
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/middleware';
import { pool } from '@/lib/db-pool';
import {
  AGENT_REFUSALS_SQL, AGENT_REFUSALS_WINDOW_DAYS, summarizeAgentRefusals, type AgentRefusalRow,
} from '@/lib/analytics/agent-refusals';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const { rows } = await pool.query<AgentRefusalRow>(AGENT_REFUSALS_SQL, [AGENT_REFUSALS_WINDOW_DAYS]);
    return NextResponse.json({ success: true, data: summarizeAgentRefusals(rows) });
  } catch (err) {
    const sqlstate = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : 'нет SQLSTATE';
    console.error('[admin/agent-refusals] замер отказов агентам не прочитан, SQLSTATE', sqlstate);
    return NextResponse.json({ success: false, error: 'Замер отказов агентам не прочитался' }, { status: 500 });
  }
}
