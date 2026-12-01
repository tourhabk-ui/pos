// @vitest-environment node
/**
 * «Пульс Ведара» (30.11, решение владельца «чтоб Ведар жил сам и развивался»):
 * семь сигналов «что сломано / чего нет» в «AI и автоматизации», только чтение.
 *
 * Сторож держит: ровно 7 строк с метаданными задания; колонки времени
 * источников; ноль ≠ «нет данных»; перепись без входа — «нет данных» с
 * `no_rows`; отказ или ошибка разбора одного источника — «нет данных» только у
 * него; транзакция READ ONLY и таймаут до запросов; только агрегаты, никакой
 * записи, никаких текстов и ПД в ответе; бесплодные агенты; кэш 10 минут и
 * fresh не чаще минуты; роут только админу, без текста ошибок БД; клиент не
 * тянет базу в бандл; порядок строк; блок рисует «Пульс недоступен».
 *
 * Поведение судится вызовом с подменённым клиентом пула и рендером блока.
 * Текст SQL и импорты читаются только там, где предмет проверки — сам текст
 * запроса и импорты (п. 7 и 11 задания).
 */
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

type QueryImpl = (sql: string, params?: unknown[]) => Promise<{ rows: unknown }>;
let queryImpl: QueryImpl = async () => ({ rows: [] });
const clientQuery = vi.fn((sql: string, params?: unknown[]) => queryImpl(sql, params));
const release = vi.fn();
const connect = vi.fn(async () => ({ query: clientQuery, release }));
const poolQuery = vi.fn();
vi.mock('@/lib/db-pool', () => ({
  pool: { connect: () => connect(), query: (...a: unknown[]) => poolQuery(...a) },
}));

const requireAdmin = vi.fn();
vi.mock('@/lib/auth/middleware', () => ({
  requireAdmin: (...a: unknown[]) => requireAdmin(...a),
}));

import { NextRequest, NextResponse } from 'next/server';
import { CRON_REGISTRY } from '@/lib/agents/cron-registry';
import { SKIP_REASON_LABELS } from '@/lib/agents/scout-skip-reasons';
import { PARK_STATUS_FRESH_HOURS } from '@/lib/parks/park-route-status';
import { TOUR_SEASON_CENSUS_SQL, buildSeasonCensus, type SeasonCensusRow } from '@/lib/tours/season-census';
import {
  CLIENT_ERRORS_SQL,
  FRUITLESS_HISTORY_PER_AGENT,
  FRUITLESS_SQL,
  KUZMICH_SQL,
  PARK_STATUS_SQL,
  PARTNER_SITES_SQL,
  PULSE_PARSERS,
  PULSE_SOURCES,
  PULSE_STATEMENT_TIMEOUT_MS,
  TRAFFIC_SQL,
  changeOf,
  formatPct,
  formatPulseValue,
  pulseUrl,
  pulseViewOf,
  registryAgentIds,
  sortPulseSignals,
  type PulseKey,
  type PulseSignal,
  type PulseValue,
} from '@/lib/agents/pulse/pulse';
import {
  PULSE_CACHE_TTL_MS,
  PULSE_FRESH_MIN_MS,
  readVedarPulse,
  readVedarPulseCached,
  resetVedarPulseCache,
} from '@/lib/agents/pulse/pulse-read';
import PulseSection, { PulseBlock } from '@/app/hub/admin/volcano/_PulseSection';
import AgentsClient from '@/app/hub/admin/volcano/_AgentsClient';

const SRC = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');
const pgError = (code: string) => Object.assign(new Error(`pg ${code}: подробность сервера`), { code });

/** 30.11.2026 00:00 UTC = 30.11 12:00 по Камчатке: сегодня по Камчатке — 2026-11-30. */
const NOW = Date.parse('2026-11-30T00:00:00Z');

const KEYS: PulseKey[] = ['kuzmich', 'client_errors', 'partner_sites', 'park_status', 'tour_seasons', 'traffic', 'fruitless_agents'];

const SQL_BY_KEY: Record<Exclude<PulseKey, 'tour_seasons'>, string> = {
  kuzmich: KUZMICH_SQL,
  client_errors: CLIENT_ERRORS_SQL,
  partner_sites: PARTNER_SITES_SQL,
  park_status: PARK_STATUS_SQL,
  traffic: TRAFFIC_SQL,
  fruitless_agents: FRUITLESS_SQL,
};

// Синтетические туры: «Тур A» с календарём, «Тур B» без сезона, «Тур C» с
// прошедшим сезоном, «Тур D» с сезоном следующего лета. Заявку на любую дату
// принимают B и C.
const tour = (over: Partial<SeasonCensusRow>): SeasonCensusRow => ({
  id: '1', title: 'Тур A', activity_type: 'hiking', partner_name: 'Компания B',
  season_start: null, season_end: null, duration_type: 'single_day', multi_day_count: null, duration_hours: 8,
  keeps_schedule: false, ...over,
});
const CENSUS_ROWS: SeasonCensusRow[] = [
  tour({ id: '1', title: 'Тур A', keeps_schedule: true }),
  tour({ id: '2', title: 'Тур B' }),
  tour({ id: '3', title: 'Тур C', season_start: '2026-06-01', season_end: '2026-09-30' }),
  tour({ id: '4', title: 'Тур D', season_start: '2027-06-01', season_end: '2027-09-30' }),
];

// Два агента реестра: у первого три `partial` подряд, у второго серия
// кончается успехом (самый свежий прогон — success).
const AGENTS = CRON_REGISTRY.filter((e) => e.agentId !== null);
const STUCK = AGENTS[0];
const RECOVERED = AGENTS[1];
const at = (h: number) => `2026-11-${String(29 - Math.floor(h / 24)).padStart(2, '0')} ${String(23 - (h % 24)).padStart(2, '0')}:00:00+00`;
const HISTORY = [
  { agent_id: STUCK.agentId, status: 'partial', ended_at: at(0), skip_reason: 'no_rss_items' },
  { agent_id: STUCK.agentId, status: 'partial', ended_at: at(1), skip_reason: 'no_rss_items' },
  { agent_id: STUCK.agentId, status: 'partial', ended_at: at(2), skip_reason: null },
  { agent_id: STUCK.agentId, status: 'success', ended_at: at(30), skip_reason: null },
  { agent_id: RECOVERED.agentId, status: 'success', ended_at: at(0), skip_reason: null },
  { agent_id: RECOVERED.agentId, status: 'partial', ended_at: at(1), skip_reason: 'no_rss_items' },
  { agent_id: RECOVERED.agentId, status: 'partial', ended_at: at(2), skip_reason: 'no_rss_items' },
  { agent_id: RECOVERED.agentId, status: 'partial', ended_at: at(3), skip_reason: 'no_rss_items' },
];

