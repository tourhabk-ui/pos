/**
 * Сниппеты GSC 18.11–01.12: /fish, /fish/kundzha (Сыщик, 02.12).
 * Только title и description, без цен и выдуманных фактов.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { FISH_PAGE_DESCRIPTION, FISH_PAGE_H1, FISH_PAGE_TITLE } from '@/lib/seo/fish-page';
import { fishSearchMeta } from '@/lib/seo/fish-description';
import { BRAND_SUFFIX, TITLE_LIMIT } from '@/lib/seo/title-fit';

describe('/fish: видовые запросы, царь лососей в title', () => {
  it('title с брендом ≤ 60, description с чавычи, без «Рыбалка» в начале, без цен', () => {
    expect(FISH_PAGE_TITLE).toBe('Рыбы Камчатки: виды, царь лососей — чавыча');
    expect((FISH_PAGE_TITLE + BRAND_SUFFIX).length).toBeLessThanOrEqual(60);
    expect(FISH_PAGE_TITLE.length + BRAND_SUFFIX.length).toBeLessThanOrEqual(TITLE_LIMIT);
    expect(FISH_PAGE_DESCRIPTION).toMatch(/^Справочник рыб Камчатки:/);
    expect(FISH_PAGE_DESCRIPTION).toMatch(/виды/);
    expect(FISH_PAGE_DESCRIPTION).toMatch(/сезоны/);
    expect(FISH_PAGE_DESCRIPTION).toMatch(/правила/);
    expect(FISH_PAGE_DESCRIPTION).toMatch(/Царь лососей — чавыча/);
    expect(FISH_PAGE_DESCRIPTION).toMatch(/путёвк/);
    expect(FISH_PAGE_DESCRIPTION).not.toMatch(/^Рыбалка/);
    expect(FISH_PAGE_DESCRIPTION.length).toBeGreaterThanOrEqual(120);
    expect(FISH_PAGE_DESCRIPTION.length).toBeLessThanOrEqual(130);
    expect(FISH_PAGE_H1).toBe('Рыбалка на Камчатке');
    expect(`${FISH_PAGE_TITLE}\n${FISH_PAGE_DESCRIPTION}`).not.toMatch(/₽|руб/);
  });

  it('openGraph и twitter на индексе берут те же константы', () => {
    const src = readFileSync('app/fish/page.tsx', 'utf8');
    expect(src).toMatch(/title: FISH_PAGE_TITLE/);
    expect(src).toMatch(/description: FISH_PAGE_DESCRIPTION/);
    expect(src).toMatch(/twitter:\s*\{[\s\S]*title: FISH_PAGE_TITLE/);
  });
});

describe('/fish/kundzha: латынь убрана из title, сезон не первым', () => {
  it('сниппет из карточки вида, без «Сезон:» в начале', () => {
    const meta = fishSearchMeta('kundzha');
    expect(meta).not.toBeNull();
    expect(meta!.title).toBe('Кунджа на Камчатке — хищный голец');
    expect(meta!.title).not.toMatch(/Salvelinus/);
    expect((meta!.title + BRAND_SUFFIX).length).toBeLessThanOrEqual(60);
    expect(meta!.description.startsWith('Сезон:')).toBe(false);
    expect(meta!.description).toMatch(/хищный голец/);
    expect(meta!.description).toMatch(/Сезон — июль — сентябрь\.$/);
    expect(meta!.description.length).toBeGreaterThanOrEqual(70);
    expect(meta!.description.length).toBeLessThanOrEqual(160);
    expect(`${meta!.title}\n${meta!.description}`).not.toMatch(/₽|руб/);
  });
});
