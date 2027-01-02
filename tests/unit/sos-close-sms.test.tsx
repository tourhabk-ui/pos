// @vitest-environment jsdom
/**
 * «SMS близким» на /sos (#5042, слово владельца 02.01): только без интернета,
 * текст с координатами и временем, отправляет сам человек; 112 остаётся первым
 * и не меняется.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { CLOSE_SMS_LABEL, closeSmsBody, closeSmsHint, closeSmsHref } from '@/lib/safety/sos-close-sms';
import { SOS_SMS_LABEL, sosSmsBody, sosSmsHint, sosSmsHref } from '@/lib/safety/sos-sms';
import { toolClickOf } from '@/lib/funnel/tool-click';

vi.mock('@/components/safety/SosQrScanner', () => ({ SosQrScanner: () => null }));
vi.mock('@/components/safety/RescueChat', () => ({ default: () => null }));
vi.mock('@/components/PWA/PushSafetyOffer', () => ({ PushSafetyOffer: () => null }));

/** 02.01.2027 07:32 по Камчатке. */
const AT = Date.UTC(2027, 0, 1, 19, 32);
const FIX = { lat: 53.0309, lng: 158.66, at: AT };

describe('текст', () => {
  it('координаты и время по Камчатке; помещается в две части SMS', () => {
    expect(closeSmsBody(FIX)).toBe('SOS! Мне нужна помощь. Мои координаты: 53.03090, 158.66000 на 02.01, 07:32 по Камчатке — vedarai.ru');
    expect(closeSmsBody(FIX).length).toBeLessThanOrEqual(134);
    expect(closeSmsBody({ ...FIX, at: Date.UTC(2026, 11, 31, 12, 5) })).toContain('на 01.01, 00:05 по Камчатке');
  });
  it('время неизвестно — не выдумано, координаты на месте; нет места — просьба дописать', () => {
    expect(closeSmsBody({ ...FIX, at: null })).toBe('SOS! Мне нужна помощь. Мои координаты: 53.03090, 158.66000 — vedarai.ru');
    expect(closeSmsHint({ ...FIX, at: null })).not.toContain('время');
    expect(closeSmsBody(null).endsWith('Где я: ')).toBe(true);
    expect(closeSmsHint(null)).toContain('допишите');
  });
  it('номера в ссылке нет; за звонок или SMS на 112 она не считается', () => {
    const href = closeSmsHref(FIX);
    expect(href.startsWith('sms:?&body=')).toBe(true);
    expect(decodeURIComponent(href.slice('sms:?&body='.length))).toBe(closeSmsBody(FIX));
    expect(toolClickOf(href, '/sos')).toBeNull();
  });
});

describe('экран /sos', () => {
  const VedarGeo = createRequire(import.meta.url)(join(process.cwd(), 'public/safety/geo-degradation.js')) as unknown;
  let found: ((p: unknown) => void) | null = null;
  const net = (value: boolean) => Object.defineProperty(globalThis.navigator, 'onLine', { configurable: true, value });
  beforeEach(() => {
    window.localStorage.clear();
    (window as { VedarGeo?: unknown }).VedarGeo = VedarGeo;
    Object.defineProperty(globalThis.navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: () => {}, watchPosition: (ok: (p: unknown) => void) => { found = ok; return 1; }, clearWatch: () => {} },
    });
  });
  afterEach(() => { cleanup(); net(true); found = null; vi.unstubAllGlobals(); delete (window as { VedarGeo?: unknown }).VedarGeo; });

  const links = () => screen.getAllByRole('link');
  const close = () => links().find((a) => a.textContent?.includes(CLOSE_SMS_LABEL)) ?? null;
  const sms112 = () => links().filter((a) => a.getAttribute('href')?.startsWith('sms:112'));
  const open = async () => {
    const { default: SosPage } = await import('@/app/sos/page');
    render(<SosPage />);
    await waitFor(() => expect(found).not.toBeNull());
  };
  const fix = (timestamp: number | null) => act(() => {
    found!({ coords: { latitude: FIX.lat, longitude: FIX.lng, accuracy: 8 }, timestamp });
  });

  it('с интернетом кнопки нет; пропал — появилась, вернулся — ушла', async () => {
    net(true);
    await open();
    expect(close()).toBeNull();
    act(() => { window.dispatchEvent(new Event('offline')); });
    expect(close()).not.toBeNull();
    act(() => { window.dispatchEvent(new Event('online')); });
    expect(close()).toBeNull();
  });

  it('без интернета: время — того момента, когда определено место; экран ничего не отправляет', async () => {
    net(false);
    const fetchMock = vi.fn(async (..._args: unknown[]) => new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);
    await open();
    expect(close()!.getAttribute('href')).toBe(closeSmsHref(null));
    const at = Date.now() - 20 * 60_000;
    fix(at);
    expect(close()!.getAttribute('href')).toBe(closeSmsHref({ ...FIX, at }));
    // Меш соседних телефонов ходит в сеть сам; сигнал и текст для близких — нет.
    const sent = JSON.stringify(fetchMock.mock.calls);
    expect(sent).not.toContain('/api/safety/sos');
    expect(sent).not.toContain('нужна помощь');
    expect(JSON.stringify({ ...window.localStorage })).not.toContain('sms:');
  });

  it('112 первым и прежний: звонок, SMS на 112, потом близкие', async () => {
    net(false);
    await open();
    fix(AT);
    const order = links().map((a) => a.getAttribute('href') ?? '');
    expect(order[0]).toBe('tel:112');
    const at112 = order.findIndex((h) => h.startsWith('sms:112'));
    expect(order.findIndex((h) => h.startsWith('sms:?'))).toBe(at112 + 1);
    expect(sms112()).toHaveLength(1);
    // Без интернета SMS на 112 несёт время определения места, как «SMS близким».
    expect(sms112()[0].getAttribute('href')).toBe(sosSmsHref(FIX, AT));
    expect(decodeURIComponent(sms112()[0].getAttribute('href')!)).toContain(' на 02.01, 07:32 по Камчатке');
    expect(sms112()[0].textContent).toBe(SOS_SMS_LABEL + sosSmsHint(true, true));
  });
});

describe('SMS на 112 со временем', () => {
  it('время в том же виде, что в «SMS близким»; без времени — прежний текст', () => {
    expect(sosSmsBody(FIX, AT)).toBe(closeSmsBody(FIX));
    expect(sosSmsBody(FIX)).toBe('SOS! Мне нужна помощь. Мои координаты: 53.03090, 158.66000 — vedarai.ru');
    expect(sosSmsBody(FIX, AT).length).toBeLessThanOrEqual(134);
    expect(sosSmsBody(null, AT)).toBe(sosSmsBody(null));
  });
});
