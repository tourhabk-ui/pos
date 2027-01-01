/**
 * Текст безопасности читается с телефона (01.01).
 *
 * Сроки предупреждений на /safety были набраны 8,5 пикселями, подписи пульса
 * вулканов — 7,5, советы в окне опасной зоны — 10. Это читают на улице, на
 * ходу, в перчатках. Запрет: в экранах обстановки нет текста мельче 12 px.
 * Не судятся подписи внутри рисунка радара (.rn, .rk): они в единицах viewBox,
 * и подпись кольца намеренно сноска (radar-coastline.test.ts).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LIVE_STATUS_CSS, SeismicPulse } from '@/components/safety/LiveStatus';

const SCREENS = [
  'app/safety/_SafetyClient.tsx', 'app/safety/offline/page.tsx', 'app/safety/incidents/page.tsx',
  'components/safety/GeofenceAlert.tsx', 'components/safety/SafetyWarnings.tsx', 'components/safety/IncidentsBoard.tsx',
];

/** Размер текста из правил CSS: `font-size:` и сокращённое `font:`. */
function sizes(css: string): Array<{ rule: string; px: number }> {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selector, body]) =>
    [...body!.matchAll(/(?:font-size:|font:[^;]*?\s)([\d.]+)px/g)].map((m) => ({ rule: selector!.trim(), px: Number(m[1]) })));
}

/** Лента главной: её вид меняется только по слову владельца. На /safety её перекрывают правила .kh-safety. */
const HOME_TICKER = ['.kh-live .alerts .adesc', '.kh-live .alerts .ago', '.kh-live .ticker-more'];

describe('текст безопасности — от 12 px', () => {
  it('стили живой обстановки', () => {
    const all = sizes(LIVE_STATUS_CSS);
    expect(all.length).toBeGreaterThan(20);
    const small = all.filter(({ rule, px }) => px < 12 && !/\.(rn|rk)$/.test(rule));
    expect(small.map((x) => x.rule).sort()).toEqual([...HOME_TICKER].sort());
    for (const rule of HOME_TICKER) {
      const own = all.find((x) => x.rule === rule.replace('.kh-live ', '.kh-live.kh-safety '));
      expect(own?.px, rule).toBeGreaterThanOrEqual(12);
    }
  });

  it.each(SCREENS)('%s', (file) => {
    const src = readFileSync(file, 'utf8');
    const px = [...src.matchAll(/text-\[([\d.]+)px\]|fontSize: '?([\d.]+)/g)].map((m) => Number(m[1] ?? m[2]));
    expect(px.filter((n) => n < 12)).toEqual([]);
  });
});

it.each([[1, '1 толчок'], [3, '3 толчка'], [5, '5 толчков']])('пульс: %i — «%s»', (n, words) => {
  const events = Array.from({ length: n }, () => ({ magnitude: 4.9, depth: 10, time: '2027-01-01T00:00:00Z', place: 'Камчатка' }));
  expect(renderToStaticMarkup(createElement(SeismicPulse, { events: events as never, source: 'КБГС РАН' }))).toContain(words);
});
