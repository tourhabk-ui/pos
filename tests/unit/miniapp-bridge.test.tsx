/**
 * Мост мини-приложения: MAX и Telegram (лёгкое мини-приложение, шаг 1 из 4).
 *
 * Сторож держит:
 *  - «внутри мессенджера» — непустая `initData`, а не наличие объекта: оба
 *    скрипта грузятся и в обычном браузере;
 *  - без Telegram и без MAX мост — null, ничего не бросает;
 *  - MAX работает как раньше (платформа `max`, `openLink`), Telegram — рядом;
 *  - чат бота открывается только ссылкой своего мессенджера;
 *  - читается payload `startapp` обоих мессенджеров;
 *  - скрипт Telegram грузится только на узком входе и только из Telegram, а
 *    CSP сайта не расширена: `telegram.org` в script-src страниц уже есть,
 *    `st.max.ru` — только у `/map/compact`.
 * Сети нет, форм и сообщений никто не отправляет.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import {
  TELEGRAM_BRIDGE_SRC, isTelegramLaunch, miniAppBridge,
} from '@/lib/miniapp/bridge';
import {
  MAP_START_PAYLOADS, MAX_START_PARAM, TG_START_PARAM, mapTargetFromSearch, mapTargetFromStartParam, tgStartAppLink,
} from '@/lib/map/map-target';
import { TelegramBridgeScript } from '@/components/miniapp/TelegramBridgeScript';

const INIT = 'query_id=1&auth_date=1&hash=x';
const tg = (extra: Record<string, unknown> = {}) => ({ Telegram: { WebApp: { initData: INIT, openLink: vi.fn(), openTelegramLink: vi.fn(), ...extra } } });
const max = (extra: Record<string, unknown> = {}) => ({ WebApp: { initData: INIT, openLink: vi.fn(), openMaxLink: vi.fn(), ...extra } });

afterEach(() => {
  cleanup();
  document.head.querySelectorAll('script').forEach((s) => s.remove());
  window.history.replaceState({}, '', '/');
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('мост: нет ни Telegram, ни MAX', () => {
  it('null и без исключений на любом окне', () => {
    expect(miniAppBridge({})).toBeNull();
    expect(miniAppBridge(undefined)).toBeNull();
    expect(miniAppBridge(null)).toBeNull();
    expect(miniAppBridge('window')).toBeNull();
    expect(miniAppBridge({ WebApp: null, Telegram: null })).toBeNull();
    expect(miniAppBridge({ Telegram: {} })).toBeNull();
    expect(miniAppBridge({ Telegram: { WebApp: 'x' } })).toBeNull();
  });

  it('скрипт загружен, но страница в обычном браузере (initData пуста) — null', () => {
    expect(miniAppBridge({ WebApp: { initData: '', openLink: vi.fn() } })).toBeNull();
    expect(miniAppBridge({ Telegram: { WebApp: { initData: '', openLink: vi.fn() } } })).toBeNull();
    expect(miniAppBridge({ Telegram: { WebApp: { initData: 42, openLink: vi.fn() } } })).toBeNull();
  });

  it('initData есть, а openLink нет — null, а не мост без метода', () => {
    expect(miniAppBridge({ Telegram: { WebApp: { initData: INIT } } })).toBeNull();
    expect(miniAppBridge({ WebApp: { initData: INIT } })).toBeNull();
  });

  it('без аргумента в jsdom (нет мессенджера) — null', () => {
    expect(miniAppBridge()).toBeNull();
  });
});

describe('мост Telegram', () => {
  it('внутри Telegram: платформа и openLink', () => {
    const w = tg();
    const b = miniAppBridge(w);
    expect(b?.platform).toBe('telegram');
    expect(b?.openLink('https://vedarai.ru/sos')).toBe(true);
    expect(w.Telegram.WebApp.openLink).toHaveBeenCalledWith('https://vedarai.ru/sos');
  });

  it('openLink бросил — false, и в лог идёт только имя ошибки', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const b = miniAppBridge(tg({ openLink: () => { throw new Error('secret=1'); } }));
    expect(b?.openLink('https://vedarai.ru/sos')).toBe(false);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/secret|query_id|hash=/);
  });

  it('чат бота — только ссылка t.me; чужие и битые адреса не открываются', () => {
    const w = tg();
    const b = miniAppBridge(w);
    expect(b?.openBotChat('https://t.me/kuzmichai_bot')).toBe(true);
    expect(w.Telegram.WebApp.openTelegramLink).toHaveBeenCalledWith('https://t.me/kuzmichai_bot');
    for (const bad of ['https://max.ru/id1_bot', 'http://t.me/x', 'https://t.me.evil.ru/x', 'javascript:alert(1)', 'tel:112', 'not a url', '']) {
      expect(b?.openBotChat(bad)).toBe(false);
    }
    expect(w.Telegram.WebApp.openTelegramLink).toHaveBeenCalledTimes(1);
  });

  it('в мост уходит нормализованный href, а не исходная строка', () => {
    const w = tg();
    const b = miniAppBridge(w);
    // WHATWG дописывает //: https:t.me/x → https://t.me/x
    expect(b?.openBotChat('https:t.me/x')).toBe(true);
    expect(w.Telegram.WebApp.openTelegramLink).toHaveBeenNthCalledWith(1, 'https://t.me/x');
    // точка в хосте в процентах — то же t.me после нормализации
    expect(b?.openBotChat('https://t%2eme/x')).toBe(true);
    expect(w.Telegram.WebApp.openTelegramLink).toHaveBeenNthCalledWith(2, 'https://t.me/x');
    expect(w.Telegram.WebApp.openTelegramLink).toHaveBeenCalledTimes(2);
  });

  it('нет openTelegramLink или он бросил — false, а не тишина', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(miniAppBridge(tg({ openTelegramLink: undefined }))?.openBotChat('https://t.me/kuzmichai_bot')).toBe(false);
    expect(miniAppBridge(tg({ openTelegramLink: () => { throw new Error('x'); } }))?.openBotChat('https://t.me/kuzmichai_bot')).toBe(false);
  });
});

describe('мост MAX — прежнее поведение', () => {
  it('платформа max, openLink как раньше', () => {
    const w = max();
    const b = miniAppBridge(w);
    expect(b?.platform).toBe('max');
    expect(b?.openLink('https://vedarai.ru/sos')).toBe(true);
    expect(w.WebApp.openLink).toHaveBeenCalledWith('https://vedarai.ru/sos');
  });

  it('если в окне оба объекта, берётся MAX с непустой initData, как до Telegram', () => {
    expect(miniAppBridge({ ...max(), ...tg() })?.platform).toBe('max');
    expect(miniAppBridge({ ...max({ initData: '' }), ...tg() })?.platform).toBe('telegram');
  });

  it('чат бота — только ссылка max.ru', () => {
    const w = max();
    const b = miniAppBridge(w);
    expect(b?.openBotChat('https://max.ru/id4101147649_bot')).toBe(true);
    expect(b?.openBotChat('https://t.me/kuzmichai_bot')).toBe(false);
    expect(w.WebApp.openMaxLink).toHaveBeenCalledTimes(1);
    expect(miniAppBridge(max({ openMaxLink: undefined }))?.openBotChat('https://max.ru/x_bot')).toBe(false);
  });
});

describe('payload startapp обоих мессенджеров', () => {
  it('те же payload\'ы — те же цели; битое — null', () => {
    expect(mapTargetFromStartParam('map-safety')).toEqual({ kind: 'safety' });
    expect(mapTargetFromStartParam('place-avacha')).toEqual({ kind: 'place', ref: 'avacha' });
    expect(mapTargetFromStartParam('a'.repeat(513))).toBeNull();
    expect(mapTargetFromStartParam('place avacha')).toBeNull();
    expect(mapTargetFromStartParam(null)).toBeNull();
  });

  it('MAX: WebAppStartParam читается как раньше', () => {
    expect(MAX_START_PARAM).toBe('WebAppStartParam');
    expect(mapTargetFromSearch({ WebAppStartParam: 'map-safety' })).toEqual({ kind: 'safety' });
    expect(mapTargetFromSearch({ WebAppStartParam: 'place-avacha' })).toEqual({ kind: 'place', ref: 'avacha' });
  });

  it('Telegram: tgWebAppStartParam читается тем же правилом', () => {
    expect(TG_START_PARAM).toBe('tgWebAppStartParam');
    expect(mapTargetFromSearch({ tgWebAppStartParam: 'map' })).toEqual({ kind: 'overview' });
    expect(mapTargetFromSearch({ tgWebAppStartParam: 'map-safety' })).toEqual({ kind: 'safety' });
    expect(mapTargetFromSearch({ tgWebAppStartParam: 'place-xyz' })).toEqual({ kind: 'place', ref: 'xyz' });
    expect(mapTargetFromSearch({ tgWebAppStartParam: ['volcano-mutnovsky', 'map'] })).toEqual({ kind: 'place', ref: 'mutnovsky' });
  });

  it('Telegram: битое и чужое — обзор края, не ошибка', () => {
    expect(mapTargetFromSearch({ tgWebAppStartParam: '../../etc' })).toEqual({ kind: 'overview' });
    expect(mapTargetFromSearch({ tgWebAppStartParam: 'x'.repeat(600) })).toEqual({ kind: 'overview' });
    expect(mapTargetFromSearch({ tgWebAppStartParam: '' })).toEqual({ kind: 'overview' });
    expect(mapTargetFromSearch({})).toEqual({ kind: 'overview' });
  });

  it('порядок: place, потом MAX, потом Telegram, потом show=safety; битый MAX не закрывает Telegram', () => {
    expect(mapTargetFromSearch({ place: 'a', WebAppStartParam: 'map-safety', tgWebAppStartParam: 'place-b' })).toEqual({ kind: 'place', ref: 'a' });
    expect(mapTargetFromSearch({ WebAppStartParam: 'place-m', tgWebAppStartParam: 'place-t' })).toEqual({ kind: 'place', ref: 'm' });
    expect(mapTargetFromSearch({ WebAppStartParam: 'bad!', tgWebAppStartParam: 'place-t' })).toEqual({ kind: 'place', ref: 't' });
    expect(mapTargetFromSearch({ tgWebAppStartParam: 'place-t', show: 'safety' })).toEqual({ kind: 'place', ref: 't' });
    expect(mapTargetFromSearch({ tgWebAppStartParam: 'nope', show: 'safety' })).toEqual({ kind: 'safety' });
  });

  it('ссылка запуска Telegram: бот и payload проверяются', () => {
    expect(tgStartAppLink('kuzmichai_bot', MAP_START_PAYLOADS.safety)).toBe('https://t.me/kuzmichai_bot?startapp=map-safety');
    expect(tgStartAppLink('kuzmichai_bot', MAP_START_PAYLOADS.place('avacha'))).toBe('https://t.me/kuzmichai_bot?startapp=place-avacha');
    expect(tgStartAppLink('bad bot', 'map')).toBeNull();
    expect(tgStartAppLink('abc', 'map')).toBeNull();
    expect(tgStartAppLink('kuzmichai_bot', 'a&b=c')).toBeNull();
    expect(tgStartAppLink('kuzmichai_bot', '')).toBeNull();
  });
});

describe('когда грузить скрипт Telegram', () => {
  it('признак — параметры запуска во фрагменте или в sessionStorage', () => {
    expect(isTelegramLaunch('#tgWebAppData=query_id%3D1&tgWebAppVersion=8.0')).toBe(true);
    expect(isTelegramLaunch('#tgWebAppVersion=8.0&tgWebAppPlatform=ios')).toBe(true);
    expect(isTelegramLaunch('', { getItem: (k) => (k === '__telegram__initParams' ? '{}' : null) })).toBe(true);
  });

  it('обычный браузер и MAX — нет', () => {
    expect(isTelegramLaunch('')).toBe(false);
    expect(isTelegramLaunch(null)).toBe(false);
    expect(isTelegramLaunch(undefined, null)).toBe(false);
    expect(isTelegramLaunch('#WebAppData=1&WebAppStartParam=map')).toBe(false);
    expect(isTelegramLaunch('#xtgWebAppData=1')).toBe(false);
    expect(isTelegramLaunch('', { getItem: () => null })).toBe(false);
    expect(isTelegramLaunch('', { getItem: () => { throw new Error('denied'); } })).toBe(false);
  });

  const tgScripts = () => document.head.querySelectorAll(`script[src="${TELEGRAM_BRIDGE_SRC}"]`);

  it('из Telegram — скрипт ставится один раз, async', () => {
    window.history.replaceState({}, '', '/map/compact#tgWebAppData=query_id%3D1&tgWebAppPlatform=android');
    const { rerender } = render(<TelegramBridgeScript />);
    expect(tgScripts().length).toBe(1);
    expect((tgScripts()[0] as HTMLScriptElement).async).toBe(true);
    rerender(<TelegramBridgeScript />);
    render(<TelegramBridgeScript />);
    expect(tgScripts().length).toBe(1);
  });

  it('в обычном браузере и в MAX — скрипт не ставится', () => {
    window.history.replaceState({}, '', '/map/compact#WebAppData=1&WebAppStartParam=map');
    render(<TelegramBridgeScript />);
    expect(tgScripts().length).toBe(0);
  });
});

describe('CSP: сайт не расширен', () => {
  it('telegram.org в script-src страниц уже есть; st.max.ru — только у /map/compact', async () => {
    const cfg = (await import('../../next.config.js')) as unknown as { default?: { headers: () => Promise<Array<{ source: string; headers: Array<{ key: string; value: string }> }>> }; headers?: () => Promise<Array<{ source: string; headers: Array<{ key: string; value: string }> }>> };
    const headers = await (cfg.headers ? cfg.headers() : cfg.default!.headers());
    const csp = (source: string) => headers.find((b) => b.source === source)?.headers.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
    const scriptSrc = (c: string) => /script-src ([^;]*);/.exec(c)?.[1] ?? '';
    const page = scriptSrc(csp('/:path((?!widget/).*)'));
    const compact = scriptSrc(csp('/map/compact'));
    expect(new URL(TELEGRAM_BRIDGE_SRC).origin).toBe('https://telegram.org');
    expect(page).toContain('https://telegram.org');
    expect(compact).toContain('https://telegram.org');
    expect(page).not.toContain('st.max.ru');
    expect(compact).toContain('https://st.max.ru');
  });
});
