/**
 * Прод после #4051 (выкат e4ca8e4, 04.12): в git уже был routesListIndexing,
 * но https://vedarai.ru/routes?page=2 отдавал старый title
 * «Маршруты по Камчатке — страница 2» и каноникал на себя, без noindex.
 * /routes?difficulty=easy — каноникал на /routes, тоже без noindex.
 * Голый /routes был indexable. Каноникал ?kind=place → /places работал.
 *
 * searchParams страница видела (иначе не было бы title «страница 2»),
 * но generateMetadata из #4051 до ответа не доходил: в отличие от
 * /catalog, /guides и /accommodations список /routes не был force-dynamic,
 * и Next отдавал закэшированный или статический HTML конкретного query.
 * Этот тест на main без force-dynamic падает; после правки — проходит.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateMetadata } from '@/app/routes/(list)/page';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const SITE = 'https://vedarai.ru';

async function meta(sp: Record<string, string | string[] | undefined>) {
  return generateMetadata({ searchParams: Promise.resolve(sp) });
}

describe('список /routes: метаданные фильтров и пагинации доходят до ответа', () => {
  it('страница force-dynamic, и кейсы прода считаются заново', async () => {
    const src = read('app/routes/(list)/page.tsx');
    expect(src).toMatch(/export const dynamic = 'force-dynamic'/);
    expect(src).toMatch(/export async function generateMetadata/);
    expect(src).toMatch(/routesListIndexing\(/);
    // Старый title пагинации из #2164 / до #4051 больше не ставится.
    expect(src).not.toMatch(/Маршруты по Камчатке — страница/);

    const bare = await meta({});
    expect(bare.robots).toEqual({ index: true, follow: true });
    expect(bare.alternates?.canonical).toBe(`${SITE}/routes`);
    expect(bare.openGraph?.url).toBe(`${SITE}/routes`);
    expect(bare.title).toBe('Маршруты к вулканам Камчатки: какие лучше новичку');

    const page2 = await meta({ page: '2' });
    expect(page2.robots).toEqual({ index: false, follow: true });
    expect(page2.alternates?.canonical).toBe(`${SITE}/routes`);
    expect(page2.openGraph?.url).toBe(`${SITE}/routes`);
    expect(String(page2.title)).not.toMatch(/страница 2/);
    expect(page2.title).toBe(bare.title);

    const easy = await meta({ difficulty: 'easy' });
    expect(easy.robots).toEqual({ index: false, follow: true });
    expect(easy.alternates?.canonical).toBe(`${SITE}/routes`);
    expect(easy.openGraph?.url).toBe(`${SITE}/routes`);

    const placesTab = await meta({ kind: 'place' });
    expect(placesTab.robots).toEqual({ index: false, follow: true });
    expect(placesTab.alternates?.canonical).toBe(`${SITE}/places`);
    expect(placesTab.openGraph?.url).toBe(`${SITE}/places`);
  });
});
