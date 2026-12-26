// @vitest-environment jsdom
/**
 * Кнопка «Пульс Ведара» на панели управления (слово владельца 01.12: «выведи
 * пульс кнопкой на панель управления в админке») — рендером, по цепочке:
 * кнопка на панели → адрес открывает вкладку «Агенты» → блок «Пульса» носит
 * якорь адреса и сам прокручивается к себе. Блок появляется после загрузки
 * страницы, когда браузер якорь уже не ищет, поэтому прокрутку судит тест.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/hub/admin',
  useSearchParams: () => new URLSearchParams(),
}));

const METRIC = { value: 0, change: 0, trend: 'flat' };
const DASHBOARD = {
  success: true,
  data: {
    metrics: { totalRevenue: METRIC, totalBookings: METRIC, activeUsers: METRIC, conversionRate: METRIC },
    charts: { topTours: [] },
    recentActivities: [],
  },
};

const scrolled: Element[] = [];

beforeEach(() => {
  scrolled.length = 0;
  Element.prototype.scrollIntoView = vi.fn(function (this: Element) { scrolled.push(this); });
  // Панель читает свои числа; «Пульс» в этом тесте не дочитывается — его
  // разбор судит tests/unit/vedar-pulse.test.ts.
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    if (String(url).startsWith('/api/admin/dashboard')) {
      return Promise.resolve({ ok: true, status: 200, json: async () => DASHBOARD });
    }
    return new Promise(() => {});
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/');
});

async function dashboardPulseLink(): Promise<HTMLAnchorElement> {
  const { default: AdminDashboard } = await import('@/app/hub/admin/page');
  render(React.createElement(AdminDashboard));
  return (await screen.findByRole('link', { name: /Пульс Ведара/ })) as HTMLAnchorElement;
}

async function renderPulseSection() {
  const { default: PulseSection } = await import('@/app/hub/admin/volcano/_PulseSection');
  render(React.createElement(PulseSection, { refreshToken: 0 }));
  return screen.getByRole('region', { name: 'Пульс Ведара' });
}

describe('кнопка «Пульс Ведара» на панели управления', () => {
  it('стоит на панели и ведёт во вкладку «Агенты» страницы «Работа Volcano OS», к блоку', async () => {
    const link = await dashboardPulseLink();
    expect(link.getAttribute('href')).toBe('/hub/admin/volcano?tab=agents#pulse');
  });

  it('рядом с ней, выше сводок и плиток, — вход в «SEO и ИИ-поиск», один на странице', async () => {
    const pulse = await dashboardPulseLink();
    const links = screen.getAllByText('SEO и ИИ-поиск');
    expect(links).toHaveLength(1);
    expect(links[0].closest('a')?.getAttribute('href')).toBe('/hub/admin/seo-geo');
    expect(links[0].closest('a')?.previousElementSibling).toBe(pulse);
  });

  it('по её адресу открывается вкладка «Агенты», блок носит её якорь и прокручивается к себе', async () => {
    const href = (await dashboardPulseLink()).getAttribute('href') ?? '';
    cleanup();
    window.history.pushState({}, '', href);

    const { tabFromLocation } = await import('@/app/hub/admin/volcano/_VolcanoTabs');
    expect(tabFromLocation()).toBe('agents');

    const section = await renderPulseSection();
    expect(`#${section.id}`).toBe(new URL(href, 'http://localhost').hash);
    expect(scrolled).toEqual([section]);
    // Раскладки в jsdom нет: судится отступ, который уходит в браузер. Шапка
    // кабинета липкая, около 69 px; scroll-mt-4 (16 px) прятал заголовок под ней.
    expect(section.className.split(/\s+/)).toContain('scroll-mt-24');
  });

  it('без якоря в адресе блок страницу не двигает', async () => {
    window.history.pushState({}, '', '/hub/admin/volcano?tab=agents');
    await renderPulseSection();
    expect(scrolled).toEqual([]);
  });
});
