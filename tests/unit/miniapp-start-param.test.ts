// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  compactMapHrefForStartParam, decideMiniAppStart, forgetMiniAppSource, miniAppSource, rememberMiniAppSource,
  startParamFromMaxBridge, startParamFromSearch,
} from '@/lib/miniapp/start-param';
import { compactMapOpensHome, mapTargetFromSearch } from '@/lib/map/map-target';

afterEach(() => { forgetMiniAppSource(); });

describe('/m: чтение startapp', () => {
  it('из адреса: WebAppStartParam, startapp, tgWebAppStartParam', () => {
    expect(startParamFromSearch('?WebAppStartParam=map-safety')).toBe('map-safety');
    expect(startParamFromSearch('?startapp=pin')).toBe('pin');
    expect(startParamFromSearch('tgWebAppStartParam=m04')).toBe('m04');
    expect(startParamFromSearch('?WebAppStartParam=map&startapp=pin')).toBe('map');
  });

  it('битое и пустое — null', () => {
    expect(startParamFromSearch('')).toBeNull();
    expect(startParamFromSearch('?startapp=')).toBeNull();
    expect(startParamFromSearch('?startapp=%3Cscript%3E')).toBeNull();
    expect(startParamFromSearch(null)).toBeNull();
  });

  it('из моста MAX: initDataUnsafe.start_param', () => {
    expect(startParamFromMaxBridge({ WebApp: { initDataUnsafe: { start_param: 'place-avacha' } } })).toBe('place-avacha');
    expect(startParamFromMaxBridge({ WebApp: { initDataUnsafe: {} } })).toBeNull();
    expect(startParamFromMaxBridge({})).toBeNull();
    expect(startParamFromMaxBridge(undefined)).toBeNull();
  });
});

describe('/m: решение по startapp', () => {
  it('payload карты уводит на /map/compact с WebAppStartParam и startapp', () => {
    for (const p of ['map', 'map-safety', 'place-avacha', 'volcano-klyuchevskaya']) {
      const d = decideMiniAppStart(p);
      expect(d.kind, p).toBe('map');
      if (d.kind === 'map') {
        expect(d.href).toBe(`/map/compact?WebAppStartParam=${p}&startapp=${p}`);
        // Узкий вход карты такой адрес не отправляет на главную.
        const q = Object.fromEntries(new URL(d.href, 'https://vedarai.ru').searchParams);
        expect(compactMapOpensHome(q), p).toBe(false);
      }
    }
  });

  it('метки источника остаются на /m', () => {
    for (const p of ['pin', 'm04', 'm10', 'bio', 'channel']) {
      expect(decideMiniAppStart(p), p).toEqual({ kind: 'source', payload: p });
    }
    expect(decideMiniAppStart(null)).toEqual({ kind: 'none' });
  });

  it('/map/compact понимает и один startapp', () => {
    expect(compactMapOpensHome({ startapp: 'map-safety' })).toBe(false);
    expect(compactMapOpensHome({ startapp: 'pin' })).toBe(true);
    expect(compactMapOpensHome({})).toBe(true);
    expect(mapTargetFromSearch({ startapp: 'map-safety' })).toEqual({ kind: 'safety' });
    expect(mapTargetFromSearch({ startapp: 'place-mutnovsky' })).toEqual({ kind: 'place', ref: 'mutnovsky' });
  });

  it('адрес перехода кодирует payload', () => {
    expect(compactMapHrefForStartParam('place-a_b')).toBe('/map/compact?WebAppStartParam=place-a_b&startapp=place-a_b');
  });
});

describe('/m: метка источника', () => {
  it('запоминается в памяти страницы', () => {
    const spy = vi.fn();
    window.addEventListener('vedar:miniapp-start', spy);
    rememberMiniAppSource('m07');
    expect(miniAppSource()).toBe('m07');
    expect(spy).toHaveBeenCalledTimes(1);
    forgetMiniAppSource();
    expect(miniAppSource()).toBeNull();
  });
});