const ROWS: Record<Exclude<PulseKey, 'tour_seasons'>, unknown[]> = {
  kuzmich: [{ outcomes_7: 40, refusals_7: 3, ungrounded_7: 5, low_7: 6, refusals_prev: 2, ungrounded_prev: 2 }],
  client_errors: [{ events_7: 31, fingerprints_7: 9, new_fingerprints_7: 4 }],
  partner_sites: [{ changed: 2, gone: 1, failing: 3 }],
  park_status: [{ variants_total: 40, unchecked: 7, closed_fresh: 12 }],
  traffic: [{ views_7: '112', views_prev: '100' }],
  fruitless_agents: HISTORY,
};

type Override = Partial<Record<PulseKey, () => Promise<{ rows: unknown }>>>;

/** Подменённый Postgres: каждый запрос пульса — свой ответ; служебные команды проходят. */
function fakeDb(over: Override = {}) {
  queryImpl = async (sql: string) => {
    for (const [key, text] of Object.entries(SQL_BY_KEY) as Array<[keyof typeof SQL_BY_KEY, string]>) {
      if (sql === text) return over[key] ? over[key]!() : { rows: ROWS[key] };
    }
    if (sql === TOUR_SEASON_CENSUS_SQL) return over.tour_seasons ? over.tour_seasons() : { rows: CENSUS_ROWS };
    return { rows: [] };
  };
}

const sqlCalls = () => clientQuery.mock.calls.map((c) => String(c[0]));
const byKey = (signals: PulseSignal[]) => Object.fromEntries(signals.map((s) => [s.key, s])) as Record<PulseKey, PulseSignal>;

