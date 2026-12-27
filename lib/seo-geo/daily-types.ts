/** Строки дневной статистики для сводки /hub/admin/seo-geo. Без базы: файл читает и браузер. */
import type { Block } from './types';

export type SearchEngineKey = 'google' | 'yandex';
export type ItemDimension = 'page' | 'query';
export type CoverageKey =
  | SearchEngineKey
  | 'google_items' | 'yandex_items'
  | 'google_pages' | 'google_queries' | 'yandex_pages' | 'yandex_queries'
  | 'metrika_ai';

export interface DailySearchRow {
  engine: SearchEngineKey;
  day: string;
  impressions: number | null;
  clicks: number | null;
  avg_position: number | null;
}

export interface DailyItemRow {
  engine: SearchEngineKey;
  dimension: ItemDimension;
  day: string;
  item: string;
  impressions: number | null;
  clicks: number | null;
  avg_position: number | null;
}

export interface AiReferralRow { day: string; source: string; visits: number }

export interface CoverageRow {
  source_key: CoverageKey;
  coverage_from: string;
  coverage_to: string;
  note: string | null;
  /** Все известные отрезки, если между выгрузками был разрыв. Нет поля — один отрезок coverage_from..coverage_to. */
  spans?: Array<{ from: string; to: string }>;
}

/** Изменение одной страницы или запроса между двумя отрезками. */
export interface ItemChange {
  item: string;
  clicks: number;
  impressions: number;
  prevClicks: number;
  prevImpressions: number;
  /** clicks − prevClicks. */
  delta: number;
  /** impressions − prevImpressions. */
  deltaImpressions: number;
}

export interface MoversWindow {
  from: string;
  to: string;
  prevFrom: string;
  prevTo: string;
  /**
   * selected — отрезки выбранной длины, кончаются последним днём строк этого поисковика;
   * weeks — выбранная длина не помещается в строки, поэтому сравниваются две последние доступные недели.
   */
  basis: 'selected' | 'weeks';
}

export interface MoversResult {
  available: boolean;
  /** Почему списка нет. */
  why: string | null;
  window: MoversWindow | null;
  /** Строки, у которых изменились клики или показы. Порядок задаёт экран. */
  changes: ItemChange[];
}

export type PeriodKey = '7' | '28' | '90';
export type MoversBundle = Record<SearchEngineKey, Record<ItemDimension, Record<PeriodKey, MoversResult>>>;

/** Строка изменения в ответе сервера: [item, клики, показы, клики прошлого отрезка, показы прошлого отрезка]. */
export type CompactChange = [string, number, number, number, number];
export interface CompactMoversResult { available: boolean; why: string | null; window: MoversWindow | null; changes: CompactChange[] }
/** Тот же список, что у другого периода: одинаковые отрезки не повторяются в ответе. */
export interface SameMovers { same: PeriodKey }
export type CompactMoversBundle = Record<SearchEngineKey, Record<ItemDimension, Record<PeriodKey, CompactMoversResult | SameMovers>>>;

export interface DailyStats {
  search: DailySearchRow[];
  /** Сырые строки страниц и запросов. Сервер их не отдаёт: вместо них посчитанные списки movers. */
  items?: DailyItemRow[];
  /** Списки растущих и падающих, посчитанные на сервере, в сжатом виде. */
  movers?: CompactMoversBundle;
  ai_referrals: AiReferralRow[];
  coverage: CoverageRow[];
  /** Сегодня по камчатскому календарю: чтобы не считать сегодняшний неполный день Метрики. */
  today?: string;
}

export type DailyStatsBlock = Block<DailyStats>;
