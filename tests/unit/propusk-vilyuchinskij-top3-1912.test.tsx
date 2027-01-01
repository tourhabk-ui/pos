import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { landingBySlug, LANDING_CROSS_LINKS, LANDING_CROSS_LINKS_EXTRA } from '@/lib/landings/landings';
import { landingDesign } from '@/lib/landings/design';
import { landingBreadcrumbJsonLd, landingItemListJsonLd } from '@/components/landings/LandingPage';
import { LandingTours } from '@/components/landings/LandingContent';
import { isPropuskHeliTour, selectPropuskVilyuchinskijTours, type LandingBlockTour } from '@/lib/landings/tours';
import { buildPropuskStatus, propuskHowToJsonLd } from '@/lib/landings/propusk-status';
import { PropuskAccessTable, PropuskFactChips, PropuskLiveStatus } from '@/components/landings/PropuskHeroBlocks';
import { PermitGuideView } from '@/components/seo/PermitGuide';
import { landingJsonLd } from '@/components/landings/LandingContent';

const SLUG = 'propusk-ustoj-m-vilyuchinskij-pereval';

function makeTour(overrides: Partial<LandingBlockTour> & { id: string; title: string }): LandingBlockTour {
  return {
    slug: overrides.slug ?? overrides.id,
    description: null,
    base_price: 15000,
    duration_hours: 10,
    duration_days: 1,
    season_start: 6,
    season_end: 10,
    season_text: 'июнь–октябрь',
    difficulty: 'medium',
    cover: null,
    operator_id: 'op-1',
    operator_name: 'Лагуна Экспедиции',
    operator_slug: 'lagexp',
    operator_public: true,
    next_open_date: null,
    open_dates_count: 0,
    any_day_open: true,
    ...overrides,
  };
}

