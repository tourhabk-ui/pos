/**
 * Зимний SEO-план, шаг 3: ссылки из каталога и «Куда дальше»
 * января/Нового года на зимние страницы; убрана отсылка к «блоку выше»
 * на /gornolyzhnye-bazy-kamchatki, ссылка на тур 122 сохранена.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

import { Footer } from '@/components/layout/Footer';
import { KamchatkaGuide } from '@/components/landings/KamchatkaGuide';
import {
  catalogCompactGuideOmitPaths,
  featuredGuideLandings,
  landingBySlug,
} from '@/lib/landings/landings';
import { tourMatchesSpec, type LandingBlockTour } from '@/lib/landings/tours';

const WINTER_PATHS = [
  '/snegohodnye-tury-kamchatka',
  '/gornolyzhnye-bazy-kamchatki',
  '/novyj-god-na-kamchatke',
  '/kamchatka-v-yanvare',
] as const;

const body = (slug: string) => {
  const l = landingBySlug(slug);
  return `${l.before}\n${l.after}`;
};

const sectionAfter = (text: string, start: string, end: string) => {
  const i = text.indexOf(start);
  expect(i, `нет начала секции: ${start}`).toBeGreaterThanOrEqual(0);
  const from = i;
  const j = text.indexOf(end, from + start.length);
  expect(j, `нет конца секции: ${end}`).toBeGreaterThan(from);
  return text.slice(from, j);
};

const tour122: LandingBlockTour = {
  id: '122',
  slug: 'lagexp-kamchatka-na-maksimum-zimnij-marshrut',
  title: 'Камчатка на максимум: зимний маршрут',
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
};

describe('каталог: зимние ссылки в тексте хаба', () => {
  const catalog = () => body('kakie-tury-vybrat-na-kamchatke');

  it('в FAQ «Какие туры есть зимой?» есть ссылки на четыре зимние страницы', () => {
    const faq = sectionAfter(catalog(), '**Какие туры есть зимой?**', '**Можно ли поехать без физической подготовки?**');
    for (const href of WINTER_PATHS) {
      expect(faq, href).toContain(`](${href})`);
    }
  });

  it('в абзаце «Декабрь — март» есть те же четыре адреса', () => {
    const para = sectionAfter(catalog(), '- **Декабрь — март.**', '\n- **Межсезонье.**');
    for (const href of WINTER_PATHS) {
      expect(para, href).toContain(`](${href})`);
    }
  });

  it('в «Куда дальше» каталога добавлены Новый год и январь; прежние пункты на месте', () => {
    const kuda = sectionAfter(catalog(), '## Куда дальше на Ведаре', '## Источники');
    expect(kuda).toContain('[Новый год на Камчатке 2026/27](/novyj-god-na-kamchatke)');
    expect(kuda).toContain('[Камчатка в январе](/kamchatka-v-yanvare)');
    expect(kuda).toContain('[Каталог туров](/catalog)');
    expect(kuda).toContain('[Готовые планы поездок](/plans)');
    expect(kuda).toContain('[Первая поездка на Камчатку](/plans/pervaya-poezdka-na-kamchatku)');
    expect(kuda).toContain('[Когда ехать на Камчатку](/kogda-ehat-na-kamchatku)');
    expect(kuda).toContain('[Где забронировать тур](/bronirovanie-turov-kamchatka)');
  });

  it('title, description и H1 каталожного хаба не менялись', () => {
    const l = landingBySlug('kakie-tury-vybrat-na-kamchatke');
    expect(l.path).toBe('/catalog');
    expect(l.title).toBe('Какие туры выбрать на Камчатке: по типу, сезону и нагрузке');
    expect(l.description).toBe(
      'Какой тур выбрать на Камчатке: виды туров и их сезоны, что подходит новичку и подготовленному, день или неделя, что проверить в карточке и как устроен порядок.',
    );
    expect(l.h1).toBe('Какие туры выбрать на Камчатке: по типу, сезону и нагрузке');
  });
});

describe('«Куда дальше» января и Нового года', () => {
  it('у января в блоке есть Новый год и горнолыжные базы', () => {
    const kuda = sectionAfter(body('kamchatka-v-yanvare'), '## Куда дальше на Ведаре', '## Источники');
    expect(kuda).toContain('[Новый год на Камчатке 2026/27](/novyj-god-na-kamchatke)');
    expect(kuda).toContain('[Горнолыжные базы Камчатки](/gornolyzhnye-bazy-kamchatki)');
  });

  it('у новогодней страницы в блоке есть январь и горнолыжные базы', () => {
    const kuda = sectionAfter(body('novyj-god-na-kamchatke'), '## Куда дальше на Ведаре', '## Источники');
    expect(kuda).toContain('[Камчатка в январе](/kamchatka-v-yanvare)');
    expect(kuda).toContain('[Горнолыжные базы Камчатки](/gornolyzhnye-bazy-kamchatki)');
  });

  it('декабрьский «Куда дальше» не тронут', () => {
    const kuda = sectionAfter(body('kamchatka-v-dekabre'), '## Куда дальше на Ведаре', '## Источники');
    expect(kuda).not.toContain('/novyj-god-na-kamchatke');
    expect(kuda).not.toContain('/gornolyzhnye-bazy-kamchatki');
    expect(kuda).toContain('[Снегоходные туры](/snegohodnye-tury-kamchatka)');
  });

  it('title, description и H1 января не менялись; у Нового года H1 прежний', () => {
    const jan = landingBySlug('kamchatka-v-yanvare');
    expect(jan.title).toBe('Камчатка в январе: погода, снегоходы, рыбалка и туры');
    expect(jan.description).toBe(
      'Камчатка в январе: температура по месяцам в Петропавловске и Эссо, снегоходы, собачьи упряжки, подлёдная рыбалка, горные лыжи, события и подходящие туры.',
    );
    expect(jan.h1).toBe('Камчатка в январе: погода, что открыто и какие туры подходят');

    // 12.12: title и description Нового года осознанно изменены (цена в сниппете, владелец одобрил) — tests/unit/seo-seasonal-1212.test.tsx.
    const ny = landingBySlug('novyj-god-na-kamchatke');
    expect(ny.title).toBe('Новый год на Камчатке 2026/27: туры от 75 000 ₽, даты');
    expect(ny.description).toBe(
      'Новый год на Камчатке 2026/27: 4 тура на 4–7 дней с жильём в Паратунке, 75 000–135 000 ₽ за человека. Каникулы с 31 декабря по 10 января, погода и что учесть.',
    );
    expect(ny.h1).toBe('Новый год на Камчатке 2026/27: туры, даты и праздники');
  });
});

describe('горнолыжные базы: без отсылки к «блоку выше»', () => {
  it('ссылка на тур 122 в «Что ещё делать зимой» сохранена, фразы «сезон и цены в блоке выше» нет', () => {
    const after = landingBySlug('gornolyzhnye-bazy-kamchatki').after;
    const section = sectionAfter(after, '## Что ещё делать зимой', '## Частые вопросы');
    expect(section).toContain(
      '[«Камчатка на максимум: зимний маршрут»](/catalog/tours/lagexp-kamchatka-na-maksimum-zimnij-marshrut)',
    );
    expect(section).not.toMatch(/сезон и цены в блоке выше/);
    expect(section).not.toMatch(/блоке выше/);
  });

  it('тур 122 по-прежнему не попадает в блок туров страницы баз — отсылка к блоку была бы ложной', () => {
    const spec = landingBySlug('gornolyzhnye-bazy-kamchatki').tours;
    expect(tourMatchesSpec(tour122, spec)).toBe(false);
  });

  it('title, description и H1 страницы баз не менялись', () => {
    const l = landingBySlug('gornolyzhnye-bazy-kamchatki');
    expect(l.title).toBe('Горные лыжи на Камчатке: Морозная, Красная сопка, Эдельвейс');
    expect(l.description).toBe(
      'Горнолыжные базы Камчатки: «Морозная» у Елизово, «Красная сопка», «Эдельвейс» и «Кирпичики» в Петропавловске — трассы, перепад, подъёмники, часы работы и сезон.',
    );
    expect(l.h1).toBe('Горнолыжные базы Камчатки: Морозная, Красная сопка и Эдельвейс');
  });
});

describe('компактный гид подвала каталога', () => {
  it('из короткого списка каталога убирает зимние пути, уже стоящие в тексте хаба', () => {
    const omit = catalogCompactGuideOmitPaths();
    expect(omit).toEqual([
      '/novyj-god-na-kamchatke',
      '/gornolyzhnye-bazy-kamchatki',
      '/kamchatka-v-yanvare',
      '/snegohodnye-tury-kamchatka',
    ]);
  });

  it('после пропуска зимних ссылок «Паратунка» и «Морские прогулки» снова в первой пятнадцати', () => {
    const all = featuredGuideLandings().map((l) => l.path);
    expect(all.slice(0, 15)).not.toContain('/places/paratunskaya-zona-otdyha');
    expect(all.slice(0, 15)).not.toContain('/morskie-progulki-kamchatka');
    expect(all).toContain('/places/paratunskaya-zona-otdyha');
    expect(all).toContain('/morskie-progulki-kamchatka');

    const omit = new Set(catalogCompactGuideOmitPaths());
    const catalog = all.filter((path) => !omit.has(path));
    expect(catalog.slice(0, 15)).toContain('/places/paratunskaya-zona-otdyha');
    expect(catalog.slice(0, 15)).toContain('/morskie-progulki-kamchatka');
    expect(catalog).not.toContain('/novyj-god-na-kamchatke');
    expect(catalog).not.toContain('/gornolyzhnye-bazy-kamchatki');
  });

  it('компактный гид каталога рендерит Паратунку и морские прогулки и не дублирует Новый год и базы; обычный подвал не меняется', () => {
    const omit = catalogCompactGuideOmitPaths();
    const catalog = renderToStaticMarkup(<KamchatkaGuide variant="compact" omitPaths={omit} />);
    expect(catalog).toContain('href="/places/paratunskaya-zona-otdyha"');
    expect(catalog).toContain('href="/morskie-progulki-kamchatka"');
    expect(catalog).not.toContain('href="/novyj-god-na-kamchatke"');
    expect(catalog).not.toContain('href="/gornolyzhnye-bazy-kamchatki"');

    const footer = renderToStaticMarkup(<Footer />);
    expect(footer).toContain('href="/novyj-god-na-kamchatke"');
    expect(footer).toContain('href="/gornolyzhnye-bazy-kamchatki"');
    expect(footer).toContain('href="/places/paratunskaya-zona-otdyha"');
    expect(footer).toContain('href="/morskie-progulki-kamchatka"');
  });
});