beforeEach(() => {
  clientQuery.mockClear();
  release.mockClear();
  connect.mockClear();
  poolQuery.mockReset();
  queryImpl = async () => ({ rows: [] });
  fakeDb();
  resetVedarPulseCache();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

// ── 1. Все источники прочитаны ────────────────────────────────────────────

describe('все источники прочитаны', () => {
  it('ровно 7 сигналов с ключами задания, числа из строк, writer_agent по таблице', async () => {
    const r = await readVedarPulse(NOW);
    expect(r.signals.map((s) => s.key).sort()).toEqual([...KEYS].sort());
    expect(r.unavailable).toEqual([]);
    const s = byKey(r.signals);

    expect(s.kuzmich.value).toEqual({
      primary: 8,
      parts: [
        { label: 'исходов', value: 40 }, { label: 'отказов', value: 3 },
        { label: 'без опоры', value: 5 }, { label: 'оценка ниже 6', value: 6 },
      ],
      change: { prev: 4, pct: 100 },
    });
    expect(s.client_errors.value).toEqual({
      primary: 4, parts: [{ label: 'событий', value: 31 }, { label: 'разных отпечатков', value: 9 }],
    });
    expect(s.partner_sites.value?.primary).toBe(6);
    expect(s.partner_sites.value?.parts.map((p) => p.value)).toEqual([2, 1, 3]);
    expect(s.park_status.value).toEqual({
      primary: 7, parts: [{ label: 'вариантов всего', value: 40 }, { label: 'закрыт среди свежих', value: 12 }],
    });
    // Перепись сезонов — та же, что у переписи-крона, на тех же строках.
    const census = buildSeasonCensus(CENSUS_ROWS, '2026-11-30');
    expect(census.accepts_any_date_total).toBe(2);
    expect(s.tour_seasons.value).toEqual({ primary: 2, parts: [{ label: 'туров на витрине', value: 4 }] });
    expect(s.traffic.value).toEqual({ primary: 112, parts: [], change: { prev: 100, pct: 12 } });
    expect(s.fruitless_agents.value?.primary).toBe(1);

    expect(Object.fromEntries(r.signals.map((x) => [x.key, x.writer_agent]))).toEqual({
      kuzmich: null, client_errors: null, partner_sites: 'partner-site-watch', park_status: 'park-route-status',
      tour_seasons: null, traffic: null, fruitless_agents: null,
    });
    expect(Object.fromEntries(r.signals.map((x) => [x.key, x.source_table]))).toEqual({
      kuzmich: 'agent_knowledge', client_errors: 'client_errors', partner_sites: 'partner_page_snapshots',
      park_status: 'park_approved_routes', tour_seasons: 'operator_tours', traffic: 'page_views',
      fruitless_agents: 'agent_run_history',
    });
    expect(s.park_status.window).toBe(`сейчас (свежесть ${PARK_STATUS_FRESH_HOURS} ч)`);
    expect(s.fruitless_agents.window).toBe('последние 24 прогона каждого агента');
  });

  it('колонки времени: checked_at у сайтов партнёров, ended_at у истории, created_at у 1, 2 и 6', () => {
    expect(PARTNER_SITES_SQL).toMatch(/\bchecked_at\b/);
    expect(PARTNER_SITES_SQL).not.toMatch(/\bcreated_at\b/);
    expect(FRUITLESS_SQL).toMatch(/\bended_at\b/);
    for (const sql of [KUZMICH_SQL, CLIENT_ERRORS_SQL, TRAFFIC_SQL]) {
      expect(sql).toMatch(/\bcreated_at\b/);
      expect(sql).not.toMatch(/\boccurred_at\b/);
    }
  });

  it('параметры: порог свежести парков и ключи реестра с лимитом 24 — вторым аргументом', async () => {
    await readVedarPulse(NOW);
    const park = clientQuery.mock.calls.find((c) => c[0] === PARK_STATUS_SQL);
    expect(park?.[1]).toEqual([PARK_STATUS_FRESH_HOURS]);
    const hist = clientQuery.mock.calls.find((c) => c[0] === FRUITLESS_SQL);
    expect(hist?.[1]).toEqual([registryAgentIds(), FRUITLESS_HISTORY_PER_AGENT]);
    expect(FRUITLESS_HISTORY_PER_AGENT).toBe(24);
    expect(registryAgentIds()).not.toContain(null);
    // Каждый запрос пульса — с массивом значений, даже пустым.
    for (const [sql, params] of clientQuery.mock.calls) {
      if (Object.values(SQL_BY_KEY).includes(String(sql)) || sql === TOUR_SEASON_CENSUS_SQL) {
        expect(Array.isArray(params), String(sql).slice(0, 40)).toBe(true);
      }
    }
  });
});

// ── 2–3. Отказ одного источника ───────────────────────────────────────────

describe('отказ одного источника — «нет данных» только у него', () => {
  for (const code of ['42P01', '57014']) {
    it(`${code}: value null и запись в unavailable, у остальных числа, транзакция продолжается`, async () => {
      fakeDb({ client_errors: async () => { throw pgError(code); } });
      const r = await readVedarPulse(NOW);
      const s = byKey(r.signals);
      expect(s.client_errors.value).toBeNull();
      expect(r.unavailable).toEqual([{ source: 'client_errors', code }]);
      for (const k of KEYS.filter((x) => x !== 'client_errors')) expect(s[k].value, k).not.toBeNull();

      const calls = sqlCalls();
      const failedAt = calls.indexOf(CLIENT_ERRORS_SQL);
      expect(calls[failedAt + 1]).toBe('ROLLBACK TO SAVEPOINT vedar_pulse_source');
      expect(calls.slice(failedAt + 2)).toContain(PARTNER_SITES_SQL);
      expect(calls.at(-1)).toBe('COMMIT');
      expect(release).toHaveBeenCalledWith(undefined);
      // Текст ошибки сервера никуда не уходит — только код.
      expect(JSON.stringify(r)).not.toMatch(/подробность сервера/);
    });
  }
});

// ── 4. Ноль и «нет данных» ────────────────────────────────────────────────

describe('ноль и «нет данных» различаются', () => {
  it('источник вернул 0 — главное число 0 и «0»; не прочитан — «нет данных»', async () => {
    fakeDb({
      client_errors: async () => ({ rows: [{ events_7: 0, fingerprints_7: 0, new_fingerprints_7: 0 }] }),
      partner_sites: async () => { throw pgError('42P01'); },
    });
    const s = byKey((await readVedarPulse(NOW)).signals);
    expect(s.client_errors.value?.primary).toBe(0);
    expect(formatPulseValue(s.client_errors.value)).toBe('0');
    expect(s.partner_sites.value).toBeNull();
    expect(formatPulseValue(s.partner_sites.value)).toBe('нет данных');
  });

  it('туров на витрине нет — «нет данных» и no_rows, не «0»', async () => {
    fakeDb({ tour_seasons: async () => ({ rows: [] }) });
    const r = await readVedarPulse(NOW);
    expect(byKey(r.signals).tour_seasons.value).toBeNull();
    expect(r.unavailable).toEqual([{ source: 'tour_seasons', code: 'no_rows' }]);
    expect(formatPulseValue(byKey(r.signals).tour_seasons.value)).toBe('нет данных');
  });

  it('вариантов маршрутов парков нет — no_rows; строка со статусом без времени чтения — «не проверено» по формуле', async () => {
    fakeDb({ park_status: async () => ({ rows: [{ variants_total: 0, unchecked: 0, closed_fresh: 0 }] }) });
    const r = await readVedarPulse(NOW);
    expect(byKey(r.signals).park_status.value).toBeNull();
    expect(r.unavailable).toEqual([{ source: 'park_status', code: 'no_rows' }]);
    expect(PARK_STATUS_SQL).toMatch(/status IS NULL\s+OR status_read_at IS NULL\s+OR status_read_at < NOW\(\) - make_interval\(hours => \$1::int\)/);
  });

  it('истории прогонов нет — no_rows, а не «все доводят дело»', async () => {
    fakeDb({ fruitless_agents: async () => ({ rows: [] }) });
    const r = await readVedarPulse(NOW);
    expect(byKey(r.signals).fruitless_agents.value).toBeNull();
    expect(r.unavailable).toEqual([{ source: 'fruitless_agents', code: 'no_rows' }]);
  });

  it('строка не разобралась — compute_error только у этого источника, не исключение', async () => {
    fakeDb({
      kuzmich: async () => ({ rows: [{ outcomes_7: 'много', refusals_7: 1, ungrounded_7: 1, low_7: 0, refusals_prev: 0, ungrounded_prev: 0 }] }),
      tour_seasons: async () => ({ rows: null }),
      fruitless_agents: async () => ({ rows: [{ agent_id: STUCK.agentId, status: 'partial', ended_at: 'вчера' }] }),
    });
    const r = await readVedarPulse(NOW);
    const s = byKey(r.signals);
    expect(r.unavailable).toEqual([
      { source: 'kuzmich', code: 'compute_error' },
      { source: 'tour_seasons', code: 'compute_error' },
      { source: 'fruitless_agents', code: 'compute_error' },
    ]);
    for (const k of ['client_errors', 'partner_sites', 'park_status', 'traffic'] as const) expect(s[k].value, k).not.toBeNull();
  });

  it('агрегат вернул не одну строку — compute_error', () => {
    expect(() => PULSE_PARSERS.traffic([], NOW)).toThrow();
    expect(() => PULSE_PARSERS.traffic([{ views_7: 1, views_prev: 1 }, { views_7: 1, views_prev: 1 }], NOW)).toThrow();
    expect(() => PULSE_PARSERS.partner_sites([{ changed: -1, gone: 0, failing: 0 }], NOW)).toThrow();
    expect(() => PULSE_PARSERS.partner_sites([{ changed: 1.5, gone: 0, failing: 0 }], NOW)).toThrow();
  });
});

// ── 5. Проценты ───────────────────────────────────────────────────────────

describe('проценты', () => {
  it('прошлое окно пусто — pct null и «не с чем сравнить»', () => {
    expect(changeOf(5, 0)).toEqual({ prev: 0, pct: null });
    expect(formatPct(null)).toBe('не с чем сравнить');
  });

  it('100 → 50: «−50 %», 100 → 112: «+12 %», округление до целого, ноль без знака', () => {
    expect(changeOf(50, 100)).toEqual({ prev: 100, pct: -50 });
    expect(formatPct(-50)).toBe('−50 %');
    expect(changeOf(112, 100).pct).toBe(12);
    expect(formatPct(12)).toBe('+12 %');
    expect(changeOf(4, 3).pct).toBe(33);
    expect(changeOf(2, 3).pct).toBe(-33);
    expect(changeOf(100, 100).pct).toBe(0);
    expect(formatPct(changeOf(199, 200).pct)).toBe('0 %');
    expect(formatPct(0)).toBe('0 %');
  });
});

// ── 6. Транзакция ─────────────────────────────────────────────────────────

describe('транзакция', () => {
  it('BEGIN READ ONLY и SET LOCAL statement_timeout — до запросов источников; COMMIT и release', async () => {
    await readVedarPulse(NOW);
    const calls = sqlCalls();
    expect(calls[0]).toBe('BEGIN READ ONLY');
    expect(calls[1]).toBe(`SET LOCAL statement_timeout = ${PULSE_STATEMENT_TIMEOUT_MS}`);
    expect(PULSE_STATEMENT_TIMEOUT_MS).toBe(3_000);
    const firstSource = calls.findIndex((c) => Object.values(SQL_BY_KEY).includes(c) || c === TOUR_SEASON_CENSUS_SQL);
    expect(firstSource).toBeGreaterThan(1);
    expect(calls.filter((c) => c === 'SAVEPOINT vedar_pulse_source')).toHaveLength(7);
    expect(calls.at(-1)).toBe('COMMIT');
    expect(release).toHaveBeenCalledTimes(1);
    expect(poolQuery).not.toHaveBeenCalled();
  });

  it('соединение умерло (точка сохранения не откатилась) — исключение, ROLLBACK, клиент не в пул', async () => {
    queryImpl = async (sql: string) => {
      if (sql === KUZMICH_SQL) throw pgError('08006');
      if (sql.startsWith('ROLLBACK TO SAVEPOINT')) throw pgError('08006');
      return { rows: [] };
    };
    await expect(readVedarPulse(NOW)).rejects.toMatchObject({ code: '08006' });
    expect(sqlCalls()).toContain('ROLLBACK');
    expect(release.mock.calls[0][0]).toBeInstanceOf(Error);
  });
});

// ── 7. Только агрегаты, никакой записи ────────────────────────────────────

/** Внешний список SELECT: от первого SELECT до FROM нулевой глубины скобок. */
function outerSelectList(sql: string): string {
  const start = sql.search(/\bSELECT\b/i) + 'SELECT'.length;
  let depth = 0;
  for (let i = start; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (depth === 0 && /^\bFROM\b/i.test(sql.slice(i, i + 5)) && /\W/.test(sql[i - 1] ?? ' ')) return sql.slice(start, i);
  }
  throw new Error('FROM нулевой глубины не найден');
}

function splitTopLevel(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of list) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Убирает вызов с балансом скобок, начиная с открывающей скобки. */
function skipParens(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '(') depth++;
    if (s[i] === ')') { depth--; if (depth === 0) return i + 1; }
  }
  throw new Error('скобки не сбалансированы');
}

