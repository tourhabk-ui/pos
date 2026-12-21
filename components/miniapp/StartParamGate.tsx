'use client';

/**
 * Стартовый параметр запуска в лёгком мини-приложении `/m` (lib/miniapp/start-param).
 *
 * Ничего не рисует. Payload карты (`map`, `map-safety`, `place-*`, `volcano-*`)
 * уводит на `/map/compact` с тем же payload — старые ссылки карты продолжают
 * открывать карту, когда адрес мини-приложения в кабинете MAX переключат на
 * `/m`. Другой payload — метка источника: остаёмся на `/m`, метка пишется в
 * состояние (контекст мини-приложения), и в атрибут
 * `data-start-source` корня мини-приложения.
 *
 * Адрес читается сразу; мост MAX грузится асинхронно, поэтому
 * `initDataUnsafe.start_param` ждём до 3 с — как подпись запуска (state.tsx).
 */
import { useEffect } from 'react';
import {
  decideMiniAppStart, rememberMiniAppSource, startParamFromMaxBridge, startParamFromSearch,
} from '@/lib/miniapp/start-param';

const WAIT_MS = 3000;

export function StartParamGate({ onSource }: { onSource: (source: string) => void }) {
  useEffect(() => {
    let stop = false;
    let timer: number | undefined;
    const t0 = Date.now();

    const apply = (payload: string): boolean => {
      const d = decideMiniAppStart(payload);
      if (d.kind === 'map') {
        // Фрагмент адреса сохраняется: в нём мессенджер может нести данные запуска.
        window.location.replace(d.href + window.location.hash);
        return true;
      }
      if (d.kind === 'source') {
        rememberMiniAppSource(d.payload);
        onSource(d.payload);
        return true;
      }
      return false;
    };

    const fromUrl = startParamFromSearch(window.location.search);
    if (fromUrl && apply(fromUrl)) return;

    const tick = () => {
      if (stop) return;
      const fromBridge = startParamFromMaxBridge(window);
      if (fromBridge && apply(fromBridge)) return;
      if (Date.now() - t0 >= WAIT_MS) return;
      timer = window.setTimeout(tick, 100);
    };
    tick();
    return () => { stop = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, [onSource]);
  return null;
}
