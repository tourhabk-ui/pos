/**
 * Мост мини-приложения мессенджера — то немногое, что нужно узкому входу в
 * карту (`/map/compact`, docs/CHAT_MINIAPPS_PLAN.md §6.1). Мостов два.
 *
 * MAX кладёт в окно объект `window.WebApp` (скрипт
 * `https://st.max.ru/js/max-web-app.js`, dev.max.ru/docs/webapps/bridge,
 * прочитано 27.11). Telegram — `window.Telegram.WebApp` (скрипт
 * `https://telegram.org/js/telegram-web-app.js`, core.telegram.org/bots/webapps,
 * прочитано 03.12). Оба скрипта грузятся и в обычном браузере, поэтому «мы
 * внутри мессенджера» — не наличие объекта, а непустая строка `initData`: её
 * мессенджер передаёт только запущенному в нём приложению.
 *
 * У каждого метода есть исход «не поддерживается здесь»: нет моста, нет
 * метода, метод бросил — `false`, и вызывающий идёт обычным путём. Здесь нет
 * входа и проверки подписи: `initData` не читается дальше «пуста ли» и
 * никуда не пишется (план §6.2, гигиена логов). Проверка подписи — отдельно,
 * на сервере: `lib/miniapp/init-data.ts`.
 *
 * Порядок поиска: сначала MAX (как было до Telegram — его поведение не
 * менялось), затем Telegram.
 */

import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { shareLink } from '@/lib/share';

/** Адрес скрипта моста MAX — тот же, что разрешён CSP узкого входа (next.config.js). */
export const MAX_BRIDGE_SRC = 'https://st.max.ru/js/max-web-app.js';

/**
 * Адрес скрипта моста Telegram. В CSP страниц сайта `https://telegram.org`
 * в script-src уже стоит (виджет входа), отдельного правила для узкого входа
 * не нужно. Грузится только на путях мини-приложения и только когда страницу
 * открыл Telegram (`isTelegramLaunch`).
 */
export const TELEGRAM_BRIDGE_SRC = 'https://telegram.org/js/telegram-web-app.js';

export interface MiniAppBridge {
  platform: 'max' | 'telegram';
  /** Открыть адрес во внешнем браузере. Не вышло — false. */
  openLink(url: string): boolean;
  /**
   * Открыть чат бота внутри мессенджера: `https://t.me/…` в Telegram,
   * `https://max.ru/…` в MAX. Чужой адрес, нет метода или он бросил — false,
   * и вызывающий открывает `openLink` или обычную ссылку.
   */
  openBotChat(url: string): boolean;
}

/** Общая часть объекта моста обоих мессенджеров. */
interface BridgeApp {
  initData?: unknown;
  openLink?: unknown;
  openTelegramLink?: unknown;
  openMaxLink?: unknown;
  shareMaxContent?: unknown;
}

interface BridgeWindow {
  WebApp?: BridgeApp;
  Telegram?: { WebApp?: BridgeApp };
}

/** Хост ссылки на чат, который понимает мессенджер. */
const CHAT_HOST: Record<MiniAppBridge['platform'], string> = { max: 'max.ru', telegram: 't.me' };

/**
 * Нормализованный адрес чата, или null. В мост уходит `u.href`, не исходная
 * строка: `https:t.me/x` и `https://t%2eme/x` становятся `https://t.me/x`.
 */
function chatHref(platform: MiniAppBridge['platform'], url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.hostname !== CHAT_HOST[platform]) return null;
    return u.href;
  } catch {
    return null;
  }
}

function insideMessenger(app: unknown): app is BridgeApp {
  if (!app || typeof app !== 'object') return false;
  const data = (app as BridgeApp).initData;
  return typeof data === 'string' && data.length > 0;
}

function call(app: BridgeApp, method: unknown, name: string, url: string): boolean {
  if (typeof method !== 'function') return false;
  try {
    method.call(app, url);
    return true;
  } catch (err) {
    console.error(`[miniapp] ${name} не сработал:`, err instanceof Error ? err.name : 'unknown');
    return false;
  }
}

function build(platform: MiniAppBridge['platform'], app: BridgeApp): MiniAppBridge | null {
  if (typeof app.openLink !== 'function') return null;
  const chat = platform === 'max' ? app.openMaxLink : app.openTelegramLink;
  const chatName = platform === 'max' ? 'openMaxLink' : 'openTelegramLink';
  return {
    platform,
    openLink: (url: string) => call(app, app.openLink, 'openLink', url),
    openBotChat: (url: string) => {
      const href = chatHref(platform, url);
      return href !== null && call(app, chat, chatName, href);
    },
  };
}

/** Мост, если страница открыта внутри MAX или Telegram. Иначе — null. */
export function miniAppBridge(w: unknown = typeof window !== 'undefined' ? window : undefined): MiniAppBridge | null {
  if (!w || typeof w !== 'object') return null;
  const win = w as BridgeWindow;
  if (insideMessenger(win.WebApp)) return build('max', win.WebApp);
  const tg = win.Telegram && typeof win.Telegram === 'object' ? win.Telegram.WebApp : undefined;
  if (insideMessenger(tg)) return build('telegram', tg);
  return null;
}

