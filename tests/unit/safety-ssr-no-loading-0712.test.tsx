/**
 * Первый HTML /safety без слова «Загрузка» (план Firecrawl 07.12, решение
 * владельца «Да, делаем», условия Эскиза).
 *
 * До правки в HTML без JS «Загрузк» стояло 5 раз: скелет loading.tsx (со
 * второй шапкой и таб-баром), fallback <Suspense> и спиннер кнопки push.
 * Агент без JS читал «идёт загрузка» рядом с настоящими кодами KVERT.
 *
 * Судится серверным рендером (renderToString) того, что уходит в документ.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToString } from 'react-dom/server';

let pathname = '/safety';
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
}));
vi.mock('@/components/layout/Header', () => ({ Header: () => <header data-real-header="">SOS</header> }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => <nav data-tab-bar="" /> }));
vi.mock('@/components/safety/RescueChat', () => ({ default: () => null }));
// Снимок «ещё в пути»: renderToString отдаёт то, что уйдёт в первом куске, —
// заголовок, лид и fallback Suspense.
vi.mock('@/app/_home/data', () => ({ getSafetyLiveData: () => new Promise(() => {}) }));

import Loading from '@/app/safety/loading';
import SafetyPage from '@/app/safety/page';
import { RadarSkeleton } from '@/components/safety/RadarSkeleton';
import SafetyLayout from '@/app/safety/layout';
import { PushSubscribeButton, TOURIST_PUSH_LABELS } from '@/components/PWA/PushSubscribeButton';
import { PushSafetyOffer } from '@/components/PWA/PushSafetyOffer';
import SafetyClient from '@/app/safety/_SafetyClient';
import { safetySnapshotMissingText, kamchatkaStamp } from '@/lib/safety/snapshot-missing';

const read = (p: string) => readFileSync(p, 'utf8');
/** Код без комментариев: история правки в комментариях упоминает старый текст. */
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('скелет перехода /safety — без слов (Эскиз 07.12)', () => {
  const html = renderToString(<Loading />);

  it('нет слова «Загрузка», нет текста вообще', () => {
    expect(html).not.toMatch(/Загрузк/);
    expect(html.replace(/<[^>]+>/g, '').trim()).toBe('');
  });

  it('нет второй шапки и таб-бара: они в layout, над границей загрузки', () => {
    expect(html).not.toMatch(/<header|<nav/);
    const src = code('app/safety/loading.tsx');
    expect(src).not.toMatch(/import \{ Header \}|BottomNav/);
  });

  it('серый блок по размеру радара + две строки ленты; мерцание только motion-safe', () => {
    expect(html).toMatch(/border-radius:16px/);
    expect(html).toMatch(/max-w-\[300px\] lg:max-w-\[440px\]/);
    expect(html).toMatch(/aspect-ratio:1 \/ 1/);
    expect((html.match(/height:14px/g) ?? []).length).toBe(2);
    // Нижняя полоса по замеру Эскиза: 181 px на телефоне, 108 px от md.
    expect(html).toMatch(/h-\[181px\] md:h-\[108px\]/);
    expect(html).toMatch(/motion-safe:animate-pulse/);
    expect(html).not.toMatch(/ds-skeleton/); // у ds-skeleton мерцание без учёта reduced-motion
    // Радар в живом блоке — та же рамка и та же шкала.
    const css = read('components/safety/LiveStatus.tsx');
    expect(css).toMatch(/\.kh-live \.radar\{position:relative;border:1px solid var\(--border\);border-radius:16px;padding:16px/);
    expect(css).toMatch(/\.kh-live \.radar \.scope\{position:relative;width:100%;max-width:300px/);
  });

  it('тот же скелет стоит на странице после H1 и лида, на месте радара', () => {
    const page = renderToString(<SafetyPage />);
    const skeleton = renderToString(<RadarSkeleton />);
    expect(page).not.toMatch(/Загрузк/);
    expect(page).toContain(skeleton);
    const h1 = page.indexOf('<h1');
    expect(h1).toBeGreaterThan(-1);
    expect(page.indexOf('Какая обстановка на Камчатке сейчас')).toBeGreaterThan(h1);
    expect(page.indexOf('data-safety-skeleton')).toBeGreaterThan(page.indexOf('Радар, предупреждения и коды вулканов'));
    expect(skeleton.replace(/<[^>]+>/g, '').trim()).toBe('');
  });
});

describe('шапка с SOS — настоящая и одна', () => {
  it('layout рисует шапку и таб-бар на /safety', () => {
    pathname = '/safety';
    const html = renderToString(<SafetyLayout><main>страница</main></SafetyLayout>);
    expect((html.match(/data-real-header/g) ?? []).length).toBe(1);
    expect((html.match(/data-tab-bar/g) ?? []).length).toBe(1);
    expect(html.indexOf('data-real-header')).toBeLessThan(html.indexOf('<main'));
  });

  it('на подстраницах (со своей шапкой) layout шапку не дублирует', () => {
    for (const p of ['/safety/offline', '/safety/incidents', '/safety/communication']) {
      pathname = p;
      const html = renderToString(<SafetyLayout><main /></SafetyLayout>);
      expect(html, p).not.toMatch(/data-real-header|data-tab-bar/);
    }
    pathname = '/safety';
  });

  it('page.tsx больше не рисует свою шапку и таб-бар (иначе две)', () => {
    const page = code('app/safety/page.tsx');
    expect(page).not.toMatch(/<Header\b|<BottomNav\b/);
  });
});

describe('кнопка push в SSR — «Подписаться на тревоги», без спиннера', () => {
  it('предложение туристу', () => {
    const html = renderToString(<PushSubscribeButton audience="tourist" />);
    expect(html).toContain(TOURIST_PUSH_LABELS.offer);
    expect(TOURIST_PUSH_LABELS.offer).toBe('Подписаться на тревоги');
    expect(html).not.toMatch(/Загрузк/);
    expect(html).not.toMatch(/animate-spin/);
    expect(html).not.toMatch(/\sdisabled[=>\s]/); // не заблокирована нативно
    expect(html).toMatch(/aria-disabled="true"/);
  });

  it('карточка PushSafetyOffer целиком', () => {
    const html = renderToString(<PushSafetyOffer />);
    expect(html).toContain('Предупреждения о безопасности');
    expect(html).toContain('Подписаться на тревоги');
    expect(html).not.toMatch(/Загрузк/);
  });

  it('нажатие в проверке не молчит: aria-disabled, «Проверяем…», цель 44 px; проверка кончилась — подпись вернулась', async () => {
    const { render, fireEvent, screen, cleanup, act } = await import('@testing-library/react');
    let finish: (v: unknown) => void = () => {};
    const ready = new Promise((r) => { finish = r; });
    Object.defineProperty(navigator, 'serviceWorker', { value: { ready }, configurable: true });
    Object.defineProperty(window, 'PushManager', { value: function PushManager() {}, configurable: true });
    vi.stubGlobal('Notification', { permission: 'default' });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ key: 'BKey' }) })));
    try {
      render(<PushSubscribeButton audience="tourist" />);
      const btn = screen.getByRole('button');
      expect(btn.getAttribute('aria-disabled')).toBe('true');
      expect(btn.className).toMatch(/min-h-\[44px\]/);
      expect(btn.textContent).toBe('Подписаться на тревоги');
      fireEvent.click(btn);
      expect(screen.getByRole('button').textContent).toBe('Проверяем…');
      await act(async () => { finish({ pushManager: { getSubscription: async () => null } }); });
      const after = screen.getByRole('button');
      expect(after.getAttribute('aria-disabled')).toBeNull();
      expect(after.textContent).toBe('Подписаться на тревоги');
      expect(after.className).toMatch(/min-h-\[44px\]/);
    } finally {
      cleanup();
      vi.unstubAllGlobals();
    }
    expect(TOURIST_PUSH_LABELS.checking).toBe('Проверяем…');
  });

  it('сервер знает, что ключа нет, — кнопки нет и в серверном HTML', () => {
    const html = renderToString(<PushSubscribeButton audience="tourist" pushConfigured={false} />);
    expect(html).not.toMatch(/Подписаться на тревоги|<button/);
    expect(renderToString(<PushSafetyOffer pushConfigured={false} />)).not.toContain('Подписаться на тревоги');
    expect(renderToString(<PushSafetyOffer pushConfigured />)).toContain('Подписаться на тревоги');
    // Не передан — как раньше, решает клиент.
    expect(renderToString(<PushSafetyOffer />)).toContain('Подписаться на тревоги');
  });

  it('страница передаёт серверное знание о ключе: публичный и приватный, как /api/push/vapid-public-key', () => {
    const page = code('app/safety/page.tsx');
    expect(page).toMatch(/NEXT_PUBLIC_VAPID_KEY/);
    expect(page).toMatch(/VAPID_PRIVATE_KEY/);
    expect(page).toMatch(/pushConfigured=\{pushConfigured\(\)\}/);
  });

  it('подписи после проверки уточняются', () => {
    expect(TOURIST_PUSH_LABELS.subscribed).toBe('Подписка включена');
    expect(TOURIST_PUSH_LABELS.unsupported).toBe('Браузер не поддерживает');
  });
});

