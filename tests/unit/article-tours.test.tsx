/**
 * Туры по теме в статьях и на страницах рыб (слово владельца 27.12).
 * Судится то, что видит читатель: какие туры, где стоят, что сказано о порядке.
 */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { LandingBlockTour } from '@/lib/landings/tours';

const db = vi.hoisted(() => ({ rows: [] as unknown[] | null, article: null as unknown, query: vi.fn() }));

vi.mock('@/lib/database', async (orig) => ({ ...(await orig<object>()), query: db.query }));

vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('next/navigation', async (orig) => ({ ...(await orig<object>()), useRouter: () => ({ push: () => undefined }) }));
vi.mock('@/lib/articles/queries', () => ({ getArticle: async () => db.article, listArticleLinks: async () => [] }));
vi.mock('@/lib/fish/fishing-tours', () => ({
  getFishingTours: async () => ['Летняя рыбалка 1', 'Зимняя рыбалка', 'Летняя рыбалка 2', 'Летняя рыбалка 3', 'Летняя рыбалка 4'].map((title, id) => ({
    id, title, slug: `f-${id}`, base_price: 28000, price_unit: 'per_person', duration_hours: 24, operator_name: 'К', operator_slug: null, operator_public: false,
    named_species: title === 'Зимняя рыбалка' ? ['mikizha', 'forel'] : title === 'Летняя рыбалка 1' ? ['kizuch'] : [],
  })),
}));
vi.mock('@/lib/landings/tours', async (orig) => ({ ...(await orig<object>()), loadPublicTours: async () => db.rows }));

import { ARTICLE_TOURS, loadArticleTours } from '@/lib/articles/article-tours';
import { STATIC_SECTION_ARTICLES } from '@/lib/articles/static-articles';
import { ArticleMarkdown, insetIndex } from '@/components/articles/ArticleMarkdown';
import { parseArticleMarkdown } from '@/lib/articles/markdown';
import { TopicTours } from '@/components/tours/TopicTours';
import { landingTopicTour, type TopicTour } from '@/lib/tours/topic-tour';
import { ToursBelowLine, LandingContent } from '@/components/landings/LandingContent';
import { landingBySlug } from '@/lib/landings/landings';

const OWN = '/api/images/s3/photos/laguna-expedition/zelenovskie-ozerki-cover.jpg';

function tour(id: string, title: string, over: Partial<LandingBlockTour> = {}): LandingBlockTour {
  return {
    id, title, slug: `t-${id}`, base_price: '15000', price_unit: 'per_person', duration_hours: '10', difficulty: 'easy',
    season_start: '2027-07-01', season_end: '2027-09-30', activity_type: null, location_name: null, cover: OWN,
    operator_id: `op-${id}`, operator_name: `Компания ${id}`, operator_slug: `op-${id}`, operator_public: true,
    next_open_date: null, any_day_open: null, ...over,
  } as LandingBlockTour;
}

const BODY = ['**Коротко.** Ответ.', '## Первый раздел', 'Текст 1.', '## Второй раздел', 'Текст 2.', '## Третий раздел', 'Текст 3.', '## Источники', '1. Книга'].join('\n\n');

async function articleHtml(slug: string, body = BODY, rewrittenAt: string | null = '2026-11-20T00:00:00Z') {
  db.article = { id: '1', slug, title: 'Статья', body, topic: null, sourceUrl: null, sourceName: null, updatedAt: null, rewrittenAt, metaTitle: null, metaDescription: null };
  const { default: Page } = await import('@/app/articles/[slug]/page');
  return renderToStaticMarkup(await Page({ params: Promise.resolve({ slug }) }));
}

beforeEach(() => { db.rows = []; db.query.mockReset().mockResolvedValue({ rows: [] }); });

