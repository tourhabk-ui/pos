/**
 * Сниппет /klyuchevskaya-sopka-izverzhenie, 06.12.2026; текст description одобрен владельцем 11.12.2026 22:35 КМЧ.
 * Меняем только title и meta description (og/twitter из тех же полей).
 * H1 и текст страницы не трогаем.
 */
import { describe, it, expect } from 'vitest';
import { landingBySlug } from '@/lib/landings/landings';
import { BRAND_SUFFIX } from '@/lib/seo/title-fit';

const TITLE = 'Ключевская сопка: извержение и можно ли ехать';
const DESCRIPTION =
  'Ключевская сопка: вершинное извержение 15–30 августа 2026 года по данным KVERT. Можно ли ехать и приближаться к вулкану — сверяйте сводки KVERT и парка.';
const H1 = 'Ключевская сопка: извержение и можно ли ехать';

describe('/klyuchevskaya-sopka-izverzhenie: сниппет под запросы GSC 06.12', () => {
  const l = landingBySlug('klyuchevskaya-sopka-izverzhenie');

  it('title без года, с брендом ≤ 60; description 130–155; H1 прежний', () => {
    expect(l.title).toBe(TITLE);
    expect(l.title).not.toMatch(/2026|2027/);
    expect((l.title + BRAND_SUFFIX).length).toBeLessThanOrEqual(60);
    expect(l.description).toBe(DESCRIPTION);
    expect(l.description.length).toBeGreaterThanOrEqual(130);
    expect(l.description.length).toBeLessThanOrEqual(155);
    expect(l.description).toMatch(/15–30 августа 2026 года/);
    expect(l.description).toMatch(/по данным KVERT/);
    expect(l.description).toMatch(/можно ли ехать/i);
    expect(l.description).toMatch(/сверяйте сводки KVERT и парка/);
    expect(l.description).not.toMatch(/сегодня|сейчас/);
    expect(l.description).not.toMatch(/20\.11|19\.11|зелён|оранж|жёлт/);
    expect(`${l.title}\n${l.description}`).not.toMatch(/₽|руб/);
    expect(l.h1).toBe(H1);
    expect(l.before).toMatch(/стратовулкан высотой 4750 м/);
  });
});
