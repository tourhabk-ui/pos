// @vitest-environment jsdom
/**
 * Какие ИИ-программы возвращаются (#4947): отчёт из суточного итога, слова
 * сводки, экран админки и метка пустого ответа. SQL итога — сцена «итог
 * ИИ-программ» в tests/integration/admin-day-counts.pg.test.ts.
 */
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import { agentClientsWords, buildAgentClients, UNNAMED_AGENT_LABELS, type AgentBridge } from '@/lib/mcp/agent-clients';
import { agentLabel } from '@/lib/a2a/journal';
import { nothingFound } from '@/lib/mcp/nothing-found';
import { filterTourCatalog } from '@/lib/kuzmich/tour-filter';
import { buildKernelDigest, isAgentClientsDay, type KernelDigestData } from '@/lib/agents/kernel-digest';
import { shiftDate } from '@/lib/analytics/kamchatka-day';
import AgentClients, { AgentClientsView } from '@/app/hub/admin/mcp/_AgentClients';

// 1 февраля, полдень по Камчатке: окно — 2–31 января.
const NOW = new Date('2027-02-01T00:00:00Z');
const BRIDGE: AgentBridge = { links: 10, links_opened: 3, links_acted: 1, drafts: 4, drafts_opened: 2, drafts_sent: 1 };
type Row = Parameters<typeof buildAgentClients>[0][number];
const row = (day: string, client: string, tool: string, calls: number, o: Partial<Row> = {}): Row =>
  ({ day, via: 'mcp', client, tool, calls, ok_calls: calls, empty_calls: null, ...o });
const range = (from: string, n: number): string[] => Array.from({ length: n }, (_, i) => shiftDate(from, i));
const FULL = range('2026-12-03', 60);

const ROWS: Row[] = [
  row('2027-01-10', 'claude-ai', 'get_tours', 5, { empty_calls: 2 }),
  row('2027-01-20', 'claude-ai', 'get_weather', 3, { ok_calls: 2 }),
  row('2027-01-20', 'Cursor', 'get_tours', 7),
  row('2027-01-20', 'Cursor', 'safety_status', 1),
  row('2027-01-21', '', 'get_tours', 4, { ok_calls: 1 }),
  row('2027-01-22', 'some-new-verifier', 'get_tours', 100),
  row('2027-01-23', 'A2A-Registry-Smoke', 'get_tours', 100, { via: 'a2a' }),
  row('2027-01-24', 'TravelBot', 'вопрос словами', 2, { via: 'a2a' }),
  row('2026-12-10', 'claude-ai', 'get_tours', 1),
  row('2026-12-11', 'claude-ai', 'get_tours', 1),
];

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('отчёт', () => {
  const r = buildAgentClients(ROWS, FULL, BRIDGE, NOW);

  it('вернулась — программа с двумя разными днями; безымянные отдельно, проверки и реестры не входят', () => {
    expect([r.from, r.to, r.days_counted]).toEqual(['2027-01-02', '2027-01-31', 30]);
    expect([r.named, r.returned]).toEqual([3, 1]);
    expect(r.clients.map((c) => [c.client, c.via, c.days, c.calls, c.ok_calls])).toEqual([
      ['claude-ai', 'mcp', 2, 8, 7], ['Cursor', 'mcp', 1, 8, 8], ['TravelBot', 'a2a', 1, 2, 2],
    ]);
    expect(r.unnamed).toEqual({ calls: 4, ok_calls: 1, days: 1 });
    expect(r.previous).toEqual({ named: 1, returned: 1 });
  });

  it('инструменты: вернувшиеся отдельно от разовых; пустые — только там, где их видно', () => {
    expect(r.tools.find((t) => t.tool === 'get_tours')).toEqual({ tool: 'get_tours', repeat: 5, once: 7, calls: 16, ok_calls: 13, empty: 2, empty_of: 5 });
    expect(r.tools.find((t) => t.tool === 'get_weather')).toMatchObject({ repeat: 3, once: 0, empty: null, empty_of: null });
  });

  it('суток нет в счёте — «не посчитано», и сравнения с прошлым окном нет', () => {
    const part = buildAgentClients(ROWS, range('2027-01-20', 12), BRIDGE, NOW);
    expect(part.days_counted).toBe(12);
    expect(part.previous).toBeNull();
    expect(agentClientsWords(part)[0]).toContain('посчитано суток: 12 из 30');
    expect(agentClientsWords(buildAgentClients([], [], BRIDGE, NOW))).toEqual(['ИИ-агенты: ещё не посчитано']);
    expect(agentClientsWords(null)).toEqual(['ИИ-агенты: не прочитано']);
  });

  it('сводка: программы, что зовут вернувшиеся, что открыл человек', () => {
    expect(agentClientsWords(r)).toEqual([
      'ИИ-агенты за 30 дней: программ с именем 3, из них вернулись 1; за 30 дней до этого — 1 и 1. Вернулась программа, а не человек.',
      'Вернувшиеся чаще всего зовут: get_tours 5, get_weather 3.',
      'Человек открыл ссылок от агентов: 3 из 10; черновиков заявок: открыто 2 из 4, отправлено 1.',
    ]);
  });
});

