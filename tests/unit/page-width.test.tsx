/**
 * Ширина страницы на компьютере — одно правило на три рода
 * (lib/layout/page-width, владелец 14.11 «do it»).
 *
 * Рендер: страница, переведённая на правило, стоит в контейнере своего рода.
 * Запрет (регулярка по исходнику — только «этого быть не должно», CLAUDE.md
 * §4): у переведённой страницы нет собственного контейнера `mx-auto max-w-*`.
 * Реестр MIGRATED растёт партиями; его сокращение — красное.
 *
 * /zh, /zh/catalog, конспекты и /transfers судятся рендером в своих тестах:
 * tests/unit/zh-quick.test.tsx, tests/unit/zh-pages.test.tsx,
 * tests/unit/transfers-page.test.tsx.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/lib/fish/fishing-tours', () => ({ getFishingTours: async () => [] }));

import FishIndexPage from '@/app/fish/page';
import { pageContainer, PAGE_MAX } from '@/lib/layout/page-width';
import { HOME_CONTAINER } from '@/lib/home/desktop-layout';

afterEach(cleanup);

describe('правило ширины', () => {
  it('три рода: витрина и карточка — вся ширина окна (потолок 1920), чтение 768; поля одни', () => {
    expect(pageContainer('showcase')).toContain('max-w-[1920px]');
    expect(pageContainer('card')).toContain('max-w-[1920px]');
    expect(pageContainer('reading')).toContain('max-w-3xl');
    for (const w of ['showcase', 'card', 'reading'] as const) {
      expect(pageContainer(w)).toMatch(/\bmx-auto\b/);
      expect(pageContainer(w)).toContain('px-4 sm:px-6 xl:px-8');
    }
  });

  it('файлы правила читает Tailwind: иначе классы ширины не попадут в CSS', async () => {
    const cfg = (await import('../../tailwind.config')).default as { content: string[] };
    expect(cfg.content).toContain('./lib/layout/page-width.ts');
    expect(cfg.content).toContain('./lib/home/desktop-layout.ts');
  });

  it('главная — той же ширины витрины', () => {
    expect(HOME_CONTAINER).toContain(PAGE_MAX.showcase);
  });
});

describe('/fish: у витрины есть ширина и поля', () => {
  it('сетка видов — внутри контейнера витрины, а не от края до края', async () => {
    const { container } = render(await FishIndexPage());
    const row = container.querySelector('a.fish-sp-row[href^="/fish/"]') as HTMLElement;
    const shell = row.closest('[class*="max-w-[1920px]"]') as HTMLElement;
    expect(shell.className).toContain('max-w-[1920px]');
    expect(shell.className).toContain('px-4');
  });
});

/** Файлы, переведённые на правило: своего контейнера ширины в них нет. */
const MIGRATED = [
  'app/zh/page.tsx',
  'app/zh/catalog/page.tsx',
  'components/zh/ZhDetail.tsx',
  'components/zh/HarbinFlight.tsx',
  'components/transfers/TransfersPage.tsx',
  'app/fish/page.tsx',
  // Вторая партия (14.11): списки без ширины или уже витрины.
  'app/routes/_RoutesPageClient.tsx',
  'app/guides/(list)/page.tsx',
  'app/articles/page.tsx',
  'app/operators/_OperatorsClient.tsx',
  'app/collections/_CollectionsClient.tsx',
  'app/accommodations/_AccommodationsClient.tsx',
  'app/gear/_GearClient.tsx',
  // Третья партия (14.11): чтение и формы — 768, погода — карточка 1152.
  'app/faq/_FaqClient.tsx',
  'app/help/page.tsx',
  'app/legal/offer/page.tsx',
  'app/legal/privacy/page.tsx',
  'app/legal/terms/page.tsx',
  'app/mcp/page.tsx',
  'app/plans/page.tsx',
  'app/plans/[slug]/page.tsx',
  'app/svodka/page.tsx',
  'app/eco/page.tsx',
  'app/prepare/page.tsx',
  'app/safety/communication/page.tsx',
  'app/articles/[slug]/page.tsx',
  'app/letopis/[slug]/page.tsx',
  'app/menu/page.tsx',
  'app/contact/_ContactClient.tsx',
  'app/places/[id]/review/page.tsx',
  'app/trip-group/_NewTripGroupClient.tsx',
  'app/transfers/[slug]/review/page.tsx',
  'app/partner-consent/page.tsx',
  'app/offline/manage/page.tsx',
  'components/weather/WeatherView.tsx',
  // Четвёртая партия (23.12): слово владельца «перелиновать сетку на всю ширину».
  'app/about/page.tsx',
  'app/safety/incidents/page.tsx',
  'components/safety/IncidentsBoard.tsx',
  'app/letopis/page.tsx',
  'app/park/page.tsx',
  'app/park/[slug]/_ParkClient.tsx',
  'components/trending/TrendingLists.tsx',
  'app/collections/[slug]/_CollectionDetailClient.tsx',
  'app/calendar/_CalendarClient.tsx',
  'components/transfers/CarrierHero.tsx',
  'components/transfers/CarrierPage.tsx',
  'app/fish/[id]/page.tsx',
  'app/accommodations/[id]/_AccommodationDetailClient.tsx',
  'components/rental/CarRentalPage.tsx',
  'app/tools/page.tsx',
];

describe('запрет: переведённая страница не держит свою ширину', () => {
  it.each(MIGRATED)('%s — без собственного mx-auto max-w-*', (file) => {
    const src = readFileSync(join(process.cwd(), file), 'utf8');
    expect(src).toMatch(/pageContainer\('(showcase|card|reading)'\)/);
    expect(src).not.toMatch(/mx-auto[^"'`]*\bmax-w-(?:xl|[2-7]xl|\[\d+px\])|\bmax-w-(?:xl|[2-7]xl|\[\d+px\])[^"'`]*mx-auto/);
  });

  it('реестр не сокращается', () => {
    // 52 → 50: 25.12 удалены app/blog/page.tsx и app/blog/[slug]/page.tsx
    // (/blog объединён с /articles, слово владельца «вариант 2»).
    expect(MIGRATED.length).toBeGreaterThanOrEqual(50);
  });
});
