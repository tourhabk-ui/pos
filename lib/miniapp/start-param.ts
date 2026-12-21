/**
 * Стартовый параметр мини-приложения (`startapp`) в лёгком мини-приложении `/m`.
 *
 * Зачем (21.12.2026, владелец: «делаем но в команде»): кнопку мини-приложения
 * бота Кузьмича в кабинете MAX планируют переключить с `/map/compact` на `/m`.
 * Старые ссылки постов и Кузьмича открывают мини-приложение с payload карты
 * (`map`, `map-safety`, `place-<ref>`, `volcano-<ref>`), и после переключения
 * они придут в `/m`. Такой payload `/m` мягко передаёт узкому входу карты
 * `/map/compact`, чтобы ссылки не сломались. Остальные payload (`pin`,
 * `m04`–`m10`, `bio`, `channel` и т. п.) — метки источника: человек остаётся
 * на `/m`, метка запоминается для состояния и аналитики.
 *
 * MAX передаёт payload двумя путями (dev.max.ru/docs/webapps/introduction,
 * «Payload в приложении»): GET-параметром адреса `WebAppStartParam` и полем
 * `window.WebApp.initDataUnsafe.start_param`. Ссылки сайта могут нести и
 * `startapp`. Payload — подсказка навигации, не доступ: проверяется только
 * форма (`[A-Za-z0-9_-]{1,512}`, как требует MAX).
 */

import { MAX_START_PARAM, START_PARAM_RE, TG_START_PARAM, mapTargetFromStartParam } from '@/lib/map/map-target';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

/** Параметры адреса, в которых может прийти стартовый параметр, по порядку. */
export const START_PARAM_QUERY_KEYS = [MAX_START_PARAM, 'startapp', TG_START_PARAM] as const;

/** Метка источника запуска `/m` — только форма payload MAX, иначе null. */
export function cleanStartParam(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim();
  return START_PARAM_RE.test(v) ? v : null;
}

/** Стартовый параметр из строки запроса адреса (`?a=b` или `a=b`). */
export function startParamFromSearch(search: string | URLSearchParams | null | undefined): string | null {
  if (search === null || search === undefined) return null;
  let params: URLSearchParams;
  try {
    params = typeof search === 'string' ? new URLSearchParams(search) : search;
  } catch (err) {
    // Строка запроса не разобралась — стартового параметра нет, экран не ломаем.
    logSwallowedFailure('miniapp/start', 'разбор строки запроса', err);
    return null;
  }
  for (const key of START_PARAM_QUERY_KEYS) {
    const v = cleanStartParam(params.get(key));
    if (v) return v;
  }
  return null;
}

/** Стартовый параметр из моста MAX (`initDataUnsafe.start_param`), если он есть. */
export function startParamFromMaxBridge(w: unknown): string | null {
  if (!w || typeof w !== 'object') return null;
  const app = (w as { WebApp?: unknown }).WebApp;
  if (!app || typeof app !== 'object') return null;
  const unsafe = (app as { initDataUnsafe?: unknown }).initDataUnsafe;
  if (!unsafe || typeof unsafe !== 'object') return null;
  return cleanStartParam((unsafe as { start_param?: unknown }).start_param);
}

/** Payload карты: такой открывает `/map/compact` (`map`, `map-safety`, `place-*`, `volcano-*`). */
export function isMapStartParam(payload: string | null): boolean {
  return payload !== null && mapTargetFromStartParam(payload) !== null;
}

/**
 * Адрес узкого входа карты для payload карты. Payload кладётся и в
 * `WebAppStartParam` (его читает `/map/compact`), и в `startapp` (метка в адресе).
 */
export function compactMapHrefForStartParam(payload: string): string {
  const v = encodeURIComponent(payload);
  return `/map/compact?${MAX_START_PARAM}=${v}&startapp=${v}`;
}

export type MiniAppStartDecision =
  | { kind: 'none' }
  | { kind: 'map'; payload: string; href: string }
  | { kind: 'source'; payload: string };

/** Что делать с найденным стартовым параметром на `/m`. */
export function decideMiniAppStart(payload: string | null): MiniAppStartDecision {
  if (!payload) return { kind: 'none' };
  if (isMapStartParam(payload)) return { kind: 'map', payload, href: compactMapHrefForStartParam(payload) };
  return { kind: 'source', payload };
}

/** Имя события окна: метка источника запуска `/m` определена. */
export const MINIAPP_SOURCE_EVENT = 'vedar:miniapp-start';

let memorySource: string | null = null;

/**
 * Запомнить метку источника в памяти страницы. В хранилище браузера не пишем:
 * мини-приложение ничего не держит на устройстве (state.tsx), а переход между
 * экранами `/m` память модуля переживает.
 */
export function rememberMiniAppSource(payload: string, w: Window | undefined = typeof window !== 'undefined' ? window : undefined): void {
  memorySource = payload;
  if (!w) return;
  try {
    w.dispatchEvent(new CustomEvent(MINIAPP_SOURCE_EVENT, { detail: { source: payload } }));
  } catch (err) {
    logSwallowedFailure('miniapp/start', 'событие метки источника', err);
  }
}

/** Метка источника запуска `/m`, если она была в этой загрузке страницы. */
export function miniAppSource(): string | null {
  return memorySource;
}

/** Для тестов: забыть метку в памяти. */
export function forgetMiniAppSource(): void {
  memorySource = null;
}
