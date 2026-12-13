/**
 * Карточка места (мобильная), PR 3 из 3: липкие вкладки, раздел
 * «Безопасность и связь», предупреждение одной строкой, сплошной фон
 * строки «Маршрут».
 *
 * Судится рендером карточки (ленивые блоки подменены метками) и текстом
 * исходников там, где важно ОТСУТСТВИЕ: стекла, blur и прозрачности.
 */
import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PlaceData } from '@/components/places/types';
import { placeSectionTabs } from '@/components/places/place-section-tabs';
import { placeContacts } from '@/components/places/PlaceSafetyContacts';

vi.mock('next/dynamic', () => ({
  default: (loader: () => unknown) => {
    const name = /components\/(?:[\w-]+\/)*(\w+)\.tsx?/.exec(String(loader))?.[1] ?? 'Dynamic';
    const Stub = (props: Record<string, unknown>) => (
      <div data-dyn={name} data-contacts-above={props.contactsAbove ? '1' : undefined}>{props.children as React.ReactNode}</div>
    );
    Stub.displayName = `Dyn(${name})`;
    return Stub;
  },
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock('@/components/shared/EmergencyAction', () => ({ EmergencyAction: ({ children }: { children: React.ReactNode }) => <button>{children}</button> }));
vi.mock('@/hooks/use-wishlist', () => ({
  useWishlist: () => ({ on: false, toggle: () => {}, localOnly: false }),
  wishlistLabel: () => 'В избранное',
  WISHLIST_LOCAL_ONLY_HINT: '',
}));
vi.mock('@/lib/share', () => ({ shareLink: async () => 'copied', shareOutcomeMessage: () => null }));
vi.mock('@/hooks/use-catalog-return', () => ({ useCatalogReturnHref: () => '/places' }));

beforeAll(() => {
  globalThis.fetch = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
});
afterEach(cleanup);

const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf-8');
/** Код без комментариев: в комментариях слова «blur» и «стекло» называют запрет. */
const code = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const BARE = {
  id: '4a474632-d8d6-4147-9fa1-ed149edb1a62',
  name: 'Паланские термальные источники',
  description: null, descriptionSource: null, descriptionByModel: false, descriptionWithdrawn: true, descriptionImpression: false,
  essence: null, category: 'hot_spring', locationType: 'hot_spring',
  lat: 58.8451, lng: 161.325, zone: null, district: null,
  photoUrl: null, images: [], photoCount: 0, photoAttribution: null, photoCredits: {}, photoRights: {},
  bestSeason: null, seasonalNotes: null, accessInfo: null, sourceUrl: null, sourceName: null,
  updatedAt: '2026-10-14T11:17:47.862Z', kuzmichReview: null, chronicle: [], coordSource: 'unknown',
  eco: null, indigenous: null,
  safety: {
    source: 'manual', difficultyLevel: null, altitudeM: null, altitudeDiffM: null, distanceKm: null,
    terrainType: null, nearestMedicalKm: null, emergencyAccess: null,
    phoneRangerMches: null, satCommunicatorRequired: false, rulesRequired: null, weatherThreshold: null,
    hazardTypes: [], capacityPerDay: null, capacityPerDaySource: null, optimalGroupSize: null,
    openFromDate: null, openToDate: null, requiredGear: [], connectivity: null, registrationRequired: false,
    medicalInfo: null,
  },
  volcanoStatus: null, realtime: null,
  routes: [], tours: [], reviewsSummary: { total: 0, avg: null }, reviews: [], nearby: [],
} as unknown as PlaceData;

const withSafety = (patch: Record<string, unknown>) =>
  ({ ...BARE, safety: { ...BARE.safety, ...patch } }) as unknown as PlaceData;
const RT = { status: 'red', isOpen: true, updatedAt: '2026-12-02T07:47:00Z', activeAlerts: ['Не приближаться'] };

async function card(place: PlaceData) {
  const { default: PlaceDetailClient } = await import('@/app/places/[id]/_PlaceDetailClient');
  return render(<PlaceDetailClient id={place.id} initialPlace={place} />);
}
const tabIds = (c: HTMLElement) => [...c.querySelectorAll('[data-dyn="PlaceSectionTabs"],nav[data-place-tabs] a')].map((a) => a.getAttribute('href'));

describe('вкладки — только у существующих разделов', () => {
  it('без обстановки, «о месте», маршрутов и вопросов: «Что знать» и «Как добраться»', () => {
    expect(placeSectionTabs({ safety: false, about: false, next: false, faq: false }).map((t) => t.label))
      .toEqual(['Что знать', 'Как добраться']);
  });
  it('все разделы — в порядке страницы', () => {
    expect(placeSectionTabs({ safety: true, about: true, next: true, faq: true }).map((t) => t.label))
      .toEqual(['Безопасность', 'О месте', 'Что знать', 'Как добраться', 'Дальше', 'Вопросы']);
  });
});

describe('раздел «Безопасность и связь» — только из данных', () => {
  it('у места без обстановки и связи раздел есть — с 112, без сводок и вкладок', async () => {
    // Карточка v2 (макет Эскиза, 12.12): «Опасности и связь» есть всегда.
    const { container, getByText } = await card(BARE);
    const section = getByText('Опасности и связь').closest('section')!;
    expect(section.id).toBe('place-safety');
    expect(section.querySelector('[data-place-112]')?.textContent).toMatch(/112/);
    expect(section.querySelector('[data-place-own-alerts]')).toBeNull();
    expect(section.querySelector('[data-regional-link]')).toBeNull();
    expect(tabIds(container)).toEqual([]);
  });

  it('краевая сводка — не текстом на карточке, а ссылкой в сводку', async () => {
    const { getByText } = await card({ ...BARE, realtime: RT } as unknown as PlaceData);
    const section = getByText('Опасности и связь').closest('section')!;
    expect(section.textContent).not.toContain('Не приближаться');
    expect(section.querySelector('a[data-regional-link]')?.getAttribute('href')).toBe('/svodka');
  });

  it('связь записана — строки в разделе «Опасности и связь», 112 рядом', async () => {
    const place = withSafety({ satCommunicatorRequired: true, phoneRangerMches: '+7 (4152) 30-10-89' });
    const { getByText } = await card(place);
    const section = getByText('Опасности и связь').closest('section')!;
    expect(section.querySelector('[data-dyn="PlaceSafetyContacts"]')).toBeNull();
    expect(section.textContent).toContain('нужен спутниковый мессенджер');
    expect(section.querySelector('a[href="tel:+74152301089"]')).not.toBeNull();
    expect(section.querySelector('[data-place-112]')?.textContent).toMatch(/112/);
  });

  it('placeContacts: непроверенный номер из данных не печатается', () => {
    expect(placeContacts({ satCommunicatorRequired: false, phoneRangerMches: '+7 (999) 111-22-33' })).toBeNull();
    expect(placeContacts({ satCommunicatorRequired: true, phoneRangerMches: null })).toEqual({ satCommunicator: true, regional: null });
  });
});

describe('PlaceSafety: без contactsAbove — как раньше', () => {
  it('спутниковая связь и региональный номер по-прежнему в блоке', async () => {
    const { default: PlaceSafety } = await import('@/components/places/PlaceSafety');
    const safety = { ...BARE.safety, satCommunicatorRequired: true, phoneRangerMches: '+7 (4152) 30-10-89' };
    const old = render(<PlaceSafety safety={safety} placeId="p" />);
    expect(old.container.textContent).toContain('нужен спутниковый мессенджер');
    expect(old.container.querySelector('a[href="tel:+74152301089"]')).not.toBeNull();
    old.unmount();
    const moved = render(<PlaceSafety safety={safety} placeId="p" contactsAbove />);
    expect(moved.container.textContent).not.toContain('нужен спутниковый мессенджер');
    expect(moved.container.querySelector('a[href="tel:+74152301089"]')).toBeNull();
    // 112 и инструкции — всегда
    expect(moved.container.textContent).toContain('112');
    expect(moved.container.textContent).toContain('Инструкции выживания');
  });
});

/** Корневой липкий контейнер шапки действий: от `sticky` до первой строки с кнопкой. */
const rootOf = (src: string) => {
  const i = src.indexOf('className="sticky');
  return src.slice(i, src.indexOf('>', i));
};

describe('«Маршрут» и вкладки — сплошной фон, без стекла', () => {
  const FILES = [
    'components/places/PlaceActionsRow.tsx',
    'components/places/PlaceClosureBlock.tsx',
    'components/places/PlaceSafetyContacts.tsx',
  ];
  it('нет blur, backdrop-filter, glass, прозрачного фона и 3D', () => {
    for (const f of FILES) {
      const src = f.endsWith('PlaceActionBar.tsx') ? rootOf(code(f)) : code(f);
      expect(src, f).not.toMatch(/blur|backdrop-|glass|bg-transparent|rgba\(|transparent|perspective|rotate3d|translateZ/i);
      // токен с долей прозрачности: bg-[var(--x)]/50
      expect(src, f).not.toMatch(/bg-\[var\(--[a-z-]+\)\]\/\d+/);
    }
  });
  it('вкладок и липкой шапки действий нет: три сплошные кнопки первого экрана', async () => {
    const client = code('app/places/[id]/_PlaceDetailClient.tsx');
    expect(client).not.toMatch(/<PlaceSectionTabs|<PlaceActionBar/);
    const row = code('components/places/PlaceActionsRow.tsx');
    expect(row).toContain('bg-[var(--bg-card)]');
    expect(row).toContain('h-11');
    expect(row).not.toMatch(/\bsticky\b|\bfixed\b|backdrop|blur/);
    const { container } = await card({ ...BARE, realtime: RT } as unknown as PlaceData);
    expect(container.querySelector('[data-dyn="PlaceActionsRow"]')).not.toBeNull();
  });
});

describe('предупреждение: одна строка, якорь на раздел, запреты не смягчены', () => {
  it('строка ведёт на #place-safety, а такой раздел есть при любом предупреждении', async () => {
    for (const status of ['yellow', 'red']) {
      const { container, unmount } = await card({ ...BARE, realtime: { ...RT, status } } as unknown as PlaceData);
      expect(container.querySelector('#place-safety'), status).not.toBeNull();
      unmount();
    }
  });
  it('закрыто и опасно не сведены к слову «предупреждение»', () => {
    const src = read('components/places/place-now-line.ts');
    expect(src).toContain("'Закрыто для посещения'");
    expect(src).toContain("'Сегодня там опасно'");
  });
});
