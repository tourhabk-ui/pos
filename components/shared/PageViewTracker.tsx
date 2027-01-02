'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { isForeignSurface } from '@/lib/embed/widget-frame';
import { stripPathToken, stripUrlToken } from '@/lib/analytics/token-path';
import { cleanUtmMarks, hasUtm, utmFromSearch, type UtmMarks } from '@/lib/analytics/utm';
import { isMaxHref } from '@/lib/analytics/target-step';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { pageBehindSos } from '@/lib/offline/page-behind-sos';
import { markVisitDay, type ReturnBucket } from '@/lib/analytics/return-visit';

/**
 * Первичный счётчик платформы. Пишет не только факт захода, но и поведение:
 * откуда пришли ВНУТРИ сайта (from_path), сколько пробыли на странице (dwell)
 * и в каком визите это было (sessionId).
 *
 * sessionId — случайный, лежит в sessionStorage и умирает вместе с вкладкой.
 * Он нужен, чтобы выстроить переходы одного визита по порядку, и ни с
 * личностью, ни с аккаунтом не связан: длинного профиля посетителя платформа
 * не строит намеренно (152-ФЗ).
 */

const SESSION_KEY = 'vedar_sid';
/** Первые метки визита (first-touch): живут в sessionStorage вместе с визитом. */
const UTM_KEY = 'vedar_utm_first';
/** Сколько следить за появлением маркера 404 после отправки просмотра. */
const NOT_FOUND_RECHECK_MS = 1200;

/**
 * Случайный id визита. Только криптостойкий источник: randomUUID есть не
 * везде (нужен secure context), getRandomValues — есть. Math.random здесь
 * запрещён не из-за секретности id, а потому что предсказуемый генератор в
 * идентификаторе — это заготовка чужой ошибки; нет источника — визит
 * останется безымянным, и это честнее подделки.
 */
function randomId(): string | undefined {
  if (typeof crypto === 'undefined') return undefined;
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '');
  }
  if (typeof crypto.getRandomValues === 'function') {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  }
  return undefined;
}

function sessionId(): string | undefined {
  try {
    const existing = sessionStorage.getItem(SESSION_KEY);
    if (existing) return existing;
    const fresh = randomId();
    if (!fresh) return undefined;
    sessionStorage.setItem(SESSION_KEY, fresh);
    return fresh;
  } catch (err) {
    // Приватный режим или заблокированное хранилище: визит останется
    // безымянным. Просмотр важнее, чем связка переходов.
    logSwallowedFailure('page-view', 'id визита', err);
    return undefined;
  }
}


/**
 * First-touch UTM визита. Первый просмотр вкладки запоминает метки из адреса
 * (даже если их нет — пустая запись, чтобы поздняя метка не стала «первой»).
 * Дальше каждый просмотр визита несёт именно первые метки: так по визиту
 * видно, что переход из Дзена или ответа ИИ дошёл до тура или заявки.
 */
function firstTouchUtm(): UtmMarks {
  const current = utmFromSearch(window.location.search);
  try {
    const raw = sessionStorage.getItem(UTM_KEY);
    if (raw !== null) {
      const parsed: unknown = JSON.parse(raw);
      return cleanUtmMarks(parsed);
    }
    sessionStorage.setItem(UTM_KEY, JSON.stringify(current));
    return current;
  } catch (err) {
    // Хранилище недоступно: метки есть только у страницы входа с ними.
    if (hasUtm(current)) return current;
    logSwallowedFailure('page-view', 'первые метки визита', err);
    return {};
  }
}

/** Страница 404: маркер в разметке not-found (есть уже в SSR) или прежняя метка. */
function isNotFoundPage(): boolean {
  return document.documentElement.dataset.notFound === '1'
    || document.querySelector('[data-vedar-not-found]') !== null;
}

/**
 * Доклад времени на странице. sendBeacon переживает закрытие вкладки, обычный
 * fetch — нет; keepalive-fetch остаётся запасным путём для старых браузеров.
 */
function beaconDwell(id: string, ms: number): void {
  const payload = JSON.stringify({ id, ms: Math.round(ms) });
  try {
    if (navigator.sendBeacon) {
      navigator.sendBeacon('/api/analytics/dwell', new Blob([payload], { type: 'application/json' }));
      return;
    }
  } catch (err) { logSwallowedFailure('page-view', 'sendBeacon времени', err); }
  fetch('/api/analytics/dwell', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
    keepalive: true,
  }).catch((err: unknown) => { logSwallowedFailure('page-view', 'доклад времени', err); });
}

