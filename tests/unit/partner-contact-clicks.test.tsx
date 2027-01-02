/**
 * Нажатия на контакты исполнителя (#4951): телефон, мессенджеры, сайт и видео
 * на карточке тура и странице компании.
 *
 * Сторож судит поведение: рендер настоящей карточки и страницы, нажатие на
 * каждую кнопку и тело ушедшего маяка; приёмник — вызовом; строка воронки —
 * рендером. Держится:
 *   - у каждой кнопки контакта свой вид канала, и маяк называет тур или компанию;
 *   - номер, ник и ссылка в маяк не попадают;
 *   - переход не отменяется: телефон набирается, чат открывается;
 *   - приёмник берёт только слово из списка и только у этого шага;
 *   - ноль нажатий и «не сосчитано» — разные слова (§4.0).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { NextRequest } from 'next/server';

const dbQuery = vi.hoisted(() => vi.fn());
const poolQuery = vi.hoisted(() => vi.fn());
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => dbQuery(...a) }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: poolQuery } }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/catalog/tours/100',
  useSearchParams: () => new URLSearchParams(),
  notFound: () => { throw new Error('notFound'); },
  permanentRedirect: () => { throw new Error('redirect'); },
}));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/layout/Footer', () => ({ Footer: () => null }));
vi.mock('@/components/operators/OperatorLeadForm', () => ({ OperatorLeadForm: () => null }));
vi.mock('@/components/marketplace/TourReviewForm', () => ({ default: () => null }));
vi.mock('@/components/marketplace/MessageOperatorButton', () => ({ default: () => null }));
vi.mock('@/components/safety/SafetyWarnings', () => ({ default: () => null }));
vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })));

import TourDetailClient from '@/app/catalog/tours/[id]/_TourDetailClient';
import { POST } from '@/app/api/funnel/route';
import { CONTACT_CHANNELS, CONTACT_CHANNEL_RU } from '@/lib/funnel/contact-channel';
import { loadContactClicks } from '@/lib/analytics/contact-clicks';
import { resolveFunnelWindow, type FunnelExecutor } from '@/lib/analytics/funnel-window';
import { ContactClicksLine } from '@/app/hub/admin/traffic/_FunnelWindow';

/** Вымышленные контакты: номера из диапазона для примеров, ники не настоящие. */
const CONTACTS = {
  phone: '+79000000001', phone2: '+79000000002', whatsapp: '+79000000003',
  telegram_contact: 'primer_lichka', telegram_channel: 'https://t.me/primer_kanal',
  max: 'https://max.ru/u/primer', tiktok: '@primer.video', website: 'https://primer.example',
  email: 'pochta@primer.example',
};
const LEAKS = /9000000|primer|http|t\.me|@/;

const beacons: Array<Record<string, unknown>> = [];
let pending: Promise<unknown>[] = [];
beforeEach(() => {
  beacons.length = 0;
  pending = [];
  Object.defineProperty(navigator, 'sendBeacon', {
    configurable: true,
    value: (url: string, body: Blob) => {
      if (url === '/api/funnel') {
        pending.push(new Promise<void>((resolve) => {
          const r = new FileReader();
          r.onload = () => { beacons.push(JSON.parse(String(r.result)) as Record<string, unknown>); resolve(); };
          r.readAsText(body);
        }));
      }
      return true;
    },
  });
  poolQuery.mockReset();
  poolQuery.mockResolvedValue({ rows: [], rowCount: 1 });
});
afterEach(cleanup);

/** Нажать ссылку и вернуть тело маяка; переход не должен быть отменён. */
async function clickAndRead(link: HTMLElement): Promise<Record<string, unknown>> {
  const before = beacons.length;
  // jsdom переход не исполняет; отмену видно по возвращённому значению.
  const allowed = fireEvent.click(link);
  expect(allowed, `переход отменён: ${link.textContent}`).toBe(true);
  await Promise.all(pending);
  expect(beacons.length, `маяк не ушёл: ${link.textContent}`).toBe(before + 1);
  return beacons[beacons.length - 1]!;
}