/** Выражение — только COUNT(...)/SUM(...) с FILTER (...), ::int и суммой агрегатов. */
function aggregateOnly(expr: string): boolean {
  let s = expr;
  for (;;) {
    const m = /\b(COUNT|SUM)\s*\(/i.exec(s);
    if (!m) break;
    let end = skipParens(s, m.index + m[0].length - 1);
    const filter = /^\s*FILTER\s*\(/i.exec(s.slice(end));
    if (filter) end = skipParens(s, end + filter[0].length - 1);
    s = s.slice(0, m.index) + ' AGG ' + s.slice(end);
  }
  s = s.replace(/::int\b/gi, ' ');
  return /\bAGG\b/.test(s) && /^[\sAG()+]*$/.test(s);
}

function aliasesOf(sql: string): string[] {
  return splitTopLevel(outerSelectList(sql)).map((item) => {
    const m = /\bAS\s+([a-z_0-9]+)\s*$/i.exec(item);
    if (!m) throw new Error(`без алиаса: ${item}`);
    return m[1];
  });
}

/** Ключи, которые парсер читает из строки: прокси записывает обращения. */
function keysReadBy(key: Exclude<PulseKey, 'tour_seasons' | 'fruitless_agents'>): string[] {
  const seen = new Set<string>();
  const row = new Proxy({}, {
    get: (_t, prop) => { if (typeof prop === 'string') seen.add(prop); return 1; },
  });
  PULSE_PARSERS[key]([row], NOW);
  return [...seen];
}

/** Списки вложенных SELECT (внутри скобок). */
function nestedSelectLists(sql: string): string[] {
  const out: string[] = [];
  const re = /\(\s*SELECT\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql))) {
    const open = m.index;
    const inner = sql.slice(open + 1, skipParens(sql, open) - 1);
    out.push(outerSelectList(inner));
  }
  return out;
}

const AGG_KEYS = ['kuzmich', 'client_errors', 'partner_sites', 'park_status', 'traffic'] as const;
const FORBIDDEN_COLUMNS = /\b(title|message|stack|path|url|text|diff|visitor_hash|ip_hash|failure|compiled_truth|error_msg)\b/i;

