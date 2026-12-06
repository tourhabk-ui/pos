'use client';

import { useEffect, useState } from 'react';
import { Bell, BellOff, Loader2, AlertTriangle } from 'lucide-react';

// Ключ из сборки — быстрый путь, когда переменная дошла до `next build`.
// Пустая строка здесь НЕ означает «push не настроен»: Dockerfile ключ в
// сборку не передаёт, и 05.09 владелец с установленной PWA не нашёл кнопку
// при ключах, заданных на сервере. Поэтому ключ спрашивается у сервера во
// время выполнения (/api/push/vapid-public-key), а сборочный — запасной.
const BUILD_TIME_KEY = (process.env.NEXT_PUBLIC_VAPID_KEY ?? '').trim();

/**
 * Сколько ждать ответа о ключе и регистрации service worker'а, прежде чем
 * перестать показывать «Загрузка...» (05.12, проверка /safety после #4118).
 */
export const PUSH_STATUS_TIMEOUT_MS = 8000;

/**
 * `navigator.serviceWorker.ready` не завершается НИКОГДА, если на странице
 * нет активного service worker'а (не зарегистрирован, регистрация упала или
 * ещё не дошла). Кнопка ждала его в состоянии `loading` и висела «Загрузка...»
 * бесконечно — на /safety и через 20 с после прихода ленты. Теперь ожидание
 * ограничено: не дождались — null, и кнопка уходит из «Загрузки».
 */
export function swReadyWithin(timeoutMs: number = PUSH_STATUS_TIMEOUT_MS): Promise<ServiceWorkerRegistration | null> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), timeoutMs);
    navigator.serviceWorker.ready.then(
      (reg) => { clearTimeout(t); resolve(reg); },
      () => { clearTimeout(t); resolve(null); },
    );
  });
}

async function resolveVapidPublicKey(): Promise<string | null> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const t = ctrl ? setTimeout(() => ctrl.abort(), PUSH_STATUS_TIMEOUT_MS) : null;
  try {
    const res = await fetch('/api/push/vapid-public-key', { cache: 'no-store', signal: ctrl?.signal });
    if (res.ok) {
      const data: unknown = await res.json();
      const key = data && typeof data === 'object' && 'key' in data ? (data as { key: unknown }).key : null;
      if (typeof key === 'string' && key.trim()) return key.trim();
      // Сервер ответил и сказал «не задано» — это ответ, а не сбой.
      return BUILD_TIME_KEY || null;
    }
  } catch {
    // Сети нет, роут недоступен или не ответил вовремя — остаётся сборочный ключ.
  } finally {
    if (t) clearTimeout(t);
  }
  return BUILD_TIME_KEY || null;
}

// Возвращаемый тип уточнён до Uint8Array<ArrayBuffer>: с TS 5.9
// applicationServerKey принимает только ArrayBuffer-backed BufferSource,
// а Uint8Array.from даёт Uint8Array<ArrayBufferLike> и не проходит.
function urlB64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/**
 * `failed` — третье состояние (§4.0, #1485). До 02.09 отказ сервера после
 * успешной подписки браузера оставлял подписку В БРАУЗЕРЕ: при следующем
 * заходе getSubscription() её находил, и кнопка показывала «Уведомления
 * включены», хотя в БД строки не было и broadcast до человека не доходил.
 * Кнопка врала ровно тем, кто хотел подписаться. Теперь при отказе сервера
 * подписка браузера снимается, а человеку говорится, что сохранить не вышло.
 */
/**
 * `unsupported` и `unconfigured` — разные вещи и оба ПОКАЗЫВАЮТСЯ, а не
 * возвращают null: до 05.09 кнопка молча исчезала в обоих случаях, и человек
 * с исправным телефоном не мог отличить «мой браузер не умеет» от «на сервере
 * не настроено». Пустое место не диагноз (§4.0).
 */
type State = 'checking' | 'loading' | 'unsupported' | 'unconfigured' | 'denied' | 'subscribed' | 'unsubscribed' | 'failed';

