import { describe, expect, it, vi } from 'vitest'
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { LandingContent } from '@/components/landings/LandingContent';
import { landingBySlug } from '@/lib/landings/landings';
import { landingWithLiveText } from '@/lib/landings/live-text';
import { landingDesign } from '@/lib/landings/design';
import { splitAfterSentences } from '@/lib/landings/compact';
import { parseArticleMarkdown } from '@/lib/articles/markdown';

// Числа туров — из каталога (28.12): семейного тура в этих данных нет.
const kids = landingWithLiveText(landingBySlug('kamchatka-s-detmi'), [{ slug: 'splav-bystraya', title: 'Сплав по реке Быстрая', difficulty: 'easy', duration_hours: '12' }]);
const TOUR = {
  id: '1', slug: 'legkij', title: 'Лёгкий тур', base_price: '5000', price_unit: 'per_person', duration_hours: '5', difficulty: 'easy',
  operator_name: 'К', operator_slug: null, operator_public: null, season_start: null, season_end: null, next_open_date: null, any_day_open: null,
};
const hrefs = (html: string) => new Set([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]));
const h2s = (html: string) => [...html.matchAll(/<h2[^>]*id="([^"]+)"/g)].map((m) => m[1]);

describe('компактная посадочная /kamchatka-s-detmi', () => {
  it('флаг compact только у этой страницы', () => {
    expect(landingDesign('kamchatka-s-detmi').compact).toBe(true);
    expect(landingDesign('kamchatka-v-fevrale').compact).toBeUndefined();
    expect(landingDesign('kogda-ehat-na-kamchatku').compact).toBeUndefined();
  });

  const compact = renderToStaticMarkup(<LandingContent landing={kids} tours={[TOUR]} showH1={false} kuzmich />);
  // Тот же текст без флага: slug, которого нет в LANDING_DESIGN, даёт общий шаблон.
  const plain = renderToStaticMarkup(<LandingContent landing={{ ...kids, slug: 'no-compact-probe' }} tours={[TOUR]} showH1={false} kuzmich />);

  it('ссылки общего шаблона целы, добавлены /emergency, /sos (EmergencyAction) и подпись автора кадра', () => {
    const a = hrefs(plain);
    const b = hrefs(compact);
    expect([...a].filter((h) => !b.has(h))).toEqual([]);
    expect([...b].filter((h) => !a.has(h)).sort()).toEqual(['/emergency', '/operators/kamchatka-rafting', '/sos'].filter((h) => !a.has(h)).sort());
  });

  it('все H2 и id как в общем шаблоне; безопасность выше туров и не в details', () => {
    expect(new Set(h2s(compact))).toEqual(new Set(h2s(plain)));
    const iSafety = compact.indexOf('id="kak-obezopasit-detej-na-prirode"');
    expect(iSafety).toBeGreaterThan(0);
    expect(iSafety).toBeLessThan(compact.indexOf('id="landing-tours"'));
    const before = compact.slice(0, iSafety);
    expect(before.lastIndexOf('<details')).toBeLessThanOrEqual(before.lastIndexOf('</details>'));
    expect(compact.split('id="kak-obezopasit-detej-na-prirode"').length).toBe(2);
    expect(compact).not.toContain('tel:112');
    expect(compact).toContain('При происшествии звоните 112');
    expect(compact).toContain('data-emergency-action');
    expect(compact).toContain('href="/sos"');
    expect(compact).toContain('href="/emergency"');
  });

  it('«Коротко» — два предложения, остаток в details; текст не потерян', () => {
    const lead = parseArticleMarkdown(kids.before)[0];
    if (lead.t !== 'p') throw new Error('lead');
    const { head, rest } = splitAfterSentences(lead.c, 2);
    expect(rest.length).toBeGreaterThan(0);
    expect(JSON.stringify([...head, ...rest]).replace(/\s+/g, '')).toContain('Отдельныхсемейныхтуров');
    expect(compact).toContain('Ещё: каталог и условия для детей');
    expect(compact).toContain('Отдельных семейных туров в каталоге Ведара сейчас нет.');
  });

  it('FAQ, источники с id source-N и текст свёрнутых разделов в HTML без display:none', () => {
    expect(compact).toContain('С какого возраста можно на сплав?');
    expect(compact).toContain('id="source-13"');
    expect(compact).toContain('Музей «Топтыгин и Топтыжка».');
    expect(compact).not.toMatch(/display\s*:\s*none|backdrop-filter|fx-glass/);
    expect(compact).toContain('data-compact');
    expect(plain).not.toContain('data-compact');
  });

  it('таблица заменена строками с теми же ссылками на туры', () => {
    expect(compact).not.toContain('<table');
    expect(compact).toContain('href="/catalog/tours/splav-bystraya"');
    expect(compact).toContain('href="/catalog/tours/lagexp-pitomnik-ezdovykh-sobak-snezhnye-psy"');
    expect(compact).toContain('Камчатка Семейный Рафтинг');
  });

  it('CSS компактного режима не прячет текст', () => {
    const css = readFileSync('app/globals.css', 'utf8');
    const block = css.slice(css.indexOf('Компактная посадочная'), css.indexOf('.landing-article[data-compact] .landing-kuzmich'));
    const noMarkers = block.split('\n').filter((l) => !/details-marker|scrollbar/.test(l)).join('\n');
    expect(noMarkers).not.toMatch(/display:\s*none/);
    expect(block).not.toMatch(/backdrop-filter/);
  });
});
