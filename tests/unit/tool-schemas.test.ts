import { describe, it, expect } from 'vitest';
import { KUZMICH_TOOLS, validateToolArgs } from '@/lib/kuzmich/tool-schemas';

describe('KUZMICH_TOOLS (generated from the registry)', () => {
  it('exposes exactly the 18 known tools with their JSON-schema definitions intact', () => {
    const names = KUZMICH_TOOLS.map(t => t.function.name).sort();
    expect(names).toEqual([
      // compare_tours — 2–4 тура рядом фактами из базы, без оценок (слово
      // владельца 29.10): порядок туров — как назвал человек.
      'compare_tours',
      // edit_trip_plan — правка плана по ID черновика (#2224, решение владельца 08.10).
      'edit_trip_plan',
      // get_events — спортивные события по данным страницы /events (24.12).
      'get_events',
      // get_flight_board — табло аэропорта Елизово по pkc.aero (29.10, #2788):
      // задержки и отмены словами табло, причину не придумывает.
      'get_flight_board',
      'get_guardian_context', 'get_place_info',
      // get_tour_availability — свободные даты/места тура из реальной
      // занятости (Эволюция 3.0, п.4, 08.08): даты не называются по памяти.
      'get_tour_availability',
      'get_tour_details', 'get_tours',
      // get_volcano_status — вулканы по двум шкалам, KVERT и КФ ЕГС (25.09):
      // прежде спросить «какие вулканы активны» снаружи было нечем.
      'get_volcano_status',
      'get_weather',
      // make_trip_plan — план поездки по дням из движка планера («Мой план
      // 2.0», A-2, 08.08): ответ с ссылкой на /plans/[slug] с бронью.
      'make_trip_plan',
      // safety_status — обстановка по краю целиком (05.08): внешний агент
      // спрашивает это первым, а по месту дальше идёт в get_guardian_context.
      'safety_status',
      'search_accommodations',
      // search_car_rental — прокат машины БЕЗ водителя за сутки (схема 1317,
      // владелец 23.10): не трансфер, у того машина с водителем целиком.
      'search_car_rental',
      'search_gear', 'search_kamchatka', 'search_taaft',
      // search_transfers удалён 01.09 (читал таблицы, которых на проде не было,
      // и выдавал поломку за факт) и вернулся 02.09 поверх витрины схемы 926.
      // С 13.10 отвечает прайсом машины целиком (владелец: «бронируют целую
      // машину а не место в ней»); отказ базы — словами «не смог проверить».
      'search_transfers',
      ]);
  });

  it('registers search_transfers with its only filter optional (no required params)', () => {
    const def = KUZMICH_TOOLS.find(t => t.function.name === 'search_transfers')!;
    expect(def.function.parameters.required).toEqual([]);
    expect(Object.keys(def.function.parameters.properties)).toEqual(['place']);
  });

  it('registers search_gear with all filters optional (no required params)', () => {
    const def = KUZMICH_TOOLS.find(t => t.function.name === 'search_gear')!;
    expect(def.function.parameters.required).toEqual([]);
    expect(Object.keys(def.function.parameters.properties)).toEqual(
      expect.arrayContaining(['query', 'category', 'price_max']),
    );
  });

  it('registers search_accommodations with all filters optional (no required params)', () => {
    const def = KUZMICH_TOOLS.find(t => t.function.name === 'search_accommodations')!;
    expect(def.function.parameters.required).toEqual([]);
    expect(Object.keys(def.function.parameters.properties)).toEqual(
      expect.arrayContaining(['zone', 'type', 'price_max']),
    );
  });

  it('keeps get_guardian_context requiring "place" in its API-facing JSON schema', () => {
    const def = KUZMICH_TOOLS.find(t => t.function.name === 'get_guardian_context')!;
    expect(def.function.parameters.required).toEqual(['place']);
  });
});

