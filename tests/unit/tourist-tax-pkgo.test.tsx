/**
 * Туристический налог 3% в Петропавловске-Камчатском с 01.01.2027 (02.01.2027).
 *
 * Держится: один факт — слово в слово — на всех поверхностях: FAQ (миграция
 * 1670), посадочная «Где остановиться на Камчатке», витрина /accommodations
 * (серверный HTML) и ответ search_accommodations для Кузьмича и MCP. У факта
 * есть источник (решение Гордумы № 156-нд) и дата проверки. Ставок других
 * муниципалитетов нигде не придумано.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';

const poolQueryMock = vi.fn<(sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>>();
vi.mock('@/lib/db-pool', () => ({
  pool: { query: (sql: string, params?: unknown[]) => poolQueryMock(sql, params) },
}));
vi.mock('@/lib/stay/demand-record', () => ({ recordAgentStaySearch: async () => undefined }));
// Витрина рендерится целиком, без базы и тяжёлых клиентских частей: список жилья
// не прочитался (null), шапка и перекрёстная ссылка — заглушки.
vi.mock('@/app/api/accommodations/route', () => ({
  GET: async () => new Response(JSON.stringify({ success: false, error: 'нет базы в тесте' }), { status: 503 }),
}));
vi.mock('@/app/accommodations/_AccommodationsClient', () => ({ AccommodationsClient: () => null }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/landings/LandingCrossLink', () => ({ LandingCrossLink: () => null }));

import { TOURIST_TAX_PKGO, touristTaxNoteLine } from '@/lib/stay/tourist-tax';
import { TouristTaxNote } from '@/components/stay/TouristTaxNote';
import { landingBySlug } from '@/lib/landings/landings';
import { searchAccommodationsForKuzmich } from '@/lib/kuzmich/accommodation-search';
import AccommodationsPage from '@/app/accommodations/(list)/page';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf-8');
const MIGRATION = read('migrations/1670_faq_tourist_tax_pkgo.sql');
const landing = () => { const l = landingBySlug('gde-ostanovitsya-na-kamchatke'); return l.before + l.after; };

/** Любое «N%» рядом с названием другого поселения — выдуманная ставка. */
const OTHER_TOWN_RATE = /(Елизов|Паратунк|Вилючинск|Мильков|Эссо|Усть-Камчатск|Пионерск)[^.\n]{0,80}\d\s?%/;

beforeEach(() => {
  poolQueryMock.mockReset();
});

describe('факт и источник', () => {
  it('3% с 1 января 2027, решение № 156-нд, ссылка и дата проверки', () => {
    expect(TOURIST_TAX_PKGO.sentence).toContain('3%');
    expect(TOURIST_TAX_PKGO.sentence).toContain('1 января 2027 года');
    expect(TOURIST_TAX_PKGO.sentence).toContain('№ 156-нд');
    expect(TOURIST_TAX_PKGO.sourceTitle).toContain('от 25.10.2024 № 156-нд');
    expect(TOURIST_TAX_PKGO.sourceUrl).toBe('https://base.garant.ru/410661550/9e3305d0d08ff111955ebd93afd10878/');
    expect(TOURIST_TAX_PKGO.checkedAt).toMatch(/^\d{2}\.\d{2}\.\d{4}$/);
    const line = touristTaxNoteLine();
    expect(line).toContain(TOURIST_TAX_PKGO.sourceUrl);
    expect(line).toContain(`проверено ${TOURIST_TAX_PKGO.checkedAt}`);
  });

  it('про другие поселения — без чисел', () => {
    expect(TOURIST_TAX_PKGO.othersSentence).not.toMatch(/\d/);
  });
});

