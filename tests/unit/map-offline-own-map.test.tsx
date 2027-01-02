// @vitest-environment jsdom
/**
 * /map без связи показывает скачанную карту (01.01.2027).
 *
 * До этого дня экран всегда просил чужие тайлы: человек скачивал регион,
 * уходил из сети и видел пустой фон. Судится рендером экрана и настоящим
 * списком файлов региона в кэше.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  own: [] as Array<Record<string, unknown>>,
  spare: 0,
  leaflet: {} as Record<string, unknown>,
  peers: new Map<string, unknown>(),
  routes: [] as unknown[],
}));

vi.mock('next/dynamic', () => ({
  default: (load: () => unknown) => {
    const map = /LeafletMap|VedarMap/.exec(String(load))?.[0];
    if (String(load).includes('PlaceMapSheet')) return (props: Record<string, unknown>) => <PlaceMapSheet {...(props as unknown as React.ComponentProps<typeof PlaceMapSheet>)} />;
    return (props: Record<string, unknown>) => {
      if (map === 'VedarMap') h.own.push(props);
      if (map === 'LeafletMap') { h.spare++; h.leaflet = props; }
      return map ? <div data-testid={map} /> : null;
    };
  },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/map',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/hooks/use-mesh', () => ({ useMesh: () => ({ peers: h.peers }) }));
vi.mock('@/hooks/useMapQuakes', () => ({ MAP_QUAKE_HOURS: 24, useMapQuakes: () => ({ quakes: [], state: 'ok' }) }));
vi.mock('@/lib/offline/db', () => ({ getAllOfflineRoutes: async () => h.routes }));

import { PlaceMapSheet } from '@/components/map/PlaceMapSheet';
import MapPageClient from '@/app/map/_MapPageClient';
import { REGIONS } from '@/lib/geo/regions';
import { builtRegionPacks } from '@/lib/map/field-base-map';
import { planPackFiles } from '@/lib/offline/pack-files';

const STORE = 'https://s3.example/bucket';
/** Файлы, которые кладёт «Скачать» — со своего домена, а страница знает адрес хранилища. */
const regionFiles = (lat: number, lng: number) => {
  const region = Object.values(REGIONS).find(({ bbox: b }) => lat >= b.south && lat <= b.north && lng >= b.west && lng <= b.east)!;
  return planPackFiles(region.bbox, builtRegionPacks('/'))!.files.map((f) => new URL(f.url, 'https://vedarai.ru').href);
};
const AVACHA = regionFiles(53.05, 158.65);

