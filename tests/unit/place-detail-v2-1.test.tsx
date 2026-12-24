// @vitest-environment jsdom
/**
 * Карточка места v2.1 — чистка и доработка по проверке Эскиза и требованиям
 * Сыщика (поверх #4322). Судится рендером: что видит человек и поисковик.
 *
 *  · «← Все места» ведёт на /places, не в каталог маршрутов;
 *  · H1 — чистое имя места, вопрос «открыт ли маршрут» — только в <title> и в статье;
 *  · Мутновский (и Горелый, Ксудач) — район «Южная Камчатка», не «Авачинский»:
 *    код зоны тревог в базе не тронут, подпись — по слагу;
 *  · режим территории и правила — один <details> с текстом в серверном HTML;
 *  · «Туры к этому месту»: без бейджа «проверен», правило порядка — под «? Как устроен список»;
 *  · FAQ: видимый <details> и FAQPage — один массив, «Как добраться» — не копия раздела,
 *    один FAQPage, всё внутри <main>;
 *  · без второй кнопки 112, без дублей GPX/«Построить путь», без заглушек «не записано».
 */
import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PlaceData, PlaceTour } from '@/components/places/types';
import { landingByPath } from '@/lib/landings/landings';
import { placeVisibleHeading, isOpenQuestionHeading } from '@/lib/seo/place-search-meta';
import { placeAreaLabel, PLACE_AREA_LABEL_BY_SLUG } from '@/lib/places/zone-labels';
import { ALERT_ZONES } from '@/lib/safety/alert-zones';
import { composeAccessText } from '@/lib/places/access-text';
import { placeFaq, splitSentences } from '@/lib/places/place-faq';
import { OFFER_ORDER_NOTE_GROUPED_RU } from '@/lib/tours/offer-order';
import PlaceEco from '@/components/places/PlaceEco';
import PlaceTours from '@/components/places/PlaceTours';
import { PlaceMapNote } from '@/components/places/PlaceMapNote';

const saved = vi.hoisted(() => ({ href: '/places' }));