describe('FAQ: миграция 1670', () => {
  it('дописывает факт к «Где остановиться на Камчатке?» и заводит отдельный вопрос', () => {
    expect(MIGRATION).toMatch(/WHERE question = 'Где остановиться на Камчатке\?'/);
    expect(MIGRATION).toMatch(/NOT LIKE '%156-нд%'/);
    expect(MIGRATION).toContain("'Есть ли туристический налог на Камчатке?'");
    expect(MIGRATION).toMatch(/WHERE NOT EXISTS/);
  });

  it('текст — слово в слово из lib/stay/tourist-tax.ts, с источником и датой', () => {
    expect(MIGRATION).toContain(TOURIST_TAX_PKGO.sentence);
    expect(MIGRATION).toContain(TOURIST_TAX_PKGO.othersSentence);
    expect(MIGRATION).toContain(TOURIST_TAX_PKGO.sourceTitle);
    expect(MIGRATION).toContain(TOURIST_TAX_PKGO.sourceUrl);
    expect(MIGRATION).toContain(`проверено ${TOURIST_TAX_PKGO.checkedAt}`);
  });

  it('старая миграция 106 не тронута, ставок других поселений нет', () => {
    expect(read('migrations/106_faqs_kamchatka.sql')).not.toMatch(/туристическ\S* налог|156-нд/i);
    const body = MIGRATION.split('\n').filter((l) => !l.startsWith('--')).join('\n');
    expect(body).not.toMatch(OTHER_TOWN_RATE);
    expect(body.match(/\d\s?%/g)?.every((p) => /^[123]\s?%$/.test(p))).toBe(true);
  });
});

describe('посадочная «Где остановиться на Камчатке»', () => {
  it('факт, источник № 156-нд в списке источников и дата проверки', () => {
    const t = landing();
    expect(t).toContain(TOURIST_TAX_PKGO.sentence.replace(/\.$/, ''));
    expect(t).toContain(TOURIST_TAX_PKGO.othersSentence);
    expect(t.split('## Источники')[1]).toContain(TOURIST_TAX_PKGO.sourceUrl);
    expect(t).toContain('Проверено 02.01.2027');
    expect(landingBySlug('gde-ostanovitsya-na-kamchatke').dateModified).toBe('2027-01-02');
  });

  it('ставок Елизово, Паратунки и других поселений не придумано', () => {
    expect(landing()).not.toMatch(OTHER_TOWN_RATE);
  });
});

describe('витрина /accommodations', () => {
  it('справка рисуется на сервере: 3%, № 156-нд, ссылка на решение и дата', () => {
    const html = renderToStaticMarkup(<TouristTaxNote />);
    expect(html).toContain('3%');
    expect(html).toContain('№ 156-нд');
    expect(html).toContain(`href="${TOURIST_TAX_PKGO.sourceUrl}"`);
    expect(html).toContain(`проверено ${TOURIST_TAX_PKGO.checkedAt}`);
  });

  it('страница витрины отдаёт справку в серверном HTML, даже когда список не прочитался', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const html = renderToStaticMarkup(await AccommodationsPage());
    err.mockRestore();
    expect(html).toContain('data-tourist-tax-note');
    expect(html).toContain('3%');
    expect(html).toContain('№ 156-нд');
    expect(html).toContain(`href="${TOURIST_TAX_PKGO.sourceUrl}"`);
  });

  it('главная / справку не получает', () => {
    expect(read('app/page.tsx')).not.toContain('TouristTaxNote');
  });
});

describe('search_accommodations (Кузьмич и MCP)', () => {
  it('найденное жильё — с фактом о налоге, источником и датой', async () => {
    poolQueryMock.mockResolvedValue({
      rows: [{
        id: 'a1', name: 'Гостевой дом', type: 'guesthouse', address: null, location_zone: 'Петропавловск-Камчатский',
        price_per_night_from: '5000', price_per_night_to: null, short_description: null, rating: null,
        external_booking_url: null, has_contact_phone: false, no_rooms: false,
      }],
    });
    const out = await searchAccommodationsForKuzmich({});
    expect(out).toContain('Гостевой дом');
    expect(out).toContain('3%');
    expect(out).toContain('№ 156-нд');
    expect(out).toContain(TOURIST_TAX_PKGO.sourceUrl);
    expect(out).toContain(`проверено ${TOURIST_TAX_PKGO.checkedAt}`);
    expect(out).not.toMatch(OTHER_TOWN_RATE);
  });

  it('сбой базы остаётся сбоем, без справки', async () => {
    poolQueryMock.mockRejectedValue(Object.assign(new Error('x'), { code: '57P01' }));
    const out = await searchAccommodationsForKuzmich({});
    expect(out).toMatch(/Не смог посмотреть витрину жилья/);
    expect(out).not.toContain('156-нд');
  });
});
