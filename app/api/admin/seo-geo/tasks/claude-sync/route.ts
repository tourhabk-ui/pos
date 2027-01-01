/** POST /api/admin/seo-geo/tasks/claude-sync — отправить отложенные задачи и закрыть слитые. Только CRON_SECRET. */
import { NextRequest, NextResponse } from 'next/server';
import { verifyCronSecret } from '@/lib/auth/cron';
import { syncClaudeQueue } from '@/lib/seo-geo/github-queue';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!verifyCronSecret(req)) {
    return NextResponse.json({ success: false, error: 'Нет доступа' }, { status: 401 });
  }
  try {
    const data = await syncClaudeQueue();
    return NextResponse.json({ success: true, data });
  } catch (err) {
    console.error('[seo-geo] очередь Клода не разобрана:', (err instanceof Error ? err.message : String(err)).slice(0, 200));
    return NextResponse.json({ success: false, error: 'Очередь не разобрана' }, { status: 500 });
  }
}
