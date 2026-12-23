/**
 * GET /api/cron/partner-gaps — еженедельный отчёт о дырах каталога (#4476).
 * Только чтение, модель не зовётся, никому ничего не отправляется: мера уходит
 * в журнал прогонов, сама таблица — на /hub/admin/outreach.
 *
 * Исход: 200 — отчёт собран (`failures` называет непрочитанную часть, прогон
 * тогда 'partial'); 502 — туры не прочитались или на витрине нет ни одного:
 * нулевой вход — отказ, а не «дыра везде» (§4.0).
 */
import { NextRequest, NextResponse } from 'next/server';
import { getCronSecret } from '@/lib/auth/cron';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { recordCronRun } from '@/lib/agents/cron-heartbeat';
import { loadCatalogGaps } from '@/lib/partners/catalog-gaps';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!timingSafeCompare(getCronSecret(req), process.env.CRON_SECRET ?? '')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const startedMs = Date.now();
  const report = await loadCatalogGaps();
  if (!report.tours) {
    const error = report.tours === null ? 'туры не прочитались' : 'на витрине нет ни одного тура';
    recordCronRun('partner-gaps', startedMs, 'failed', { items: 0, error });
    return NextResponse.json({ ok: false, error }, { status: 502 });
  }
  const failed = report.failures.length > 0;
  recordCronRun('partner-gaps', startedMs, failed ? 'partial' : 'success', {
    items: report.tours,
    error: failed ? `не прочитано: ${report.failures.join(', ')}` : undefined,
    metadata: { gaps: report.gaps.length },
  });
  return NextResponse.json({ ok: true, ...report });
}