describe('утренняя сводка ядра', () => {
  const text = (o: Partial<KernelDigestData>) => buildKernelDigest({
    tourists: null, agents: null, kernel: null, denied: [], failing: [], failed_terminal: [], stuck_effects: 0, llm: null, loop: null, read_failures: [], ...o,
  }, NOW).text;

  it('блок идёт по понедельникам; не прочитан — сказано, не понедельник — строк нет', () => {
    expect(isAgentClientsDay(NOW)).toBe(true);                             // понедельник, полдень
    expect(isAgentClientsDay(new Date('2027-02-01T12:30:00Z'))).toBe(false); // по Камчатке уже вторник
    expect(text({ agent_clients: buildAgentClients(ROWS, FULL, BRIDGE, NOW) })).toContain('из них вернулись 1');
    expect(text({ agent_clients: null })).toContain('ИИ-агенты: не прочитано');
    expect(text({})).not.toContain('ИИ-агенты');
  });
});

describe('метки A2A без имени', () => {
  it('всё, чем журнал подписывает безымянного, отчёт именем не считает', () => {
    for (const ua of ['', '???', 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/130.0 Safari/537.36']) {
      expect(UNNAMED_AGENT_LABELS).toContain(agentLabel(ua));
    }
  });
});

describe('пустой ответ инструмента', () => {
  const catalog = 'ТУРЫ:\nID1: Рыбалка на Быстрой | рыбалка | 10000 ₽';
  const opts = { activityLabel: (s: string) => s, entries: new Map() };

  it('каталог «для замены», нет тура, нет места, пустой поиск — пусто', () => {
    expect(nothingFound('get_tours', filterTourCatalog(catalog, 'дайвинг', opts as never))).toBe(true);
    expect(nothingFound('get_tour_details', 'Тур на платформе не найден. По запросу "x" ничего нет.')).toBe(true);
    expect(nothingFound('get_place_info', 'Места нет в справочнике платформы. По запросу "x" ничего нет.')).toBe(true);
    expect(nothingFound('search', '{"results":[]}')).toBe(true);
  });

  it('есть данные — не пусто; у прочих инструментов не судим', () => {
    expect(nothingFound('get_tours', catalog)).toBe(false);
    expect(nothingFound('search', '{"results":[{"id":"tour:1"}]}')).toBe(false);
    expect(nothingFound('search', 'не JSON')).toBe(false);
    expect(nothingFound('get_weather', '')).toBe(false);
    expect(nothingFound('search_gear', 'Снаряжение по заданным условиям не найдено.')).toBe(false);
  });
});

describe('экран', () => {
  it('говорит, что вернулась программа, и отличает «не различаем» от нуля', () => {
    render(<AgentClientsView report={buildAgentClients(ROWS, FULL, BRIDGE, NOW)} />);
    expect(screen.getByText(/из них вернулись в другой день: 1/)).toBeTruthy();
    expect(screen.getByText(/Вернулась программа, а не человек/)).toBeTruthy();
    const tools = within(screen.getByRole('table', { name: 'Что зовут ИИ-программы' }));
    expect(within(tools.getByText('get_tours').closest('tr')!).getByText('2 из 5')).toBeTruthy();
    expect(within(tools.getByText('get_weather').closest('tr')!).getByText('не различаем')).toBeTruthy();
    expect(screen.getByText(/сколько это программ, неизвестно/)).toBeTruthy();
  });

  it('ничего не посчитано — слова, а не нули', () => {
    render(<AgentClientsView report={buildAgentClients([], [], BRIDGE, NOW)} />);
    expect(screen.getByText(/Ещё не посчитано/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('отчёт не ответил — «не загрузился», а не «программ не было»', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })));
    render(<AgentClients />);
    expect((await screen.findByRole('alert')).textContent).toContain('не загрузился');
  });
});
