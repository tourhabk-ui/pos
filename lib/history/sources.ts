/**
 * Реестр источников истории мест (план places-history/plan.md, #4778, #4779).
 *
 * Свидетельство о месте ссылается на источник ключом отсюда. Источник с
 * непроверенным правом (`rights: 'not_checked'`) в реестре может стоять, но
 * свидетельство из него одобрить нельзя: «не проверено» не равно «можно» (§4.0).
 *
 * Сейчас в реестре один источник — база Global Volcanism Program. Старые книги
 * (Крашенинников, Стеллер, Дитмар, Комаров) добавляет #4779 вместе с пробой
 * доступности их сканов с раннера.
 */

export type SourceRights = 'ok' | 'limited' | 'not_checked';

export interface HistorySource {
  key: string;
  /** Как источник называется человеку: автор и название. */
  title: string;
  author: string;
  language: 'ru' | 'en' | 'de' | 'fr';
  rights: SourceRights;
  /** Правовое основание словами — откуда известно, что брать можно. */
  rightsBasis: string;
  /** Как просит ссылаться сам источник. */
  citation: string;
  homeUrl: string;
}

export const HISTORY_SOURCES: Readonly<Record<string, HistorySource>> = {
  'gvp-votw': {
    key: 'gvp-votw',
    title: 'Volcanoes of the World — хроника извержений голоцена',
    author: 'Global Volcanism Program, Смитсоновский институт',
    language: 'en',
    rights: 'ok',
    rightsBasis:
      'Условия сайта ГВП (gvp_termsofuse.cfm, прочитаны 28.12.2026): «content on the GVP Website is made '
      + 'available under the Creative Commons Zero (CC0) Public Domain Dedication»; просьба — назвать ГВП '
      + 'источником и дать ссылку на сайт.',
    citation: 'Global Volcanism Program. Volcanoes of the World. Smithsonian Institution.',
    homeUrl: 'https://volcano.si.edu/',
  },
};

export function historySource(key: string): HistorySource | null {
  return HISTORY_SOURCES[key] ?? null;
}

/** Можно ли одобрять выписки из источника: только при проверенном праве. */
export function sourceAllowsApproval(key: string): boolean {
  return historySource(key)?.rights === 'ok';
}
