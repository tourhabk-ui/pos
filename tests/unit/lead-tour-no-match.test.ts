/**
 * Ноль совпадений — «Тур не подобран», а не первый тур каталога (разбор 11.12:
 * заявка «напишите мне в Ватсапп» получала «Зеленовские озерки» только потому,
 * что он первый). Судится чистым баллом и настоящим matchTours с подменённой
 * базой.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));
vi.mock('@/lib/ai/providers', () => ({ callAIFast: vi.fn() }));

import { LeadProcessorService } from '@/lib/services/operators/lead-processor.service';
import { leadTourScore, realTourMatches } from '@/lib/leads/tour-match';

type Matcher = { matchTours(i: unknown, r: string | null, o: string | null): Promise<Array<{ id: string; title: string; match_reason: string }>> };
const EMPTY = { activity_types: [] as string[], group_size: null, budget_rub: null, desired_dates: null,
  duration_days: null, interests: [] as string[], urgency: 'low', qualification_notes: '' };
const row = (id: number, title: string, activity = 'lake') => ({
  id: String(id), title, price: 12000, duration_type: 'single_day', multi_day_count: null,
  duration_hours: 8, activity_type: activity, description: '', nearest_free_date: null,
});
const CATALOG = [row(1, 'Зеленовские озерки'), row(2, 'Мутновский вулкан', 'volcano'), row(3, 'Морская прогулка', 'boat_trip')];

beforeEach(() => { queryMock.mockReset(); });

describe('matchTours без совпадений', () => {
  it('пустой запрос без оператора — пустой подбор, не первый тур каталога', async () => {
    queryMock.mockResolvedValue({ rows: CATALOG });
    const out = await (new LeadProcessorService() as unknown as Matcher).matchTours(EMPTY, null, null);
    expect(out).toEqual([]);
  });

  it('есть совпадение — только совпавшие туры', async () => {
    queryMock.mockResolvedValue({ rows: CATALOG });
    const out = await (new LeadProcessorService() as unknown as Matcher).matchTours({ ...EMPTY, activity_types: ['volcano'] }, null, null);
    expect(out.map((t) => t.id)).toEqual(['2']);
  });

  it('заявка со страницы маршрута: его название в названии тура — совпадение', async () => {
    queryMock.mockResolvedValue({ rows: CATALOG });
    const out = await (new LeadProcessorService() as unknown as Matcher).matchTours(EMPTY, 'Мутновский вулкан', null);
    expect(out.map((t) => t.id)).toEqual(['2']);
    expect(out[0]!.match_reason).toMatch(/совпадает с маршрутом заявки/);
  });

  it('заявка оператору — его туры подходят по адресату и при пустом запросе', async () => {
    queryMock.mockResolvedValue({ rows: CATALOG });
    const out = await (new LeadProcessorService() as unknown as Matcher).matchTours(EMPTY, null, '00000000-0000-0000-0000-000000000001');
    expect(out).toHaveLength(3);
  });
});

describe('чистый балл', () => {
  it('баллы как были и тур страницы', () => {
    const t = { title: 'Мутновский вулкан', activity_type: 'volcano', price: 10000, days: 1 };
    expect(leadTourScore(t, { activity_types: [], budget_rub: null, duration_days: null, interests: [] })).toBe(0);
    expect(leadTourScore(t, { activity_types: ['volcano'], budget_rub: 20000, duration_days: 1, interests: ['вулкан'] })).toBe(75);
    expect(leadTourScore(t, { activity_types: [], budget_rub: null, duration_days: null, interests: [] }, 'мутновский')).toBe(25);
    expect(leadTourScore(t, { activity_types: [], budget_rub: null, duration_days: null, interests: [''] }, 'му')).toBe(0);
  });

  it('realTourMatches: без оператора нули отсеиваются, с оператором — нет', () => {
    const s = [{ id: 'a', score: 0 }, { id: 'b', score: 10 }];
    expect(realTourMatches(s, false).map((t) => t.id)).toEqual(['b']);
    expect(realTourMatches(s, true).map((t) => t.id)).toEqual(['a', 'b']);
  });
});
