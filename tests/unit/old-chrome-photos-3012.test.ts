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

  it('auto и псевдоэлементы не трогаются', async () => {
    expect(await build('.a{aspect-ratio:auto}.b::before{aspect-ratio:1}')).not.toContain('@supports');
  });
});
