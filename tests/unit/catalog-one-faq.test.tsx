// @vitest-environment jsdom
/**
 * Блок вопросов на /catalog один (слово владельца 29.12). На первой странице
 * вопросы каталога стоят внутри «Частых вопросов» хаба, на следующих — своим
 * блоком; разметка FAQPage называет ровно те вопросы, что видны.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

vi.mock('next/navigation', () => ({ redirect: vi.fn(), permanentRedirect: vi.fn() }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/marketplace/MarketplaceClient', () => ({ default: () => null }));
vi.mock('@/components/marketplace/CatalogFooter', () => ({ CatalogFooter: () => null }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('@/components/shared/KuzmichContacts', () => ({ default: () => null }));
vi.mock('@/lib/landings/tours', async (orig) => ({ ...(await orig<object>()), loadPublicTours: async () => null }));
const state = vi.hoisted(() => ({ guideFails: false }));
vi.mock('@/lib/safety/access-now-load', () => ({
  landingWithAccessNow: async (landing: unknown) => {
    if (state.guideFails) throw new Error('нет базы');
    return { landing };
  },
}));
vi.mock('@/lib/search', async (orig) => ({
  ...(await orig<object>()),
  queryMarketplaceToursForPage: async () => ({ tours: Array.from({ length: 30 }, (_, i) => ({ id: i + 1, title: `Тур ${i}` })), total: 30, day: null }),
  queryCatalogSummaryForPage: async () => null,
}));

import CatalogPage from '@/app/catalog/(list)/page';

afterEach(() => { cleanup(); state.guideFails = false; });

const OWN = ['Где купить тур на Камчатку?', 'Ведар Камчатка — турагентство?', 'Как забронировать тур?'];

async function open(page?: string) {
  const { container } = render(await CatalogPage({ searchParams: Promise.resolve(page ? { page } : {}) }));
  const ld = [...container.querySelectorAll('script[type="application/ld+json"]')]
    .map((s) => JSON.parse(s.textContent ?? '{}') as { '@type'?: string; mainEntity?: Array<{ name: string; acceptedAnswer: { text: string } }> })
    .filter((x) => x['@type'] === 'FAQPage');
  const seen = container.cloneNode(true) as HTMLElement;
  seen.querySelectorAll('script').forEach((s) => s.remove());
  const headings = [...container.querySelectorAll('h2')].map((h) => h.textContent ?? '').filter((t) => /частые вопросы/i.test(t));
  return { container, ld, headings, text: seen.textContent ?? '' };
}

describe('/catalog: один блок вопросов', () => {
  it('первая страница — один раздел, в нём и вопросы каталога, и вопросы хаба', async () => {
    const { container, ld, headings, text } = await open();
    expect(headings).toEqual(['Частые вопросы']);
    expect(ld).toHaveLength(1);
    const names = ld[0].mainEntity!.map((q) => q.name);
    // «Как забронировать тур?» у хаба — свой раздел выше, в вопросах его нет.
    expect(names.slice(0, 2)).toEqual(OWN.slice(0, 2));
    expect(names).not.toContain(OWN[2]);
    expect([...container.querySelectorAll('h2')].map((h) => h.textContent)).toContain(OWN[2]);
    expect(names).toContain('Кому платить за тур?');
    // Каждый вопрос разметки человек видит ровно один раз.
    for (const n of names) expect(text.split(n), n).toHaveLength(2);
    expect(container.querySelector('#catalog-faq')).toBeNull();
    expect([...container.querySelectorAll('a')].some((a) => a.getAttribute('href') === '/bronirovanie-turov-kamchatka' && /Где забронировать/.test(a.textContent ?? ''))).toBe(true);
    expect(text).toContain('30 туров местных операторов');
  });

  it.each([['вторая страница', '2', false], ['хаб не прочитан', undefined, true]] as const)('%s — свой блок внизу, он один', async (_n, page, fails) => {
    state.guideFails = fails;
    const { ld, headings, text } = await open(page);
    expect(headings).toEqual(['Частые вопросы о турах на Камчатку']);
    expect(ld[0].mainEntity!.map((q) => q.name)).toEqual(OWN);
    for (const n of OWN) expect(text.split(n), n).toHaveLength(2);
  });
});
