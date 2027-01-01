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
    expect(FLIGHTS_PAGE_TITLE).toBe('Онлайн-табло аэропорта Елизово: вылет и прилёт');
    expect((FLIGHTS_PAGE_TITLE + BRAND_SUFFIX).length).toBeLessThanOrEqual(TITLE_MAX);
    expect(FLIGHTS_PAGE_DESCRIPTION.length).toBeGreaterThanOrEqual(140);
    expect(FLIGHTS_PAGE_DESCRIPTION.length).toBeLessThanOrEqual(160);
    expect(FLIGHTS_PAGE_DESCRIPTION).toMatch(/Онлайн-табло вылета и прилёта аэропорта Елизово/);
    expect(FLIGHTS_PAGE_DESCRIPTION).toMatch(/Петропавловск-Камчатский/);
    expect(FLIGHTS_PAGE_DESCRIPTION).toMatch(/задержки и отмены по табло аэропорта/);
    expect(FLIGHTS_PAGE_DESCRIPTION).toMatch(/время камчатское/);
    expect(FLIGHTS_PAGE_DESCRIPTION).not.toMatch(/сейчас|не старше 3 минут/i);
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

  it('title со словами «во времени», description без примера с полуднем, H1 прежний', () => {
    expect(l.title).toBe('Время на Камчатке и разница с Москвой — 9 часов');
    expect((l.title + BRAND_SUFFIX).length).toBeLessThanOrEqual(TITLE_MAX);
    expect(l.description).toBe(
      'Время на Камчатке — МСК+9 (UTC+12). Разница во времени между Камчаткой и Москвой — 9 часов зимой и летом. Таблица разницы с другими городами России.',
    );
    expect(l.description.length).toBeGreaterThanOrEqual(DESC_MIN);
    expect(l.description.length).toBeLessThanOrEqual(DESC_MAX);
    expect(l.h1).toBe('Разница во времени между Камчаткой и Москвой');
    expect(l.description).not.toMatch(/₽|руб/);
  });
});

describe('/fish: головной запрос «рыбалка на Камчатке» 2026–2027', () => {
  it('title и description 2026–2027 (утверждённый сниппет 21.12), H1 прежний, без цен', () => {
    expect(FISH_PAGE_TITLE).toBe('Рыба Камчатки: названия и виды, рыбалка 2026–2027');
    expect((FISH_PAGE_TITLE + BRAND_SUFFIX).length).toBeLessThanOrEqual(70);
    expect(FISH_PAGE_DESCRIPTION).toBe('Какая рыба водится на Камчатке (чавыча, нерка, кижуч, горбуша, кета, микижа, голец) и когда клюёт: 15 видов, календарь по месяцам, путёвки, реки и туры.');
    expect(FISH_PAGE_DESCRIPTION).toMatch(/15 видов/);
    expect(FISH_PAGE_DESCRIPTION).toMatch(/путёвк/);
    expect(FISH_PAGE_DESCRIPTION.length).toBeGreaterThanOrEqual(DESC_MIN);
    expect(FISH_PAGE_DESCRIPTION.length).toBeLessThanOrEqual(DESC_MAX);
    expect(FISH_PAGE_H1).toBe('Рыба Камчатки: названия, виды и рыбалка');
    expect(`${FISH_PAGE_TITLE}\n${FISH_PAGE_DESCRIPTION}`).not.toMatch(/₽|руб/);
  });

  it('openGraph и twitter на индексе берут те же поля', () => {
    const src = readFileSync('app/fish/page.tsx', 'utf8');
    expect(src).toMatch(/title: FISH_PAGE_TITLE/);
    expect(src).toMatch(/fishMetaDescription/);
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
    expect(meta!.description).toMatch(/Сезон ловли — июль–сентябрь/);
    expect(meta!.description).toMatch(/кунжа/);
    expect(meta!.description.length).toBeGreaterThanOrEqual(DESC_MIN);
    expect(meta!.description.length).toBeLessThanOrEqual(DESC_MAX);
    expect(`${meta!.title}\n${meta!.description}`).not.toMatch(/₽|руб/);
  });
});