describe('validateToolArgs', () => {
  it('веб-поиск назван поиском по чужим сайтам и не зовётся «ВСЕГДА» (аудит инструкций 11.12, п. 5)', () => {
    // Платный поиск Tavily/Brave: «Используй ВСЕГДА, когда не знаешь» звало его
    // вместо «не знаю» и данных Ведара. Описание называет, когда звать и чей это текст.
    const web = KUZMICH_TOOLS.find((t) => t.function.name === 'search_kamchatka');
    const d = web?.function.description ?? '';
    expect(d).not.toMatch(/ВСЕГДА/);
    expect(d).toMatch(/в интернете по чужим сайтам/);
    expect(d).toMatch(/не выдавай за данные Ведара/);
  });

  it('accepts a valid search_kamchatka call', () => {
    const r = validateToolArgs('search_kamchatka', { query: 'цены на баню в паратунке' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.args.query).toBe('цены на баню в паратунке');
  });

  it('rejects search_kamchatka missing the required query', () => {
    const r = validateToolArgs('search_kamchatka', {});
    expect(r.ok).toBe(false);
  });

  it('rejects an empty-string query (min length)', () => {
    const r = validateToolArgs('search_kamchatka', { query: '   ' });
    expect(r.ok).toBe(false);
  });

  it('accepts get_tours with no arguments (activity_type is optional)', () => {
    const r = validateToolArgs('get_tours', {});
    expect(r.ok).toBe(true);
  });

  it('accepts get_guardian_context with "place"', () => {
    const r = validateToolArgs('get_guardian_context', { place: 'Толбачик' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.args.place).toBe('Толбачик');
  });

  it('tolerates get_guardian_context called with "name" instead of "place" (existing executeTool fallback)', () => {
    const r = validateToolArgs('get_guardian_context', { name: 'Толбачик' });
    expect(r.ok).toBe(true);
    // С 02.10 синоним сводится к каноническому place до исполнителя
    // (tests/unit/mcp-arg-aliases.test.ts).
    if (r.ok) expect(r.args.place).toBe('Толбачик');
  });

  it('rejects get_guardian_context with neither place nor name', () => {
    const r = validateToolArgs('get_guardian_context', {});
    expect(r.ok).toBe(false);
  });

  it('requires name for get_place_info', () => {
    expect(validateToolArgs('get_place_info', { name: 'Авачинский вулкан' }).ok).toBe(true);
    expect(validateToolArgs('get_place_info', {}).ok).toBe(false);
  });

  it('accepts get_weather with no arguments and silently drops unexpected extra fields', () => {
    const r = validateToolArgs('get_weather', {});
    expect(r.ok).toBe(true);
    const r2 = validateToolArgs('get_weather', { extra: 'ignored' } as unknown as Record<string, string>);
    expect(r2.ok).toBe(true);
    if (r2.ok) expect(r2.args).not.toHaveProperty('extra');
  });

  it('accepts search_taaft with either task or query, rejects neither', () => {
    expect(validateToolArgs('search_taaft', { task: 'определить растение на фото' }).ok).toBe(true);
    expect(validateToolArgs('search_taaft', { query: 'определить растение на фото' }).ok).toBe(true);
    expect(validateToolArgs('search_taaft', {}).ok).toBe(false);
  });

  it('coerces a non-string JSON value (e.g. a number) instead of rejecting it', () => {
    const r = validateToolArgs('search_kamchatka', { query: 12345 as unknown as string });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.args.query).toBe('12345');
  });

  it('truncates an overly long string to the field maximum instead of rejecting the call', () => {
    const r = validateToolArgs('search_kamchatka', { query: 'a'.repeat(5000) });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.args.query.length).toBe(300);
  });

  it('accepts search_accommodations with no arguments (all filters optional)', () => {
    expect(validateToolArgs('search_accommodations', {}).ok).toBe(true);
  });

  it('accepts and preserves search_accommodations filters', () => {
    const r = validateToolArgs('search_accommodations', { zone: 'Паратунка', type: 'hotel', price_max: '8000' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.args.zone).toBe('Паратунка');
      expect(r.args.type).toBe('hotel');
      expect(r.args.price_max).toBe('8000');
    }
  });

  it('passes unknown tool names through unchanged (executeTool keeps its own "unknown tool" message)', () => {
    const r = validateToolArgs('not_a_real_tool', { anything: 'x' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.args).toEqual({ anything: 'x' });
  });
});
