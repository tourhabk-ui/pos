
/**
 * /api/cron/sutochno-lodging — жильё Суточно.ру по Камчатке в sutochno_lodging
 * (миграция 1558). Только хранение: на сайте ничего не показывается.
 *
 * POST — принимает маленький JSON по Камчатке, собранный на раннере GitHub
 *        Actions (cron-sutochno-lodging.yml, scripts/sutochno-lodging-extract.ts).
 *        Сами фиды (~0,9 + ~2,5 ГБ) прод-сервер не скачивает.
 * GET  — счётчики: активные/неактивные строки по источникам и последние прогоны.
 *
 * Bearer CRON_SECRET. Ежедневно около 20:00 по Камчатке (08:00 UTC).
 */

import { NextRequest, NextResponse } from 'next/server';
import { getCronSecret, diagnoseCronAuth } from '@/lib/auth/cron';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { recordCronRun } from '@/lib/agents/cron-heartbeat';
import { pool } from '@/lib/db-pool';
import { PayloadSchema, applySutochnoPayload } from '@/lib/lodging/sutochno-import';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MAX_BODY_BYTES = 8 * 1024 * 1024;

function authorized(request: NextRequest): boolean {
  const secret = getCronSecret(request);
  return Boolean(process.env.CRON_SECRET) && timingSafeCompare(secret ?? '', process.env.CRON_SECRET ?? '');
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Unauthorized', ...diagnoseCronAuth(request) }, { status: 401 });
  }
  const startedAt = Date.now();
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return NextResponse.json({ success: false, error: 'тело больше 8 МБ' }, { status: 413 });
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return NextResponse.json({ success: false, error: 'тело не JSON' }, { status: 400 });
  }
  const parsed = PayloadSchema.safeParse(json);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 10).map((i) => i.path.join('.') + ': ' + i.message);
    recordCronRun('sutochno-lodging', startedAt, 'failed', { error: 'payload: ' + issues.join('; ') });
    return NextResponse.json({ success: false, error: 'неверная выборка', issues }, { status: 400 });
  }
  try {
    const outcomes = await applySutochnoPayload(parsed.data);
    const applied = outcomes.filter((o) => o.status === 'applied').length;
    recordCronRun('sutochno-lodging', startedAt, applied === 2 ? 'success' : applied === 1 ? 'partial' : 'failed', {
      items: outcomes.reduce((s, o) => s + o.upserted, 0),
      metadata: { outcomes },
    });
    return NextResponse.json({ success: applied > 0, outcomes }, { status: applied > 0 ? 200 : 422 });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    recordCronRun('sutochno-lodging', startedAt, 'failed', { error: msg });
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Unauthorized', ...diagnoseCronAuth(request) }, { status: 401 });
  }
  try {
    const counts = await pool.query(
      'SELECT source, COUNT(*) FILTER (WHERE is_active)::int AS active, COUNT(*) FILTER (WHERE NOT is_active)::int AS inactive,' +
      ' COUNT(*) FILTER (WHERE is_active AND price_per_night IS NOT NULL)::int AS with_price,' +
      ' MAX(price_as_of)::text AS price_as_of FROM sutochno_lodging GROUP BY source ORDER BY source',
    );
    const towns = await pool.query(
      'SELECT town, COUNT(*)::int AS n FROM sutochno_lodging WHERE is_active GROUP BY town ORDER BY n DESC',
    );
    const runs = await pool.query(
      'SELECT feed, status, reason, rows_total, rows_kept, upserted, deactivated, dedupe_removed, feed_date::text AS feed_date, created_at' +
      ' FROM sutochno_feed_runs ORDER BY created_at DESC LIMIT 10',
    );
    return NextResponse.json({ success: true, counts: counts.rows, towns: towns.rows, runs: runs.rows });
  } catch (e) {
    return NextResponse.json({ success: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
