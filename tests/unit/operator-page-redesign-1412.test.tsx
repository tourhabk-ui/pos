/**
 * Редизайн страницы оператора /operators/[slug] (разбор Эскиза на
 * /operators/mestechko, 390 px; одобрен Андреем 14.12 «го»).
 *
 * Сторож судит страницу рендером с подставной базой и текстом «Местечка»:
 *   - «Туры» стоят выше «О компании» и галереи; в первом экране есть «Туры ↓»;
 *   - отзывов 0 — строки «нет отзывов» нет; отзывы есть — рейтинг на месте;
 *   - блока «Что дополнит оператор» нет;
 *   - частые вопросы — нативные <details>, свёрнутые, ответы в HTML;
 *   - договор и оплата — один раз, в «Юридической информации»;
 *   - «для небольших групп» не показывается;
 *   - главный снимок — из нарезанных WebP (srcSet с .320.webp);
 *   - подписи галереи — только записанный автор; «Камчатская рыбалка» и
 *     снимки владельца — без подписи.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

const dbQuery = vi.fn();
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => dbQuery(...a) }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [] })) } }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/operators/OperatorLeadForm', () => ({ OperatorLeadForm: () => null }));
vi.mock('@/lib/payments/accepting', () => ({ platformAcceptsPayments: () => false }));

import { splitAboutLegal, splitFeaturesLegal, legalPaymentLine, stripSmallGroups } from '@/lib/operators/landing-legal-text';

const G1 = '/api/images/s3/photos/mestechko/kurilskoe-ozero-01.jpg';
const G2 = '/api/images/s3/photos/mestechko/mys-mayachnyy-04.jpg';
// Эскиз 14.12: главное фото «Местечка» вместо вертолёта kurilskoe-ozero-01.
const G_HERO2 = '/api/images/s3/photos/mestechko/oblet-vilyuchinskiy-mutnovskiy-gorelyy-02.jpg';

const MESTECHKO = {
  id: 'p-m', slug: 'mestechko', name: 'Местечко Камчатка', category: 'operator',
  short_description: 'Туроператор из Петропавловска-Камчатского: джип-туры к вулканам, вертолётные экскурсии, морские прогулки, снегоходы.',
  description: 'Экскурсии по Камчатке для небольших групп: джип-туры к вулканам Горелый и Толбачик, на Авачинский перевал, '
    + 'к Дачным источникам и на Халактырский пляж. Договор о туре заключается с ООО «Местечко Камчатка». '
    + 'Ведар оплату не принимает: туристы платят исполнителю напрямую, по договору на счёт юридического лица. Даты и цены называет оператор.',
  hero_image: G1, logo_image: '/api/images/s3/photos/mestechko/logo.png', gallery: [G1, G2, '/api/images/s3/photos/mestechko/buhta-russkaya-01.jpg'],
  gallery_credits: { [G2]: 'Местечко Камчатка' },
  services: [],
  features: [
    { icon: 'Shield', title: 'На рынке с 2017 года', desc: 'Туроператор в реестре РТО, член Ассоциации туриндустрии Камчатки.' },
    { icon: 'Shield', title: 'Договор и оплата на счёт компании', desc: 'Договор с ООО «Местечко Камчатка»; наличные и переводы на карту не принимаются.' },
  ],
  faq: [{ q: 'Когда лучше ехать на Камчатку?', a: 'Летом тепло.' }, { q: 'Как оплачивается тур?', a: 'Договор оформляется с ООО «Местечко Камчатка».' }],
  season_info: null, reviews_data: null,
  contacts: { phone: '+79149981980', telegram_contact: '@Mestechko_kam', whatsapp: '79149981980' },
  location: null,
  legal_info: { companyName: 'ООО «Местечко Камчатка»', inn: '4100046246' }, contact: null,
  rating: '0', review_count: '0', tour_review_count: '0', experience_years: null,
  is_verified: true, registry_status: 'unknown', registry_number: 'РТО В031-00161-00/04108813', registry_checked_at: null,
  created_at: '2026-10-01', materials_consent: null, photo_url: null,
};

const TOURS = [1, 2].map((n) => ({
  id: String(n), slug: `tur-${n}`, title: `Тур ${n}`, short_description: null, base_price: '10000', price_unit: 'per_person',
  duration_type: 'day', multi_day_count: null, duration_hours: '5', season_start: null, season_end: null, photos: null, tour_image: null,
}));

async function renderPage(profile: Record<string, unknown> = MESTECHKO) {
  dbQuery.mockImplementation((sql: string) => Promise.resolve({ rows: /FROM operator_tours/.test(String(sql)) ? TOURS : [profile] }));
  const mod = await import('@/app/operators/[slug]/page');
  return render(await mod.default({ params: Promise.resolve({ slug: String(profile.slug) }) }));
}

const h2 = (name: string) => screen.getByRole('heading', { level: 2, name });
const follows = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('редизайн страницы оператора 14.12', { timeout: 30_000 }, () => {
  beforeEach(() => { cleanup(); dbQuery.mockReset(); });

  it('«Туры» выше «О компании» и галереи; в первом экране — «Оставить заявку» и «Туры ↓»', async () => {
    await renderPage();
    const tours = h2('Туры');
    expect(follows(tours, h2('О компании'))).toBe(true);
    expect(follows(tours, h2('Галерея'))).toBe(true);
    expect(document.getElementById('tours')?.contains(tours)).toBe(true);
    const anchor = screen.getByRole('link', { name: 'Туры' });
    expect(anchor.getAttribute('href')).toBe('#tours');
    const hero = screen.getByRole('heading', { level: 1 }).closest('section')!;
    expect(hero.contains(anchor)).toBe(true);
    expect(hero.contains(document.getElementById('hero-lead-button'))).toBe(true);
  });

  it('логотип рядом с названием; снимок первого экрана ~180 px на телефоне', async () => {
    await renderPage();
    const h1 = screen.getByRole('heading', { level: 1 });
    const logo = screen.getByAltText('Логотип Местечко Камчатка');
    expect(logo.closest('div')?.parentElement?.contains(h1)).toBe(true);
    const heroImg = document.querySelector('section figure img')!;
    expect(heroImg.closest('div')?.className).toContain('h-[180px]');
  });

  it('главный снимок — нарезанные WebP: srcSet содержит .320.webp', async () => {
    await renderPage();
    const heroImg = document.querySelector('section figure img')!;
    expect(heroImg.getAttribute('srcset') ?? '').toContain('oblet-vilyuchinskiy-mutnovskiy-gorelyy-02.320.webp 320w');
    expect(heroImg.getAttribute('fetchpriority')).toBe('high');
  });

  it('отзывов 0 — строки «нет отзывов» нет; отзывы есть — рейтинг показан', async () => {
    await renderPage();
    expect(document.body.textContent).not.toContain('нет отзывов');
    cleanup();
    await renderPage({ ...MESTECHKO, review_count: '4', rating: '4.8' });
    expect(document.body.textContent).toContain('4 отзыва');
  });

  it('блока «Что дополнит оператор» нет', async () => {
    await renderPage();
    expect(screen.queryByRole('heading', { level: 2, name: /Что дополнит/ })).toBeNull();
  });

  it('частые вопросы — свёрнутые нативные <details>, ответы в разметке', async () => {
    await renderPage();
    const faq = h2('Частые вопросы').closest('section')!;
    const items = faq.querySelectorAll('details');
    expect(items).toHaveLength(2);
    for (const d of items) expect(d.hasAttribute('open')).toBe(false);
    expect(items[0].querySelector('summary')?.textContent).toContain('Когда лучше ехать на Камчатку?');
    expect(items[0].textContent).toContain('Летом тепло.');
  });

  it('договор и оплата — один раз, в «Юридической информации»; «для небольших групп» нет', async () => {
    await renderPage();
    const about = h2('О компании').closest('section')!;
    expect(about.textContent).not.toMatch(/договор|оплат/i);
    expect(about.textContent).toContain('Экскурсии по Камчатке: джип-туры');
    expect(about.textContent).toContain('Даты и цены называет оператор.');
    expect(h2('Особенности').closest('section')!.textContent).not.toContain('Договор и оплата на счёт компании');
    const legal = h2('Юридическая информация').closest('section')!;
    const note = legal.querySelector('[data-testid="legal-payment"]')!;
    expect(note.textContent).toContain('Договор о туре заключается с ООО «Местечко Камчатка».');
    expect(note.textContent).toContain('наличные и переводы на карту не принимаются.');
    expect(document.body.textContent).not.toMatch(/небольших групп/);
  });

  it('реестр без сверки — честная пометка «с реестром не сверен»', async () => {
    await renderPage();
    expect(document.body.textContent).toContain('с реестром не сверен');
    expect(document.body.textContent).not.toContain('сверен с реестром');
  });

  it('контакты: телефоны и мессенджеры — область нажатия не меньше 44 px', async () => {
    await renderPage();
    const contacts = h2('Контакты').closest('section')!;
    const links = [...contacts.querySelectorAll('a')];
    expect(links.length).toBeGreaterThan(2);
    for (const a of links) expect(a.className).toContain('min-h-[44px]');
  });

  it('подписи галереи — только записанный автор', async () => {
    const { container } = await renderPage();
    const caps = [...container.querySelectorAll('figure figcaption')].map((c) => c.textContent);
    expect(caps).toContain('Фото: Местечко Камчатка');
    expect(caps).toHaveLength(1);
  });

  it('«Камчатская рыбалка» — без подписей; снимок владельца — без подписи и с пустым alt', async () => {
    await renderPage({ ...MESTECHKO, slug: 'fishingkam', gallery_credits: { [G1]: 'Кто-то', [G2]: 'Кто-то' } });
    expect(document.body.textContent).not.toMatch(/Фото:/);
    cleanup();
    await renderPage({ ...MESTECHKO, gallery_credits: { [G1]: 'владелец платформы', [G2]: 'владелец платформы', [G_HERO2]: 'владелец платформы' } });
    expect(document.body.textContent).not.toMatch(/Фото:/);
    expect(document.querySelector('section figure img')!.getAttribute('alt')).toBe('');
  });
});

describe('договор и оплата — вынос в юридическую информацию, вызовом', () => {
  it('фраза о небольших группах снимается, остальное слово в слово', () => {
    expect(stripSmallGroups('Экскурсии по Камчатке для небольших групп: джип-туры.')).toBe('Экскурсии по Камчатке: джип-туры.');
    expect(stripSmallGroups('Туры на вулканы.')).toBe('Туры на вулканы.');
  });
  it('предложения о договоре и оплате уходят из «О компании», пункты — из «Особенностей»', () => {
    expect(splitAboutLegal('Возим на вулканы. Договор заключается с компанией.').moved).toEqual(['Договор заключается с компанией.']);
    expect(splitFeaturesLegal([{ title: 'Оплата на счёт', desc: 'Только по счёту' }, { title: 'Круглый год' }])).toEqual({
      features: [{ title: 'Круглый год' }], moved: ['Только по счёту.'],
    });
    expect(legalPaymentLine(['Договор с компанией.', 'договор с компанией.'])).toBe('Договор с компанией.');
    expect(legalPaymentLine([])).toBeNull();
  });
});

describe('замечания ревью #4350', () => {
  it('«по договорённости» и «расчёт маршрута» — не договор и не оплата, из «О компании» не уходят', () => {
    const t = 'Маршрут и время выезда — по договорённости. Расчёт маршрута делаем заранее. Возим на вулканы.';
    expect(splitAboutLegal(t)).toEqual({ about: t, moved: [] });
    expect(splitFeaturesLegal([{ title: 'Расчёт стоимости', desc: 'По договорённости.' }]).features).toHaveLength(1);
  });
  it('«по договору на счёт юридического лица» по-прежнему уходит в юридическую информацию', () => {
    const r = splitAboutLegal('Возим на вулканы. Туристы платят напрямую, по договору на счёт юридического лица.');
    expect(r.moved).toEqual(['Туристы платят напрямую, по договору на счёт юридического лица.']);
  });
  it('сокращение с точкой не рвёт предложение', () => {
    const r = splitAboutLegal('Офис на ул. Ленина, 5. Договор заключается по адресу г. Елизово, ул. Ленина, 5. Возим.');
    expect(r.about).toBe('Офис на ул. Ленина, 5. Возим.');
    expect(r.moved).toEqual(['Договор заключается по адресу г. Елизово, ул. Ленина, 5.']);
  });
  it('«для небольших групп» снимается и в вынесенных предложениях', () => {
    const r = splitAboutLegal('Оплата для небольших групп — по договору.');
    expect(r.moved.join(' ')).not.toMatch(/небольших групп/);
  });
});

describe('главное фото «Местечка» — не вертолёт с первой карточки тура (Эскиз 14.12)', () => {
  beforeEach(() => cleanup());
  it('пока в базе kurilskoe-ozero-01 — показывается другой кадр компании без людей',
    async () => {
    await renderPage();
    const src = document.querySelector('section figure img')!.getAttribute('src') ?? '';
    expect(src).toContain('oblet-vilyuchinskiy-mutnovskiy-gorelyy-02');
    expect(document.body.innerHTML).not.toMatch(/section figure[^]*kurilskoe-ozero-01/);
  });
  it('«Камчатская рыбалка» с тем же адресом не подменяется', async () => {
    await renderPage({ ...MESTECHKO, slug: 'fishingkam' });
    expect(document.querySelector('section figure img')!.getAttribute('src') ?? '').toContain('kurilskoe-ozero-01');
  });
});
