// @vitest-environment jsdom
/**
 * Замечания владельца 19.12 (t3430u, t3431ua0):
 *  1. На /routes/[slug] блок опасности («Не сегодня» / «Осторожно») свёрнут по
 *     умолчанию в <details> и не дублирует текст предупреждения МЧС в фактах.
 *  2. Подбор фото точек маршрута (WAYPOINT_PHOTOS_SQL) и «Место на маршруте»
 *     берут только проверенные точки пути (link_kind = 'waypoint'), без
 *     неразмеченных unknown-связей вроде «Долины гейзеров» на смотровой у океана.
 *  3. На /places/[slug] блок «Туры к этому месту» вынесен в отдельную карточку
 *     после «Маршруты и места рядом» и имеет заголовок H2 без засечек (sans-serif).
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import RouteVerdict, { type VerdictResponse } from '@/components/routes/RouteVerdict';
import { goVerdict, VERDICT_LABELS, type RouteSignals } from '@/lib/routes/go-verdict';
import { WAYPOINT_PHOTOS_SQL } from '@/lib/routes/waypoint-photos';
import PlaceTours from '@/components/places/PlaceTours';
import type { PlaceTour } from '@/components/places/types';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

function mkVerdict(signals: RouteSignals): VerdictResponse {
  const verdict = goVerdict(signals);
  return { verdict: { ...verdict, label: VERDICT_LABELS[verdict.status] }, signals };
}

const base: RouteSignals = { alerts: [], volcanoes: [], inSeason: true, weather: null, closures: [] };

describe('1. Карточка маршрута: блок опасности свёрнут и без дубля МЧС', () => {
  it('«Не сегодня» с одним предупреждением МЧС — свёрнут в <details> и без повтора текста', () => {
    const title = 'Экстренное предупреждение на 19- 21 декабря 2026 г. (лавинная опасность)';
    const data = mkVerdict({
      ...base,
      alerts: [{ title, severity: 2, type: 'avalanche', zonal: false }],
    });
    const html = renderToStaticMarkup(<RouteVerdict routeId="r1" data={data} cardWording />);
    expect(html).toContain('data-route-verdict-collapsed');
    expect(html).toContain('<details class="group/disc">');
    expect(html).toContain('Подробнее');
    expect(html).toContain('var(--danger)');
    expect(html).toContain('group-open/disc:line-clamp-none');
    // Текст предупреждения встречается ровно один раз (в причине, без дубля в Предупреждения:).
    const count = html.split(title).length - 1;
    expect(count).toBe(1);
    expect(html).not.toContain('Предупреждения:');
  });

  it('при двух предупреждениях — первое не дублируется, второе показано как «Ещё предупреждения»', () => {
    const a1 = 'Экстренное предупреждение (лавинная опасность)';
    const a2 = 'Штормовое предупреждение на побережье';
    const data = mkVerdict({
      ...base,
      alerts: [
        { title: a1, severity: 2, type: 'avalanche', zonal: false },
        { title: a2, severity: 2, type: 'weather', zonal: false },
      ],
    });
    const html = renderToStaticMarkup(<RouteVerdict routeId="r1" data={data} cardWording />);
    expect(html.split(a1).length - 1).toBe(1);
    expect(html).toContain('Ещё предупреждения:');
    expect(html).toContain(a2);
  });
});

describe('2. Подбор фото маршрута и «Место на маршруте» — только проверенные waypoint', () => {
  it('WAYPOINT_PHOTOS_SQL требует link_kind = waypoint, а не <> nearby', () => {
    expect(WAYPOINT_PHOTOS_SQL).toContain("= 'waypoint'");
    expect(WAYPOINT_PHOTOS_SQL).not.toContain("<> 'nearby'");
  });

  it('_RouteDetailClient берёт primaryPlace только среди linkKind === waypoint', () => {
    const src = readFileSync(join(process.cwd(), 'app/routes/[id]/_RouteDetailClient.tsx'), 'utf8');
    expect(src).toContain("pathWaypoints.find((w) => w.linkKind === 'waypoint' && w.placeSlug)");
  });

  it('миграция 1563 идемпотентно чистит unknown-связи маршрута «Смотровая с видом на Тихий океан»', () => {
    const sql = readFileSync(join(process.cwd(), 'migrations/1563_unlink_smotrovaya_junk_waypoints.sql'), 'utf8');
    expect(sql).toContain('bc314f94-c58d-4618-b748-09943918f04d');
    expect(sql).toContain("= 'unknown'");
  });
});

describe('3. Карточка места: «Туры к этому месту» отдельной карточкой и sans-serif H2', () => {
  const sampleTour: PlaceTour = {
    id: 't1', slug: 'mayachnyj', title: 'На край света (мыс Маячный)',
    basePrice: 12000, priceUnit: 'per_person', durationType: 'single_day',
    multiDayCount: null, durationHours: 5, seasonStart: null, seasonEnd: null,
    nearestFreeDate: null, anyDayOpen: null, keepsSchedule: false,
    partnerId: 'p1', operatorName: 'Лагуна Экспедиция', operatorSlug: null,
    operatorPublic: null, partnerVerified: null, linkKind: 'main_place',
  };

  it('ListTitle в PlaceTours — без font-playfair и в размере text-[17px]', () => {
    const html = renderToStaticMarkup(
      <PlaceTours tours={[sampleTour]} state="ok" day="2026-12-19" placeName="Скалы Три Брата" />,
    );
    expect(html).not.toContain('var(--font-playfair)');
    expect(html).toContain('text-[17px]');
  });

  it('_PlaceDetailClient выносит PlaceTours из блока «Маршруты и места рядом» в отдельную карточку', () => {
    const src = readFileSync(join(process.cwd(), 'app/places/[id]/_PlaceDetailClient.tsx'), 'utf8');
    const nextIdx = src.indexOf('testId="next"');
    const closeNextIdx = src.indexOf('</Block>', nextIdx);
    const toursBlockIdx = src.indexOf('{showTours && !placeFirst && (');
    expect(nextIdx).toBeGreaterThan(-1);
    expect(closeNextIdx).toBeGreaterThan(nextIdx);
    expect(toursBlockIdx).toBeGreaterThan(closeNextIdx);
  });
});
