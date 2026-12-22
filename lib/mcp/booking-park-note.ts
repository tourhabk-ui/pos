/**
 * lib/mcp/booking-park-note.ts — закрыт ли парк тура на дату заявки
 * (разбор 08.11, внешний агент Qwen).
 *
 * create_booking_request принимал заявку на тур в Налычево на ноябрьскую дату
 * и молчал о том, что сводка «Вулканы Камчатки» закрыла маршруты всех
 * природных парков на межсезонье. План поездки (make_trip_plan, /planner) о
 * том же закрытии говорил — правилом lib/planner/park-status, — а заявка нет.
 *
 * Правило здесь то же самое, своего нет: тур привязан к парку маршрутом и
 * главным местом (`loadPlanParkAlerts`, предикат PARK_SCOPED_SQL — тот, что
 * красит места), дата решает (`parkNoteForDay`). Строка говорит факт — сводку
 * и её дату — и где его проверить; обещать, что «оператор предупредит»,
 * нельзя: этого никто не проверяет. Не смогли прочитать — так и сказано
 * (§4.0), а не тишина, которая читалась бы как «парк открыт».
 *
 * Закрытие, действующее на дату тура, с 22.12 заявку останавливает (#4466:
 * «маршрут закрыт — явная структурированная ошибка, а не битая заявка»); до
 * этого дня заявка уходила оператору со строкой о закрытии. Останавливает
 * только `critical` — действующее закрытие. Межсезонье у тура — не закрытие
 * (слово владельца 19.11, #3487), «статус не известен» и «не прочиталось» —
 * тоже не «закрыто»: заявка идёт, и строка говорит, что неизвестно.
 *
 * Строка зависит только от тура и даты, не от телефона: повтор заявки
 * получает тот же текст, что и новая (анти-оракул проверки MCP 29.09).
 */

import { pool } from '@/lib/db-pool';
import {
  loadPlanParkAlerts,
  parkNoteForDay,
  type ParkDayNote,
  type PlanParkAlert,
  type PlanParkQuery,
} from '@/lib/planner/park-status';

export const BOOKING_PARK_UNREAD_NOTE =
  'Проверить, нет ли на эту дату закрытия парка по маршруту тура, не удалось — перед выходом уточните у дирекции парка.';

/** Строка тревоги парка — только то, что отдаёт запрос планера (тип и сроки). */
function isParkAlertRow(row: unknown): row is PlanParkAlert {
  if (row === null || typeof row !== 'object') return false;
  const r = row as Record<string, unknown>;
  return (r.alert_type === 'park_closure' || r.alert_type === 'park_status_unknown')
    && typeof r.title === 'string' && typeof r.published_iso === 'string' && typeof r.expires_iso === 'string';
}

/** Что тревоги парка говорят о дате заявки — закрытие первым. */
function parkDayNotes(alerts: readonly unknown[], date: string, todayIso: string): ParkDayNote[] {
  return alerts
    .filter(isParkAlertRow)
    .map((a) => parkNoteForDay(a, date, todayIso))
    .filter((n): n is ParkDayNote => n !== null)
    .sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'critical' ? -1 : 1));
}

const poolQuery: PlanParkQuery = async <T,>(sql: string, params: unknown[]) =>
  (await pool.query(sql, params)) as unknown as { rows: T[] };

export interface BookingParkCheck {
  /** Действующее на дату закрытие — словами сводки; null — закрытия нет или оно не прочиталось. */
  closed: string | null;
  /** Хвост ответа о заявке: пусто — о парке тура на эту дату тревог нет. */
  note: string;
}

/** Парк тура на дату заявки: закрыт ли он и что сказать. Повторы одной строки — один раз. */
export async function checkBookingPark(
  tourId: number | string,
  date: string,
  todayIso: string,
  query: PlanParkQuery = poolQuery,
): Promise<BookingParkCheck> {
  try {
    const alerts = await loadPlanParkAlerts(query, { routeIds: [], tourIds: [String(tourId)] });
    const notes = parkDayNotes(alerts, date, todayIso);
    const [first, ...rest] = [...new Set(notes.map((n) => n.text))];
    if (first === undefined) return { closed: null, note: '' };
    return {
      closed: notes[0]!.severity === 'critical' ? first : null,
      note: ` По парку этого тура на ${date}: ${first.charAt(0).toLowerCase()}${first.slice(1)}${rest.length ? ` ${rest.join(' ')}` : ''}`,
    };
  } catch (err) {
    console.error('[mcp] закрытие парка для заявки на тур не проверено:', err instanceof Error ? err.message : err);
    return { closed: null, note: ` ${BOOKING_PARK_UNREAD_NOTE}` };
  }
}
