/**
 * Блок «Туры по теме» на тематических страницах (макет 01.01.2027, #4981).
 * Судится то, что видит читатель, и то, где чужих туров быть не должно.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
import { TopicTours } from '@/components/tours/TopicTours';
import { moreToursLabel, type TopicTour } from '@/lib/tours/topic-tour';
import { LandingContent } from '@/components/landings/LandingContent';
import { landingBySlug } from '@/lib/landings/landings';
import { tourMatchesSpec, type LandingBlockTour } from '@/lib/landings/tours';
import { ARTICLE_TOURS } from '@/lib/articles/article-tours';
import { fishingToursForSpecies, troutTours } from '@/lib/fish/species-tours';
import type { FishingTour } from '@/lib/fish/fishing-tours';

afterEach(cleanup);

const topic = (id: number): TopicTour => ({
  id, title: `Тур ${id}`, href: `/catalog/tours/t-${id}`, cover: null, operatorName: 'К', operatorSlug: 'k', operatorPublic: true,
  price: '1 ₽', facts: ['≈ 10 ч', 'сезон: июл–сен'],
});
const block = (n: number) => {
  const { container } = render(
    <TopicTours id="tury" heading="Туры" tours={Array.from({ length: n }, (_, i) => topic(i + 1))} orderNote="Порядок такой." allHref="/catalog" allLabel="Все туры" />);
  return {
    container,
    shown: container.querySelectorAll('[data-tours-shown] > li').length,
    more: container.querySelector('details[data-tours-more]'),
  };
};

describe('три тура видны, остальные — под раскрытием', () => {
  it('до трёх — раскрытия нет; больше — закрыто, ссылки остаются в HTML', () => {
    expect(block(0).container.innerHTML).toBe('');
    expect(block(3)).toMatchObject({ shown: 3, more: null });
    const five = block(5);
    expect(five.shown).toBe(3);
    expect(five.more!.hasAttribute('open')).toBe(false);
    expect(five.more!.querySelector('summary')!.textContent).toBe('Ещё 2 тура');
    expect([...five.more!.querySelectorAll('li a[href^="/catalog/tours/"]')].map((a) => a.getAttribute('href'))).toEqual(['/catalog/tours/t-4', '/catalog/tours/t-5']);
  });

  it('порядок объяснён в закрытом раскрытии', () => {
    const order = block(1).container.querySelector('details[data-order-note]')!;
    expect(order.hasAttribute('open')).toBe(false);
    expect(order.querySelector('summary')!.textContent).toBe('Как составлен порядок туров');
    expect(order.textContent).toContain('Порядок такой.');
  });

  it('склонение', () => {
    expect([1, 3, 5, 11, 21].map((n) => moreToursLabel(n))).toEqual(['Ещё 1 тур', 'Ещё 3 тура', 'Ещё 5 туров', 'Ещё 11 туров', 'Ещё 21 тур']);
    expect([1, 2, 5].map((n) => moreToursLabel(n, { easy: true }))).toEqual(['Ещё 1 лёгкий тур', 'Ещё 2 лёгких тура', 'Ещё 5 лёгких туров']);
  });
});

const tour = (id: string, title: string, over: Partial<LandingBlockTour> = {}): LandingBlockTour => ({
  id, slug: `t-${id}`, title, base_price: '10000', price_unit: 'per_person', duration_hours: '8', difficulty: 'easy', operator_name: 'К',
  operator_slug: null, operator_public: null, season_start: null, season_end: null, next_open_date: null, any_day_open: null, ...over,
});
const FISHING = tour('f', 'Зимняя рыбалка: ноябрь — январь', { activity_type: 'fishing', location_name: 'Река Быстрая' });
const CULTURE = tour('c', 'Дух Камчатки', { location_name: 'Корякское стойбище «Дух Камчатки»' });

describe('дети: состав и порядок прежние', () => {
  it('восемь туров: три видны, пять под «Ещё 5 лёгких туров», подпись отбора на месте', () => {
    const tours = Array.from({ length: 8 }, (_, i) => tour(String(i), `Лёгкий ${i}`));
    const { container } = render(<LandingContent landing={landingBySlug('kamchatka-s-detmi')} tours={tours} />);
    const b = container.querySelector('[data-landing-tours]')!;
    expect(b.querySelector('h2')!.textContent).toBe('Лёгкие туры до суток');
    expect([...b.querySelectorAll('[data-tour-id]')].map((x) => x.getAttribute('data-tour-id'))).toEqual(tours.map((t) => t.id));
    expect(b.querySelectorAll('[data-tours-shown] > li')).toHaveLength(3);
    expect(b.querySelector('[data-tours-more] summary')!.textContent).toBe('Ещё 5 лёгких туров');
    expect(b.textContent).toContain('Признака «для детей» у туров на Ведаре нет.');
    expect(b.querySelector('a[href="/catalog"]')!.textContent).toBe('Все туры в каталоге');
  });
});

describe('чужих туров нет', () => {
  it('кухня, сувениры и сияние — ни блока, ни ссылки на него, даже если туры пришли', () => {
    for (const slug of ['kamchatskaya-kukhnya-gde-poest', 'chto-privezti-s-kamchatki', 'severnoe-siyanie-na-kamchatke']) {
      const { container } = render(<LandingContent landing={landingBySlug(slug)} tours={[FISHING]} />);
      expect(container.querySelector('[data-landing-tours], [data-tours-below], [data-tour-id]'), slug).toBeNull();
      expect(container.innerHTML, slug).not.toContain('landing-tours');
    }
  });

  it('подходящих туров нет — нет и блока; туры не прочитались — так и сказано', () => {
    const l = landingBySlug('serfing-na-kamchatke');
    const empty = render(<LandingContent landing={l} tours={[]} />).container;
    expect(empty.innerHTML).not.toContain('landing-tours');
    expect(render(<LandingContent landing={l} tours={null} />).container.textContent).toContain('Туры сейчас не загрузились');
  });

  it('сияние: снимок после «Коротко» остался и без туров', () => {
    const { container } = render(<LandingContent landing={landingBySlug('severnoe-siyanie-na-kamchatke')} tours={[]} />);
    const fig = container.querySelector('figure')!;
    const h2 = container.querySelector('h2')!;
    expect(fig.compareDocumentPosition(h2) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  const fits = (slug: string, t: LandingBlockTour) => tourMatchesSpec(t, landingBySlug(slug).tours);

  it('восхождения: вулкан — да, «Корякское стойбище» — нет', () => {
    for (const title of ['Вулкан Горелый', 'Корякский вулкан', 'Облёт Корякского вулкана', 'Восхождение на Корякскую сопку', 'Вулкан Плоский Толбачик']) {
      expect(fits('voshozhdeniya-na-vulkany-kamchatki', tour('v', title)), title).toBe(true);
    }
    expect(fits('voshozhdeniya-na-vulkany-kamchatki', CULTURE)).toBe(false);
    const a = ARTICLE_TOURS['vulkany-kamchatki'];
    if ('none' in a) throw new Error('у статьи о вулканах есть туры');
    expect(tourMatchesSpec(tour('v', 'Вулкан Горелый'), a.spec)).toBe(true);
    expect(tourMatchesSpec(CULTURE, a.spec)).toBe(false);
    expect(tourMatchesSpec(tour('d', 'Дачные источники', { location_name: 'Мутновский вулкан' }), a.spec)).toBe(false);
  });

  it('купание — горячие источники, а не новогодние программы в Паратунке', () => {
    expect(fits('mozhno-li-kupatsya-na-kamchatke', tour('m', 'Малкинские дикие горячие источники'))).toBe(true);
    expect(fits('mozhno-li-kupatsya-na-kamchatke', tour('n', 'Новогодние вулканы Камчатки', { location_name: 'Паратунка' }))).toBe(false);
  });

  it('серфинг и Вилючинский водопад: поездка рядом — не тур по теме', () => {
    expect(fits('serfing-na-kamchatke', tour('h', 'Халактырский пляж'))).toBe(false);
    expect(fits('vilyuchinskij-vodopad', tour('p', 'К Гамулам на Вилючинский перевал'))).toBe(false);
  });
});

describe('рыба: тур сам называет вид', () => {
  const fish = (id: number, named_species: string[], over: Partial<FishingTour> = {}): FishingTour => ({
    id, slug: null, title: `Рыбалка ${id}`, base_price: 1, operator_name: 'К', operator_slug: 'fishingkam', operator_public: true, duration_hours: 24, named_species, ...over,
  });
  const rows = [fish(5, ['chavycha', 'nerka', 'mikizha']), fish(36, ['mikizha', 'golets'])];
  const ids = (sp: string) => fishingToursForSpecies(rows, sp).map((t) => t.id);

  it('краб, палтус, треска, навага, горбуша и кета — без туров; лосось — по видам лососей', () => {
    for (const sp of ['krab', 'paltus', 'treska', 'navaga', 'gorbuscha', 'keta']) expect(ids(sp), sp).toEqual([]);
    expect(ids('nerka')).toEqual([5]);
    expect(ids('losos')).toEqual([5]);
    expect(ids('forel')).toEqual([5, 36]);
  });

  it('форель: чужая компания в списке — имя «Камчатской рыбалки» не называется; сезоны не записаны — сроков нет', () => {
    const t = troutTours([fish(1, ['mikizha'], { title: 'Зимняя рыбалка', operator_slug: 'drugaya' })], 1, 'Порядок: первый.');
    expect(t.note).not.toContain('Камчатской рыбалки');
    expect(t.linkLabel).toBe('Рыболовные туры');
    expect(t.calendarNote).toBeNull();
    expect(t).toMatchObject({ visible: undefined, hiddenAbout: null, orderNote: 'Порядок: первый.' });
  });

  it('форель: зимой только летние туры — подпись о летних, а не о зимних', () => {
    expect(troutTours([fish(5, ['mikizha'], { season_start: '2027-06-18', season_end: '2027-07-25' })], 1, 'П.').note).toContain('летние туры на лососёвых');
  });
});
