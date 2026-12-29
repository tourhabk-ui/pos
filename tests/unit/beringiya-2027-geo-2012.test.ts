/** /gonka-beringiya: апгрейд под 2027 (аудит Сыщика и спека Эскиза 20.12). */
import { describe, it, expect } from 'vitest';
import { landingBySlug, LANDING_CROSS_LINKS_EXTRA } from '@/lib/landings/landings';
import { landingDesign } from '@/lib/landings/design';
import { beringiyaEventJsonLd } from '@/components/landings/BeringiyaStatus';

describe('/gonka-beringiya 2027', () => {
  const l = landingBySlug('gonka-beringiya');
  it('туры после лида и TouristTrip с Offer из базы', () => {
    expect(landingDesign('gonka-beringiya').toursAfterLead).toBe(true);
    expect(landingDesign('gonka-beringiya').itemListOffers).toBe(true);
  });
  it('SportsEvent без выдуманного endDate', () => {
    const e = beringiyaEventJsonLd();
    expect(e['@type']).toBe('SportsEvent');
    expect(e.startDate).toBe('2027-02-27');
    expect(e).not.toHaveProperty('endDate');
    // Организатор и описание — то, что названо на самой странице; снимка гонки и участников у нас нет.
    expect(l.before + l.after).toContain(`организатор — ${(e.organizer as { name: string }).name}`);
    expect(String(e.description)).toContain('Мильково → Палана → Эссо');
    expect(e).not.toHaveProperty('performer');
    expect(e).not.toHaveProperty('image');
  });
  it('таблица 2027 выше архива 2026, без сроков заявок из АиФ', () => {
    const t2027 = l.before.indexOf('### Дистанции Берингии-2027');
    const a2026 = l.before.indexOf('## Архив 2026');
    expect(t2027).toBeGreaterThan(0);
    expect(a2026).toBeGreaterThan(t2027);
    expect(l.before + l.after).not.toMatch(/до 30 декабря|15 января/);
    expect(l.before).toContain('beringia41.ru');
  });
  it('FAQ: два новых вопроса', () => {
    expect(l.after).toContain('**Какой маршрут у Берингии-2027?**');
    expect(l.after).toContain('**Может ли турист посмотреть старт гонки в Мильково и когда объявят спринт/пролог?**');
  });
  it('входящие ссылки с пяти живых страниц', () => {
    for (const p of ['/calendar', '/articles/esso', '/routes/gonka-na-sobachih-upryazhkah-beringiya-avacha', '/catalog/tours/lagexp-pitomnik-ezdovykh-sobak-snezhnye-psy', '/catalog/tours/lagexp-dukh-kamchatki']) {
      expect(LANDING_CROSS_LINKS_EXTRA[p]?.some((x) => x.href === '/gonka-beringiya')).toBe(true);
    }
  });
});
