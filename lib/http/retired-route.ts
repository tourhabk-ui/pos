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

/**
 * Старый `PUT /api/operator/bookings/[id]` — адрес, назначенный к снятию
 * (пункт 0.2 плана броней, docs/BOOKING_SYSTEM_PLAN.md). Интерфейс его не
 * зовёт: кабинет меняет бронь через `PATCH /api/hub/operator/bookings/[id]`.
 * Пока адрес отвечает как раньше, каждый вызов считается здесь; 14 дней без
 * вызовов на проде — 410 и удаление отдельным PR, как у входов регистрации.
 * В имени нет скобок: CHECK таблицы пускает только `^/api/[a-z0-9/_-]+$`.
 */
export const OLD_OPERATOR_BOOKING_PUT_PATH = '/api/operator/bookings/_id';

/** Засчитать вызов снятого или назначенного к снятию адреса. Не бросает. */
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
