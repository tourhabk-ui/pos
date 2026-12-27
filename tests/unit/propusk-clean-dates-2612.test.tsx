/**
 * Регрессия 26.12.2026: на /propusk-ustoj-m-vilyuchinskij-pereval нет устаревших
 * летних, осенних и 2023 дат.
 * Владелец 26.12: «Оставить страницу /propusk-ustoj-m-vilyuchinskij-pereval, но вычистить все старые летние, осенние и 2023 даты».
 */
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { landingBySlug } from '@/lib/landings/landings';
import { buildPropuskStatus, propuskHowToJsonLd } from '@/lib/landings/propusk-status';
import { PropuskAccessTable, PropuskFactChips, PropuskLiveStatus } from '@/components/landings/PropuskHeroBlocks';
import type { CurrentSafetyStatus } from '@/lib/safety/current-status';

const SLUG = 'propusk-ustoj-m-vilyuchinskij-pereval';

const STALE: Array<[string, RegExp]> = [
  ['15 июля', /15\s+июля/i],
  ['июль 2026', /июл[ея]\s+2026/i],
  ['15.07.2026', /15\.07\.2026/],
  ['05.07.2026 / 14.07.2026', /(?:05|14)\.07\.2026/],
  ['летние новости Кам 24', /kam24\.ru\/news\/main\/202607/],
  ['2023', /2023/],
  ['20.04.2023', /20\.04\.2023/],
  ['02.11.2026', /02\.11\.2026/],
  ['осенний период', /осенн/i],
  ['19.12.2026', /19\.12\.2026/],
];

function staleHits(text: string): string[] {
  return STALE.filter(([, re]) => re.test(text)).map(([name]) => name);
}

const safetyWith = (over: Partial<CurrentSafetyStatus>): CurrentSafetyStatus =>
  ({ dataUpdatedAt: null, feedTitles: [], feedCount: 0, hasAlert: false, maxSeverity: 0, topTitle: null, ...over }) as unknown as CurrentSafetyStatus;

describe('/propusk-ustoj-m-vilyuchinskij-pereval без устаревших дат (26.12.2026)', () => {
  it('текст, заголовок, описание и источники записи не содержат устаревших дат', () => {
    const l = landingBySlug(SLUG);
    const text = [l.title, l.description, l.h1, l.before, l.after].join('\n');
    expect(staleHits(text)).toEqual([]);
    expect(l.date).toBe('2026-12-26');
  });

  it('сноски в тексте и список источников совпадают по номерам', () => {
    const l = landingBySlug(SLUG);
    const all = `${l.before}\n${l.after}`;
    const at = all.indexOf('## Источники');
    expect(at).toBeGreaterThan(0);
    const refs = [...new Set([...all.slice(0, at).matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
    const listed = [...all.slice(at).matchAll(/^(\d+)\.\s/gm)].map((m) => Number(m[1]));
    expect(listed).toEqual(listed.map((_, i) => i + 1));
    expect(refs).toEqual(listed);
  });

  it('видимые блоки статуса, чипов и таблицы и HowTo JSON-LD без устаревших дат', () => {
    const variants = [
      buildPropuskStatus({ weather: null, safety: null, closure: null }),
      buildPropuskStatus({ weather: null, safety: safetyWith({}), closure: null }),
      buildPropuskStatus({ weather: null, safety: safetyWith({ feedTitles: ['Штормовое предупреждение'], feedCount: 1 }), closure: null }),
      buildPropuskStatus({ weather: null, safety: safetyWith({ feedTitles: ['a', 'b'], feedCount: 2 }), closure: null }),
    ];
    for (const status of variants) {
      const { container, unmount } = render(
        <>
          <PropuskLiveStatus status={status} />
          <PropuskFactChips />
          <PropuskAccessTable />
        </>,
      );
      expect(staleHits(container.textContent ?? '')).toEqual([]);
      unmount();
    }
    expect(staleHits(JSON.stringify(propuskHowToJsonLd()))).toEqual([]);
  });

  it('актуальный порядок оформления и контакты сохранены', () => {
    const l = landingBySlug(SLUG);
    const text = `${l.before}\n${l.after}`;
    for (const keep of [
      'ustoym.ru',
      'Propusk@ustoy-m.ru',
      'ustoym@yandex.ru',
      '+7 (4152) 305-307',
      'пункту 2.9 регламента',
      'gosuslugi41.ru',
      'Зелёная кнопка',
      'ул. Завойко, 33',
      'visit@park-vulcany.ru',
      '](/svodka)',
      '/catalog/tours/lagexp-k-gamulam-na-vilyuchinskij-pereval',
    ]) {
      expect(text, keep).toContain(keep);
    }
  });
});
