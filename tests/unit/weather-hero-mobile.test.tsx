// @vitest-environment jsdom
/**
 * Мобильный герой /weather (v4 → v6, слова владельца 05.12 и 06.12): строка
 * условия, предупреждение без заливки тремя строками, шапка 50 px только у
 * /weather. Десктопный герой остаётся в разметке прежним (скрыт на телефоне
 * классом, а не удалён). Вёрстка v6 целиком — tests/unit/weather-mobile-v6.test.tsx.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn() } }));

import { conditionLine, leadWarning, todayPrecipTail, WARNING_LEVEL_TITLE, WARNING_TONE } from '@/lib/weather/hero-mobile';
import { WeatherView } from '@/components/weather/WeatherView';
import { weatherPlaceBySlug, WEATHER_PLACES } from '@/lib/weather/places';
import type { WeatherPageData, MeteoWarningItem } from '@/lib/weather/weather-page';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');
afterEach(cleanup);

describe('строка условия', () => {
  it('сейчас пасмурно, за сутки снег меньше 1 мм — «сегодня небольшой снег»', () => {
    expect(conditionLine('Пасмурно', 3, { weatherCode: 71, precipMm: 0.4 })).toBe('Пасмурно, сегодня небольшой снег');
  });
  it('снег от 1 мм — без «небольшой»; дождь — «дождь»', () => {
    expect(todayPrecipTail(3, { weatherCode: 73, precipMm: 3 })).toBe('сегодня снег');
    expect(todayPrecipTail(3, { weatherCode: 61, precipMm: 0.5 })).toBe('сегодня небольшой дождь');
  });
  it('осадков за сутки нет — снег не выдумывается', () => {
    expect(conditionLine('Пасмурно', 3, { weatherCode: 71, precipMm: 0 })).toBe('Пасмурно');
    expect(conditionLine('Пасмурно', 3, { weatherCode: 71, precipMm: null })).toBe('Пасмурно');
  });
  it('сейчас уже идут осадки — дописки нет; код дня без осадков — тоже', () => {
    expect(conditionLine('Снег', 73, { weatherCode: 73, precipMm: 2 })).toBe('Снег');
    expect(conditionLine('Ясно', 0, { weatherCode: 3, precipMm: 0.4 })).toBe('Ясно');
    expect(conditionLine(null, 3, { weatherCode: 71, precipMm: 1 })).toBeNull();
  });
});

describe('плашка предупреждения', () => {
  const item = (severity: 1 | 2 | 3, title = 'Ветер'): MeteoWarningItem => ({ title, text: 'Текст.', severity, until: null });
  it('высший уровень ведёт, остальные — «+N»', () => {
    const r = leadWarning([item(1, 'А'), item(3, 'Б'), item(2, 'В')])!;
    expect(r.item.title).toBe('Б');
    expect(r.more).toBe(2);
    expect(leadWarning([])).toBeNull();
  });
  it('слово у каждого уровня; красный — только у КРАСНОГО', () => {
    expect(WARNING_TONE[1].word).toBe('ЖЁЛТОЕ ПРЕДУПРЕЖДЕНИЕ');
    expect(WARNING_TONE[2].word).toBe('ОРАНЖЕВОЕ ПРЕДУПРЕЖДЕНИЕ');
    expect(WARNING_TONE[3].word).toBe('КРАСНОЕ ПРЕДУПРЕЖДЕНИЕ');
    expect(WARNING_LEVEL_TITLE).toEqual({ 1: 'Жёлтое предупреждение', 2: 'Оранжевое предупреждение', 3: 'Красное предупреждение' });
    expect(WARNING_TONE[1].bg).not.toBe(WARNING_TONE[3].bg);
    expect(WARNING_TONE[2].bg).not.toBe(WARNING_TONE[3].bg);
  });
});

describe('разметка героя', () => {
  const avacha = weatherPlaceBySlug('avachinsky')!;
  const day = (date: string, over = {}) => ({
    date, tempMin: -9, tempMax: -6, precipMm: 0.4, windKmh: 18, weatherCode: 71, description: 'Небольшой снег', ...over,
  });
  const page = (over: Partial<WeatherPageData> = {}): WeatherPageData => {
    const ok = {
      kind: 'ok' as const, place: avacha, lat: 53.255, lng: 158.83, elevationM: 2710,
      days: [day('2026-12-05'), day('2026-12-06')],
      hours: [], fetchedAt: '2026-12-05T05:00:00.000Z', staleSince: null,
      now: {
        time: '2026-12-05T17:00', temp: -6, apparent: -12, humidity: 54, weatherCode: 3, description: 'Пасмурно',
        windKmh: 18, windGustKmh: 30, windDirDeg: 270, pressureHpa: 1000, isDay: true,
      },
    };
    return {
      selected: ok,
      all: WEATHER_PLACES.map((p) => (p.slug === 'avachinsky' ? ok : { kind: 'failed' as const, place: p, reason: 'нет' })),
      warnings: { kind: 'ok', checkedAt: '2026-12-05T05:00:00.000Z', items: [
        { title: 'Ветер — жёлтый уровень (юг края)', text: 'Ветер 15–20 м/с.', severity: 1, until: '2026-12-06T09:00:00.000Z' },
        { title: 'Метель — жёлтый уровень (юг края)', text: 'Метель.', severity: 1, until: null },
      ] },
      ugms: { kind: 'ok', zones: ['south'], ambiguous: false, items: [] },
      today: '2026-12-05', generatedAt: '2026-12-05T05:10:00.000Z',
      ...over,
    };
  };

  it('на телефоне: место, крупная цифра, «ощущается», условие со снегом за сутки, ветер словом и влажность', () => {
    const { container } = render(<WeatherView data={page()} />);
    const m = container.querySelector('[data-wx-hero-mobile]')!;
    expect(m.className).toContain('md:hidden');
    // «Камчатка ▾» у края, у места — его имя; ведёт к чипам мест
    const chip = m.querySelector('[data-wx-hero-place]') as HTMLAnchorElement;
    expect(chip.textContent).toBe('Авачинский вулкан');
    expect(chip.getAttribute('href')).toBe('#places');
    expect(container.querySelector('nav#places')).toBeTruthy();
    expect(m.querySelector('[aria-label="Сейчас −6 градусов"]')?.className).toContain('wx6-big');
    expect(m.textContent).toContain('ощущается как −12°');
    expect(m.textContent).toContain('Пасмурно, сегодня небольшой снег');
    expect(m.textContent).toContain('Ветер: западный 5 м/с · Влажность: 54%');
    // координаты и высота — не в герое, а в конце экрана
    expect(m.textContent).not.toMatch(/53\.26|158\.83|Высота точки/);
    expect(container.textContent).toMatch(/Точка прогноза: 53\.26, 158\.83/);
  });

  it('H1 один и остаётся «Погода на Авачинском вулкане» ВИДИМОЙ мелкой строкой на телефоне (не sr-only), вводный абзац не сокращён', () => {
    const { container } = render(<WeatherView data={page()} />);
    const h1 = container.querySelectorAll('h1');
    expect(h1).toHaveLength(1);
    expect(h1[0].textContent).toBe('Погода на Авачинском вулкане');
    const head = h1[0].parentElement!;
    expect(head.tagName).toBe('HEADER');
    expect(head.className).not.toMatch(/contents/);
    expect(h1[0].className).not.toMatch(/sr-only|hidden/);
    // Вводный абзац в DOM ниже недели (не в header), видимый текст, не сокращён.
    expect(head.querySelector('.wx6-intro')).toBeNull();
    const intro = container.querySelector('.wx6-intro')!;
    expect(intro.tagName).toBe('P');
    expect(intro.className).not.toMatch(/sr-only|hidden/);
    expect(intro.textContent).toContain(
      'Прогноз по местам, куда ходят на Камчатке: по дням и по частям дня. Где источник не ответил, так и написано.',
    );
  });

  it('предупреждение — <summary> тремя строками со словом уровня, «ещё 1», срок, «Подробнее»; полный текст в <details> в HTML', () => {
    const { container } = render(<WeatherView data={page()} />);
    const d = container.querySelector('[data-wx-hero-warning]')!;
    const summary = d.querySelector('summary') as HTMLElement;
    expect(d.getAttribute('data-level')).toBe('1');
    expect((d as HTMLDetailsElement).open).toBe(false);
    expect(summary.querySelector('h2')?.textContent).toBe('Жёлтое предупреждение');
    expect(summary.querySelector('.wx6-w2')?.textContent).toBe('Ветер, юг края · ещё 1');
    // срок по Камчатке — как на /flights: «до 6 дек. 21:00 (Камчатка)»
    expect(summary.querySelector('.wx6-w3')?.textContent).toMatch(/^до 6 дек\. 21:00 \(Камчатка\) · Подробнее/);
    expect(summary.textContent).toContain('Подробнее');
    // без заливки: ни фона, ни стекла у плашки
    expect(summary.getAttribute('style')).toBeNull();
    expect((d.parentElement as HTMLElement).className).not.toMatch(/glass|backdrop|bg-/);
    expect(d.textContent).toContain('Ветер 15–20 м/с.');
    expect(d.textContent).toContain('Метель.');
    expect(d.textContent).toMatch(/Действует до 6 декабря/);
  });

  it('на телефоне старый блок предупреждений скрыт, пока в плашке есть список; нет списка — остаётся строка', () => {
    const withList = render(<WeatherView data={page()} />);
    expect(withList.container.querySelector('.max-md\\:hidden section[aria-labelledby="weather-warnings"]')).toBeTruthy();
    withList.unmount();
    const none = render(<WeatherView data={page({ warnings: { kind: 'ok', checkedAt: '2026-12-05T05:00:00.000Z', items: [] } })} />);
    expect(none.container.querySelector('[data-wx-hero-warning]')).toBeNull();
    expect(none.container.textContent).toContain('Действующих предупреждений нет');
    none.unmount();
    const failed = render(<WeatherView data={page({ warnings: { kind: 'failed' } })} />);
    expect(failed.container.querySelector('[data-wx-hero-warning]')).toBeNull();
    expect(failed.container.textContent).toContain('Предупреждения прочитать не удалось');
  });

  it('источник молчит, но список есть — плашка это говорит', () => {
    const d = page();
    const { container } = render(<WeatherView data={{ ...d, warnings: { kind: 'silent', checkedAt: '2026-12-04T00:00:00.000Z', items: [
      { title: 'Ветер — жёлтый уровень', text: '', severity: 1, until: null },
    ] } }} />);
    expect(container.querySelector('[data-wx-hero-warning] summary')?.textContent).toContain('Источник не отвечает');
  });

  it('красный уровень остаётся красным и со словом', () => {
    const d = page();
    const { container } = render(<WeatherView data={{ ...d, warnings: { kind: 'ok', checkedAt: '2026-12-05T05:00:00.000Z', items: [
      { title: 'Метель — красный уровень', text: 'Опасно.', severity: 3, until: null },
    ] } }} />);
    const det = container.querySelector('[data-wx-hero-warning]') as HTMLDetailsElement;
    const s = det.querySelector('summary') as HTMLElement;
    expect(s.textContent).toContain('Красное предупреждение');
    // красный раскрыт сразу, слово видно и в свёрнутом виде; цвет — свой, не оранжевый
    expect(det.open).toBe(true);
    expect(det.getAttribute('data-level')).toBe('3');
    expect(det.textContent).toContain('Опасно.');
  });

  it('оранжевый — своё слово и свой уровень, не красный', () => {
    const d = page();
    const { container } = render(<WeatherView data={{ ...d, warnings: { kind: 'ok', checkedAt: '2026-12-05T05:00:00.000Z', items: [
      { title: 'Ветер — оранжевый уровень (север края)', text: 'Сильный ветер.', severity: 2, until: null },
    ] } }} />);
    const w = container.querySelector('[data-wx-hero-warning]') as HTMLDetailsElement;
    expect(w.getAttribute('data-level')).toBe('2');
    expect(w.querySelector('summary h2')?.textContent).toBe('Оранжевое предупреждение');
    expect(w.querySelector('.wx6-w2')?.textContent).toBe('Ветер, север края');
    expect(w.open).toBe(false);
  });

  it('десктопный герой остаётся (скрыт только на телефоне), id и заголовок прежние', () => {
    const { container } = render(<WeatherView data={page()} />);
    const desk = container.querySelector('section[aria-labelledby="weather-now"]')!;
    expect(desk.className).toContain('max-md:hidden');
    expect(container.querySelectorAll('#weather-now')).toHaveLength(1);
    expect(desk.textContent).toContain('Ощущается как −12°');
  });
});

describe('шапка 50 px — только /weather', () => {
  it('Header принимает compact, правило — только ≤767 px, SOS не трогается', () => {
    const header = read('components/layout/Header.tsx');
    expect(header).toMatch(/compact\?: boolean/);
    expect(header).toMatch(/className=\{compact \? 'wx-header-compact' : undefined\}/);
    const css = read('app/globals.css');
    const block = /@media \(max-width: 767px\) \{\s*\.wx-header-compact \{[^}]*\}\s*\}/.exec(css)?.[0] ?? '';
    expect(block).toContain('3px');
    // правило не задевает ни min-height кнопок, ни SOS
    expect(block).not.toMatch(/min-height|height:|sos/i);
  });
  it('обе страницы погоды просят compact, остальные страницы — нет', () => {
    expect(read('app/weather/(list)/page.tsx')).toMatch(/Header compact/);
    expect(read('app/weather/[place]/page.tsx')).toMatch(/Header compact/);
    expect(read('app/page.tsx')).not.toContain('compact');
    expect(read('app/layout.tsx')).not.toMatch(/Header compact/);
  });
});
