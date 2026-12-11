/**
 * GET /api/admin/agents/liveness — единая живость всех запланированных
 * cron-агентов. Реестр (cron-registry) × последняя строка agent_run_history по
 * agent_id → статус жив/опоздал/мёртв. Безопасность сортируется первой.
 * Требует роль admin.
 *
 * Честность: агенты без телеметрии (agentId === null) отдаются со статусом
 * 'unknown', а не выдуманным зелёным.
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/middleware';
import { pool } from '@/lib/db-pool';
import { CRON_REGISTRY, entriesByTier, type CronTier } from '@/lib/agents/cron-registry';
import { computeLiveness, overallPosture, type LivenessStatus } from '@/lib/agents/cron-liveness';
import { EXTERNAL_SCHEDULE, MANUAL_ENDPOINTS, ORCHESTRATOR_STAGES } from '@/lib/agents/cron-schedulers';

export const dynamic = 'force-dynamic';

interface LastRow { agent_id: string; status: string; started_at: string }

interface LivenessItem {
  key: string;
  label: string;
  description: string;
  workflow: string;
  schedule: string;
  tier: CronTier;
  triggerable: boolean;
  instrumented: boolean;
  agent_id: string | null;
  last_run: string | null;
  last_status: string | null;
  liveness: LivenessStatus;
  minutes_since: number | null;
}

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  // Последний запуск по каждому инструментированному agent_id
  // Плюс внешние кроны с телеметрией (leads-followup, digest — П1, 11.12): расписание
  // у них снаружи, но каждый прогон роут пишет в agent_run_history сам.
  const externalAgentIds = Object.values(EXTERNAL_SCHEDULE).map(d => d.agentId).filter((x): x is string => !!x);
  const agentIds = Array.from(new Set([
    ...CRON_REGISTRY.map(e => e.agentId).filter((x): x is string => x !== null),
    ...externalAgentIds,
  ]));
  const lastByAgent = new Map<string, LastRow>();

  if (agentIds.length > 0) {
    try {
      const { rows } = await pool.query<LastRow>(
        `SELECT DISTINCT ON (agent_id) agent_id, status, started_at::text
           FROM agent_run_history
          WHERE agent_id = ANY($1)
          ORDER BY agent_id, started_at DESC`,
        [agentIds],
      );
      for (const r of rows) lastByAgent.set(r.agent_id, r);
    } catch (err) {
      return NextResponse.json(
        { success: false, error: err instanceof Error ? err.message : 'Ошибка БД' },
        { status: 500 },
      );
    }
  }

  const now = Date.now();
  const items: LivenessItem[] = CRON_REGISTRY.map(e => {
    const last = e.agentId ? lastByAgent.get(e.agentId) ?? null : null;
    const lastRunMs = last ? new Date(last.started_at).getTime() : null;
    const lv = computeLiveness(e, lastRunMs, now);
    return {
      key: e.key,
      label: e.label,
      description: e.description,
      workflow: e.workflow,
      schedule: e.schedule,
      tier: e.tier,
      triggerable: e.triggerable,
      instrumented: e.agentId !== null,
      agent_id: e.agentId,
      last_run: last?.started_at ?? null,
      last_status: last?.status ?? null,
      liveness: lv.status,
      minutes_since: lv.minutesSince,
    };
  });

  const posture = overallPosture(items.map(i => ({ tier: i.tier, status: i.liveness })));

  // Порядок разрядов и их подписи знает реестр, а не этот роут: здесь та же
  // группировка была написана заново, и два места об одном расходятся молча.
  const byKey = new Map(items.map(i => [i.key, i]));
  const groups = entriesByTier().map(g => ({
    tier: g.tier,
    label: g.label,
    items: g.entries.map(e => byKey.get(e.key)).filter((i): i is LivenessItem => i !== undefined),
  })).filter(g => g.items.length > 0);

  const counts = {
    total: items.length,
    instrumented: items.filter(i => i.instrumented).length,
    alive: items.filter(i => i.liveness === 'alive').length,
    late: items.filter(i => i.liveness === 'late').length,
    dead: items.filter(i => i.liveness === 'dead' || i.liveness === 'never').length,
    unknown: items.filter(i => i.liveness === 'unknown').length,
  };

  // Кроны вне GitHub Actions. Реестр их не меряет и не может: расписание
  // «каждый час» живёт в чужой панели (cron-job.org), а ручную перепись никто
  // и не обещал запускать. Отдаём отдельно, чтобы «не знаю» было ВИДНО, а не
  // отсутствовало (§4.0): молчание панели читается как «всё запланировано».
  const outside = {
    external: Object.entries(EXTERNAL_SCHEDULE).map(([endpoint, d]) => {
      // Расписание снаружи по-прежнему «не знаю» (liveness не меняется), но если
      // роут сам пишет прогоны, последний из них показываем: отсутствие свежего
      // видно глазом, а не угадывается (П1, 11.12).
      const last = d.agentId ? lastByAgent.get(d.agentId) ?? null : null;
      return {
        endpoint: `/api/cron/${endpoint}`,
        note: d.note,
        writes: d.writes,
        // Подтвердить исполнение из репозитория нечем — так и говорим.
        liveness: 'unverifiable' as const,
        ...(d.agentId ? {
          agent_id: d.agentId,
          last_run: last?.started_at ?? null,
          last_status: last?.status ?? null,
          minutes_since: last ? Math.max(0, Math.round((now - new Date(last.started_at).getTime()) / 60000)) : null,
          expected_every_min: d.everyMin ?? null,
        } : {}),
      };
    }),
    // Стадии оркестратора — единственные из «вне GitHub Actions», чья живость
    // ИЗМЕРИМА: она равна живости прогона-хозяина. Отдаём их отдельно от
    // external, чтобы «идёт с эволюцией» не смешивалось с «не знаю».
    stages: Object.entries(ORCHESTRATOR_STAGES).map(([endpoint, d]) => ({
      endpoint: `/api/cron/${endpoint}`,
      note: d.note,
      writes: d.writes,
      liveness_via: d.host,
      liveness: items.find((i) => i.key === d.host)?.liveness ?? ('unknown' as const),
    })),
    manual_count: Object.keys(MANUAL_ENDPOINTS).length,
  };

  return NextResponse.json({ success: true, posture, counts, groups, outside, generated_at: new Date().toISOString() });
}
