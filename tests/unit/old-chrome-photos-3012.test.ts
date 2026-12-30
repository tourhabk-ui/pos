// @vitest-environment node
/**
 * Снимки в старом Chrome (экран в машине, владелец 30.12: «фото не грузятся ни
 * у мест, ни у маршрутов»). Судится готовый CSS той цепочки, что в сборке:
 * Tailwind → autoprefixer → наш шаг.
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import postcss, { type AcceptedPlugin } from 'postcss';

const load = createRequire(import.meta.url);

async function build(css: string, classes = ''): Promise<string> {
  const { plugins } = load('../../postcss.config.js') as { plugins: Record<string, unknown> };
  const chain = Object.keys(plugins).map((name) => {
    const make = load(name) as (o?: unknown) => AcceptedPlugin;
    return name === 'tailwindcss' ? make({ content: [{ raw: classes }], corePlugins: { preflight: false } }) : make();
  });
  return (await postcss(chain).process(css, { from: undefined })).css.replace(/\s+/g, ' ');
}

describe('стили для Chrome младше 88', () => {
  it('inset-0 доходит до браузера четырьмя сторонами', async () => {
    const css = await build('@tailwind utilities;', 'absolute inset-0 lg:inset-0');
    expect(css).not.toMatch(/[ ;{]inset:/);
    expect(css.match(/top: 0px; right: 0px; bottom: 0px; left: 0px/g)).toHaveLength(2);
  });

  it('стороны разные и !important — порядок верх, право, низ, лево', async () => {
    expect(await build('.a{inset:1px calc(2px + 3px) !important}'))
      .toContain('top:1px !important;right:calc(2px + 3px) !important;bottom:1px !important;left:calc(2px + 3px) !important');
  });

  it('aspect-ratio остаётся, а рядом — распорка только для тех, кто его не знает', async () => {
    const css = await build('@tailwind utilities;', 'aspect-video sm:aspect-[4/3]');
    expect(css).toContain('aspect-ratio: 16 / 9');
    expect(css.match(/@supports not \(aspect-ratio: 1 \/ 1\)/g)).toHaveLength(2);
    expect(css).toMatch(/\.aspect-video:not\(\.flex-col\)::before \{ content: ""; float: left; padding-top: 56\.25% \}/);
    // Распорка широкого экрана лежит внутри своего @media.
    expect(css).toMatch(/@media \(min-width: 640px\) \{.*padding-top: 75%/);
  });

  it('отступы строк flex: класс называет число, раскладка одна, новый браузер их не видит', async () => {
    const css = await build('@tailwind utilities;', 'flex gap-2 gap-1.5 sm:gap-3 gap-x-4');
    const guard = '@supports (not (inset: 0)) and (not (appearance: none))';
    expect(css).toContain(`${guard} { .gap-2 > * { --gx: 0.5rem; --gy: 0.5rem } }`);
    expect(css).toContain('.gap-1\\.5 > * { --gx: 0.375rem; --gy: 0.375rem }');
    expect(css).toContain('.gap-x-4 > * { --gx: 1rem }');
    expect(css).toMatch(/@media \(min-width: 640px\) \{ \.sm\\:gap-3 \{ gap: 0\.75rem \} @supports [^{]*\{ \.sm\\:gap-3 > \*/);
    // Раскладка — один раз и раньше чисел: иначе ноль по умолчанию перебил бы их.
    expect(css.match(/--gx: 0px/g)).toHaveLength(1);
    expect(css.indexOf('--gx: 0px')).toBeLessThan(css.indexOf('--gx: 0.5rem'));
    // Ни один отступ не стоит вне условия.
    const outside = postcss.parse(css);
    outside.walkAtRules('supports', (a) => { a.remove(); });
    expect(outside.toString()).not.toMatch(/margin|--g[xy]/);
  });

  it('раскладка: сетка не тронута, значок с текстом отодвинут, столбик получает отступ снизу', async () => {
    const css = await build('@tailwind utilities;', 'gap-2');
    const sheet = postcss.parse(css);
    const margins: Record<string, string[]> = {};
    sheet.walkDecls(/^margin-/, (d) => { const r = d.parent as postcss.Rule; for (const s of r.selectors) (margins[s] ??= []).push(`${d.prop}:${d.value}`); });
    const all = Object.keys(margins);
    expect(all.length).toBeGreaterThan(0);
    for (const s of all) expect(s).toContain(':not([class*="grid"])');
    const one = (part: string) => margins[all.find((s) => s.includes(part))!];
    expect(one('> svg:only-child:not(.lucide-arrow-right)')).toEqual(['margin-right:var(--gx)']);
    expect(one('> svg.lucide-chevron-right:only-child')).toEqual(['margin-left:var(--gx)']);
    expect(one('.flex-col > :not(:last-child)')).toEqual(['margin-bottom:var(--gy)']);
  });

  it('направление меняется на любой ширине, и раскладка меняется там же', async () => {
    const sheet = postcss.parse(await build('@tailwind utilities;', 'gap-2 lg:flex-row sm:flex-col max-lg:flex-col sm:flex-row-reverse'));
    const seen: Record<string, string> = {};
    sheet.walkRules(/^\[class\*="gap-"\].*flex-(?:row|col)[^ ]* > :not\(:last-child\)/, (r) => {
      const media = r.parent?.parent as postcss.AtRule;
      if (media.type !== 'atrule' || r.selector.includes('.flex-wrap')) return;
      const name = /\.((?:max-)?(?:sm|lg)\\:flex-(?:row-reverse|row|col))/.exec(r.selector)![1]!.replace('\\', '');
      seen[`${name} ${media.params}`] = r.nodes.map(String).join(';').replace(/\s/g, '');
    });
    expect(seen).toEqual({
      'lg:flex-row (min-width: 1024px)': 'margin-right:var(--gx);margin-bottom:0',
      'sm:flex-col (min-width: 640px)': 'margin-right:0;margin-bottom:var(--gy)',
      'max-lg:flex-col not all and (min-width: 1024px)': 'margin-right:0;margin-bottom:var(--gy)',
      'sm:flex-row-reverse (min-width: 640px)': 'margin-right:0;margin-bottom:0;margin-left:var(--gx)',
    });
  });

  it('своё правило с flex и gap: строка — справа, столбик — снизу, сетка — ничего', async () => {
    const row = await build('.a{display:flex;gap:4px 10px}');
    expect(row).toMatch(/\.a > :not\(:last-child\)[^{]*\{ ?margin-right: ?10px/);
    expect(row).not.toContain('margin-bottom');
    expect(await build('.b{display:flex;flex-direction:column;gap:6px}')).toMatch(/\{ ?margin-bottom: ?6px/);
    expect(await build('.c{display:grid;gap:6px}.d{display:flex;gap:0}')).not.toContain('@supports');
  });

  it('auto и псевдоэлементы не трогаются', async () => {
    expect(await build('.a{aspect-ratio:auto}.b::before{aspect-ratio:1}')).not.toContain('@supports');
  });
});
