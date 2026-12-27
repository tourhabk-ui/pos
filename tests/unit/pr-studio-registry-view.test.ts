/** Отбор, сортировка, группы реестра и правило «было → стало» — вызовом функций. */
import { describe, it, expect } from 'vitest';
import { importChanges, importValues, type ImportValues } from '@/lib/pr-studio/import-diff';
import { parsePublicationsList } from '@/lib/pr-studio/publications-import';
import type { RegistryRow } from '@/lib/pr-studio/registry';
import { NO_FILTERS, SORT_KEYS, filterRows, groupRows, nextSort, sharedIds, sortRows, visitTotals, visitsOf } from '@/lib/pr-studio/registry-view';
import { OTHER_SERIES, platformSlots, stackDays } from '@/lib/pr-studio/series';

const row = (id: number, over: Partial<RegistryRow> = {}): RegistryRow => ({
  id, title: `Запись ${id}`, platform: 'vk', platformLabel: null, status: 'published', date: '2026-12-10', url: `https://vk.com/w${id}`,
  utmSets: [], utmKeys: null, ...over,
});
const SET = { source: 'vk', medium: 'social', campaign: 'z' };
const ROWS = [
  row(1, { date: '2026-12-01', utmSets: [SET], utmKeys: ['a'] }),
  row(2, { date: null, utmSets: [SET], utmKeys: ['a', 'b'] }),
  row(3, { platform: 'dzen', date: '2026-12-20', title: 'Ёлка на вулкане', status: 'moderation' }),
  row(4, { platform: 'dzen', date: '2026-12-05', title: null, url: 'https://dzen.ru/a/4', utmSets: [SET], utmKeys: [] }),
  row(5, { platform: 'habr', date: null, title: null, url: null, status: 'draft' }),
];
const TOTALS = visitTotals([{ key: 'a', owner: 'vk', days: [{ day: '2026-12-01', visits: 3 }, { day: '2026-12-02', visits: 4 }] }, { key: 'b', owner: 'vk', days: [{ day: '2026-12-02', visits: 1 }] }]);
const ids = (rows: readonly RegistryRow[]) => rows.map((r) => r.id);

describe('PR-студия: сортировка реестра', () => {
  it('записи без даты и без меток — внизу в обе стороны', () => {
    expect(ids(sortRows(ROWS, { key: 'date', dir: 'desc' }, TOTALS))).toEqual([3, 4, 1, 5, 2]);
    expect(ids(sortRows(ROWS, { key: 'date', dir: 'asc' }, TOTALS))).toEqual([1, 4, 3, 5, 2]);
    expect(ids(sortRows(ROWS, { key: 'utm', dir: 'desc' }, TOTALS))).toEqual([2, 1, 4, 3, 5]);
    // Ноль переходов — число; «меток нет» — не ноль и стоит ниже него.
    expect(ids(sortRows(ROWS, { key: 'utm', dir: 'asc' }, TOTALS))).toEqual([4, 1, 2, 3, 5]);
    expect(ids(sortRows(ROWS, { key: 'title', dir: 'asc' }, TOTALS)).slice(-2)).toEqual([4, 5]);
    expect(ids(sortRows(ROWS, { key: 'title', dir: 'desc' }, TOTALS)).slice(-2)).toEqual([4, 5]);
  });

  it('повторное нажатие меняет направление у каждого столбца', () => {
    for (const key of SORT_KEYS) {
      const first = nextSort({ key: key === 'date' ? 'utm' : 'date', dir: 'asc' }, key);
      expect(nextSort(first, key).dir).not.toBe(first.dir);
      expect(nextSort(nextSort(first, key), key)).toEqual(first);
    }
  });
});

describe('PR-студия: группы по площадкам', () => {
  it('общие метки в сумме группы считаются один раз; без меток — «не знаем», а не ноль', () => {
    const groups = groupRows(ROWS, { key: 'utm', dir: 'desc' }, TOTALS);
    expect(groups.map((g) => [g.label, g.rows.length, g.visits])).toEqual([['ВКонтакте', 2, 8], ['Дзен', 2, 0], ['Хабр', 1, null]]);
    expect(visitsOf(ROWS, TOTALS)).toBe(8);
    expect([...sharedIds(ROWS)].sort()).toEqual([1, 2]);
  });

  it('сортируются и группы, и записи внутри; группа без дат — внизу', () => {
    const order = (dir: 'asc' | 'desc') => groupRows(ROWS, { key: 'date', dir }, TOTALS).map((g) => [g.platform, ids(g.rows)]);
    expect(order('desc')).toEqual([['dzen', [3, 4]], ['vk', [1, 2]], ['habr', [5]]]);
    expect(order('asc')).toEqual([['vk', [1, 2]], ['dzen', [4, 3]], ['habr', [5]]]);
    expect(groupRows(ROWS, { key: 'platform', dir: 'desc' }, TOTALS).map((g) => g.label)).toEqual(['Хабр', 'Дзен', 'ВКонтакте']);
  });
});

