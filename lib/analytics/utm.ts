/**
 * Метки ссылки (utm_source / utm_medium / utm_campaign) в журнале просмотров.
 * Сводное ТЗ команды 21.12: отдельные колонки в page_views и CSV, чтобы видеть
 * переходы из Дзена, VK, статей и ответы ИИ (?utm_source=chatgpt.com).
 *
 * Правила те же, что у источника визита заявки (lib/leads/visit-source):
 * известные безопасные знаки, метка с чужими знаками не пишется целиком,
 * длинная цепочка цифр (телефон) не пишется, длина ограничена.
 * Модуль без базы и без node-зависимостей: его читает и браузер.
 */
import { utmValue } from '@/lib/leads/visit-source';

export const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign'] as const;
export type UtmKey = (typeof UTM_KEYS)[number];
export type UtmMarks = Partial<Record<UtmKey, string>>;

/** Потолок длины одной метки в журнале просмотров. */
export const PAGE_VIEW_UTM_MAX = 100;

/** Метка для page_views: безопасные знаки, не длиннее PAGE_VIEW_UTM_MAX; иначе null. */
export function pageViewUtm(raw: unknown): string | null {
  const v = utmValue(raw);
  if (!v) return null;
  return v.length > PAGE_VIEW_UTM_MAX ? v.slice(0, PAGE_VIEW_UTM_MAX) : v;
}

/** Три метки из присланного тела или из хранилища; пустые и негодные — отсутствуют. */
export function cleanUtmMarks(raw: unknown): UtmMarks {
  const out: UtmMarks = {};
  if (!raw || typeof raw !== 'object') return out;
  const rec = raw as Record<string, unknown>;
  for (const key of UTM_KEYS) {
    const v = pageViewUtm(rec[key]);
    if (v) out[key] = v;
  }
  return out;
}

/** Метки из строки запроса адреса (?utm_source=dzen&utm_medium=article). */
export function utmFromSearch(search: string): UtmMarks {
  const params = new URLSearchParams(search);
  const raw: Record<string, unknown> = {};
  for (const key of UTM_KEYS) {
    const v = params.get(key);
    if (v !== null) raw[key] = v;
  }
  return cleanUtmMarks(raw);
}

export function hasUtm(m: UtmMarks | null | undefined): boolean {
  return !!m && UTM_KEYS.some((k) => !!m[k]);
}

/** Короткая подпись чипа в «Источнике»: `dzen · article`. */
export function utmChip(source: string | null | undefined, medium: string | null | undefined): string | null {
  const s = source?.trim() || '';
  const m = medium?.trim() || '';
  if (s && m) return `${s} · ${m}`;
  return s || m || null;
}
