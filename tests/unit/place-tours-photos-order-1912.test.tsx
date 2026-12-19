/**
 * Карточка места, 19.12 (слово владельца): превью-фото у наших туров в
 * «Туры к этому месту» и примечание + «Рядом» — ниже блока Tripster.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PlaceTour } from '@/components/places/types';
import PlaceTours from '@/components/places/PlaceTours';
import { PLACE_TOURS_SQL, toPlaceTourOffer } from '@/lib/places/place-tours';
import { toPlaceTour } from '@/lib/places/place-detail';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

const tour = (over: Partial<PlaceTour> = {}): PlaceTour => ({
  id: 't1', slug: 'voshozhdenie', title: 'Восхождение на Авачинский вулкан', basePrice: 9000, priceUnit: 'per_person',
  durationType: 'single_day', multiDayCount: null, durationHours: 12, seasonStart: null, seasonEnd: null,
  nearestFreeDate: null, anyDayOpen: null, keepsSchedule: false, partnerId: 'p1', operatorName: 'Андрей Запорожец',
  operatorSlug: null, operatorPublic: null, partnerVerified: null, linkKind: 'main_place', ...over,
});

const html = (t: PlaceTour) => renderToString(<PlaceTours tours={[t]} state="ok" day="2026-12-19" placeName="Авачинский" />);

describe('превью-фото тура на карточке места', () => {
  it('тур с фото — картинка 88×68 с lazy', () => {
    const h = html(tour({ imageUrl: 'https://s3.twcstorage.ru/x/tour.jpg' }));
    expect(h).toContain('data-tour-photo');
    expect(h).toMatch(/<img[^>]*loading="lazy"/);
    expect(h).toContain('w-[88px] h-[68px] rounded-xl object-cover');
  });
  it('тур без фото — чистая текстовая строка, без заглушки', () => {
    for (const imageUrl of [null, undefined]) {
      const h = html(tour({ imageUrl }));
      expect(h).not.toContain('data-tour-photo');
      expect(h).not.toContain('<img');
      expect(h).toContain('Восхождение на Авачинский вулкан');
    }
  });
  it('примечание о многодневных турах больше не внутри блока туров', () => {
    expect(html(tour())).not.toContain('нет одного главного места');
  });
  it('загрузчик читает главный кадр и доносит его до карточки', () => {
    expect(PLACE_TOURS_SQL).toContain('AS image_url');
    const o = toPlaceTourOffer({ id: '1', title: 'x', image_url: ' https://a/b.jpg ' });
    expect(o.imageUrl).toBe('https://a/b.jpg');
    expect(toPlaceTourOffer({ id: '1', title: 'x', image_url: '  ' }).imageUrl).toBeNull();
    expect(toPlaceTour(o).imageUrl).toBe('https://a/b.jpg');
  });
});

describe('порядок блоков /places/[slug]', () => {
  const src = readFileSync(join(process.cwd(), 'app/places/[id]/_PlaceDetailClient.tsx'), 'utf-8');
  it('наши туры → Tripster → примечание + «Рядом» → FAQ', () => {
    const tours = src.indexOf('<PlaceTours');
    const tripster = src.indexOf('<PlaceTripsterExcursions');
    const nearby = src.indexOf('data-place-block="nearby"');
    const note = src.indexOf('нет одного главного места');
    const near = src.indexOf('>Рядом</h3>');
    const faq = src.indexOf('data-place-block="faq"');
    expect(tours).toBeGreaterThan(0);
    expect(tripster).toBeGreaterThan(tours);
    expect(nearby).toBeGreaterThan(tripster);
    expect(note).toBeGreaterThan(nearby);
    expect(near).toBeGreaterThan(note);
    expect(faq).toBeGreaterThan(near);
  });
});
