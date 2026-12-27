/**
 * Чат Кузьмича /ai-assistant читается на телефоне (владелец 28.11: «ни хрена
 * не видно, всё сливается» и «подвал у кузьмича убери — это же чат, в чатах
 * подвалов нет»).
 *
 * До правки ответ рисовался сырым текстом: длинный адрес тура не переносился,
 * растягивал пузырь за экран, и под чатом стоял подвал сайта. Теперь ответ —
 * тем же ChatText, что на /kuzmich (ссылки кликабельны и переносятся), пузырь
 * переносит длинное слово, а подвала у /ai-assistant нет.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { showSiteFooter } from '@/lib/navigation/site-footer-paths';

vi.mock('next/image', () => ({ default: (p: { alt: string }) => <span role="img" aria-label={p.alt} /> }));
vi.mock('next/navigation', async (orig) => ({
  ...(await orig<typeof import('next/navigation')>()),
  usePathname: () => '/ai-assistant',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ isDark: false, toggleTheme: vi.fn() }) }));

import AIAssistantPage from '@/app/ai-assistant/_AIAssistantClient';

const URL_LONG = 'https://vedarai.ru/catalog/tours/zimnyaya-rybalka-noyabr-yanvar';
const ANSWER = `Туры на зиму:\n- Зимняя рыбалка — Камчатская рыбалка — 22 000 ₽ за чел./день — ${URL_LONG}`;
const ASK = 'Что есть на зиму?';

describe('/ai-assistant на телефоне', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && String(url).includes('/api/ai/chat')) {
        return Promise.resolve(new Response(JSON.stringify({ data: { answer: ANSWER } })));
      }
      return Promise.resolve(new Response(JSON.stringify({ data: { messages: [] } })));
    }));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('длинный адрес в ответе — кликабельная ссылка, которая переносится, а пузырь не растягивается', async () => {
    render(<AIAssistantPage />);
    const box = await screen.findByPlaceholderText('Спросите Кузьмича...');
    fireEvent.change(box, { target: { value: ASK } });
    fireEvent.submit(box.closest('form')!);

    const link = await screen.findByRole('link', { name: URL_LONG });
    expect(link.getAttribute('href')).toBe('/catalog/tours/zimnyaya-rybalka-noyabr-yanvar');
    expect(link.className).toMatch(/break-all/);
    // Пункт «- …» — списком, как на /kuzmich.
    expect(link.closest('li')).not.toBeNull();
    const bubble = link.closest('[class*="overflow-wrap:anywhere"]');
    expect(bubble).not.toBeNull();
    expect(bubble?.className).toMatch(/min-w-0/);
  });

  it('вопрос человека — текстом, без ссылок', async () => {
    render(<AIAssistantPage />);
    const box = await screen.findByPlaceholderText('Спросите Кузьмича...');
    fireEvent.change(box, { target: { value: `Вот адрес ${URL_LONG}` } });
    fireEvent.submit(box.closest('form')!);
    await screen.findByRole('link', { name: URL_LONG });
    expect(screen.getAllByRole('link', { name: URL_LONG })).toHaveLength(1);
  });

  it('подвала сайта у чата нет — ни у /ai-assistant, ни у /kuzmich', () => {
    expect(showSiteFooter('/ai-assistant')).toBe(false);
    expect(showSiteFooter('/kuzmich')).toBe(false);
    expect(showSiteFooter('/o-kuzmiche')).toBe(true);
  });
});

describe('/ai-assistant после Пакета 1: стартовый экран и полоса согласия', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ data: { messages: [] } })))));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.querySelectorAll('[data-consent-banner]').forEach((n) => n.remove());
  });

  it('чистый стартовый чат на маунте не прокручивается вниз — заголовок остаётся на месте', async () => {
    render(<AIAssistantPage />);
    await screen.findByPlaceholderText('Спросите Кузьмича...');
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it('восстановленная переписка на маунте прокручивается вниз, к свежим сообщениям', async () => {
    localStorage.setItem('th_ai_chat_history', JSON.stringify([
      { role: 'user', content: 'Куда сходить завтра?' },
      { role: 'assistant', content: 'На Авачинский перевал.' },
    ]));
    render(<AIAssistantPage />);
    await screen.findByText('На Авачинский перевал.');
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  /** Прямоугольник DOMRect для jsdom. */
  const rect = (top: number, bottom: number, left: number, right: number) =>
    ({ top, bottom, height: bottom - top, left, right, width: right - left, x: left, y: top, toJSON() {} }) as DOMRect;

  /**
   * Живой прод 25.12, 1440×900, чистый браузер: панель ввода y 743–812,
   * карточка полосы согласия y 766–828. Панель `sticky` внутри колонки и стоит
   * на 88 px выше низа окна, поэтому расчёт по нижним 69 px окна пересечения не видел.
   */
  function desktopConsent(card = { top: 766, bottom: 828 }, bar = { top: 743, bottom: 812 }) {
    Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(69);
    const banner = document.createElement('div');
    banner.setAttribute('data-consent-banner', '');
    const cardEl = document.createElement('div');
    cardEl.getBoundingClientRect = () => rect(card.top, card.bottom, 420, 1020);
    banner.appendChild(cardEl);
    document.body.appendChild(banner);
    // jsdom не считает раскладку: задаём панели ввода её настоящее место.
    const realRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.matches('div.sticky')) {
        const shift = parseFloat(/(\d+)px/.exec(this.style.bottom)?.[1] ?? '0') || 0;
        return rect(bar.top - shift, bar.bottom - shift, 400, 1040);
      }
      return realRect.call(this);
    });
    return banner;
  }

  it('1440×900: панель ввода выше низа окна поднимается целиком над полосой согласия с зазором', async () => {
    desktopConsent();
    const { container } = render(<AIAssistantPage />);
    await screen.findByPlaceholderText('Спросите Кузьмича...');
    const column = container.querySelector<HTMLElement>('div.max-w-2xl.flex-col');
    expect(column).not.toBeNull();
    // 812 − 766 + 10 px зазора = 56; базовый нижний отступ колонки (py-6) сохраняется.
    await waitFor(() => expect(column!.style.paddingBottom).toMatch(/^calc\((56px \+ 1\.5rem|1\.5rem \+ 56px)\)$/));
    const bar = container.querySelector<HTMLElement>('div.sticky');
    expect(bar!.style.bottom).toBe('56px');
  });

  it('1440×900: после подъёма пересчёт не отпускает панель обратно под полосу', async () => {
    desktopConsent();
    const { container } = render(<AIAssistantPage />);
    await screen.findByPlaceholderText('Спросите Кузьмича...');
    const column = container.querySelector<HTMLElement>('div.max-w-2xl.flex-col');
    await waitFor(() => expect(column!.style.paddingBottom).toMatch(/^calc\((56px \+ 1\.5rem|1\.5rem \+ 56px)\)$/));
    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new Event('scroll'));
    await new Promise((r) => setTimeout(r, 50));
    expect(column!.style.paddingBottom).toMatch(/^calc\((56px \+ 1\.5rem|1\.5rem \+ 56px)\)$/);
  });

  it('1440×900: полосу закрыли — панель возвращается на место', async () => {
    const banner = desktopConsent();
    const { container } = render(<AIAssistantPage />);
    await screen.findByPlaceholderText('Спросите Кузьмича...');
    const column = container.querySelector<HTMLElement>('div.max-w-2xl.flex-col');
    await waitFor(() => expect(column!.style.paddingBottom).toMatch(/^calc\((56px \+ 1\.5rem|1\.5rem \+ 56px)\)$/));
    banner.remove();
    await waitFor(() => expect(column!.style.paddingBottom).toBe(''));
  });

  it('полоса согласия ниже панели ввода и её не касается — отступа нет', async () => {
    desktopConsent({ top: 830, bottom: 880 });
    const { container } = render(<AIAssistantPage />);
    await screen.findByPlaceholderText('Спросите Кузьмича...');
    const column = container.querySelector<HTMLElement>('div.max-w-2xl.flex-col');
    await new Promise((r) => setTimeout(r, 50));
    expect(column!.style.paddingBottom).toBe('');
  });

  it('без полосы согласия лишнего нижнего отступа у колонки чата нет', async () => {
    const { container } = render(<AIAssistantPage />);
    await screen.findByPlaceholderText('Спросите Кузьмича...');
    const column = container.querySelector<HTMLElement>('div.max-w-2xl.flex-col');
    expect(column).not.toBeNull();
    expect(column!.style.paddingBottom).toBe('');
    const src = readFileSync(join(process.cwd(), 'app/ai-assistant/_AIAssistantClient.tsx'), 'utf8');
    expect(src).toMatch(/paddingBottom: `calc\(1\.5rem \+ \$\{inputLift\}px\)`/);
  });
});
