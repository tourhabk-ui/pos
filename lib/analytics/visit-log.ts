/**
 * Журнал заходов для админки: вкладки по аудитории, метки ссылки, 404,
 * целевой шаг визита. Сводное ТЗ команды 21.12 (Эскиз — вид, Гло — атрибуция).
 *
 * Наружу идут только те же поля, что в CSV: без IP, User-Agent и хэшей (152-ФЗ).
 */
import { AI_FAMILY_NAMES } from '@/lib/analytics/bot-detect';

export const VISIT_TABS = ['people', 'suspected', 'ai', 'search', 'self'] as const;
export type VisitTab = (typeof VISIT_TABS)[number];

export function isVisitTab(v: unknown): v is VisitTab {
  return typeof v === 'string' && (VISIT_TABS as readonly string[]).includes(v);
}

export const VISIT_TAB_LABEL: Record<VisitTab, string> = {
  people: 'Люди',
  suspected: 'Автоматика / подозрение на бот',
  ai: 'ИИ-краулеры',
  search: 'Поисковые боты',
  self: 'Свои',
};

export interface VisitLogRow {
  id: string;
  time_kamchatka: string;
  path: string;
  is_not_found: boolean;
  device: string | null;
  referrer_host: string | null;
  from_path: string | null;
  dwell_ms: number | null;
  session_id: string | null;
  ua_family: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  target_step: string | null;
  visit_target: string | null;
  suspected_bot: boolean;
  /** probe, series, empty — через «+», если совпало несколько. null — пометки нет или причина не названа. */
  suspected_reason: string | null;
}

export interface AiCrawlerRow {
  day: string;
  ua_family: string;
  path: string;
  status_code: number;
  hits: number;
}

export { AI_FAMILY_NAMES };