vi.mock('next/dynamic', () => ({
  default: (loader: () => unknown) => {
    const name = /components\/(?:[\w-]+\/)*(\w+)\.tsx?/.exec(String(loader))?.[1] ?? 'Dynamic';
    const Stub = (p: { flat?: boolean; compact?: boolean }) => (
      <div data-dyn={name} data-flat={p.flat ? '1' : undefined} data-compact={p.compact ? '1' : undefined} />
    );
    Stub.displayName = `Dyn(${name})`;
    return Stub;
  },
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock('@/hooks/use-catalog-return', () => ({ useCatalogReturnHref: () => saved.href }));

beforeAll(() => {
  globalThis.fetch = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
});
afterEach(() => { cleanup(); saved.href = '/places'; });

const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf-8');
const code = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');

const PLACE = {
  id: '4a474632-d8d6-4147-9fa1-ed149edb1a62',
  name: 'Вулкан Мутновский',
  description: null, descriptionSource: null, descriptionByModel: false, descriptionWithdrawn: false, descriptionImpression: false,
  essence: 'Щитовой вулкан с фумаролами.', category: 'volcano', locationType: 'volcano',
  lat: 52.449, lng: 158.194, zone: 'avachinsky', district: null,
  photoUrl: null, images: [], photoCount: 0, photoAttribution: { author: 'владелец платформы', license: null, licenseUrl: null, sourceUrl: null },
  photoCredits: {}, photoRights: {},
  bestSeason: 'Июль — сентябрь', seasonalNotes: null, accessInfo: 'Подъезд по Мутновской трассе от посёлка Термальный.', sourceUrl: null, sourceName: null,
  updatedAt: '2026-10-22T11:17:47.862Z', kuzmichReview: null, chronicle: [], coordSource: 'surveyed',
  eco: { zone: 'natural_park', permitRequired: true, rules: 'Не сходите с тропы и не рвите растения. Мусор уносите с собой', permitUrl: 'https://example.test/permit' },
  indigenous: null,
  safety: {
    source: 'manual', difficultyLevel: 3, altitudeM: 2323, altitudeDiffM: null, distanceKm: null,
    terrainType: null, nearestMedicalKm: 80, emergencyAccess: null,
    phoneRangerMches: null, satCommunicatorRequired: false, rulesRequired: null, weatherThreshold: null,
    hazardTypes: ['volcanic_gas', 'thermal'], capacityPerDay: null, capacityPerDaySource: null, optimalGroupSize: null,
    openFromDate: null, openToDate: null, requiredGear: [], connectivity: null, registrationRequired: true,
    medicalInfo: null,
  },
  volcanoStatus: { colorCode: 'green', ashHeightM: null, summary: null, sourceUrl: 'http://kvert.febras.net/volc?name=Mutnovsky', observedAt: '2026-12-11T02:00:00Z' },
  realtime: null,
  routes: [
    { id: 'r1', slug: 'vulkan-mutnovskiy-874283be', title: 'Вулкан Мутновский — очень длинное название маршрута, которое раньше обрезалось многоточием в одну строку', activityType: 'hiking', difficulty: 'easy', distanceKm: 5.5, durationHours: null, linkKind: 'waypoint' },
  ],
  tours: [], toursState: 'empty',
  reviewsSummary: { total: 0, avg: null }, reviews: [],
  nearby: [{ id: 'n1', slug: 'fumarola', name: 'Фумарола', locationType: 'thermal', lat: 52.45, lng: 158.2, distanceKm: 3 }],
} as unknown as PlaceData;

async function card(place: PlaceData, extra: Record<string, unknown> = {}, slug = 'vulkan-mutnovskij') {
  const { default: PlaceDetailClient } = await import('@/app/places/[id]/_PlaceDetailClient');
  return render(<PlaceDetailClient id={place.id} slug={slug} initialPlace={place} {...extra} />);
}

describe('1–2. «← Все места» — на /places', () => {
  it('герой больше не ведёт в /routes?kind=place', () => {
    const hero = read('components/places/PlaceHero.tsx');
    expect(hero).not.toMatch(/routes\?kind=place/);
    expect(hero).toMatch(/href="\/places"[\s\S]{0,200}/);
  });

  it('состояние ошибки: ссылка «← Все места» — /places, даже если в памяти вкладки список маршрутов', async () => {
    saved.href = '/routes?kind=place&page=3';
    globalThis.fetch = vi.fn(() => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({ error: 'сбой' }) } as unknown as Response)) as unknown as typeof fetch;
    const { default: PlaceDetailClient } = await import('@/app/places/[id]/_PlaceDetailClient');
    const { container } = render(<PlaceDetailClient id="x" slug="x" initialPlace={null} />);
    await waitFor(() => expect(container.textContent).toContain('← Все места'));
    const a = [...container.querySelectorAll('a')].find((l) => l.textContent === '← Все места')!;
    expect(a.getAttribute('href')).toBe('/places');
  });

  it('возврат к сохранённому списку МЕСТ (с фильтрами) остаётся', async () => {
    saved.href = '/places?location_type=volcano&page=2';
    globalThis.fetch = vi.fn(() => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({ error: 'сбой' }) } as unknown as Response)) as unknown as typeof fetch;
    const { default: PlaceDetailClient } = await import('@/app/places/[id]/_PlaceDetailClient');
    const { container } = render(<PlaceDetailClient id="x" slug="x" initialPlace={null} />);
    await waitFor(() => expect(container.textContent).toContain('← Все места'));
    const a = [...container.querySelectorAll('a')].find((l) => l.textContent === '← Все места')!;
    expect(a.getAttribute('href')).toBe('/places?location_type=volcano&page=2');
  });
});

