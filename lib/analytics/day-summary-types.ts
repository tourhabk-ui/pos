/**
 * Типы сводки суток — без импортов: их берёт клиентская полоса обзора
 * (app/hub/admin/_DaySummary), а серверный lib/analytics/day-summary тянет базу.
 */
/** Исход одного числа: значения за оба дня либо причина, почему их нет. */
export type Metric<T> = { ok: true; today: T; yesterday: T } | { ok: false; error: string };

export interface DaySummary {
  /** Камчатские даты окон, YYYY-MM-DD. «Сегодня» — до текущей минуты. */
  today: string;
  yesterday: string;
  people: Metric<{ visitors: number; views: number; bot_views: number }>;
  mcp: Metric<{ calls: number; callers: number }>;
  a2a: Metric<{ requests: number; callers: number }>;
  kuzmich: Metric<{ answers: number; by_surface: Record<string, number> }>;
  /**
   * Заявки всех видов (#3951): брони тура и записанные заявки остальных видов
   * по шагам воронки. `total` — без своих и тестовых, они в `own`.
   * `by_kind` — вид (tour, seat, lead, trip, charter, rental, stay) → число;
   * `by_agents` — из них через MCP и A2A. `since` — день самого раннего
   * хранимого шага «заявка записана»: сначала начало учёта, после срока
   * хранения funnel_events — начало хранимых данных; ноль раньше — не факт.
   */
  requests: Metric<{ total: number; own: number; by_kind: Record<string, number>; by_agents: number; since: string | null }>;
  /**
   * Черновики заявок ИИ-агентов: собрано, открыто человеком, отправлено, истекло — без своих.
   * created может быть больше sent + expired: отправку, которой исполнитель отказал, не
   * пишет ни один шаг (заявки нет, а черновик забран).
   */
  drafts: Metric<{ created: number; opened: number; sent: number; expired: number }>;
}
