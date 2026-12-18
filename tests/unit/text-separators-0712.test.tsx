// @vitest-environment jsdom
/**
 * Подписи не слипаются в тексте страницы (план Firecrawl 07.12, решение
 * владельца «Да, делаем», условия Эскиза).
 *
 * Firecrawl и любой извлекатель текста без CSS склеивали соседние подписи:
 * «761998865443322», «100 км250 км500 кмС», «от Петропавловска12 км»,
 * «Шивелучпепел до 12 кморанж.оранж.», «км/ч08.12», «страницуОбновить»,
 * «mcpСкопировать». Разделители — sr-only (absolute, вне flex/gap и сетки),
 * в SVG — пробел в <text> и «север» в <desc>. Видимый текст не меняется.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { render, cleanup, fireEvent } from '@testing-library/react';
import React from 'react';
import { DeskVolcanoBoard } from '@/components/homepage/desk/DeskVolcanoBoard';
import { RadarScope } from '@/components/safety/LiveStatus';
import { CopyButton } from '@/components/mcp/CopyButton';

afterEach(cleanup);

const read = (p: string) => readFileSync(p, 'utf8');
/** Код без комментариев: в комментариях правки упоминаются <main> и sr-only. */
const code = (p: string) => read(p).replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
/** Видимый текст: без sr-only узлов. */
function visibleText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll('.sr-only, desc, title').forEach((n) => n.remove());
  return clone.textContent ?? '';
}

describe('табло вулканов главной', () => {
  const board = () => render(
    <DeskVolcanoBoard
      volcanoes={{
        sources: 'Источники — KVERT, КФ ЕГС.', complete: true, more: 0,
        items: [
          { name: 'Шивелуч', ash: 'оранжевый', ashKm: 12, tremor: 'оранжевый', level: 'orange', ashCode: 'orange', tremorCode: 'orange' },
          { name: 'Вулкан Крашенинникова', ash: 'жёлтый', ashKm: 6, tremor: 'жёлтый', level: 'yellow', ashCode: 'yellow', tremorCode: 'yellow' },
        ],
      }}
    />,
  );

  it('строка читается через разделители, без склейки', () => {
    const { container } = board();
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/Шивелучпепел|кморанж|оранж\.оранж|кмжёлтый|жёлтыйжёлтый|ВулканПепел/);
    expect(text).toContain('Шивелуч, пепел до 12 км, пепел: оранж.; КФ ЕГС: оранж.');
  });

  it('видимый текст тот же, что до правки', () => {
    const { container } = board();
    const rows = [...container.querySelectorAll('[role="row"]')].map(visibleText);
    expect(rows[0]).toBe('ВулканПепелКФ ЕГС');
    expect(rows[1]).toBe('Шивелучпепел до 12 кморанж.оранж.');
  });

  it('разделители — только sr-only (absolute), не видимые «·»', () => {
    const src = read('components/homepage/desk/DeskVolcanoBoard.tsx');
    expect(src).not.toMatch(/[>}]\s*·\s*</);
    expect((src.match(/className="sr-only"/g) ?? []).length).toBeGreaterThanOrEqual(7);
  });
});

describe('радар /safety', () => {
  const radar = () => render(
    <div className="kh-live">
      <RadarScope hazards={[]} center={{ lat: 53.0167, lng: 158.65, label: 'Петропавловск-Камчатский' }} />
    </div>,
  );

  it('кольца и север: «100 км 250 км 500 км север С», а не «кмС»', () => {
    const { container } = radar();
    const svg = container.querySelector('svg')!;
    const text = (svg.textContent ?? '').replace(/\s+/g, ' ').trim();
    expect(text).toBe('100 км 250 км 500 км север С');
    // Видимая буква — прежняя «С», «север» только в <desc>.
    const n = [...svg.querySelectorAll('text')].find((t) => t.textContent === 'С');
    expect(n).toBeTruthy();
    expect(n!.parentElement?.querySelector('desc')?.textContent?.trim()).toBe('север');
  });

  it('центр и легенда — с разделителями', () => {
    const { container } = radar();
    const text = container.textContent ?? '';
    expect(text).toContain('Центр: Петропавловск-Камчатский. ');
    expect(text).not.toMatch(/КамчатскийМоё/);
    expect(text).toContain('критично, опасно, внимание. ');
    expect(text).not.toMatch(/критичноопасно|опасновнимание/);
  });

  it('в SVG нет sr-only (там он не работает)', () => {
    const src = code('components/safety/LiveStatus.tsx');
    const svg = src.slice(src.indexOf('<svg'), src.indexOf('</svg>'));
    expect(svg).not.toMatch(/sr-only/);
  });
});

