// @vitest-environment jsdom
/**
 * /weather, мобильная раскладка v6 (слово владельца 06.12 «хорошо, более-менее,
 * делай»; ТЗ дизайнера Эскиза FLO-WEATHER-V6-MOBILE; условия SEO Сыщика).
 *
 * Что держим:
 *  - раскладка v6 — только `@media (max-width: 767px)`, а разметка одна на все
 *    экраны: мобильные блоки скрыты на ≥768 классом (`md:hidden`), десктопные —
 *    на телефоне (`max-md:hidden`), ничего не удалено из HTML;
 *  - лента мест: 9 обычных ссылок, фото только свободные из справочника, у
 *    Усть-Камчатска и Соболево карточка без фото, район — из словаря, имени
 *    не дублируем, бейджей предупреждений нет;
 *  - SOS, 112, МЧС, УГМС («не прочитан»), офлайн-пометка и «прогноз модели»
 *    на месте; H1 видим (не sr-only); вводный абзац — видимый текст ниже недели;
 *  - в CSS v6 нет стекла и blur, нет шрифта < 12 px,
 *    нет кэша; фото шапки — только тёмная тема и только CSS-фон.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn() } }));

import { WeatherView } from '@/components/weather/WeatherView';
import { PlacesRibbonNext } from '@/components/weather/PlacesRibbonNext';
import { WEATHER_PLACES, weatherPlaceHref } from '@/lib/weather/places';
import { PLACE_CARDS, photoCreditLine } from '@/lib/weather/place-cards';
import { untilShort, updatedAtShort, warningPhenomenon } from '@/lib/weather/hero-mobile';
import type { MeteoWarningItem, PlaceWeather, WeatherPageData } from '@/lib/weather/weather-page';

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), 'utf-8');
afterEach(cleanup);

/** Блок CSS «/weather v6» целиком — от заголовка до конца его @media. */
function v6Css(): string {
  const css = read('app/globals.css');
  const start = css.indexOf('/* ── /weather v6, телефон');
  expect(start).toBeGreaterThan(0);
  const end = css.indexOf('/* конец /weather v6, телефон', start);
  expect(end).toBeGreaterThan(start);
  return css.slice(start, end);
}