const TOUR = {
  id: 100, slug: 'primer', title: 'Тур для примера', description: 'Описание.', short_description: 'Коротко',
  base_price: '7000', price_old: null, price_unit: 'per_person', activity_type: 'cultural', location_type: 'village',
  location_name: 'Место', latitude: null, longitude: null, meeting_point: null, pickup_type: 'hotel_pickup',
  pickup_details: null, cancellation_policy: null, tour_image: null, photos: [], max_participants: null,
  min_participants: null, duration_hours: '3', duration_type: 'single_day', multi_day_count: null, difficulty: null,
  included: null, not_included: null, what_to_bring: null, season_start: null, season_end: null,
  seasonal_only: null, weather_dependent: null, rating: null, review_count: 0, operator_name: 'Компания Пример',
  operator_id: 'p-100', operator_contacts: CONTACTS, operator_photo_credits: null,
};

describe('карточка тура', () => {
  it('каждая кнопка контакта шлёт свой вид канала и id тура, без номера и ссылки', async () => {
    render(<TourDetailClient tour={TOUR} reviews={[]} />);
    fireEvent.click(screen.getByRole('button', { name: /Другие контакты/ }));
    const expected: Array<[string, string]> = [
      ['tel:+79000000001', 'phone'], ['tel:+79000000002', 'phone'],
      ['https://wa.me/79000000003', 'whatsapp'],
      ['https://t.me/primer_lichka', 'telegram'], ['https://t.me/primer_kanal', 'telegram_channel'],
      ['https://www.tiktok.com/@primer.video', 'video'],
      ['https://max.ru/u/primer', 'max'], ['https://primer.example', 'site'],
    ];
    for (const [href, source] of expected) {
      const link = document.querySelector<HTMLAnchorElement>(`a[href="${href}"]`);
      expect(link, `нет кнопки ${source}`).not.toBeNull();
      const body = await clickAndRead(link!);
      expect(body).toEqual({ step: 'partner_contact', entity_id: '100', source });
      expect(JSON.stringify(body)).not.toMatch(LEAKS);
    }
  });

  it('один канал без личного чата подписан «Telegram», а считается каналом', async () => {
    render(<TourDetailClient tour={{ ...TOUR, operator_contacts: { telegram_channel: CONTACTS.telegram_channel } }} reviews={[]} />);
    const link = document.querySelector<HTMLAnchorElement>('a[href="https://t.me/primer_kanal"]')!;
    expect(link.textContent?.trim()).toBe('Telegram');
    expect((await clickAndRead(link)).source).toBe('telegram_channel');
  });
});

describe('страница компании', () => {
  const PROFILE = {
    id: 'c-7', slug: 'primer-co', name: 'Компания Пример', category: 'operator', description: null, short_description: 'Коротко',
    hero_image: null, logo_image: null, gallery: [], gallery_credits: {}, services: null, features: null, faq: null,
    season_info: null, reviews_data: null, contacts: CONTACTS as unknown, location: null, legal_info: null, contact: null,
    rating: null, review_count: '0', is_verified: false, experience_years: null, photo_url: null, tour_review_count: 0,
    registry_status: null, registry_number: null, registry_checked_at: null, created_at: '2026-01-01', materials_consent: null,
  };
  async function renderPage(contacts: unknown) {
    dbQuery.mockReset();
    dbQuery.mockImplementation(async (sql: string) => (
      /FROM partners\s+WHERE slug = ANY/.test(sql) ? { rows: [{ ...PROFILE, contacts }] } : { rows: [] }
    ));
    const { default: Page } = await import('@/app/operators/[slug]/page');
    render(await Page({ params: Promise.resolve({ slug: 'primer-co' }) } as never));
  }

  it('каждая ссылка раздела «Контакты» шлёт свой вид канала и id компании', async () => {
    await renderPage(CONTACTS);
    const box = screen.getByRole('heading', { level: 2, name: 'Контакты' }).closest('section') as HTMLElement;
    const links = Array.from(box.querySelectorAll<HTMLAnchorElement>('a[href]'));
    const sent: string[] = [];
    for (const link of links) {
      const body = await clickAndRead(link);
      expect(body).toMatchObject({ step: 'partner_contact', entity_id: 'c-7' });
      expect(JSON.stringify(body)).not.toMatch(LEAKS);
      sent.push(String(body.source));
    }
    expect(sent.sort()).toEqual(['phone', ...CONTACT_CHANNELS].sort());
  });

  it('контакты списком людей — звонок считается тоже', async () => {
    await renderPage([{ name: 'Гид', phone: '+79000000001' }]);
    expect(await clickAndRead(document.querySelector<HTMLAnchorElement>('a[href="tel:+79000000001"]')!))
      .toEqual({ step: 'partner_contact', entity_id: 'c-7', source: 'phone' });
  });
});

