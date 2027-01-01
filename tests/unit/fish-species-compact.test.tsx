import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/lib/fish/fishing-tours', () => ({
  getFishingTours: async () => [{
    id: 1, named_species: ['kundzha'], title: 'Зимняя рыбалка', slug: 'zimnyaya-rybalka', base_price: 22000, duration_hours: 24,
    operator_name: 'Камчатская рыбалка', operator_slug: 'fishingkam', operator_public: true,
  }, {
    id: 2, title: 'Летняя рыбалка', slug: 'letnyaya-rybalka', base_price: 28000, duration_hours: 24,
    operator_name: 'Камчатская рыбалка', operator_slug: 'fishingkam', operator_public: true,
  }],
}));
import { render, cleanup } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FISH_SPECIES } from '@/lib/fish-species';

async function page(id: string) {
  const { default: Page } = await import('@/app/fish/[id]/page');
  return renderToStaticMarkup(await Page({ params: Promise.resolve({ id }) }));
}

describe('/fish/[id]: компактная вёрстка', () => {
  it('кунджа: правила «данных нет», О виде, туры, другие виды, один H1', async () => {
    const html = await page('kundzha');
    expect(html.match(/<h1[\s>]/g)?.length).toBe(1);
    expect(html).toContain('id="about-kundzha"');
    expect(html).toContain('Ареал и размеры взрослой кунджи');
    expect(html).toContain('Путёвка и правила');
    expect(html).toContain('в данных сайта правил нет');
    expect(html).toContain('href="/fish#putevka"');
    expect(html.indexOf('id="about-kundzha"')).toBeLessThan(html.indexOf('Путёвка и правила'));
    expect(html).toContain('Туры на рыбалку');
    expect(html).toContain('Другие виды');
    expect(html).toContain('href="/hub/fishing"');
    expect(html).toMatch(/сейчас (в|вне) сезон/);
    expect(html).not.toMatch(/backdrop-filter|fx-glass|display\s*:\s*none/);
  });

  it('лососевый вид (чавыча): без блока «в данных правил нет», официальные сроки на месте', async () => {
    const html = await page('chavycha');
    expect(html).not.toContain('в данных сайта правил нет');
    expect(html).toContain('data-official-season');
  });

  it('все виды рендерятся, месяцы 12 px и не скрыты на телефоне', async () => {
    for (const s of FISH_SPECIES) {
      const html = await page(s.id);
      expect(html, s.id).toContain(`>${s.h1 ?? s.name}</h1>`);
      expect(html, s.id).not.toContain('text-[9px]');
      expect(html, s.id).not.toContain('hidden sm:block');
    }
    cleanup();
    void render;
  });
});
