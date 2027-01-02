/**
 * GET /api/cron/wishlist-departures — «появился выезд на ваши даты» (#5034).
 * Раз в сутки, вторым шагом `cron-trip-reminders.yml` (05:00 UTC — 17:00 по
 * Камчатке и 8:00 в Москве). Правило — lib/wishlist/departure-notice.
 */
import { NextRequest, NextResponse } from 'next/server';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { getCronSecret } from '@/lib/auth/cron';
import { recordCronRun } from '@/lib/agents/cron-heartbeat';
import { runDepartureNotices } from '@/lib/wishlist/departure-notice';

export const dynamic = 'force-dynamic';

const AGENT_ID = 'wishlist-departures';

export async function GET(request: NextRequest) {
  if (!timingSafeCompare(getCronSecret(request), process.env.CRON_SECRET ?? '')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const t0 = Date.now();
  try {
    const run = await runDepartureNotices();
    const problems = [
      run.failed ? `не доставлено: ${run.failed}` : null,
      run.unread ? `туры не прочитались, поездок: ${run.unread}` : null,
      run.unmarked ? `ушло без отметки: ${run.unmarked}` : null,
      run.left ? `не хватило времени, сообщений: ${run.left}` : null,
    ].filter((x): x is string => x !== null);
    // Ждали, а ни одна поездка не прочиталась — отказ, а не «выездов нет» (§4.0).
    const status = run.unread > 0 && run.unread === run.trips ? 'failed' : problems.length ? 'partial' : 'success';
    recordCronRun(AGENT_ID, t0, status, { items: run.sent, error: problems.join('; ') || undefined, metadata: { ...run } });
    return NextResponse.json({ success: status !== 'failed', ...run, problems }, { status: status === 'failed' ? 500 : 200 });
  } catch (err) {
    const code = (err as { code?: string })?.code ?? 'нет SQLSTATE';
    console.error('[wishlist-departures] прогон упал, SQLSTATE', code);
    recordCronRun(AGENT_ID, t0, 'failed', { error: `SQLSTATE ${code}` });
    return NextResponse.json({ success: false, error: 'Просьбы из избранного не проверены' }, { status: 500 });
  }
}
