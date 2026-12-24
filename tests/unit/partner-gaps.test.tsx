// @vitest-environment jsdom
/** Дыры каталога (#4476): сборка, экран и крон — три исхода, «не измерен» не ноль. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const { query, record } = vi.hoisted(() => ({ query: vi.fn(), record: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query } }));
vi.mock('@/lib/agents/cron-heartbeat', () => ({ recordCronRun: record }));

import { buildGaps, loadCatalogGaps, DEMAND_SQL, SERVICE_SUPPLY_SQL, STAY_SUPPLY_SQL, TOUR_SUPPLY_SQL, type TourSupplyRow } from '@/lib/partners/catalog-gaps';
import PartnerGaps from '@/app/hub/admin/outreach/_PartnerGaps';
import { GET } from '@/app/api/cron/partner-gaps/route';
import { NextRequest } from 'next/server';

const tour = (company: string, activity_type: string, live: boolean | null = true, zone: string | null = null): TourSupplyRow =>
  ({ company, activity_type, zone, live });

/** База сцены: что отвечает каждый запрос; Error — отказ. */
function db(answers: { tours?: unknown[] | Error; demand?: unknown[] | Error }) {
  query.mockImplementation(async (sql: string) => {
    const out = sql === TOUR_SUPPLY_SQL ? answers.tours ?? [] : sql === DEMAND_SQL ? answers.demand ?? []
      : sql === STAY_SUPPLY_SQL ? [] : sql === SERVICE_SUPPLY_SQL ? [{ transfers: 2, car_rental: 1, gear: 0 }] : new Error('чужой запрос');
    if (out instanceof Error) throw out;
    return { rows: out };
  });
}

beforeEach(() => { process.env.CRON_SECRET = 'secret-for-test'; vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); query.mockReset(); record.mockReset(); });

const call = () => GET(new NextRequest('http://x/api/cron/partner-gaps', { headers: { authorization: 'Bearer secret-for-test' } }));

describe('дыры каталога', () => {
  it('сезон не записан — не «сезон кончился»; синоним вида — тот же вид', () => {
    const gaps = buildGaps({ tours: [tour('a', 'jeep', null), tour('b', 'jeep_safari', false)], stays: null, services: null, demand: [] });
    expect(gaps.find((g) => g.key === 'jeep_safari')).toBeUndefined();
    expect(gaps.some((g) => g.shelf === 'stay_zone' || g.shelf === 'service')).toBe(false);
  });

  it('район без туров — дыра; в южной зоне жильё не ждём', () => {
    const gaps = buildGaps({ tours: [tour('a', 'rafting', true, 'avachinsky')], stays: [], services: null, demand: [] });
    expect(gaps.find((g) => g.shelf === 'tour_zone' && g.key === 'commander')?.reason).toBe('none');
    expect(gaps.filter((g) => g.shelf === 'stay_zone').map((g) => g.key).sort()).toEqual(['avachinsky', 'eastern', 'northern', 'western']);
  });

  it('витрина пуста — сбой входа, а не «нет ни одного вида»', async () => {
    db({ tours: [] });
    const r = await loadCatalogGaps();
    expect(r.failures).toEqual(['туры (на витрине нет ни одного)']);
    expect(r.gaps.some((g) => g.shelf === 'tour_type' || g.shelf === 'tour_zone')).toBe(false);
  });

  it('спрос не прочитался — «не прочитан», а не ноль; предложение остаётся', async () => {
    db({ tours: [tour('a', 'rafting')], demand: new Error('нет связи') });
    const r = await loadCatalogGaps();
    expect(r.failures).toEqual(['спрос']);
    expect(r.gaps.find((g) => g.key === 'rafting')?.demand).toEqual({ state: 'failed' });
  });

  it('крон: собрано — мера в журнал; часть не прочитана — partial; туров нет или отказ — 502', async () => {
    db({ tours: [tour('a', 'rafting')] });
    expect((await call()).status).toBe(200);
    expect(record).toHaveBeenLastCalledWith('partner-gaps', expect.any(Number), 'success', expect.objectContaining({ items: 1 }));
    db({ tours: [tour('a', 'rafting')], demand: new Error('x') });
    await call();
    expect(record.mock.lastCall?.[2]).toBe('partial');
    for (const tours of [[], new Error('x')]) {
      db({ tours });
      expect((await call()).status).toBe(502);
      expect(record.mock.lastCall?.[2]).toBe('failed');
    }
    expect((await GET(new NextRequest('http://x/api/cron/partner-gaps'))).status).toBe(401);
  });

  const screenWith = (ok: boolean, data?: unknown) =>
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok, status: ok ? 200 : 500, json: async () => ({ success: ok, data }) })));

  it('экран: строка с «не измерен», сбой не читается как «всего хватает»', async () => {
    db({ tours: [tour('a', 'rafting')] });
    screenWith(true, await loadCatalogGaps());
    render(<PartnerGaps />);
    const line = (await screen.findByText('Сплав')).closest('tr');
    expect(line?.textContent).toContain('Только одна компания');
    expect(line?.textContent).toContain('не измерен');
    cleanup();
    screenWith(false);
    render(<PartnerGaps />);
    expect(await screen.findByText(/Отчёт не загрузился/)).toBeTruthy();
  });
});
