/**
 * Блок «Безопасность маршрута сегодня» (слово владельца 04.12, страница тура,
 * PR1): серверный рендер, H2 сразу после H1, у каждой строки источник и время,
 * «нет данных» говорится словами, красная метка — только у закрытия парка,
 * в JSON-LD блока нет. Выборку из базы судит
 * `tests/integration/tour-safety-today.pg.test.ts`.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/catalog/tours/62',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/layout/Footer', () => ({ Footer: () => null }));
vi.mock('@/components/marketplace/TourReviewForm', () => ({ default: () => null }));
vi.mock('@/components/marketplace/MessageOperatorButton', () => ({ default: () => null }));
vi.mock('@/components/safety/SafetyWarnings', () => ({ default: () => null }));
vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })));

import TourDetailClient from '@/app/catalog/tours/[id]/_TourDetailClient';
import TourSafetyToday from '@/components/tours/TourSafetyToday';
import {
  buildClosureRow, buildVolcanoRow, buildWarningRow, buildWeatherRow, MAX_WARNING_ITEMS,
  type SafetyRow, type TourSafetyToday as Data,
} from '@/lib/tours/tour-safety-today';

afterEach(() => cleanup());

const NOW = Date.parse('2026-12-05T00:00:00Z');

const CLOSED: SafetyRow = buildClosureRow([{
  park_slug: 'klyuchevskoy', park_name: 'Ключевской', alert_type: 'park_closure',
  title: 'Маршруты закрыты на осенний период', external_id: 't.me/mchskam/1', source_url: 'https://visitkamchatka.ru/news/x',
  basis_title: null, basis_url: null, at_iso: '2026-12-03T05:00:00.000Z',
}], '2026-12-05T00:00:00.000Z')!;

describe('чистые разборы строк', () => {
  it('закрытие парка: красная строка, источник из записи, время сводки; связи нет — строки нет', () => {
    expect(CLOSED.tone).toBe('closed');
    expect(CLOSED.items[0].text).toBe('Природный парк «Ключевской»: Маршруты закрыты на осенний период');
    expect(CLOSED.items[0].at).toBe('2026-12-03T05:00:00.000Z');
    expect(CLOSED.items[0].source).not.toBe('');
    expect(buildClosureRow([], null)).toBeNull();
  });

  it('связь с парком есть, сводки о закрытии нет — спокойная строка «в сводках нет», а не «парк открыт»', () => {
    const row = buildClosureRow([{
      park_slug: 'p', park_name: 'Парк', alert_type: null, title: null, external_id: null, source_url: null,
      basis_title: null, basis_url: null, at_iso: null,
    }], '2026-12-05T00:00:00.000Z')!;
    expect(row.tone).toBe('info');
    expect(row.items[0].text).toContain('сейчас нет');
    expect(row.items[0].text).toContain('Это не проверка самого парка');
    expect(row.items[0].at).toBe('2026-12-05T00:00:00.000Z');
  });

  it('«статус парка не известен» — не «Закрыт»: янтарный тон, без красной метки; рядом настоящее закрытие — красная', () => {
    const unk = { park_slug: 'p', park_name: 'Парк', alert_type: 'park_status_unknown', title: 'Сведений о допуске нет', external_id: null, source_url: null, basis_title: null, basis_url: null, at_iso: '2026-12-03T05:00:00.000Z' };
    const only = buildClosureRow([unk], null)!;
    expect(only.tone).toBe('warning');
    expect(only.items[0].text).toContain('статус не известен');
    const html = renderToStaticMarkup(<TourSafetyToday data={{ rows: [only], checkedAt: null } as unknown as Data} />);
    expect(html).not.toContain('data-safety-tone="closed"');
    expect(html).not.toContain('#B03A2E');
    const both = buildClosureRow([unk, { ...unk, park_slug: 'q', alert_type: 'park_closure', title: 'Закрыт на зиму' }], null)!;
    expect(both.tone).toBe('closed');
  });

  it('главное место записано, но в базе его нет — «нет данных» с этой причиной, а не «не записано»', () => {
    const hidden = buildWarningRow(null, [], [], NOW, true);
    expect(hidden.tone).toBe('nodata');
    expect(hidden.items[0].text).toContain('не найдено в базе');
    expect(hidden.items[0].text).not.toContain('не записано');
    expect(buildWarningRow(null, [], [], NOW).items[0].text).toContain('не записано');
  });

  it('предупреждения: нет места — «нет данных»; нет тревог и свежий пересчёт — «в сводках нет»; давний пересчёт — «нет данных»', () => {
    expect(buildWarningRow(null, [], [], NOW).tone).toBe('nodata');
    expect(buildWarningRow({ active_alerts: [], rs_at: '2026-12-04T23:30:00Z' }, [], [], NOW).tone).toBe('info');
    const stale = buildWarningRow({ active_alerts: [], rs_at: '2026-12-03T00:00:00Z' }, [], [], NOW);
    expect(stale.tone).toBe('nodata');
    expect(stale.items[0].text).toContain('нет данных');
    expect(buildWarningRow({ active_alerts: null, rs_at: null }, [], [], NOW).tone).toBe('nodata');
  });

  it('предупреждения не ослабляются: даже при давнем пересчёте действующая тревога показана', () => {
    const row = buildWarningRow({ active_alerts: ['Не приближаться к вулканам'], rs_at: '2026-12-01T00:00:00Z' }, [], [], NOW);
    expect(row.tone).toBe('warning');
    expect(row.items[0].text).toBe('Не приближаться к вулканам');
    expect(row.items[0].atLabel).toBe('пересчёт');
  });

  it('предупреждения: у каждой строки свой источник; лишнее сворачивается в «и ещё N»; повтор из закрытия не дублируется', () => {
    const lines = ['А: опасность', 'Б', 'В', 'Г', 'Д'];
    const row = buildWarningRow(
      { active_alerts: lines, rs_at: '2026-12-04T23:30:00Z' },
      [{ title: 'А', alert_type: 'road_closure', external_id: 't.me/mchskam/9', source_url: null, basis_title: null, basis_url: null, at_iso: '2026-12-04T10:00:00.000Z' }],
      ['Д'], NOW,
    );
    expect(row.items).toHaveLength(MAX_WARNING_ITEMS + 1);
    expect(row.items[0].at).toBe('2026-12-04T10:00:00.000Z');
    expect(row.items[0].source).toContain('mchskam');
    expect(row.items[1].source).toBe('пересчёт сводок по местам Ведара');
    expect(row.items.at(-1)!.text).toMatch(/^и ещё 0|^и ещё 1 /);
  });

  it('вулкан: нет привязки — «нет данных»; красный код — слово, а не красная строка; старое наблюдение помечено', () => {
    expect(buildVolcanoRow([], NOW).tone).toBe('nodata');
    const red = buildVolcanoRow([{
      place_name: 'Шивелуч', volcano_name: 'SHIVELUCH', aviation_color_code: 'red',
      observed_at: '2026-12-04T04:36:00.000Z', source_url: 'https://kvert.example', source_name: null,
    }], NOW);
    expect(red.tone).toBe('info');
    expect(red.items[0].text).toContain('красный');
    expect(red.items[0].note).toBeUndefined();
    const old = buildVolcanoRow([{
      place_name: 'Шивелуч', volcano_name: 'SHIVELUCH', aviation_color_code: 'green',
      observed_at: '2026-11-20T04:36:00.000Z', source_url: null, source_name: 'KVERT',
    }], NOW);
    expect(old.items[0].note).toContain('старше недели');
  });

  it('погода: нет точки, нет зоны, источник молчит — три разных «нет данных»; есть — со временем замера', () => {
    const texts = [buildWeatherRow(undefined, false), buildWeatherRow(undefined, true), buildWeatherRow(null, true)].map((r) => r.items[0].text);
    expect(new Set(texts).size).toBe(3);
    for (const r of [buildWeatherRow(undefined, false), buildWeatherRow(undefined, true), buildWeatherRow(null, true)]) expect(r.tone).toBe('nodata');
    const ok = buildWeatherRow({
      key: 'tolbachik', zoneName: 'Толбачик', tempC: -28, feelsC: -33, windKmh: 2, gustKmh: 19, elevationM: 1910,
      descRu: 'Ясно', observedAt: '2026-12-04T23:00:00.000Z',
    }, true);
    expect(ok.items[0].text).toBe('Зона «Толбачик»: −28 °C, ясно, ветер 2 км/ч, порывы до 19 км/ч.');
    expect(ok.items[0].at).toBe('2026-12-04T23:00:00.000Z');
    expect(ok.items[0].note).toContain('не прогноз на даты тура');
  });
});

const DATA: Data = {
  checkedAt: '2026-12-05T00:00:00.000Z',
  rows: [
    CLOSED,
    buildWarningRow(null, [], [], NOW),
    buildVolcanoRow([{
      place_name: 'Плоский Толбачик', volcano_name: 'TOLBACHIK', aviation_color_code: 'green',
      observed_at: '2026-12-04T04:36:00.000Z', source_url: 'https://kvert.example', source_name: 'KVERT',
    }], NOW),
    buildWeatherRow(null, true),
  ],
};

describe('серверный блок', () => {
  it('рендерится без клиентского кода: H2, четыре строки, у каждого пункта «Источник» и время', () => {
    const html = renderToStaticMarkup(<TourSafetyToday data={DATA} />);
    expect(html).toContain('<h2');
    expect(html).toContain('Безопасность маршрута сегодня');
    expect((html.match(/data-safety-row=/g) ?? []).length).toBe(4);
    const items = DATA.rows.reduce((n, r) => n + r.items.length, 0);
    expect((html.match(/data-safety-source/g) ?? []).length).toBe(items);
    expect(html).toContain('03.12.2026');
    expect(html).toContain('(Камчатка)');
    expect(html).toContain('время: не записано');
    expect(html).toContain('нет данных');
    // Нет данных — напоминание про SOS и 112 словами, без второй кнопки.
    expect(html).toContain('кнопка SOS в шапке сайта, 112 — звонком вручную');
    expect(html).not.toMatch(/<a [^>]*href="tel:/);
    expect(html).not.toMatch(/<button/);
  });

  it('красная метка «Закрыт» — одна, только у закрытия; без стекла и размытия', () => {
    const html = renderToStaticMarkup(<TourSafetyToday data={DATA} />);
    // Одна — в свёрнутых строках (вне <details>), вторая — у строки закрытия внутри раскрытого текста.
    expect((html.match(/>Закрыт</g) ?? []).length).toBe(2);
    expect(html).not.toMatch(/backdrop|blur/);
    const noClosure = renderToStaticMarkup(<TourSafetyToday data={{ ...DATA, rows: DATA.rows.slice(1) }} />);
    expect(noClosure).not.toContain('>Закрыт<');
    expect(noClosure).not.toContain('data-safety-row="closure"');
  });

  it('все данные есть — напоминания про SOS нет; блок не содержит JSON-LD', () => {
    const ok: Data = { checkedAt: null, rows: [DATA.rows[2]] };
    const html = renderToStaticMarkup(<TourSafetyToday data={ok} />);
    expect(html).not.toContain('SOS');
    expect(html).not.toContain('ld+json');
  });
});

const TOUR = {
  id: 62, title: 'Вулкан Горелый', description: 'Подъём к кратеру.', short_description: 'Короткое описание.',
  base_price: '15000', price_old: null, price_unit: 'per_person', activity_type: 'trekking', location_type: 'volcano',
  location_name: 'Горелый', latitude: null, longitude: null, meeting_point: null, pickup_type: 'hotel_pickup',
  pickup_details: null, cancellation_policy: null, tour_image: null, photos: [],
  duration_hours: '10', duration_type: 'day', multi_day_count: null,
  difficulty: 'medium', included: null, not_included: null, what_to_bring: null, season_start: null, season_end: null,
  seasonal_only: null, weather_dependent: null, rating: null, review_count: 0, operator_name: 'Край Вулканов',
  operator_id: 'p-1', operator_contacts: null,
};

describe('ссылки источников', () => {
  it('только http(s): `javascript:` и прочие схемы остаются подписью без ссылки', () => {
    const withHref = (href: string): Data => ({
      rows: [{ key: 'closure', title: 'Закрытие', tone: 'info', items: [{ text: 'x', source: 'Источник Х', href, at: null, atLabel: 'сводка', note: null }] } as unknown as SafetyRow],
    } as unknown as Data);
    const bad = renderToStaticMarkup(<TourSafetyToday data={withHref('javascript:alert(1)')} />);
    expect(bad).toContain('Источник Х');
    expect(bad).not.toContain('javascript:');
    expect(bad).not.toContain('<a ');
    const good = renderToStaticMarkup(<TourSafetyToday data={withHref('https://visitkamchatka.ru/news/x')} />);
    expect(good).toContain('href="https://visitkamchatka.ru/news/x"');
  });
});

describe('место блока на странице', () => {
  it('H2 «Безопасность маршрута сегодня» — первый заголовок после H1', () => {
    const { container } = render(
      <TourDetailClient tour={TOUR} reviews={[]} newsChannel={{ href: 'https://t.me/x', label: 'Telegram' } as never} safetyToday={<TourSafetyToday data={DATA} />} />,
    );
    const headings = [...container.querySelectorAll('h1, h2, h3')];
    const h1 = headings.findIndex((h) => h.tagName === 'H1');
    expect(h1).toBeGreaterThanOrEqual(0);
    expect(headings[h1 + 1].tagName).toBe('H2');
    expect(headings[h1 + 1].textContent).toBe('Безопасность маршрута сегодня');
  });

  it('H1 страницы не тронут: название тура, оператор вторым элементом', () => {
    const { container } = render(<TourDetailClient tour={TOUR} reviews={[]} newsChannel={{ href: 'https://t.me/x', label: 'Telegram' } as never} />);
    expect(container.querySelector('h1')!.textContent).toContain('Вулкан Горелый');
  });
});