/** Текущий просмотр страницы: промис id строки и отложенный клик по MAX. */
interface CurrentView {
  path: string;
  id: Promise<string | null>;
  maxPending: boolean;
}

/** Визит уже отметил возврат: ярлык уходит один раз, с первым просмотром. */
const VISIT_MARKED_KEY = 'vedar_visit_marked';

/**
 * Ярлыки возврата для первого просмотра визита (#4945). Устройство помнит две
 * даты (lib/analytics/return-visit), наружу уходят только ярлык и неделя.
 * Нет sessionStorage — не шлём ничего: иначе каждый просмотр визита
 * считался бы «снова в тот же день».
 */
function visitReturnMarks(): { returnBucket?: ReturnBucket; cohortWeek?: string } {
  try {
    if (sessionStorage.getItem(VISIT_MARKED_KEY)) return {};
    sessionStorage.setItem(VISIT_MARKED_KEY, '1');
  } catch {
    return {};
  }
  let store: Storage | null = null;
  try { store = window.localStorage; } catch { store = null; }
  const m = markVisitDay(store);
  return m.cohortWeek ? { returnBucket: m.bucket, cohortWeek: m.cohortWeek } : { returnBucket: m.bucket };
}

/** Пометка клика по MAX на строке просмотра. sendBeacon переживает уход со страницы. */
function sendMaxClick(id: string, path: string | undefined): void {
  const payload = JSON.stringify({ path, maxClick: true, viewId: id });
  try {
    if (navigator.sendBeacon?.('/api/analytics/hit', new Blob([payload], { type: 'application/json' }))) return;
  } catch (err) {
    logSwallowedFailure('page-view', 'sendBeacon клика MAX', err);
  }
  fetch('/api/analytics/hit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
    keepalive: true,
  }).catch((err: unknown) => { logSwallowedFailure('page-view', 'клик MAX', err); });
}

