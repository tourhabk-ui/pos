/**
 * Сниппет /flights, 07.12: title и description под запросы GSC
 * «табло елизово», «аэропорт елизово табло», «табло вылета елизово».
 * Только константы в lib/seo/flights-meta.ts; H1 и видимое не трогаем.
 * Open Graph и Twitter берут те же поля.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { FLIGHTS_PAGE_DESCRIPTION, FLIGHTS_PAGE_TITLE } from '@/lib/seo/flights-meta';
import { BRAND_SUFFIX } from '@/lib/seo/title-fit';

const TITLE_MAX = 60;
const DESC_MIN = 140;
const DESC_MAX = 160;

describe('/flights: сниппет 07.12, онлайн-табло Елизово', () => {
  it('title с брендом ≤ 60, description 140–160, факты со страницы', () => {
    expect(FLIGHTS_PAGE_TITLE).toBe('Онлайн-табло аэропорта Елизово: вылет и прилёт');
    expect(FLIGHTS_PAGE_TITLE.length).toBe(46);
    expect((FLIGHTS_PAGE_TITLE + BRAND_SUFFIX).length).toBe(54);
    expect((FLIGHTS_PAGE_TITLE + BRAND_SUFFIX).length).toBeLessThanOrEqual(TITLE_MAX);

    expect(FLIGHTS_PAGE_DESCRIPTION).toBe(
      'Онлайн-табло вылета и прилёта аэропорта Елизово (Петропавловск-Камчатский, PKC). Рейсы, задержки и отмены по табло аэропорта; время камчатское.',
    );
    expect(FLIGHTS_PAGE_DESCRIPTION.length).toBe(143);
    expect(FLIGHTS_PAGE_DESCRIPTION.length).toBeGreaterThanOrEqual(DESC_MIN);
    expect(FLIGHTS_PAGE_DESCRIPTION.length).toBeLessThanOrEqual(DESC_MAX);
    expect(FLIGHTS_PAGE_DESCRIPTION).toMatch(/онлайн-табло вылета и прилёта/i);
    expect(FLIGHTS_PAGE_DESCRIPTION).toMatch(/Елизово/);
    expect(FLIGHTS_PAGE_DESCRIPTION).toMatch(/Петропавловск-Камчатский/);
    expect(FLIGHTS_PAGE_DESCRIPTION).toMatch(/PKC/);
    expect(FLIGHTS_PAGE_DESCRIPTION).toMatch(/задержки и отмены по табло аэропорта/);
    expect(FLIGHTS_PAGE_DESCRIPTION).toMatch(/время камчатское/);
    expect(FLIGHTS_PAGE_DESCRIPTION).not.toMatch(/трансфер/i);
    expect(FLIGHTS_PAGE_DESCRIPTION).not.toMatch(/сейчас|не старше 3 минут/i);
    expect(FLIGHTS_PAGE_TITLE + FLIGHTS_PAGE_DESCRIPTION).not.toMatch(/₽|руб|билет|2026|2027|лучш/i);
  });

  it('openGraph и twitter берут те же константы, H1 в page.tsx не задаётся', () => {
    const src = readFileSync('app/flights/page.tsx', 'utf8');
    expect(src).toMatch(/title: FLIGHTS_PAGE_TITLE/);
    expect(src).toMatch(/description: FLIGHTS_PAGE_DESCRIPTION/);
    expect(src).toMatch(/openGraph:\s*\{[\s\S]*title: FLIGHTS_PAGE_TITLE/);
    expect(src).toMatch(/twitter:\s*\{[\s\S]*title: FLIGHTS_PAGE_TITLE/);
    expect(src).not.toMatch(/<h1/);
  });
});
