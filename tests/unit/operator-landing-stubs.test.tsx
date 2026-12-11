/**
 * Страница компании /operators/[slug], часть 4 шаблона лендинга (задание Фло
 * 05.12; слово владельца 04.12 «Да, передавай Фло»): заглушки «Заполнит гид»
 * без выдуманного текста и тексты оператора без размера группы — в услугах,
 * особенностях, вопросах, описании для поисковиков и разметке организации.
 *
 * Сторож судит поведение: фильтры — вызовом, страницу — рендером с подставной
 * базой, описание для поисковиков — вызовом generateMetadata.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, cleanup } from '@testing-library/react';

const dbQuery = vi.fn();
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => dbQuery(...a) }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [] })) } }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/operators/OperatorLeadForm', () => ({ OperatorLeadForm: () => null }));
vi.mock('@/lib/payments/accepting', () => ({ platformAcceptsPayments: () => false }));

import { landingServices, landingFeatures, landingFaq } from '@/lib/operators/landing-operator-text';

describe('тексты оператора без размера группы — вызовом', () => {
  it('услуги: пункт с числом людей в названии уходит; из описания — только такое предложение; цена за группу — тоже', () => {
    const out = landingServices([
      { title: 'Группа до 6 человек' },
      {
        title: 'Трансфер', desc: 'Заберём с адреса. В машине по четыре человека.',
        includes: ['Обед', 'До 8 человек в группе'],
        prices: { summer: '15 000 ₽ за человека', 'до 6 человек': '60 000 ₽' },
      },
    ]);
    expect(out.map((s) => s.title)).toEqual(['Трансфер']);
    expect(out[0].desc).toBe('Заберём с адреса.');
    expect(out[0].includes).toEqual(['Обед']);
    // «за человека» — единица цены, не размер группы.
    expect(out[0].prices).toEqual({ summer: '15 000 ₽ за человека' });
    expect(landingServices([{ title: 'Баня', prices: { 'до 6 человек': '6000' } }])[0].prices).toBeUndefined();
  });

  it('особенности: заголовок с числом людей — пункт целиком; описание — без такого предложения', () => {
    const out = landingFeatures([
      { title: 'Малые группы до 8 человек' },
      { title: 'Опыт', desc: 'Водим с 2010 года. Группы небольшие, до 8.' },
    ]);
    expect(out).toEqual([{ title: 'Опыт', desc: 'Водим с 2010 года.' }]);
  });

  it('вопросы: вопрос о размере группы уходит; ответ из одних чисел людей — вместе с вопросом', () => {
    const out = landingFaq([
      { q: 'Сколько человек в группе?', a: 'До 10.' },
      { q: 'Кто водит?', a: 'Группы до 12 человек.' },
      { q: 'Что взять?', a: 'Ботинки и дождевик. Нас будет до 6 человек.' },
    ]);
    expect(out).toEqual([{ q: 'Что взять?', a: 'Ботинки и дождевик.' }]);
    // Вопрос о размере группы любой формой — вместе с ответом; о другом — остаётся.
    for (const q of ['Какой размер группы?', 'Сколько людей едет?', 'Сколько всего в группе?', 'Количество участников?']) {
      expect(landingFaq([{ q, a: 'До 10.' }]), q).toEqual([]);
    }
    for (const q of ['Сколько стоит тур?', 'Сколько длится восхождение?', 'Можно ли с детьми?']) {
      expect(landingFaq([{ q, a: 'Да.' }]), q).toHaveLength(1);
    }
  });

  // Ревью безопасности #4194: пара «вопрос — ответ» называет размер группы, хотя
  // по отдельности не называет, и порядок слов в вопросе свободный.
  it('вопрос о людях и группе с числом в ответе — пара уходит при любом порядке слов', () => {
    const gone: Array<[string, string]> = [
      ['Какая у вас группа?', 'До 8.'], ['Сколько будет людей?', 'До 10.'], ['Сколько всего людей?', 'До 10.'],
      ['Сколько примерно человек?', 'До 10.'], ['Какая у вас группа по размеру?', 'До 8.'],
      ['Сколько человек?', 'Небольшая компания.'], ['Сколько примерно человек?', 'Небольшая компания.'],
      ['Сколько детей можно взять?', 'Двоих.'], ['Состав группы?', 'Десяток.'],
    ];
    for (const [q, a] of gone) expect(landingFaq([{ q, a }]), q).toEqual([]);
    const kept: Array<[string, string]> = [
      ['Сколько стоит тур?', '15 000 ₽.'], ['Место сбора?', 'У морвокзала в 9:00.'], ['Можно ли с детьми?', 'С 7 лет.'],
      ['Сколько длится подъём?', '4–6 часов.'],
    ];
    for (const [q, a] of kept) expect(landingFaq([{ q, a }]), q).toHaveLength(1);
  });

  it('то же для услуг и особенностей: «Группа — До 8» уходит, «Опыт — с 2010 года» остаётся', () => {
    expect(landingFeatures([{ title: 'Группа', desc: 'До 8.' }])).toEqual([]);
    expect(landingServices([{ title: 'Размер компании туристов', desc: 'До 8' }])).toEqual([]);
    expect(landingFeatures([{ title: 'Опыт', desc: 'Водим с 2010 года.' }])).toHaveLength(1);
  });

  // Свежий взгляд #4194: цена «за человека» — единица цены, а «мест», «вместимость»,
  // «наполняемость», «компанией» — о людях.
  it('цена «за человека» остаётся; места, вместимость, наполняемость и «большой компанией» с числом — уходят', () => {
    const kept: Array<[string, string]> = [
      ['Сколько стоит тур на человека?', '15 000 ₽.'], ['Какая цена за человека?', '13 000 ₽.'],
      ['Каков состав тура?', 'Трансфер, 2 обеда.'], ['Рассказать о компании?', 'Работаем с 2009 года.'],
    ];
    for (const [q, a] of kept) expect(landingFaq([{ q, a }]), q).toHaveLength(1);
    expect(landingServices([{ title: 'Сплав, цена за человека', desc: '13 000 ₽' }])).toHaveLength(1);
    const gone: Array<[string, string]> = [
      ['Сколько мест в машине?', 'Четыре.'], ['Какая вместимость лодки?', 'До 10.'], ['Какая наполняемость?', '6–8.'],
      ['Можно ли большой компанией?', 'Да, до 15.'], ['Сколько мест?', '8.'],
    ];
    for (const [q, a] of gone) expect(landingFaq([{ q, a }]), q).toEqual([]);
  });

  // Ревью Bugbot #4194: формы слов, а не основы; число рядом с заголовком — в любом поле услуги.
  it('гостиница, детский и взрослый билет, туристический сбор, групповой тур с ценой — остаются', () => {
    const kept: Array<[string, string]> = [
      ['Сколько стоит гостиница?', '5 000 ₽ за ночь.'], ['Сколько стоит детский билет?', '7 000 ₽.'],
      ['Сколько стоит взрослый билет?', '12 000 ₽.'], ['Туристический сбор?', '100 ₽.'], ['Групповой тур — цена?', '15 000 ₽.'],
    ];
    for (const [q, a] of kept) expect(landingFaq([{ q, a }]), q).toHaveLength(1);
    expect(landingFeatures([{ title: 'Гостиница рядом', desc: 'В 5 минутах.' }])).toHaveLength(1);
    // «Места» — точки маршрута, а не места в машине (ревью Bugbot #4194).
    for (const [q, a] of [['Какие места посетим?', '3 озера и 2 вулкана.'], ['Места сбора?', 'У морвокзала в 9:00.']] as const) {
      expect(landingFaq([{ q, a }]), q).toHaveLength(1);
    }
    // Вопрос о цене с людьми в нём — о цене: число в ответе — сумма.
    for (const [q, a] of [['Сколько стоит для туристов?', '15 000 ₽.'], ['Цена для гостей?', '3 000 ₽.']] as const) {
      expect(landingFaq([{ q, a }]), q).toHaveLength(1);
    }
  });

  // Ревью Bugbot #4194: все падежные формы слов о людях.
  it('заголовок о людях в любом падеже с числом в тексте — уходит', () => {
    for (const title of ['С туристами', 'С гостями', 'С участниками', 'На одного с человеком', 'Большими компаниями']) {
      expect(landingFeatures([{ title, desc: 'До 8.' }]), title).toEqual([]);
    }
    for (const q of ['Сколько обычно гостя берёте?', 'Сколько участника в лодке?']) {
      expect(landingFaq([{ q, a: 'Небольшая компания.' }]), q).toEqual([]);
    }
  });

  it('число размера группы в составе или в цене услуги — услуга уходит; «группа: 8» в цене — тоже', () => {
    expect(landingServices([{ title: 'Группа', includes: ['8'] }])).toEqual([]);
    expect(landingServices([{ title: 'Группа', prices: { лето: '8' } }])).toEqual([]);
    expect(landingServices([{ title: 'Трансфер', prices: { группа: '8', лето: '15 000 ₽' } }])[0].prices).toEqual({ лето: '15 000 ₽' });
    expect(landingServices([{ title: 'Трансфер', includes: ['Обед', 'Трансфер'], prices: { лето: '15 000 ₽ за человека' } }])).toHaveLength(1);
  });
});

const PROFILE = {
  id: 'p-1', slug: 'gid-test', name: 'Гид Тестовый', category: 'guide',
  description: 'Вожу на вулканы с 2010 года. Возим по четыре человека в машине.',
  short_description: 'Вулканы и озёра. До 8 человек в группе.',
  hero_image: null, logo_image: null, gallery: [], gallery_credits: {},
  services: [{ title: 'Трансфер', desc: 'Заберём с адреса. В машине по четыре человека.' }],
  features: [{ title: 'Опыт', desc: 'Водим с 2010 года. Группы до 8 человек.' }, { title: 'Малые группы до 8 человек' }],
  faq: [{ q: 'Сколько человек в группе?', a: 'До 10.' }, { q: 'Что взять?', a: 'Ботинки.' }],
  season_info: null, reviews_data: null, contacts: null, location: null,
  legal_info: null, contact: null, rating: '0', review_count: '0', tour_review_count: '0', experience_years: null,
  is_verified: true, registry_status: null, registry_number: null, registry_checked_at: null, created_at: '2026-10-01',
  materials_consent: null,
};
/** Гид, о котором на странице ничего нет: ни описания, ни особенностей, ни стажа. */
const BARE = { ...PROFILE, description: null, features: [], services: [], faq: [] };

