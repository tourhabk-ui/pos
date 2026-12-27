/**
 * Сниппет /klyuchevskaya-sopka-izverzhenie: обновлён 19.12.2026 по объединённому
 * брифу Сыщика и Эскиза (одобрение владельца 19.12.2026 «и эскизера подключай»).
 */
import { describe, it, expect } from 'vitest';
import { landingBySlug } from '@/lib/landings/landings';
import { BRAND_SUFFIX, TITLE_LIMIT } from '@/lib/seo/title-fit';

const TITLE = 'Ключевская сопка сейчас: извержение 2026 и можно ли ехать';
const DESCRIPTION =
  'Ключевская сопка: последнее извержение 15–30 августа 2026, текущий код KVERT, можно ли приближаться сейчас, ссылки на мониторинг и сводку.';
const H1 = 'Ключевская сопка: извержение и можно ли ехать';

describe('/klyuchevskaya-sopka-izverzhenie: сниппет под топ-3 GSC (19.12)', () => {
  const l = landingBySlug('klyuchevskaya-sopka-izverzhenie');

  it('title с «сейчас» и «2026», с брендом ≤ 65; description ≤ 155; H1 прежний', () => {
    expect(l.title).toBe(TITLE);
    expect(l.title).toMatch(/сейчас/i);
    expect(l.title).toMatch(/2026/);
    expect((l.title + BRAND_SUFFIX).length).toBeLessThanOrEqual(TITLE_LIMIT);
    expect(l.description).toBe(DESCRIPTION);
    expect(l.description.length).toBeGreaterThanOrEqual(130);
    expect(l.description.length).toBeLessThanOrEqual(155);
    expect(l.description).toMatch(/15–30 августа 2026/);
    expect(l.description).toMatch(/KVERT/);
    // Код вулкана в описании не пишется цветом с датой: он живой и устаревает (владелец 27.12).
    expect(l.description).not.toMatch(/зелён|\d{2}\.\d{2}\.2026/);
    expect(l.title + '\n' + l.description).not.toMatch(/₽|руб/);
    expect(l.h1).toBe(H1);
    expect(l.before).toMatch(/стратовулкан высотой 4750 м/);
  });
});
