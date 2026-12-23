// @vitest-environment jsdom
/**
 * Закрытие без названия дороги (23.12): стояло первым в мини-приложении и не
 * говорило, где закрыто. Названные идут раньше, под неназванным — пометка.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';

const { querySpy } = vi.hoisted(() => ({ querySpy: vi.fn() }));
vi.mock('@/lib/database', () => ({ query: querySpy }));

import { isUnnamedRoadClosure, namedRoadsFirst, UNNAMED_ROAD_NOTE } from '@/lib/safety/unnamed-road-closure';
import { getCurrentSafetyStatus, formatSafetyStatusForAgent } from '@/lib/safety/current-status';
import { RegionLine } from '@/components/miniapp/app/tourist';

const UNNAMED = 'Движение закрыто в связи с ограниченной видимостью, снежными осадками, сильным ветром и метелью';
const AIRPORT = 'На Камчатке временно закрыт проезд на участке автодороги РКЗ-66 - аэропорт «Крутоберегово»';
const WINTER = 'Временно закрыто движение для легкового транспорта на участке дороги «Анавгай…';
const VOLCANO = 'Вулкан Мутновский: не приближаться';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('isUnnamedRoadClosure', () => {
  it.each([UNNAMED, 'На Камчатке временно закрыто движение из-за метели', 'МЧС России: проезд закрыт'])('не названа: %s', (t) => {
    expect(isUnnamedRoadClosure(t)).toBe(true);
  });
  it.each([
    AIRPORT, WINTER, VOLCANO,
    'Вилючинский перевал: проезд по пропускам, движение ограничено',
    'Закрыт проезд через перевал', 'Движение закрыто с 230-го по 435-й км',
    'Штормовое предупреждение: ветер до 25 м/с', '',
  ])('названа или не о дороге: %s', (t) => {
    expect(isUnnamedRoadClosure(t)).toBe(false);
  });
});

describe('namedRoadsFirst', () => {
  it('меняет местами только дорожные строки одной важности', () => {
    const rows = [
      { title: UNNAMED, severity: 2 }, { title: VOLCANO, severity: 2 },
      { title: AIRPORT, severity: 2 }, { title: WINTER, severity: 1 },
    ];
    expect(namedRoadsFirst(rows).map((r) => r.title)).toEqual([AIRPORT, VOLCANO, UNNAMED, WINTER]);
  });
  it('единственное закрытие, хоть и неназванное, остаётся первым', () => {
    const rows = [{ title: UNNAMED, severity: 2 }, { title: WINTER, severity: 1 }];
    expect(namedRoadsFirst(rows)).toEqual(rows);
  });
});

describe('сводка края', () => {
  it('верхней строкой — закрытие с названием и его источник; неназванное помечено', async () => {
    const feed = [UNNAMED, AIRPORT].map((title, i) => ({
      title, severity: 2, alert_type: 'road_closure', external_id: `x${i}`, source_url: null,
      affected_zones: [`z${i}`], zones: [], created_iso: null, expires_iso: null,
    }));
    querySpy.mockImplementation(async (sql: string) => {
      if (sql.includes('MAX(severity)')) return { rows: [{ max_severity: '2', active_count: '2' }] };
      if (sql.includes('title ~* $1') || sql.includes('DISTINCT ON')) return { rows: feed };
      return { rows: [] };
    });
    const s = (await getCurrentSafetyStatus())!;
    expect(s.topTitle).toBe(AIRPORT);
    expect(s.topZones).toEqual(['z1']);
    expect(s.feedTitles).toEqual([AIRPORT, UNNAMED]);
    expect(formatSafetyStatusForAgent(s).split(UNNAMED_ROAD_NOTE)).toHaveLength(2);
  });
});

describe('строка «Еду сам»', () => {
  const show = async (feedTitles: string[]) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: { hasAlert: true, feedTitles, feedWhen: feedTitles.map(() => null) } }), { status: 200 })));
    const { container } = render(<RegionLine />);
    await waitFor(() => expect(container.querySelector('[data-alert]')).not.toBeNull());
    return container.textContent ?? '';
  };
  it('неназванная дорога — с пометкой', async () => {
    expect(await show([UNNAMED])).toContain(UNNAMED_ROAD_NOTE);
  });
  it('названная — без пометки', async () => {
    expect(await show([AIRPORT])).not.toContain(UNNAMED_ROAD_NOTE);
  });
});

describe('главная: пять строк ленты', () => {
  it('названное закрытие за пределом пяти встаёт раньше неназванного, строк по-прежнему пять', async () => {
    const titles = [UNNAMED, VOLCANO, `${VOLCANO} 2`, `${VOLCANO} 3`, `${VOLCANO} 4`, AIRPORT];
    querySpy.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (!sql.includes('DISTINCT ON (lower(title))')) return { rows: [] };
      return { rows: titles.map((title) => ({ title, description: null, alert_type: 'road_closure', severity: 2, created_at: '2026-12-20T00:00:00Z', expires_at: null, external_id: null, source_url: null, basis_title: null, basis_url: null, basis_origin: null })).slice(0, Number(params?.[1])) };
    });
    const { getHomeV8Data } = await import('@/app/_home/data');
    const { safety } = await getHomeV8Data();
    expect(safety.alerts).toHaveLength(5);
    expect(safety.alerts[0]!.title).toBe(AIRPORT);
    expect(safety.alerts.map((a) => a.title)).not.toContain(UNNAMED);
  });
});