async function renderPage(profile: Record<string, unknown> = PROFILE) {
  dbQuery.mockImplementation((sql: string) => Promise.resolve({ rows: /FROM operator_tours/.test(String(sql)) ? [] : [profile] }));
  const mod = await import('@/app/operators/[slug]/page');
  const view = render(await mod.default({ params: Promise.resolve({ slug: 'gid-test' }) }));
  return { mod, view };
}

const section = (name: RegExp | string) => screen.getByRole('heading', { level: 2, name }).closest('section') as HTMLElement;
const stubTitles = (el: HTMLElement) => within(el).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);

describe('страница компании рендером', { timeout: 30_000 }, () => {
  beforeEach(() => {
    cleanup();
    dbQuery.mockReset();
  });

  it('гид, о котором ничего нет: три заглушки «Заполнит гид» без выдуманного текста; отзывов нет — из живых данных', async () => {
    await renderPage(BARE);
    const stubs = section('Что дополнит гид');
    expect(stubs.textContent).toContain('Этого на странице пока нет. Ведар не пишет за гида — дополнит он сам.');
    expect(within(stubs).getAllByText('Заполнит гид')).toHaveLength(3);
    expect(stubTitles(stubs)).toEqual(['Биография и стаж', 'Отзывы туристов', 'Фото гида']);
    expect(stubs.textContent).toContain('Отзывов на Ведаре пока нет.');
    // Ни снимка, ни чисел, ни слов о стаже за гида.
    expect(stubs.querySelector('img')).toBeNull();
    expect(stubs.textContent).not.toMatch(/\d/);
  });

  // Свежий взгляд #4194: заглушка «данных нет» стояла под «Водим с 2010 года».
  it('рассказ о себе на странице есть — заглушки биографии нет', async () => {
    await renderPage();
    expect(stubTitles(section('Что дополнит гид'))).toEqual(['Отзывы туристов', 'Фото гида']);
  });

  // Ревью Bugbot #4194: портрет из кабинета гида — «фото нет» не говорится.
  it('портрет гида записан — заглушки фото нет', async () => {
    await renderPage({ ...BARE, photo_url: '/uploads/guide.jpg' });
    expect(stubTitles(section('Что дополнит гид'))).toEqual(['Биография и стаж', 'Отзывы туристов']);
    cleanup();
    await renderPage({ ...BARE, photo_url: '   ' });
    expect(stubTitles(section('Что дополнит гид'))).toContain('Фото гида');
  });

  it('стаж записан — он стоит в «О гиде» по сведениям гида, заглушки биографии нет', async () => {
    await renderPage({ ...BARE, experience_years: 12 });
    expect(section('О гиде').textContent).toContain('Стаж — 12 лет, по сведениям гида.');
    expect(stubTitles(section('Что дополнит гид'))).toEqual(['Отзывы туристов', 'Фото гида']);
  });

  // Свежий взгляд #4194: partners.review_count с 1101 никто не пересчитывает.
  it('«отзывов нет» — только когда ноль и в счёте компании, и в живых отзывах о турах; не знаем — молчим', async () => {
    await renderPage({ ...BARE, tour_review_count: '2' });
    expect(stubTitles(section('Что дополнит гид'))).not.toContain('Отзывы туристов');
    cleanup();
    await renderPage({ ...BARE, tour_review_count: undefined });
    expect(stubTitles(section('Что дополнит гид'))).not.toContain('Отзывы туристов');
    cleanup();
    await renderPage({ ...BARE, review_count: '3' });
    expect(stubTitles(section('Что дополнит гид'))).not.toContain('Отзывы туристов');
  });

  it('компания: «оператор», история и отзывы, без фото команды; рассказ и отзывы есть — блока нет', async () => {
    await renderPage({ ...BARE, category: 'operator' });
    const stubs = section('Что дополнит оператор');
    expect(within(stubs).getAllByText('Заполнит оператор')).toHaveLength(2);
    expect(stubTitles(stubs)).toEqual(['История и опыт компании', 'Отзывы туристов']);
    expect(stubs.textContent).toContain('Ведар не пишет за компанию — дополнит она сама.');
    cleanup();
    await renderPage({ ...PROFILE, review_count: '3', rating: '4.7', category: 'operator' });
    expect(screen.queryByRole('heading', { level: 2, name: /Что дополнит/ })).toBeNull();
  });

  it('услуги, особенности и вопросы — «по сведениям гида», заголовки на ds-h2, без размера группы', async () => {
    await renderPage();
    const services = section('Услуги');
    expect(services.textContent).toContain('По сведениям гида. Ведар их не проверял.');
    expect(services.textContent).toContain('Заберём с адреса.');
    const features = section('Особенности');
    expect(features.textContent).toContain('По сведениям гида. Ведар их не проверял.');
    expect(features.textContent).toContain('Водим с 2010 года.');
    const faq = section('Частые вопросы');
    expect(faq.textContent).toContain('Ответы по сведениям гида. Ведар их не проверял.');
    expect(faq.textContent).toContain('Что взять?');
    expect(faq.textContent).not.toContain('Сколько человек');
    for (const name of ['Услуги', 'Особенности', 'Частые вопросы']) {
      const h = screen.getByRole('heading', { level: 2, name });
      expect(h.className).toContain('ds-h2');
      expect(h.className).not.toMatch(/font-bold|font-black/);
    }
    // Ни в одном блоке страницы — числа людей из текстов оператора.
    expect(document.body.textContent).not.toMatch(/четыре человека|до 8 человек|Малые группы|До 10\./i);
  });

  it('описание для поисковиков и разметка организации — без размера группы', async () => {
    const { mod } = await renderPage();
    dbQuery.mockImplementation(() => Promise.resolve({ rows: [PROFILE] }));
    const meta = await mod.generateMetadata({ params: Promise.resolve({ slug: 'gid-test' }) });
    expect(String(meta.description)).toContain('Вулканы и озёра.');
    expect(String(meta.description)).not.toMatch(/человек/);
    const ld = [...document.querySelectorAll('script[type="application/ld+json"]')]
      .map((s) => JSON.parse(s.textContent ?? '{}') as { '@type'?: string; description?: string })
      .find((d) => d['@type'] === 'Organization');
    expect(ld?.description).toContain('Вулканы и озёра.');
    expect(ld?.description).not.toMatch(/человек/);
  });
});
