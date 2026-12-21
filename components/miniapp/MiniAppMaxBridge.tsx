'use client';

/**
 * Нативность MAX в общем layout `/m` (P1a, владелец 22.12.2026 «делай»):
 * `window.WebApp.ready()` при монтировании и нативная `BackButton`.
 *
 * - `ready()` — клиент MAX убирает свой спиннер сразу, не дожидаясь таймера.
 * - `BackButton`: на вложенных экранах `/m/**` показывается; нажатие — шаг
 *   на родительский экран — тот же адрес, что у стрелки «Назад» в шапке
 *   (`Screen back`), через Next router. Так нативная кнопка и стрелка шапки
 *   всегда ведут одинаково, а вход по `startapp` не путает историю. На корне `/m`
 *   кнопка скрыта. Подписки снимаются при размонтировании.
 *
 * Вне MAX (браузер, Telegram без этих методов) ничего не делает и не падает.
 * Мост грузится асинхронно — ждём его до 3 с, как подпись запуска.
 */
import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

interface BackButtonLike {
  show?: () => unknown;
  hide?: () => unknown;
  onClick?: (cb: () => void) => unknown;
  offClick?: (cb: () => void) => unknown;
}
interface MaxAppLike { ready?: () => unknown; BackButton?: BackButtonLike }

const WAIT_MS = 3000;

export function maxApp(w: unknown = typeof window !== 'undefined' ? window : undefined): MaxAppLike | null {
  if (!w || typeof w !== 'object') return null;
  const app = (w as { WebApp?: unknown }).WebApp;
  return app && typeof app === 'object' ? (app as MaxAppLike) : null;
}

/** Корень мини-приложения: `/m` (со слэшем на конце тоже). */
export function isMiniAppRoot(pathname: string | null | undefined): boolean {
  if (!pathname) return true;
  return pathname.replace(/\/+$/, '') === '/m' || pathname === '';
}

/**
 * Родительский экран — как стрелка «Назад» в шапке (Screen back):
 * маршрут → «Еду сам», ваучер → «Моя поездка», роль кабинета → «Кабинет»,
 * остальные экраны → /m. На корне null.
 */
export function miniAppParent(pathname: string | null | undefined): string | null {
  if (isMiniAppRoot(pathname)) return null;
  const p = (pathname ?? '').replace(/\/+$/, '');
  if (p.startsWith('/m/route/')) return '/m/solo';
  if (p === '/m/voucher') return '/m/trip';
  if (p.startsWith('/m/cabinet/')) return '/m/cabinet';
  return '/m';
}

/** Безопасно вызвать `WebApp.ready()`. Вышло — true. */
export function callMaxReady(app: MaxAppLike | null): boolean {
  if (!app || typeof app.ready !== 'function') return false;
  try {
    app.ready();
    return true;
  } catch (err) {
    logSwallowedFailure('miniapp/bridge', 'WebApp.ready', err);
    return false;
  }
}

function bb(app: MaxAppLike | null, method: 'show' | 'hide'): void {
  const b = app?.BackButton;
  if (!b || typeof b[method] !== 'function') return;
  try {
    b[method]!();
  } catch (err) {
    logSwallowedFailure('miniapp/bridge', 'BackButton.' + method, err);
  }
}

/**
 * Подключить нативную «Назад». Возвращает функцию снятия: снимает обработчик и
 * прячет кнопку. Нет кнопки или методов — пустая функция.
 */
export function attachBackButton(app: MaxAppLike | null, onBack: () => void): { update: (root: boolean) => void; detach: () => void } {
  const b = app?.BackButton;
  if (!b || typeof b.onClick !== 'function') return { update: () => {}, detach: () => {} };
  try {
    b.onClick(onBack);
  } catch (err) {
    logSwallowedFailure('miniapp/bridge', 'BackButton.onClick', err);
    return { update: () => {}, detach: () => {} };
  }
  return {
    update: (root: boolean) => bb(app, root ? 'hide' : 'show'),
    detach: () => {
      if (typeof b.offClick === 'function') {
        try {
          b.offClick(onBack);
        } catch (err) {
          logSwallowedFailure('miniapp/bridge', 'BackButton.offClick', err);
        }
      }
      bb(app, 'hide');
    },
  };
}

export function MiniAppMaxBridge() {
  const router = useRouter();
  const pathname = usePathname();
  const ctl = useRef<ReturnType<typeof attachBackButton> | null>(null);
  const rootRef = useRef(isMiniAppRoot(pathname));
  const pathNow = useRef(pathname);

  useEffect(() => {
    let stop = false;
    let timer: number | undefined;
    const t0 = Date.now();
    const onBack = () => {
      try {
        // Без связи OfflineGate показывает экран «Нет связи», у которого стрелка ведёт на /m.
        const parent = navigator.onLine === false && !isMiniAppRoot(pathNow.current) ? '/m' : miniAppParent(pathNow.current);
        if (parent) router.push(parent);
      } catch (err) {
        logSwallowedFailure('miniapp/bridge', 'переход назад', err);
      }
    };
    const tick = () => {
      if (stop) return;
      const app = maxApp();
      if (app) {
        callMaxReady(app);
        ctl.current = attachBackButton(app, onBack);
        ctl.current.update(rootRef.current);
        return;
      }
      if (Date.now() - t0 >= WAIT_MS) return;
      timer = window.setTimeout(tick, 100);
    };
    tick();
    return () => {
      stop = true;
      if (timer !== undefined) window.clearTimeout(timer);
      ctl.current?.detach();
      ctl.current = null;
    };
  }, [router]);

  useEffect(() => {
    rootRef.current = isMiniAppRoot(pathname);
    pathNow.current = pathname;
    ctl.current?.update(rootRef.current);
  }, [pathname]);

  return null;
}
