/**
 * Сниппеты GSC 18–26.11, четыре страницы 30.11: менять только title
 * и meta description (og/twitter из тех же полей). H1 и текст страниц
 * не трогаем.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { landingBySlug } from '@/lib/landings/landings';
import { PLACE_SEARCH_META } from '@/lib/seo/place-search-meta';
import { ROUTE_SEARCH_META } from '@/lib/seo/route-search-meta';
import { COLLECTION_SEARCH_META } from '@/lib/seo/collection-search-meta';
import { BRAND_SUFFIX } from '@/lib/seo/title-fit';

const BRAND = BRAND_SUFFIX;

function withinLimits(title: string, description: string, id: string) {
  expect((title + BRAND).length, id).toBeLessThanOrEqual(60);
  expect(description.length, id).toBeLessThanOrEqual(160);
  for (const s of [title, description]) {
    expect(s, id).not.toMatch(/₽|руб/);
    expect(s, id).not.toMatch(/лучшие/);
    expect(s, id).not.toMatch(/2027/);
  }
}

describe('Ключевская сопка: title без года, без кода KVERT в description', () => {
  const l = landingBySlug('klyuchevskaya-sopka-izverzhenie');
  it('title и description в лимите, факты со страницы, H1 прежний', () => {
    expect(l.title).toBe('Ключевская сопка: извержение и можно ли ехать');
    expect(l.title).not.toMatch(/2026|2027/);
    expect(l.description).toBe(
      'Ключевская сопка: вершинное извержение 15–30 августа 2026 года по данным KVERT. Можно ли ехать и приближаться к вулкану — сверяйте сводки KVERT и парка.',
    );
    expect(l.description).toMatch(/15–30 августа 2026 года/);
    expect(l.description).toMatch(/можно ли ехать/i);
    expect(l.description).not.toMatch(/20\.11|19\.11|зелён|оранж|жёлт/);
    withinLimits(l.title, l.description, l.slug);
    expect(l.h1).toBe('Ключевская сопка: извержение и можно ли ехать');
    expect(l.before).toMatch(/стратовулкан высотой 4750 м/);
    expect(l.before).toMatch(/код вулкана был зелёным/);
  });
});

describe('маршрут Паратунка: честный сниппет трека, не курорт', () => {
  const m = ROUTE_SEARCH_META.paratunka;
  it('59 км, линия не подтверждена, подъезд 47 км; без набора и «экстремальн»', () => {
    expect(m.title).toBe('Паратунка: трек 59 км, линия не подтверждена');
    expect(m.description).toBe(
      'Маршрут 59 км с именем курортной зоны Паратунка. Линия пришла импортом, на месте не подтверждена. В длину входит подъезд: дальний конец — в 47 км от места.',
    );
    expect(m.description).toMatch(/импорт/);
    expect(m.description).toMatch(/не подтверждена/);
    expect(m.description).toMatch(/47 км/);
    expect(`${m.title} ${m.description}`).not.toMatch(/1498|экстрем|лучш/i);
    withinLimits(m.title, m.description, 'paratunka');
  });

  it('карточка маршрута по-прежнему берёт точечный сниппет, если он есть', () => {
    const src = readFileSync('app/routes/[id]/page.tsx', 'utf8');
    expect(src).toMatch(/routeSearchMeta\(route\.slug\)/);
    expect(src).toMatch(/search\?\.title \?\? fitTitleRequired/);
    expect(src).toMatch(/search\?\.description \?\? \(routeDescription\(/);
  });
});

describe('Ука: щитовой вулкан, высота только из GVP', () => {
  const m = PLACE_SEARCH_META.uka;
  it('без шаблона «как добраться», высота 1607 м, не 1643', () => {
    expect(m.title).toBe('Ука — щитовой вулкан на севере Камчатки');
    expect(m.title).not.toMatch(/как добраться/i);
    expect(m.description).toBe(
      'Щитовой вулкан на севере Срединного хребта, к востоку от Алнгея, в 536 км по прямой к северу от Петропавловска. Высота по каталогу GVP — 1607 м.',
    );
    expect(m.description).toMatch(/щитовой/i);
    expect(m.description).toMatch(/Алнгея/);
    expect(m.description).toMatch(/536 км по прямой к северу/);
    expect(m.description).toMatch(/1607 м/);
    expect(m.description).not.toMatch(/1643/);
    expect(m).not.toHaveProperty('leadAnswer');
    expect(m).not.toHaveProperty('mapNote');
    withinLimits(m.title, m.description, 'uka');
  });
});

describe('подборка озёр: Кроноцкое и Курильское в сниппете, H1 из записи', () => {
  const m = COLLECTION_SEARCH_META['ozera-kamchatki'];
  it('title называет озёра, description с площадью Кроноцкого, без «лучшие»', () => {
    expect(m.title).toBe('Озёра Камчатки: Кроноцкое и Курильское');
    expect(m.description).toBe(
      'Кроноцкое — крупнейшее пресное озеро Камчатки, около 245 км²; Курильское — второе, с нерестом лосося. Координаты и подходы к озёрам подборки.',
    );
    expect(m.description).toMatch(/245 км²/);
    expect(m.description).toMatch(/нерестом лосося/);
    withinLimits(m.title, m.description, 'ozera-kamchatki');
  });

  it('generateMetadata берёт точечный сниппет, H1 по-прежнему из заголовка записи', () => {
    const src = readFileSync('app/collections/[slug]/page.tsx', 'utf8');
    expect(src).toMatch(/collectionSearchMeta\(slug\)/);
    expect(src).toMatch(/search\?\.title \?\? fitTitle/);
    expect(src).toMatch(/search\?\.description \?\? \(metaDescription/);
    expect(src).toMatch(/twitter: \{ card: 'summary_large_image', title, description \}/);
    const client = readFileSync('app/collections/[slug]/_CollectionDetailClient.tsx', 'utf8');
    expect(client).toMatch(/collectionHeading\(/);
    expect(src).not.toMatch(/collectionHeading/);
  });
});
