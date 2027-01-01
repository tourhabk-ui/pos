/**
 * GET /api/routes/[id]/observations
 *
 * Последние одобренные наблюдения туристов у маршрута за две недели (#5040).
 * Правила — lib/routes/route-observations, форма маршрута — та же, что у
 * вердикта (loadRouteShape). Здесь только доставка.
 *
 * `state: 'unknown'` доезжает до клиента как есть: экран говорит «не
 * проверено», а не «наблюдений нет».
 */

import { pool } from '@/lib/db-pool';
import { loadRouteShape, type QueryFn } from '@/lib/routes/collect-signals';
import { loadRouteObservations, type RouteObservations } from '@/lib/routes/route-observations';

// AUTH: Public — как verdict рядом: наблюдения уже прошли модерацию и
// отдаются без автора (user_id наружу не идёт).
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return Response.json({ error: 'Некорректный идентификатор маршрута' }, { status: 400 });
  }

  const q: QueryFn = (sql, values) => pool.query(sql, values) as never;
  const shape = await loadRouteShape(id, q);
  const body: RouteObservations = shape
    ? await loadRouteObservations(shape.points, q)
    : { state: 'unknown', reason: 'no_route' };

  return Response.json(body);
}