describe('приёмник', () => {
  let n = 0;
  const post = (body: unknown) => POST(new NextRequest('http://localhost/api/funnel', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Firefox/130.0', 'x-forwarded-for': `10.8.0.${++n}` },
    body: JSON.stringify(body),
  }));

  it.each([...CONTACT_CHANNELS])('вид «%s» пишется в source', async (source) => {
    expect((await post({ step: 'partner_contact', entity_id: '100', source })).status).toBe(204);
    expect(poolQuery.mock.calls[0]![1]).toEqual(['partner_contact', '100', expect.any(String), false, source]);
  });

  it('номер, ссылка и чужое слово вместо вида — отказ, в базу ничего', async () => {
    for (const source of ['+79000000001', 'https://t.me/primer', 'vk', '']) {
      const res = await post({ step: 'partner_contact', entity_id: '100', source });
      // Пустая строка — не слово списка.
      expect(res.status, source).toBe(400);
    }
    expect(poolQuery).not.toHaveBeenCalled();
  });

  it('вид канала у другого шага — отказ; закэшированная страница без вида — принимается', async () => {
    expect((await post({ step: 'booking_start', entity_id: '100', source: 'phone' })).status).toBe(400);
    expect(poolQuery).not.toHaveBeenCalled();
    expect((await post({ step: 'partner_contact', entity_id: 'p-1' })).status).toBe(204);
    expect(poolQuery.mock.calls[0]![1]![4]).toBeNull();
  });
});

describe('строка воронки', () => {
  const win = () => {
    const r = resolveFunnelWindow({ range: '7d' }, new Date('2027-01-01T05:00:00Z'));
    if (!r.ok) throw new Error(r.error);
    return r.window;
  };
  const exec = (q: () => Promise<unknown>) => ({ query: q }) as unknown as FunnelExecutor;

  it('числа — по видам, от большего; без вида — отдельно; незнакомое слово не теряется', async () => {
    const clicks = await loadContactClicks(win(), exec(async () => ({
      rows: [{ channel: 'site', n: 1 }, { channel: 'phone', n: 4 }, { channel: null, n: 2 }, { channel: 'vk', n: 1 }],
    })));
    expect(clicks).toEqual({ total: 8, by_channel: [{ channel: 'phone', n: 4 }, { channel: 'site', n: 1 }], unnamed: 3 });
    render(<ContactClicksLine clicks={clicks} />);
    expect(document.body.textContent).toContain('8 (телефон — 4, сайт — 1, вид не записан — 3)');
  });

  it('ноль — «0», отказ базы — «не сосчитано»', async () => {
    const zero = await loadContactClicks(win(), exec(async () => ({ rows: [] })));
    expect(zero).toEqual({ total: 0, by_channel: [], unnamed: 0 });
    const { unmount } = render(<ContactClicksLine clicks={zero} />);
    expect(document.body.textContent).toContain('исполнителей: 0');
    unmount();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failed = await loadContactClicks(win(), exec(async () => { throw new Error('нет таблицы'); }));
    expect(failed).toBeNull();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
    render(<ContactClicksLine clicks={failed} />);
    expect(document.body.textContent).toContain('не сосчитано');
  });

  it('у каждого вида есть слова', () => {
    for (const c of CONTACT_CHANNELS) expect(CONTACT_CHANNEL_RU[c].length).toBeGreaterThan(2);
  });
});
