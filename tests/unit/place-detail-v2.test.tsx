/**
 * Карточка места v2 — пять чистых блоков (макет Эскиза 04-place-stalo, слово
 * владельца 12.12.2026) и требования Сыщика: <main>, крошки ссылками, FAQ на
 * нативном <details> с одним FAQPage, без нижней полосы SOS (она в шапке),
 * без пустых фактов «у нас не записано», закрытие — только своё.
 */
import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PlaceData } from '@/components/places/types';
import { placeOwnAlerts, hasRegionalAlerts, placeNameStems } from '@/lib/places/place-own-alerts';
import { placeClosure, MUTNOVSKY_CLOSURE, KLYUCHEVSKOY_NOTICE } from '@/lib/routes/closures';
import { textMaterials } from '@/lib/text/text-materials';
import { placeFirstFacts } from '@/app/places/[id]/_PlaceDetailClient';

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
vi.mock('@/hooks/use-catalog-return', () => ({ useCatalogReturnHref: () => '/places' }));

beforeAll(() => {
  globalThis.fetch = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
});
afterEach(cleanup);

const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf-8');
const code = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');

const PLACE = {
  id: '4a474632-d8d6-4147-9fa1-ed149edb1a62',
  name: 'Вулкан Мутновский',
  description: null, descriptionSource: null, descriptionByModel: false, descriptionWithdrawn: false, descriptionImpression: false,
  essence: 'Щитовой вулкан с фумаролами.', category: 'volcano', locationType: 'volcano',
  lat: 52.449, lng: 158.194, zone: 'south', district: null,
  photoUrl: null, images: [], photoCount: 0, photoAttribution: { author: 'владелец платформы', license: null, licenseUrl: null, sourceUrl: null },
  photoCredits: {}, photoRights: {},
  bestSeason: 'Июль — сентябрь', seasonalNotes: null, accessInfo: null, sourceUrl: null, sourceName: null,
  updatedAt: '2026-10-22T11:17:47.862Z', kuzmichReview: null, chronicle: [], coordSource: 'surveyed',
  eco: null, indigenous: null,
  safety: {
    source: 'manual', difficultyLevel: null, altitudeM: 2323, altitudeDiffM: null, distanceKm: null,
    terrainType: null, nearestMedicalKm: null, emergencyAccess: null,
    phoneRangerMches: null, satCommunicatorRequired: false, rulesRequired: null, weatherThreshold: null,
    hazardTypes: ['volcanic_gas', 'thermal', 'unstable_ground', 'bears'], capacityPerDay: null, capacityPerDaySource: null, optimalGroupSize: null,
    openFromDate: null, openToDate: null, requiredGear: [], connectivity: null, registrationRequired: true,
    medicalInfo: null,
  },
  volcanoStatus: { colorCode: 'green', ashHeightM: null, summary: null, sourceUrl: 'http://kvert.febras.net/volc?name=Mutnovsky', observedAt: '2026-12-11T02:00:00Z' },
  realtime: null,
  routes: [
    { id: 'r1', slug: 'vulkan-mutnovskiy-874283be', title: 'Вулкан Мутновский', activityType: 'hiking', difficulty: 'easy', distanceKm: 5.5, durationHours: null, linkKind: 'waypoint' },
    { id: 'r2', slug: 'dachnye', title: 'Дачные горячие источники', activityType: 'hiking', difficulty: 'easy', distanceKm: 1.7, durationHours: null, linkKind: 'nearby' },
  ],
  tours: [], toursState: 'empty',
  reviewsSummary: { total: 0, avg: null }, reviews: [],
  nearby: [{ id: 'n1', slug: 'fumarola', name: 'Фумарола', locationType: 'thermal', lat: 52.45, lng: 158.2, distanceKm: 3 }],
} as unknown as PlaceData;

async function card(place: PlaceData, extra: Record<string, unknown> = {}) {
  const { default: PlaceDetailClient } = await import('@/app/places/[id]/_PlaceDetailClient');
  return render(<PlaceDetailClient id={place.id} slug="vulkan-mutnovskij" initialPlace={place} {...extra} />);
}