/**
 * Открыт ли узкий вход из Telegram: клиент кладёт параметры запуска во
 * фрагмент адреса (`#tgWebAppData=…&tgWebAppPlatform=…`), а скрипт моста
 * запоминает их в `sessionStorage` под ключом `__telegram__initParams` — после
 * перехода внутри приложения фрагмента уже нет. Содержимое не читается: нужен
 * только признак, чтобы не тянуть 27 КБ скрипта пользователю MAX и обычному
 * браузеру.
 */
export function isTelegramLaunch(
  hash: string | null | undefined,
  storage?: { getItem(key: string): string | null } | null,
): boolean {
  if (typeof hash === 'string' && /(?:^|[#&])tgWebApp(?:Data|Platform)=/.test(hash)) return true;
  try {
    const stored = storage?.getItem('__telegram__initParams');
    return typeof stored === 'string' && stored.length > 0;
  } catch {
    return false;
  }
}

/** Подпись запуска мини-приложения — для узких роутов /api/miniapp/* (план §6.2). */
export interface MiniAppLaunch {
  platform: 'max' | 'telegram';
  /** Подписанная строка мессенджера: уходит только своему серверу в заголовке, в лог и в хранилище не пишется. */
  initData: string;
  /** Тема клиента Telegram (`colorScheme`); у MAX её нет — решает prefers-color-scheme. */
  colorScheme: 'light' | 'dark' | null;
}

/**
 * Подпись запуска, если страница открыта внутри MAX или Telegram. Иначе null.
 * Проверка подписи — только на сервере (lib/miniapp/init-data.ts);
 * `initDataUnsafe` не читается вовсе.
 */
export function miniAppLaunch(w: unknown = typeof window !== 'undefined' ? window : undefined): MiniAppLaunch | null {
  if (!w || typeof w !== 'object') return null;
  const win = w as BridgeWindow;
  if (insideMessenger(win.WebApp)) return { platform: 'max', initData: win.WebApp.initData as string, colorScheme: null };
  const tg = win.Telegram && typeof win.Telegram === 'object' ? win.Telegram.WebApp : undefined;
  if (insideMessenger(tg)) {
    const scheme = (tg as { colorScheme?: unknown }).colorScheme;
    return { platform: 'telegram', initData: tg.initData as string, colorScheme: scheme === 'dark' || scheme === 'light' ? scheme : null };
  }
  return null;
}

export interface ShareMaxContentInput {
  text: string;
  link?: string;
}

export type ShareMaxContentOutcome = 'max' | 'web' | 'copied' | 'unavailable';

interface ShareClipboard {
  clipboard?: { writeText?: (text: string) => Promise<void> };
}

/**
 * Поделиться контентом через нативный MAX WebApp share API (WebApp.shareMaxContent)
 * с безопасным фолбэком на единый shareLink из lib/share.ts и копирование в буфер.
 */
export async function shareMaxContent(
  input: ShareMaxContentInput,
  w: unknown = typeof window !== 'undefined' ? window : undefined,
  nav?: ShareClipboard,
): Promise<ShareMaxContentOutcome> {
  const text = input.text.trim();
  const link = input.link?.trim() || undefined;
  if (!text && !link) return 'unavailable';

  if (w && typeof w === 'object') {
    const app = (w as BridgeWindow).WebApp;
    if (insideMessenger(app) && typeof app.shareMaxContent === 'function') {
      try {
        const payload = link ? { text, link } : { text };
        const res = await (app.shareMaxContent as (p: { text: string; link?: string }) => unknown).call(app, payload);
        if (res === false) return 'unavailable';
        if (res && typeof res === 'object' && 'status' in res) {
          const st = String((res as { status?: unknown }).status ?? '').toLowerCase();
          if (st === 'cancelled' || st === 'canceled' || st === 'cancel' || st === 'error' || st === 'failed') {
            return 'unavailable';
          }
        }
        return 'max';
      } catch (err) {
        logSwallowedFailure('miniapp/bridge', 'shareMaxContent не сработал', err);
      }
    }
  }

  if (nav?.clipboard && typeof nav.clipboard.writeText === 'function') {
    try {
      const full = link ? (text ? `${text}\n${link}` : link) : text;
      await nav.clipboard.writeText(full);
      return 'copied';
    } catch (err) {
      logSwallowedFailure('miniapp/bridge', 'clipboard.writeText не сработал', err);
      return 'unavailable';
    }
  }

  if (link) {
    const outcome = await shareLink({ title: text || link, text, url: link });
    if (outcome === 'shared') return 'web';
    if (outcome === 'copied') return 'copied';
    return 'unavailable';
  }

  const clip = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
  if (clip && typeof clip.writeText === 'function') {
    try {
      await clip.writeText(text);
      return 'copied';
    } catch (err) {
      logSwallowedFailure('miniapp/bridge', 'clipboard.writeText не сработал', err);
    }
  }

  return 'unavailable';
}
