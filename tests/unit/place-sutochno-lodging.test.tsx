import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import {
  lodgingKindLabel,
  optionsCountLabel,
  pickPlaceNearbyLodging,
  placeLodgingDisclosure,
  placeLodgingGate,
  placeLodgingMetaLine,
  type PlaceLodgingBlockData,
  type PlaceSutochnoRow,
} from '@/lib/lodging/place-nearby';
import PlaceSutochnoLodging from '@/components/places/PlaceSutochnoLodging';

const KHALAKTYRKA = { lat: 52.987, lng: 158.842, coordSource: 'surveyed' as const };
const VALLEY_OF_GEYSERS = { lat: 54.431, lng: 160.139, coordSource: 'surveyed' as const };

const row = (id: string, lat: number, lng: number, over: Partial<PlaceSutochnoRow> = {}): PlaceSutochnoRow => ({
  id,
  kind: 'flat',
  title: `Уютная квартира #${id}`,
  town: 'Петропавловск-Камчатский',
  feedCity: 'Петропавловск-Камчатский',
  lat,
  lng,
  nightPrice: 4500,
  priceAsOf: '2026-12-19',
  photo: 'https://i.sutochno.ru/sample/rs:fit:600:400/test.webp',
  url: `https://sutochno.ru/front/searchapp/detail/${id}`,
  ...over,
});

describe('подбор жилья Суточно.ру рядом с местом', () => {
  it('отбирает до 4 ближайших вариантов и сначала держит радиус 15 км', () => {
    const rows: PlaceSutochnoRow[] = [
      row('1', 53.01, 158.70, { nightPrice: 5000 }), // ~9.8 км
      row('2', 53.02, 158.68, { nightPrice: 4000 }), // ~11.4 км
      row('3', 53.03, 158.66, { nightPrice: 3500 }), // ~13.1 км
      row('4', 53.04, 158.65, { nightPrice: 3200 }), // ~14.1 км
      row('5', 53.05, 158.64, { nightPrice: 2900 }), // ~15.2 км — за 15 км
    ];
    const pick = pickPlaceNearbyLodging(KHALAKTYRKA, rows);
    expect(pick.radiusKm).toBe(15);
    expect(pick.rows.map((r) => r.id)).toEqual(['1', '2', '3', '4']);
  });

  it('расширяет радиус до 30 км, если в 15 км меньше 3 вариантов', () => {
    const rows: PlaceSutochnoRow[] = [
      row('near', 53.01, 158.70, { nightPrice: 5000 }),  // ~9.8 км
      row('mid1', 53.10, 158.55, { nightPrice: 3800 }),  // ~23.2 км
      row('mid2', 53.12, 158.52, { nightPrice: 4200 }),  // ~26.1 км
      row('far', 53.30, 158.20, { nightPrice: 2500 }),   // > 50 км
    ];
    const pick = pickPlaceNearbyLodging(KHALAKTYRKA, rows);
    expect(pick.radiusKm).toBe(30);
    expect(pick.rows.map((r) => r.id)).toEqual(['near', 'mid1', 'mid2']);
  });

  it('возвращает пустой список для удалённых мест без жилья в пределах 30 км', () => {
    const rows: PlaceSutochnoRow[] = [
      row('pkc', 53.02, 158.65),
      row('paratunka', 52.96, 158.25),
    ];
    const pick = pickPlaceNearbyLodging(VALLEY_OF_GEYSERS, rows);
    expect(pick.rows).toEqual([]);
  });

  it('не показывает жильё при coordSource=placeholder', () => {
    const rows = [row('1', 53.01, 158.70)];
    expect(pickPlaceNearbyLodging({ lat: 52.987, lng: 158.842, coordSource: 'placeholder' }, rows).rows).toEqual([]);
  });

  it('допускает unknown/null/undefined и прочие источники при валидных координатах', () => {
    const rows = [row('1', 53.01, 158.70)];
    for (const coordSource of ['unknown', null, undefined, 'surveyed', 'geocoded', 'external'] as const) {
      expect(pickPlaceNearbyLodging({ lat: 52.987, lng: 158.842, coordSource } as never, rows).rows.length).toBeGreaterThan(0);
    }
    expect(pickPlaceNearbyLodging({ lat: 0, lng: 0, coordSource: 'unknown' }, rows).rows).toEqual([]);
    expect(pickPlaceNearbyLodging({ lat: 53.0444, lng: 158.6483, coordSource: 'unknown' }, rows).rows).toEqual([]);
  });

  it('исключает Северо-Курильск, нулевые цены и чужие домены', () => {
    const rows: PlaceSutochnoRow[] = [
      row('sk', 52.99, 158.84, { town: 'Северо-Курильск' }),
      row('zero', 52.99, 158.84, { nightPrice: 0 }),
      row('bad-url', 52.99, 158.84, { url: 'https://evil.example/123' }),
      row('ok', 53.01, 158.70, { kind: 'house' }),
    ];
    const pick = pickPlaceNearbyLodging(KHALAKTYRKA, rows);
    expect(pick.rows.map((r) => r.id)).toEqual(['ok']);
  });

  it('блок включён по умолчанию при валидном SUTOCHNO_ERID, выключается PLACE_LODGING_ENABLED=false/0', () => {
    expect(placeLodgingGate({}).show).toBe(false);
    expect(placeLodgingGate({ PLACE_LODGING_ENABLED: 'true' }).show).toBe(false);
    expect(placeLodgingGate({ SUTOCHNO_ERID: '2VtzqwTest123' }).show).toBe(true);
    expect(placeLodgingGate({ PLACE_LODGING_ENABLED: 'false', SUTOCHNO_ERID: '2VtzqwTest123' }).show).toBe(false);
    expect(placeLodgingGate({ PLACE_LODGING_ENABLED: '0', SUTOCHNO_ERID: '2VtzqwTest123' }).show).toBe(false);
    expect(placeLodgingGate({ PLACE_LODGING_ENABLED: 'true', SUTOCHNO_ERID: '<bad>' }).show).toBe(false);
    expect(placeLodgingGate({ PLACE_LODGING_ENABLED: 'true', SUTOCHNO_ERID: '2VtzqwTest123' })).toEqual({
      show: true,
      erid: '2VtzqwTest123',
    });
    expect(placeLodgingGate({ PLACE_LODGING_ENABLED: '1', SUTOCHNO_ERID: '2VtzqwTest123' }).show).toBe(true);
  });

  it('форматирует типы жилья, подпись и количество вариантов', () => {
    expect(lodgingKindLabel('house')).toBe('Дом');
    expect(lodgingKindLabel('flat')).toBe('Квартира');
    expect(lodgingKindLabel('Мини-гостиница')).toBe('Мини-гостиница');
    expect(lodgingKindLabel('hotel')).toBe('Отель');
    expect(lodgingKindLabel('unknown')).toBeNull();
    expect(optionsCountLabel(1)).toBe('1 вариант');
    expect(optionsCountLabel(3)).toBe('3 варианта');
    expect(optionsCountLabel(5)).toBe('5 вариантов');
    expect(placeLodgingMetaLine({ kindLabel: 'Дом', town: 'Паратунка', distanceKm: 8.9 })).toBe('Дом · Паратунка · 8,9 км');
  });
});

