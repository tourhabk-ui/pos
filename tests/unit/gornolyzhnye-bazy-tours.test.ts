/**
 * Отбор туров на /gornolyzhnye-bazy-kamchatki: только катание
 * (горные лыжи, сноуборд, фрирайд), не любое «зимн».
 */
import { describe, it, expect } from 'vitest';

import { landingBySlug } from '@/lib/landings/landings';
import { tourMatchesSpec, type LandingBlockTour } from '@/lib/landings/tours';

const spec = () => landingBySlug('gornolyzhnye-bazy-kamchatki').tours;

const tour = (o: Partial<LandingBlockTour>): LandingBlockTour => ({
  id: '1',
  slug: 'tur',
  title: 'Тур',
  base_price: '10000',
  price_unit: 'per_person',
  duration_hours: '8',
  operator_name: 'Оператор',
  operator_slug: null,
  operator_public: null,
  season_start: null,
  season_end: null,
  next_open_date: null,
  any_day_open: null,
  ...o,
});

describe('отбор туров на горнолыжных базах', () => {
  it('берёт тур про катание и отсекает рыбалку и «зимний маршрут»', () => {
    const ski = tour({
      id: 'ski',
      slug: 'gornolyzhnyj-tur-moroznaya',
      title: 'Горнолыжный тур на базу Морозная',
    });
    const fishing = tour({
      id: '36',
      slug: 'zimnyaya-rybalka-noyabr-yanvar',
      title: 'Зимняя рыбалка: ноябрь — январь',
      activity_type: 'fishing',
    });
    const trek = tour({
      id: '122',
      slug: 'lagexp-kamchatka-na-maksimum-zimnij-marshrut',
      title: 'Камчатка на максимум: зимний маршрут',
    });

    expect(tourMatchesSpec(ski, spec())).toBe(true);
    expect(tourMatchesSpec(fishing, spec())).toBe(false);
    expect(tourMatchesSpec(trek, spec())).toBe(false);
  });

  it('ловит сноуборд, фрирайд и «лыж» по границе слова, в том числе в месте тура', () => {
    expect(tourMatchesSpec(tour({ title: 'Сноуборд на Красной сопке' }), spec())).toBe(true);
    expect(tourMatchesSpec(tour({ title: 'Фрирайд на Камчатке' }), spec())).toBe(true);
    expect(tourMatchesSpec(tour({ title: 'Лыжный день на Эдельвейсе' }), spec())).toBe(true);
    expect(tourMatchesSpec(tour({ title: 'День на склоне', location_name: 'Горнолыжная база Морозная' }), spec())).toBe(true);
    expect(tourMatchesSpec(tour({ title: 'Подлёдная рыбалка' }), spec())).toBe(false);
  });

  it('title, description и H1 страницы не менялись; в шаблоне нет общего «зимн»', () => {
    const landing = landingBySlug('gornolyzhnye-bazy-kamchatki');
    expect(landing.title).toBe('Горные лыжи на Камчатке: Морозная, Красная сопка, Эдельвейс');
    expect(landing.description).toBe(
      'Горнолыжные базы Камчатки: «Морозная» у Елизово, «Красная сопка», «Эдельвейс» и «Кирпичики» в Петропавловске — трассы, перепад, подъёмники, часы работы и сезон.',
    );
    expect(landing.h1).toBe('Горнолыжные базы Камчатки: Морозная, Красная сопка и Эдельвейс');
    expect(landing.tours.kind).toBe('text');
    if (landing.tours.kind !== 'text') throw new Error('ожидали kind: text');
    expect(landing.tours.pattern.source).not.toMatch(/зимн/);
    expect(landing.tours.pattern.source).toMatch(/горнолыж/);
    expect(landing.tours.pattern.source).toMatch(/сноуборд/);
    expect(landing.tours.pattern.source).toMatch(/фрирайд/);
  });
});
