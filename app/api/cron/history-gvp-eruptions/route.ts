/**
 * /api/cron/history-gvp-eruptions — хроника извержений ГВП в очередь проверки
 * свидетельств о местах (#4780, выбор владельца 28.12 «Хроника извержений»).
 *
 * GET — сколько выписок ГВП уже лежит в очереди, по статусам. Только чтение.
 * POST — выгрузить извержения вулканов из подтверждённых пар и разложить по
 * местам. По умолчанию пробный прогон (`dry_run` не равен `false`): сеть есть,
 * записи нет — видно, сколько придёт. С `dry_run=false` — запись со статусом
 * «ждёт проверки»; на сайт ничего не попадает, решает человек на
 * /hub/admin/history.
 *
 * Запуск — .github/workflows/history-gvp-eruptions.yml по маркеру. Bearer CRON_SECRET.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getCronSecret } from '@/lib/auth/cron';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { safeMsg } from '@/lib/errors/sanitize';
import { GvpEmptyAnswer, gvpAttestationCounts, runGvpEruptions } from '@/lib/history/gvp-eruptions-runner';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const PROBE = 'history_gvp_eruptions_v1';

function authorized(request: NextRequest): boolean {
  return timingSafeCompare(getCronSecret(request), process.env.CRON_SECRET ?? '');
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const byStatus = await gvpAttestationCounts();
    return NextResponse.json({ success: true, probe: PROBE, by_status: byStatus });
  } catch (error) {
    console.error('[cron/history-gvp-eruptions] очередь не прочитана', safeMsg(error));
    return NextResponse.json({ success: false, probe: PROBE, error: 'Очередь свидетельств не прочиталась' }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const dryRun = request.nextUrl.searchParams.get('dry_run') !== 'false';
  try {
    const run = await runGvpEruptions({ dryRun });
    return NextResponse.json({ success: true, probe: PROBE, ...run });
  } catch (error) {
    const message = error instanceof GvpEmptyAnswer ? error.message : safeMsg(error, 'ГВП не ответил или запись не прошла');
    console.error('[cron/history-gvp-eruptions] прогон не удался', message);
    return NextResponse.json({ success: false, probe: PROBE, dry_run: dryRun, error: message }, { status: 502 });
  }
}
