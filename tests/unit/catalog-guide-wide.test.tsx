/**
 * @vitest-environment jsdom
 *
 * Низ страницы туров на компьютере (слово владельца 28.12: «нужна новая
 * разметка страницы туров для десктоп»). Гид стоял лентой 768 px посреди
 * монитора 1920. Сторож держит то, что новая раскладка обязана сохранить:
 * слова, якоря и заголовки — те же, что в обычной; меняется только место.
 */
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/catalog',
  redirect: vi.fn(),
  permanentRedirect: vi.fn(),
}));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn().mockRejectedValue(new Error('базы в тесте нет')) } }));

import CatalogPage from '@/app/catalog/(list)/page';
import { LandingContent } from '@/components/landings/LandingContent';
import { wideSectionKind } from '@/components/landings/WideLanding';
import { landingBySlug } from '@/lib/landings/landings';
import type { Block } from '@/lib/articles/markdown';

afterEach(cleanup);

const hub = landingBySlug('kakie-tury-vybrat-na-kamchatke');
const page = (wide: boolean, slug = 'kakie-tury-vybrat-na-kamchatke') =>
  render(<LandingContent landing={landingBySlug(slug)} tours={null} showH1={false} withJsonLd={false} wide={wide} />).container;

const headings = (root: HTMLElement) => [...root.querySelectorAll('h2[id]')].map((h) => `${h.id}|${h.textContent}`);
/** Слова без порядка: «Читайте также» в широкой раскладке стоит перед источниками. */
const words = (root: HTMLElement) => (root.textContent ?? '').replace(/\s+/g, '').split('').sort().join('');

describe('широкая раскладка гида на /catalog', () => {
  it('страница /catalog рисует гид широкой раскладкой — и когда база не ответила', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const find = (node: ReactNode): ReactElement | null => {
      if (Array.isArray(node)) return node.map(find).find(Boolean) ?? null;
      if (!isValidElement<{ children?: ReactNode }>(node)) return null;
      return node.type === LandingContent ? node : find(node.props.children);
    };
    const guide = find(await CatalogPage());
    expect(guide).not.toBeNull();
    const { container } = render(guide as ReactElement);
    expect(container.querySelector('[data-landing-wide]')).not.toBeNull();
    vi.restoreAllMocks();
  });

  it('те же слова, заголовки и якоря, что в обычной раскладке', () => {
    const narrow = page(false);
    const narrowHeadings = headings(narrow);
    const narrowWords = words(narrow);
    const narrowHrefs = [...narrow.querySelectorAll('a')].map((a) => a.getAttribute('href')).sort();
    cleanup();
    const wide = page(true);
    expect(narrowHeadings.length).toBeGreaterThan(5);
    expect(headings(wide)).toEqual(narrowHeadings);
    expect(words(wide)).toBe(narrowWords);
    expect([...wide.querySelectorAll('a')].map((a) => a.getAttribute('href')).sort()).toEqual(narrowHrefs);
  });

  it('«Коротко» и оглавление — в боковой колонке, каждый пункт ведёт на свою карточку', () => {
    const wide = page(true);
    const side = wide.querySelector('.landing-wide-side') as HTMLElement;
    expect(side.querySelector('[data-landing-lead]')).not.toBeNull();
    const links = [...side.querySelectorAll('[data-landing-toc] a')];
    expect(links.length).toBe(wide.querySelectorAll('[data-landing-card]').length);
    for (const a of links) {
      const target = wide.ownerDocument.getElementById((a.getAttribute('href') ?? '').slice(1));
      expect(target?.closest('[data-landing-card]'), a.textContent ?? '').not.toBeNull();
      expect(target?.textContent).toBe(a.textContent);
    }
  });

  it('источники — одной карточкой на всю строку, сноски ведут на их номера', () => {
    const wide = page(true);
    const sources = wide.querySelectorAll('[data-landing-card="sources"]');
    expect(sources.length).toBe(1);
    expect(sources[0].querySelector('#source-1')).not.toBeNull();
    expect(wide.querySelectorAll('[data-landing-card="table"]').length).toBe(1);
  });

  it('страница со своим блоком туров остаётся в обычной раскладке', () => {
    expect(hub.tours.kind).toBe('none');
    expect(page(true, 'medvedi-kamchatki').querySelector('[data-landing-wide]')).toBeNull();
  });

  it('на всю строку — только длинная таблица и источники', () => {
    const table = (rows: number) => ({ t: 'table', head: [], rows: Array.from({ length: rows }, () => []) }) as Block;
    expect(wideSectionKind('Источники', [])).toBe('sources');
    expect(wideSectionKind('Виды туров', [table(13)])).toBe('table');
    expect(wideSectionKind('Подготовка', [table(3)])).toBe('card');
    expect(wideSectionKind('Текст', [])).toBe('card');
  });
});
