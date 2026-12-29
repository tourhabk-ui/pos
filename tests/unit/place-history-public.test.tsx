/**
 * История места наружу (#4782, #4783) и реестр источников (#4779).
 *
 * Судится поведение: выписки проходят настоящий отбор, блок и разметка
 * строятся из одного массива, агент получает год и источник у каждой строки.
 * База подставная; условие запроса на настоящем PostgreSQL —
 * tests/integration/public-tour-gate.pg.test.ts.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const { poolQuery } = vi.hoisted(() => ({ poolQuery: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => poolQuery(...a) } }));

import { historyItems, historyLinesForAgent, loadPlaceHistory, pickHistory, type ApprovedRow } from '@/lib/history/public';
import { historyWhenWords, historyYearWords, type PlaceHistory } from '@/lib/history/words';
import { historyJsonLd } from '@/lib/history/jsonld';
import { HISTORY_SOURCES, sourceAllowsApproval } from '@/lib/history/sources';
import { GVP_CONFIRMED_PAIRS } from '@/lib/geo/gvp-confirmed-pairs';
import { PlaceHistoryBlock, placeHistoryTitle } from '@/components/places/PlaceHistory';
import { composePlaceInfo } from '@/lib/kuzmich/place-info-tool';
import { repoCodeFiles } from '../helpers/repo-code';

const NOW = new Date('2026-12-31T13:00:00Z'); // по Камчатке уже 2027-й

const eruption = (id: string, year: number): ApprovedRow => ({
  id, source_key: 'gvp-votw', locator: `300260/${id}`, scan_url: 'https://volcano.si.edu/volcano.cfm?vn=300260',
  original_text: '{}', translated_text: null, observed_year: year, published_year: null,
  data: {
    Volcano_Number: 300260, Volcano_Name: 'Klyuchevskoy', Eruption_Number: Number(id), Activity_Type: 'Confirmed Eruption',
    ExplosivityIndexMax: null, ExplosivityIndexModifier: null, ActivityArea: null, ActivityUnit: null,
    StartEvidenceMethod: 'Observations: Reported', StartDateYearModifier: null, StartDateYear: year, StartDateYearUncertainty: null,
    StartDateDayModifier: null, StartDateMonth: 4, StartDateDay: 8, StartDateDayUncertainty: null,
    EndDateYearModifier: null, EndDateYear: null, EndDateYearUncertainty: null, EndDateDayModifier: null,
    EndDateMonth: null, EndDateDay: null, EndDateDayUncertainty: null,
  },
});
const book = (o: Partial<ApprovedRow> = {}): ApprovedRow => ({
  id: '900', source_key: 'krasheninnikov-1755', locator: 'с. 1', scan_url: 'https://example.org/scan/1',
  original_text: 'ПРОБНАЯ ВЫПИСКА', translated_text: null, data: null, observed_year: 1737, published_year: null, ...o,
});

const exact = GVP_CONFIRMED_PAIRS.find((p) => p.confidence === 'exact')!;
const member = GVP_CONFIRMED_PAIRS.find((p) => p.confidence === 'complex-member')!;

beforeEach(() => { poolQuery.mockReset(); });
afterEach(cleanup);

describe('реестр источников (#4779)', () => {
  it('у каждого источника есть основание словами; право не проверено — причина названа и одобрить нельзя', () => {
    for (const [key, s] of Object.entries(HISTORY_SOURCES)) {
      expect(s.key).toBe(key);
      expect(s.rightsBasis.trim().length, key).toBeGreaterThan(40);
      expect(sourceAllowsApproval(key), key).toBe(s.rights === 'ok');
      if (s.rights === 'not_checked') expect(s.rightsBasis, key).toMatch(/не проверено|не установлен/i);
      // Книга получает «можно» только вместе с адресом скана, у которого прочитаны условия.
      if (s.kind === 'book' && s.rights === 'ok') expect(s.scans.length, key).toBeGreaterThan(0);
    }
  });

  it('наблюдения не позже издания', () => {
    for (const s of Object.values(HISTORY_SOURCES)) {
      if (s.observedYears && s.publishedYear) expect(s.observedYears[1], s.key).toBeLessThanOrEqual(s.publishedYear);
    }
  });
});

describe('отбор выписок', () => {
  it('источник с непроверенным правом и незаписанный источник наружу не идут', () => {
    expect(historyItems(exact.placeId, [book({ source_key: 'ditmar-1901' }), book({ source_key: 'brockhaus-efron' }), book({ source_key: 'neizvestno' })])).toEqual([]);
  });

  it('запись, из которой не собралась строка, не показывается', () => {
    expect(historyItems(exact.placeId, [{ ...eruption('1', 2025), data: { foo: 1 } }])).toEqual([]);
  });

  it('вершина комплекса получает оговорку, точная пара — нет', () => {
    expect(historyItems(member.placeId, [eruption('1', 2025)])[0]!.note).toContain('не обязательно этой вершины');
    expect(historyItems(exact.placeId, [eruption('1', 2025)])[0]!.note).toBeNull();
  });

  it('книги — первыми по возрастанию года, извержения — от последнего; не больше трёх', () => {
    const items = historyItems(exact.placeId, [eruption('1', 1990), eruption('2', 2025), book({ id: '901', observed_year: 1740 }), book()]);
    expect(pickHistory(items).map((i) => i.id)).toEqual(['900', '901', '2']);
  });

  it('год в отрывке не назван — годы, когда автор был на Камчатке, а не год печати', () => {
    const [i] = historyItems(exact.placeId, [book({ observed_year: null })]);
    expect(historyWhenWords(i!)).toBe('1737–1741 гг.');
    expect(historyWhenWords(historyItems(exact.placeId, [book()])[0]!)).toBe('1737 г.');
  });

  it('старое имя — только то, что стоит в самой цитате', () => {
    const [i] = historyItems(exact.placeId, [book({ original_text: 'а от камчадалов Колкокро называется', old_names: ['Колкокро', 'Выдумка'] })]);
    expect(i!.oldNames).toEqual(['Колкокро']);
  });

  it('сбой базы — «не прочиталось» с SQLSTATE в логе, пустой ответ — «нет»', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    poolQuery.mockRejectedValueOnce(Object.assign(new Error('нет таблицы'), { code: '42P01' }));
    expect(await loadPlaceHistory('p')).toEqual({ state: 'failed' });
    expect(log.mock.calls[0]!.join(' ')).toContain('42P01');
    log.mockRestore();
    poolQuery.mockResolvedValueOnce({ rows: [] });
    expect(await loadPlaceHistory('p')).toEqual({ state: 'empty' });
  });
});

async function volcanoHistory(): Promise<Extract<PlaceHistory, { state: 'ok' }>> {
  poolQuery.mockResolvedValueOnce({ rows: [1990, 2005, 2013, 2025].map((y, i) => eruption(String(i + 1), y)) });
  const h = await loadPlaceHistory(exact.placeId, NOW);
  if (h.state !== 'ok') throw new Error('ждали выписки');
  return h;
}

describe('блок на карточке', () => {
  it('извержения: год, строка, ссылка на источник, оговорка о прошлом и счёт', async () => {
    const h = await volcanoHistory();
    expect(placeHistoryTitle(h)).toBe('Хроника извержений');
    const { container } = render(<PlaceHistoryBlock history={h} />);
    const items = container.querySelectorAll('[data-history-item]');
    expect(items).toHaveLength(3);
    expect(items[0]!.textContent).toContain('2025 г.');
    expect(items[0]!.closest('details')).toBeNull();
    expect(items[1]!.closest('details')).not.toBeNull();
    expect(screen.getAllByRole('link')[0]!.getAttribute('href')).toBe('https://volcano.si.edu/volcano.cfm?vn=300260');
    expect(container.textContent).toContain('Показаны 3 записи из 4');
    expect(container.textContent).toContain('не обстановка сегодня');
  });

  it('книга: цитата, перевод и сколько лет назад — по году Камчатки', async () => {
    const src = HISTORY_SOURCES['steller-1774'] as { rights: string };
    src.rights = 'ok';
    poolQuery.mockResolvedValueOnce({ rows: [book({ source_key: 'steller-1774', translated_text: 'пробный перевод', observed_year: 1743 })] });
    const h = await loadPlaceHistory(exact.placeId, NOW);
    src.rights = 'not_checked';
    if (h.state !== 'ok') throw new Error('ждали выписку');
    const { container } = render(<PlaceHistoryBlock history={h} />);
    expect(placeHistoryTitle(h)).toBe('Как о месте писали раньше');
    expect(container.querySelector('blockquote')!.textContent).toBe('«пробный перевод»');
    expect(container.textContent).toContain('Перевод Ведара с немецкого');
    expect(container.textContent).toContain('Так место видели 284 года назад');
  });

  it('книга без года в тексте: годы автора, издание, старое имя; в разметке и у агента — то же', async () => {
    poolQuery.mockResolvedValueOnce({ rows: [book({ observed_year: null, original_text: 'проба Колкокро', old_names: ['Колкокро'] })] });
    const h = await loadPlaceHistory(exact.placeId, NOW);
    if (h.state !== 'ok') throw new Error('ждали выписку');
    const { container } = render(<PlaceHistoryBlock history={h} />);
    expect(container.textContent).toContain('1737–1741 гг.');
    expect(container.textContent).toContain('текст по изданию 1949 г.');
    expect(container.textContent).toContain('Старое имя места: «Колкокро»');
    expect(container.textContent).toContain('Так место видели 286 лет назад');
    expect(historyJsonLd(h).subjectOf![0]).toMatchObject({ '@type': 'Quotation', temporalCoverage: '1737/1741' });
    expect(historyLinesForAgent(h)[1]).toMatch(/^- 1737–1741 гг\.: .*Старое имя места: «Колкокро»\..*Источник: С\. П\. Крашенинников/);
  });

  it('не прочиталось — строка сбоя, а не пустой раздел', () => {
    render(<PlaceHistoryBlock history={{ state: 'failed' }} />);
    expect(screen.getByText(/сейчас не загрузилась/)).toBeTruthy();
  });

  it('год: до нашей эры и «не записан»', () => {
    expect(historyYearWords(-3950)).toBe('3950 г. до н. э.');
    expect(historyYearWords(null)).toBe('Год не записан');
  });
});

describe('разметка — из того же массива, что блок', () => {
  it('каждый узел есть на странице; запись базы цитатой не называется', async () => {
    const h = await volcanoHistory();
    const nodes = historyJsonLd(h).subjectOf!;
    const { container } = render(<PlaceHistoryBlock history={h} />);
    expect(nodes).toHaveLength(container.querySelectorAll('[data-history-item]').length);
    for (const n of nodes) {
      expect(container.textContent).toContain(n.text as string);
      expect(n['@type']).toBe('CreativeWork');
      expect(n.isPartOf).toMatchObject({ '@type': 'Dataset' });
    }
  });

  it('выписок нет или не прочитались — поля нет вовсе', () => {
    expect(historyJsonLd({ state: 'empty' })).toEqual({});
    expect(historyJsonLd({ state: 'failed' })).toEqual({});
    expect(historyJsonLd(undefined)).toEqual({});
  });
});

describe('ответ агенту', () => {
  const place = { name: 'Вулкан Пробный', description: null, category: 'volcano', district: null, is_visible: true };

  it('год и источник у каждой строки, сказано, что это прошлое', async () => {
    const lines = historyLinesForAgent(await volcanoHistory());
    expect(lines[0]).toContain('а не обстановка сегодня');
    expect(lines[0]).toContain('показано 3 из 4');
    for (const l of lines.slice(1)) {
      expect(l).toMatch(/^- \d{4} г\.: /);
      expect(l).toMatch(/Источник: Global Volcanism Program/);
    }
  });

  it('«нет записей» и «не прочиталось» — разные ответы', () => {
    expect(historyLinesForAgent({ state: 'empty' })).toEqual([]);
    expect(historyLinesForAgent({ state: 'failed' })[0]).toContain('не прочитались');
  });

  it('скрытое место историю не отдаёт', () => {
    const lines = ['История места: проба'];
    expect(composePlaceInfo('Пробный', [place], [], { historyLines: lines })).toContain(lines[0]);
    expect(composePlaceInfo('Пробный', [{ ...place, is_visible: false }], [], { historyLines: lines })).not.toContain(lines[0]);
  });
});

describe('путь наружу один', () => {
  it('таблицу выписок читают только названные файлы', () => {
    const readers = repoCodeFiles().filter((f) => readFileSync(f, 'utf-8').includes('place_history_attestations'));
    const known = [
      'app/api/admin/history-attestations/review/route.ts',
      'app/api/admin/history-attestations/route.ts',
      'app/api/cron/history-gvp-eruptions/route.ts',
      'lib/history/attestations.ts',
      'lib/history/gvp-eruptions-runner.ts',
      'lib/history/public.ts',
    ];
    expect(readers.filter((r) => !known.includes(r))).toEqual([]);
    expect(readers).toContain('lib/history/public.ts');
  });
});
