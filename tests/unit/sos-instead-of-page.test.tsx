// @vitest-environment jsdom
/**
 * Экран SOS вместо страницы, которая без сети не открылась (слово владельца
 * 28.12, выбран светлый /sos). Судит, что видит человек; куда его отправил
 * service worker — tests/unit/sw-public-pages.test.ts.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { pageBehindSos } from '@/lib/offline/page-behind-sos';

vi.mock('@/components/safety/SosQrScanner', () => ({ SosQrScanner: () => null }));
vi.mock('@/components/safety/RescueChat', () => ({ default: () => null }));
vi.mock('@/components/PWA/PushSafetyOffer', () => ({ PushSafetyOffer: () => null }));

const net = (on: boolean) => Object.defineProperty(navigator, 'onLine', { value: on, configurable: true });

async function open(hash: string) {
  window.history.replaceState(null, '', `/sos${hash}`);
  const { default: SosPage } = await import('@/app/sos/page');
  return render(<SosPage />);
}

afterEach(() => { cleanup(); net(true); window.history.replaceState(null, '', '/'); });

describe('экран SOS вместо непришедшей страницы', () => {
  it('говорит, почему открылся, и даёт вернуться; звонок 112 — раньше кнопки', async () => {
    net(false);
    const { container } = await open('#from=%2Froutes%2Fsopka%3Ftab%3D1');
    expect(screen.getByText(/Нет интернета, страница не открылась/)).toBeTruthy();
    const again = screen.getByRole('link', { name: 'Открыть страницу снова' });
    expect(again.getAttribute('href')).toBe('/routes/sopka?tab=1');
    const call = container.querySelector('a[href="tel:112"]')!;
    expect(call.compareDocumentPosition(again) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('сеть вернулась — экран говорит об этом, но сам никуда не уходит', async () => {
    net(false);
    await open('#from=%2Fprofile');
    act(() => { net(true); window.dispatchEvent(new Event('online')); });
    expect(screen.getByText(/Интернет появился/)).toBeTruthy();
    expect(window.location.pathname).toBe('/sos');
  });

  it('SOS открыли сами — ни строки, ни кнопки', async () => {
    net(false);
    await open('');
    expect(screen.queryByText('Открыть страницу снова')).toBeNull();
    expect(screen.getByText('Звонок, SMS и координаты работают без интернета')).toBeTruthy();
  });

  it('ведёт только на страницу Ведара и не на сам SOS', () => {
    for (const bad of ['', '#from=', '#from=https%3A%2F%2Fevil.example', '#from=%2F%2Fevil.example', '#from=%2F%5Cevil.example',
      '#from=javascript%3Aalert(1)', '#from=%2F%0Aevil', '#from=%E0%A4%A', '#from=%2Fsos', '#from=%2Femergency%3Fa', '#from=%2Fapi%2Fx']) {
      expect(pageBehindSos(bad), bad).toBeNull();
    }
    expect(pageBehindSos('#from=%2Fsosnovka')).toBe('/sosnovka');
  });
});