/** То же без комментариев: проверки «нет в правилах» не должны цепляться за пояснения. */
const v6Rules = (): string => v6Css().replace(/\/\*[\s\S]*?\*\//g, '');

const day = (date: string, over = {}) => ({
  date, tempMin: -9, tempMax: -6, precipMm: 0.4, windKmh: 18, weatherCode: 71, description: 'Небольшой снег',
  windGustKmh: 36, windDirDeg: 270, precipProbMax: 44, parts: [], ...over,
});
const hours = (n: number) => Array.from({ length: n }, (_, i) => ({
  time: `2026-12-06T${String(14 + i).padStart(2, '0')}:00`.replace(/T(2[4-9]|[3-9]\d)/, 'T00'),
  temp: -5 - (i % 4), apparent: -12, humidity: 56, precipMm: 0, precipProb: 10, windKmh: 21, windGustKmh: 30,
  windDirDeg: 270, weatherCode: 3, description: 'Пасмурно', isDay: true,
})) as never[];

function okWeather(slug: string, over: Partial<Extract<PlaceWeather, { kind: 'ok' }>> = {}): PlaceWeather {
  const place = WEATHER_PLACES.find((p) => p.slug === slug)!;
  return {
    kind: 'ok', place, lat: 53.04, lng: 158.77, elevationM: 50,
    days: [day('2026-12-06'), day('2026-12-07', { precipProbMax: null }), day('2026-12-08')] as never,
    hours: hours(10),
    fetchedAt: '2026-12-06T02:29:00.000Z', staleSince: null,
    now: { time: '2026-12-06T14:00', temp: -5, apparent: -12, humidity: 56, weatherCode: 3, description: 'Пасмурно', windKmh: 21, windGustKmh: 30, windDirDeg: 270, pressureHpa: 1000, isDay: true },
    ...over,
  } as PlaceWeather;
}

const item = (severity: 1 | 2 | 3, over: Partial<MeteoWarningItem> = {}): MeteoWarningItem => ({
  title: 'Ветер — жёлтый уровень (юг края)', text: 'На побережье 15–20 м/с. Потенциально опасно.', severity, until: '2026-12-06T09:00:00.000Z', ...over,
});

function page(over: Partial<WeatherPageData> = {}, selectedSlug = 'petropavlovsk'): WeatherPageData {
  const all = WEATHER_PLACES.map((p) => (p.slug === 'ust-kamchatsk'
    ? ({ kind: 'failed', place: p, reason: 'нет' } as PlaceWeather)
    : okWeather(p.slug)));
  return {
    selected: all.find((w) => w.place.slug === selectedSlug)!,
    all,
    warnings: { kind: 'ok', checkedAt: '2026-12-06T02:29:00.000Z', items: [item(1)] },
    ugms: { kind: 'ok', zones: ['south'], ambiguous: false, items: [] },
    today: '2026-12-06', generatedAt: '2026-12-06T02:30:00.000Z',
    ...over,
  };
}

describe('v6: только <768 px, разметка одна', () => {
  it('CSS v6 — один @media (max-width: 767px), без min-width и других запросов вне него', () => {
    const css = v6Css();
    expect(css).toMatch(/@media \(max-width: 767px\) \{/);
    const queries = [...css.matchAll(/@media ([^{]+)\{/g)].map((m) => m[1].trim());
    // допустимы: сам 767 и узкий 374 (вложенный)
    for (const q of queries) expect(q).toMatch(/^\(max-width: (767|374)px\)$/);
    expect(css).not.toMatch(/min-width:\s*\d+px\)/);
  });

  it('мобильные блоки скрыты на ≥768 (md:hidden), десктопный герой — на телефоне; всё в HTML', () => {
    const { container } = render(<WeatherView data={page()} />);
    expect(container.querySelector('[data-wx-hero-mobile]')?.className).toContain('md:hidden');
    expect(container.querySelector('section[aria-labelledby="weather-now"]')?.className).toContain('max-md:hidden');
    for (const sel of ['.wx6-places', '.wx6-safe', '.wx6-legend', '.wx6-credits', '.wx6-upd', '.wx6-chips-h']) {
      const el = container.querySelector(sel);
      expect(el, sel).toBeTruthy();
      expect(el!.className).toContain('md:hidden');
    }
    // десктопные подробности строки дня и ряд осадков по часам — только скрыты на телефоне
    expect(container.querySelector('.wx6-day-details')?.className).toContain('max-md:hidden');
    expect(container.querySelector('.wx6-hs-precip')?.className).toContain('max-md:hidden');
  });

  it('порядок блоков на телефоне — в DOM, без CSS order у сцены: шапка, герой, почасовой, лента, неделя, безопасность, УГМС, чипы, приборы, точка', () => {
    const rules = v6Rules();
    // внутренний order кривой/часов почасового — не блоки сцены
    expect(rules).not.toMatch(/\.wx6\s*>\s*\.[^{]*\{\s*order:/);
    const { container } = render(<WeatherView data={page()} />);
    const scene = container.querySelector('.wx-scene')!;
    const classes = [...scene.children].map((el) => (el as HTMLElement).className);
    const marked = classes.map((c) => {
      const hit = ['wx6-head', 'wx6-hero-desk', 'wx6-hero', 'wx6-warn-desk', 'wx6-hourly', 'wx6-places', 'wx6-week', 'wx6-lead', 'wx6-safe', 'wx6-ugms', 'wx6-chips', 'wx6-details', 'wx6-point']
        .find((k) => new RegExp(`(^|\\s)${k}(\\s|$)`).test(c));
      return hit ?? null;
    }).filter((x): x is string => x !== null);
    expect(marked).toEqual([
      'wx6-head', 'wx6-hero-desk', 'wx6-hero', 'wx6-warn-desk',
      'wx6-hourly', 'wx6-places', 'wx6-week', 'wx6-lead', 'wx6-safe',
      'wx6-ugms', 'wx6-chips', 'wx6-details', 'wx6-point',
    ]);
    // десктопный герой скрыт на телефоне, мобильный — на ≥768
    expect(scene.querySelector('.wx6-hero-desk')!.className).toContain('max-md:hidden');
    expect(scene.querySelector('.wx6-hero')!.className).toContain('md:hidden');
  });

  it('на ≥768 визуальный порядок сцены — grid-template-areas, не CSS order', () => {
    const css = read('app/globals.css');
    const start = css.indexOf('/* ── /weather v6, десктоп');
    expect(start).toBeGreaterThan(0);
    const chunk = css.slice(start, css.indexOf('/* SectionSwipeBar', start));
    expect(chunk).toMatch(/@media \(min-width: 768px\)/);
    expect(chunk).toMatch(/grid-template-areas:/);
    expect(chunk).toMatch(/"head"\s*"intro"\s*"hero"\s*"warn"\s*"ugms"\s*"chips"\s*"hourly"\s*"week"\s*"details"/);
    expect(chunk.replace(/\/[\*][\s\S]*?\*\//g, '')).not.toMatch(/\border\s*:/);
  });
});

describe('v6: SEO — H1, абзац, ссылки, один DOM', () => {
  it('H1 видим (не sr-only); вводный абзац — видимый текст в DOM ниже недели, не сокращён', () => {
    const { container } = render(<WeatherView data={page()} />);
    const h1 = container.querySelector('h1')!;
    expect(h1.textContent).toBe('Погода на Камчатке');
    expect(h1.className).not.toMatch(/sr-only|hidden/);
    const head = h1.parentElement!;
    expect(head.tagName).toBe('HEADER');
    expect(head.className).not.toMatch(/contents/);
    expect(head.querySelector('.wx6-intro')).toBeNull();
    const intro = container.querySelector('.wx6-lead')!;
    expect(intro.tagName).toBe('P');
    expect(intro.className).not.toMatch(/sr-only|hidden/);
    expect(intro.textContent).toBe(
      'Прогноз по местам, куда ходят на Камчатке: по дням и по частям дня. Где источник не ответил, так и написано.',
    );
    const week = container.querySelector('.wx6-week')!;
    expect(Boolean(week.compareDocumentPosition(intro) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  it('чипы и карточки мест — обычные <a href> на /weather и /weather/<slug>, все 9', () => {
    const { container } = render(<WeatherView data={page()} />);
    const hrefs = WEATHER_PLACES.map((p) => weatherPlaceHref(p));
    const chips = [...container.querySelectorAll('nav#places a')].map((a) => a.getAttribute('href'));
    expect(chips).toEqual(hrefs);
    const cards = [...container.querySelectorAll('.wx6-pc')];
    expect(cards.map((a) => a.tagName)).toEqual(Array(9).fill('A'));
    expect(cards.map((a) => a.getAttribute('href'))).toEqual(hrefs);
  });

  it('стрелка ленты — клиентская помощь: в серверном HTML кнопки нет, лента листается и без неё', () => {
    expect(renderToStaticMarkup(<PlacesRibbonNext targetId="weather-places-rib" />)).toBe('');
    const { container } = render(<WeatherView data={page()} />);
    expect(container.querySelector('.wx6-rib')?.getAttribute('id')).toBe('weather-places-rib');
    expect(container.querySelector('.wx6-rib-next')).toBeNull();
    const css = v6Css();
    expect(css).toMatch(/\.wx6 \.wx6-rib \{ overflow-x: auto;/);
    expect(css).toMatch(/\.wx6 \.wx6-rib-next \{[^}]*width: 44px; height: 44px;/);
  });

  it('H2-ы страницы на месте: Почасовой, Прогноз на 7 дней, УГМС, Откуда прогноз, предупреждение, Выбрать место', () => {
    const { container } = render(<WeatherView data={page()} />);
    const h2 = [...container.querySelectorAll('h2')].map((x) => x.textContent);
    for (const t of ['Почасовой прогноз', 'Прогноз на 7 дней', 'Прогноз Камчатского УГМС', 'Откуда прогноз', 'Жёлтое предупреждение', 'Выбрать место', 'Сейчас в популярных местах']) {
      expect(h2, t).toContain(t);
    }
  });

  it('metadata страниц не тронуты: title, description, canonical, OG; JSON-LD страниц не менялся', () => {
    const list = read('app/weather/(list)/page.tsx');
    const place = read('app/weather/[place]/page.tsx');
    expect(list).toContain("title: 'Погода на Камчатке — 7 дней по местам маршрутов'");
    expect(list).toContain("canonical: 'https://vedarai.ru/weather'");
    expect(list).toContain("title: 'Погода на Камчатке — прогноз на 7 дней'");
    expect(list).toContain('Прогноз на 7 дней: Петропавловск, Авачинский, Мутновский, Налычево, Эссо, Ключи.');
    expect(list).not.toMatch(/application\/ld\+json|jsonLd/);
    expect(place).not.toMatch(/application\/ld\+json|jsonLd/);
  });
});

describe('v6: лента мест', () => {
  it('фото — только у семи мест; у Усть-Камчатска и Соболево карточка без <img>', () => {
    const { container } = render(<WeatherView data={page()} />);
    const cards = [...container.querySelectorAll('.wx6-pc')];
    const withImg = cards.filter((c) => c.querySelector('img')).map((c) => c.getAttribute('href'));
    expect(withImg).toHaveLength(7);
    for (const slug of ['ust-kamchatsk', 'sobolevo']) {
      const c = container.querySelector(`.wx6-pc[href="/weather/${slug}"]`)!;
      expect(c.querySelector('img')).toBeNull();
    }
  });

  it('у каждого снимка размеры, lazy, async, описание кадра в alt, автор и лицензия в title, не пустой alt', () => {
    const { container } = render(<WeatherView data={page()} />);
    for (const img of container.querySelectorAll('.wx6-pc img')) {
      expect(img.getAttribute('width')).toBe('380');
      expect(img.getAttribute('height')).toBe('240');
      expect(img.getAttribute('loading')).toBe('lazy');
      expect(img.getAttribute('decoding')).toBe('async');
      expect(img.getAttribute('alt')!.length).toBeGreaterThan(10);
      expect(img.getAttribute('title')).toMatch(/^Фото: .+, (CC BY|CC0)/);
      expect(img.getAttribute('src')).toMatch(/^\/images\/weather\/place-[a-z]+\.webp$/);
    }
  });

  it('файлы фото существуют, WebP, лёгкие; фото шапки — один файл ≤ 80 КБ', () => {
    for (const info of Object.values(PLACE_CARDS)) {
      if (!info.photo) continue;
      const f = join(root, 'public', info.photo.src);
      expect(existsSync(f), info.photo.src).toBe(true);
      const buf = readFileSync(f);
      expect(buf.subarray(0, 4).toString()).toBe('RIFF');
      expect(buf.subarray(8, 12).toString()).toBe('WEBP');
      expect(statSync(f).size).toBeLessThan(40_000);
    }
    const hero = join(root, 'public/images/weather/hero-avachinsky-dark.webp');
    expect(statSync(hero).size).toBeLessThan(80_000);
  });

  it('название одно: без дубля подзаголовком; район — Эссо, Ключи и Палана (Тигильский район)', () => {
    const { container } = render(<WeatherView data={page()} />);
    const subs: Record<string, string> = {};
    for (const c of container.querySelectorAll('.wx6-pc')) {
      const name = c.querySelector('.wx6-pc-name')!.textContent!.trim();
      const sub = c.querySelector('.wx6-pc-sub')?.textContent ?? '';
      if (sub) subs[c.getAttribute('href')!] = sub;
      expect(sub.toLowerCase().includes(name.toLowerCase()), `${name} / ${sub}`).toBe(false);
    }
    expect(subs).toEqual({
      '/weather/esso': 'Быстринский район',
      '/weather/klyuchi': 'Усть-Камчатский район',
      '/weather/palana': 'Тигильский район',
    });
    expect(container.querySelector('.wx6-pc[href="/weather/palana"] .wx6-pc-sub')!.textContent).toBe('Тигильский район');
    const names = [...container.querySelectorAll('.wx6-pc-name')].map((n) => n.textContent!.trim());
    expect(names[0]).toBe('Петропавловск');
    expect(names).toContain('Авачинский вулкан');
    expect(names).not.toContain('Авачинский');
    const imgs = [...container.querySelectorAll('.wx6-pc img')];
    expect(imgs.length).toBeGreaterThan(0);
    for (const img of imgs) {
      expect(img.getAttribute('sizes')).toBe('120px');
      expect(img.getAttribute('loading')).toBe('lazy');
    }
  });

  it('текущее место — aria-current; температура и «ощущается» на фоне карточки; нет прогноза — честная строка', () => {
    const { container } = render(<WeatherView data={page({}, 'avachinsky')} />);
    const cur = container.querySelector('.wx6-pc[aria-current="page"]')!;
    expect(cur.getAttribute('href')).toBe('/weather/avachinsky');
    expect(cur.querySelector('.wx6-pc-t b')?.textContent).toBe('−5°');
    expect(cur.querySelector('.wx6-pc-f')?.textContent).toBe('ощущ. −12°');
    const failed = container.querySelector('.wx6-pc[href="/weather/ust-kamchatsk"] .wx6-pc-f');
    expect(failed?.textContent).toBe('прогноз не получили');
    expect(container.querySelector('.wx6-pc[href="/weather/ust-kamchatsk"] .wx6-pc-t')).toBeNull();
  });

  it('бейджей предупреждений на карточках нет (у предупреждений нет привязки к месту)', () => {
    const { container } = render(<WeatherView data={page()} />);
    const ribbon = container.querySelector('.wx6-places')!;
    expect(ribbon.textContent).not.toMatch(/предупрежд|жёлт|оранж|красн/i);
    expect(ribbon.querySelector('[data-level], [data-wx-hero-warning]')).toBeNull();
  });

  it('авторы: строка в подвале (на телефоне) со всеми семью и шапкой; у фото-справочника нет чужих и туровых снимков', () => {
    const { container } = render(<WeatherView data={page()} />);
    const line = container.querySelector('[data-wx-photo-credits]')!;
    expect(line.className).toContain('md:hidden');
    for (const a of ['Nikita Zhuravlev, CC BY-SA 4.0', 'Kandukuru Nagarjun, CC BY 2.0', 'Giorgio Galeotti, CC BY 4.0', 'Natalia Kollegova, CC0', 'Johannes Rohr, CC BY-SA 3.0', 'Алексанодр, CC BY-SA 3.0', 'ru:User:Dlynx, CC BY-SA 3.0']) {
      expect(line.textContent, a).toContain(a);
    }
    expect(line.textContent).toContain('Усть-Камчатск, Соболево');
    for (const info of Object.values(PLACE_CARDS)) {
      if (info.photo) expect(info.photo.src.startsWith('/images/weather/place-')).toBe(true);
    }
    expect(photoCreditLine(WEATHER_PLACES)).toContain('Эссо — Johannes Rohr');
  });
});

describe('v6: предупреждение, почасовой, неделя', () => {
  it('предупреждение: без заливки и рамки-карточки, <summary> ≥ 44 px, полный текст в DOM, не по клику', () => {
    const { container } = render(<WeatherView data={page()} />);
    const w = container.querySelector('[data-wx-hero-warning]') as HTMLDetailsElement;
    expect(w.tagName).toBe('DETAILS');
    expect(w.open).toBe(false);
    expect(w.querySelector('.wx6-wfull')!.textContent).toContain('На побережье 15–20 м/с. Потенциально опасно.');
    expect(w.querySelector('.wx6-w2')!.textContent).toBe('Ветер, юг края');
    const css = v6Css();
    expect(css).toMatch(/\.wx6 \.wx6-wcard > summary \{[^}]*min-height: 44px;/);
    // ни фона, ни рамки-карточки у самого блока (только полоска слева у светлой темы)
    expect(css).not.toMatch(/\.wx6 \.wx6-wcard \{[^}]*background/);
    expect(css).not.toMatch(/\.wx6 \.wx6-wcard \{[^}]*border-radius/);
  });

  it('красный раскрыт сразу и слово видно в свёрнутом виде; оранжевый — не красный', () => {
    const red = render(<WeatherView data={page({ warnings: { kind: 'ok', checkedAt: '2026-12-06T02:29:00.000Z', items: [item(3, { title: 'Метель — красный уровень' })] } })} />);
    const r = red.container.querySelector('[data-wx-hero-warning]') as HTMLDetailsElement;
    expect(r.open).toBe(true);
    expect(r.querySelector('summary h2')!.textContent).toBe('Красное предупреждение');
    red.unmount();
    const css = v6Css();
    expect(css).toMatch(/\[data-level="2"\] \{ --lv: var\(--w6-warn-orange\)/);
    expect(css).toMatch(/\[data-level="3"\] \{ --lv: var\(--w6-warn-red\)/);
    expect(css).toContain('--w6-warn: #FFC83D');
    expect(css).toContain('--w6-warn: #8A5300');
  });

  it('атрибут open у предупреждения только при красном уровне, без open={false}', () => {
    const yellow = renderToStaticMarkup(<WeatherView data={page({ warnings: { kind: 'ok', checkedAt: '2026-12-06T02:29:00.000Z', items: [item(1)] } })} />);
    const y = yellow.match(/<details[^>]*data-wx-hero-warning[^>]*>/);
    expect(y?.[0]).toBeTruthy();
    expect(y![0]).not.toMatch(/\sopen\b/);
    const red = renderToStaticMarkup(<WeatherView data={page({ warnings: { kind: 'ok', checkedAt: '2026-12-06T02:29:00.000Z', items: [item(3)] } })} />);
    const r = red.match(/<details[^>]*data-wx-hero-warning[^>]*>/);
    expect(r?.[0]).toBeTruthy();
    expect(r![0]).toMatch(/\sopen\b/);
  });

  it('нет предупреждений — строка в слоте у температуры со ссылкой и временем; сбой и тишина не выдаются за «нет»', () => {
    const none = render(<WeatherView data={page({ warnings: { kind: 'ok', checkedAt: '2026-12-06T02:29:00.000Z', items: [] } })} />);
    expect(none.container.querySelector('[data-wx-hero-warning]')).toBeNull();
    const line = none.container.querySelector('[data-wx-hero-none]')!;
    expect(line.textContent).toMatch(/Предупреждений нет ·\s*Гидрометцентр, 14:29 \(Камчатка\)/);
    const href = line.querySelector('a')!.getAttribute('href') ?? '';
    expect(href).toMatch(/meteo|hydromet|meteoalert|meteorf|weather/i);
    expect(none.container.querySelector('.wx6-warn-desk')!.className).toMatch(/max-md:hidden/);
    none.unmount();
    const failed = render(<WeatherView data={page({ warnings: { kind: 'failed' } })} />);
    expect(failed.container.querySelector('[data-wx-hero-none]')).toBeNull();
    expect(failed.container.textContent).toContain('Это не «предупреждений нет»');
    failed.unmount();
    const silent = render(<WeatherView data={page({ warnings: { kind: 'silent', checkedAt: '2026-12-06T02:29:00.000Z', items: [] } })} />);
    expect(silent.container.querySelector('[data-wx-hero-none]')).toBeNull();
    expect(silent.container.textContent).toContain('Источник предупреждений не отвечает');
  });

  it('почасовой: 24 колонки по 46 px на телефоне, «прогноз модели» в заголовке и aria, обновлено — абсолютным временем', () => {
    const d = page();
    const { container } = render(<WeatherView data={d} />);
    const sec = container.querySelector('section[aria-labelledby="weather-hourly"]')!;
    expect(sec.querySelector('h2')!.getAttribute('title')).toBe('Почасовой прогноз модели');
    expect(sec.querySelector('[tabindex="0"]')!.getAttribute('aria-label')).toContain('прогноз модели');
    expect(sec.querySelector('.wx6-upd time')!.textContent).toBe('обновлено 14:29 (Камчатка)');
    expect(sec.querySelector('.wx6-upd')!.getAttribute('title')).toBe('прогноз модели');
    // родитель с sr-only — relative: скрытый текст не раздувает страницу
    expect(sec.querySelector('.wx6-hs')!.className).toContain('relative');
    expect(v6Css()).toMatch(/\.wx6 \.wx6-hs \{[^}]*width: calc\(var\(--n\) \* 46px\) !important;/);
    expect((sec.querySelector('.wx6-hs') as HTMLElement).style.getPropertyValue('--n')).toBe('10');
    // кривая телефона пересчитана под колонку 46: ширина svg = число часов × 46
    const m = sec.querySelector('svg[data-wx-curve-m]')!;
    expect(Number(m.getAttribute('width'))).toBe(10 * 46);
    // десктопная кривая прежняя (64 px на час)
    expect(Number(sec.querySelector('svg[data-wx-curve]')!.getAttribute('width'))).toBe(10 * 64);
  });

  it('почасовой: ширина ленты от hours.length, кривая и подписи сходятся при 12 часах', () => {
    const w = okWeather('petropavlovsk', { hours: hours(12) });
    const { container } = render(<WeatherView data={page({ selected: w })} />);
    const hs = container.querySelector('.wx6-hs') as HTMLElement;
    expect(hs.style.getPropertyValue('--n')).toBe('12');
    expect(v6Css()).toMatch(/\.wx6 \.wx6-hs \{[^}]*width: calc\(var\(--n\) \* 46px\) !important;/);
    expect(Number(container.querySelector('svg[data-wx-curve-m]')!.getAttribute('width'))).toBe(12 * 46);
    expect(Number(container.querySelector('svg[data-wx-curve]')!.getAttribute('width'))).toBe(12 * 64);
    expect(container.querySelectorAll('.wx6-hs-hours > li')).toHaveLength(12);
    const temps = [...container.querySelectorAll('.wx6-temp')] as HTMLElement[];
    expect(temps).toHaveLength(12);
    expect(temps[0]!.style.left).toBe(`${((0.5 / 12) * 100).toFixed(3)}%`);
    expect(temps[11]!.style.left).toBe(`${((11.5 / 12) * 100).toFixed(3)}%`);
  });

  it('неделя: строки в сетку, осадки только при precipProbMax, пустая ячейка не выдумывается, ветер — в раскрытии', () => {
    const w = okWeather('petropavlovsk', {
      days: [day('2026-12-06', { parts: [{ label: 'Ночь', tempMin: -8, tempMax: -6, precipMm: 0, windKmh: 10 }] }), day('2026-12-07', { precipProbMax: null })] as never,
    });
    const { container } = render(<WeatherView data={page({ selected: w })} />);
    const rows = container.querySelectorAll('section[aria-labelledby="weather-week"] ol > li');
    expect(rows[0].querySelector('.wx6-day-prob')!.textContent).toContain('44%');
    expect(rows[0].querySelector('.wx6-day-prob')!.className).not.toContain('wx6-empty');
    expect(rows[1].querySelector('.wx6-day-prob')!.className).toContain('wx6-empty');
    expect(rows[0].querySelector('.wx6-day-sky')!.textContent).toBe('Небольшой снег');
    expect(rows[0].querySelector('.wx6-day-wind')!.textContent).toBe('Ветер: западный, до 5 м/с, порывы до 10 м/с.');
    expect(rows[0].querySelector('details > .wx6-day-wind')).toBeTruthy();
    expect(rows[0].querySelector('.wx6-track i')).toBeTruthy();
    expect(v6Css()).toMatch(/grid-template-columns: 84px 22px minmax\(0, 1fr\) 46px 72px 16px;/);
    expect(rows[0].querySelector('.wx6-day-chev svg')).toBeTruthy();
    expect(rows[1].querySelector('.wx6-day-chev svg')).toBeNull();
    expect(rows[0].querySelector('.wx6-day-more')!.className).toContain('max-md:hidden');
    expect(v6Css()).toMatch(/\.wx6-day-main \{[^}]*min-height: 44px;/);
    // на ≥768 строка прежняя: десктопная строка подробностей и «По частям дня» на месте
    expect(rows[0].textContent).toContain('По частям дня');
    expect(rows[0].textContent).toContain('осадки 0,4 мм · ветер до 5 м/с');
  });

  it('уже 375 px: «обновлено HH:MM (Камчатка)» отдельной строкой 12 px под заголовком', () => {
    const css = v6Rules();
    expect(css).toMatch(/@media \(max-width: 374px\)/);
    expect(css).toMatch(/\.wx6 \.wx6-hourly \.wx6-sec-h \{ flex-wrap: wrap;/);
    expect(css).toMatch(/\.wx6 \.wx6-upd \{ flex: 1 0 100%; font-size: 12px;/);
    const { container } = render(<WeatherView data={page()} />);
    expect(container.querySelector('.wx6-upd time')!.textContent).toBe('обновлено 14:29 (Камчатка)');
  });

  it('уже 375 px: в строке недели состояние — только значок, полный текст в aria-label и title, без многоточия', () => {
    const css = v6Rules();
    expect(css).toMatch(/\.wx6 \.wx6-day-sky \{ display: none; /);
    expect(css).toMatch(/\.wx6-day-main \{[^}]*min-height: 44px;/);
    const { container } = render(<WeatherView data={page()} />);
    const icon = container.querySelector('.wx6-day-icon');
    expect(icon).toBeTruthy();
    expect(icon!.getAttribute('aria-label')).toBe('Небольшой снег');
    expect(icon!.getAttribute('title')).toBe('Небольшой снег');
    expect(container.querySelector('.wx6-day-sky')!.textContent).toBe('Небольшой снег');
  });
});

describe('v6: что не тронуто — SOS, 112, МЧС, УГМС, офлайн, «прогноз модели»', () => {
  it('УГМС: «не прочитан» / сбой / пустой список — те же тексты, блок на месте и ниже сгиба', () => {
    const empty = render(<WeatherView data={page()} />);
    expect(empty.container.textContent).toContain('Прогноза синоптиков на ближайшие дни у нас сейчас нет: он не прочитан с сайта');
    expect(empty.container.textContent).toContain('Это не значит, что погода спокойная.');
    expect(empty.container.querySelector(':scope .wx6 > .wx6-ugms')).toBeTruthy();
    empty.unmount();
    const failed = render(<WeatherView data={page({ ugms: { kind: 'failed', reason: 'сайт не ответил' } })} />);
    expect(failed.container.textContent).toContain('Прогноз синоптиков сейчас не прочитался: сайт не ответил. Это сбой у нас, а не отсутствие прогноза.');
  });

  it('МЧС: ссылка «Безопасность» и в тексте предупреждения, и отдельной строкой; 112 и SOS-подпись на месте', () => {
    const { container } = render(<WeatherView data={page()} />);
    const w = container.querySelector('[data-wx-hero-warning]')!;
    expect(w.querySelector('a[href="/safety"]')).toBeTruthy();
    const safe = container.querySelector('a.wx6-safe[href="/safety"]')!;
    expect(safe.textContent).toContain('Безопасность: МЧС, вулканы, закрытия');
    expect(container.textContent).toContain('Экстренный телефон 112. В беде на маршруте — кнопка SOS в шапке.');
    const css = v6Css();
    expect(css).toMatch(/\.wx6 \.wx6-safe \{[^}]*min-height: 48px;/);
  });

  it('офлайн/«устарело»: пометка прежним текстом, не прячется', () => {
    const w = okWeather('petropavlovsk', { staleSince: '2026-12-06T00:00:00.000Z' });
    const { container } = render(<WeatherView data={page({ selected: w })} />);
    const stale = container.querySelector('.wx6-stale')!;
    expect(stale.textContent).toContain('Источник прогноза сейчас не отвечает. Это последний полученный прогноз — от');
    // «обновлено» у устаревшего почасового не рисуется: говорит пометка
    expect(container.querySelector('.wx6-upd')).toBeNull();
  });

  it('CSS v6 не касается SOS, 112, шапки, sw.js и не заводит кэш', () => {
    const css = v6Rules();
    expect(css).not.toMatch(/sos|\.wx-header|header\b|serviceWorker|sw\.js|cache/i);
    expect(css).not.toMatch(/z-index:\s*(?:[5-9]\d|\d{3,})/);
    const sw = read('public/sw.js');
    expect(sw).not.toMatch(/images\/weather/);
  });
});

describe('v6: стекло, шрифты, тема, фото шапки', () => {
  it('факты шапки переносятся; имя и «ощущ.» карточки места — 12 px, без многоточия, перенос разрешён, фото 70 px', () => {
    const css = v6Rules();
    expect(css).toMatch(/\.wx6 \.wx6-facts \{[^}]*white-space: normal;/);
    expect(css).toMatch(/\.wx6 \.wx6-pc-name \{[^}]*font-size: 12px;[^}]*white-space: normal;/);
    expect(css).toMatch(/\.wx6 \.wx6-pc-f \{[^}]*font-size: 12px;[^}]*white-space: normal;/);
    expect(css).not.toMatch(/\.wx6 \.wx6-pc-name \{[^}]*text-overflow: ellipsis/);
    expect(css).not.toMatch(/\.wx6 \.wx6-pc-f \{[^}]*text-overflow: ellipsis/);
    expect(css).not.toMatch(/\.wx6 \.wx6-pc-sub \{[^}]*text-overflow: ellipsis/);
    expect(css).toMatch(/\.wx6 \.wx6-pc img \{[^}]*height: 70px;/);
    expect(css).toMatch(/\.wx6 \.wx6-pc \{[^}]*min-height: 44px;/);
    expect(css).toMatch(/\.wx6 \.wx6-pc-b \{[^}]*padding: 4px 6px;/);
  });

  it('карточки сплошные, в том числе почасовой в тёмной теме: в CSS v6 нет blur', () => {
    const css = v6Rules();
    const blurs = [...css.matchAll(/[{;]\s*backdrop-filter:\s*([^;}]+)/g)].map((m) => m[1].trim());
    expect(blurs.filter((b) => b !== 'none')).toEqual([]);
    expect(css).not.toMatch(/backdrop-filter:\s*blur/);
    expect(css).toMatch(/:root \.wx6 \.wx-glass,\s*:root \.wx6 \.wx-glass-soft \{[^}]*border-radius: 8px;[^}]*backdrop-filter: none;/);
  });

  it('в CSS v6 нет шрифта меньше 12 px', () => {
    const css = v6Css();
    const sizes = [...css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
    expect(sizes.length).toBeGreaterThan(20);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(12);
  });

  it('темы: светлая по умолчанию (:root без data-theme), тёмная — по data-theme="dark"; prefers-color-scheme не читается', () => {
    const css = v6Rules();
    expect(css).toMatch(/:root \.wx-scene\.wx6 \{\s*--w6-bg: #F5F5F5;/);
    expect(css).toMatch(/:root\[data-theme="dark"\] \.wx-scene\.wx6 \{\s*--w6-bg: #253351;/);
    expect(css).not.toContain('prefers-color-scheme');
    expect(read('lib/theme.ts')).toContain("DEFAULT_THEME: Theme = 'light'");
  });

  it('фото шапки — только тёмная тема и только CSS-фон (не <img>, светлая и десктоп файл не грузят)', () => {
    const css = v6Css();
    const hits = css.match(/hero-avachinsky-dark\.webp/g) ?? [];
    expect(hits).toHaveLength(1);
    expect(css).toMatch(/:root\[data-theme="dark"\] \.wx6 \.wx6-hero \{\s*background:[^}]*hero-avachinsky-dark\.webp/);
    const { container } = render(<WeatherView data={page()} />);
    expect(container.innerHTML).not.toContain('hero-avachinsky-dark');
    expect(container.querySelector('.wx6-hero img')).toBeNull();
    expect(existsSync(join(root, 'public/images/weather/hero-avachinsky-dark.webp'))).toBe(true);
    expect(container.querySelector('[data-wx-photo-credits]')!.textContent).toContain('Фото шапки (тёмная тема), Авачинский вулкан — Nikita Zhuravlev, CC BY-SA 4.0');
  });

  it('чип «Камчатка» над действующим предупреждением; блок на всю ширину (3 строки, слово целиком)', () => {
    const css = v6Rules();
    expect(css).toMatch(/\.wx6-hero-haswarn \{[^}]*grid-template-areas:\s*"now chg"\s*"warn warn"\s*"cond cond"/);
    expect(css).toMatch(/\.wx6 \.wx6-hero-haswarn \.wx6-warn \{[^}]*max-width: none;[^}]*width: 100%;/);
    const { container } = render(<WeatherView data={page()} />);
    expect(container.querySelector('.wx6-hero-grid')!.className).toMatch(/wx6-hero-haswarn/);
    const none = render(<WeatherView data={page({ warnings: { kind: 'ok', checkedAt: '2026-12-06T02:29:00.000Z', items: [] } })} />);
    expect(none.container.querySelector('.wx6-hero-grid')!.className).not.toMatch(/wx6-hero-haswarn/);
  });

  it('от ленты мест до «Прогноз на 7 дней» 8 px (зазор сцены, без верхнего padding недели)', () => {
    const css = v6Rules();
    expect(css).toMatch(/:root \.wx-scene\.wx6 \{[^}]*gap: 8px;/);
    expect(css).toMatch(/\.wx6 \.wx6-week \{ padding: 0 10px 10px; /);
  });

  it('кривая почасового на телефоне 64 px, шкала не уже 6°', () => {
    const src = read('components/weather/WeatherView.tsx');
    expect(src).toMatch(/const CURVE_H_M = 64;/);
    expect(v6Rules()).toMatch(/\.wx6 \.wx6-hs-curve \{ height: 64px !important; /);
    expect(read('lib/weather/wx-instruments.ts')).toMatch(/opts\.minSpan \?\? 6/);
  });

  it('цели нажатия ≥ 44 px: кнопка «Камчатка», чипы, стрелка ленты, строки недели, SOS не трогается', () => {
    const css = v6Css();
    expect(css).toMatch(/\.wx6 \.wx6-chg \{[^}]*min-height: 44px;/);
    expect(css).toMatch(/\.wx6 \.wx6-chips a \{\s*min-height: 44px;/);
    expect(css).toMatch(/\.wx6 \.wx6-rib-next \{[^}]*width: 44px; height: 44px;/);
  });

  it('размер группы и число людей в браузер не уходят: в разметке страницы погоды таких данных нет', () => {
    const { container } = render(<WeatherView data={page()} />);
    expect(container.innerHTML).not.toMatch(/group[-_]?size|people|participants|guests|data-pax/i);
  });
});

describe('v6: чистые функции', () => {
  it('явление и район из заголовка Росгидромета; чужая форма — как есть', () => {
    expect(warningPhenomenon('Ветер — жёлтый уровень (юг края)')).toBe('Ветер, юг края');
    expect(warningPhenomenon('Сильный дождь со снегом — оранжевый уровень')).toBe('Сильный дождь со снегом');
    expect(warningPhenomenon('Особое сообщение МЧС')).toBe('Особое сообщение МЧС');
  });
  it('срок по Камчатке: «6 дек. 21:00»; нет срока — null', () => {
    expect(untilShort('2026-12-06T09:00:00.000Z')).toMatchObject({ text: '6 дек. 21:00' });
    expect(untilShort('2026-12-31T12:30:00.000Z')?.text).toBe('1 янв. 00:30');
    expect(untilShort(null)).toBeNull();
    expect(untilShort('мусор')).toBeNull();
  });
  it('обновлено — время получения по Камчатке; нет времени — null', () => {
    expect(updatedAtShort('2026-12-06T02:29:00.000Z')).toBe('14:29');
    expect(updatedAtShort(null)).toBeNull();
  });
});
