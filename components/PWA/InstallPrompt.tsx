'use client';

import { useState, useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { isForeignSurface, isMiniAppPath } from '@/lib/embed/widget-frame';

/**
 * Где приглашение установить приложение НЕ показывается: путь покупки.
 *
 * Карточка встаёт снизу через 30 с после beforeinstallprompt и на карточке
 * тура ложилась поверх цены и «Выбрать дату» (оранжевая «Установить» прямо
 * над оранжевой кнопкой брони), на десктопе — в угол «Хочу тур» (аудит П1,
 * #100/#115). В витрине, на карточке тура и на экране успеха человек занят
 * покупкой; приложение ему предлагают в поле, а не посреди брони.
 * Сторож: tests/unit/install-prompt-placement.test.tsx.
 */
// /confirm — отправка заявки агента: карточка выезжала на кнопку «Отправить» (проход 25.11).
// /planner — пошаговая анкета планера: карточка перекрывала кнопку «Дальше» (проход 18.12).
export const INSTALL_PROMPT_HIDDEN_PREFIXES = ['/catalog', '/marketplace', '/booking-success', '/confirm', '/planner'];

export function installPromptHiddenOn(pathname: string | null): boolean {
  if (!pathname) return true;
  // Внутри iframe виджета и на сайте партнёра приложение Ведара не предлагают.
  if (isForeignSurface(pathname)) return true;
  // Внутри мини-приложения мессенджера ставить приложение бессмысленно (план §6.1).
  if (isMiniAppPath(pathname)) return true;
  return INSTALL_PROMPT_HIDDEN_PREFIXES.some(p => pathname === p || pathname.startsWith(p + '/'));
}

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function InstallPrompt() {
  const pathname = usePathname();
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [iosTip, setIosTip] = useState(false);
  const [show, setShow] = useState(false);
  const [hidden, setHidden] = useState(true);
  const [onTrailMode, setOnTrailMode] = useState(false);
  const dismissedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    // Не показывать если пользователь уже отклонил (14 дней). Хранилища
    // может не быть вовсе (встроенный браузер, экран в машине 21.11:
    // localStorage равен null) — тогда отказа не помним, а каркас не падает.
    let wasDismissed: string | null = null;
    try {
      wasDismissed = window.localStorage?.getItem('pwa-install-dismissed') ?? null;
    } catch (err) {
      console.warn('[InstallPrompt] хранилище недоступно:', err instanceof Error ? err.name : 'неизвестно');
    }
    if (wasDismissed) {
      const dismissedAt = parseInt(wasDismissed, 10);
      if (Date.now() - dismissedAt < 14 * 24 * 60 * 60 * 1000) {
        dismissedRef.current = true;
        return;
      }
    }
    dismissedRef.current = false;
    setHidden(false);

    const handler = (e: Event) => {
      e.preventDefault();
      if (dismissedRef.current) return;
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      if (timerRef.current) clearTimeout(timerRef.current);
      // Показать через 30 секунд чтобы не раздражать сразу
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        if (!dismissedRef.current) setShow(true);
      }, 30000);
    };
    window.addEventListener('beforeinstallprompt', handler);
    // iOS Safari не шлёт beforeinstallprompt: аккуратная подсказка «Поделиться → На экран Домой»
    // один раз через 30 с, если приложение ещё не запущено в standalone.
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const isIosSafari = /iPhone|iPad|iPod/i.test(ua) && /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
    const isStandalone = typeof window !== 'undefined' && (
      window.matchMedia?.('(display-mode: standalone)').matches === true
      || (navigator as Navigator & { standalone?: boolean }).standalone === true
    );
    if (isIosSafari && !isStandalone) {
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        if (!dismissedRef.current) {
          setIosTip(true);
          setShow(true);
        }
      }, 30000);
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      setHidden(true);
      setShow(false);
      setDeferredPrompt(null);
    }
  };

  const handleDismiss = () => {
    dismissedRef.current = true;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    try {
      window.localStorage?.setItem('pwa-install-dismissed', Date.now().toString());
    } catch (err) {
      console.warn('[InstallPrompt] отказ не сохранён:', err instanceof Error ? err.name : 'неизвестно');
    }
    setHidden(true);
    setShow(false);
    setDeferredPrompt(null);
  };

  useEffect(() => {
    if (pathname !== '/planning') { setOnTrailMode(false); return; }
    const check = () => {
      setOnTrailMode(new URLSearchParams(window.location.search).get('mode') === 'trail');
    };
    check();
    window.addEventListener('popstate', check);
    window.addEventListener('vedar:planning-tab', check);
    return () => {
      window.removeEventListener('popstate', check);
      window.removeEventListener('vedar:planning-tab', check);
    };
  }, [pathname]);

  // Не показывать если: скрыт, не ready, или нет ни deferredPrompt, ни iOS-подсказки.
  // В активном полевом навигаторе (/planning?mode=trail) карточка установки не должна
  // перекрывать нижнюю шторку приборов.
  if (hidden || !show || (!deferredPrompt && !iosTip) || onTrailMode || installPromptHiddenOn(pathname)) return null;

  return (
    <div className="fixed bottom-24 left-4 right-4 md:bottom-4 md:left-auto md:right-4 md:w-96 bg-[var(--bg-card)] shadow-lg rounded-lg p-4 z-[110] border border-[var(--border)]">
      <div className="flex items-start gap-3">
        {/* Иконка — SVG placeholder, будет заменена на PWA иконку */}
        <div className="w-12 h-12 rounded-xl bg-[var(--accent)]/10 flex items-center justify-center shrink-0">
          <svg className="w-6 h-6 text-[var(--accent)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3.055 11H5a2 2 0 012 2v1a2 2 0 002 2 2 2 0 012 2v2.945M8 3.935V5.5A2.5 2.5 0 0010.5 8h3A2.5 2.5 0 0016 5.5V3.935m3 8.965a2.5 2.5 0 01-4 0m-5.055 3.035a2.5 2.5 0 01-4 0M12 2a10 10 0 100 20 10 10 0 000-20z" />
          </svg>
        </div>
        <div className="flex-1">
          <h3 className="font-medium text-[var(--text-primary)]">Камчатка в кармане</h3>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            {iosTip && !deferredPrompt
              ? 'Чтобы открыть офлайн как приложение: нажмите «Поделиться» внизу Safari, затем «На экран Домой».'
              : 'Маршруты и SOS будут открываться без связи. А постом о Камчатке можно будет поделиться прямо в Ведар: Кузьмич подскажет, где это.'}
          </p>
          <div className="flex gap-2 mt-3">
            {deferredPrompt && (
              <button
                onClick={handleInstall}
                className="px-4 min-h-[44px] bg-[var(--accent)] text-white rounded-full text-sm font-medium hover:opacity-90 transition-opacity"
              >
                Установить
              </button>
            )}
            <button
              onClick={handleDismiss}
              className="px-4 min-h-[44px] text-[var(--text-secondary)] text-sm hover:text-[var(--text-primary)] transition-colors"
            >
              {iosTip && !deferredPrompt ? 'Понятно' : 'Позже'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