export default function PageViewTracker() {
  const pathname = usePathname();
  const lastPath = useRef<string>('');
  /** id строки текущего просмотра — по нему дописывается время на странице. */
  const viewId = useRef<string | null>(null);
  /** Момент, с которого страница видима; null — вкладка скрыта. */
  const shownAt = useRef<number | null>(null);
  /** Накопленное видимое время: вкладку могут свернуть и вернуть. */
  const visibleMs = useRef(0);
  /** Просмотр, открытый сейчас: клик по MAX до ответа сервера ждёт его id. */
  const currentView = useRef<CurrentView | null>(null);

  /** Досказать время текущего просмотра. Один просмотр — один доклад. */
  const flushDwell = useRef(() => {
    const id = viewId.current;
    if (!id) return;
    const total = visibleMs.current + (shownAt.current ? Date.now() - shownAt.current : 0);
    if (total <= 0) return;
    beaconDwell(id, total);
  });

  useEffect(() => {
    if (!pathname || pathname === lastPath.current) return;
    // Смена страницы: промис id прежнего просмотра больше не отдаёт id клику.
    currentView.current = null;
    // Виджет в iframe на сайте партнёра — не визит на Ведар: без этой строки
    // каждый просмотр fishingkam.ru писался в page_views как /widget/<slug>.
    // Сайт партнёра на его домене (22.10) — тоже: там путь «/», и визит
    // партнёра записался бы заходом на главную Ведара.
    if (isForeignSurface(pathname)) return;
    const prevPath = lastPath.current || undefined;
    lastPath.current = pathname;

    // Уходя со страницы — досказать её время, пока строка ещё известна.
    flushDwell.current();

    viewId.current = null;
    visibleMs.current = 0;
    shownAt.current = Date.now();

    const utm = firstTouchUtm();
    // Next рендерит not-found.tsx, не меняя адрес: страницу опознаём по
    // маркеру в разметке not-found. Вложенные not-found (/places/[id],
    // /routes/[id], /catalog/tours/[id]) маркера не ставили, а при потоковой
    // отдаче маркер мог появиться позже эффекта — поэтому без маркера
    // проверяем ещё раз короткой задержкой, до отправки.
    // Просмотр уходит сразу, как раньше: задержка ломала бы доклад времени
    // при быстром уходе. Если маркера 404 ещё нет, короткое время следим за
    // разметкой и, если маркер появился (потоковая отдача), досылаем поправку
    // по id строки.
    const state = { id: null as string | null, late: false, done: false };
    // Клик по MAX до возврата id не теряется: он ждёт этот промис.
    let settleView: (id: string | null) => void = () => undefined;
    const view: CurrentView = {
      path: pathname,
      id: new Promise<string | null>((resolve) => { settleView = resolve; }),
      maxPending: false,
    };
    currentView.current = view;
    const correct = () => {
      if (!state.late || !state.id || state.done) return;
      state.done = true;
      fetch('/api/analytics/hit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: stripPathToken(pathname), notFoundFix: true, viewId: state.id }),
        keepalive: true,
      }).catch((err: unknown) => { logSwallowedFailure('page-view', 'поправка флага 404', err); });
    };
    const nf = isNotFoundPage();
    fetch('/api/analytics/hit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path: stripPathToken(pathname),
        referrer: stripUrlToken(document.referrer) || undefined,
        sessionId: sessionId(),
        fromPath: stripPathToken(prevPath),
        notFound: nf || undefined,
        // Приём без этих полей — не маяк. webdriver автоматический браузер
        // выставляет сам; обычный Chrome туриста — false.
        beacon: true,
        webdriver: navigator.webdriver === true,
        utmSource: utm.utm_source,
        utmMedium: utm.utm_medium,
        utmCampaign: utm.utm_campaign,
        // Экран SOS открыл сервис-воркер вместо страницы без сети (#4944):
        // адрес, с которого шли, во фрагменте и наружу не уходит — только факт.
        offlineSos: pathname === '/sos' && pageBehindSos(window.location.hash) !== null ? true : undefined,
        // Возврат без идентификатора (#4945): только у первого просмотра визита.
        ...visitReturnMarks(),
      }),
    })
      .then(r => r.json())
      .then((j: { id?: string | null }) => {
        // Ответ прежней страницы, пришедший после перехода, не подменяет id новой,
        // но поправку 404 своей строки всё равно досылает.
        state.id = j?.id ?? null;
        if (currentView.current === view) viewId.current = state.id;
        settleView(state.id);
        correct();
        // Страницу уже покинули кликом в MAX в этой же вкладке: id пришёл
        // позже клика — досылаем пометку сейчас.
        if (view.maxPending && state.id) {
          view.maxPending = false;
          sendMaxClick(state.id, stripPathToken(view.path));
        }
      })
      .catch((err: unknown) => {
        settleView(null);
        logSwallowedFailure('page-view', 'просмотр страницы', err);
      });
    if (nf) return;
    const observer = typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => {
          // После перехода наблюдатель прежней страницы может увидеть маркер
          // следующей (404) до очистки эффекта — чужой маркер не считаем.
          if (currentView.current !== view || !isNotFoundPage()) return;
          state.late = true;
          observer?.disconnect();
          correct();
        })
      : null;
    observer?.observe(document.documentElement, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['data-not-found', 'data-vedar-not-found'],
    });
    const timer = window.setTimeout(() => {
      observer?.disconnect();
      if (currentView.current === view && isNotFoundPage()) { state.late = true; correct(); }
    }, NOT_FOUND_RECHECK_MS);
    return () => { window.clearTimeout(timer); observer?.disconnect(); };
  }, [pathname]);

  // Клик по ссылке в MAX — целевой шаг текущего просмотра, не новый просмотр.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const target = e.target instanceof Element ? e.target.closest('a[href]') : null;
      if (!target || !isMaxHref(target.getAttribute('href'))) return;
      // Путь — тот, что трекер записал в строку просмотра (usePathname):
      // сервер сверяет его со строкой.
      const view = currentView.current;
      if (!view) return;
      const path = stripPathToken(view.path);
      const id = viewId.current;
      if (id) {
        sendMaxClick(id, path);
        return;
      }
      // id просмотра ещё не вернулся: клик ждёт промис и уходит, когда id придёт.
      view.maxPending = true;
      view.id
        .then((lateId) => {
          if (!lateId || !view.maxPending) return;
          view.maxPending = false;
          sendMaxClick(lateId, path);
        })
        .catch((err: unknown) => { logSwallowedFailure('page-view', 'ожидание id для клика MAX', err); });
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  // Время считаем только пока страница видима: свёрнутая вкладка — не чтение.
  useEffect(() => {
    const flush = () => flushDwell.current();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (shownAt.current) {
          visibleMs.current += Date.now() - shownAt.current;
          shownAt.current = null;
        }
        flush();
      } else if (!shownAt.current) {
        shownAt.current = Date.now();
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
    };
  }, []);

  return null;
}
