/**
 * Подвал на телефоне: три группы свёрнуты в <details> (без open, без hidden и
 * display:none), все ссылки остаются в серверной разметке, три кнопки
 * безопасности и SOS на виду (слово владельца 05.12).
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { Footer } from '@/components/layout/Footer';
import { PLATFORM_LINKS, LEGAL_LINKS } from '@/lib/navigation/platform-links';
import { featuredGuideLandings } from '@/lib/landings/landings';

const html = renderToStaticMarkup(<Footer />);
const doc = new DOMParser().parseFromString(html, 'text/html');

describe('подвал: свёрнутые группы', () => {
  it('три <details> без open; счётчики совпадают со списками', () => {
    const groups = [...doc.querySelectorAll('footer details[data-footer-group], details[data-footer-group]')];
    expect(groups.map((g) => g.getAttribute('data-footer-group'))).toEqual(['platform', 'legal', 'guide']);
    for (const g of groups) expect(g.hasAttribute('open')).toBe(false);
    const summ = groups.map((g) => g.querySelector('summary')!.textContent!.replace(/\s+/g, ' ').trim());
    expect(summ).toEqual([
      `Платформа · ${PLATFORM_LINKS.length}`,
      `Правовые документы · ${LEGAL_LINKS.length}`,
      `Гид по Камчатке · ${featuredGuideLandings().length}`,
    ]);
  });

  it('все ссылки реестров в SSR внутри <details>, без hidden/display:none', () => {
    const inside = new Set([...doc.querySelectorAll('details a')].map((a) => a.getAttribute('href')));
    for (const l of [...PLATFORM_LINKS, ...LEGAL_LINKS]) expect(inside.has(l.href), l.href).toBe(true);
    for (const l of featuredGuideLandings()) expect(inside.has(l.path), l.path).toBe(true);
    expect(html).not.toMatch(/\shidden(=|\s|>)|display\s*:\s*none/);
  });

  it('на виду: кнопки безопасности, SOS, адрес, оговорка; 112 в подвал не добавлен', () => {
    const outside = [...doc.querySelectorAll('a')].filter((a) => !a.closest('details'));
    const hrefs = outside.map((a) => a.getAttribute('href'));
    for (const h of ['/safety', '/emergency', '/register', '/sos']) expect(hrefs).toContain(h);
    expect(html).toContain('Не является туроператором');
    expect(html).not.toContain('tel:112');
  });

  it('CSS: сворачивание до 767 px включительно, колонки с 768', () => {
    const css = readFileSync('app/globals.css', 'utf-8');
    expect(css).toContain('@media (max-width: 767px)');
    expect(css).toContain('@media (min-width: 768px)');
    expect(css).toContain('.footer-group::details-content');
    expect(css).toMatch(/\.footer-sos\s*\{[^}]*min-height: 44px/);
  });
});
