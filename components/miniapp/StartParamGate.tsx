'use client';

/**
 * Стартовый параметр запуска в лёгком мини-приложении `/m` (lib/miniapp/start-param).
 *
 * Ничего не рисует. Payload карты (`map`, `map-safety`, `place-*`, `volcano-*`)
 * уводит на `/map/compact` с тем же payload — старые ссылки карты продолжают
 * открывать карту, когда адрес мини-приложения в кабинете MAX переключат на
 * `/m`. Экранный `startapp` (P1a: `sos`, `solo`, `trip`, `tours`, `route_<id>`,
 * `tour_*`, `partner`, `site_*`, ролевые `op_cal`, `guide_today`, `stay_cal`,
 * `rental_cal`…) открывает нужный экран `/m` один раз через Next router;
 * параметры адреса (UTM, сам `startapp`) и фрагмент сохраняются. Если экран
 * уже открыт — перехода нет, цикла нет. Другой payload — метка источника:
 * остаёмся на `/m`, метка пишется в состояние (контекст мини-приложения), и в
 * атрибут `data-start-source` корня мини-приложения.
 *
 * Адрес читается сразу; мост MAX грузится асинхронно, поэтому
 * `initDataUnsafe.start_param` ждём до 3 с — как подпись запуска (state.tsx).
 */
import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  decideMiniAppStart, isSameScreen, rememberMiniAppSource, startParamFromMaxBridge, startParamFromSearch,
  startScreenHref,
} from '@/lib/miniapp/start-param';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

const WAIT_MS = 3000;

/** Один переход по `startapp` на загрузку страницы: повторный монтаж не перекидывает снова. */
let redirected = false;
/** Для тестов. */
export const resetStartRedirect = () => { redirected = false; };

export function StartParamGate({ onSource }: { onSource: (source: string) => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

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
      if (d.kind === 'screen') {
        rememberMiniAppSource(d.payload);
        onSource(d.payload);
        if (!redirected && !isSameScreen(pathRef.current ?? window.location.pathname, d.href)) {
          redirected = true;
          const href = startScreenHref(d.href, window.location.search, window.location.hash);
          try {
            router.replace(href);
          } catch (err) {
            logSwallowedFailure('miniapp/start', 'переход по startapp', err);
          }
        }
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
  }, [onSource, router]);
  return null;
}
