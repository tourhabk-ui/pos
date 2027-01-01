/** Строки экрана /hub/admin/seo-geo. Без базы и счёта: файл читает и браузер. */
import type { TaskOwner, TaskReason, TaskStatus } from './words';
import type { DailyStats } from './daily-types';

export interface CrawlRow { url: string; hits_7d: number; hits_30d: number }

export interface TaskRow {
  id: number;
  measurement_id: number | null;
  /** Движок, у которого найден промах; у ручной задачи и у обхода — null. */
  engine: string | null;
  measured_on: string | null;
  target_url: string | null;
  target_query: string | null;
  reason: TaskReason;
  details: Record<string, unknown>;
  owner: TaskOwner;
  status: TaskStatus;
  check_after: string | null;
  overdue: boolean;
  closed_by_measurement_id: number | null;
  notes: string | null;
  /** Issue в tourhabk-ui/pos. null — ещё не создан. */
  github_issue_number: number | null;
  github_issue_url: string | null;
  /** Почему задача ждёт запуска. Без секретов. null — ожидания нет. */
  github_dispatch_error: string | null;
  /** Слитый PR, которым сервер закрыл задачу. Клиент задать не может. */
  closed_by_pr_url: string | null;
  created_on: string;
  /** Замеры, снятые так же, как исходный, свежие первыми. */
  closers: Array<{ id: number; engine: string; measured_on: string }>;
}

export type Block<T> = { ok: true; data: T } | { ok: false };

export interface MeasurementRow {
  id: number;
  kind: 'search' | 'ai';
  measured_on: string;
  engine: string;
  lang: string | null;
  question_set_sha256: string | null;
  capture_path: string;
  repeats: number | null;
  web_search: boolean | null;
  model: string | null;
  location_note: string | null;
  window_days: number | null;
  status: 'measured' | 'not_measured';
  status_reason: string | null;
  impressions: number | null;
  clicks: number | null;
  avg_position: number | null;
  answers_total: number | null;
  cited_domain: number | null;
  cited_link: number | null;
  brand_name_only: number | null;
  questions_total: number | null;
  questions_any: number | null;
  questions_all: number | null;
  wilson_low: number | null;
  wilson_high: number | null;
  source_routine: string;
}

/** Ответы ИИ одной части замера: сколько ответов и в скольких назван vedarai.ru. */
export interface AiAnswerSlice { answered: number; cited: number }

/**
 * Замер для графиков: строка журнала без LIMIT и, у состоявшегося замера ИИ,
 * ответы, разделённые на брендовые вопросы (в вопросе назван Ведар) и остальные.
 * null у обеих частей — сырьё замера не сохранилось, делить нечем.
 */
export interface ChartMeasurementRow extends MeasurementRow {
  ai_nonbrand: AiAnswerSlice | null;
  ai_brand: AiAnswerSlice | null;
}

export interface UtmRow { utm_source: string; utm_medium: string | null; utm_campaign: string | null; visits: number; target_visits: number }

/** Публикации Гло: итог реестра PR-студии для этого экрана. */
export interface PublicationsSummary {
  /** За сколько камчатских суток, считая сегодня, взяты переходы. */
  window_days: number;
  published: number;
  /** Ждут одобрения, выхода или модерации. */
  waiting: number;
  /** Черновики, идеи, архив и прочие записи, которые не вышли и не ждут. */
  other: number;
  /** Вышли с метками: только их переходы и можно посчитать. */
  tagged: number;
  /** Вышли на чужих площадках без меток: их переходы посчитать нечем. */
  untagged: number;
  /** Сколько публикаций дали переходы; null — переходы не прочитались. */
  with_visits: number | null;
  top: Array<{ id: number; title: string | null; platform: string; date: string | null; url: string | null; visits: number; shared: boolean }>;
}

export interface SeoGeoOverview {
  tasks: Block<{ tasks: TaskRow[]; total: number }>;
  measurements: Block<MeasurementRow[]>;
  /** Все замеры для графиков; нет поля — старый ответ сервера, графики берут журнал. */
  chart_measurements?: Block<ChartMeasurementRow[]>;
  utm: Block<UtmRow[]>;
  /** Публикации Гло; нет поля — старый ответ сервера. */
  publications?: Block<PublicationsSummary>;
  crawl: Block<{ journal_days: number | null; window_days: number; pages: CrawlRow[]; top: CrawlRow[] }>;
  mcp: Block<{ external_30d: number }>;
  /** Дневная статистика поиска и переходы из ИИ; нет поля — старый ответ сервера. */
  daily?: Block<DailyStats>;
}
