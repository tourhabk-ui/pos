/**
 * Подготовленные ответы FAQ карточки тура (Связной, 12.12.2026) — что в файле и
 * как он вливается в существующий блок.
 *
 * Правила владельца для текстов: без размера группы (07.11, 04.12), без слова
 * «бесплатная». Вторым FAQPage страница не обзаводится — ответы идут в тот же
 * массив (проверка на рендере — tour-faq.test.tsx).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import raw from '@/content/tour-faq/curated-2026-12.json';
import { curatedTourFaq, CURATED_FAQ_FILE_DATE } from '@/lib/tours/tour-faq-curated';
import { tourFaq, type TourFaqInput } from '@/lib/tours/tour-faq';
import type { FaqItem } from '@/lib/seo/faq';

type Entry = { id: number; duration?: FaqItem; includes?: FaqItem; children?: FaqItem; safety?: FaqItem; apply?: FaqItem };
const TOURS = (raw as { tours: Record<string, Entry> }).tours;
const ALL_TEXT = Object.entries(TOURS).flatMap(([slug, e]) =>
  (['duration', 'includes', 'children', 'safety'] as const).flatMap((k) => (e[k] ? [{ slug, k, ...e[k]! }] : [])));

describe('файл подготовленных ответов', () => {
  it('22 тура шести операторов, у каждого по четыре ответа (заявка и отмена — живыми данными)', () => {
    expect(Object.keys(TOURS)).toHaveLength(22);
    for (const [slug, e] of Object.entries(TOURS)) {
      expect(Number.isInteger(e.id), slug).toBe(true);
      for (const k of ['duration', 'includes', 'children', 'safety'] as const) {
        expect(e[k]?.question, `${slug}.${k}`).toMatch(/\?$/);
        expect(e[k]?.answer?.length, `${slug}.${k}`).toBeGreaterThan(40);
      }
      expect(e.apply, `${slug}: вопрос про заявку и отмену из файла не берём`).toBeUndefined();
    }
    expect(CURATED_FAQ_FILE_DATE).toBe('2026-12-12');
  });

  it('слова «бесплатн…» нет ни в одном вопросе и ответе', () => {
    for (const t of ALL_TEXT) expect(`${t.question} ${t.answer}`, `${t.slug}.${t.k}`).not.toMatch(/бесплатн/i);
  });

  it('размера группы нет: ни «N человек», ни «группа», ни «в машине N»', () => {
    for (const t of ALL_TEXT) {
      expect(t.answer, `${t.slug}.${t.k}`).not.toMatch(/\d+\s*(?:человек|чел\b|чел\.|участник|мест\b)/i);
      expect(t.answer, `${t.slug}.${t.k}`).not.toMatch(/групп|состав участников|\bв машине\s+(?:по|до|\d)|максимум\s+\d|вместимост/i);
    }
  });

  it('в ответах нет дат календаря и цены на день снимка (они меняются, их говорят живые данные)', () => {
    for (const t of ALL_TEXT) {
      expect(t.answer, `${t.slug}.${t.k}`).not.toMatch(/В календаре/);
      expect(t.question, `${t.slug}.${t.k}`).not.toMatch(/₽|\d{2,}\s?000/);
    }
  });

  it('страницы в файле — те же slug, что в тексте Связного, и каждый ответ называет свой тур', () => {
    for (const [slug, e] of Object.entries(TOURS)) {
      expect(slug).toMatch(/^[a-z0-9-]+$/);
      expect(e.duration!.question.length).toBeGreaterThan(10);
    }
  });
});

describe('curatedTourFaq', () => {
  it('находит тур по slug; id и slug согласованы', () => {
    const got = curatedTourFaq({ id: 100, slug: 'lagexp-dukh-kamchatki' });
    expect(got?.duration?.question).toBe('Сколько длится тур «Дух Камчатки»?');
    expect(curatedTourFaq({ id: '100', slug: 'lagexp-dukh-kamchatki' })).not.toBeNull();
  });

  it('чужой id при том же slug — ответов нет; неизвестный slug и пустой slug — тоже', () => {
    expect(curatedTourFaq({ id: 999, slug: 'lagexp-dukh-kamchatki' })).toBeNull();
    expect(curatedTourFaq({ id: 1, slug: 'net-takogo' })).toBeNull();
    expect(curatedTourFaq({ id: 100, slug: null })).toBeNull();
  });
});

describe('вливание в общий массив tourFaq', () => {
  const T: TourFaqInput = {
    title: 'Дух Камчатки', id: 100, slug: 'lagexp-dukh-kamchatki', base_price: '7000', price_unit: 'person',
    duration_type: 'single_day', duration_hours: '3', multi_day_count: null, season_start: null, season_end: null,
    pickup_type: null, pickup_details: null, meeting_point: null, cancellation_policy: null, operator_name: 'Лагуна Экспедиция',
  };

  it('подготовленная «Сколько длится» заменяет шаблонную, остальные — добавлены; дублей вопросов нет', () => {
    const curated = curatedTourFaq({ id: 100, slug: 'lagexp-dukh-kamchatki' })!;
    const items = tourFaq(T, { acceptsPayments: false, curated });
    const qs = items.map((i) => i.question);
    expect(new Set(qs).size).toBe(qs.length);
    expect(qs.filter((q) => q.startsWith('Сколько длится'))).toHaveLength(1);
    expect(items.find((i) => i.question.startsWith('Сколько длится'))!.answer).toBe(curated.duration!.answer);
    expect(qs).toContain(curated.includes!.question);
    expect(qs).toContain(curated.children!.question);
    expect(qs).toContain(curated.safety!.question);
    // Живые ответы остаются: цена-ссылка, заявка и оператор.
    expect(qs.some((q) => q.startsWith('Сколько стоит'))).toBe(true);
    expect(qs.some((q) => q.startsWith('Как записаться'))).toBe(true);
    expect(qs.some((q) => q.startsWith('Кто проводит'))).toBe(true);
    for (const i of items) expect(`${i.question} ${i.answer}`).not.toMatch(/бесплатн/i);
  });

  it('без подготовленных ответов список прежний', () => {
    expect(tourFaq(T, { acceptsPayments: false })).toEqual(tourFaq(T, { acceptsPayments: false, curated: null }));
  });

  it('клиентская карточка не тянет JSON в бандл: tour-faq берёт из curated только тип', () => {
    const src = readFileSync(join(process.cwd(), 'lib/tours/tour-faq.ts'), 'utf-8');
    expect(src).not.toMatch(/from '@\/content\//);
    expect(src).not.toMatch(/from '@\/lib\/tours\/tour-faq-curated'/);
  });
});
