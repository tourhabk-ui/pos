/**
 * Свёртка блока «Безопасность маршрута сегодня» (слово владельца 04.12 19:09
 * PST: «свернем на 2 строчки с возможностью развернуть кнопкой»). Проверяется
 * готовая разметка через DOM, а не разбор исходника:
 *  - закрытие и запрет выхода видны ВНЕ <details>;
 *  - скрытая часть — только нативный <details> без `open`, без своего скрытия,
 *    а весь текст при этом в серверном HTML;
 *  - две почти одинаковые сводки одного парка склеены в одну, «+N» нет;
 *  - красная плашка — только у настоящего закрытия, и со словом.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import TourSafetyToday from '@/components/tours/TourSafetyToday';
import {
  buildClosureRow, buildVolcanoRow, buildWarningRow, buildWeatherRow, parkShortName, safetyFoldSummary,
  type ParkAlertRow, type TourSafetyToday as Data,
} from '@/lib/tours/tour-safety-today';

const NOW = Date.parse('2026-12-05T00:00:00Z');
const PARK = 'Национальный парк «Вулканы Камчатки» — «Ключевской»';

const alert = (over: Partial<ParkAlertRow>): ParkAlertRow => ({
  park_slug: 'volcanoes-klyuchevskoy', park_name: PARK, alert_type: 'park_closure',
  title: 'Маршруты закрыты на осенний период', external_id: null, source_url: null,
  basis_title: 'Турпортал Камчатского края', basis_url: null, at_iso: '2026-12-03T04:12:00.000Z', ...over,
});

const rowsAround = (closure: ReturnType<typeof buildClosureRow>, warn?: ReturnType<typeof buildWarningRow>): Data => ({
  checkedAt: '2026-12-05T00:00:00.000Z',
  rows: [
    ...(closure ? [closure] : []),
    warn ?? buildWarningRow(null, [], [], NOW),
    buildVolcanoRow([], NOW),
    buildWeatherRow(null, true),
  ],
});

function dom(html: string): Document {
  return new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
}

describe('склейка закрытий парка', () => {
  const dup = [
    alert({ at_iso: '2026-11-20T00:52:00.000Z', title: 'Маршруты закрыты на осенний период.' }),
    alert({ at_iso: '2026-12-03T04:12:00.000Z' }),
  ];

  it('две почти одинаковые сводки одного парка — один пункт, позднейший', () => {
    const row = buildClosureRow(dup, null)!;
    expect(row.items).toHaveLength(1);
    expect(row.items[0].at).toBe('2026-12-03T04:12:00.000Z');
    expect(safetyFoldSummary(rowsAround(row)).more).toBe(0);
  });

  it('разные парки с одной сводкой — один пункт, парки названы вместе', () => {
    const row = buildClosureRow([alert({}), alert({ park_slug: 'b', park_name: 'Быстринский парк' })], null)!;
    expect(row.items).toHaveLength(1);
    expect(row.items[0].parks).toEqual(['Ключевской', 'Быстринский парк']);
  });

  it('настоящее закрытие вытесняет «статус не известен» того же парка', () => {
    const row = buildClosureRow([alert({ alert_type: 'park_status_unknown', title: 'Сведений нет', at_iso: '2026-12-04T00:00:00.000Z' }), alert({})], null)!;
    expect(row.tone).toBe('closed');
    expect(row.items).toHaveLength(1);
    expect(row.items[0].kind).toBe('closure');
  });

  it('разные закрытия остаются разными: «+N» считает остальные', () => {
    const row = buildClosureRow([alert({}), alert({ park_slug: 'c', park_name: 'Южно-Камчатский парк', title: 'Дороги закрыты' })], null)!;
    expect(row.items).toHaveLength(2);
    expect(safetyFoldSummary(rowsAround(row)).more).toBe(1);
  });
});

describe('safetyFoldSummary', () => {
  it('короткое имя парка — кусок после тире', () => {
    expect(parkShortName(PARK)).toBe('Ключевской');
    expect(parkShortName('Кроноцкий заповедник')).toBe('Кроноцкий заповедник');
  });

  it('закрытие: плашка «Закрыт», что закрыто, время сводки и источник', () => {
    const f = safetyFoldSummary(rowsAround(buildClosureRow([alert({})], null)));
    expect(f).toMatchObject({ tone: 'closed', badge: 'Закрыт', what: 'Закрытие парка Ключевской', more: 0, at: '2026-12-03T04:12:00.000Z', source: 'Турпортал Камчатского края' });
  });

  it('спокойно: без плашки; нет связи с парком и все данные пусты — «Нет данных» серым', () => {
    const calm = safetyFoldSummary(rowsAround(buildClosureRow([alert({ alert_type: null, title: null })], '2026-12-05T00:00:00.000Z')));
    expect(calm).toMatchObject({ tone: 'calm', badge: null, what: 'Закрытия парка Ключевской сейчас нет' });
    const none = safetyFoldSummary(rowsAround(null));
    expect(none).toMatchObject({ tone: 'nodata', badge: 'Нет данных', what: 'По месту, вулкану и погоде' });
  });

  it('тур без привязки к парку, но предупреждения прочитаны: не «Нет данных» и не чужой источник под фразой про парк', () => {
    const calmWarn = buildWarningRow({ active_alerts: [], rs_at: '2026-12-04T23:30:00Z' }, [], [], NOW);
    const f = safetyFoldSummary(rowsAround(null, calmWarn));
    expect(f.badge).toBeNull();
    expect(f.what).toBe('Закрытие парка не проверено: тур не привязан к парку');
    expect(f.at).toBeNull();
    expect(f.sourceNote).toContain('Подробнее');
    const html = renderToStaticMarkup(<TourSafetyToday data={rowsAround(null, calmWarn)} />);
    const src = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').querySelector('[data-safety-fold-line="source"]')!;
    expect(src.textContent).toContain('в «Подробнее»');
    expect(src.querySelector('time')).toBeNull();
  });

  it('«статус парка не известен» — не «Закрыт»', () => {
    const f = safetyFoldSummary(rowsAround(buildClosureRow([alert({ alert_type: 'park_status_unknown', title: 'Сведений нет' })], null)));
    expect(f.badge).toBe('Нет данных');
    expect(f.tone).toBe('nodata');
  });

  it('запрет выхода из предупреждений поднимается в свёртку; обычное предупреждение — нет', () => {
    const warn = buildWarningRow({ active_alerts: ['Запрет выхода в горы', 'Сильный ветер'], rs_at: '2026-12-04T23:30:00Z' }, [], [], NOW);
    const f = safetyFoldSummary(rowsAround(buildClosureRow([alert({})], null), warn));
    expect(f.alerts.map((a) => a.text)).toEqual(['Запрет выхода в горы']);
  });
});

describe('разметка свёртки', () => {
  const warn = buildWarningRow({ active_alerts: ['Запрет выхода в горы', 'Сильный ветер'], rs_at: '2026-12-04T23:30:00Z' }, [], [], NOW);
  const html = renderToStaticMarkup(<TourSafetyToday data={rowsAround(buildClosureRow([alert({})], null), warn)} />);
  const doc = dom(html);
  const details = doc.querySelector('details')!;

  it('<details> один, закрыт по умолчанию, без `open`', () => {
    expect(doc.querySelectorAll('details')).toHaveLength(1);
    expect(details.hasAttribute('open')).toBe(false);
    expect(details.querySelector(':scope > summary')).not.toBeNull();
  });

  it('H2 — видимый заголовок вне <details>, первый в блоке; id сохранены', () => {
    const h2 = doc.querySelector('h2')!;
    expect(h2.textContent).toBe('Безопасность маршрута сегодня');
    expect(details.contains(h2)).toBe(false);
    expect(doc.querySelector('section')!.firstElementChild).toBe(h2);
    expect(h2.id).toBe('tour-safety-today-h2');
    expect(doc.querySelector('section')!.id).toBe('safety-today');
  });

  it('закрытие, время, источник и запрет выхода — вне <details>', () => {
    const outside = [...doc.querySelector('section')!.children].filter((e) => e !== details).map((e) => e.textContent).join(' | ');
    expect(outside).toContain('Закрыт');
    expect(outside).toContain('Закрытие парка Ключевской');
    expect(outside).toContain('03.12.2026');
    expect(outside).toContain('Турпортал Камчатского края');
    expect(outside).toContain('Запрет выхода в горы');
    expect(details.textContent).not.toContain('Закрытие парка Ключевской |');
  });

  it('полный текст всех строк — в серверном HTML внутри #tour-safety-today-full', () => {
    const full = doc.querySelector('#tour-safety-today-full')!;
    expect(details.contains(full)).toBe(true);
    expect(full.querySelectorAll('[data-safety-row]')).toHaveLength(4);
    expect(full.textContent).toContain('Маршруты закрыты на осенний период');
    expect(full.textContent).toContain('Сильный ветер');
    expect(full.textContent).toContain('Это обстановка на сегодня, а не прогноз');
  });

  it('скрытие — только нативное: ни hidden, ни своего display:none/visibility в разметке; кнопка — summary', () => {
    expect(html).not.toMatch(/display:\s*none|visibility:\s*hidden|\bhidden(=|\s|>)/);
    expect(doc.querySelector('[hidden]')).toBeNull();
    expect(doc.querySelector('summary')!.getAttribute('aria-controls')).toBe('tour-safety-today-full');
    expect(doc.querySelector('script')).toBeNull();
  });

  it('ссылки источников — только внутри раскрытого текста: клик по ним не сворачивает блок', () => {
    const withLink = renderToStaticMarkup(<TourSafetyToday data={rowsAround(buildClosureRow([alert({ basis_url: 'https://visitkamchatka.ru/news/x' })], null))} />);
    const d = dom(withLink);
    expect(d.querySelector('summary a')).toBeNull();
    expect(d.querySelector('#tour-safety-today-full a')!.getAttribute('href')).toContain('visitkamchatka.ru');
  });

  it('спокойный и «нет данных» виды: красной плашки нет', () => {
    const calm = renderToStaticMarkup(<TourSafetyToday data={rowsAround(buildClosureRow([alert({ alert_type: null, title: null })], null))} />);
    expect(dom(calm).querySelector('.safety-badge')).toBeNull();
    expect(dom(calm).querySelector('section')!.getAttribute('data-tone')).toBe('calm');
    const nodata = dom(renderToStaticMarkup(<TourSafetyToday data={rowsAround(null)} />));
    expect(nodata.querySelector('.safety-badge--nodata')!.textContent).toBe('Нет данных');
    expect(nodata.querySelector('.safety-badge--closed')).toBeNull();
  });
});