const phoneHas = (urls: string[] | Error) => vi.stubGlobal('caches', {
  open: async () => ({
    keys: async () => { if (urls instanceof Error) throw urls; return urls.map((url) => ({ url })); },
  }),
});
/** Контраст двух токенов светлой темы по WCAG — из настоящего globals.css. */
const lightContrast = (a: string, b: string) => {
  const css = readFileSync('app/globals.css', 'utf-8');
  const from = css.indexOf(':root[data-theme="light"] {');
  const light = css.slice(from, css.indexOf('}', from));
  const lum = (name: string) => {
    const hex = new RegExp(`--${name}:\\s*#([0-9A-Fa-f]{6})`).exec(light)![1];
    const [r, g, bl] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const open = async () => {
  render(<MapPageClient mapPackBaseUrl={STORE} />);
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
};

beforeEach(() => {
  h.own.length = 0; h.spare = 0; h.peers = new Map(); h.routes = [];
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('/map без связи', () => {
  it('регион скачан — своя карта, и просит она только скачанное', async () => {
    phoneHas(AVACHA);
    await open();
    await waitFor(() => expect(screen.getByTestId('VedarMap')).toBeTruthy());
    expect(h.spare, 'запасная не мелькает').toBe(0);
    const packs = h.own.at(-1)!.packs as Array<{ region: string }>;
    expect(packs.length).toBeGreaterThan(1);
    for (const p of packs) expect(AVACHA.some((u) => u.includes(`/${p.region}.`)), p.region).toBe(true);
    expect(document.body.textContent).toContain('карта сохранена');
    expect(document.body.textContent, 'точки на карте есть').not.toMatch(/не скачано|Все\s*0/);
  });

  it('не скачано ничего — запасная карта и «не скачано»', async () => {
    phoneHas([]);
    await open();
    await waitFor(() => expect(screen.getByTestId('LeafletMap')).toBeTruthy());
    expect(h.own).toHaveLength(0);
    expect(document.body.textContent).toContain('не скачано');
  });

  it('кэш не ответил — запасная карта, а не пустой экран', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    phoneHas(new Error('закрыт'));
    await open();
    await waitFor(() => expect(screen.getByTestId('LeafletMap')).toBeTruthy());
    expect(log.mock.calls.flat().join(' ')).toContain('сохранённая карта не прочитана');
  });

  it('клетка легла не целиком — её карта не просит', async () => {
    const broken = AVACHA.find((u) => /cell-.*\.vector\./.test(u))!;
    phoneHas(AVACHA.filter((u) => u !== broken));
    await open();
    await waitFor(() => expect(h.own.length).toBeGreaterThan(0));
    const cell = /map-packs\/([^.]+)/.exec(broken)![1];
    expect((h.own.at(-1)!.packs as Array<{ region: string }>).map((p) => p.region)).not.toContain(cell);
  });

  describe('скачанное закрытие видно в карточке', () => {
    const CLOSED = 'Проезд закрыт до схода снега';
    const saved = (over: object) => ({
      id: 'zapis', title: 'Вулкан Козельский', kind: 'place', locationType: 'volcano', lat: 53.23, lng: 158.87,
      description: '', activeAlerts: [CLOSED], alertsAt: Date.UTC(2026, 11, 30, 3), isOpen: null, ...over,
    });
    const card = () => screen.getByTestId('sheet-safety-status').textContent ?? '';
    const tap = (hit: object) => act(async () => {
      (h.own.at(-1)!.onPlaceClick as (p: unknown) => void)({ id: 'mesto', name: 'Вулкан Козельский', kind: 'volcano', lat: 53.2301, lng: 158.8701, ...hit });
    });

    it('номер места на карте и в списке разный — узнаётся по имени и точке', async () => {
      // Маршрут с тем же именем и в той же точке — не место («Лавовая падь»).
      h.routes = [saved({ id: 'put', kind: 'route', activeAlerts: ['Закрыт маршрут'] }), saved({})];
      phoneHas(AVACHA);
      await open();
      await waitFor(() => expect(h.own.length).toBeGreaterThan(0));
      await tap({});
      expect(card()).toContain(CLOSED);
      // Тёзка в другом месте чужого закрытия не получает.
      await tap({ lat: 54.9 });
      expect(card()).not.toContain(CLOSED);
      expect(card()).toContain('не проверены');
    });

    it('расстояние до места — настоящее, а не в тысячу раз больше', async () => {
      const here = { coords: { latitude: 53.2301, longitude: 158.8701 - 0.075 } };
      let lost = () => undefined as void;
      vi.stubGlobal('navigator', Object.assign(Object.create(navigator), {
        geolocation: { watchPosition: (ok: (p: unknown) => void, no: () => void) => { lost = no; ok(here); return 1; }, clearWatch: () => undefined },
      }));
      phoneHas(AVACHA);
      await open();
      await waitFor(() => expect(h.own.length).toBeGreaterThan(0));
      await act(async () => { screen.getByText('GPS').closest('button')!.click(); });
      await tap({});
      expect(document.body.textContent).toMatch(/· 5 км от вас/);
      // GPS пропал — где человек теперь, неизвестно, и «от вас» не говорится.
      await act(async () => { lost(); });
      expect(document.body.textContent).not.toContain('от вас');
    });

    it('свои координаты и отказ GPS — над нижней полосой, а не под ней', async () => {
      const size = (name: string, get: (el: HTMLElement) => unknown) => vi.spyOn(HTMLElement.prototype, name as 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) { return get(this) as number; });
      size('offsetParent', (el) => el.parentElement);
      size('offsetTop', () => 600);
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(760);
      let gps = { ok: (_: unknown) => undefined as void, no: () => undefined as void };
      vi.stubGlobal('navigator', Object.assign(Object.create(navigator), {
        geolocation: { watchPosition: (ok: (p: unknown) => void, no: () => void) => { gps = { ok, no }; return 1; }, clearWatch: () => undefined },
      }));
      phoneHas(AVACHA);
      await open();
      await waitFor(() => expect(h.own.length).toBeGreaterThan(0));
      await act(async () => { screen.getByText('GPS').closest('button')!.click(); });
      // Места ещё не было ни разу: об отказе говорит сама карта, над полосой.
      await act(async () => { gps.no(); });
      expect(screen.queryByTestId('offline-my-coords')).toBeNull();
      expect(h.own.at(-1)!.positionNoteOutside).toBe(false);
      expect(h.own.at(-1)!.bottomInset).toBeGreaterThanOrEqual(160);

      const fix = { coords: { latitude: 53.03, longitude: 158.66 } };
      await act(async () => { gps.ok(fix); });
      const plate = () => screen.getByTestId('offline-my-coords');
      expect(plate().textContent).toBe('Вы здесь53.0300, 158.6600');
      expect(parseInt(plate().style.bottom, 10)).toBeGreaterThan(160);

      // GPS пропал: координаты прежние, и это сказано; второй плашки от карты нет.
      await act(async () => { gps.no(); });
      expect(plate().textContent).toMatch(/^Место на \d{2}\.\d{2}, \d{2}:\d{2} по Камчатке, сейчас не определено53\.0300, 158\.6600$/);
      expect(h.own.at(-1)!.positionNoteOutside).toBe(true);
      await act(async () => { gps.ok(fix); });
      expect(plate().textContent).toContain('Вы здесь');

      // Выключили и включили снова: до нового сигнала место — прежнее.
      await act(async () => { screen.getByText('GPS ON').closest('button')!.click(); });
      await act(async () => { screen.getByText('GPS').closest('button')!.click(); });
      expect(plate().textContent).toContain('сейчас не определено');
    });

    it('экстренная панель и SMS на 112 называют, когда определено место', async () => {
      let gps = { ok: (_: unknown) => undefined as void, no: () => undefined as void };
      vi.stubGlobal('navigator', Object.assign(Object.create(navigator), {
        geolocation: { watchPosition: (ok: (p: unknown) => void, no: () => void) => { gps = { ok, no }; return 1; }, clearWatch: () => undefined },
      }));
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2027, 0, 1, 19, 32, 40));
      phoneHas(AVACHA);
      await open();
      await waitFor(() => expect(h.own.length).toBeGreaterThan(0));
      await act(async () => { screen.getByText(/SOS/).closest('a,button')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
      const calls = () => [...document.querySelectorAll('a[href="tel:112"]')].length;
      const sms = () => document.querySelector('a[href^="sms:112"]');
      expect(calls()).toBeGreaterThan(0);

      await act(async () => { screen.getByText('GPS').closest('button')!.click(); });
      await act(async () => { gps.ok({ coords: { latitude: 53.03, longitude: 158.66 } }); });
      expect(document.body.textContent).toContain('Определены 02.01, 07:32 по Камчатке');
      expect(decodeURIComponent(sms()!.getAttribute('href')!)).toContain('53.03000, 158.66000 на 02.01, 07:32 по Камчатке — ');

      // Фон панели сплошной: надписи карты сквозь экстренные номера не видны.
      const panel = screen.getByRole('heading', { name: /Экстренные номера/ }).closest('.absolute')!.className.split(/\s+/);
      expect(panel).toContain('bg-black');
      expect(panel.filter((c) => /^(bg-.*\/|bg-transparent|opacity-|backdrop-|fx-glass)/.test(c))).toEqual([]);

      // Подпись читается в светлой теме: AA на обоих фонах кнопки. В тёмной — прежняя белая.
      const cls = sms()!.className.split(/\s+/);
      const varOf = (prefix: string) => cls.map((c) => c.startsWith(`${prefix}[var(--`) ? c.slice(prefix.length + 7, -2) : null).find(Boolean)!;
      const ink = varOf('text-');
      for (const bg of [varOf('bg-'), varOf('hover:bg-')]) expect(lightContrast(ink, bg), `${ink} на ${bg}`).toBeGreaterThanOrEqual(4.5);
      expect(cls).toContain('dark:text-white');

      // Человек стоит на месте: координаты те же, время обновляется.
      clock.mockReturnValue(Date.UTC(2027, 0, 1, 19, 50));
      await act(async () => { gps.ok({ coords: { latitude: 53.03, longitude: 158.66 } }); });
      expect(decodeURIComponent(sms()!.getAttribute('href')!)).toContain('07:50 по Камчатке');

      // GPS пропал через час: время прежнее, звонок и SMS на месте.
      clock.mockReturnValue(Date.UTC(2027, 0, 1, 20, 50));
      await act(async () => { gps.no(); });
      expect(document.body.textContent).toContain('Определены 02.01, 07:50 по Камчатке. Сейчас GPS места не даёт');
      expect(decodeURIComponent(sms()!.getAttribute('href')!)).toContain('07:50 по Камчатке, сейчас GPS нет');
      expect(calls()).toBeGreaterThan(0);

      // GPS выключили: координаты остались, и нынешними не названы.
      await act(async () => { gps.ok({ coords: { latitude: 53.03, longitude: 158.66 } }); });
      await act(async () => { screen.getByText('GPS ON').closest('button')!.click(); });
      expect(document.body.textContent).toContain('Сейчас GPS места не даёт');
    });

    it('и на запасной карте', async () => {
      h.routes = [saved({})];
      phoneHas([]);
      await open();
      await waitFor(() => expect(screen.getByTestId('LeafletMap')).toBeTruthy());
      await act(async () => { (h.leaflet.onMarkerClick as (id: string) => void)('zapis'); });
      expect(card()).toContain(CLOSED);
    });
  });

  it('рядом участники группы — запасная карта: своя их не рисует', async () => {
    phoneHas(AVACHA);
    h.peers = new Map([['a', { deviceId: 'a', lastSeen: Date.now(), position: { lat: 53, lng: 158 } }]]);
    await open();
    await waitFor(() => expect(screen.getByTestId('LeafletMap')).toBeTruthy());
  });
});
