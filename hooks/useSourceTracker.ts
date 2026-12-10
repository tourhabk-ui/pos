'use client';

import { useEffect } from 'react';
import { isForeignSurface } from '@/lib/embed/widget-frame';
import { cleanVisitSource, landingPath, referrerHost, utmValue, type VisitSource } from '@/lib/leads/visit-source';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

/** Источник визита — на время визита (вкладки), как sessionId счётчика просмотров. */
const STORAGE_KEY = 'th_visit';
/**
 * Прежний трекер (до 10.12) держал полный адрес источника в localStorage
 * бессрочно — длинный профиль, которого платформа не строит (152-ФЗ).
 * Запись стирается при первом заходе.
 */
const LEGACY_KEY = 'th_source';

export type SourceData = VisitSource;

/**
 * Запоминает, откуда человек пришёл на Ведар в этом визите (#4237): домен
 * источника, метки ссылки и первую страницу — правилами lib/leads/visit-source.
 * Первый заход визита решает: переходы внутри сайта его не перезаписывают.
 * Виджет и сайт партнёра — не визит на Ведар: там не пишется ничего.
 */
export function useSourceTracker() {
  useEffect(() => {
    try {
      // Встроенные браузеры отдают хранилище как null — это не сбой, писать нечего.
      window.localStorage?.removeItem(LEGACY_KEY);
    } catch (err) {
      logSwallowedFailure('visit-source', 'очистка прежней записи источника', err);
    }
    if (isForeignSurface(window.location.pathname)) return;
    try {
      const store = window.sessionStorage;
      if (!store || store.getItem(STORAGE_KEY)) return;
      const url = new URL(window.location.href);
      const visit: VisitSource = {};
      const host = referrerHost(document.referrer);
      if (host) visit.referrer_host = host;
      for (const key of ['utm_source', 'utm_medium', 'utm_campaign'] as const) {
        const v = utmValue(url.searchParams.get(key));
        if (v) visit[key] = v;
      }
      const page = landingPath(url.pathname);
      if (page) visit.landing_page = page;
      // Первый заход пишется и без источника: иначе внешний переход позже в
      // том же визите выдал бы себя за первый.
      store.setItem(STORAGE_KEY, JSON.stringify(visit));
    } catch (err) {
      logSwallowedFailure('visit-source', 'запись источника визита', err);
    }
  }, []);
}

/** Источник визита для формы заявки; нечего сказать или хранилища нет — null. */
export function getSourceData(): SourceData | null {
  try {
    const raw = window.sessionStorage?.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? cleanVisitSource(parsed as Record<string, unknown>) : null;
  } catch (err) {
    logSwallowedFailure('visit-source', 'чтение источника визита', err);
    return null;
  }
}

/** Компонент без вида: ставит трекер на весь сайт (components/Providers). */
export function VisitSourceTracker(): null {
  useSourceTracker();
  return null;
}
