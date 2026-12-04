/**
 * GET /api/cron/route-volcano-census — маршруты, названные по вулкану, и путь
 * запрета этого вулкана к ним (#4087, слово владельца 04.12 «да, посчитай
 * список»).
 *
 * READ-ONLY, под CRON_SECRET. Ничего не привязывает: привязку маршрута к
 * вулкану (route_volcano_links, 1538) решает человек по этому списку.
 * Правило и поля ответа — lib/routes/route-volcano-census.ts.
 */
import { NextRequest, NextResponse } from 'next/server';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { getCronSecret } from '@/lib/auth/cron';
import { pool } from '@/lib/db-pool';
import { runRouteVolcanoCensus, type QueryFn } from '@/lib/routes/route-volcano-census';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const secret = getCronSecret(request);
  if (!timingSafeCompare(secret, process.env.CRON_SECRET ?? '')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const q: QueryFn = (sql, params) => pool.query(sql, params) as never;
  try {
    const census = await runRouteVolcanoCensus(q);
    return NextResponse.json({ success: true, ...census });
  } catch (err) {
    // Пустой ответ читался бы как «таких маршрутов нет» (§4.0).
    const code = (err as { code?: string } | null)?.code ?? 'нет SQLSTATE';
    console.error(`[route-volcano-census] перепись не выполнена, SQLSTATE ${code}`);
    return NextResponse.json({ success: false, error: 'Перепись не выполнена', sqlstate: code }, { status: 500 });
  }
}
