/**
 * Сниппеты GSC 18.11–01.12: /fish, /fish/kundzha (Сыщик, 02.12).
 * Только title и description, без цен и выдуманных фактов.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { FISH_PAGE_DESCRIPTION, FISH_PAGE_H1, FISH_PAGE_TITLE } from '@/lib/seo/fish-page';
import { fishSearchMeta } from '@/lib/seo/fish-description';
import { BRAND_SUFFIX } from '@/lib/seo/title-fit';

describe('/fish: головной запрос «рыбалка на Камчатке» 2026–2027', () => {
  it('title и description 2026–2027 (утверждённый сниппет 21.12), 140–160 знаков', () => {
    expect(FISH_PAGE_TITLE).toBe('Рыба Камчатки: названия и виды, рыбалка 2026–2027');
    expect(FISH_PAGE_TITLE.length + BRAND_SUFFIX.length).toBeLessThanOrEqual(70);
    expect(FISH_PAGE_DESCRIPTION).toBe('Какая рыба водится на Камчатке (чавыча, нерка, кижуч, горбуша, кета, микижа, голец) и когда клюёт: 15 видов, календарь по месяцам, путёвки, реки и туры.');
    expect(FISH_PAGE_DESCRIPTION).toMatch(/15 видов/);
    expect(FISH_PAGE_DESCRIPTION).toMatch(/путёвк/);
    expect(FISH_PAGE_DESCRIPTION.length).toBeGreaterThanOrEqual(140);
    expect(FISH_PAGE_DESCRIPTION.length).toBeLessThanOrEqual(160);
    expect(FISH_PAGE_H1).toBe('Рыба Камчатки: названия, виды и рыбалка');
    expect(`${FISH_PAGE_TITLE}\n${FISH_PAGE_DESCRIPTION}`).not.toMatch(/₽|руб/);
  });

  it('openGraph и twitter на индексе берут те же поля', () => {
    const src = readFileSync('app/fish/page.tsx', 'utf8');
    expect(src).toMatch(/title: FISH_PAGE_TITLE/);
    expect(src).toMatch(/fishMetaDescription/);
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
    expect(meta!.description).toMatch(/Сезон ловли — июль–сентябрь/);
    expect(meta!.description).toMatch(/кунжа/);
    expect(meta!.description.length).toBeGreaterThanOrEqual(70);
    expect(meta!.description.length).toBeLessThanOrEqual(160);
    expect(`${meta!.title}\n${meta!.description}`).not.toMatch(/₽|руб/);
  });
});
