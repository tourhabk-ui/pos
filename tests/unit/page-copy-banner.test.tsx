// @vitest-environment jsdom
/**
 * Страница из памяти телефона называет, когда она сохранена (28.12), а экран
 * оборвавшейся загрузки не выдаёт себя ни за «Связи нет», ни за страницу SOS.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

let pathname = '/svodka';
vi.mock('next/navigation', () => ({ usePathname: () => pathname, useRouter: () => ({ push: () => undefined }) }));
vi.mock('@/components/Offline/AutoMapsSection', () => ({ AutoMapsSection: () => null }));
vi.mock('@/lib/offline/db', () => ({ getStorageEstimate: async () => null, listRegions: async () => [] }));
vi.mock('@/components/Offline/RegionCard', () => ({ default: () => null }));

import { OfflineBanner } from '@/components/PWA/OfflineBanner';
import PageNotLoaded from '@/app/offline/not-loaded/page';
import { askPageCopy, readPageCopy } from '@/lib/offline/page-copy';

const SAVED = '2026-12-28T02:00:00.000Z';
const savedWords = new Date(SAVED).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

/** Воркер, который отвечает на вопрос страницы в её порт. */
function worker(answer: unknown) {
  const controller = { postMessage: (_m: unknown, ports: MessagePort[]) => { ports[0].postMessage(answer); } };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { controller, addEventListener: () => undefined, removeEventListener: () => undefined } });
}
function network(onLine: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: onLine });
}
const show = async () => {
  const view = render(<OfflineBanner />);
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  return view;
};

beforeEach(() => { pathname = '/svodka'; window.history.replaceState(null, '', '/svodka'); });
afterEach(() => cleanup());

describe('полоса о копии', () => {
  it('сеть есть, страница из памяти — сказано, когда сохранена', async () => {
    network(true); worker({ copy: true, savedAt: SAVED });
    await show();
    expect(screen.getByRole('status').textContent).toBe(`Свежая страница не загрузилась. Показана сохранённая ${savedWords}.`);
  });

  it('сети нет — «Офлайн» и дата сохранения', async () => {
    network(false); worker({ copy: true, savedAt: SAVED });
    await show();
    expect(screen.getByRole('status').textContent).toBe(`Офлайн. Страница сохранена ${savedWords} — данные могли устареть.`);
  });

  it('даты у копии нет — так и сказано', async () => {
    network(true); worker({ copy: true, savedAt: null });
    await show();
    expect(screen.getByRole('status').textContent).toContain('её дата не записана');
  });

  it('страница свежая — полосы нет; ушли на другой экран — полоса ушла', async () => {
    network(true); worker({ copy: false });
    const fresh = await show();
    expect(screen.queryByRole('status')).toBeNull();
    fresh.unmount();
    worker({ copy: true, savedAt: SAVED });
    const view = await show();
    expect(screen.getByRole('status')).toBeTruthy();
    pathname = '/catalog';
    view.rerender(<OfflineBanner />);
    expect(screen.queryByRole('status')).toBeNull();
    pathname = '/svodka';
    view.rerender(<OfflineBanner />);
    expect(screen.queryByRole('status'), 'вернулся на свежий экран, а полоса говорит о копии').toBeNull();
  });

  it('на экране SOS полосы нет ни с сетью, ни без неё: она сдвигала бы кнопку 112', async () => {
    pathname = '/sos'; window.history.replaceState(null, '', '/sos');
    worker({ copy: true, savedAt: SAVED });
    network(true);
    await show();
    expect(screen.queryByRole('status')).toBeNull();
    await act(async () => { network(false); window.dispatchEvent(new Event('offline')); });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('«Офлайн-карты» без сети: дата копии названа, SOS · 112 в шапке экрана (#5121)', async () => {
    pathname = '/offline/manage'; window.history.replaceState(null, '', pathname);
    network(false); worker({ copy: true, savedAt: SAVED });
    await show();
    expect(screen.getByRole('status').textContent).toContain(`Страница сохранена ${savedWords}`);
    const { default: OfflineManagePage } = await import('@/app/offline/manage/page');
    const { container } = render(<OfflineManagePage />);
    const sos = container.querySelector('a[href="/sos"]')!;
    expect(sos.textContent).toBe('SOS · 112');
    expect(sos.closest('.sticky')!.querySelector('h1')!.textContent).toContain('Офлайн-карты');
  });

  it('передача чужого сигнала (/sos/relay) без сети — полоса есть', async () => {
    pathname = '/sos/relay'; window.history.replaceState(null, '', '/sos/relay');
    network(false); worker({ copy: false });
    await show();
    expect(screen.getByRole('status').textContent).toMatch(/^Офлайн/);
  });

  it('высота полосы отдана шапке: SOS под полосу не прячется; полосы нет — сдвига нет', async () => {
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 42 });
    network(false); worker({ copy: true, savedAt: SAVED });
    const view = await show();
    const shift = () => document.documentElement.style.getPropertyValue('--offline-bar-shift');
    expect(shift()).toContain('42px');
    expect(document.documentElement.style.getPropertyValue('--offline-bar-h'), 'высота для кабинетов: вырез не вычтен').toBe('42px');
    view.unmount();
    expect(shift()).toBe('');
  });

  it('воркера нет или ответ непонятен — копией не называем', async () => {
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { controller: null } });
    expect(await askPageCopy()).toBeNull();
    for (const data of [null, 'да', {}, { copy: 'да' }]) expect(readPageCopy(data)).toBeNull();
    expect(readPageCopy({ copy: true, savedAt: 'вчера' })).toEqual({ savedAt: null });
  });
});

describe('экран «Страница не загрузилась»', () => {
  it('сначала — обновить тот же адрес, ниже — звонок 112 и экран SOS; о связи не врёт', () => {
    const { container } = render(<PageNotLoaded />);
    const form = container.querySelector('form[data-offline-retry]')!;
    expect(form.getAttribute('method')).toBe('get');
    expect(form.hasAttribute('action')).toBe(false);
    const call = container.querySelector('a[href="tel:112"]')!;
    expect(form.compareDocumentPosition(call) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector('a[href="/emergency"]')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Страница не загрузилась');
    expect(container.textContent).not.toContain('Связи нет');
  });
});
