/**
 * Правки Сыщика 22.11: ItemList каталога и /medvedi-kamchatki,
 * видимая строка редакции на посадочных, NAP в подвале и Organization.
 */
import { describe, it, expect, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
import { render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { buildToursItemListJsonLd } from '@/lib/tours/marketplace-page';
import type { MarketplaceTourRow } from '@/lib/search';
import { landingItemListJsonLd } from '@/components/landings/LandingPage';
import { LandingContent, landingJsonLd } from '@/components/landings/LandingContent';
import { landingBySlug, LANDINGS } from '@/lib/landings/landings';
import { ORGANIZATION_PROFILES, ORGANIZATION_SAME_AS } from '@/lib/seo/organization-profiles';
import { Footer } from '@/components/layout/Footer';
import { formatRecordDate, recordDateIso } from '@/lib/seo/record-modified';

const SITE = 'https://vedarai.ru';

describe('ItemList /catalog', () => {
  it('у каждого ListItem есть position, name и абсолютный url', () => {
    const tours = [
      { id: '1', slug: 'a', title: 'Тур А', description: 'А', operator_name: 'Оп', base_price: '1000' },
      { id: '2', slug: 'b', title: 'Тур Б', description: 'Б', operator_name: 'Оп', base_price: '2000' },
    ] as unknown as MarketplaceTourRow[];
    const ld = buildToursItemListJsonLd(tours, SITE, '/catalog') as {
      '@type': string;
      itemListElement: Array<{ position: number; name: string; url: string }>;
    };
    expect(ld['@type']).toBe('ItemList');
    expect(ld.itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: 'Тур А', url: `${SITE}/catalog/tours/a`, item: expect.any(Object) },
      { '@type': 'ListItem', position: 2, name: 'Тур Б', url: `${SITE}/catalog/tours/b`, item: expect.any(Object) },
    ]);
  });
});

describe('ItemList /medvedi-kamchatki', () => {
  it('JSON-LD повторяет видимый список туров: то же число, name и абсолютный url', () => {
    const tours = [
      { id: '79', slug: 'zaporozhets-kurilskoe-ozero-3-dnya', title: 'Курильское озеро на внедорожнике, 3 дня', operator_name: 'А', operator_slug: 'a', operator_public: true, cover: null },
      { id: '81', slug: 'zaporozhets-kurilskoe-ozero-4-dnya', title: 'Курильское озеро на внедорожнике, 4 дня', operator_name: 'А', operator_slug: 'a', operator_public: true, cover: null },
    ];
    const landing = landingBySlug('medvedi-kamchatki');
    const ld = landingItemListJsonLd(landing, tours) as {
      '@type': string;
      numberOfItems: number;
      itemListElement: Array<{ position: number; name: string; url: string }>;
    };
    expect(ld['@type']).toBe('ItemList');
    expect(ld.numberOfItems).toBe(tours.length);
    expect(ld.itemListElement).toHaveLength(tours.length);
    const { container } = render(<LandingContent landing={landing} tours={tours as never} showH1={false} />);
    const visible = [...container.querySelectorAll('[data-landing-tour]')];
    expect(visible).toHaveLength(tours.length);
    ld.itemListElement.forEach((el, i) => {
      expect(el.position).toBe(i + 1);
      expect(el.name).toBe(tours[i].title);
      expect(el.url).toBe(`${SITE}/catalog/tours/${tours[i].slug}`);
      expect(visible[i].textContent).toContain(tours[i].title);
    });
  });
});

