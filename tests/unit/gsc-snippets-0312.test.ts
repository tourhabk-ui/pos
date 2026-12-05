/**
 * Сниппеты GSC 18.11–02.12 (dataState=all): /flights, /raznica, /fish,
 * /fish/kundzha. Только title и description (og/twitter из тех же полей).
 * H1 и видимый текст не трогаем. Цен и выдуманных фактов нет.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { landingBySlug } from '@/lib/landings/landings';
import { FLIGHTS_PAGE_DESCRIPTION, FLIGHTS_PAGE_TITLE } from '@/lib/seo/flights-meta';
import { FISH_PAGE_DESCRIPTION, FISH_PAGE_H1, FISH_PAGE_TITLE } from '@/lib/seo/fish-page';
import { fishSearchMeta } from '@/lib/seo/fish-description';
import { BRAND_SUFFIX } from '@/lib/seo/title-fit';

const TITLE_MAX = 60;
const DESC_MIN = 140;
const DESC_MAX = 160;

describe('/flights: табло Елизово, рейсы, вылет и прилёт', () => {
  it('title с брендом ≤ 60, description 140–160, факты со страницы', () => {
    expect(FLIGHTS_PAGE_TITLE).toBe('Табло аэропорта Елизово: рейсы, вылет и прилёт');
    expect((FLIGHTS_PAGE_TITLE + BRAND_SUFFIX).length).toBeLessThanOrEqual(TITLE_MAX);
    // Короче прежнего 140–160: без выдуманного домена источника, ~110 символов.
    expect(FLIGHTS_PAGE_DESCRIPTION.length).toBeGreaterThanOrEqual(70);
    expect(FLIGHTS_PAGE_DESCRIPTION.length).toBeLessThanOrEqual(160);
    expect(FLIGHTS_PAGE_DESCRIPTION).toMatch(/Петропавловск-Камчатский/);
    expect(FLIGHTS_PAGE_DESCRIPTION).toMatch(/вылет и прилёт/);
    expect(FLIGHTS_PAGE_DESCRIPTION).toMatch(/задержки и отмены по табло аэропорта/);
    expect(FLIGHTS_PAGE_DESCRIPTION).not.toMatch(/ar-pkc\.ru/);
    expect(FLIGHTS_PAGE_TITLE + FLIGHTS_PAGE_DESCRIPTION).not.toMatch(/₽|руб|билет|2027|лучш/i);
  });

  it('openGraph и twitter берут те же константы', () => {
    const src = readFileSync('app/flights/page.tsx', 'utf8');
    expect(src).toMatch(/title: FLIGHTS_PAGE_TITLE/);
    expect(src).toMatch(/description: FLIGHTS_PAGE_DESCRIPTION/);
    expect(src).toMatch(/twitter:\s*\{[\s\S]*title: FLIGHTS_PAGE_TITLE/);
  });
});

describe('/raznica-vo-vremeni-kamchatka-moskva: «разница с Камчаткой»', () => {
  const l = landingBySlug('raznica-vo-vremeni-kamchatka-moskva');

  it('новый title под запрос, description и H1 прежние', () => {
    expect(l.title).toBe('Разница с Камчаткой — 9 часов впереди Москвы');
    expect((l.title + BRAND_SUFFIX).length).toBeLessThanOrEqual(TITLE_MAX);
    expect(l.description).toBe(
      'Камчатка на 9 часов впереди Москвы (МСК+9, UTC+12) круглый год, перевода часов нет. Когда в Москве полдень, на Камчатке 21:00. С Владивостоком разница 2 часа.',
    );
    expect(l.description.length).toBeGreaterThanOrEqual(DESC_MIN);
    expect(l.description.length).toBeLessThanOrEqual(DESC_MAX);
    expect(l.h1).toBe('Разница во времени между Камчаткой и Москвой');
    expect(l.description).not.toMatch(/₽|руб/);
  });
});

describe('/fish: видовые запросы и царь лососей', () => {
  it('title с брендом ≤ 60, description 120–130 (чтобы сниппет не обрезался), H1 прежний, без цен', () => {
    expect(FISH_PAGE_TITLE).toBe('Рыбы Камчатки: виды, царь лососей — чавыча');
    expect((FISH_PAGE_TITLE + BRAND_SUFFIX).length).toBeLessThanOrEqual(TITLE_MAX);
    expect(FISH_PAGE_DESCRIPTION).toMatch(/^Справочник рыб Камчатки:/);
    expect(FISH_PAGE_DESCRIPTION).toMatch(/виды/);
    expect(FISH_PAGE_DESCRIPTION).toMatch(/сезоны/);
    expect(FISH_PAGE_DESCRIPTION).toMatch(/правила/);
    expect(FISH_PAGE_DESCRIPTION).toMatch(/Царь лососей — чавыча/);
    expect(FISH_PAGE_DESCRIPTION).toMatch(/путёвк/);
    expect(FISH_PAGE_DESCRIPTION).not.toMatch(/^Рыбалка/);
    expect(FISH_PAGE_DESCRIPTION.length).toBeGreaterThanOrEqual(120);
    expect(FISH_PAGE_DESCRIPTION.length).toBeLessThanOrEqual(130);
    expect(FISH_PAGE_H1).toBe('Рыбалка на Камчатке');
    expect(`${FISH_PAGE_TITLE}\n${FISH_PAGE_DESCRIPTION}`).not.toMatch(/₽|руб/);
  });

  it('openGraph и twitter на индексе берут те же константы', () => {
    const src = readFileSync('app/fish/page.tsx', 'utf8');
    expect(src).toMatch(/title: FISH_PAGE_TITLE/);
    expect(src).toMatch(/description: FISH_PAGE_DESCRIPTION/);
    expect(src).toMatch(/twitter:\s*\{[\s\S]*title: FISH_PAGE_TITLE/);
  });
});

describe('/fish/kundzha: латынь убрана из title, сезон не первым', () => {
  it('сниппет из карточки вида, без «Сезон:» в начале', () => {
    const meta = fishSearchMeta('kundzha');
    expect(meta).not.toBeNull();
    expect(meta!.title).toBe('Кунджа на Камчатке — хищный голец');
    expect(meta!.title).not.toMatch(/Salvelinus/);
    expect((meta!.title + BRAND_SUFFIX).length).toBeLessThanOrEqual(TITLE_MAX);
    expect(meta!.description.startsWith('Сезон:')).toBe(false);
    expect(meta!.description).toMatch(/хищный голец/);
    expect(meta!.description).toMatch(/Сезон — июль — сентябрь\.$/);
    expect(meta!.description.length).toBeGreaterThanOrEqual(DESC_MIN);
    expect(meta!.description.length).toBeLessThanOrEqual(DESC_MAX);
    expect(`${meta!.title}\n${meta!.description}`).not.toMatch(/₽|руб/);
  });
});
