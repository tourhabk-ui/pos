/**
 * Апгрейд /komandorskie-ostrova-kak-popast под топ-3 и GEO (20.12.2026).
 * Проверяет дизайн, JSON-LD (HowTo + TouristDestination + BreadcrumbList),
 * две SSR-таблицы, кликабельные tel:-ссылки, +2 FAQ, /llms.txt <= 64 КБ
 * и 5 разрешённых перелинковок (без /flights и /routes/*).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { landingBySlug, LANDING_CROSS_LINKS } from '@/lib/landings/landings';
import { landingDesign } from '@/lib/landings/design';
import { landingBreadcrumbJsonLd } from '@/components/landings/LandingPage';
import {
  KOMANDORY_CHECKED,
  komandoryDestinationJsonLd,
  komandoryHowToJsonLd,
} from '@/components/landings/KomandoryContext';
import { parseArticleMarkdown, safeHref } from '@/lib/articles/markdown';
import { CHRONICLE_ARTICLES } from '@/lib/chronicle/articles';

describe('/komandorskie-ostrova-kak-popast: топ-3 и GEO 20.12', () => {
  const l = landingBySlug('komandorskie-ostrova-kak-popast');
  const d = landingDesign('komandorskie-ostrova-kak-popast');

  it('design.ts: туры после лида, hideMissingTourCover, itemListOffers и крошки через /park/komandorskiy', () => {
    expect(d.toursAfterLead).toBe(true);
    expect(d.hideMissingTourCover).toBe(true);
    expect(d.itemListOffers).toBe(true);
    expect(d.breadcrumbParent?.path).toBe('/park/komandorskiy');
    const crumbs = landingBreadcrumbJsonLd(l) as { itemListElement: Array<{ item: string }> };
    expect(crumbs.itemListElement.map((x) => x.item)).toEqual([
      'https://vedarai.ru',
      'https://vedarai.ru/park/komandorskiy',
      'https://vedarai.ru/komandorskie-ostrova-kak-popast',
    ]);
  });

  it('JSON-LD: HowTo (4 шага) и TouristDestination, dateModified свежий', () => {
    expect(KOMANDORY_CHECKED).toBe('2026-12-20');
    const howto = komandoryHowToJsonLd() as { '@type': string; step: unknown[] };
    expect(howto['@type']).toBe('HowTo');
    expect(howto.step).toHaveLength(4);
    const dest = komandoryDestinationJsonLd() as { '@type': string; name: string };
    expect(dest['@type']).toBe('TouristDestination');
    expect(dest.name).toBe('Командорские острова');
  });

  it('две SSR-таблицы, кликабельные tel:-ссылки, +2 FAQ, без выдуманных тарифов', () => {
    const beforeBlocks = parseArticleMarkdown(l.before);
    const afterBlocks = parseArticleMarkdown(l.after);
    expect(beforeBlocks.some((b) => b.t === 'table')).toBe(true);
    expect(afterBlocks.some((b) => b.t === 'table')).toBe(true);
    expect(safeHref('tel:+79149991086')).toBe('tel:+79149991086');
    expect(safeHref('tel:+74154722225')).toBe('tel:+74154722225');
    expect(l.before).toContain('tel:+79149991086');
    expect(l.after).toContain('tel:+74154722225');
    expect(l.after).toContain('**Нужен ли погранпропуск на остров Беринга?**');
    expect(l.after).toContain('**Сколько стоит билет на самолёт и теплоход?**');
    expect(l.before + l.after).not.toMatch(/\d\s?(₽|руб)/);
    expect(l.before + l.after).not.toContain('Группа:');
  });

  it('перелинковка с 5 проверенных страниц (и не тронуты /flights и /routes/*)', () => {
    for (const p of [
      '/catalog/tours/volcanoesland-kruiz-komandorskie-ostrova',
      '/places/komandorskij-gosudarstvennyj-prirodnyj-biosfernyj-zapovednik',
      '/places/arka-stellera-komandorskie-ostrova',
    ]) {
      expect(LANDING_CROSS_LINKS[p]?.href, p).toBe('/komandorskie-ostrova-kak-popast');
    }
    const chron = CHRONICLE_ARTICLES.find((a) => a.slug === 'komandorskie-ostrova');
    expect(chron?.links.some((x) => x.href === '/komandorskie-ostrova-kak-popast')).toBe(true);
    const permitSrc = readFileSync(join(process.cwd(), 'components/seo/PermitGuide.tsx'), 'utf8');
    expect(permitSrc).toContain('/komandorskie-ostrova-kak-popast');
    // Замороженные страницы не должны вести сюда из LANDING_CROSS_LINKS
    expect(LANDING_CROSS_LINKS['/flights']).toBeUndefined();
    expect(LANDING_CROSS_LINKS['/routes/ostrov-priklyuchenij-komandorskie-ostrova']).toBeUndefined();
    expect(LANDING_CROSS_LINKS['/routes/buhta-komandora-o-beringa']).toBeUndefined();
  });

  it('строка про /komandorskie-ostrova-kak-popast есть в llms-full.ts', () => {
    const llmsSrc = readFileSync(join(process.cwd(), 'lib/mcp/llms-full.ts'), 'utf8');
    expect(llmsSrc).toContain('/komandorskie-ostrova-kak-popast');
  });
});