describe('Редакция Ведар на посадочных партий 4 и примерах Сыщика', () => {
  const slugs = [
    'chto-posmotret-na-kamchatke',
    'kak-dobratsya-na-kamchatku',
    'nalychevo-kak-dobratsya',
    'serfing-na-kamchatke',
  ] as const;

  it.each(slugs)('%s: видимая строка в SSR и Article.author/dateModified', (slug) => {
    const landing = landingBySlug(slug);
    const { container } = render(<LandingContent landing={landing} tours={[]} />);
    const line = container.querySelector('[data-record-modified]');
    expect(line?.textContent).toBe(`Редакция Ведар · факты проверены ${formatRecordDate(landing.date)}`);
    expect(line?.querySelector('time')?.getAttribute('dateTime')).toBe(recordDateIso(landing.date));
    const ld = landingJsonLd(landing) as { '@graph': Array<Record<string, unknown>> };
    const article = ld['@graph'].find((n) => n['@type'] === 'Article')!;
    const author = article.author as { '@type': string; name: string };
    expect(author['@type']).toBe('Organization');
    expect(author.name).toMatch(/Vedar|Ведар/);
    expect(article.dateModified).toBe(recordDateIso(landing.dateModified ?? landing.date));
  });

  it('у всех посадочных есть дата ревизии текста', () => {
    // Дата ревизии — календарный день по Камчатке, не полночь UTC:
    // 30.11 до полудня по Камчатке ещё «в будущем», если сравнивать с Date.now().
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kamchatka' });
    for (const l of LANDINGS) {
      expect(l.date, l.slug).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(l.date >= '2026-11-20', l.slug).toBe(true);
      expect(l.date <= today, l.slug).toBe(true);
    }
  });
});

describe('NAP: подвал и Organization sameAs', () => {
  // Новостной канал в подвале один: без пропа — Telegram, по стране
  // посетителя — проп с сервера (lib/seo/news-channel, слово владельца 28.11).
  it('в подвале поддержка @kuzmichai_bot и канал MAX; Telegram-канала нет', () => {
    const { container } = render(<Footer />);
    const hrefs = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toContain(ORGANIZATION_PROFILES.telegramSupport);
    // Подвал — именная ссылка «Сайт» канала MAX (21.12); sameAs — публичный адрес.
    expect(hrefs).toContain(ORGANIZATION_PROFILES.maxChannelSiteInvite);
    expect(hrefs).not.toContain(ORGANIZATION_PROFILES.telegramChannel);
    expect(container.textContent).toContain('@kuzmichai_bot');
    expect(container.innerHTML).not.toMatch(/kamchatourhub/);
    expect(hrefs.some((h) => h?.includes('kamchatourhub'))).toBe(false);
  });

  it('подвал с каналом MAX — ссылка на канал MAX _biz, без Telegram-канала; поддержка на месте', () => {
    const { container } = render(<Footer newsChannel={{ href: ORGANIZATION_PROFILES.maxChannel, label: 'Канал в MAX' }} />);
    const hrefs = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toContain(ORGANIZATION_PROFILES.maxChannel);
    expect(hrefs).not.toContain(ORGANIZATION_PROFILES.telegramChannel);
    expect(hrefs).toContain(ORGANIZATION_PROFILES.telegramSupport);
    expect(container.textContent).toContain('Канал в MAX');
  });

  it('sameAs содержит канал MAX _biz, бота поддержки и канал Дзена, без Telegram-канала', () => {
    expect(ORGANIZATION_SAME_AS).not.toContain(ORGANIZATION_PROFILES.telegramChannel);
    expect(ORGANIZATION_SAME_AS).toContain(ORGANIZATION_PROFILES.maxChannel);
    expect(ORGANIZATION_SAME_AS).toContain(ORGANIZATION_PROFILES.telegramSupport);
    expect(ORGANIZATION_SAME_AS).toContain(ORGANIZATION_PROFILES.dzenChannel);
    expect(ORGANIZATION_PROFILES.dzenChannel).toBe('https://dzen.ru/id/6adbca4abefc9746e6422d74');
    const layout = readFileSync('app/layout.tsx', 'utf8');
    expect(layout).toContain('ORGANIZATION_SAME_AS');
    expect(layout).toContain('ORGANIZATION_PROFILES.telegramSupport');
  });
});