describe('чьи материалы под описанием места (30.12)', () => {
  const TOPKAM = 'https://www.topkam.ru/attractions/volcanos/x.html';

  it('сайты — из последней записи журнала, по одному разу и только из списка', () => {
    const facts = [TOPKAM, `${TOPKAM}?2`, 'https://ru.wikipedia.org/wiki/X', 'https://idilesom.com/x', 'https://example-tours.ru/x'];
    expect(textMaterials({ by: 'fact-correction', chars: 10, facts }, 10).map((m) => m.url)).toEqual([TOPKAM, 'https://ru.wikipedia.org/wiki/X']);
    expect(textMaterials({ by: 'fact-correction', chars: 10, facts }, 11)).toEqual([]);
    expect(textMaterials({ by: 'editor-ai', chars: 10, facts }, 10)).toEqual([]);
    expect(textMaterials(null, 10)).toEqual([]);
  });

  it('карточка называет источник ссылкой', async () => {
    const { default: PlaceDescription } = await import('@/components/places/PlaceDescription');
    const props = { name: 'X', essence: null, description: 'Вулкан.', placeId: 'x' };
    const { container, rerender } = render(<PlaceDescription {...props} materials={[{ label: 'Топкам', url: TOPKAM }]} />);
    const line = container.querySelector('[data-place-materials]');
    expect(line?.textContent).toBe('По материалам: Топкам');
    expect(line?.querySelector('a')?.getAttribute('href')).toBe(TOPKAM);
    rerender(<PlaceDescription {...props} />);
    expect(container.querySelector('[data-place-materials]')).toBeNull();
  });
});

