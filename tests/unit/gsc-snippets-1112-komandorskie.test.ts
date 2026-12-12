/**
 * Сниппет /komandorskie-ostrova-kak-popast, 11.12.2026 (одобрено владельцем 22:35 КМЧ).
 * Меняем только title и meta description (og/twitter из тех же полей).
 * H1, текст страницы и блок туров не трогаем.
 */
import { describe, it, expect } from 'vitest';
import { landingBySlug } from '@/lib/landings/landings';
import { BRAND_SUFFIX } from '@/lib/seo/title-fit';

const TITLE = 'Командорские острова: как попасть и как добраться';
const DESCRIPTION =
  'Как попасть на Командорские острова и как добраться: самолёт в Никольское по предварительной записи, теплоход раз в месяц, круиз. Разрешения.';
const H1 = 'Командорские острова: как попасть';

describe('/komandorskie-ostrova-kak-popast: сниппет под запросы GSC 11.12', () => {
  const l = landingBySlug('komandorskie-ostrova-kak-popast');

  it('title с брендом ≤ 60, description 130–155, H1 прежний, без цен и года', () => {
    expect(l.title).toBe(TITLE);
    expect((l.title + BRAND_SUFFIX).length).toBeLessThanOrEqual(60);
    expect(l.description).toBe(DESCRIPTION);
    expect(l.description.length).toBeGreaterThanOrEqual(130);
    expect(l.description.length).toBeLessThanOrEqual(155);
    expect(l.title).toMatch(/как попасть/);
    expect(l.title).toMatch(/как добраться/);
    expect(l.description).toMatch(/^Как попасть на Командорские острова и как добраться/);
    expect(l.description).toMatch(/по предварительной записи/);
    expect(`${l.title}\n${l.description}`).not.toMatch(/₽|руб|2026|2027|билет/i);
    expect(l.h1).toBe(H1);
    expect(l.before).toMatch(/ДЕ 139\/140/);
  });
});