describe('3. H1 — чистое имя, вопрос — в <title>', () => {
  const landing = landingByPath('/places/vulkan-mutnovskij')!;

  it('у посадочной Мутновского title с вопросом, h1 посадочной — тоже вопрос; видимый H1 карточки — имя', async () => {
    expect(landing.title).toMatch(/открыт ли маршрут/);
    expect(isOpenQuestionHeading(landing.h1)).toBe(true);
    expect(placeVisibleHeading({ slug: 'vulkan-mutnovskij', name: 'Вулкан Мутновский', ooptMain: false, landingHeading: landing.h1 })).toBe('Вулкан Мутновский');
    const { container } = await card(PLACE, { landingHeading: landing.h1 });
    const h1 = container.querySelectorAll('h1');
    expect(h1.length).toBe(1);
    expect(h1[0].textContent).toBe('Вулкан Мутновский');
    expect(container.querySelector('main#place-content h1')).not.toBeNull();
    // статус закрытия — блок под H1, а не слова в H1
    const { MUTNOVSKY_CLOSURE } = await import('@/lib/routes/closures');
    cleanup();
    const closed = await card(PLACE, { landingHeading: landing.h1, closure: MUTNOVSKY_CLOSURE });
    const h = closed.container.querySelector('h1')!;
    const block = closed.container.querySelector('[data-place-closure="closed"]')!;
    expect(h.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('вопрос о статусе распознаётся узко: другие H1 посадочных и карточек не меняются', () => {
    for (const h of ['Курильское озеро: как добраться', 'Зеленовские озерки', 'Паратунка: термальные бассейны в часе от Петропавловска-Камчатского', 'Налычево: как добраться']) {
      expect(isOpenQuestionHeading(h), h).toBe(false);
    }
    for (const h of ['Вулкан Мутновский: открыт ли маршрут', 'Закрыт ли Мутновский?', 'Горелый: открыта ли тропа']) {
      expect(isOpenQuestionHeading(h), h).toBe(true);
    }
    expect(placeVisibleHeading({ slug: 'x', name: 'Имя', ooptMain: false, landingHeading: 'Курильское озеро: как добраться' })).toBe('Курильское озеро: как добраться');
    expect(placeVisibleHeading({ slug: 'x', name: 'Имя', ooptMain: false })).toBe('Имя');
  });
});

describe('4. район Мутновского', () => {
  it('подпись — «Южная Камчатка», код зоны тревог не меняется и остаётся одной из четырёх', () => {
    expect(placeAreaLabel('avachinsky', 'vulkan-mutnovskij')).toBe('Южная Камчатка');
    expect(placeAreaLabel('avachinsky', 'koryakskaya-sopka')).toBe('Авачинский');
    expect(placeAreaLabel(null, null)).toBeNull();
    expect(ALERT_ZONES).toContain('avachinsky');
    for (const slug of Object.keys(PLACE_AREA_LABEL_BY_SLUG)) expect(PLACE_AREA_LABEL_BY_SLUG[slug]).toBe('Южная Камчатка');
    // Миграций, переписывающих places.zone, в этом PR нет: адрес тревог не трогаем.
  });

  it('«Как добраться» Мутновского не называет Авачинский; у другого места подпись зоны прежняя', async () => {
    const mut = composeAccessText({ name: 'Вулкан Мутновский', slug: 'vulkan-mutnovskij', lat: 52.449, lng: 158.194, district: null, zone: 'avachinsky', accessInfo: null, routes: [], registrationRequired: false, eco: null, toursCount: 0 });
    expect(mut[0]).toMatch(/район: Южная Камчатка/);
    expect(mut[0]).not.toMatch(/Авачинск/);
    const other = composeAccessText({ name: 'Корякская сопка', slug: 'koryakskaya-sopka', lat: 53.31, lng: 158.71, district: null, zone: 'avachinsky', accessInfo: null, routes: [], registrationRequired: false, eco: null, toursCount: 0 });
    expect(other[0]).toMatch(/район: Авачинский/);
    const { container } = await card(PLACE);
    expect(container.textContent).not.toMatch(/Авачинск/);
    expect(container.querySelector('[data-place-access]')?.textContent).toMatch(/район: Южная Камчатка/);
  });
});

describe('5. чистка карточки', () => {
  it('«Все места» и маршруты: названия — line-clamp-2, без обрезки в одну строку', async () => {
    const { container } = await card(PLACE);
    const titles = [...container.querySelectorAll('#place-next a > span:first-child, [data-place-block="nearby"] a > span:first-child')];
    expect(titles.length).toBeGreaterThan(1);
    for (const s of titles) {
      expect(s.className).toContain('line-clamp-2');
      expect(s.className).not.toMatch(/truncate|line-clamp-1/);
    }
  });

  it('нет заглушек «у нас не записано» — ни в карточке, ни в блоке «на карте»', async () => {
    const { container } = await card(PLACE);
    expect(container.textContent).not.toMatch(/у нас не записан/);
    const { container: c2 } = render(
      <PlaceMapNote name="Озеро" lat={54.8} lng={160.2} mapRef="ozero" note={{ text: 'Фраза.', source: { title: 'Источник', url: 'https://example.test/' } }} />,
    );
    expect(c2.textContent).not.toMatch(/не записан/);
    expect(c2.textContent).toContain('Открыть место на карте Ведара');
  });

  it('нет второй кнопки 112 и «Инструкции выживания»; нижней полосы нет, 112 — словами и в шапке', async () => {
    const { container } = await card(PLACE);
    const main = container.querySelector('main')!;
    const interactive = [...main.querySelectorAll('a, button')].filter((e) => /112/.test(e.textContent ?? '') || /tel:/.test(e.getAttribute('href') ?? ''));
    expect(interactive).toHaveLength(0);
    expect(main.textContent).not.toMatch(/Инструкции выживания|МЧС 101/);
    expect(container.querySelector('[data-place-sos]')).toBeNull();
    expect(container.querySelector('.fixed.bottom-0')).toBeNull();
    expect(container.querySelector('[data-dyn="Header"]')?.getAttribute('data-flat')).toBe('1');
  });

  it('GPX — одна ссылка, «Построить путь» и «Скачать GPX» не дублируются; Кузьмича на карточке одним блоком нет дублей', async () => {
    const { container } = await card(PLACE);
    expect(container.querySelectorAll('a[href$="/gpx"]').length).toBe(1);
    expect(container.textContent).not.toMatch(/Скачать GPX|Построить путь/);
    expect((container.textContent?.match(/Кузьмич — сегодня здесь/g) ?? []).length).toBe(0);
    expect((container.textContent?.match(/Кузьмич о месте/g) ?? []).length).toBe(0);
    const client = code('app/places/[id]/_PlaceDetailClient.tsx');
    expect(client).not.toMatch(/PlaceKuzmich|PlaceRealtimeStatus|PlaceSOS/);
  });

  it('в блоке «Рядом» нет чёрной заглушки без фото, внизу нет пустой дыры перед «Отзывами»', async () => {
    const { container } = await card(PLACE);
    expect(container.innerHTML).not.toMatch(/bg-black|bg-\[#000|bg-neutral-900|bg-slate-900/);
    const client = code('app/places/[id]/_PlaceDetailClient.tsx');
    expect(client).not.toMatch(/min-h-\[2\d\dpx\]|\bh-\[2\d\dpx\]/);
  });
});

describe('5. режим территории — один <details> в серверном HTML', () => {
  const ECO = { zone: 'natural_park', permitRequired: true, rules: PLACE.eco!.rules, permitUrl: 'https://example.test/permit' } as NonNullable<PlaceData['eco']>;

  it('строка «Природный парк · Нужен пропуск · Правила», правила внутри <details>, без водного абзаца', () => {
    const html = renderToString(<PlaceEco eco={ECO} placeName="Мутновский" />);
    expect(html.match(/<details/g)?.length).toBe(1);
    expect(html).not.toMatch(/<details[^>]*\sopen/);
    const summary = /<summary[^>]*>([\s\S]*?)<\/summary>/.exec(html)![1].replace(/<[^>]+>/g, '');
    expect(summary).toBe('Природный парк · Нужен пропуск · Правила');
    // текст правил — в HTML, внутри <details>
    const inside = /<\/summary>([\s\S]*)<\/details>/.exec(html)![1];
    expect(inside).toContain('Не сходите с тропы и не рвите растения');
    expect(inside).toContain('Мусор уносите с собой');
    expect(inside).toContain('Как получить разрешение');
    expect(html).not.toMatch(/экотуризм|Экология и охрана природы|ответственный туризм/);
  });

  it('PlaceEco рисуется на сервере: в карточке он не под ssr:false', () => {
    const client = read('app/places/[id]/_PlaceDetailClient.tsx');
    expect(client).toMatch(/const PlaceEco\s+= dynamic\(\(\) => import\('@\/components\/places\/PlaceEco'\)\);/);
  });

  it('нет правил и пропуска — свёртки и заглушки нет: одна спокойная строка', () => {
    const html = renderToString(<PlaceEco eco={{ zone: 'natural_park', permitRequired: false, rules: null, permitUrl: null } as NonNullable<PlaceData['eco']>} placeName="Место" />);
    expect(html).not.toContain('<details');
    expect(html).toContain('Природный парк');
    expect(html).not.toMatch(/не записан|Правила/);
  });
});

describe('5. «Туры к этому месту»', () => {
  const tour = (over: Partial<PlaceTour>): PlaceTour => ({
    id: '1', title: 'Тур Альфа', slug: null, partnerId: 'p-a', operatorName: 'Компания Альфа', basePrice: 10000, priceUnit: 'per_person',
    durationType: 'day', multiDayCount: null, durationHours: 8, seasonStart: null, seasonEnd: null, nearestFreeDate: null, keepsSchedule: false,
    operatorSlug: null, operatorPublic: true, partnerVerified: true, linkKind: 'main_place', ...over,
  } as PlaceTour);

  it('бейджа «проверен» нет даже у проверенной компании; правило порядка — под «? Как устроен список»', () => {
    const html = renderToString(<PlaceTours tours={[tour({}), tour({ id: '2', partnerId: 'p-b', operatorName: 'Компания Бета' })]} state="ok" day="2026-12-13" placeName="Вулкан" />);
    expect(html).not.toContain('проверен');
    expect(html).toMatch(/<details[^>]*data-order-note/);
    const summary = /<details[^>]*data-order-note[^>]*>\s*<summary[^>]*>([\s\S]*?)<\/summary>/.exec(html)![1].replace(/<[^>]+>/g, '').trim();
    expect(summary).toMatch(/^\?\s*Как устроен список$/);
    // текст правила — внутри <details>, в серверном HTML, и только там
    const note = OFFER_ORDER_NOTE_GROUPED_RU.replace(/&/g, '&amp;');
    expect(html.split(note).length).toBe(2);
    expect(/<details[^>]*data-order-note[\s\S]*<\/details>/.exec(html)![0]).toContain(note);
  });
});

describe('6. SEO/GEO: FAQ, FAQPage, <main>', () => {
  const faqLd = (c: HTMLElement) => [...c.querySelectorAll('script[type="application/ld+json"]')]
    .map((s) => JSON.parse(s.textContent ?? '{}') as { '@type'?: string; mainEntity?: Array<{ name: string; acceptedAnswer: { text: string } }> })
    .filter((j) => j['@type'] === 'FAQPage');

  it('видимые вопросы и ответы <details> == FAQPage (ничего только в разметке), ровно один FAQPage', async () => {
    const { container } = await card(PLACE);
    const ld = faqLd(container);
    expect(ld.length).toBe(1);
    const visible = [...container.querySelectorAll('[data-place-block="faq"] details')].map((d) => ({
      q: d.querySelector('summary span')!.textContent!.trim(),
      a: d.querySelector('p')!.textContent!.trim(),
    }));
    const marked = ld[0].mainEntity!.map((e) => ({ q: e.name, a: e.acceptedAnswer.text }));
    expect(visible.length).toBeGreaterThan(2);
    expect(marked).toEqual(visible);
    // текст ответа — в HTML внутри <details>, а не только в скрипте
    for (const d of container.querySelectorAll('[data-place-block="faq"] details')) {
      expect(d.querySelector('p')!.textContent!.length).toBeGreaterThan(5);
    }
  });

  it('«Как добраться» — короткий ответ из начала раздела, не дословный дубль; тот же текст в FAQPage', async () => {
    const { container } = await card(PLACE);
    const about = container.querySelector('[data-place-access]')!.textContent!.trim();
    const [q] = [...container.querySelectorAll('[data-place-block="faq"] details')].filter((d) => /Как добраться/.test(d.textContent ?? ''));
    expect(q).toBeDefined();
    const answer = q.querySelector('p')!.textContent!.trim();
    expect(answer.length).toBeLessThan(about.length);
    expect(answer).not.toBe(about);
    expect(about.startsWith(answer)).toBe(true);
    expect(answer.split(/(?<=[.!?])\s+/).length).toBeLessThanOrEqual(2);
    expect(faqLd(container)[0].mainEntity!.find((e) => /Как добраться/.test(e.name))!.acceptedAnswer.text).toBe(answer);
  });

  it('закрытое место: FAQ не зовёт на маршрут, которого раздел «О месте» не показывает (Bugbot)', async () => {
    const { MUTNOVSKY_CLOSURE } = await import('@/lib/routes/closures');
    const { container } = await card(PLACE, { closure: MUTNOVSKY_CLOSURE });
    const about = container.querySelector('[data-place-access]')!.textContent!.trim();
    expect(about).not.toMatch(/Через место проходит/);
    const faq = [...container.querySelectorAll('[data-place-block="faq"] details')].find((d) => /Как добраться/.test(d.textContent ?? ''));
    if (faq) {
      const answer = faq.querySelector('p')!.textContent!.trim();
      expect(answer).not.toMatch(/Через место проходит|маршрут каталога/);
      expect(about.startsWith(answer)).toBe(true);
      expect(answer).not.toBe(about);
    }
  });

  it('предложения считаются настоящие: многопредложный подъезд не раздувает ответ сверх двух (Bugbot)', () => {
    const input = {
      name: 'Место', lat: 53.0, lng: 158.6, coordSource: 'surveyed' as const, district: null, zone: null,
      accessInfo: 'Едем по трассе до развилки. Поворот налево у указателя. Дальше пешком по тропе вдоль ручья.',
      bestSeason: null, routes: [], eco: null,
      safety: { difficultyLevel: null, altitudeM: null, nearestMedicalKm: null, satCommunicatorRequired: false, registrationRequired: false, hazardTypes: [], phoneRangerMches: null },
    };
    const answer = placeFaq(input).find((i) => i.question.startsWith('Как добраться'))!.answer;
    const visible = composeAccessText({ ...input, registrationRequired: false, toursCount: 0 }).join(' ');
    expect(splitSentences(answer).length).toBeLessThanOrEqual(2);
    expect(visible.startsWith(answer)).toBe(true);
    expect(answer.length).toBeLessThan(visible.length);
    expect(answer).not.toContain('вдоль ручья');
  });

  it('splitSentences не рвёт сокращения «ул.», «г.»', () => {
    expect(splitSentences('Офис на ул. Завойко, 33. Работает с 9 до 18.')).toEqual(['Офис на ул. Завойко, 33.', 'Работает с 9 до 18.']);
    expect(splitSentences('Едем в г. Елизово, дальше по трассе. Дорога занимает час.')).toEqual(['Едем в г. Елизово, дальше по трассе.', 'Дорога занимает час.']);
    expect(splitSentences('Подробности см. Ниже на странице.')).toEqual(['Подробности см. Ниже на странице.']);
    expect(splitSentences('Одно предложение без точки')).toEqual(['Одно предложение без точки']);
  });

  it('единица измерения с точкой в конце предложения не склеивает следующее (Bugbot)', () => {
    expect(splitSentences('Дорога 12 км. Затем тропа.')).toEqual(['Дорога 12 км.', 'Затем тропа.']);
    expect(splitSentences('Подъезд около 5 км. Второе предложение про тропу.')).toEqual(['Подъезд около 5 км.', 'Второе предложение про тропу.']);
    expect(splitSentences('Высота перевала 1200 м. Дальше спуск к озеру.')).toEqual(['Высота перевала 1200 м.', 'Дальше спуск к озеру.']);
    expect(splitSentences('Путь занимает 3 ч. Обратно столько же.')).toEqual(['Путь занимает 3 ч.', 'Обратно столько же.']);
    // Внутри предложения после единицы слово со строчной — фраза целая.
    expect(splitSentences('Первые 12 км. по грунтовке, дальше тропа.')).toEqual(['Первые 12 км. по грунтовке, дальше тропа.']);
  });

  it('«Как добраться»: подъезд, кончающийся единицей, считается по настоящим предложениям (Bugbot)', () => {
    const input = {
      name: 'Место', lat: 53.0, lng: 158.6, coordSource: 'surveyed' as const, district: null, zone: null,
      accessInfo: 'От посёлка до начала тропы 5 км. Дальше пешком по маркированной тропе. Наверху смотровая площадка.',
      bestSeason: null, routes: [], eco: null,
      safety: { difficultyLevel: null, altitudeM: null, nearestMedicalKm: null, satCommunicatorRequired: false, registrationRequired: false, hazardTypes: [], phoneRangerMches: null },
    };
    const answer = placeFaq(input).find((i) => i.question.startsWith('Как добраться'))!.answer;
    expect(answer).toContain('5 км.');
    expect(answer).not.toContain('Наверху смотровая площадка');
    expect(answer).not.toContain('Дальше пешком по маркированной тропе. Наверху');
  });

  it('у места с посадочной шаблонного FAQ нет и FAQPage на карточке не рисуется второй раз', async () => {
    const landing = landingByPath('/places/vulkan-mutnovskij')!;
    const { container } = await card(PLACE, { landingHeading: landing.h1 });
    expect(container.querySelector('[data-place-block="faq"]')).toBeNull();
    expect(faqLd(container).length).toBe(0);
  });

  it('всё содержимое карточки — внутри <main id="place-content">', async () => {
    const { container } = await card(PLACE);
    const mains = container.querySelectorAll('main');
    expect(mains.length).toBe(1);
    const main = mains[0];
    expect(main.id).toBe('place-content');
    for (const sel of ['h1', '[data-place-block="about"]', '[data-place-block="safety"]', '[data-place-block="next"]', '[data-place-block="faq"]']) {
      expect(main.querySelector(sel), sel).not.toBeNull();
    }
    expect([...container.querySelectorAll('h1, h2')].every((h) => main.contains(h))).toBe(true);
  });
});

describe('Место без описания: раздел открывают факты, а не слова об убранном тексте (23.12)', () => {
  const bare = (over: Partial<PlaceData> = {}) => ({
    ...PLACE, name: 'Большой Кар', locationType: 'lake', essence: null, description: null, descriptionWithdrawn: true, ...over,
  }) as PlaceData;
  const about = (c: HTMLElement) => c.querySelector('[data-place-block="about"]')!;

  it('первый абзац — что это, где, высота и соседи; «описание убрали» — после фактов', async () => {
    const { container } = await card(bare(), {}, 'bolshoj-kar');
    const lead = container.querySelector('[data-place-fact-lead]')!;
    expect(lead.textContent).toMatch(/^Большой Кар — озеро на Камчатке, в \d+ км по прямой к [а-я-]+ от Петропавловска-Камчатского/);
    expect(lead.textContent).toMatch(/Высота — 2\s323 м\./);
    expect(lead.textContent).toMatch(/Рядом: Фумарола — 3 км\.$/);
    expect(about(container).querySelector('p')).toBe(lead);
    const note = container.querySelector('[data-place-withdrawn]')!;
    expect(lead.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Второй раз «где» не говорится.
    expect(container.querySelector('[data-place-access]')!.textContent).not.toMatch(/по прямой/);
    expect(container.querySelector('[data-place-access]')!.textContent).toMatch(/Подъезд по Мутновской трассе/);
  });

  it('угаданная координата — ни расстояния, ни соседей в первом абзаце', async () => {
    const { container } = await card(bare({ coordSource: 'geocoded' }), {}, 'bolshoj-kar');
    const lead = container.querySelector('[data-place-fact-lead]')!.textContent!;
    expect(lead).toMatch(/^Большой Кар — озеро на Камчатке\./);
    expect(lead).not.toMatch(/по прямой|Рядом/);
    expect(container.querySelector('[data-place-access]')!.textContent).toMatch(/по прямой/);
  });

  it('тип уже в имени — не повторяется; высоты и соседей нет — нет и слов о них', async () => {
    const { container } = await card(bare({
      name: 'Озеро Большой Кар', nearby: [], safety: { ...PLACE.safety, altitudeM: null },
    }), {}, 'bolshoj-kar');
    const lead = container.querySelector('[data-place-fact-lead]')!.textContent!;
    expect(lead).toMatch(/^Озеро Большой Кар — в \d+ км/);
    expect(lead).not.toMatch(/озеро на Камчатке|Высота|Рядом/);
  });

  it('тип стоит в конце имени — тоже не повторяется', async () => {
    const { container } = await card(bare({ name: 'Большое озеро' }), {}, 'bolshoe-ozero');
    expect(container.querySelector('[data-place-fact-lead]')!.textContent).toMatch(/^Большое озеро — в \d+ км/);
  });

  it('описание есть — ни первого абзаца из фактов, ни строки о снятии', async () => {
    const { container } = await card(PLACE);
    expect(container.querySelector('[data-place-fact-lead]')).toBeNull();
    expect(container.querySelector('[data-place-withdrawn]')).toBeNull();
  });

  it('у места с посадочной вводный текст свой — ни того, ни другого', async () => {
    const { container } = await card(bare(), { landingHeading: 'Паратунка' }, 'paratunka');
    expect(container.querySelector('[data-place-fact-lead]')).toBeNull();
    expect(container.querySelector('[data-place-withdrawn]')).toBeNull();
  });
});

describe('ролик места (слово владельца 23.12)', () => {
  it('у мыса Маячного — плеер с кнопками и автором; сам не играет и не качается', async () => {
    const { placeVideo } = await import('@/lib/media/place-videos');
    const { container } = await card({ ...PLACE, name: 'Мыс Маячный' }, { video: placeVideo('mys-mayachnyj') }, 'mys-mayachnyj');
    const v = container.querySelector('[data-place-block="video"] video') as HTMLVideoElement;
    expect(v.controls).toBe(true);
    expect(v.autoplay).toBe(false);
    expect(v.getAttribute('preload')).toBe('none');
    expect(v.getAttribute('poster')).toMatch(/poster\.jpg$/);
    expect(container.querySelector('[data-place-video] figcaption')!.textContent).toMatch(/Видео: владелец платформы/);
  });

  it('у места без ролика блока нет; оба файла ролика есть в манифесте', async () => {
    const { placeVideo } = await import('@/lib/media/place-videos');
    const { isKnownVideoPath } = await import('@/lib/media/video-manifest');
    expect(placeVideo('ozero-bolshoj-kar')).toBeNull();
    const clip = placeVideo('mys-mayachnyj')!;
    expect([clip.url, clip.poster].every(isKnownVideoPath)).toBe(true);
    const { container } = await card({ ...PLACE, name: 'Озеро' }, {}, 'ozero-bolshoj-kar');
    expect(container.querySelector('[data-place-block="video"]')).toBeNull();
  });

  it('у Халактырских скал — горизонтальный кадр во всю колонку; у вертикального ширина ограничена', async () => {
    const { placeVideo } = await import('@/lib/media/place-videos');
    const rocks = await card({ ...PLACE, name: 'Скалы Халактырские' }, { video: placeVideo('skaly-halaktyrskie') }, 'skaly-halaktyrskie');
    const wide = rocks.container.querySelector('[data-place-video] video')!;
    expect(wide.className).toMatch(/aspect-video/);
    expect(wide.closest('[data-place-video]')!.parentElement!.className).not.toMatch(/max-w-/);
    expect(rocks.container.querySelector('[data-place-video] figcaption')!.textContent)
      .toBe('Вид с вершины скал: лес и домашние вулканы. Видео: владелец платформы');
    cleanup();
    const cape = await card({ ...PLACE, name: 'Мыс Маячный' }, { video: placeVideo('mys-mayachnyj') }, 'mys-mayachnyj');
    const tall = cape.container.querySelector('[data-place-video] video')!;
    expect(tall.className).toMatch(/aspect-\[9\/16\]/);
    expect(tall.closest('[data-place-video]')!.parentElement!.className).toMatch(/max-w-\[320px\]/);
  });

  it('клип скал: адрес собирается из ключа хранилища; файлы — в маркере заливки; 6 секунд, H.264, без звука', async () => {
    const { placeVideo } = await import('@/lib/media/place-videos');
    const clip = placeVideo('skaly-halaktyrskie')!;
    vi.stubEnv('S3_BUCKET', 'bucket');
    vi.resetModules();
    const { videoSrc } = await import('@/lib/media/video-url');
    expect(videoSrc(clip.url)).toMatch(new RegExp(`^https://.+/bucket/${clip.url}$`));
    expect(videoSrc(clip.poster)).toMatch(new RegExp(`^https://.+/bucket/${clip.poster}$`));
    vi.unstubAllEnvs();
    vi.resetModules();

    const marker = JSON.parse(read('.github/triggers/media-to-s3.json')) as { items: Array<{ key: string; file: string }> };
    for (const key of [clip.url, clip.poster]) {
      expect(marker.items.some((i) => i.key === key && i.file === `media/s3/${key}`), key).toBe(true);
    }
    const bytes = readFileSync(join(process.cwd(), 'media/s3', clip.url));
    const mvhd = bytes.indexOf('mvhd');
    expect(bytes.readUInt32BE(mvhd + 20) / bytes.readUInt32BE(mvhd + 16)).toBe(6);
    const text = bytes.toString('latin1');
    expect(text).toContain('avc1');
    expect(text).not.toMatch(/hdlr\0{8}soun/);
  });
});

describe('ролик Халактырского пляжа (слово владельца 23.12)', () => {
  it('вертикальный плеер; подпись говорит, что снято в августе; файлы — в маркере; 10 секунд, H.264, без звука', async () => {
    const { placeVideo } = await import('@/lib/media/place-videos');
    const clip = placeVideo('halaktyrskij-plyazh')!;
    const beach = await card({ ...PLACE, name: 'Халактырский пляж' }, { video: clip }, 'halaktyrskij-plyazh');
    const v = beach.container.querySelector('[data-place-block="video"] video') as HTMLVideoElement;
    expect(v.className).toMatch(/aspect-\[9\/16\]/);
    expect(v.autoplay).toBe(false);
    expect(v.getAttribute('preload')).toBe('none');
    expect(beach.container.querySelector('[data-place-video] figcaption')!.textContent)
      .toBe('Конь бежит по чёрному песку к прибою, за океаном горы. Снято в августе. Видео: владелец платформы');

    const marker = JSON.parse(read('.github/triggers/media-to-s3.json')) as { items: Array<{ key: string; file: string }> };
    for (const key of [clip.url, clip.poster]) {
      expect(marker.items.some((i) => i.key === key && i.file === `media/s3/${key}`), key).toBe(true);
    }
    const bytes = readFileSync(join(process.cwd(), 'media/s3', clip.url));
    const mvhd = bytes.indexOf('mvhd');
    expect(Math.round(bytes.readUInt32BE(mvhd + 20) / bytes.readUInt32BE(mvhd + 16))).toBe(10);
    const text = bytes.toString('latin1');
    expect(text).toContain('avc1');
    expect(text).not.toMatch(/hdlr\0{8}soun/);
  });

  it('VideoObject: абсолютные адреса, дата постановки, ссылка на место; относительный путь дополняется адресом сайта', async () => {
    const { placeVideo } = await import('@/lib/media/place-videos');
    const { placeVideoJsonLd } = await import('@/lib/seo/place-video-jsonld');
    const clip = placeVideo('halaktyrskij-plyazh')!;
    const place = { name: 'Халактырский пляж', url: 'https://vedarai.ru/places/halaktyrskij-plyazh' };
    const ld = placeVideoJsonLd({ ...clip, url: 'https://s3.example/b/' + clip.url, poster: clip.poster }, place, 'https://vedarai.ru');
    expect(ld['@type']).toBe('VideoObject');
    expect(ld.contentUrl).toBe('https://s3.example/b/' + clip.url);
    expect(ld.thumbnailUrl).toEqual(['https://vedarai.ru/' + clip.poster]);
    expect(ld.uploadDate).toBe('2026-12-23');
    expect(ld.about).toEqual({ '@id': place.url });
    expect(ld).not.toHaveProperty('duration');
  });
});