describe('пять чистых блоков', () => {
  it('своих туров нет — на их месте блок noTours (27.12), выше чужих предложений; свои туры есть или не прочитались — его нет', async () => {
    const extra = { noTours: <p data-testid="no-tours">рядом</p> };
    const { container } = await card(PLACE, extra);
    const el = container.querySelector('[data-testid="no-tours"]')!;
    const at = (k: string) => el.compareDocumentPosition(container.querySelector(`[data-place-block="${k}"]`)!);
    expect(at('next') & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(at('nearby') & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const failed = await card({ ...PLACE, toursState: 'failed' } as PlaceData, extra);
    expect(failed.container.querySelector('[data-testid="no-tours"]')).toBeNull();
  });

  it('туры не прочитались, а повторное чтение нашло, что их нет, — строка сбоя сменяется блоком noTours', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ success: true, data: PLACE }) })) as unknown as typeof fetch;
    const { findByTestId } = await card({ ...PLACE, toursState: 'failed' } as PlaceData, { noTours: <p data-testid="no-tours">рядом</p> });
    expect(await findByTestId('no-tours')).toBeTruthy();
  });

  it('Авачинский перевал: noTours — выше опасностей, где у него стоят свои туры, и один раз', async () => {
    const { container } = await card(PLACE, { slug: 'avachinskij-pereval', noTours: <p data-testid="no-tours">рядом</p> });
    const els = container.querySelectorAll('[data-testid="no-tours"]');
    expect(els).toHaveLength(1);
    expect(els[0].compareDocumentPosition(container.querySelector('[data-place-block="safety"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('на компьютере: свёрнутое длинное описание не выталкивает «Опасности» от снимка, длинный первый абзац — выталкивает (28.12)', async () => {
    const col = (c: HTMLElement) => c.querySelector('[data-place-block="safety"]')!.closest('[data-place-col]')!.getAttribute('data-place-col');
    const long = 'Длинный рассказ о месте. '.repeat(60);
    const lake = { ...PLACE, locationType: 'lake', essence: null, safety: { ...PLACE.safety, hazardTypes: ['bears'] } };
    const folded = await card({ ...lake, description: `Короткий первый абзац.\n${long}` } as PlaceData);
    expect(col(folded.container)).toBe('beside');
    cleanup();
    const open = await card({ ...lake, description: long } as PlaceData);
    expect(col(open.container)).toBe('left');
  });

  it('первый экран, «О месте и как добраться», «Опасности и связь», «Маршруты и места рядом», FAQ — по порядку', async () => {
    const { container } = await card(PLACE);
    const blocks = [...container.querySelectorAll('[data-place-block]')].map((b) => b.getAttribute('data-place-block'));
    // «Рядом» — отдельной карточкой ниже Tripster (слово владельца 19.12).
    expect(blocks).toEqual(['first-screen', 'about', 'safety', 'next', 'nearby', 'faq']);
    const h2 = [...container.querySelectorAll('h2')].map((h) => h.textContent);
    expect(h2).toEqual(['О месте и как добраться', 'Опасности и связь', 'Маршруты и места рядом', 'Вопросы и ответы']);
    // Старых разделов-дублей нет.
    expect(container.textContent).not.toMatch(/Что знать|Коротко|Безопасность и связь|Дальше/);
  });

  it('туров Ведара в тексте нет — Tripster остаётся в колонке, выше «Рядом», с маркировкой', async () => {
    const { container } = await card(PLACE, {
      tripster: {
        disclosure: 'Реклама. Пример. erid: TestErid123',
        items: [{ id: 1, title: 'Облёт', durationHours: 1, priceText: null, rating: null, reviewCount: null, url: 'https://experience.tripster.ru/experience/1/?erid=TestErid123' }],
      },
    });
    const trip = container.querySelector('[data-place-block="tripster"]')!;
    const nearby = container.querySelector('[data-place-block="nearby"]')!;
    expect(trip.textContent).toContain('Реклама');
    expect(trip.textContent).toContain('erid: TestErid123');
    expect(trip.compareDocumentPosition(nearby) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('строки маршрутов и «Рядом» не распирают страницу на 390 px: подпись длины сжимается и переносится', async () => {
    const long = { ...PLACE, routes: [
      { id: 'r9', slug: 'x', title: 'Вулкан Мутновский', activityType: 'hiking', difficulty: 'medium', distanceKm: null, distanceWithApproachKm: 11, durationHours: null, linkKind: 'waypoint' },
    ] } as unknown as PlaceData;
    const { container } = await card(long);
    const metas = [...container.querySelectorAll('[data-place-block="next"] [data-place-link-meta], [data-place-block="nearby"] [data-place-link-meta]')];
    expect(metas.length).toBe(2);
    const route = metas[0];
    expect(route.textContent).toContain('11 км вместе с подъездом');
    // Длинная подпись не shrink-0: иначе ряд шире экрана и страница получает горизонтальный скролл.
    expect(route.className).not.toMatch(/shrink-0/);
    expect(route.className).toMatch(/min-w-0/);
    expect(route.className).toMatch(/max-w-\[50%\]/);
    expect(route.className).toMatch(/overflow-wrap:anywhere/);
    // Заголовок строки занимает остаток и тоже переносится.
    expect(route.previousElementSibling?.className).toMatch(/min-w-0 flex-1/);
  });

  it('всё внутри <main>, H1 один, плоская шапка и компактный герой', async () => {
    const { container } = await card(PLACE);
    const main = container.querySelector('main#place-content')!;
    expect(main).not.toBeNull();
    expect(main.querySelectorAll('h1').length).toBe(1);
    expect(container.querySelectorAll('h1').length).toBe(1);
    expect(main.querySelector('[data-place-block="faq"]')).not.toBeNull();
    expect(container.querySelector('[data-dyn="Header"]')?.getAttribute('data-flat')).toBe('1');
    expect(main.querySelector('[data-dyn="PlaceHero"]')?.getAttribute('data-compact')).toBe('1');
  });

  it('Топ-16 МЧС: у строки статистики — ссылка на источник с датой; у места вне списка её нет (#4589)', async () => {
    const { container } = await card(PLACE);
    const line = container.querySelector('[data-mchs-top16]')!;
    const a = [...line.querySelectorAll('a')].find((x) => /Источник/.test(x.textContent ?? ''))!;
    expect(a.getAttribute('href')).toBe('https://kamchatka-news.ru/incident/2026/12/21/91569.html');
    expect(a.textContent).toBe('Источник: kamchatka-news.ru, 21.12.2026');
    cleanup();
    const other = await card(PLACE, { slug: 'drugoe-mesto' });
    expect(other.container.querySelector('[data-mchs-top16]')).toBeNull();
  });

  it('хлебные крошки — настоящие <a href>', async () => {
    const { container } = await card(PLACE);
    const hrefs = [...container.querySelectorAll('nav[data-place-breadcrumbs] a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['/', '/places', '/places?location_type=volcano']);
  });

  it('3–4 заполненных факта, без «у нас не записано» и прочерков', async () => {
    const { container } = await card(PLACE);
    const rows = [...container.querySelectorAll('[data-place-facts] > div')];
    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(rows.length).toBeLessThanOrEqual(4);
    for (const r of rows) expect(r.querySelector('dd')!.textContent!.trim()).not.toMatch(/^[—–-]?$/);
    expect(container.textContent).not.toMatch(/у нас не записан/);
    expect(container.querySelector('[data-place-fact-line]')?.textContent).toBe(`${(2323).toLocaleString('ru-RU')} м · 70 км по прямой от Петропавловска`);
  });

  it('GPX — одной ссылкой, в фактах; опасностей не больше трёх', async () => {
    const { container } = await card(PLACE);
    expect(container.querySelectorAll('a[href$="/gpx"]').length).toBe(1);
    expect(placeFirstFacts(PLACE).map((f) => f.label)).toEqual(['KVERT · 11.12', 'Как добраться', 'Точка для навигатора']);
    expect(read('app/places/[id]/_PlaceDetailClient.tsx')).toMatch(/hazardTypes\.slice\(0, 3\)/);
  });

  it('блок 4 — одни SSR-ссылки, без вложенных <a>', async () => {
    const { container } = await card(PLACE);
    const hrefs = [...container.querySelectorAll('#place-next a, [data-place-block="nearby"] a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['/routes/vulkan-mutnovskiy-874283be', '/routes/dachnye', '/places/fumarola']);
    expect(container.querySelectorAll('a a').length).toBe(0);
  });
});

describe('FAQ — нативный <details>, один FAQPage', () => {
  it('свёрнут, ответы в HTML, разметка одна', async () => {
    const { container } = await card(PLACE);
    const faq = container.querySelector('[data-place-block="faq"]')!;
    const details = faq.querySelectorAll('details');
    expect(details.length).toBeGreaterThan(0);
    expect(faq.querySelector('details[open]')).toBeNull();
    for (const d of details) expect(d.querySelector('summary')).not.toBeNull();
    const ld = [...container.querySelectorAll('script[type="application/ld+json"]')]
      .filter((s) => (JSON.parse(s.textContent ?? '{}') as { '@type'?: string })['@type'] === 'FAQPage');
    expect(ld.length).toBe(1);
  });
});

describe('нижней полосы SOS на карточке места нет — SOS в шапке', () => {
  it('страница не рисует PlaceSOS; в карточке нет «МЧС 101» и data-place-sos', async () => {
    const page = code('app/places/[id]/page.tsx');
    expect(page).not.toMatch(/PlaceSOS/);
    const { container } = await card(PLACE);
    expect(container.querySelector('[data-place-sos]')).toBeNull();
    expect(container.textContent).not.toContain('МЧС 101');
    // 112 остаётся словом в «Опасности и связь».
    const p112 = container.querySelector('#place-safety [data-place-112]');
    expect(p112?.textContent).toMatch(/112/);
    expect(p112?.textContent).toMatch(/SOS · 112/);
    // Своей tel:-ссылки у карточки нет: звонок — только через EmergencyAction в шапке.
    expect(container.querySelector('a[href="tel:112"]')).toBeNull();
  });
});

describe('закрытие — только своё, с датой и источником', () => {
  it('Мутновский: проверенное закрытие места — красный сплошной блок', async () => {
    expect(placeClosure('vulkan-mutnovskij')).toBe(MUTNOVSKY_CLOSURE);
    expect(MUTNOVSKY_CLOSURE.closed).toBe(true);
    const { container } = await card(PLACE, { closure: MUTNOVSKY_CLOSURE });
    const block = container.querySelector('[data-place-closure="closed"]')!;
    expect(block).not.toBeNull();
    expect(block.getAttribute('role')).toBe('alert');
    // Вместо даты ручной сверки — живая сводка места (владелец 27.12).
    expect(block.textContent).not.toContain('Проверено на');
    expect(block.querySelector('a[href="/svodka"]')).not.toBeNull();
    expect(block.querySelectorAll('a[href^="http"]').length).toBe(MUTNOVSKY_CLOSURE.sources.length);
    const css = read('components/places/PlaceClosureBlock.tsx');
    expect(css).not.toMatch(/backdrop|blur|rgba\(/);
  });

  it('на виду у закрытия — живая сводка места, факты с датами под раскрытием; карточки не прочитали — «не знаем»', async () => {
    const updatedAt = new Date().toISOString();
    const place = { ...PLACE, realtime: { isOpen: true, status: 'red', reason: 'place_alert', alertMessage: null, activeAlerts: ['Вулкан Мутновский: не приближаться'], updatedAt } } as unknown as PlaceData;
    const live = await card(place, { closure: MUTNOVSKY_CLOSURE });
    expect(live.container.querySelector('[data-place-closure-lead]')?.textContent).toContain('«Вулкан Мутновский: не приближаться»');
    expect(live.container.querySelector('[data-place-closure-details]')?.textContent).toContain('2022');
    cleanup();
    const none = await card({ ...PLACE, realtime: null } as unknown as PlaceData, { closure: MUTNOVSKY_CLOSURE });
    expect(none.container.querySelector('[data-place-closure-lead]')?.textContent).toContain('мы не знаем');
  });

  it('закрытое место: текст подъезда не зовёт на маршрут «лёгким»', async () => {
    const { container } = await card(PLACE, { closure: MUTNOVSKY_CLOSURE });
    expect(container.querySelector('[data-place-access]')?.textContent ?? '').not.toMatch(/лёгк|Через место проходят/);
    // Маршруты остаются ссылками в блоке 4.
    expect(container.querySelector('#place-next a[href="/routes/vulkan-mutnovskiy-874283be"]')).not.toBeNull();
  });

  it('статус без запрета (Ключевская) — спокойная плашка, не красная', async () => {
    expect(KLYUCHEVSKOY_NOTICE.closed).toBeFalsy();
    const { container } = await card(PLACE, { closure: KLYUCHEVSKOY_NOTICE });
    expect(container.querySelector('[data-place-closure="closed"]')).toBeNull();
    expect(container.querySelector('[data-place-closure="notice"]')).not.toBeNull();
  });

  it('закрытие человеком в статусе места (is_open=false) — красный блок со временем пересчёта', async () => {
    const place = { ...PLACE, realtime: { isOpen: false, status: 'red', alertMessage: 'Закрыто приказом дирекции', activeAlerts: [], updatedAt: '2026-12-12T23:18:00Z' } } as unknown as PlaceData;
    const { container } = await card(place);
    const block = container.querySelector('[data-place-closure="closed"]')!;
    expect(block.textContent).toContain('Закрыто приказом дирекции');
    expect(block.textContent).toMatch(/Сводки пересчитаны .* по Камчатке/);
    expect(block.querySelector('a[href="/svodka"]')).not.toBeNull();
  });

  it('открытого места без проверенного закрытия красный блок не трогает', async () => {
    const { container } = await card(PLACE);
    expect(container.querySelector('[data-place-closure]')).toBeNull();
  });

  it('предупреждения: своё — строкой в «Опасности и связь», краевое — только ссылкой в сводку', async () => {
    const place = { ...PLACE, realtime: { isOpen: true, status: 'red', activeAlerts: ['Вулкан Мутновский: не приближаться', 'Штормовое предупреждение по Камчатскому краю'], updatedAt: '2026-12-12T23:18:00Z' } } as unknown as PlaceData;
    const { container } = await card(place);
    const s = container.querySelector('#place-safety')!;
    expect(s.querySelector('[data-place-own-alerts]')?.textContent).toContain('Вулкан Мутновский: не приближаться');
    expect(s.textContent).not.toContain('Штормовое');
    expect(s.querySelector('a[data-regional-link]')?.getAttribute('href')).toBe('/svodka');
  });
});

describe('placeOwnAlerts', () => {
  it('основы названия без родовых слов', () => {
    expect(placeNameStems('Вулкан Мутновский')).toEqual(['мутновск']);
    expect(placeNameStems('Озеро')).toEqual([]);
  });
  it('своё — где названо место или привязанный вулкан; краевое — нет', () => {
    const alerts = ['Вулкан Мутновский: не приближаться', 'Метель в Елизовском районе', 'Ключевской: код оранжевый'];
    expect(placeOwnAlerts(alerts, 'Вулкан Мутновский')).toEqual(['Вулкан Мутновский: не приближаться']);
    expect(placeOwnAlerts(alerts, 'Долина Камня', 'Ключевской')).toEqual(['Ключевской: код оранжевый']);
    expect(hasRegionalAlerts(alerts, 'Вулкан Мутновский')).toBe(true);
    expect(hasRegionalAlerts(['Вулкан Мутновский: не приближаться'], 'Вулкан Мутновский')).toBe(false);
    expect(placeOwnAlerts(alerts, 'Озеро')).toEqual([]);
    expect(placeOwnAlerts(null, 'Вулкан Мутновский')).toEqual([]);
  });
});

describe('подпись фото — одна', () => {
  it('карточка передаёт подпись только герою; компактный герой рисует её на снимке', () => {
    const client = read('app/places/[id]/_PlaceDetailClient.tsx');
    expect((client.match(/<PhotoCredit \{\.\.\.heroCredit\}/g) ?? []).length).toBe(1);
    const hero = read('components/places/PlaceHero.tsx');
    expect(hero).toMatch(/compact && credit && \(\s*<div data-place-photo-credit/);
    // Под снимком (рядом с родом места) подпись — только у прежнего, не компактного героя.
    expect(hero).toMatch(/\{!compact && \(\s*<div className="relative px-4 pt-3 pb-1/);
  });
});
