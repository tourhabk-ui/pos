/**
 * SEO-пакет 21.12 (слово владельца «действуй», [t709u]):
 * 1. Служебный тур проверки оплаты: X-Robots-Tag + noindex/nofollow без canonical и JSON-LD.
 * 2. Перелинковка на /komandorskie-ostrova-kak-popast с двух маршрутов и /flights (табло не тронуто).
 * 3. Обновлённый сниппет /fish (только title и description в lib/seo/fish-page.ts).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { LANDING_CROSS_LINKS } from '@/lib/landings/landings';
import { LandingCrossLink } from '@/components/landings/LandingCrossLink';
import { BreadcrumbJsonLd } from '@/components/seo/JsonLd';
import {
  FISH_PAGE_DESCRIPTION,
  FISH_PAGE_TITLE,
  fishMetaDescription,
} from '@/lib/seo/fish-page';
import { SERVICE_TOUR_SLUG } from '@/lib/tours/service-tour';

const ROOT = process.cwd();
const src = (p: string) => readFileSync(join(ROOT, p), 'utf8');

describe('1. Служебный тур /catalog/tours/sluzhebnaya-proverka-oplaty-ne-pokupat', () => {
  it('next.config.js отдаёт X-Robots-Tag: noindex, nofollow для RU и ZH путей служебного тура', () => {
    const cfg = src('next.config.js');
    expect(cfg).toContain(`source: '/catalog/tours/${SERVICE_TOUR_SLUG}'`);
    expect(cfg).toContain(`source: '/zh/tours/${SERVICE_TOUR_SLUG}'`);
    expect(cfg).toContain("{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }");
  });

  it('карточка /catalog/tours/[id] не отдаёт canonical/hreflang и JSON-LD для служебного тура', () => {
    const page = src('app/catalog/tours/[id]/page.tsx');
    expect(page).toContain('isServiceTour(tour) ? { robots: { index: false, follow: false } } : {}');
    expect(page).toContain('...(isServiceTour(tour) ? {} : {');
    expect(page).toContain('{!isServiceTour(tour) && (');
  });
});

describe('2. Перелинковка на /komandorskie-ostrova-kak-popast', () => {
  it('LANDING_CROSS_LINKS содержит оба маршрута Командор и /flights', () => {
    for (const from of [
      '/routes/ostrov-priklyuchenij-komandorskie-ostrova',
      '/routes/buhta-komandora-o-beringa',
      '/flights',
    ]) {
      expect(LANDING_CROSS_LINKS[from]?.href).toBe('/komandorskie-ostrova-kak-popast');
      const html = renderToStaticMarkup(<LandingCrossLink path={from} />);
      expect(html).toContain('href="/komandorskie-ostrova-kak-popast"');
    }
  });

  it('/flights рендерит LandingCrossLink строго после FlightBoardView', () => {
    const page = src('app/flights/page.tsx');
    const boardIdx = page.indexOf('<FlightBoardView');
    const linkIdx = page.indexOf('<LandingCrossLink path="/flights"');
    expect(boardIdx).toBeGreaterThan(-1);
    expect(linkIdx).toBeGreaterThan(boardIdx);
  });
});

describe('3. Сниппет /fish (title и description)', () => {
  it('отдаёт точные title и description из брифа Сыщика (21.12)', () => {
    expect(FISH_PAGE_TITLE).toBe('Рыба Камчатки и рыбалка 2026–2027: 15 видов, сезоны, путёвки');
    const expectedDesc =
      'Какая рыба водится на Камчатке (чавыча, нерка, кижуч, горбуша, кета, микижа, голец) и когда клюёт: 15 видов, календарь по месяцам, путёвки, реки и туры.';
    expect(FISH_PAGE_DESCRIPTION).toBe(expectedDesc);
    expect(fishMetaDescription([])).toBe(expectedDesc);
    expect(fishMetaDescription([{ base_price: 18000 }])).toBe(expectedDesc);
  });
});

describe('4. /flights BreadcrumbList JSON-LD без Unnamed item', () => {
  it('BreadcrumbJsonLd задаёт верхнеуровневый name и name/item у каждого ListItem', () => {
    const html = renderToStaticMarkup(
      <BreadcrumbJsonLd
        items={[
          { name: 'Главная', url: 'https://vedarai.ru/' },
          { name: 'Табло аэропорта Елизово', url: 'https://vedarai.ru/flights' },
        ]}
      />,
    );
    const match = html.match(/<script[^>]*>([\s\S]*?)<\/script>/);
    expect(match).not.toBeNull();
    const ld = JSON.parse(match![1]);
    expect(ld['@type']).toBe('BreadcrumbList');
    expect(ld.name).toBe('Табло аэропорта Елизово');
    expect(ld.itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: 'Главная', item: 'https://vedarai.ru/' },
      { '@type': 'ListItem', position: 2, name: 'Табло аэропорта Елизово', item: 'https://vedarai.ru/flights' },
    ]);
  });
});