describe('чипы каталога', () => {
  const src = read('components/marketplace/MarketplaceClient.tsx');
  it('у чипа видимое название и число, между чипами — разделитель', () => {
    expect((src.match(/<span className="sr-only">, <\/span>/g) ?? []).length).toBeGreaterThanOrEqual(2);
    // Слово вида видно на каждом чипе (разбор 390×844, 11.12): не только число.
    expect(src).toMatch(/<span className="whitespace-nowrap">\{label\} <span className="tabular-nums">\{c\.count\}<\/span><\/span>/);
    expect(src).not.toMatch(/speaks && !on/);
  });
});

describe('факты героя места и дни сводки', () => {
  it('«от Петропавловска: 12 км по прямой; …»', () => {
    const src = read('components/places/PlaceHero.tsx');
    expect(src).toMatch(/\{f\.label\}<span className="sr-only">: <\/span>/);
    expect(src).toMatch(/\{f\.value\}<span className="sr-only">; <\/span>/);
  });

  it('дни прогноза /svodka разделены', () => {
    const src = read('app/svodka/page.tsx');
    expect(src).toMatch(/\{weatherPhrase\(d\)\}[\s\S]{0,200}<span className="sr-only">; <\/span>/);
  });
});

describe('кнопки: одна подпись одним узлом, полное — в aria-label', () => {
  it('/mcp: «Скопировать» не липнет к адресу', () => {
    const { container, getByRole } = render(
      <p>Endpoint: <code>https://vedarai.ru/api/mcp</code><CopyButton text="https://vedarai.ru/api/mcp" ariaLabel="Скопировать адрес MCP-сервера https://vedarai.ru/api/mcp" /><span>Claude Code</span><CopyButton text="x" /></p>,
    );
    expect(container.textContent).toBe('Endpoint: https://vedarai.ru/api/mcp Скопировать Claude Code Скопировать ');
    const btn = getByRole('button', { name: /MCP-сервера/ });
    expect(btn.getAttribute('aria-label')).toBe('Скопировать адрес MCP-сервера https://vedarai.ru/api/mcp');
    // Видимая подпись — один текстовый узел, без sr-only.
    expect(visibleText(btn)).toBe('Скопировать');
    expect([...btn.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent)).toEqual(['Скопировать']);
  });

  it('после копирования aria-label снят — aria-live читает «Скопировано»', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => undefined }, configurable: true });
    const { getByRole, findByText } = render(<CopyButton text="x" ariaLabel="Скопировать адрес" />);
    fireEvent.click(getByRole('button'));
    await findByText('Скопировано');
    expect(getByRole('button').getAttribute('aria-label')).toBeNull();
  });

  it('без ariaLabel кнопка как раньше', () => {
    const { getByRole } = render(<CopyButton text="x" />);
    expect(getByRole('button').getAttribute('aria-label')).toBeNull();
  });
});

describe('/places/[id]: <main> и «К содержанию»', () => {
  const src = code('app/places/[id]/_PlaceDetailClient.tsx');
  it('skip-link первым, видим только при фокусе, ведёт на <main>', () => {
    const ret = src.slice(src.indexOf('<a href={`#${PLACE_MAIN_ID}`}'));
    expect(ret.indexOf('К содержанию')).toBeGreaterThan(0);
    expect(ret.indexOf('<Header flat />')).toBeGreaterThan(0);
    expect(ret.indexOf('<a href')).toBeLessThan(ret.indexOf('<Header flat />'));
    expect(src).toMatch(/export const PLACE_MAIN_ID = 'place-content'/);
    // Карточка v2: <main> — настоящая коробка (не display: contents), сам
    // принимает фокус и стоит перед героем. С 19.12 (слово владельца: «шапка /
    // название места / Фото») между <main> и героем стоит блок названия с крошками.
    expect(src).toMatch(/<main id=\{PLACE_MAIN_ID\} tabIndex=\{-1\}[^>]*>[\s\S]*?<PlaceHero/);
    const main = src.indexOf('<main id={PLACE_MAIN_ID}');
    expect(src.indexOf('data-place-breadcrumbs', main)).toBeLessThan(src.indexOf('<PlaceHero', main));
    expect(src).not.toMatch(/<main className="contents">/);
    expect(src).toMatch(/focus:min-h-\[44px\]/);
    expect(src).toMatch(/PLACE_SKIP_LINK_CLASS =\s*'sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3/);
    expect((src.match(/<main\b/g) ?? []).length).toBe(1);
    expect((src.match(/<\/main>/g) ?? []).length).toBe(1);
  });

  it('H1 один: компактный герой без текста, H1 — у карточки под снимком', () => {
    const hero = read('components/places/PlaceHero.tsx');
    expect((hero.match(/<h1\b/g) ?? []).length).toBe(1);
    expect(hero).toMatch(/\{!compact && \(\s*<div className="relative px-4 pt-3 pb-1/);
    expect((src.match(/<h1\b/g) ?? []).length).toBe(1);
  });
});