describe('живой блок /safety в SSR', () => {
  it('снимок не пришёл — нет «Загрузка» и нет «спокойно/нормально»', () => {
    const html = renderToString(<SafetyClient live={null} />);
    expect(html).not.toMatch(/Загрузк/);
    expect(html).not.toMatch(/Обстановка нормальная|спокойн/i);
  });

  it('строка «снимок не получен» — нейтральная и с камчатским временем', () => {
    const at = new Date('2026-12-06T13:28:00Z'); // 7 декабря 01:28 по Камчатке
    const text = safetySnapshotMissingText(at);
    expect(kamchatkaStamp(at)).toMatch(/7 декабря/);
    expect(kamchatkaStamp(at)).toMatch(/01:28/);
    expect(text).toMatch(/^Снимок обстановки с сервера не получен · 7 декабря/);
    expect(text).not.toMatch(/спокойн|нормальн|опасности нет|всё хорошо/i);
  });

  it('страница отдаёт снимок в Suspense со скелетом без слов, без текста загрузки', () => {
    const page = code('app/safety/page.tsx');
    // #4150: чтение снимка — в cache(), общем для радара и JSON-LD со временем снимка.
    expect(page).toMatch(/getSafetyLiveData\(\{ alertsLimit: SAFETY_PAGE_ALERTS_LIMIT \}\)\.catch\(\(\) => null\)/);
    expect(page).toMatch(/await loadSafetyLive\(\)/);
    expect(page).toMatch(/fallback=\{<RadarSkeleton/);
    expect(page).not.toMatch(/Загрузк/);
    expect(page).toMatch(/safetySnapshotMissingText/);
  });

  it('живое обновление осталось: aria-live в клиенте', () => {
    expect(read('app/safety/_SafetyClient.tsx')).toMatch(/role="status" aria-live="polite"/);
  });
});
