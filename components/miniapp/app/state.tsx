'use client';

/**
 * Состояние мини-приложения: кто открыл (подпись мессенджера), тема и связь.
 *
 * Подпись `initData` читается из моста (скрипты MAX и Telegram грузятся
 * асинхронно — ждём до 3 с) и уходит только своему серверу в заголовке.
 * Ничего не пишется ни в localStorage, ни в IndexedDB, ни в кэш: брони,
 * телефон оператора и ответы API живут только в памяти открытой страницы
 * (правило «кэш не держит данные пользователя»). Закрыли приложение — пусто.
 */
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { miniAppLaunch, type MiniAppLaunch } from '@/lib/miniapp/bridge';
import type { MiniappTripItem } from '@/lib/miniapp/trip-item';
import { StartParamGate } from '@/components/miniapp/StartParamGate';

interface Ctx {
  ready: boolean;
  launch: MiniAppLaunch | null;
  online: boolean;
  /** Метка источника запуска (`startapp`: `pin`, `m04`…`m10`, `bio`, `channel`); нет — null. */
  startSource: string | null;
}
const MiniAppCtx = createContext<Ctx>({ ready: false, launch: null, online: true, startSource: null });

export const useMiniApp = () => useContext(MiniAppCtx);

const WAIT_MS = 3000;

export function MiniAppProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<Ctx>({ ready: false, launch: null, online: true, startSource: null });
  const markSource = useCallback((source: string) => setState((s) => (s.startSource === source ? s : { ...s, startSource: source })), []);
  const [dark, setDark] = useState(false);

  useEffect(() => {
    let stop = false;
    const t0 = Date.now();
    const tick = () => {
      if (stop) return;
      const launch = miniAppLaunch();
      if (launch || Date.now() - t0 >= WAIT_MS) {
        setState((s) => ({ ...s, ready: true, launch }));
        const prefersDark = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
        setDark(launch?.colorScheme ? launch.colorScheme === 'dark' : prefersDark);
        return;
      }
      window.setTimeout(tick, 100);
    };
    tick();
    const net = () => setState((s) => ({ ...s, online: navigator.onLine !== false }));
    net();
    window.addEventListener('online', net);
    window.addEventListener('offline', net);
    return () => { stop = true; window.removeEventListener('online', net); window.removeEventListener('offline', net); };
  }, []);

  return (
    <MiniAppCtx.Provider value={state}>
      <StartParamGate onSource={markSource} />
      <div className="vm" data-vm-theme={dark ? 'dark' : 'light'} data-start-source={state.startSource ?? undefined}>{children}</div>
    </MiniAppCtx.Provider>
  );
}

export type TripView =
  | { kind: 'loading' }
  | { kind: 'outside' }
  /** Edge ответил 401 без исхода роута: список броней не открылся (роуты уже открыты в public-api-routes — это страховка). */
  | { kind: 'closed' }
  | { kind: 'unlinked' }
  | { kind: 'expired' }
  | { kind: 'failed' }
  | { kind: 'none' }
  | { kind: 'ok'; items: MiniappTripItem[]; loadedAt: number };

/** Последний ответ — только в памяти страницы, для экрана «Нет связи». */
let lastTrip: { items: MiniappTripItem[]; loadedAt: number } | null = null;
export const lastLoadedTrip = () => lastTrip;
/** Для тестов: забыть ответ. */
export const forgetTrip = () => { lastTrip = null; };

export function miniappHeaders(launch: MiniAppLaunch): Record<string, string> {
  return { 'x-vedar-init-data': launch.initData, 'x-vedar-platform': launch.platform };
}

/** Один запрос «Моей поездки»: подпись — в заголовке, ответ — не в кэш. */
export async function fetchTrip(l: MiniAppLaunch): Promise<TripView> {
  try {
    // Сессия мини-приложения в cookie (4 часа) — если подпись initData протухла (P1c).
    const res = await fetch('/api/miniapp/my-trip', { headers: miniappHeaders(l), cache: 'no-store', credentials: 'include' });
    const body = (await res.json().catch(() => null)) as { outcome?: string; items?: MiniappTripItem[] } | null;
    // 401 роута — «подпись устарела»; 401 без outcome (ответ Edge) — список не открылся.
    if (res.status === 401) return { kind: body?.outcome === 'forbidden' ? 'expired' : 'closed' };
    if (!res.ok || !body) return { kind: 'failed' };
    if (body.outcome === 'unlinked') return { kind: 'unlinked' };
    if (body.outcome === 'none') return { kind: 'none' };
    if (body.outcome === 'ok' && Array.isArray(body.items)) {
      lastTrip = { items: body.items, loadedAt: Date.now() };
      return { kind: 'ok', ...lastTrip };
    }
    return { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}

/**
 * Брони и повтор запроса. `retry` заново читает подпись из моста (после
 * «подпись устарела» мессенджер мог выдать свежую) и спрашивает сервер ещё
 * раз; пока идёт запрос, экран — заглушка. Кэша нет, ответ только в памяти.
 */
export function useMyTripRetry(): { view: TripView; retry: () => void } {
  const { ready, launch } = useMiniApp();
  const [view, setView] = useState<TripView>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [fresh, setFresh] = useState<MiniAppLaunch | null>(null);
  useEffect(() => {
    const l = fresh ?? launch;
    if (!ready || !l) return;
    let alive = true;
    fetchTrip(l).then((v) => { if (alive) setView(v); });
    return () => { alive = false; };
  }, [ready, launch, fresh, attempt]);
  const retry = () => {
    setView({ kind: 'loading' });
    setFresh(miniAppLaunch());
    setAttempt((n) => n + 1);
  };
  if (ready && !launch) return { view: { kind: 'outside' }, retry };
  return { view, retry };
}

export function useMyTrip(): TripView {
  return useMyTripRetry().view;
}

/**
 * Главная бронь экрана: день тура, затем подтверждённая, затем ждущая, затем
 * закрытые (в том числе прошедшие по дате). Внутри состояния — ближайшая по
 * дате вперёд; среди закрытых — самая свежая; без даты — в конце.
 */
export function primaryItem(items: MiniappTripItem[]): MiniappTripItem | null {
  const order: MiniappTripItem['state'][] = ['day', 'confirmed', 'waiting', 'closed'];
  for (const s of order) {
    const same = items.filter((i) => i.state === s);
    if (same.length === 0) continue;
    const dated = same.filter((i) => i.date !== null);
    if (dated.length === 0) return same[0]!;
    return dated.reduce((best, i) => {
      const a = i.date!;
      const b = best.date!;
      return (s === 'closed' ? a > b : a < b) ? i : best;
    });
  }
  return null;
}
