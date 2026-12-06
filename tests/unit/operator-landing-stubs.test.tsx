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
  legal_info: null, contact: null, rating: '0', review_count: '0', is_verified: true,
  registry_status: null, registry_number: null, registry_checked_at: null, created_at: '2026-10-01',
  materials_consent: null,
};

async function renderPage(profile: Record<string, unknown> = PROFILE) {
  dbQuery.mockImplementation((sql: string) => Promise.resolve({ rows: /FROM operator_tours/.test(String(sql)) ? [] : [profile] }));
  const mod = await import('@/app/operators/[slug]/page');
  const view = render(await mod.default({ params: Promise.resolve({ slug: 'gid-test' }) }));
  return { mod, view };
}

const section = (name: RegExp | string) => screen.getByRole('heading', { level: 2, name }).closest('section') as HTMLElement;

describe('страница компании рендером', { timeout: 30_000 }, () => {
  beforeEach(() => {
    cleanup();
    dbQuery.mockReset();
  });

  it('гид без отзывов: заглушки «Заполнит гид» без выдуманного текста; отзывов нет — фактом из данных', async () => {
    await renderPage();
    const stubs = section('Что дополнит гид');
    expect(stubs.textContent).toContain('Этих данных на Ведаре пока нет. Мы их не придумываем — страницу дополнит сам гид.');
    expect(within(stubs).getAllByText('Заполнит гид')).toHaveLength(3);
    expect(within(stubs).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Биография и стаж', 'Отзывы туристов', 'Фото гида']);
    expect(stubs.textContent).toContain('Отзывов на Ведаре пока нет.');
    // Ни снимка, ни чисел, ни слов о стаже за гида.
    expect(stubs.querySelector('img')).toBeNull();
    expect(stubs.textContent).not.toMatch(/\d/);
  });

  it('отзывы есть — заглушки отзывов нет; компания — «оператор», история и команда', async () => {
    await renderPage({ ...PROFILE, review_count: '3', rating: '4.7', category: 'operator' });
    expect(screen.queryByRole('heading', { level: 2, name: 'Что дополнит гид' })).toBeNull();
    const stubs = section('Что дополнит оператор');
    expect(within(stubs).getAllByText('Заполнит оператор')).toHaveLength(2);
    expect(within(stubs).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['История и опыт компании', 'Фото команды']);
    expect(stubs.textContent).not.toMatch(/Отзыв/);
  });

  it('услуги, особенности и вопросы — со словами «Со слов гида» и без размера группы', async () => {
    await renderPage();
    const services = section('Услуги');
    expect(services.textContent).toContain('Со слов гида.');
    expect(services.textContent).toContain('Заберём с адреса.');
    const features = section('Особенности');
    expect(features.textContent).toContain('Со слов гида.');
    expect(features.textContent).toContain('Водим с 2010 года.');
    const faq = section('Частые вопросы');
    expect(faq.textContent).toContain('Ответы гида.');
    expect(faq.textContent).toContain('Что взять?');
    expect(faq.textContent).not.toContain('Сколько человек');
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
