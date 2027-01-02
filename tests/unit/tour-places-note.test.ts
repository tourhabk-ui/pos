/**
 * Обстановка у мест туров и время опроса лент в ответах агенту (#5003).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query } }));

import {
  TOUR_PLACES_NOT_READ, TOUR_PLACES_NOTE_TOOLS, tourIdsInAnswer, withTourPlaces,
} from '@/lib/kuzmich/tour-places-note';
import { loadWarningSourcesLine, warningSourcesLine } from '@/lib/safety/source-freshness';

const NOW = Date.parse('2027-01-01T08:00:00Z');
const at = (h: number): string => new Date(NOW - h * 3_600_000).toISOString();
const row = (id: number, place: string | null, over: Record<string, unknown> = {}) => ({
  id, tp_place_id: place, tp_place_name: place && `Место ${place}`, tp_place_zone: null,
  tp_is_open: true, tp_status: 'green', tp_status_at: at(1), tp_status_reason: null, ...over,
});

beforeEach(() => { query.mockReset(); });

describe('обстановка у главных мест туров', () => {
  it('номера — из ответа, по одному разу; «VALID7» и буквы вокруг — не номер', () => {
    expect(tourIdsInAnswer('ID53: Тур\n(ID7) и снова ID53; VALID8, ГИД9')).toEqual([53, 7]);
  });

  it('закрытое и жёлтое место — словами, зелёные — одной строкой, без места — так и сказано', async () => {
    query.mockResolvedValue({ rows: [
      row(1, 'a', { tp_is_open: false }), row(2, 'a', { tp_is_open: false }),
      row(3, 'b', { tp_status: 'yellow' }), row(4, 'c'), row(5, null), row(6, 'd', { tp_status_at: at(30) }),
    ] });
    const text = await withTourPlaces('ID1 ID2 ID3 ID4 ID5 ID6 ID7', NOW);
    expect(text).toMatch(/- «Место a» \(ID1, ID2\): сегодня отмечено ЗАКРЫТЫМ/);
    expect(text).toMatch(/- «Место b» \(ID3\): статус для выхода сегодня ЖЁЛТЫЙ/);
    expect(text).toMatch(/ЗЕЛЁНЫЙ: «Место c» \(ID4\)\./);
    expect(text).toMatch(/«Место d» \(ID6\): статус не пересчитывался/);
    expect(text).toMatch(/главное место не записано, статуса нет: ID5\./);
    expect(text).toMatch(/на витрине сейчас нет, статуса нет: ID7\./);
    expect(text).toMatch(/на сегодня, а не на дату тура.*112\.$/);
  });

  it('на витрине нет ни одного названного тура — это тоже сказано', async () => {
    query.mockResolvedValue({ rows: [] });
    expect(await withTourPlaces('ID7: Тур', NOW)).toMatch(/на витрине сейчас нет, статуса нет: ID7\./);
  });

  it('база отказала — сказано, что не прочитано, а ответ о турах цел', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    query.mockRejectedValue(new Error('down'));
    expect(await withTourPlaces('ID1: Тур', NOW)).toBe(`ID1: Тур\n\n${TOUR_PLACES_NOT_READ}`);
  });

  it('туров в ответе нет — ни строки, ни запроса', async () => {
    expect(await withTourPlaces('Туры не найдены.', NOW)).toBe('Туры не найдены.');
    expect(query).not.toHaveBeenCalled();
  });

  // Что дверь инструментов зовёт дописку, держит tour-context-partners-join (get_tours вызовом).
  it('названы все инструменты, чей ответ называет туры; get_tour_details говорит о месте сам', () => {
    expect([...TOUR_PLACES_NOTE_TOOLS].sort()).toEqual(
      ['compare_tours', 'edit_trip_plan', 'get_tour_availability', 'get_tours', 'make_trip_plan'],
    );
  });
});

describe('время опроса лент предупреждений', () => {
  const run = (source_key: string, h: number, last_status = 'ok') => ({ source_key, last_status, last_run_at: at(h) });

  it('свежие названы со временем по Камчатке; у МЧС хватает одной ленты из двух', () => {
    const line = warningSourcesLine([run('mchs_rss', 1), run('vk_mchs', 50, 'error'), run('meteoalert', 0, 'empty'), run('visitkamchatka', 2)], NOW);
    expect(line).toMatch(/МЧС — 01\.01, 19:00; Росгидромет — 01\.01, 20:00/);
    expect(line).not.toContain('Свежих данных нет');
  });

  it('журнал опроса не прочитался — тоже не тишина', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    query.mockRejectedValue(new Error('down'));
    expect(await loadWarningSourcesLine(NOW)).toContain('«предупреждений нет» не говорите');
  });

  it('старая, упавшая и неизвестная лента — не тишина', () => {
    const line = warningSourcesLine([run('mchs_rss', 9), run('meteoalert', 0, 'error')], NOW);
    expect(line).toMatch(/Свежих данных нет от: МЧС \(прочитано 01\.01, 11:00\); Росгидромет; сводка Минтура о парках/);
    expect(line).toContain('«предупреждений нет» не говорите');
  });
});
