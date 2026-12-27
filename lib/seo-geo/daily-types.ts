/** Строки дневной статистики для сводки /hub/admin/seo-geo. Без базы: файл читает и браузер. */
import type { Block } from './types';

export type SearchEngineKey = 'google' | 'yandex';
export type ItemDimension = 'page' | 'query';
export type CoverageKey = SearchEngineKey | 'google_items' | 'yandex_items' | 'metrika_ai';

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
}

export interface DailyStats {
  search: DailySearchRow[];
  items: DailyItemRow[];
  ai_referrals: AiReferralRow[];
  coverage: CoverageRow[];
}

export type DailyStatsBlock = Block<DailyStats>;
