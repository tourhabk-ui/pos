/**
 * Сниппеты 30.11 (Сыщик, план 6 запросов; PR1 — только title и meta
 * description, H1, canonical, sitemap и блоки страниц не трогаем).
 * Запросы: «когда ехать на Камчатку», «долина гейзеров», «медведи камчатки»,
 * «рыбалка на камчатке», «туры на камчатку», «лучшие маршруты к вулканам».
 * Правила: title с брендом ≤ 61, description ≤ 160, без цен и годов,
 * «лучшие» — только с критерием.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { landingBySlug } from '@/lib/landings/landings';
import { PLACE_SEARCH_META } from '@/lib/seo/place-search-meta';
import { FISH_PAGE_DESCRIPTION, FISH_PAGE_H1 } from '@/lib/seo/fish-page';
import { BRAND_SUFFIX } from '@/lib/seo/title-fit';

const NO_PRICE_YEAR = /₽|руб|\b20\d\d\b/;

function checkSnippet(title: string, description: string) {
  expect((title + BRAND_SUFFIX).length).toBeLessThanOrEqual(61);
  expect(description.length).toBeGreaterThanOrEqual(70);
  expect(description.length).toBeLessThanOrEqual(160);
  expect(`${title}\n${description}`).not.toMatch(NO_PRICE_YEAR);
  expect(`${title}\n${description}`).not.toMatch(/лучшие/i);
}

describe('посадочные lib/landings: прямой ответ в начале description', () => {
  it('«Когда ехать»: июль–сентябрь первым, title прежний', () => {
    const l = landingBySlug('kogda-ehat-na-kamchatku');
    expect(l.title).toBe('Когда ехать на Камчатку: лучшее время по месяцам и целям');
    expect(l.description).toMatch(/^Для первой поездки на Камчатку — июль–сентябрь/);
    expect(l.description.length).toBeLessThanOrEqual(160);
    expect(l.description).not.toMatch(NO_PRICE_YEAR);
  });
  it('«Долина гейзеров»: «Камчатки» и «сколько стоит» в title (#4589), факты заповедника в description; H1 прежний', () => {
    const l = landingBySlug('dolina-gejzerov-kak-popast');
    expect(l.path).toBe('/dolina-gejzerov-ekskursiya');
    expect(l.title).toBe('Долина гейзеров Камчатки: как попасть и сколько стоит');
    expect(l.description).toMatch(/Кроноцком заповеднике, около 60 гейзеров/);
    expect(l.description).toMatch(/только вертолётом/);
    expect(l.h1).toBe('Долина гейзеров: как попасть, когда ехать и как проходит экскурсия');
    checkSnippet(l.title, l.description);
  });
  it('«Медведи Камчатки»: безопасность первой (#4589), место и сезон рядом', () => {
    const l = landingBySlug('medvedi-kamchatki');
    expect(l.title).toBe('Медведи Камчатки: безопасность, где и когда смотреть');
    expect(l.description).toMatch(/^Где увидеть медведей на Камчатке: Курильское озеро с июля по сентябрь/);
    expect(l.description).toMatch(/дистанция не меньше 20 м/);
    checkSnippet(l.title, l.description);
  });
});

describe('/places/dolina-gejzerov: не «гейзер», а долина', () => {
  it('точечный сниппет вместо шаблона с типом «гейзер»', () => {
    const m = PLACE_SEARCH_META['dolina-gejzerov']!;
    expect(m.title).toBe('Долина гейзеров в Кроноцком заповеднике');
    expect(m.description).toMatch(/^Каньон реки Гейзерной/);
    expect(m.description).not.toMatch(/гейзер на Камчатке/);
    expect(m.leadAnswer).toBeUndefined();
    expect(m.mapNote).toBeUndefined();
    checkSnippet(m.title, m.description);
  });
});

describe('/fish: запрос первым, «царь лососей» в конце', () => {
  it('description начинается с «Рыбалка на Камчатке», H1 прежний', () => {
    expect(FISH_PAGE_DESCRIPTION).toMatch(/^Какая рыба водится на Камчатке/);
    expect(FISH_PAGE_DESCRIPTION).toMatch(/15 видов/);
    expect(FISH_PAGE_H1).toBe('Рыба Камчатки: названия, виды и рыбалка');
  });
});

describe('/catalog и /routes', () => {
  it('/catalog: title без годов и цен', () => {
    const src = readFileSync('app/catalog/(list)/page.tsx', 'utf8');
    expect(src).toContain("const CATALOG_TITLE = 'Туры на Камчатку от местных операторов: даты и заявка';");
    expect(src).not.toMatch(/Туры на Камчатку \$\{years\}/);
  });
  // 01.01.2027: по GSC основной запрос шире маршрутов для новичков — весь каталог вулканов.
  it('/routes: весь каталог вулканов без слова «лучшие»', () => {
    const src = readFileSync('app/routes/(list)/page.tsx', 'utf8');
    const meta = src.slice(src.indexOf('const BASE_METADATA'), src.indexOf('interface PageProps'));
    expect(meta).toMatch(/title: 'Маршруты к вулканам Камчатки — длина и сложность'/);
    expect(meta).not.toMatch(/лучш/i);
    expect(meta).not.toMatch(NO_PRICE_YEAR);
  });
});