describe('реестр: у каждой статьи решение о турах', () => {
  const sql = readFileSync('migrations/1471_articles_rewritten_texts.sql', 'utf8');
  const slugs = [...new Set([...sql.matchAll(/WHERE\s+slug\s*=\s*'([^']+)'/g)].map((m) => m[1]!))];

  it('все 27 переписанных статей и статьи из кода записаны, лишних записей нет', () => {
    expect(slugs).toHaveLength(27);
    expect(Object.keys(ARTICLE_TOURS).sort()).toEqual([...slugs, ...STATIC_SECTION_ARTICLES.map((a) => a.slug)].sort());
  });

  it('отказ от туров назван причиной', () => {
    for (const [slug, p] of Object.entries(ARTICLE_TOURS)) if ('none' in p) expect(p.none.length, slug).toBeGreaterThan(10);
  });
});

describe('отбор туров статьи', () => {
  const titles = async (slug: string) => (await loadArticleTours(slug))?.tours.map((t) => t.title).sort() ?? null;

  it('только по теме: море без облётов, гейзеры без Малой Долины, реки — рыбалка и сплав', async () => {
    db.rows = [
      tour('1', 'Морская прогулка в бухту Русскую'), tour('2', 'Облёт Авачинской бухты'),
      tour('3', 'Долина гейзеров (вертолёт)'), tour('4', 'Дачные источники (Малая Долина гейзеров)'),
      tour('5', 'Летняя рыбалка на кижуча'), tour('6', 'Сплав по реке Быстрая'), tour('7', 'Водопад «Снежный барс»'),
    ];
    expect(await titles('buhty')).toEqual(['Морская прогулка в бухту Русскую']);
    expect(await titles('dolina-gejzerov')).toEqual(['Долина гейзеров (вертолёт)']);
    expect(await titles('parki')).toEqual(['Долина гейзеров (вертолёт)']);
    expect(await titles('goryachie-istochniki')).toEqual(['Дачные источники (Малая Долина гейзеров)']);
    expect(await titles('reki')).toEqual(['Летняя рыбалка на кижуча', 'Сплав по реке Быстрая']);
    expect(await titles('vodopady')).toEqual(['Водопад «Снежный барс»']);
  });

  it('кругом компаний: вторая компания — среди видимых, остальные туры тоже отданы', async () => {
    db.rows = [
      ...['1', '2', '3', '4'].map((i) => tour(i, `Водопад ${i}`, { operator_id: 'one', next_open_date: '2027-07-01' })),
      tour('5', 'Водопад 5', { operator_id: 'two', next_open_date: '2027-08-01' }),
    ];
    const r = await loadArticleTours('vodopady');
    expect(r!.tours).toHaveLength(5);
    expect(new Set(r!.tours.slice(0, 2).map((t) => t.operator_id))).toEqual(new Set(['one', 'two']));
  });

  it('туров нет, база молчит или статья не о поездках — блока нет', async () => {
    expect(await loadArticleTours('vodopady')).toBeNull();
    db.rows = null;
    expect(await loadArticleTours('vodopady')).toBeNull();
    db.rows = [tour('1', 'Водопад')];
    expect(await loadArticleTours('ekologicheskie-problemyi-kamchatki')).toBeNull();
  });
});

describe('страница статьи', () => {
  it('блок стоит после второго раздела, туры ведут на карточки, порядок назван', async () => {
    db.rows = [tour('7', 'Водопад «Снежный барс»')];
    const html = await articleHtml('vodopady');
    const at = html.indexOf('data-topic-tours');
    expect(at).toBeGreaterThan(html.indexOf('Текст 2.'));
    expect(at).toBeLessThan(html.indexOf('Третий раздел'));
    expect(html).toContain('href="/catalog/tours/t-7"');
    expect(html).toContain('href="/operators/op-7"');
    expect(html).toContain('Место в списке не продаётся.');
  });

  it('прежняя статья абзацами — блок после текста; туров нет — страница без блока', async () => {
    db.rows = [tour('7', 'Водопад')];
    const html = await articleHtml('vodopady', 'Абзац один.\n\nАбзац два.', null);
    expect(html.indexOf('data-topic-tours')).toBeGreaterThan(html.indexOf('Абзац два.'));
    db.rows = [];
    expect(await articleHtml('vodopady')).not.toContain('data-topic-tours');
  });

  it('место вставки: до последнего раздела, а без разделов её нет', () => {
    expect(insetIndex(parseArticleMarkdown('Текст.'), 2)).toBeNull();
    const two = parseArticleMarkdown('## Раздел\n\nТекст.\n\n## Источники\n\n1. Книга');
    expect(two[insetIndex(two, 2)!]).toMatchObject({ t: 'h2', text: 'Источники' });
    const html = renderToStaticMarkup(<ArticleMarkdown blocks={two} inset={{ afterSection: 2, node: <i>тут</i> }} />);
    expect(html.indexOf('тут')).toBeLessThan(html.indexOf('Источники'));
    expect(html).toContain('id="source-1"');
  });
});

describe('строка тура', () => {
  const row = (over: Partial<TopicTour> = {}): TopicTour => ({
    id: 1, title: 'Тур', href: '/catalog/tours/t', cover: OWN, operatorName: 'Компания', operatorSlug: 'k', operatorPublic: true,
    price: '15 000 ₽ за человека', facts: ['≈ 10 ч', null], ...over,
  });
  const html = (t: TopicTour) => renderToStaticMarkup(
    <TopicTours id="tury" heading="Туры" tours={[t]} orderNote="Порядок." allHref="/catalog" allLabel="Все туры" />);

  it('снимок свой и подписан; нет снимка — строка без картинки и без слов о фото', () => {
    expect(html(row())).toContain('Фото: Компания<');
    // Записанный автор важнее компании, которая дала снимок.
    expect(html(row({ photoBy: 'Иван Автор' }))).toContain('Фото: Иван Автор<');
    expect(html(row())).toContain('15 000 ₽ за человека<');
    const bare = html(row({ cover: null }));
    expect(bare).not.toContain('<img');
    expect(bare).not.toMatch(/фото/i);
  });
});

describe('слова строки из базы', () => {
  it('сезон, нет сезона — ближайшая дата, нет и её — «даты по запросу»; без цены — «цена по запросу»', () => {
    const bare = { season_start: null, season_end: null };
    expect(landingTopicTour(tour('1', 'Тур'))).toMatchObject({ price: '15\u00a0000 ₽ за человека', facts: ['10 ч', 'Сезон: 1 июл — 30 сен'] });
    expect(landingTopicTour(tour('1', 'Тур', { ...bare, next_open_date: '2027-01-05' })).facts[1]).toBe('Ближайшая дата: 5 янв 2027');
    expect(landingTopicTour(tour('1', 'Тур', { ...bare, base_price: null as never }))).toMatchObject({ price: 'цена по запросу', facts: ['10 ч', 'Даты по запросу'] });
  });
});

describe('страница рыбы', () => {
  const fishHtml = async (id: string) => {
    const { default: Page } = await import('@/app/fish/[id]/page');
    return renderToStaticMarkup(await Page({ params: Promise.resolve({ id }) }));
  };

  it('кижуч: строка «Туры» считает туры и ведёт к блоку; туры, не назвавшие кижуча, не стоят', async () => {
    const html = await fishHtml('kizuch');
    const line = html.slice(html.indexOf('data-fish-tours-line'));
    expect(line).toContain('href="#tury"');
    expect(line).toContain('1 рыболовный тур — ниже на странице');
    expect(html.split('data-tour-id').length - 1).toBe(1);
    expect(html).toContain('id="tury"');
  });

  it('микижа: зимний тур, который сам называет эту рыбу, остаётся на её странице; у хариуса его нет', async () => {
    expect(await fishHtml('mikizha')).toContain('Зимняя рыбалка');
    expect(await fishHtml('kharius')).not.toContain('Зимняя рыбалка');
  });

  it('какую рыбу называет тур — из его текста, сам текст на страницу не уходит', async () => {
    const { getFishingTours: real } = await vi.importActual<typeof import('@/lib/fish/fishing-tours')>('@/lib/fish/fishing-tours');
    db.query.mockResolvedValueOnce({ rows: [{ id: 1, title: 'Зимняя рыбалка', base_price: 1, fish_text: 'Зимняя рыбалка. Ловим микижу и гольца.' }] });
    const [t] = await real();
    expect(t.named_species).toEqual(expect.arrayContaining(['mikizha', 'golets']));
    expect(t).not.toHaveProperty('fish_text');
  });
});

describe('посадочная: строка «туры ниже»', () => {
  const rows = [tour('1', 'Тур раз'), tour('2', 'Тур два')];
  const html = (slug: string, tours: LandingBlockTour[] | null) => renderToStaticMarkup(<LandingContent landing={landingBySlug(slug)} tours={tours} />);

  it('блок ниже текста — одна строка сразу после «Коротко» ведёт к нему', () => {
    for (const slug of ['kamchatka-v-aprele', 'pogoda-na-kamchatke-po-mesyacam', 'kamchatka-s-detmi', 'kamchatka-za-3-dnya-zimoy']) {
      const h = html(slug, rows);
      expect(h.split('data-tours-below').length - 1, slug).toBe(1);
      expect(h, slug).toContain('2 тура по теме');
      expect(h.indexOf('data-tours-below'), slug).toBeLessThan(h.indexOf('id="landing-tours"'));
      expect(h.indexOf('data-lead-answer'), slug).toBeLessThan(h.indexOf('data-tours-below'));
    }
  });

  it('туры уже под «Коротко», туров нет или не прочитались — строки нет', () => {
    expect(html('kamchatka-v-fevrale', rows)).not.toContain('data-tours-below');
    expect(html('kamchatka-v-aprele', [])).not.toContain('data-tours-below');
    expect(html('kamchatka-v-aprele', null)).not.toContain('data-tours-below');
    expect(renderToStaticMarkup(<ToursBelowLine count={5} />)).toContain('5 туров по теме');
  });
});