describe('Топ-3 SEO + GEO + UX: /propusk-ustoj-m-vilyuchinskij-pereval (19.12.2026)', () => {
  it('метаданные, дата, itemListOffers и крошки настроены по ТЗ', () => {
    const l = landingBySlug(SLUG);
    expect(l.title).toBe('Пропуск «Устой-М» на Вилючинский перевал 2026–2027: как оформить');
    expect(l.description).toBe(
      'Пропуск «Устой-М» от Термального к Вилючинскому перевалу: бланки (расписка 2026, регламент, обязательство), почта Propusk@ustoy-m.ru, окна проезда, разрешение парка.',
    );
    expect(l.date).toBe('2026-12-26');
    const d = landingDesign(SLUG);
    expect(d.itemListOffers).toBe(true);
    expect(d.breadcrumbParent).toEqual({
      name: 'Вилючинский перевал',
      path: '/places/vilyuchinskij-pereval',
    });
  });

  it('BreadcrumbList содержит 3 уровня с /places/vilyuchinskij-pereval', () => {
    const l = landingBySlug(SLUG);
    const bc = landingBreadcrumbJsonLd(l) as { itemListElement: Array<{ position: number; name: string; item: string }> };
    expect(bc.itemListElement).toHaveLength(3);
    expect(bc.itemListElement[1]).toMatchObject({
      position: 2,
      name: 'Вилючинский перевал',
      item: expect.stringMatching(/\/places\/vilyuchinskij-pereval$/),
    });
    expect(bc.itemListElement[2].position).toBe(3);
  });

  it('HowTo JSON-LD содержит 4 подтверждённых шага оформления', () => {
    const howTo = propuskHowToJsonLd() as { '@type': string; step: Array<{ position: number; name: string; text: string }> };
    expect(howTo['@type']).toBe('HowTo');
    expect(howTo.step).toHaveLength(4);
    expect(howTo.step[0].text).toContain('Расписка 2026');
    expect(howTo.step[2].text).toContain('Propusk@ustoy-m.ru');
    expect(howTo.step[3].text).toContain('+7 (4152) 305-307');
  });

  it('ItemList JSON-LD выводит TouristTrip + Offer с реальными ценами из БД', () => {
    const l = landingBySlug(SLUG);
    const tours = selectPropuskVilyuchinskijTours([
      makeTour({ id: 't2', slug: 'mestechko-oblet-vilyuchinskiy-mutnovskiy-gorelyy', title: 'Облёт вулканов Вилючинский, Мутновский, Горелый', base_price: 75000 }),
      makeTour({ id: 't1', slug: 'lagexp-k-gamulam-na-vilyuchinskij-pereval', title: 'К гамулам на Вилючинский перевал', base_price: 16000 }),
    ]);
    expect(tours[0].slug).toBe('lagexp-k-gamulam-na-vilyuchinskij-pereval');
    const itemList = landingItemListJsonLd(l, tours) as { itemListElement: Array<{ item: Record<string, unknown> }> };
    expect(itemList.itemListElement).toHaveLength(2);
    expect(itemList.itemListElement[0].item['@type']).toBe('TouristTrip');
    expect(itemList.itemListElement[0].item.offers).toMatchObject({
      '@type': 'Offer',
      price: '16000',
      priceCurrency: 'RUB',
    });
  });

  it('FAQPage JSON-LD содержит 7 вопросов, включая зимний режим и срок подачи документов', () => {
    const l = landingBySlug(SLUG);
    const graph = (landingJsonLd(l) as { '@graph': Array<Record<string, unknown>> })['@graph'];
    const faq = graph.find((n) => n['@type'] === 'FAQPage') as { mainEntity: Array<{ name: string; acceptedAnswer: { text: string } }> };
    expect(faq.mainEntity).toHaveLength(7);
    const winterQ = faq.mainEntity.find((q) => /зимой/i.test(q.name));
    const daysQ = faq.mainEntity.find((q) => /сколько дней/i.test(q.name));
    expect(winterQ?.acceptedAnswer.text).toContain('+7 (4152) 305-307');
    expect(daysQ?.acceptedAnswer.text).toMatch(/подавайте заранее/i);
    expect(daysQ?.acceptedAnswer.text).toContain('+7 (4152) 305-307');
  });

  it('PropuskLiveStatus, PropuskFactChips и PropuskAccessTable рендерятся корректно', () => {
    const status = buildPropuskStatus({ weather: null, safety: null, closure: null });
    expect(status.dateModified).toContain('2026-12-26');
    expect(status.parkSafety.tone).not.toBe('danger');

    const { container } = render(
      <>
        <PropuskLiveStatus status={status} />
        <PropuskFactChips />
        <PropuskAccessTable />
      </>,
    );

    expect(container.querySelector('[data-propusk-live-status]')).not.toBeNull();
    expect(container.querySelector('a[href="/svodka"]')).not.toBeNull();
    expect(container.querySelector('a[href="/weather/mutnovsky"]')).not.toBeNull();

    const mailto = container.querySelector('a[href="mailto:Propusk@ustoy-m.ru"]');
    expect(mailto).not.toBeNull();
    expect(mailto?.className).toContain('break-all');

    const tel = container.querySelector('a[href="tel:+74152305307"]');
    expect(tel).not.toBeNull();

    const table = container.querySelector('table');
    expect(table).not.toBeNull();
    expect(table?.querySelectorAll('tbody tr')).toHaveLength(4);
    expect(table?.querySelector('th.sticky')).not.toBeNull();
    expect(screen.getByText(/Кроноцкому заповеднику/i)).toBeTruthy();
    expect(screen.getByText(/Расписка 2026/)).toBeTruthy();
  });

  it('зимой страница говорит о зиме, а не о июле: строго по пропускам, без устаревших дат, лавинная опасность', () => {
    // 26.12 пост в канале пересказал страницу и звал на перевал «с 15 июля» (слово владельца).
    const l = landingBySlug(SLUG);
    const { container } = render(
      <>
        <PropuskLiveStatus status={buildPropuskStatus({ weather: null, safety: null, closure: null })} />
        <PropuskFactChips />
        <PropuskAccessTable />
      </>,
    );
    const body = l.before.split('## Источники')[0]!;
    for (const text of [container.textContent ?? '', body]) {
      expect(text).not.toMatch(/июл|15\.07|05\.07/i);
      // 26.12 владелец: «вычистить все старые летние, осенние и 2023 даты» — сводки 20.11 на странице больше нет.
      expect(text).not.toMatch(/20\.11|02\.11\.2026|19\.12\.2026|2023|осенн/i);
      expect(text).toContain('строго по пропускам');
    }
    expect(body).toContain('в блоке статуса в начале этой страницы');
    expect(body).toContain('лавинная опасность');
  });

  it('LandingTours ставит наземный тур первым и подписывает вертолётные облёты', () => {
    const l = landingBySlug(SLUG);
    const tours = selectPropuskVilyuchinskijTours([
      makeTour({ id: 't2', slug: 'lagexp-obljot-vulkanov-vilyuchinskij-mutnovskij-i-gorelyj-vertoljotnaya-ekskursiya', title: 'Облёт вулканов Вилючинский, Мутновский и Горелый (вертолётная экскурсия)', base_price: 80000 }),
      makeTour({ id: 't1', slug: 'lagexp-k-gamulam-na-vilyuchinskij-pereval', title: 'К гамулам на Вилючинский перевал', base_price: 16000 }),
    ]);
    expect(isPropuskHeliTour(tours[0])).toBe(false);
    expect(isPropuskHeliTour(tours[1])).toBe(true);

    const { container } = render(<LandingTours landing={l} tours={tours} />);
    const cards = container.querySelectorAll('[data-tour-id]');
    expect(cards).toHaveLength(2);
    expect(cards[0].getAttribute('data-tour-id')).toBe('t1');
    expect(cards[0].querySelector('[data-tour-badge]')).toBeNull();
    expect(cards[1].getAttribute('data-tour-id')).toBe('t2');
    expect(container.querySelector('[data-order-note]')?.textContent).toContain('Сначала наземные выезды к Вилючинскому перевалу');
    expect(cards[1].querySelector('[data-tour-badge]')?.textContent).toContain('Вертолёт · без проезда по дороге');
  });

  it('внутренняя перелинковка в LANDING_CROSS_LINKS, PermitGuide, svodka и llms-full.ts', () => {
    for (const p of [
      '/places/vulkan-vilyuchinskij',
      '/routes/vulkan-vilyuchinskij-marshrut',
      '/catalog/tours/lagexp-k-gamulam-na-vilyuchinskij-pereval',
      '/places/vulkan-mutnovskij',
      '/places/dachnye-goryachie-istochniki',
    ]) {
      expect(LANDING_CROSS_LINKS[p]?.href, p).toBe('/propusk-ustoj-m-vilyuchinskij-pereval');
    }

    expect(LANDING_CROSS_LINKS_EXTRA['/places/vulkan-gorelyj']?.some((l) => l.href === '/propusk-ustoj-m-vilyuchinskij-pereval')).toBe(true);

    const { container } = render(<PermitGuideView />);
    expect(container.querySelector('a[href="/propusk-ustoj-m-vilyuchinskij-pereval"]')).not.toBeNull();

    const svodkaSrc = readFileSync(join(process.cwd(), 'app/svodka/page.tsx'), 'utf8');
    expect(svodkaSrc).toContain('/propusk-ustoj-m-vilyuchinskij-pereval');

    const llmsSrc = readFileSync(join(process.cwd(), 'lib/mcp/llms-full.ts'), 'utf8');
    expect(llmsSrc).toContain('/propusk-ustoj-m-vilyuchinskij-pereval');
  });

  it('в новых файлах нет пустых catch', () => {
    for (const f of [
      'lib/landings/propusk-status.ts',
      'components/landings/PropuskHeroBlocks.tsx',
      'app/propusk-ustoj-m-vilyuchinskij-pereval/page.tsx',
    ]) {
      expect(readFileSync(join(process.cwd(), f), 'utf8')).not.toMatch(/catch\s*(\([^)]*\))?\s*\{\s*\}/);
    }
  });
});
