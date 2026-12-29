/**
 * Типы сводки суток — без импортов: их берёт клиентская полоса обзора
 * (app/hub/admin/_DaySummary), а серверный lib/analytics/day-summary тянет базу.
 */
/** Исход одного числа: значения за оба дня либо причина, почему их нет. */
export type Metric<T> = { ok: true; today: T; yesterday: T } | { ok: false; error: string };

/** Длина окна сводки в камчатских сутках. 1 — «сегодня» против «вчера». */
export const SUMMARY_DAYS = [1, 7, 30, 90] as const;
export type SummaryDays = (typeof SUMMARY_DAYS)[number];

export type SummaryKey = 'people' | 'mcp' | 'a2a' | 'kuzmich' | 'requests' | 'drafts';

export interface DaySummary {
  /**
   * Первый день каждого из двух окон, YYYY-MM-DD по Камчатке. При окне в сутки это
   * сегодня и вчера. При окне в N дней поле `today` каждого числа — последние N дней
   * с сегодняшним, `yesterday` — N дней перед ними.
   */
  today: string;
  yesterday: string;
  /** Длина окна. Нет поля — сутки (прежний сервер). */
  days?: SummaryDays;
  /**
   * С какого дня число считается полностью, по нынешним правилам (null — ещё не считается). Без этого ноль за
   * прошлые 90 дней не отличить от «учёт ещё не вёлся». Только при окне длиннее суток;
   * `null` вместо всего объекта — не прочиталось.
   */
  starts?: Record<SummaryKey, string | null> | null;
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
