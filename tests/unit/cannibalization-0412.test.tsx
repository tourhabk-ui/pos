/**
 * Каннибализация, срез 04.12.2026 (Сыщик; GSC 4.11–1.12, отчёт
 * seo/cannibalization-2026-12-04). Только title, meta description и ссылки
 * «Подробнее» из LANDING_CROSS_LINKS; 301, новые адреса, H1, canonical и
 * правила каталога не затронуты. Начикинские источники не меняются.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { render, screen, cleanup } from '@testing-library/react';
import { ROUTE_SEARCH_META, routeSearchMeta } from '@/lib/seo/route-search-meta';
import { PLACE_SEARCH_META, placeSearchMeta } from '@/lib/seo/place-search-meta';
import { LANDING_CROSS_LINKS } from '@/lib/landings/landings';
import { LandingCrossLink } from '@/components/landings/LandingCrossLink';
import { BRAND_SUFFIX, ROUTE_TITLE_TAILS, TITLE_LIMIT, fitTitleRequired } from '@/lib/seo/title-fit';

afterEach(cleanup);

const NO_PRICE_YEAR = /₽|руб|\b20\d\d\b/;

function checkSnippet(title: string, description: string) {
  expect((title + BRAND_SUFFIX).length).toBeLessThanOrEqual(61);
  expect(description.length).toBeGreaterThanOrEqual(70);
  expect(description.length).toBeLessThanOrEqual(160);
  expect(`${title}\n${description}`).not.toMatch(NO_PRICE_YEAR);
  expect(`${title}\n${description}`).not.toMatch(/лучшие/i);
}

const ROUTES = [
  'vulkan-kamen-marshrut',
  'visitkamchatka-kanyon-opasnyi',
  'vulkan-kozelskiy-a5161175',
  'visitkamchatka-kozel-volcano-summer',
] as const;

describe('маршруты: title с «маршрут», description по фактам карточки', () => {
  it.each(ROUTES)('%s: укладывается в пределы и называет маршрут', (slug) => {
    const m = routeSearchMeta(slug)!;
    expect(m).not.toBeNull();
    if (slug === 'vulkan-kamen-marshrut') {
      // Title по слову владельца 04.12: с « | Ведар» 63 знака, в пределе TITLE_LIMIT (65).
      expect((m.title + BRAND_SUFFIX).length).toBeLessThanOrEqual(TITLE_LIMIT);
      expect(m.description.length).toBeGreaterThanOrEqual(70);
      expect(m.description.length).toBeLessThanOrEqual(160);
      expect(`${m.title}\n${m.description}`).not.toMatch(NO_PRICE_YEAR);
      expect(`${m.title}\n${m.description}`).not.toMatch(/лучшие/i);
    } else {
      checkSnippet(m.title, m.description);
    }
    expect(m.title.toLowerCase()).toContain('маршрут');
  });

  it('Камень: title со сложностью; в description — оговорка про линию', () => {
    const m = ROUTE_SEARCH_META['vulkan-kamen-marshrut'];
    expect(m.title).toBe('Вулкан Камень: маршрут 45,2 км, сложность экстремальная');
    expect((m.title + BRAND_SUFFIX).length).toBe(63);
    expect((m.title + BRAND_SUFFIX).length).toBeLessThanOrEqual(TITLE_LIMIT);
    expect(m.description).toMatch(/^Один маршрут к вулкану Камень, 45,2 км/);
    expect(m.description).toContain('27 км');
    expect(m.description).toMatch(/сложность экстремальная/);
    expect(m.description).toMatch(/не подтверждена/);
  });

  it('Каньон Опасный: маршрут отсылает к карточке места и не называет водопад своим', () => {
    const m = ROUTE_SEARCH_META['visitkamchatka-kanyon-opasnyi'];
    expect(m.title).toBe('Каньон Опасный: маршрут 13,5 км, 4 ч');
    expect(m.description).toMatch(/карточке места/);
    expect(m.description).not.toMatch(/водопад/i);
  });

  it('Козельский: «подъём» — маршрут 3,3 км, «подножье» — маршрут 80 км и не вершина', () => {
    const up = ROUTE_SEARCH_META['vulkan-kozelskiy-a5161175'];
    const foot = ROUTE_SEARCH_META['visitkamchatka-kozel-volcano-summer'];
    expect(up.title).toMatch(/^Подъём на Козельский вулкан/);
    expect(up.description).toContain('3,3 км');
    expect(foot.title).toMatch(/подножью, не на вершину/);
    expect(foot.description).toContain('80 км');
    expect(foot.description).toMatch(/подъём — отдельный маршрут, 3,3 км/);
    expect(up.title).not.toBe(foot.title);
  });
});

describe('места: Каньон Опасный, Козельский и Икар', () => {
  it.each(['kanon-opasnyj', 'kozelskij', 'ozero-ikar'])('%s: пределы сниппета', (slug) => {
    const m = placeSearchMeta(slug)!;
    expect(m).not.toBeNull();
    checkSnippet(m.title, m.description);
  });

  it('Каньон Опасный: карточка отвечает «где находится», водопад — отдельное место', () => {
    const m = PLACE_SEARCH_META['kanon-opasnyj'];
    expect(m.title).toBe('Каньон Опасный: где находится, как добраться');
    expect(m.description).toContain('74 км по прямой');
    expect(m.description).toMatch(/Водопад Опасный \(Мутновский\) — отдельное место/);
    expect(m.leadAnswer).toBeUndefined();
    expect(m.mapNote).toBeUndefined();
  });

  it('Козельский: title прежний, в description — какой маршрут подъём', () => {
    const m = PLACE_SEARCH_META.kozelskij;
    expect(m.title).toBe('Козельский вулкан: 29 км от Петропавловска');
    expect(m.description).toMatch(/Подъём — маршрут 3,3 км, сложный/);
    expect(m.description).not.toMatch(/Два маршрута/);
  });

  it('Икар: title отвечает «где находится», description — факты карточки, без «закрыт»', () => {
    const m = PLACE_SEARCH_META['ozero-ikar'];
    expect(m.title).toBe('Озеро Икар: где находится, как добраться');
    expect((m.title + BRAND_SUFFIX).length).toBeLessThanOrEqual(61);
    expect(m.description).toBe(
      'Озеро в 318 км по прямой к северу от Петропавловска. Через место проходит маршрут каталога 7,7 км, лёгкий. Посещение — по разрешению дирекции парка.',
    );
    expect(m.description.length).toBe(148);
    expect(`${m.title}\n${m.description}`).not.toMatch(/закрыт/i);
    expect(m.leadAnswer).toBeUndefined();
    expect(m.mapNote).toBeUndefined();
  });
});

describe('ссылки «Подробнее» (LANDING_CROSS_LINKS)', () => {
  const EXPECTED: Array<[string, string]> = [
    ['/routes/vulkan-kamen-marshrut', '/voshozhdeniya-na-vulkany-kamchatki'],
    ['/routes/visitkamchatka-kanyon-opasnyi', '/places/kanon-opasnyj'],
    ['/places/kanon-opasnyj', '/routes/visitkamchatka-kanyon-opasnyi'],
    ['/places/kozelskij', '/routes/vulkan-kozelskiy-a5161175'],
    ['/routes/vulkan-kozelskiy-a5161175', '/places/kozelskij'],
    ['/routes/visitkamchatka-kozel-volcano-summer', '/routes/vulkan-kozelskiy-a5161175'],
    ['/places/ozero-ikar', '/routes/ozero-ikar-2'],
    ['/routes/ozero-ikar-2', '/places/ozero-ikar'],
    ['/places/vid-na-ozero-ikar', '/places/ozero-ikar'],
  ];

  it.each(EXPECTED)('%s → %s', (from, to) => {
    expect(LANDING_CROSS_LINKS[from]?.href).toBe(to);
    expect(to).not.toBe(from);
    render(<LandingCrossLink path={from} />);
    expect(screen.getByRole('link').getAttribute('href')).toBe(to);
    expect(screen.getByRole('link').textContent!.length).toBeGreaterThan(10);
  });

  it('водопад Опасный и Начикинские источники не тронуты', () => {
    for (const k of Object.keys(LANDING_CROSS_LINKS)) {
      expect(k).not.toMatch(/vodopad-opasnyj/);
      expect(k).not.toMatch(/nachikin/);
    }
    for (const k of Object.keys(ROUTE_SEARCH_META)) expect(k).not.toMatch(/vodopad-opasnyj|nachikin/);
    for (const k of Object.keys(PLACE_SEARCH_META)) expect(k).not.toMatch(/vodopad-opasnyj|nachikin/);
  });

  it('301 и новых адресов нет: next.config.js не упоминает эти страницы', () => {
    const cfg = readFileSync('next.config.js', 'utf8');
    for (const s of ['vulkan-kamen-marshrut', 'visitkamchatka-kanyon-opasnyi', 'kanon-opasnyj', 'vulkan-kozelskiy-a5161175', 'visitkamchatka-kozel-volcano-summer', 'ozero-ikar', 'ozero-ikar-2', 'vid-na-ozero-ikar']) {
      expect(cfg).not.toContain(s);
    }
  });

  it('Икар: подписи, href и aria блока «Подробнее»', () => {
    const cases: Array<[string, string, string]> = [
      ['/places/ozero-ikar', '/routes/ozero-ikar-2', 'Маршрут к озеру Икар: 7,7 км, лёгкий'],
      ['/routes/ozero-ikar-2', '/places/ozero-ikar', 'Озеро Икар: где находится и что рядом'],
      ['/places/vid-na-ozero-ikar', '/places/ozero-ikar', 'Само озеро Икар: где находится и что рядом'],
    ];
    for (const [from, href, label] of cases) {
      const { unmount } = render(<LandingCrossLink path={from} />);
      const nav = screen.getByRole('navigation', { name: 'Подробнее по теме' });
      expect(nav).toBeTruthy();
      const link = screen.getByRole('link', { name: label });
      expect(link.getAttribute('href')).toBe(href);
      expect(link.textContent).toBe(label);
      expect(`${label}`).not.toMatch(/закрыт/i);
      unmount();
    }
  });
});

describe('пары «место / маршрут»: общий шаблон уже ставит «маршрут» в title', () => {
  it('fitTitleRequired даёт хвост «маршрут» и для длинного имени', () => {
    for (const name of ['Озеро Икар', 'Верхне-Паратунские термальные источники', 'Природный парк «Налычево», «Вилючинский», «Южно-Камчатский»']) {
      expect(fitTitleRequired(name, ROUTE_TITLE_TAILS)).toMatch(/— маршрут/);
    }
  });
});
