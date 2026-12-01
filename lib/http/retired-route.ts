/**
 * Снятый адрес API: 410 со словами и счётчик вызовов (#3958).
 *
 * 410, а не удаление файла: 404 неотличим от опечатки в пути (как
 * `/api/ai/health`, `/api/ai/deepseek`). Каждый вызов считается в
 * `retired_route_hits` (миграция 1533) — сутки и адрес, без тела запроса,
 * адреса клиента и человека. По счётчику видно, можно ли удалить адрес
 * совсем: решение в #3957 — если за 14 дней на проде ни одного вызова.
 *
 * Отказ счёта ответ не меняет — адрес снят в любом случае, — но и не
 * глушится: адрес и SQLSTATE в лог (§4.0).
 */
import { NextResponse } from 'next/server';
import { pool } from '@/lib/db-pool';

export const RETIRED_HIT_SQL = `INSERT INTO retired_route_hits (day, path) VALUES (CURRENT_DATE, $1)
   ON CONFLICT (day, path) DO UPDATE SET n = retired_route_hits.n + 1`;

/** Засчитать вызов снятого адреса. Не бросает. */
export async function recordRetiredHit(path: string): Promise<void> {
  try {
    await pool.query(RETIRED_HIT_SQL, [path]);
  } catch (err) {
    console.error('[retired-route] вызов снятого адреса не записан', path, (err as { code?: string } | null)?.code ?? 'нет SQLSTATE');
  }
}

/** Ответ снятого адреса: засчитать вызов и ответить 410 словами. */
export async function retiredRouteResponse(path: string, text: string): Promise<NextResponse> {
  await recordRetiredHit(path);
  return NextResponse.json({ success: false, error: text }, { status: 410 });
}