/**
 * `audience`: кому показывается кнопка. `settings` (по умолчанию) — экран
 * настроек, там «не настроено на сервере» — диагноз, который должен быть виден.
 * `tourist` — предложение на /sos и экранах подготовки: человеку в беде
 * серверная конфигурация не нужна и не понятна (#1779), состояние уходит в
 * консоль, а не на экран. Не молча (§4.0) — предупреждение в лог пишется.
 */
/**
 * Подписи предложения туристу (/safety, /sos, подготовка маршрута).
 *
 * 07.12, план Firecrawl + Эскиз: в серверном HTML /safety кнопка печатала
 * спиннер и «Загрузка...» — агент без JS читал это рядом с настоящей
 * обстановкой. Теперь до гидратации и пока браузер проверяет подписку
 * (`checking`) кнопка сразу с нормальной подписью; после проверки состояние
 * уточняется. Экран настроек (`settings`) — без изменений.
 */
export const TOURIST_PUSH_LABELS = {
  offer: 'Подписаться на тревоги',
  /** Нажали, пока браузер ещё проверяет подписку (обычно доли секунды). */
  checking: 'Проверяем…',
  subscribed: 'Подписка включена',
  unsupported: 'Браузер не поддерживает',
} as const;

/** Цель нажатия 44 px (DS §10): кнопка предложения туристу — палец в перчатке. */
const TOURIST_BTN = 'min-h-[44px]';

