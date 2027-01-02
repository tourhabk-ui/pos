// @vitest-environment node
/**
 * «Зимние туры», «туры в феврале», «однодневные туры» находят туры (01.01.2027):
 * время и длина сверяются с полями тура, предмет — с текстом. До этого дня
 * поиск требовал слова «туры» и «феврале» в названии и отвечал пустотой.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const tours = [
  { id: 1, title: 'Мыс Маячный (снегоход)', description: 'Поездка к океану', season_start: '2026-12-01', season_end: '2027-04-30', duration_type: 'day', activity_type: 'snowmobile' },
  { id: 2, title: 'Летняя рыбалка на кижуча', description: '', season_start: '2027-08-01', season_end: '2027-09-30', duration_type: 'day', activity_type: 'fishing' },
  { id: 3, title: 'Рыбалка на льду', description: '', season_start: '2027-01-01', season_end: '2027-03-31', duration_type: 'multi_day', activity_type: 'fishing' },
  { id: 4, title: 'Вулкан Горелый', description: '', season_start: null, season_end: null, duration_type: 'day', activity_type: 'trekking' },
];
const queryMock = vi.fn();
vi.mock('@/lib/search/tour-search', async (orig) => ({
  ...(await orig<typeof import('@/lib/search/tour-search')>()),
  queryMarketplaceTours: (...a: unknown[]) => queryMock(...a),
}));

import { tourQueryPlan } from '@/lib/search/tour-query-plan';
import { findToursForQueryCounted } from '@/lib/search/tour-query-match';
import { matchCatalogTourSearch, tourMatchesMonth, type CatalogFacetTour } from '@/lib/search/catalog-facets';

beforeEach(() => {
  queryMock.mockReset();
  // Как база: строка целиком в названии или описании, вид — по полю.
  queryMock.mockImplementation(async (f: { search?: string; activity_type?: string }) => {
    const rows = tours.filter((t) => (!f.search || `${t.title} ${t.description}`.toLowerCase().includes(f.search.toLowerCase()))
      && (!f.activity_type || t.activity_type === f.activity_type));
    return { tours: rows, total: rows.length, day: '2027-01-01' };
  });
});

const found = async (q: string) => (await findToursForQueryCounted(q, 20)).tours.map((t) => t.id).sort();

describe('разбор запроса', () => {
  it.each([
    ['зимние туры', '', [12, 1, 2, 3], null],
    ['туры на Камчатку в феврале 2027', '', [2], null],
    ['рыбалка в сентябре', 'рыбалка', [9], null],
    ['однодневные туры на вулканы', 'вулканы', [], 'day'],
    ['тур в долину гейзеров', 'долину гейзеров', [], null],
    ['куда поехать летом', '', [6, 7, 8], null],
  ])('%s', (q, rest, months, length) => {
    expect(tourQueryPlan(q)).toEqual({ narrowed: true, rest, months, length });
  });

  it.each(['вулкан Зимина', 'Зимник Анавгай', 'детям 5 лет', 'маяк', 'Камчатка'])('«%s» ищется как набрано', (q) => {
    expect(tourQueryPlan(q)).toEqual({ narrowed: false, rest: q, months: [], length: null });
  });
});

describe('поиск в шапке', () => {
  it('время сверяется с сезоном; тур без записанного сезона «в феврале» не обещается', async () => {
    expect(await found('зимние туры')).toEqual([1, 3]);
    expect(await found('туры в феврале')).toEqual([1, 3]);
    expect(await found('рыбалка в феврале')).toEqual([3]);
    expect(await found('однодневные туры')).toEqual([1, 2, 4]);
    expect(await found('туры')).toEqual([1, 2, 3, 4]);
  });

  it('обычный запрос не меняется: лишнего обращения к витрине нет', async () => {
    expect(await found('горелый')).toEqual([4]);
    expect(queryMock).toHaveBeenCalledTimes(1);
  });
});

describe('строка поиска каталога', () => {
  const inCatalog = (q: string) => tours
    .filter((t) => matchCatalogTourSearch({ ...t, operator_name: 'Компания' } as unknown as CatalogFacetTour, q))
    .map((t) => t.id);
  it('находит то же, что шапка, и слово в другом падеже', () => {
    expect(inCatalog('зимние туры')).toEqual([1, 3]);
    expect(inCatalog('рыбалка в феврале')).toEqual([3]);
    expect(inCatalog('многодневные туры')).toEqual([3]);
    expect(inCatalog('вулканы')).toEqual([4]);
    expect(inCatalog('горелая сопка')).toEqual([4]);
    expect(inCatalog('туры на луну')).toEqual([]);
  });
});

describe('«сопка» у тура с коротким именем вулкана', () => {
  it('тур с типом «вулкан» назван запросом и стоит выше упоминания в описании', async () => {
    const row = (id: number, title: string, location_type: string) =>
      ({ id, title, location_type, description: 'Видна козельская сопка', season_start: null, season_end: null, duration_type: 'day' });
    queryMock.mockResolvedValue({ tours: [row(1, 'Мыс Маячный', 'coast'), row(2, 'Козельский', 'volcano')], total: 2, day: '2027-01-01' });
    expect((await findToursForQueryCounted('козельская сопка', 5)).tours.map((t) => t.id)).toEqual([2, 1]);
  });
});

describe('записанный сезон сильнее слов в тексте', () => {
  const row = (id: number, season: [string, string] | null) => ({
    id, title: `Тур ${id}`, description: 'Бывает и рыбалка в феврале', duration_type: 'day', operator_name: 'Компания',
    season_start: season?.[0] ?? null, season_end: season?.[1] ?? null,
  });
  const rows = [row(1, ['2027-07-01', '2027-08-31']), row(2, null), row(3, ['2027-01-01', '2027-03-31'])];

  it('летний тур по «рыбалка в феврале» не приходит; без записанного сезона — остаётся, его назвал текст', async () => {
    queryMock.mockResolvedValue({ tours: rows, total: 3, day: '2027-01-01' });
    expect(await found('рыбалка в феврале')).toEqual([2, 3]);
    expect(rows.filter((t) => matchCatalogTourSearch(t as unknown as CatalogFacetTour, 'рыбалка в феврале')).map((t) => t.id)).toEqual([2, 3]);
  });

  it('подходящий тур за первой сотней находится и считается', async () => {
    const all = Array.from({ length: 130 }, (_, i) => row(i + 1, i === 129 ? ['2027-02-01', '2027-02-28'] : ['2027-07-01', '2027-08-31']));
    queryMock.mockImplementation(async (f: { search?: string; offset?: number }) => {
      const hit = f.search ? [] : all;
      return { tours: hit.slice(f.offset ?? 0, (f.offset ?? 0) + 100), total: hit.length, day: '2027-01-01' };
    });
    expect(await findToursForQueryCounted('туры в феврале', 5)).toMatchObject({ total: 1, tours: [{ id: 130 }] });
  });

  it('сезон длиннее года: фильтр «Месяц» и поиск согласны', () => {
    const t = { season_start: '2026-09-01', season_end: '2027-09-30' };
    expect(tourMatchesMonth(t, 2)).toBe(true);
  });
});