describe('SSR-компонент PlaceSutochnoLodging', () => {
  const sampleData: PlaceLodgingBlockData = {
    radiusKm: 15,
    minPrice: 3500,
    disclosure: placeLodgingDisclosure('2VtzqwTest123'),
    items: [
      {
        id: '101',
        title: 'Светлая 1-комнатная квартира у океана',
        kindLabel: 'Квартира',
        town: 'Петропавловск-Камчатский',
        nightPrice: 3500,
        priceDate: '19.12',
        photo: 'https://i.sutochno.ru/sample/photo1.webp',
        href: 'https://tp.media/r?erid=2VtzqwTest123',
        distanceKm: 8.9,
      },
      {
        id: '102',
        title: 'Гостевой дом с видом на бухту',
        kindLabel: 'Дом',
        town: 'Петропавловск-Камчатский',
        nightPrice: 7200,
        priceDate: '19.12',
        photo: null,
        href: 'https://tp.media/r?p=2&erid=2VtzqwTest123',
        distanceKm: 10.4,
      },
    ],
  };

  it('рендерит свёрнутый <details> в SSR HTML с ценами, фото, rel="sponsored nofollow noopener noreferrer" и маркировкой erid', () => {
    const html = renderToStaticMarkup(createElement(PlaceSutochnoLodging, { data: sampleData }));
    expect(html).toContain('id="place-sutochno"');
    expect(html).toContain('data-place-block="sutochno"');
    expect(html).toContain('<details');
    expect(html).not.toContain('<details open');
    expect(html).toContain('Где остановиться рядом');
    expect(html).toContain('2 варианта');
    expect(html).toContain('Реклама');
    expect(html).toContain('АО &quot;СУТОЧНО&quot;. ИНН 7300037501. erid: 2VtzqwTest123');
    expect(html).toContain('rel="sponsored nofollow noopener noreferrer"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('https://i.sutochno.ru/sample/photo1.webp');
    expect(html).toMatch(/referrerpolicy="no-referrer"/i);
    expect(html).toContain('Светлая 1-комнатная квартира у океана');
    expect(html).toContain('Гостевой дом с видом на бухту');
  });

  it('ничего не рендерит, если данных нет, список пуст или нет erid в disclosure', () => {
    expect(renderToStaticMarkup(createElement(PlaceSutochnoLodging, { data: null }))).toBe('');
    expect(renderToStaticMarkup(createElement(PlaceSutochnoLodging, { data: { ...sampleData, items: [] } }))).toBe('');
    expect(renderToStaticMarkup(createElement(PlaceSutochnoLodging, { data: { ...sampleData, disclosure: 'Реклама без токена' } }))).toBe('');
  });
});
