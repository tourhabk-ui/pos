'use client';

import { useEffect } from 'react';
import { TELEGRAM_BRIDGE_SRC, isTelegramLaunch } from '@/lib/miniapp/bridge';

/**
 * Подключает мост Telegram — только когда страницу открыл сам Telegram.
 * Скрипт весит 27 КБ gzip (MAX — 6,7), и платить за него пользователю MAX или
 * обычного браузера незачем. Ставится на путях мини-приложения (сейчас
 * `/map/compact`); на остальных страницах сайта его нет.
 *
 * Нет скрипта — нет моста, и `miniAppBridge()` вернёт null: SOS и ссылки идут
 * обычным путём. `async`, после первой отрисовки: экран его не ждёт.
 */
export function TelegramBridgeScript() {
  useEffect(() => {
    if (document.querySelector(`script[src="${TELEGRAM_BRIDGE_SRC}"]`)) return;
    let storage: Storage | null = null;
    try { storage = window.sessionStorage; } catch { storage = null; }
    if (!isTelegramLaunch(window.location.hash, storage)) return;
    const el = document.createElement('script');
    el.src = TELEGRAM_BRIDGE_SRC;
    el.async = true;
    document.head.appendChild(el);
  }, []);
  return null;
}
