/**
 * Глубина очага доходит до базы (28.11, #3904): колонка external_alerts.depth_km
 * (миграция 1517) пишется приёмом землетрясений, а не только читается.
 *
 * Мок БД — как в emsd-quakes.test.ts. Значение в строке после UPDATE того же
 * толчка проверяет tests/integration/alert-dedup.pg.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }));
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => queryMock(...a) }));
vi.mock('@/lib/safety/ledger', () => ({
  appendSafetyEvent: vi.fn().mockResolvedValue({ id: 'ledger-1' }),
  hashPayload: vi.fn().mockReturnValue('hash'),
}));

import {
  depthKmForStorage,
  ingestUsgs,
  saveEvent,
  saveQuakeOnce,
  type SeismicEvent,
} from '@/lib/services/safety/seismic-parser';

let inserts: unknown[][];
let sameQuakeRows: Array<Record<string, unknown>>;
let failDepthUpdate: boolean;

const DEPTH_UPDATE = 'UPDATE external_alerts SET depth_km = $1 WHERE external_id = $2 AND depth_km IS NULL';

function quake(over: Partial<SeismicEvent> = {}): SeismicEvent {
  return {
    source_id: 'www.emsd.ru/eq/2026-11-28T10:47:00Z',
    source_url: 'https://www.emsd.ru/',
    published_at: new Date('2026-11-28T10:47:00Z'),
    alert_type: 'earthquake',
    severity: 2,
    title: 'Землетрясение ML 6.2 — 72 км от Петропавловска-Камчатского',
    description: 'Ml 6.2, глубина 189.1 км, эпицентр 53.6, 158.4. Источник: КФ ФИЦ ЕГС РАН (emsd.ru).',
    affected_zones: ['avachinsky'],
    magnitude: 6.2,
    lat: 53.6,
    lng: 158.4,
    expires_hours: 48,
    ...over,
  };
}

const depthUpdates = () => queryMock.mock.calls.filter((c) => String(c[0]).includes('SET depth_km = $1'));

beforeEach(() => {
  inserts = [];
  sameQuakeRows = [];
  failDepthUpdate = false;
  queryMock.mockReset();
  queryMock.mockImplementation(async (sql: string, params: unknown[]) => {
    if (/lat::float8 AS lat/.test(sql)) return { rows: sameQuakeRows, rowCount: sameQuakeRows.length };
    if (sql.includes('SET depth_km = $1')) {
      if (failDepthUpdate) throw new Error('connection refused');
      return { rows: [], rowCount: 1 };
    }
    if (/INSERT INTO external_alerts/.test(sql)) {
      inserts.push(params);
      return { rows: [{ id: inserts.length }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
});

afterEach(() => { vi.unstubAllGlobals(); });

describe('привратник записи глубины', () => {
  it('конечное число в (0; 700] — как есть, прочее — null', () => {
    expect(depthKmForStorage(189.1)).toBe(189.1);
    expect(depthKmForStorage(700)).toBe(700);
    for (const v of [0, -1, 800, 700.1, Number.NaN, Number.POSITIVE_INFINITY, null, undefined, '189']) {
      expect(depthKmForStorage(v), String(v)).toBeNull();
    }
  });
});

describe('saveEvent пишет глубину последним параметром', () => {
  it('189.1 км — в $16; прежние номера на месте', async () => {
    await saveEvent(quake({ depth_km: 189.1 }));
    const sql = String(queryMock.mock.calls.find((c) => /INSERT INTO external_alerts/.test(String(c[0])))?.[0]);
    expect(sql).toMatch(/volcano_scope, depth_km\s*\)/);
    expect(sql).toContain('$15,$16)');
    expect(inserts[0][15]).toBe(189.1);
    expect(inserts[0][9]).toBe(6.2);
    expect(inserts[0][10]).toBe(53.6);
    expect(inserts[0][11]).toBe(158.4);
  });

  it('0, -1, 800 и без поля — NULL', async () => {
    for (const depth of [0, -1, 800, undefined]) {
      inserts = [];
      await saveEvent(quake({ depth_km: depth, source_id: `x/${String(depth)}` }));
      expect(inserts[0][15], String(depth)).toBeNull();
    }
  });
});

describe('USGS: глубина — третья координата GeoJSON', () => {
  function stubUsgs(depth: number): void {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      features: [{
        id: 'us7000test',
        properties: { mag: 6.2, place: '72 km N of Petropavlovsk-Kamchatsky', time: Date.parse('2026-11-28T10:47:00Z') },
        geometry: { coordinates: [158.4, 53.6, depth] },
      }],
    }))));
  }

  it('189.1 км уходит в событие и в $16', async () => {
    stubUsgs(189.1);
    const r = await ingestUsgs();
    expect(r.events[0].depth_km).toBe(189.1);
    expect(inserts[0][15]).toBe(189.1);
  });

  it.each([0, -2, 900])('глубина %s — не глубина: в событии нет, в записи NULL', async (depth) => {
    stubUsgs(depth);
    const r = await ingestUsgs();
    expect(r.events[0].depth_km).toBeUndefined();
    expect(inserts[0][15]).toBeNull();
  });
});

describe('saveQuakeOnce: глубина того же толчка от второго источника', () => {
  beforeEach(() => {
    sameQuakeRows = [{ external_id: 'usgs/us7000test', lat: 53.6, lng: 158.4, magnitude: 6.1 }];
  });

  it('у нового события есть глубина — один UPDATE с условием в базе, второй записи нет', async () => {
    const out = await saveQuakeOnce(quake({ depth_km: 189.1 }));
    expect(out).toBe('same_quake');
    const ups = depthUpdates();
    expect(ups).toHaveLength(1);
    expect(String(ups[0][0])).toBe(DEPTH_UPDATE);
    expect(ups[0][1]).toEqual([189.1, 'usgs/us7000test']);
    expect(inserts).toHaveLength(0);
  });

  it('глубины у нового события нет — UPDATE не вызывается', async () => {
    for (const depth of [undefined, 0, 900]) {
      queryMock.mockClear();
      expect(await saveQuakeOnce(quake({ depth_km: depth }))).toBe('same_quake');
      expect(depthUpdates(), String(depth)).toHaveLength(0);
    }
  });

  it('сбой UPDATE не меняет исход и пишется в лог', async () => {
    failDepthUpdate = true;
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await saveQuakeOnce(quake({ depth_km: 189.1 }))).toBe('same_quake');
    expect(err.mock.calls.some((c) => String(c[0]).includes('saveQuakeOnce'))).toBe(true);
    err.mockRestore();
  });

  it('нового толчка — обычная запись, UPDATE нет', async () => {
    sameQuakeRows = [];
    expect(await saveQuakeOnce(quake({ depth_km: 189.1 }))).toBe('inserted');
    expect(depthUpdates()).toHaveLength(0);
    expect(inserts[0][15]).toBe(189.1);
  });
});