export function PushSubscribeButton({ audience = 'settings', pushConfigured }: {
  audience?: 'settings' | 'tourist';
  /**
   * Сервер знает, задан ли ключ VAPID (`NEXT_PUBLIC_VAPID_KEY` + приватный).
   * `false` — кнопка не рисуется и в серверном HTML: иначе она стояла бы в
   * разметке, а после гидратации исчезала («не настроено» туристу не
   * показывается, #1779). Не передан — решает клиент, как раньше.
   */
  pushConfigured?: boolean;
} = {}) {
  const tourist = audience === 'tourist';
  // Первый кадр (и SSR) для туриста — `checking`: та же кнопка, что после
  // проверки, без спиннера и без слова «Загрузка». Сервер и клиент рисуют
  // одно и то же — гидратация не расходится.
  const [state, setState] = useState<State>(
    tourist ? (pushConfigured === false ? 'unconfigured' : 'checking') : 'loading',
  );
  // Нажали в `checking`: кнопка честно говорит «Проверяем…», а не молчит.
  // Отложенный запуск подписки не делаем: разрешение на уведомления просит
  // браузер, и без свежего касания (проверка ключа и воркера может занять до
  // 8 с) он такой запрос отклонит.
  const [pressedEarly, setPressedEarly] = useState(false);
  const [vapidKey, setVapidKey] = useState<string | null>(null);

  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      setState('unsupported');
      return;
    }
    let cancelled = false;
    (async () => {
      const key = await resolveVapidPublicKey();
      if (cancelled) return;
      if (!key) { setState('unconfigured'); return; }
      setVapidKey(key);
      const reg = await swReadyWithin();
      if (cancelled) return;
      // Service worker'а нет — подписки быть не может; кнопка предлагает
      // включить, а сама подписка ещё раз подождёт его с тем же пределом.
      if (!reg) { setState(Notification.permission === 'denied' ? 'denied' : 'unsubscribed'); return; }
      const sub = await reg.pushManager.getSubscription();
      if (sub) { setState('subscribed'); return; }
      if (Notification.permission === 'denied') { setState('denied'); return; }
      setState('unsubscribed');
    })().catch(() => { if (!cancelled) setState('unsubscribed'); });
    return () => { cancelled = true; };
  }, []);

  const subscribe = async () => {
    if (!vapidKey) { setState('unconfigured'); return; }
    setState('loading');
    let sub: PushSubscription | null = null;
    try {
      const reg = await swReadyWithin();
      if (!reg) { setState('failed'); return; }
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlB64ToUint8Array(vapidKey),
      });
      const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      const res = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
      });
      if (!res.ok) {
        // Сервер не сохранил — снимаем подписку браузера, иначе при следующем
        // заходе она выглядит как рабочая.
        await sub.unsubscribe().catch(() => undefined);
        setState('failed');
        return;
      }
      setState('subscribed');
    } catch {
      if (Notification.permission === 'denied') { setState('denied'); return; }
      if (sub) {
        // Подписались в браузере, но до сервера не дошли (сеть) — тот же случай.
        await sub.unsubscribe().catch(() => undefined);
        setState('failed');
        return;
      }
      setState('unsubscribed');
    }
  };

  const unsubscribe = async () => {
    setState('loading');
    try {
      const reg = await swReadyWithin();
      if (!reg) { setState('subscribed'); return; }
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await fetch('/api/push/subscribe', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        });
        await sub.unsubscribe();
      }
      setState('unsubscribed');
    } catch {
      setState('subscribed');
    }
  };

  if (state === 'unsupported') {
    return (
      <div className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm text-[var(--text-muted)] bg-[var(--bg-card)] border border-[var(--border)]">
        <BellOff size={15} />
        {tourist ? TOURIST_PUSH_LABELS.unsupported : 'Этот браузер не умеет push-уведомления'}
      </div>
    );
  }

  if (state === 'unconfigured') {
    if (audience === 'tourist') {
      console.warn('[PushSubscribeButton] push не настроен на сервере (VAPID) — предложение туристу скрыто');
      return null;
    }
    return (
      <div className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm text-[var(--warning)] bg-[var(--bg-card)] border border-[var(--border)]">
        <AlertTriangle size={15} />
        Уведомления не настроены на сервере
      </div>
    );
  }

  if (state === 'checking') {
    // До конца проверки подписка невозможна (нет ключа или воркера), поэтому
    // кнопка aria-disabled, а нажатие не молчит: подпись меняется на
    // «Проверяем…» и возвращается, когда проверка закончилась.
    return (
      <button
        type="button"
        aria-disabled="true"
        aria-busy="true"
        onClick={() => setPressedEarly(true)}
        className={`flex items-center gap-2 px-4 py-2 ${TOURIST_BTN} rounded-lg text-sm font-medium text-white bg-[var(--accent)] hover:opacity-90 transition-opacity`}
      >
        <Bell size={15} />
        <span aria-live="polite">{pressedEarly ? TOURIST_PUSH_LABELS.checking : TOURIST_PUSH_LABELS.offer}</span>
      </button>
    );
  }

  if (state === 'loading') {
    return (
      <button disabled className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm text-[var(--text-muted)] bg-[var(--bg-card)] border border-[var(--border)]">
        <Loader2 size={15} className="animate-spin" />
        Загрузка...
      </button>
    );
  }

  if (state === 'denied') {
    return (
      <div className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm text-[var(--text-muted)] bg-[var(--bg-card)] border border-[var(--border)]">
        <BellOff size={15} />
        Уведомления заблокированы в браузере
      </div>
    );
  }

  if (state === 'subscribed') {
    return (
      <button
        onClick={unsubscribe}
        className={`flex items-center gap-2 px-4 py-2 ${tourist ? TOURIST_BTN : ''} rounded-lg text-sm font-medium text-[var(--text-secondary)] bg-[var(--bg-card)] border border-[var(--border)] hover:border-[var(--danger)]/40 hover:text-[var(--danger)] transition-colors`}
      >
        <Bell size={15} className="text-[var(--success)]" />
        {tourist ? TOURIST_PUSH_LABELS.subscribed : 'Уведомления включены'}
      </button>
    );
  }

  if (state === 'failed') {
    return (
      <div className="flex flex-col items-start gap-1.5">
        <div className="flex items-center gap-2 text-xs text-[var(--warning)]">
          <AlertTriangle size={14} />
          Не удалось сохранить подписку — попробуйте ещё раз
        </div>
        <button
          onClick={subscribe}
          className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium text-white bg-[var(--accent)] hover:opacity-90 transition-opacity"
        >
          <Bell size={15} />
          Повторить
        </button>
      </div>
    );
  }

  return (
    <button
      onClick={subscribe}
      className={`flex items-center gap-2 px-4 py-2 ${tourist ? TOURIST_BTN : ''} rounded-lg text-sm font-medium text-white bg-[var(--accent)] hover:opacity-90 transition-opacity`}
    >
      <Bell size={15} />
      {tourist ? TOURIST_PUSH_LABELS.offer : 'Включить уведомления'}
    </button>
  );
}
