/**
 * Метки источника доходят от инструмента и от заранее загруженной погоды до хода
 * разговора (#5032, замечания ревью 02.01): вызов цикла и сборки данных хода,
 * а не поиск строки в исходнике. Подменены только база, сеть и модель.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { dbQuery, toolsWaterfall, availability } = vi.hoisted(() => ({
  dbQuery: vi.fn(), toolsWaterfall: vi.fn(), availability: vi.fn(),
}));
vi.mock('@/lib/database', () => ({ query: dbQuery }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: dbQuery } }));
vi.mock('@/lib/ai/providers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/providers')>()),
  callToolsWaterfall: toolsWaterfall,
}));
vi.mock('@/lib/kuzmich/tour-availability-tool', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/kuzmich/tour-availability-tool')>()),
  getTourAvailabilityForKuzmich: availability,
}));

const START = Date.parse('2027-01-01T06:00:00Z');
const TOUR_ROW = { id: 7, title: 'Поездка на Мутновский', base_price: 10000, price_unit: 'per_person', multi_day_count: null, activity_type: 'trekking', operator_id: 'p1', operator_name: 'Компания' };

function wttr(temp: string, feels: string, wind: string): Response {
  return new Response(JSON.stringify({ current_condition: [{ temp_C: temp, FeelsLikeC: feels, humidity: '70', windspeedKmph: wind, weatherDesc: [{ value: 'снег' }] }] }));
}

/** Сеть хода: город отвечает, Open-Meteo — как скажет сцена. */
function network(city: () => Response, zone: () => Response | Promise<never>) {
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const url = String(input);
    if (url.includes('wttr.in')) return city();
    if (url.includes('open-meteo')) return zone();
    throw new Error('сеть в тесте закрыта');
  }));
}
const closed = () => Promise.reject<never>(new Error('источник молчит'));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: START });
  dbQuery.mockImplementation(async (sql: unknown) => ({ rows: /FROM operator_tours ot/.test(String(sql)) ? [TOUR_ROW] : [] }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('проверка мест в туре', () => {
  it.each([['checked', { unavailable: undefined }], ['failed', { unavailable: true }]] as const)('исход «%s» от инструмента становится меткой хода', async (outcome, mark) => {
    network(() => wttr('-4', '-9', '12'), closed);
    availability.mockImplementation(async (_args: unknown, seen?: { outcome: string }) => {
      if (seen) seen.outcome = outcome;
      return 'Тур «Поездка на Мутновский» — ответ о датах.';
    });
    toolsWaterfall
      .mockResolvedValueOnce({ content: '', provider: 'test', tool_calls: [{ id: '1', type: 'function', function: { name: 'get_tour_availability', arguments: '{"tour":"Мутновский"}' } }] })
      .mockResolvedValue({ content: 'Даты есть.', provider: 'test' });
    const { aiChatAgentLoop } = await import('@/lib/kuzmich/core');
    const runs: import('@/lib/agents/eval/grounding').ToolRun[] = [];
    await aiChatAgentLoop('Когда ближайший выезд на Мутновский?', 'Инструкция', [], [], runs);
    const live = runs.flatMap((r) => r.live ?? []);
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ kind: 'tour_seats', source: 'Ведар' });
    expect(live[0]?.unavailable).toBe(mark.unavailable);
  });
});

describe('погода города в данных хода', () => {
  const weatherOf = (live: readonly { kind: string }[] | undefined) => (live ?? []).filter((s) => s.kind === 'weather');

  it('метка живёт, пока погода стоит в данных хода, и называет её время', async () => {
    // Данные хода пересобраны на 16-й минуте из погоды первого опроса: её кэш кончается на 30-й, а они живут до 31-й.
    network(() => wttr('-4', '-9', '12'), closed);
    const { kuzmichTurnFacts } = await import('@/lib/kuzmich/core');
    const first = await kuzmichTurnFacts('Что взять с собой?');
    expect(first.tourContext).toContain('-4C');
    for (const minutes of [16, 30.5]) {
      vi.setSystemTime(START + minutes * 60_000);
      const turn = await kuzmichTurnFacts('Что взять с собой?');
      expect(turn.tourContext).toContain('-4C');
      expect(weatherOf(turn.live), `${minutes} мин`).toHaveLength(1);
      expect(weatherOf(turn.live)[0]).toMatchObject({ source: 'wttr.in', values: { tempC: [-4, -9], windKmh: [12] } });
    }
    const last = await kuzmichTurnFacts('Что взять с собой?');
    expect(weatherOf(last.live)[0]).toMatchObject({ at: new Date(START).toISOString() });
  });

  it('погода зоны не прочиталась — погода города остаётся под своим именем', async () => {
    network(() => wttr('-4', '-9', '12'), closed);
    const { kuzmichTurnFacts } = await import('@/lib/kuzmich/core');
    const { formatLiveSourceLine, usedLiveStamps } = await import('@/lib/kuzmich/live-source-line');
    const turn = await kuzmichTurnFacts('Какая погода у Мутновского вулкана?');
    const line = (answer: string) => formatLiveSourceLine(usedLiveStamps({ answer, toolStamps: [], preloaded: turn.live }), new Date(START));
    expect(line('Погоду у вулкана проверить не смог, в городе −4°C.')).toBe('Источник: wttr.in, получено в 18:00 по Камчатке\nПроверить не удалось: Open-Meteo.');
    expect(line('Дорога туда зимой закрыта для машин.')).toBe('');
  });
});