describe('PR-студия: отбор', () => {
  const pick = (over: Partial<typeof NO_FILTERS>) => ids(filterRows(ROWS, { ...NO_FILTERS, ...over }, '2026-12-26'));
  it('поиск по заголовку и ссылке, «ё» и «е» равны', () => {
    expect(pick({ query: 'елка' })).toEqual([3]);
    expect(pick({ query: 'DZEN.ru' })).toEqual([4]);
    expect(pick({ query: 'запись vk.com' })).toEqual([1, 2]);
  });
  it('площадка, статус, период и записи без даты', () => {
    expect(pick({ platform: 'dzen' })).toEqual([3, 4]);
    expect(pick({ status: 'draft' })).toEqual([5]);
    expect(pick({ period: '7' })).toEqual([3]);
    expect(pick({ period: '30' })).toEqual([1, 3, 4]);
    expect(pick({ period: 'none' })).toEqual([2, 5]);
  });
});

describe('PR-студия: дни графика и цвета площадок', () => {
  it('день без данных — ноль на своём месте; ряды дня складываются', () => {
    const d = stackDays(['2026-12-01', '2026-12-02'], [{ day: '2026-12-01', series: 'vk', value: 1 }, { day: '2026-12-01', series: 'vk', value: 2 }, { day: '2026-11-30', series: 'vk', value: 9 }]);
    expect(d).toEqual([{ day: '2026-12-01', total: 3, parts: [{ series: 'vk', value: 3 }] }, { day: '2026-12-02', total: 0, parts: [] }]);
  });
  it('своих цветов не больше семи, порядок от фильтра не зависит', () => {
    const many = Array.from({ length: 9 }, (_, i) => Array.from({ length: 9 - i }, () => ({ platform: `p${i}` }))).flat();
    expect(platformSlots(many)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6']);
    expect(platformSlots(many)).not.toContain(OTHER_SERIES);
  });
});

describe('PR-студия: «было → стало»', () => {
  const rec = parsePublicationsList('- **Хабр** — Новый заголовок (26.12.2026) — https://habr.com/1 — на модерации — UTM: utm_source=habr&utm_medium=article&utm_campaign=mcp').records[0];
  const old: ImportValues = { ...importValues(rec), title: 'и ещё 19', status: 'published', utmSets: [] };

  it('отличия названы поимённо, совпавшее не названо', () => {
    const c = importChanges(rec, old, old);
    expect(c.map((x) => [x.field, x.manual])).toEqual([['title', false], ['status', false], ['utmSets', false]]);
    expect(c[0]).toMatchObject({ from: 'и ещё 19', to: 'Новый заголовок' });
    expect(importChanges(rec, importValues(rec), null)).toEqual([]);
  });

  it('поле, которое правил человек, помечено; снимка нет — помечены все', () => {
    const edited = { ...old, title: 'Правка владельца' };
    expect(importChanges(rec, edited, old).filter((x) => x.manual).map((x) => x.field)).toEqual(['title']);
    expect(importChanges(rec, old, null).every((x) => x.manual)).toBe(true);
  });

  it('имя площадки — исправление там, где его видно: у каталога и у площадки вне справочника', () => {
    const fields = (line: string, label: string | null) => {
      const r = parsePublicationsList(line).records[0];
      const have: ImportValues = { ...importValues(r), platformLabel: label };
      return importChanges(r, have, have).map((c) => c.field);
    };
    expect(fields('- **2026-12-24 | mcp.tc (каталог) | Опубликовано:** https://mcp.tc/x', null)).toEqual(['platformLabel']);
    expect(fields('- **Новый Форум (EN)** — «Vedar» — https://novyi-forum.example/a/1', null)).toEqual(['platformLabel']);
    expect(fields('- **VK Клипы** — «Клип» — https://vk.com/clip-1', null)).toEqual([]);
  });

  it('пустое в списке записанного не стирает; заголовок-подмена снимается', () => {
    const bare = parsePublicationsList('- **Vava8 (zh)**: https://vava8.com/1').records[0];
    const have: ImportValues = { ...importValues(bare), title: 'Vava8 (zh)', date: '2026-12-01', utmSets: [SET], canonicalUrl: 'https://vedarai.ru/' };
    expect(importChanges(bare, have, have)).toEqual([{ field: 'title', from: 'Vava8 (zh)', to: null, manual: false }]);
  });
});
