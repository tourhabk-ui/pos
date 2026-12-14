
import { describe, expect, it } from 'vitest';
import { askedOperator, pickToursForAnswer, type CatalogTour } from '@/lib/telegram/tourist-tours';
import { composeCommercial } from '@/lib/kuzmich/answer-quality';

const t = (id: number, title: string, op: string, price: number, s: string | null, e: string | null, desc = ''): CatalogTour => ({
  id, slug: 'tour-' + id, title, base_price: price, price_unit: 'per_person', multi_day_count: null,
  activity_type: null, location_name: null, description: desc, match_text: title + ' ' + desc,
  season_start: s, season_end: e, operator_slug: null, operator_name: op,
});
const tours: CatalogTour[] = [
  t(41, 'Вулкан Плоский Толбачик', 'Край Вулканов', 60000, '2027-05-01', '2027-10-01'),
  t(43, 'Трекинг вокруг вулкана Плоский Толбачик', 'Край Вулканов', 180000, '2027-05-01', '2027-10-01'),
  t(73, 'Толбачик: по следам извержений, 4 дня', 'Андрей Запорожец', 85000, '2027-07-26', '2027-09-23'),
  t(65, 'Вулкан Толбачик (джип-тур, 4 дня)', 'Местечко Камчатка', 115000, null, null),
  t(39, 'Трекинг к вулканам Карымский, Малый Семячик и в Налычево', 'Край Вулканов', 260000, '2027-05-01', '2027-10-01'),
  t(45, 'Экскурсия в Долину гейзеров и кальдеру вулкана Узон', 'Край Вулканов', 97000, '2027-05-01', '2027-10-01', 'и Налычевские источники'),
  t(115, 'К Домашним вулканам на вездеходе Sever Truck', 'Лагуна Экспедиция', 22000, '2026-11-13', '2027-04-10'),
  t(36, 'Зимняя рыбалка: ноябрь - январь', 'Камчатская рыбалка', 22000, '2026-11-15', '2027-01-15'),
  t(119, 'Вулканы Камчатки (5 дней)', 'Лагуна Экспедиция', 60000, '2026-11-09', '2027-06-24'),
];
const now = new Date('2026-12-14T09:00:00Z');
const pick = (q: string) => pickToursForAnswer(q, { ok: true, tours, complete: true }, now);
const ids = (list: readonly CatalogTour[]) => list.map((x) => x.id).sort((a, b) => a - b);

describe('#3494 витрина сайта: ложное «туров нет»', () => {
  it('«Есть тур на Толбачик дешевле 70 000?» называет «Вулкан Плоский Толбачик» и его сезон', () => {
    const p = pick('Есть тур на Толбачик дешевле 70 000?');
    expect(p.nearest.map((x) => x.id)).toContain(41);
    expect(p.line).toContain('Вулкан Плоский Толбачик');
    expect(p.line).toContain('1 мая 2027');
  });

  it('«Какие туры захватывают Налычево?» называет туры в Налычево, а не общий зимний список', () => {
    const p = pick('Какие туры захватывают Налычево?');
    expect(ids(p.nearest)).toEqual([39, 45]);
    expect(p.tours.map((x) => x.id)).not.toContain(36);
    expect(p.line).toContain('Налычево');
  });

  it('летом 2027 туры на Толбачик идут списком, включая Плоский Толбачик', () => {
    const p = pick('Какие туры на Толбачик летом 2027?');
    expect(p.kind).toBe('list');
    expect(p.tours.map((x) => x.id)).toContain(41);
  });
});

describe('#3494 витрина сайта: туры одной компании', () => {
  it('«Покажи туры «Края Вулканов»» — только туры этой компании', () => {
    const p = pick('Покажи туры «Края Вулканов».');
    const all = [...p.tours, ...p.nearest];
    expect(all.length).toBeGreaterThan(0);
    expect(all.every((x) => x.operator_name === 'Край Вулканов')).toBe(true);
  });

  it('компания с опечаткой узнаётся', () => {
    expect(askedOperator('что есть у лагуны експедиции', tours)).toBe('Лагуна Экспедиция');
  });

  it('«Какие туры на вулканы?» компанию не называет', () => {
    expect(askedOperator('Какие туры на вулканы?', tours)).toBeNull();
    expect(askedOperator('Какие туры есть?', tours)).toBeNull();
    const p = pick('Какие туры есть?');
    expect(p.kind).toBe('list');
    expect(ids(p.tours)).toEqual([36, 115, 119]);
  });

  it('«Туры на Камчатку» — не компания «Местечко Камчатка»', () => {
    expect(askedOperator('Туры на Камчатку', tours)).toBeNull();
  });

  it('ответ витрины на вопрос о компании не содержит чужих компаний', () => {
    const answer = composeCommercial({
      question: 'Покажи туры «Края Вулканов».',
      history: '',
      now,
      surface: 'web',
      base: 'https://vedarai.ru',
      pauseActive: false,
      pauseSlugs: [],
      tours: { ok: true, tours, complete: true },
      transfers: { ok: true, items: [] },
      stays: { ok: true, items: [] },
      warnings: { ok: true, warnings: [] },
    } as never);
    expect(answer?.visible ?? '').toContain('Край Вулканов');
    expect(answer?.visible ?? '').not.toContain('Лагуна');
    expect(answer?.visible ?? '').not.toContain('Зимняя рыбалка');
  });
});