describe('SQL: только агрегаты, никакой записи и текстов', () => {
  it('CTE нет ни в одном SQL пульса', () => {
    for (const sql of Object.values(SQL_BY_KEY)) expect(sql).not.toMatch(/^\s*WITH\b|\bWITH\s+\w+\s+AS\s*\(/i);
  });

  it('внешний SELECT источников 1, 2, 3, 4, 6 — только агрегаты с алиасами; алиасы — ровно то, что читает парсер', () => {
    for (const key of AGG_KEYS) {
      const items = splitTopLevel(outerSelectList(SQL_BY_KEY[key]));
      for (const item of items) {
        const expr = item.replace(/\bAS\s+[a-z_0-9]+\s*$/i, '');
        expect(aggregateOnly(expr), `${key}: ${item}`).toBe(true);
      }
      expect(aliasesOf(SQL_BY_KEY[key]).sort(), key).toEqual(keysReadBy(key).sort());
    }
  });

  it('самопроверка разбора: голая колонка и подзапрос в выборке — не агрегат', () => {
    expect(aggregateOnly('COUNT(*) FILTER (WHERE x > 1)::int')).toBe(true);
    expect(aggregateOnly('(COUNT(*) + COUNT(DISTINCT y))::int')).toBe(true);
    expect(aggregateOnly('url')).toBe(false);
    expect(aggregateOnly('COUNT(*) + title')).toBe(false);
    expect(aggregateOnly('MAX(created_at)')).toBe(false);
    expect(aliasesOf('SELECT COUNT(*)::int AS a, SUM(x) AS b FROM t')).toEqual(['a', 'b']);
  });

  it('во вложенных SELECT источников 1–4 и 6 нет текстовых и персональных колонок', () => {
    for (const key of AGG_KEYS) {
      for (const list of nestedSelectLists(SQL_BY_KEY[key])) {
        expect(list, key).not.toMatch(FORBIDDEN_COLUMNS);
      }
    }
    // Самопроверка: вложенный выбор заголовка был бы пойман.
    expect(nestedSelectLists('SELECT COUNT(*) FROM (SELECT title FROM t) x')[0]).toMatch(FORBIDDEN_COLUMNS);
  });

  it('новые отпечатки: фильтр людей общий для обоих окон, прошлое окно — 23 дня до последних 7', () => {
    // Отпечаток, раньше встреченный только у себя или у бота, — новый: фильтр
    // стоит и в окне 7 дней, и внутри NOT EXISTS по прошлому окну.
    const notExists = CLIENT_ERRORS_SQL.indexOf('NOT EXISTS (');
    expect(notExists).toBeGreaterThan(0);
    const open = notExists + 'NOT EXISTS '.length;
    const sub = CLIENT_ERRORS_SQL.slice(open, skipParens(CLIENT_ERRORS_SQL, open));
    // Без псевдонима внутри NOT EXISTS флаги относятся к `prev` (ближайший FROM).
    expect(sub).toMatch(/FROM client_errors prev[\s\S]*\bis_bot = FALSE AND is_self = FALSE/);
    expect(sub).toMatch(/prev\.created_at > NOW\(\) - INTERVAL '30 days'/);
    expect(sub).toMatch(/prev\.created_at <= NOW\(\) - INTERVAL '7 days'/);
    const outer = CLIENT_ERRORS_SQL.slice(skipParens(CLIENT_ERRORS_SQL, open));
    expect(outer).toMatch(/WHERE is_bot = FALSE AND is_self = FALSE/);
    expect(outer).toMatch(/ce\.created_at > NOW\(\) - INTERVAL '7 days'/);
  });

  it('Кузьмич: отбор как в BASE, балл — только внутри FILTER', () => {
    expect(KUZMICH_SQL).toMatch(/type = 'outcome' AND agent_id = 'kuzmich'/);
    const score = "substring(title from 'Оценка ответа: ([0-9]+)/10')::int";
    const at = KUZMICH_SQL.indexOf(score);
    expect(at).toBeGreaterThan(0);
    const filterOpen = KUZMICH_SQL.lastIndexOf('FILTER (', at);
    expect(filterOpen).toBeGreaterThan(0);
    expect(skipParens(KUZMICH_SQL, filterOpen + 'FILTER '.length)).toBeGreaterThan(at + score.length);
    // Сам заголовок не выбирается: в выборке его нет вне substring.
    expect(KUZMICH_SQL.replace(score, '')).not.toMatch(/\btitle\b/);
  });

  it('история прогонов: только agent_id, status, ended_at, skip_reason; без detail и empty_reasons', () => {
    const items = splitTopLevel(outerSelectList(FRUITLESS_SQL)).map((i) => i.replace(/^h\./, '').replace(/^.*\bAS\s+/i, ''));
    expect(items).toEqual(['agent_id', 'status', 'ended_at', 'skip_reason']);
    expect(FRUITLESS_SQL).not.toMatch(/\bdetail\b|empty_reasons|SELECT\s+\*/i);
  });

  it('ни один SQL пульса, включая перепись сезонов, ничего не пишет', () => {
    for (const sql of [...Object.values(SQL_BY_KEY), TOUR_SEASON_CENSUS_SQL]) {
      expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE)\b/i);
    }
  });

  it('в ответе нет туров, названий и ПД: только разрешённые строковые поля', async () => {
    requireAdmin.mockResolvedValue({ userId: 'admin-1', role: 'admin' } as never);
    const { GET } = await import('@/app/api/admin/agents/pulse/route');
    const json = await (await GET(new NextRequest('http://x/api/admin/agents/pulse'))).json() as {
      signals: PulseSignal[];
    };
    const FORBIDDEN_KEYS = new Set(['title', 'partner', 'partner_name', 'accepts_any_date', 'duration_label_changed', 'url', 'text', 'detail']);
    const strings: string[] = [];
    const walk = (v: unknown, path: string) => {
      if (Array.isArray(v)) { v.forEach((x) => walk(x, `${path}[]`)); return; }
      if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) {
          expect(FORBIDDEN_KEYS.has(k), `${path}.${k}`).toBe(false);
          walk(x, `${path}.${k}`);
        }
        return;
      }
      if (typeof v === 'string') strings.push(path);
    };
    const tourSignal = json.signals.find((s) => s.key === 'tour_seasons')!;
    walk(tourSignal, 's');
    expect([...new Set(strings)].sort()).toEqual(['s.key', 's.label', 's.source_table', 's.value.parts[].label', 's.window']);
    expect(tourSignal.writer_agent).toBeNull();
    expect(JSON.stringify(json)).not.toMatch(/Тур [ABCD]|Компания B/);

    strings.length = 0;
    walk(json.signals.find((s) => s.key === 'fruitless_agents'), 's');
    expect([...new Set(strings)].sort()).toEqual(['s.key', 's.label', 's.source_table', 's.value.keys[].key', 's.value.keys[].reason', 's.window']);

    strings.length = 0;
    for (const s of json.signals) walk(s, 's');
    const ALLOWED = ['s.key', 's.label', 's.window', 's.source_table', 's.writer_agent', 's.value.parts[].label', 's.value.keys[].key', 's.value.keys[].reason'];
    expect([...new Set(strings)].filter((p) => !ALLOWED.includes(p))).toEqual([]);
  });
});

// ── 8. Бесплодные агенты ──────────────────────────────────────────────────

describe('агенты, которые идут и не доводят дело', () => {
  it('три partial подряд — ключ реестра с подписью причины; серия, кончившаяся успехом, — нет', async () => {
    const v = byKey((await readVedarPulse(NOW)).signals).fruitless_agents.value as PulseValue;
    expect(v.keys).toEqual([{ key: STUCK.key, reason: SKIP_REASON_LABELS.no_rss_items }]);
    expect(v.keys?.map((k) => k.key)).not.toContain(RECOVERED.key);
    expect(v.primary).toBe(1);
  });

  it('причина без подписи — сам код; не записана — «причина не записана»', () => {
    const run = (reason: string | null) => PULSE_PARSERS.fruitless_agents([0, 1, 2].map((i) => ({
      agent_id: STUCK.agentId, status: 'partial', ended_at: at(i), skip_reason: reason,
    })), NOW) as PulseValue;
    expect(run('kod_bez_podpisi').keys).toEqual([{ key: STUCK.key, reason: 'kod_bez_podpisi' }]);
    expect(run(null).keys).toEqual([{ key: STUCK.key, reason: 'причина не записана' }]);
  });
});

