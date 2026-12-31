/**
 * Фото на карточках мест — только своё или подобранное вручную (31.12).
 *
 * С 21.11 место без своего фото получало кадр из тура по записанной связи, и на
 * карточке вулкана стоял чужой кратер: правило не знало, что на снимке. Владелец
 * 31.12: «да, подбери снимки операторов». Судится:
 *  - загрузчик плитки туров не читает ни одним запросом;
 *  - плитка берёт первый показываемый кадр галереи, подпись ведёт на партнёра и
 *    стоит ВНЕ ссылки на место, alt — название места;
 *  - миграция 1655: снимок — ключом, с подписью словами, партнёры у места по
 *    алфавиту, второй кадр партнёра — только когда он у места один.
 * Плитка на PostgreSQL — tests/integration/route-tour-photos.pg.test.ts, страница и
 * миграция — tests/integration/partner-photos-no-consent.pg.test.ts.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { describe, it, expect, afterEach, vi, beforeAll } from 'vitest';
import { render, cleanup } from '@testing-library/react';

vi.mock('next/cache', () => ({ unstable_cache: (fn: () => unknown) => fn }));
vi.mock('@/hooks/use-wishlist', () => ({
  useWishlist: () => ({ on: false, busy: false, error: null, localOnly: false, toggle: async () => {} }),
  wishlistLabel: () => 'В избранное',
  WISHLIST_LOCAL_ONLY_HINT: '',
}));
vi.mock('@/components/routes/useAnchor', () => ({
  useAnchor: () => ({ anchor: { lat: 53.0195, lng: 158.6505 }, label: 'от Петропавловска', requestGeo: () => {} }),
}));

import { PLACE_CARD_GALLERY_PHOTOS_SQL, loadPlaceCardPhotos, toGalleryCardPhoto } from '@/lib/places/card-photos';
import { galleryShownSql } from '@/lib/places/gallery-shown';
import { operatorShownInTourBlocksSql } from '@/lib/operators/site-pause';
import { tourPhotoAllowedSql, toRouteTourPhotos, ROUTE_TOUR_PHOTOS_SQL, ROUTE_CARD_TOUR_PHOTOS_SQL } from '@/lib/routes/tour-photos';
import PlaceCard from '@/components/routes/PlaceCard';
import type { RouteItem } from '@/components/routes/RouteCard';

beforeAll(() => {
  class IO { observe() {} unobserve() {} disconnect() {} }
  (globalThis as unknown as { IntersectionObserver: typeof IO }).IntersectionObserver = IO;
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ zones: [] }), { status: 200 })) as typeof fetch;
});
afterEach(cleanup);

const asked: string[] = [];
vi.mock('@/lib/db-pool', () => ({
  pool: { query: vi.fn(async (sql: unknown) => { asked.push(String(sql)); return { rows: [] }; }) },
}));

describe('кадр тура месту сам не ставится (31.12)', () => {
  it('плитка: один запрос — галерея места; фото туров не читаются, места без кадра в ответе нет', async () => {
    asked.length = 0;
    const shots = await loadPlaceCardPhotos(['a1', 'a2'], { feedEnabled: true });
    expect(asked).toEqual([PLACE_CARD_GALLERY_PHOTOS_SQL]);
    expect(PLACE_CARD_GALLERY_PHOTOS_SQL).not.toMatch(/operator_tours|operator_tour_places|route_waypoints/);
    expect(shots.size).toBe(0);
  });
});

describe('миграция 1655: снимки подобраны вручную', () => {
  const sql = readFileSync('migrations/1655_partner_photos_picked_by_eye.sql', 'utf8');
  const rows = [...sql.matchAll(/\('([a-z0-9-]+)', '([a-z-]+)', '([^']+)', (\d+), (\d+),\s+'([^']+)', (\d+)\)/g)]
    .map((m) => ({ place: m[1]!, partner: m[2]!, key: m[3]!, w: Number(m[4]), h: Number(m[5]), caption: m[6]!, ord: Number(m[7]) }));
  // Имена партнёров по алфавиту: Андрей Запорожец, Край Вулканов, Лагуна Экспедиция, Местечко Камчатка.
  const ORDER = ['andrey-zaporozhets', 'volcanoesland', 'laguna-expedition', 'mestechko'];
  const byPlace = Map.groupBy(rows, (r) => r.place);

  it('каждая строка разобрана: ключ хранилища, размер, подпись; порядок у места — 1, 2, 3', () => {
    expect(rows.length).toBe((sql.match(/^ {2}\('/gm) ?? []).length);
    expect(rows.length).toBeGreaterThan(40);
    for (const r of rows) {
      expect(r.key).toMatch(/^(photos|images\/tours)\/[a-z0-9/_.-]+\.jpg$/);
      expect(Math.min(r.w, r.h), r.key).toBeGreaterThanOrEqual(400);
      expect(r.caption.length).toBeGreaterThan(8);
    }
    for (const [place, list] of byPlace) expect(list.map((r) => r.ord), place).toEqual(list.map((_, i) => i + 1));
  });

  it('у места партнёры по алфавиту; второй кадр партнёра — только когда других партнёров у места нет', () => {
    for (const [place, list] of byPlace) {
      const idx = list.map((r) => ORDER.indexOf(r.partner));
      expect(idx, place).toEqual([...idx].sort((x, y) => x - y));
      expect(idx, place).not.toContain(-1);
      if (new Set(idx).size > 1) expect(new Set(idx).size, place).toBe(idx.length);
    }
  });
});

describe('плитка места: кадр своей галереи первым', () => {
  it('галерея — только показываемые кадры места без главного кадра, первый по позиции; согласия нет', () => {
    expect(PLACE_CARD_GALLERY_PHOTOS_SQL).toContain('g.hidden_reason IS NULL');
    expect(PLACE_CARD_GALLERY_PHOTOS_SQL).toMatch(/NOT EXISTS \(SELECT 1 FROM ai_route_images ai/);
    expect(PLACE_CARD_GALLERY_PHOTOS_SQL).toMatch(/ORDER BY c\.aid, g\.position/);
    expect(PLACE_CARD_GALLERY_PHOTOS_SQL).not.toContain('partner_material_consents');
  });

  it('подпись: партнёр → его страница; автор не партнёр → текст; автора нет → без имени', () => {
    const row = (author: string | null, partner: string | null) => ({
      url: '/api/images/place-gallery/a/1?v=1', author, partner_name: partner ?? '', partner_slug: partner ? 'volcanoesland' : null,
      partner_public: partner ? true : null, tour_title: null, tour_slug: null, place_name: 'Долина гейзеров',
    });
    expect(toGalleryCardPhoto(row('Край Вулканов', 'Край Вулканов'), { feedEnabled: true })?.credit)
      .toEqual({ name: 'Край Вулканов', href: '/operators/volcanoesland', kind: 'partner' });
    expect(toGalleryCardPhoto(row('Иван Петров', null), { feedEnabled: true })?.credit)
      .toEqual({ name: 'Иван Петров', href: null, kind: 'text' });
    expect(toGalleryCardPhoto(row(null, null), { feedEnabled: true })?.credit.name).toBe('');
  });
});

describe('кадр галереи партнёра — без согласия (21.11)', () => {
  it('условие показа — ручная причина скрытия и пауза оператора; согласия нет', () => {
    expect(galleryShownSql('g')).toContain('g.hidden_reason IS NULL');
    expect(galleryShownSql('g')).toContain(operatorShownInTourBlocksSql('gp'));
    expect(galleryShownSql('g')).not.toContain('partner_material_consents');
  });
});

describe('снимки туров — через фильтр витрины партнёра; пауза «Местечка» снята 25.11', () => {
  it('снимки туров мест и маршрутов, плитки — через фильтр витрины (статус и список паузы)', () => {
    expect(tourPhotoAllowedSql()).toContain(operatorShownInTourBlocksSql('pa'));
    for (const sql of [ROUTE_TOUR_PHOTOS_SQL, ROUTE_CARD_TOUR_PHOTOS_SQL, PLACE_CARD_GALLERY_PHOTOS_SQL]) {
      expect(sql).toContain("NOT IN ('suspended', 'rejected')");
      expect(sql).not.toContain("'mestechko'");
    }
  });

  it('в разборе строк строка «Местечка» больше не отбрасывается: пауза снята (слово владельца «Сними паузу»)', () => {
    const row = {
      url: '/m.jpg', author: 'Местечко Камчатка', partner_name: 'Местечко Камчатка', partner_slug: 'mestechko',
      partner_public: true, tour_title: 'Т', tour_slug: null, place_name: 'Место',
    };
    expect(toRouteTourPhotos([row], { feedEnabled: true })).toHaveLength(1);
    expect(toGalleryCardPhoto(row, { feedEnabled: true })).not.toBeNull();
  });
});

describe('плитка места в /places: снимок партнёра с подписью', () => {
  const place = (extra: Partial<RouteItem> = {}): RouteItem => ({
    id: '4dd86a74-d010-4ff4-81ad-23af3ba966a5', kind: 'place', urlSlug: 'dolina-geyzerov', category: 'geysers',
    locationType: 'geyser', title: 'Долина гейзеров', description: '', lat: 54.43, lng: 160.14,
    difficulty: null, durationDays: null, placeTours: null, ...extra,
  });

  it('подпись — ссылка на партнёра ВНЕ ссылки на место; alt — название места', () => {
    const { container } = render(<PlaceCard route={place({
      imageUrl: '/t.jpg', photoAlt: 'Долина гейзеров',
      photoCredit: { name: 'Край Вулканов', href: '/operators/volcanoesland', kind: 'partner' },
    })} />);
    const a = container.querySelector('[data-testid="place-card-photo-credit"] a');
    expect(a?.getAttribute('href')).toBe('/operators/volcanoesland');
    expect(a?.textContent).toBe('Край Вулканов');
    expect(a?.closest('a[href^="/places/"]')).toBeNull();
    expect(container.querySelector('img')?.getAttribute('alt')).toBe('Долина гейзеров');
  });

  it('без снимка — ни картинки, ни подписи', () => {
    const { container } = render(<PlaceCard route={place()} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-testid="place-card-photo-credit"]')).toBeNull();
  });

  it('первые плитки — без ленивой загрузки (LCP), остальные — лениво', () => {
    const { container: a } = render(<PlaceCard route={place({ imageUrl: '/t.jpg' })} eager />);
    expect(a.querySelector('img')?.getAttribute('loading')).toBe('eager');
    cleanup();
    const { container: b } = render(<PlaceCard route={place({ imageUrl: '/t.jpg' })} />);
    expect(b.querySelector('img')?.getAttribute('loading')).toBe('lazy');
  });
});
