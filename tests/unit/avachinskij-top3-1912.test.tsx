/**
 * Топ-3 SEO + GEO + UX апгрейд /voshozhdenie-na-avachinskij-vulkan (19.12.2026,
 * объединённый бриф Сыщика и Эскиза).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
import { render, cleanup } from '@testing-library/react';

import { landingBySlug, LANDING_CROSS_LINKS, LANDING_CROSS_LINKS_EXTRA } from '@/lib/landings/landings';
import { landingDesign } from '@/lib/landings/design';
import { selectAvachaTours, type LandingBlockTour } from '@/lib/landings/tours';
import { landingWithLiveText } from '@/lib/landings/live-text';
import { buildAvachinskyStatus } from '@/lib/landings/avachinsky-status';
import { AvachinskyLiveStatus, AvachinskyParamsGrid } from '@/components/landings/AvachinskyHeroBlocks';
import { LandingContent } from '@/components/landings/LandingContent';
import { landingItemListJsonLd } from '@/components/landings/LandingPage';
import { LandingCrossLink } from '@/components/landings/LandingCrossLink';

afterEach(cleanup);

const mkTour = (slug: string, overrides: Partial<LandingBlockTour> = {}): LandingBlockTour => ({
  id: slug,
  slug,
  title: slug,
  base_price: '15000',
  price_unit: 'per_person',
  duration_hours: '8',
  operator_name: 'Оператор',
  operator_slug: 'op',
  operator_public: true,
  season_start: '2027-07-01',
  season_end: '2027-09-30',
  next_open_date: null,
  any_day_open: false,
  ...overrides,
});

describe('/voshozhdenie-na-avachinskij-vulkan — топ-3 SEO + UX (19.12)', () => {
  it('мета-теги, дизайн и itemListOffers соответствуют брифу', () => {
    const l = landingBySlug('voshozhdenie-na-avachinskij-vulkan');
    expect(l.title).toBe('Авачинский вулкан: высота 2751 м, восхождение 2026–2027');
    expect(l.description).toBe(
      'Восхождение на Авачинский вулкан (2751 м по KVERT): 15 км туда и обратно, 6–8 ч вверх, сезон июль–сентябрь. Цены туров 2027 от 18 000 ₽, дорога, разрешения и МЧС.',
    );
    // Длина и время подъёма — паспорт парка № 7: 7,5 км в одну сторону, подъём 6–8 часов.
    expect(l.before + l.after).toMatch(/pasport_7_voshozhdenie_na_avachinskij_vulkan\.pdf/);
    expect(l.before + l.after).not.toMatch(/14 км/);
    expect(l.date).toBe('2026-12-19');
    expect(l.before + l.after).not.toMatch(/12 ноября 2026|2026-11-21|21.11.2026/);

    const d = landingDesign('voshozhdenie-na-avachinskij-vulkan');
    expect(d.itemListOffers).toBe(true);
    expect(d.toursAfterLead).toBe(true);
  });

  it('selectAvachaTours закрепляет однодневное восхождение первым выше зимних снегоходов и облётов', () => {
    const rows: LandingBlockTour[] = [
      mkTour('lagexp-dva-vulkana-avachinskij-pereval', { base_price: '15000', next_open_date: '2026-12-20' }),
      mkTour('lagexp-k-domashnim-vulkanam-na-vezdekhode-sever-truck', { base_price: '22000', next_open_date: '2026-12-20' }),
      mkTour('mestechko-oblet-koryakskiy-avachinskiy', { base_price: '55000', any_day_open: true }),
      mkTour('mestechko-snegohod-avachinskiy-pereval', { base_price: '10000', next_open_date: '2026-12-21' }),
      mkTour('zaporozhets-avachinskiy-pereval-verblyud', { base_price: '13000' }),
      mkTour('volcanoesland-kurilskoe-ozero-dolina-geyzerov-gorelyy-avacha', { base_price: '140000' }),
      mkTour('volcanoesland-splav-bystraya-gorelyy-avachinskiy', { base_price: '115000' }),
      mkTour('zaporozhets-avacha-voskhozhdenie', { base_price: '18000', duration_hours: '13' }),
    ];
    const picked = selectAvachaTours(rows);
    expect(picked.map((t) => t.slug)).toEqual([
      'zaporozhets-avacha-voskhozhdenie',
      'volcanoesland-splav-bystraya-gorelyy-avachinskiy',
      'volcanoesland-kurilskoe-ozero-dolina-geyzerov-gorelyy-avacha',
      'zaporozhets-avachinskiy-pereval-verblyud',
      'lagexp-dva-vulkana-avachinskij-pereval',
      'mestechko-oblet-koryakskiy-avachinskiy',
    ]);
  });

  it('ItemList JSON-LD включает TouristTrip и Offer с ценой из БД', () => {
    const l = landingBySlug('voshozhdenie-na-avachinskij-vulkan');
    const tours = [
      mkTour('zaporozhets-avacha-voskhozhdenie', { title: 'Восхождение на Авачинский вулкан', base_price: '18000' }),
    ];
    const ld = landingItemListJsonLd(l, tours) as {
      itemListElement: Array<{ item?: { '@type': string; offers?: { '@type': string; price: string; priceCurrency: string } } }>;
    };
    expect(ld.itemListElement[0].item?.['@type']).toBe('TouristTrip');
    expect(ld.itemListElement[0].item?.offers).toMatchObject({
      '@type': 'Offer',
      price: '18000',
      priceCurrency: 'RUB',
    });
  });

  it('buildAvachinskyStatus: красный только при закрытии или серьёзной тревоге МЧС', () => {
    const calm = buildAvachinskyStatus({
      volcano: null,
      weather: null,
      safety: {
        hasAlert: false,
        maxSeverity: 0,
        activeCount: 0,
        topTitle: null,
        topType: null,
        dataUpdatedAt: '2026-12-19T06:00:00.000Z',
        source: 'МЧС',
        feedCount: 0,
        feedTitles: [],
      },
      closure: null,
    });
    expect(calm.kvertCode).toBe('green');
    expect(calm.safety.tone).toBe('calm');
    expect(calm.dateModified).toMatch(/^2026-12-19/);

    const warn = buildAvachinskyStatus({
      volcano: null,
      weather: null,
      safety: {
        hasAlert: true,
        maxSeverity: 2,
        activeCount: 1,
        topTitle: 'Лавинная опасность в горных районах',
        topType: 'avalanche',
        dataUpdatedAt: '2026-12-19T06:00:00.000Z',
        source: 'МЧС',
        feedCount: 1,
        feedTitles: ['Лавинная опасность в горных районах'],
      },
      closure: null,
    });
    expect(warn.safety.tone).toBe('warning');

    const closed = buildAvachinskyStatus({
      volcano: null,
      weather: null,
      safety: null,
      closure: { text: 'Маршрут временно закрыт', asOf: '19.12.2026', sources: [] },
    });
    expect(closed.safety.tone).toBe('danger');
  });

  it('рендерит живую плашку, 7 параметров, вершина видна, перевал под раскрытием, 8 <details> FAQ', () => {
    const base = landingBySlug('voshozhdenie-na-avachinskij-vulkan');
    const tours = [
      mkTour('zaporozhets-avacha-voskhozhdenie', { title: 'Восхождение на Авачинский вулкан', base_price: '18000', duration_hours: '13' }),
      mkTour('lagexp-dva-vulkana-avachinskij-pereval', { title: 'Два вулкана (Авачинский перевал)', base_price: '15000', duration_hours: '7' }),
    ];
    const landing = landingWithLiveText(base, tours);
    const status = buildAvachinskyStatus({ volcano: null, weather: null, safety: null, closure: null });

    const { container } = render(
      <LandingContent
        landing={landing}
        tours={tours}
        beforeLead={<AvachinskyLiveStatus status={status} />}
        afterLead={<AvachinskyParamsGrid tourPriceLabel="18 000 ₽" />}
        liveModifiedAt="2026-12-19T09:00:00.000Z"
        kuzmich
      />,
    );

    expect(container.querySelector('[data-avachinsky-live-status]')).toBeTruthy();
    expect(container.querySelector('[data-avachinsky-params]')).toBeTruthy();
    expect(container.querySelectorAll('[data-avachinsky-params] dt').length).toBe(7);
    const block = container.querySelector('[data-landing-tours]')!;
    expect(block.querySelector('h3')?.textContent).toBe('Восхождение на вершину');
    const shown = block.querySelector('[data-tours-shown]')!;
    expect(shown.textContent).toContain('Восхождение на Авачинский вулкан');
    // Поездка на перевал не читается восхождением: она под раскрытием со своими словами.
    expect(shown.textContent).not.toContain('Два вулкана');
    const more = block.querySelector('[data-tours-more]')!;
    expect(more.querySelector('summary')?.textContent).toBe('Ещё 1 тур: перевал, вездеходы и облёты');
    expect(more.textContent).toContain('Два вулкана');
    expect([...container.querySelectorAll('details')].filter((d) => !block.contains(d))).toHaveLength(8);
    expect(container.textContent).toContain('18 000 ₽');
    expect(container.innerHTML).toContain('href="/weather/avachinsky"');
    expect(container.innerHTML).toContain('href="/svodka"');
  });

  it('входящие перекрёстные ссылки ведут на /voshozhdenie-na-avachinskij-vulkan', () => {
    const direct = [
      '/places/vulkan-avachinskij',
      '/places/kordon-avachinskij',
      '/routes/voshozhdenie-na-avachinskij-vulkan',
      '/weather/avachinsky',
      '/catalog/tours/zaporozhets-avacha-voskhozhdenie',
    ];
    for (const p of direct) {
      expect(LANDING_CROSS_LINKS[p]?.href, p).toBe('/voshozhdenie-na-avachinskij-vulkan');
    }
    expect(LANDING_CROSS_LINKS_EXTRA['/places/avachinskij-pereval']?.[0]?.href).toBe(
      '/voshozhdenie-na-avachinskij-vulkan',
    );
    const { container } = render(<LandingCrossLink path="/places/avachinskij-pereval" />);
    expect(container.innerHTML).toContain('href="/avachinskij-pereval-i-verblyud"');
    expect(container.innerHTML).toContain('href="/voshozhdenie-na-avachinskij-vulkan"');
  });
});