// ── 9. Роут ───────────────────────────────────────────────────────────────

describe('GET /api/admin/agents/pulse', () => {
  const call = async (qs = '') => {
    const { GET } = await import('@/app/api/admin/agents/pulse/route');
    return GET(new NextRequest(`http://x/api/admin/agents/pulse${qs}`));
  };

  beforeEach(() => { requireAdmin.mockReset(); });

  it('не админ — ответ requireAdmin, к пулу ни одного запроса', async () => {
    requireAdmin.mockResolvedValue(NextResponse.json({ error: 'forbidden' }, { status: 403 }));
    const res = await call();
    expect(res.status).toBe(403);
    expect(connect).not.toHaveBeenCalled();
    expect(poolQuery).not.toHaveBeenCalled();
  });

  it('админ: 200, семь отсортированных строк, время замера одно', async () => {
    requireAdmin.mockResolvedValue({ userId: 'admin-1', role: 'admin' } as never);
    const res = await call();
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.cached).toBe(false);
    expect(json.signals).toHaveLength(7);
    expect(typeof json.measured_at).toBe('string');
    expect(json.signals).toEqual(sortPulseSignals(json.signals));
  });

  it('соединение не открылось — 500 с кодом, без текста ошибки', async () => {
    requireAdmin.mockResolvedValue({ userId: 'admin-1', role: 'admin' } as never);
    connect.mockRejectedValueOnce(Object.assign(new Error('password authentication failed for user x'), { code: '28P01' }));
    const res = await call('?fresh=1');
    const json = await res.json();
    expect(res.status).toBe(500);
    expect(json).toMatchObject({ success: false, code: '28P01' });
    expect(json.signals).toBeUndefined();
    expect(JSON.stringify(json)).not.toMatch(/password|authentication/);
  });

  it('все семь источников отказали по отдельности — 200, семь «нет данных», семь записей', async () => {
    requireAdmin.mockResolvedValue({ userId: 'admin-1', role: 'admin' } as never);
    const fail = async () => { throw pgError('57014'); };
    fakeDb({
      kuzmich: fail, client_errors: fail, partner_sites: fail, park_status: fail,
      tour_seasons: fail, traffic: fail, fruitless_agents: fail,
    });
    const res = await call();
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.signals.every((s: PulseSignal) => s.value === null)).toBe(true);
    expect(json.unavailable).toHaveLength(7);
    expect(pulseViewOf(200, json).kind).toBe('down');
  });
});

// ── 10. Кэш ───────────────────────────────────────────────────────────────

describe('кэш', () => {
  it('10 минут без запросов; fresh раньше минуты — кэш, позже — заново', async () => {
    expect(PULSE_CACHE_TTL_MS).toBe(600_000);
    expect(PULSE_FRESH_MIN_MS).toBe(60_000);
    const t0 = NOW;
    expect((await readVedarPulseCached({ now: t0 })).cached).toBe(false);
    const after = clientQuery.mock.calls.length;
    expect((await readVedarPulseCached({ now: t0 + 9 * 60_000 })).cached).toBe(true);
    expect((await readVedarPulseCached({ now: t0 + 30_000, fresh: true })).cached).toBe(true);
    expect(clientQuery.mock.calls.length).toBe(after);
    expect((await readVedarPulseCached({ now: t0 + 61_000, fresh: true })).cached).toBe(false);
    expect(clientQuery.mock.calls.length).toBeGreaterThan(after);
    resetVedarPulseCache();
    clientQuery.mockClear();
    await readVedarPulseCached({ now: t0 });
    const n = clientQuery.mock.calls.length;
    expect((await readVedarPulseCached({ now: t0 + PULSE_CACHE_TTL_MS })).cached).toBe(false);
    expect(clientQuery.mock.calls.length).toBeGreaterThan(n);
  });
});

// ── 11. Бандл ─────────────────────────────────────────────────────────────

