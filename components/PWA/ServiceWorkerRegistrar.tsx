'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { installSOSFlush } from '@/lib/offline/pending-queue';
import { installFieldQueuesFlush } from '@/lib/offline/field-queues';
import { reportSwRegistration } from '@/lib/offline/sw-status';
import { isForeignSurface, MINIAPP_APP_PATH } from '@/lib/embed/widget-frame';
import { askShellRefresh } from '@/lib/offline/shell-refresh';
import { rememberOpenedPage } from '@/lib/offline/first-visit';

/** Мини-приложение туриста `/m` (MAX и Telegram): своя лёгкая поверхность, прекэша сайта на ней нет. */
export function isMiniappHome(pathname: string): boolean {
  return pathname === MINIAPP_APP_PATH || pathname.startsWith(`${MINIAPP_APP_PATH}/`);
}

/**
 * Прогрев первой сессии /m (разбор Эскиза 11.12): воркер на /m ставится после
 * load и первый заход не перехватывает, поэтому просим его положить текущий
 * экран, /m/sos, /m/offline и /emergency. Ждём активного воркера
 * (navigator.serviceWorker.ready): только что поставленный ещё может
 * устанавливаться. Что класть, решает сам воркер по списку экранов-оболочек.
 */
export async function askMiniWarm(pathname: string, sw: ServiceWorkerContainer = navigator.serviceWorker): Promise<boolean> {
  try {
    const ready = await sw.ready;
    const worker = ready?.active ?? sw.controller;
    if (!worker) return false;
    worker.postMessage({ type: 'WARM_MINI_SHELL', path: pathname });
    return true;
  } catch {
    return false;
  }
}

export function ServiceWorkerRegistrar() {
  useEffect(() => {
    let cancelLoad: (() => void) | null = null;
    // Виджет в iframe на сайте партнёра: service worker Ведара ставился
    // каждому посетителю партнёра (кэш ~1,8 МБ) без визита на Ведар. Офлайн-
    // контур и дослыв SOS там не нужны — это форма заявки и чат.
    if (isForeignSurface(window.location.pathname)) return;
    // Судьба регистрации попадает в sw-status: раньше отказ глотался
    // `.catch(() => {})`, и офлайн-контур молча не существовал — карта «не
    // сохранялась» без объяснения. Продукт от ошибки не падает, но полевой
    // экран теперь может сказать словами, что офлайн недоступен.
    if ('serviceWorker' in navigator) {
      reportSwRegistration('registering');
      // В мини-приложении /m (вариант «б», 11.12) воркер ставится ПОСЛЕ события
      // load окна: первый экран и его данные не спорят с ним за сеть. Прекэша
      // сайта на /m нет ни при установке (см. install в sw.js), ни через
      // REFRESH_SHELL: страницы сайта человек в мессенджере не открывал.
      const mini = isMiniappHome(window.location.pathname);
      const register = () => navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .then(() => {
          reportSwRegistration('ready');
          if (mini) {
            void askMiniWarm(window.location.pathname);
            return;
          }
          // Прекэш под текущую сборку (10.11): без этого в памяти телефона
          // лежал HTML старой сборки без своих файлов, и без сети SOS и
          // «Связи нет» ломались. Через пару секунд после загрузки — чтобы не
          // спорить за сеть с первым экраном. Воркер, ещё не управляющий
          // страницей (первый заход), просьбу не получит: он только что
          // положил прекэш при установке.
          window.setTimeout(() => { askShellRefresh(); }, 4000);
        })
        .catch((err: unknown) => {
          const detail = err instanceof Error ? err.message : String(err);
          reportSwRegistration('failed', detail);
          console.error('Service Worker не зарегистрировался:', detail);
        });
      if (mini && document.readyState !== 'complete') {
        const onLoad = () => { void register(); };
        window.addEventListener('load', onLoad, { once: true });
        cancelLoad = () => window.removeEventListener('load', onLoad);
      } else {
        void register();
      }
    } else {
      reportSwRegistration('unsupported');
    }
    // Дослыв офлайн-очереди SOS для браузеров без Background Sync (iOS Safari):
    // при возврате сети и на старте. На Chromium дублирует SW-путь — сервер
    // отвечает 429 (уже принято), лишний дубль SOS безопаснее потери сигнала.
    installSOSFlush();
    // Тот же досыл для полевых очередей — наблюдений и полевых проверок
    // (#2448): до 14.10 они уходили только при открытом экране, и открытое со
    // связью приложение очередь лишь считало.
    installFieldQueuesFlush();
    return () => { cancelLoad?.(); };
  }, []);

  // Первый визит (#5121): пока воркер ставится, открытые страницы мимо памяти.
  // У /m свой прогрев, на чужом сайте воркера нет.
  const pathname = usePathname();
  useEffect(() => {
    const path = window.location.pathname;
    if (isForeignSurface(path) || isMiniappHome(path)) return;
    rememberOpenedPage().catch((err: unknown) => {
      console.error('Страница первого визита не названа воркеру:', err instanceof Error ? err.message : err);
    });
  }, [pathname]);

  return null;
}