describe('клиент не тянет базу', () => {
  // Путь импорта сводится к файлу от корня: и `@/…`, и относительный `../…`.
  const resolveImport = (from: string, spec: string): string =>
    spec.startsWith('@/') ? spec.slice(2) : spec.startsWith('.') ? join(dirname(from), spec).split(sep).join('/') : spec;
  const runtimeImports = (file: string) =>
    [...SRC(file).matchAll(/^\s*(?:import|export)\s+(?!type\b)[^;]*?from\s+['"]([^'"]+)['"]|^\s*import\s+['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)|\brequire\(\s*['"]([^'"]+)['"]\s*\)/gm)]
      .map((m) => resolveImport(file, m[1] ?? m[2] ?? m[3] ?? m[4]));
  const BANNED = ['lib/db-pool', 'lib/database', 'lib/agents/pulse/pulse-read', 'lib/tours/season-census', 'lib/seat-requests/core'];

  it('блок и чистый модуль не импортируют пул, чтение и серверные переписи (кроме import type)', () => {
    for (const file of ['app/hub/admin/volcano/_PulseSection.tsx', 'lib/agents/pulse/pulse.ts']) {
      const imports = runtimeImports(file);
      expect(imports.length, file).toBeGreaterThan(0);
      for (const banned of BANNED) expect(imports, `${file} → ${banned}`).not.toContain(banned);
    }
    expect(SRC('app/hub/admin/volcano/_PulseSection.tsx').startsWith("'use client'")).toBe(true);
  });

  it('самопроверка разбора импортов: относительный путь и динамический импорт тоже видны, import type — нет', () => {
    const fake = 'lib/agents/pulse/pulse.ts';
    expect(resolveImport(fake, '../../seat-requests/core')).toBe('lib/seat-requests/core');
    expect(resolveImport(fake, './pulse-read')).toBe('lib/agents/pulse/pulse-read');
    expect(resolveImport('app/hub/admin/volcano/_PulseSection.tsx', '@/lib/db-pool')).toBe('lib/db-pool');
    const re = /^\s*(?:import|export)\s+(?!type\b)[^;]*?from\s+['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/gm;
    const found = (code: string) => [...code.matchAll(re)].map((m) => m[1] ?? m[2]);
    expect(found("import { a } from './pulse-read';\nimport type { B } from '@/lib/db-pool';\nconst x = await import('../../seat-requests/core');"))
      .toEqual(['./pulse-read', '../../seat-requests/core']);
  });
});

// ── 12. Порядок строк ─────────────────────────────────────────────────────

describe('порядок строк', () => {
  const sig = (key: PulseKey, primary: number | null): PulseSignal => {
    const spec = PULSE_SOURCES.find((s) => s.key === key)!;
    return {
      key, label: spec.label, window: spec.window, source_table: spec.source_table, writer_agent: spec.writer_agent,
      value: primary === null ? null : { primary, parts: [] },
    };
  };

  it('проблемы > 0 по убыванию, затем нули, затем просмотры, в конце «нет данных»; равенство — порядок задания', () => {
    const out = sortPulseSignals([
      sig('traffic', 5000),
      sig('kuzmich', 0),
      sig('client_errors', null),
      sig('park_status', 7),
      sig('partner_sites', 7),
      sig('fruitless_agents', 12),
      sig('tour_seasons', null),
    ]);
    expect(out.map((s) => s.key)).toEqual([
      'fruitless_agents', 'partner_sites', 'park_status', 'kuzmich', 'traffic', 'client_errors', 'tour_seasons',
    ]);
  });

  it('просмотры без значения — тоже в конце', () => {
    expect(sortPulseSignals([sig('traffic', null), sig('kuzmich', 0)]).map((s) => s.key)).toEqual(['kuzmich', 'traffic']);
  });
});

// ── Блок на экране ────────────────────────────────────────────────────────

describe('блок «Пульс Ведара»', () => {
  const render = (status: number, body: unknown) =>
    renderToStaticMarkup(createElement(PulseBlock, { view: pulseViewOf(status, body as never) }));

  it('адрес: при открытии без fresh, по кнопке — с fresh', () => {
    expect(pulseUrl(0)).toBe('/api/admin/agents/pulse');
    expect(pulseUrl(1)).toBe('/api/admin/agents/pulse?fresh=1');
    expect(pulseUrl(5)).toBe('/api/admin/agents/pulse?fresh=1');
  });

  it('ноль показан нулём, непрочитанный — «нет данных» с причиной; подпись и время замера на месте', async () => {
    fakeDb({
      client_errors: async () => ({ rows: [{ events_7: 0, fingerprints_7: 0, new_fingerprints_7: 0 }] }),
      traffic: async () => { throw pgError('57014'); },
    });
    const r = await readVedarPulse(NOW);
    const html = render(200, { success: true, ...r });
    expect(html).toContain('Пульс Ведара');
    expect(html).toContain('Только чтение: сигналы из существующих таблиц. Числа, без текстов и персональных данных. «Нет данных» — источник не прочитан, это не ноль.');
    expect(html).toContain('Ошибки в браузере: новые');
    expect(html).toContain('нет данных');
    expect(html).toContain('не ответил за 3 с');
    expect(html).toMatch(/>0</);
    expect(html).toContain('Замер:');
    expect(html).not.toContain('role="alert"');
    // Семь строк — семь подписей сигналов, у каждой окно и источник.
    for (const spec of PULSE_SOURCES) {
      expect(html).toContain(spec.label);
      expect(html).toContain(spec.window);
    }
    // Источник называет таблицу и агента реестра, который её пишет.
    expect(html).toContain('partner_page_snapshots · пишет partner-site-watch');
    expect(html).toContain('park_approved_routes · пишет park-route-status');
    expect(html).toContain('agent_knowledge<');
    // Части и изменение против прошлого окна.
    expect(html).toContain('исходов: 40 · отказов: 3 · без опоры: 5 · оценка ниже 6: 6');
    expect(html).toContain('было 4 · +100 %');
    expect(html).toContain('событий: 0 · разных отпечатков: 0');
    expect(html).toContain('вариантов всего: 40 · закрыт среди свежих: 12');
    // Бесплодный агент — ключом реестра и причиной словами.
    expect(html).toContain(STUCK.key);
    expect(html).toContain(SKIP_REASON_LABELS.no_rss_items);
  });

  it('просмотры с прошлым окном: «было 100 · +12 %»; без прошлого — «не с чем сравнить»', async () => {
    const html = render(200, { success: true, ...(await readVedarPulse(NOW)) });
    expect(html).toContain('было 100 · +12 %');
    fakeDb({ traffic: async () => ({ rows: [{ views_7: 5, views_prev: 0 }] }) });
    resetVedarPulseCache();
    const html2 = render(200, { success: true, ...(await readVedarPulse(NOW)) });
    expect(html2).toContain('было 0 · не с чем сравнить');
  });

  it('ответ не-200 — красная строка «Пульс недоступен» с кодом', () => {
    const html = render(500, { success: false, code: '28P01' });
    expect(html).toContain('role="alert"');
    expect(html).toContain('Пульс недоступен (28P01).');
    expect(html).toContain('var(--danger)');
  });

  it('200, но все семь без значения — та же красная строка и семь «нет данных»', () => {
    const signals = PULSE_SOURCES.map((s) => ({
      key: s.key, label: s.label, window: s.window, source_table: s.source_table, writer_agent: s.writer_agent, value: null,
    }));
    const html = render(200, { success: true, signals, unavailable: signals.map((s) => ({ source: s.key, code: '57014' })) });
    expect(html).toContain('role="alert"');
    expect(html).toContain('Пульс недоступен');
    expect(html.match(/нет данных/g)?.length).toBe(7);
  });
});

// ── Блок на странице: кнопка «Обновить» → refreshToken → запрос с fresh ───

/**
 * Эффект и связку с кнопкой панели судит настоящий рендер в DOM (jsdom),
 * а не текст исходника. Остальной файл идёт в среде node (роуты и пул);
 * DOM поднимается только на время этого блока.
 */
describe('блок на странице: открытие без fresh, «Обновить» — с fresh', () => {
  type Reply = { status: number; body: unknown };
  let dom: import('jsdom').JSDOM;
  let act: typeof import('react').act;
  let createRoot: typeof import('react-dom/client').createRoot;
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'MouseEvent', 'Event', 'getComputedStyle', 'IS_REACT_ACT_ENVIRONMENT'];
  const urls: string[] = [];
  let pulseReply: () => Promise<Reply> = async () => ({ status: 200, body: {} });

  const okBody = async (overTraffic?: number) => {
    fakeDb(overTraffic === undefined ? {} : { traffic: async () => ({ rows: [{ views_7: overTraffic, views_prev: 1 }] }) });
    resetVedarPulseCache();
    return { success: true, ...(await readVedarPulse(NOW)) };
  };

  const fetchMock = vi.fn(async (input: unknown) => {
    const url = String(input);
    urls.push(url);
    let reply: Reply = { status: 200, body: {} };
    if (url.startsWith('/api/admin/agents/pulse')) reply = await pulseReply();
    else if (url === '/api/admin/agents/liveness') {
      reply = { status: 200, body: {
        success: true, posture: 'calm', generated_at: '2026-11-30T00:00:00Z',
        counts: { total: 1, instrumented: 1, alive: 1, late: 0, dead: 0, unknown: 0 },
        groups: [], outside: { external: [], manual_count: 0 },
      } };
    } else if (url.startsWith('/api/admin/agents/runs')) reply = { status: 200, body: { runs: [] } };
    else if (url.startsWith('/api/admin/agents/counters')) reply = { status: 200, body: { success: true, items: [], unavailable: [] } };
    else if (url.startsWith('/api/admin/evo/issues')) reply = { status: 200, body: { issues: [], log: [], counts: null } };
    return { ok: reply.status === 200, status: reply.status, json: async () => reply.body } as unknown as Response;
  });

  const flush = async () => {
    for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };

  beforeAll(async () => {
    const { JSDOM } = await import('jsdom');
    dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/hub/admin/volcano?tab=agents' });
    const values: Record<string, unknown> = {
      window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
      HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, MouseEvent: dom.window.MouseEvent, Event: dom.window.Event,
      getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const k of GLOBALS) {
      saved.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
      Object.defineProperty(globalThis, k, { value: values[k], configurable: true, writable: true });
    }
    ({ act } = await import('react'));
    ({ createRoot } = await import('react-dom/client'));
  });

  afterAll(() => {
    for (const k of GLOBALS) {
      const d = saved.get(k);
      if (d) Object.defineProperty(globalThis, k, d);
      else delete (globalThis as Record<string, unknown>)[k];
    }
    dom.window.close();
  });

  beforeEach(() => {
    urls.length = 0;
    fetchMock.mockClear();
    vi.stubGlobal('fetch', fetchMock);
  });

  const mount = () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    return { host, root };
  };
  const pulseUrls = () => urls.filter((u) => u.startsWith('/api/admin/agents/pulse'));

  it('PulseSection: при открытии — без fresh; новый refreshToken — запрос с fresh и новые числа', async () => {
    const first = await okBody(111);
    const second = await okBody(222);
    const queue = [first, second];
    pulseReply = async () => ({ status: 200, body: queue.shift() });
    const { host, root } = mount();
    await act(async () => { root.render(createElement(PulseSection, { refreshToken: 0 })); });
    await flush();
    expect(pulseUrls()).toEqual(['/api/admin/agents/pulse']);
    expect(host.textContent).toContain('111');
    await act(async () => { root.render(createElement(PulseSection, { refreshToken: 1 })); });
    await flush();
    expect(pulseUrls()).toEqual(['/api/admin/agents/pulse', '/api/admin/agents/pulse?fresh=1']);
    expect(host.textContent).toContain('222');
    await act(async () => { root.unmount(); });
    host.remove();
  });

  it('PulseSection: поздний ответ прежнего запроса не перезаписывает свежий', async () => {
    const stale = await okBody(333);
    const fresh = await okBody(444);
    let releaseStale: (r: Reply) => void = () => undefined;
    const replies: Array<() => Promise<Reply>> = [
      () => new Promise<Reply>((res) => { releaseStale = res; }),
      async () => ({ status: 200, body: fresh }),
    ];
    pulseReply = () => replies.shift()!();
    const { host, root } = mount();
    await act(async () => { root.render(createElement(PulseSection, { refreshToken: 1 })); });
    await act(async () => { root.render(createElement(PulseSection, { refreshToken: 2 })); });
    await flush();
    expect(host.textContent).toContain('444');
    await act(async () => { releaseStale({ status: 200, body: stale }); });
    await flush();
    expect(host.textContent).toContain('444');
    expect(host.textContent).not.toContain('333');
    await act(async () => { root.unmount(); });
    host.remove();
  });

  it('PulseSection: сеть не ответила или 502 не JSON — красная строка «Пульс недоступен»', async () => {
    pulseReply = async () => { throw new TypeError('Failed to fetch'); };
    const a = mount();
    await act(async () => { a.root.render(createElement(PulseSection, { refreshToken: 0 })); });
    await flush();
    expect(a.host.querySelector('[role="alert"]')?.textContent).toContain('Пульс недоступен');
    await act(async () => { a.root.unmount(); });
    a.host.remove();

    pulseReply = async () => ({ status: 502, body: undefined });
    const b = mount();
    await act(async () => { b.root.render(createElement(PulseSection, { refreshToken: 0 })); });
    await flush();
    expect(b.host.querySelector('[role="alert"]')?.textContent).toContain('Пульс недоступен (HTTP 502).');
    await act(async () => { b.root.unmount(); });
    b.host.remove();
  });

  it('панель «AI и автоматизации»: блок на месте, кнопка «Обновить» перечитывает его с fresh', async () => {
    const body = await okBody(555);
    pulseReply = async () => ({ status: 200, body });
    const { host, root } = mount();
    await act(async () => { root.render(createElement(AgentsClient)); });
    await flush();
    expect(host.querySelector('section[aria-label="Пульс Ведара"]')).not.toBeNull();
    expect(pulseUrls()).toEqual(['/api/admin/agents/pulse']);
    const refresh = [...host.querySelectorAll('header button')].find((b) => b.textContent?.trim() === 'Обновить');
    expect(refresh, 'кнопка «Обновить» в шапке панели').toBeTruthy();
    await act(async () => { refresh!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });
    await flush();
    expect(pulseUrls()).toEqual(['/api/admin/agents/pulse', '/api/admin/agents/pulse?fresh=1']);
    // Пульс не опрашивается в интервале панели: за открытие и одно нажатие — два запроса.
    await act(async () => { root.unmount(); });
    host.remove();
  });
});
