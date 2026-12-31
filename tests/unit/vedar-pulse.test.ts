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
 * Этап 2.1 (01.12): память и приговор. Восьмой запрос — снимок за «сегодня
 * минус 7» по Камчатке; колонка «7 дней назад» с четырьмя исходами; «записи
 * нет» — не «нет данных»; отказ памяти не трогает числа строк; круг
 * «писатель → читатель» сохраняет числа. Сама функция приговора —
 * tests/unit/pulse-verdict.test.ts, писатель и роут —
 * tests/unit/vedar-pulse-snapshot.test.ts.
 *
 * Этап 2.3 (01.12): ещё три строки — рука и ночной разбор, PR и задачи,
 * ждущие владельца (из GitHub), и правки туров на проверке. GitHub здесь
 * подменён: тест в сеть не ходит. Разбор ответов GitHub и кэш —
 * tests/unit/pulse-github.test.ts.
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

/** GitHub подменён: ответ по адресу, в сеть тест не ходит. */
const ghFetch = vi.fn();
vi.mock('@/lib/agents/evo/github-fetch', () => ({
  githubFetch: (...a: unknown[]) => ghFetch(...a),
}));
const ghJson = (body: unknown, status = 200) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;
/** Рука и разбор: успех два дня назад, один отказ за неделю; один PR-черновик человека и одна задача «нужен владелец». */
function fakeGitHub() {
  ghFetch.mockImplementation(async (url: string) => {
    if (url.includes('/jobs?')) return ghJson({ jobs: [{ steps: [{ name: 'Run Claude', conclusion: 'success' }] }] });
    if (url.includes('/runs?status=success')) {
      return ghJson({ total_count: 5, workflow_runs: [{ id: 1, event: 'workflow_dispatch', updated_at: '2026-11-27T13:00:00Z' }] });
    }
    if (url.includes('/runs?status=failure')) return ghJson({ total_count: 1, workflow_runs: [{ event: 'issues' }] });
    if (url.includes('/pulls?')) {
      return ghJson([{ user: { type: 'User', login: 'chelovek-login' }, draft: true, created_at: '2026-11-20T13:00:00Z', title: 'Заголовок PR' }]);
    }
    if (url.includes('/issues?')) {
      return ghJson([{ labels: [{ name: 'needs-owner' }, { name: 'triaged' }], created_at: '2026-11-10T13:00:00Z', title: 'Заголовок задачи' }]);
    }
    return ghJson({ message: 'Not Found' }, 404);
  });
}

import { NextRequest, NextResponse } from 'next/server';
import { CRON_REGISTRY } from '@/lib/agents/cron-registry';
import { SKIP_REASON_LABELS } from '@/lib/agents/scout-skip-reasons';
import { PARK_STATUS_FRESH_HOURS } from '@/lib/parks/park-route-status';
import { TOUR_SEASON_CENSUS_SQL, buildSeasonCensus, type SeasonCensusRow } from '@/lib/tours/season-census';
import { LIVE_TOURIST, suspectedCte } from '@/lib/analytics/suspected-bot';
import {
  CLIENT_ERRORS_SQL,
  FRUITLESS_HISTORY_PER_AGENT,
  FRUITLESS_SQL,
  KUZMICH_SQL,
  PARK_STATUS_SQL,
  PARTNER_SITES_SQL,
  NO_RECORD,
  PULSE_JUDGE,
  OWNER_TOUR_EDITS_SQL,
  REFUSALS_SQL,
  REFUSAL_REPLACED_SQL,
  REQUESTS_UNANSWERED_SQL,
  REQUEST_FATE_DAYS,
  SEAT_REQUESTS_SQL,
  UNANSWERED_HOURS,
  PULSE_PARSERS,
  PULSE_SOURCES,
  PULSE_STATEMENT_TIMEOUT_MS,
  TRAFFIC_LIVE_CTE,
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
import { PULSE_MEMORY_SQL, parseSnapshot, pastSideOf, snapshotOf, withPast } from '@/lib/agents/pulse/pulse-memory';
import { resetPulseGitHubCache } from '@/lib/agents/pulse/pulse-github';
import { judgeLoop } from '@/lib/agents/pulse/pulse-loop';
import { REASON_WORDS, VERDICT_WORDS, type AbsentWhy } from '@/lib/agents/pulse/verdict';
import PulseSection, { PulseBlock } from '@/app/hub/admin/volcano/_PulseSection';
import AgentsClient from '@/app/hub/admin/volcano/_AgentsClient';

const SRC = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');
const pgError = (code: string) => Object.assign(new Error(`pg ${code}: подробность сервера`), { code });

/**
 * 29.11.2026 13:00 UTC = 30.11 01:00 по Камчатке: сегодня по Камчатке —
 * 2026-11-30, а по UTC ещё 29.11. Дата по UTC вместо камчатской дала бы
 * другой день снимка и «тогда», и тест это увидит.
 */
const NOW = Date.parse('2026-11-29T13:00:00Z');

const KEYS: PulseKey[] = [
  'kuzmich', 'client_errors', 'partner_sites', 'park_status', 'tour_seasons', 'traffic', 'fruitless_agents',
  'hands', 'owner_github', 'owner_tour_edits',
  'requests_unanswered', 'seat_requests', 'refusals', 'refusal_replaced',
];
/** Строки из базы (без двух строк GitHub) — столько точек сохранения, плюс память. */
const DB_SOURCES = PULSE_SOURCES.filter((s) => s.kind !== 'github').length;

const SQL_BY_KEY: Record<Exclude<PulseKey, 'tour_seasons' | 'hands' | 'owner_github'>, string> = {
  kuzmich: KUZMICH_SQL,
  client_errors: CLIENT_ERRORS_SQL,
  partner_sites: PARTNER_SITES_SQL,
  park_status: PARK_STATUS_SQL,
  traffic: TRAFFIC_SQL,
  fruitless_agents: FRUITLESS_SQL,
  owner_tour_edits: OWNER_TOUR_EDITS_SQL,
  requests_unanswered: REQUESTS_UNANSWERED_SQL,
  seat_requests: SEAT_REQUESTS_SQL,
  refusals: REFUSALS_SQL,
  refusal_replaced: REFUSAL_REPLACED_SQL,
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

const ROWS: Record<Exclude<PulseKey, 'tour_seasons' | 'hands' | 'owner_github'>, unknown[]> = {
  kuzmich: [{ outcomes_7: 40, refusals_7: 3, ungrounded_7: 5, low_7: 6, refusals_prev: 2, ungrounded_prev: 2 }],
  client_errors: [{ events_7: 31, fingerprints_7: 9, new_fingerprints_7: 4 }],
  partner_sites: [{ changed: 2, gone: 1, failing: 3 }],
  park_status: [{ variants_total: 40, unchecked: 7, closed_fresh: 12 }],
  traffic: [{ views_7: '112', views_prev: '100' }],
  fruitless_agents: HISTORY,
  owner_tour_edits: [{ pending: 3, new_tours: 1, oldest_days: 12 }],
  requests_unanswered: [{
    bookings_total: 10, bookings_unanswered: 2, leads_total: 20, leads_unanswered: 3, stays_total: 5, stays_unanswered: 1,
  }],
  seat_requests: [{ total: 12, overdue: 4, answered: 7 }],
  refusals: [{ reason: 'seats', n: 5 }, { reason: 'weather', n: 2 }, { reason: null, n: 1 }],
  refusal_replaced: [{ asked: 6, taken: 2, told: 1 }],
};

type Override = Partial<Record<PulseKey | 'memory', () => Promise<{ rows: unknown }>>>;

/** День снимка для NOW: 30.11 по Камчатке минус 7 — 23.11. */
const PAST_DATE = '2026-11-23';
/** Пустой журнал: агрегат без строк — одна строка из NULL. */
const EMPTY_MEMORY = [{ first_date: null, last_at: null, past: null }];

/**
 * Подменённый Postgres: каждый запрос пульса — свой ответ; служебные команды
 * проходят. Память отвечает только на ключ агента и день «тогда» по Камчатке:
 * D−6, D−8 или дата по UTC — исключение, и тест это увидит.
 */
function fakeDb(over: Override = {}) {
  queryImpl = async (sql: string, params?: unknown[]) => {
    for (const [key, text] of Object.entries(SQL_BY_KEY) as Array<[keyof typeof SQL_BY_KEY, string]>) {
      if (sql === text) return over[key] ? over[key]!() : { rows: ROWS[key] };
    }
    if (sql === TOUR_SEASON_CENSUS_SQL) return over.tour_seasons ? over.tour_seasons() : { rows: CENSUS_ROWS };
    if (sql === PULSE_MEMORY_SQL) {
      if (JSON.stringify(params) !== JSON.stringify(['vedar-pulse', PAST_DATE])) {
        throw new Error(`память спрошена не о том дне: ${JSON.stringify(params)}`);
      }
      return over.memory ? over.memory() : { rows: EMPTY_MEMORY };
    }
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
  resetPulseGitHubCache();
  ghFetch.mockReset();
  fakeGitHub();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

// ── 1. Все источники прочитаны ────────────────────────────────────────────

describe('все источники прочитаны', () => {
  it('ровно десять сигналов с ключами задания, числа из строк, writer_agent по таблице', async () => {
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
      guard: 40,
    });
    // Пара ошибок браузера — просмотры людей из строки traffic, а не события ошибок.
    expect(s.client_errors.value).toEqual({
      primary: 4, parts: [{ label: 'событий', value: 31 }, { label: 'разных отпечатков', value: 9 }], guard: 112,
    });
    expect(s.partner_sites.value?.primary).toBe(6);
    expect(s.partner_sites.value?.parts.map((p) => p.value)).toEqual([2, 1, 3]);
    expect(s.park_status.value).toEqual({
      primary: 7, parts: [{ label: 'вариантов всего', value: 40 }, { label: 'закрыт среди свежих', value: 12 }], guard: 40,
    });
    // Перепись сезонов — та же, что у переписи-крона, на тех же строках.
    const census = buildSeasonCensus(CENSUS_ROWS, '2026-11-30');
    expect(census.accepts_any_date_total).toBe(2);
    expect(s.tour_seasons.value).toEqual({ primary: 2, parts: [{ label: 'туров на витрине', value: 4 }], guard: 4 });
    expect(s.traffic.value).toEqual({ primary: 112, parts: [], change: { prev: 100, pct: 12 } });
    expect(s.fruitless_agents.value?.primary).toBe(1);
    // Ни у одного агента все последние прогоны не отказ: серия STUCK — partial.
    expect(s.fruitless_agents.value?.parts).toEqual([{ label: 'падают подряд', value: 0 }]);
    expect(s.fruitless_agents.value?.guard).toBe(0);

    // Этап 2.3: правки туров на проверке, рука и разбор, очередь в GitHub.
    expect(s.owner_tour_edits.value).toEqual({
      primary: 3, parts: [{ label: 'новых туров', value: 1 }, { label: 'старшей, дней', value: 12 }],
    });
    expect(s.hands.value).toEqual({
      primary: 2,
      parts: [
        { label: 'рука: дней без успеха', value: 2 }, { label: 'отказов руки за 7 дней', value: 1 },
        { label: 'ночной разбор: дней без успеха', value: 2 }, { label: 'отказов разбора за 7 дней', value: 1 },
      ],
    });
    expect(s.owner_github.value?.primary).toBe(2);
    // Этап 2.2: судьба заявки.
    expect(s.requests_unanswered.value).toEqual({
      primary: 6,
      parts: [
        { label: 'брони туров', value: 2 }, { label: 'заявки', value: 3 }, { label: 'жильё', value: 1 },
        { label: 'заявок за окно', value: 35 },
      ],
      guard: 35,
    });
    expect(s.requests_unanswered.window).toBe(`созданные за ${REQUEST_FATE_DAYS} дней, без ответа сейчас`);
    expect(s.seat_requests.value).toEqual({
      primary: 4, parts: [{ label: 'запросов', value: 12 }, { label: 'ответили', value: 7 }], guard: 12,
    });
    expect(s.refusals.value).toEqual({
      primary: 8,
      parts: [
        { label: 'Нет мест', value: 5 }, { label: 'Погода, безопасность', value: 2 }, { label: 'Даты не подходят', value: 0 },
        { label: 'Не подходит группа', value: 0 }, { label: 'Другое', value: 0 }, { label: 'причина не записана', value: 1 },
      ],
    });
    expect(s.refusal_replaced.value).toEqual({
      primary: 2, parts: [{ label: 'заявок спросили', value: 6 }, { label: 'человеку сообщили', value: 1 }],
    });
    expect(PULSE_SOURCES).toHaveLength(14);

    expect(Object.fromEntries(r.signals.map((x) => [x.key, x.writer_agent]))).toEqual({
      kuzmich: null, client_errors: null, partner_sites: 'partner-site-watch', park_status: 'park-route-status',
      tour_seasons: null, traffic: null, fruitless_agents: null, hands: null, owner_github: null, owner_tour_edits: null,
      requests_unanswered: null, seat_requests: null, refusals: null, refusal_replaced: null,
    });
    expect(Object.fromEntries(r.signals.map((x) => [x.key, x.source_table]))).toEqual({
      kuzmich: 'agent_knowledge', client_errors: 'client_errors', partner_sites: 'partner_page_snapshots',
      park_status: 'park_approved_routes', tour_seasons: 'operator_tours', traffic: 'page_views',
      fruitless_agents: 'agent_run_history', hands: 'GitHub Actions: claude.yml, issue-triage.yml',
      owner_github: 'GitHub: pulls, issues', owner_tour_edits: 'operator_tour_edits',
      requests_unanswered: 'operator_bookings, leads, stay_requests', seat_requests: 'tour_seat_requests',
      refusals: 'answer_notices', refusal_replaced: 'other_offer_asks',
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
    // Источники из базы и память — по точке сохранения; GitHub в транзакцию не входит.
    expect(calls.filter((c) => c === 'SAVEPOINT vedar_pulse_source')).toHaveLength(DB_SOURCES + 1);
    expect(DB_SOURCES).toBe(12);
    expect(calls.indexOf(PULSE_MEMORY_SQL)).toBeLessThan(calls.indexOf('COMMIT'));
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

/**
 * Текст запроса для разбора сторожем. Строка «Просмотры людей» начинается с
 * общего CTE признака автоматики (#4944, правило «живой турист»): он читает
 * строки просмотров внутри, а наружу Пульс берёт только счёты. Сторож судит
 * то, что после него, и отдельно — что CTE ровно общий, а не свой.
 */
const ANALYZED = (key: keyof typeof SQL_BY_KEY): string =>
  key === 'traffic' ? TRAFFIC_SQL.slice(TRAFFIC_LIVE_CTE.length) : SQL_BY_KEY[key];

describe('SQL: только агрегаты, никакой записи и текстов', () => {
  it('CTE нет ни в одном SQL пульса, кроме общего признака автоматики у просмотров людей', () => {
    for (const key of Object.keys(SQL_BY_KEY) as Array<keyof typeof SQL_BY_KEY>) {
      expect(ANALYZED(key), key).not.toMatch(/^\s*WITH\b|\bWITH\s+\w+\s+AS\s*\(/i);
    }
    expect(TRAFFIC_SQL.startsWith(TRAFFIC_LIVE_CTE)).toBe(true);
    expect(TRAFFIC_LIVE_CTE).toBe(suspectedCte("NOW() - INTERVAL '14 days'", '$1'));
    expect(TRAFFIC_SQL).toContain(LIVE_TOURIST);
  });

  it('внешний SELECT источников 1, 2, 3, 4, 6 — только агрегаты с алиасами; алиасы — ровно то, что читает парсер', () => {
    for (const key of AGG_KEYS) {
      const items = splitTopLevel(outerSelectList(ANALYZED(key)));
      for (const item of items) {
        const expr = item.replace(/\bAS\s+[a-z_0-9]+\s*$/i, '');
        expect(aggregateOnly(expr), `${key}: ${item}`).toBe(true);
      }
      expect(aliasesOf(ANALYZED(key)).sort(), key).toEqual(keysReadBy(key).sort());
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
      for (const list of nestedSelectLists(ANALYZED(key))) {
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

  it('ни один SQL пульса, включая перепись сезонов и память, ничего не пишет', () => {
    for (const sql of [...Object.values(SQL_BY_KEY), TOUR_SEASON_CENSUS_SQL, PULSE_MEMORY_SQL]) {
      expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE)\b/i);
    }
  });

  it('в ответе нет туров, названий и ПД: только разрешённые строковые поля', async () => {
    requireAdmin.mockResolvedValue({ userId: 'admin-1', role: 'admin' } as never);
    const { GET } = await import('@/app/api/admin/agents/pulse/route');
    // Роут читает «сейчас» сам: часы ставятся на NOW, чтобы память спросили о 23.11.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    let json: { signals: PulseSignal[] };
    try {
      json = await (await GET(new NextRequest('http://x/api/admin/agents/pulse'))).json() as { signals: PulseSignal[] };
    } finally {
      vi.useRealTimers();
    }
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
    // Колонка «7 дней назад»: только дата, коды причин и слова-исходы из словарей.
    const PAST = ['s.past.date', 's.past.missing', 's.past.verdict.outcome', 's.past.verdict.reason'];
    expect([...new Set(strings)].sort()).toEqual(
      ['s.key', 's.label', 's.source_table', 's.value.parts[].label', 's.window', ...PAST].sort());
    expect(tourSignal.writer_agent).toBeNull();
    expect(JSON.stringify(json)).not.toMatch(/Тур [ABCD]|Компания B/);
    // Из GitHub — только числа: ни логина, ни заголовка PR или задачи.
    expect(JSON.stringify(json)).not.toMatch(/chelovek-login|Заголовок PR|Заголовок задачи/);

    strings.length = 0;
    walk(json.signals.find((s) => s.key === 'fruitless_agents'), 's');
    expect([...new Set(strings)].sort()).toEqual(
      ['s.key', 's.label', 's.source_table', 's.value.keys[].key', 's.value.keys[].reason', 's.value.parts[].label', 's.window', ...PAST].sort());

    strings.length = 0;
    for (const s of json.signals) walk(s, 's');
    const ALLOWED = [
      's.key', 's.label', 's.window', 's.source_table', 's.writer_agent', 's.value.parts[].label', 's.value.keys[].key',
      's.value.keys[].reason', 's.past.date', 's.past.missing', 's.past.code', 's.past.verdict.outcome', 's.past.verdict.reason',
    ];
    expect([...new Set(strings)].filter((p) => !ALLOWED.includes(p))).toEqual([]);
    // Строки колонки — значения из объединений типов, а не свободный текст.
    const MISSING: AbsentWhy[] = ['memory_young', 'row_new', 'no_snapshot', 'not_read', 'memory_unread'];
    for (const s of json.signals) {
      expect(s.past?.date).toBe(PAST_DATE);
      if (s.past?.missing) expect(MISSING).toContain(s.past.missing);
      if (s.past?.verdict) {
        expect(Object.keys(VERDICT_WORDS)).toContain(s.past.verdict.outcome);
        expect(Object.keys(REASON_WORDS)).toContain(s.past.verdict.reason);
      }
    }
    // Память: состояние, даты и время — больше ничего.
    strings.length = 0;
    walk((json as unknown as { memory: unknown }).memory, 'm');
    expect([...new Set(strings)].filter((p) => !['m.state', 'm.past_date', 'm.first_date', 'm.last_snapshot_at', 'm.code'].includes(p))).toEqual([]);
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

  it('пара строки — агенты, у которых все последние прогоны отказ: «падают подряд»', () => {
    const failingAgent = AGENTS.find((e) => e.agentId !== STUCK.agentId && e.agentId !== RECOVERED.agentId)!;
    const v = PULSE_PARSERS.fruitless_agents([
      ...HISTORY,
      ...[0, 1, 2].map((i) => ({ agent_id: failingAgent.agentId, status: 'failed', ended_at: at(i), skip_reason: null })),
    ], NOW) as PulseValue;
    // Серия из одних отказов сторожу бесплодных не видна — её видит пара.
    expect(v.primary).toBe(1);
    expect(v.parts).toEqual([{ label: 'падают подряд', value: 1 }]);
    expect(v.guard).toBe(1);
  });

  it('правки туров на проверке: пустая очередь — 0 без возраста; правки без возраста — не разобралось', () => {
    expect(PULSE_PARSERS.owner_tour_edits([{ pending: 0, new_tours: 0, oldest_days: null }], NOW)).toEqual({
      primary: 0, parts: [{ label: 'новых туров', value: 0 }],
    });
    expect(() => PULSE_PARSERS.owner_tour_edits([{ pending: 2, new_tours: 0, oldest_days: null }], NOW)).toThrow();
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
    expect(json.signals).toHaveLength(PULSE_SOURCES.length);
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

  it('все источники отказали по отдельности — 200, у каждой строки «нет данных» и запись', async () => {
    requireAdmin.mockResolvedValue({ userId: 'admin-1', role: 'admin' } as never);
    const fail = async () => { throw pgError('57014'); };
    fakeDb({
      kuzmich: fail, client_errors: fail, partner_sites: fail, park_status: fail,
      tour_seasons: fail, traffic: fail, fruitless_agents: fail, owner_tour_edits: fail,
      requests_unanswered: fail, seat_requests: fail, refusals: fail, refusal_replaced: fail,
    });
    ghFetch.mockImplementation(async () => ghJson({ message: 'rate limit' }, 403));
    const res = await call();
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.signals.every((s: PulseSignal) => s.value === null)).toBe(true);
    expect(json.unavailable).toHaveLength(PULSE_SOURCES.length);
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
    // «Обновить» перечитывает базу, но не GitHub: у него свой кэш на 30 минут.
    // Семь запросов: шесть строк «Пульса» и прогоны проверки зон для петли.
    expect(ghFetch).toHaveBeenCalledTimes(8);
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
  const BANNED = [
    'lib/db-pool', 'lib/database', 'lib/agents/pulse/pulse-read', 'lib/tours/season-census', 'lib/seat-requests/core',
    'lib/agents/pulse/pulse-write', 'lib/agents/pulse/pulse-memory', 'lib/agents/pulse/pulse-github',
    'lib/agents/evo/github-fetch',
  ];

  it('блок, чистый модуль и приговор не импортируют пул, чтение, память и серверные переписи (кроме import type)', () => {
    for (const file of ['app/hub/admin/volcano/_PulseSection.tsx', 'lib/agents/pulse/pulse.ts']) {
      const imports = runtimeImports(file);
      expect(imports.length, file).toBeGreaterThan(0);
      for (const banned of BANNED) expect(imports, `${file} → ${banned}`).not.toContain(banned);
    }
    // Приговор без импортов вовсе: его позовёт и этап 5, на любом слое.
    expect(runtimeImports('lib/agents/pulse/verdict.ts')).toEqual([]);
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
    expect(html).toContain('Только чтение: сигналы из существующих таблиц и GitHub. Числа, без текстов и персональных данных. «Нет данных» — источник не прочитан, это не ноль.');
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

  it('200, но все строки без значения — та же красная строка и «нет данных» у каждой', () => {
    const signals = PULSE_SOURCES.map((s) => ({
      key: s.key, label: s.label, window: s.window, source_table: s.source_table, writer_agent: s.writer_agent, value: null,
    }));
    const html = render(200, { success: true, signals, unavailable: signals.map((s) => ({ source: s.key, code: '57014' })) });
    expect(html).toContain('role="alert"');
    expect(html).toContain('Пульс недоступен');
    expect(html.match(/нет данных/g)?.length).toBe(PULSE_SOURCES.length);
  });
});

// ── Этап 2.1: память и приговор ───────────────────────────────────────────

describe('PULSE_JUDGE: какие строки судятся', () => {
  it('ровно семь судимых строк; у несудимых названа причина', () => {
    const judged = KEYS.filter((k) => PULSE_JUDGE[k].judged);
    // Этап 2.2 добавил две: «без ответа 48 часов» (перепись) и «запросы мест» (события).
    expect(judged.sort()).toEqual([
      'client_errors', 'fruitless_agents', 'kuzmich', 'park_status', 'requests_unanswered', 'seat_requests', 'tour_seasons',
    ]);
    for (const k of KEYS) {
      const spec = PULSE_JUDGE[k];
      if (!spec.judged) expect(spec.reason.trim().length, k).toBeGreaterThan(0);
      else expect(spec.guardLabel.trim().length, k).toBeGreaterThan(0);
    }
  });

  it('у каждой судимой строки пара — число на тех же строках, что читает Пульс', async () => {
    const s = byKey((await readVedarPulse(NOW)).signals);
    for (const k of KEYS.filter((x) => PULSE_JUDGE[x].judged)) {
      expect(typeof s[k].value?.guard, k).toBe('number');
    }
  });
});

/** Снимок за 23.11 в форме журнала: строки tour_seasons в нём ещё не было. */
const SNAPSHOT_23 = {
  v: 1,
  pulse_date: PAST_DATE,
  measured_at: '2026-11-22T13:05:00.000Z',
  signals: {
    kuzmich: { primary: 20, guard: 40 },
    client_errors: { primary: 9, guard: 100 },
    partner_sites: { primary: 3, guard: null },
    park_status: { primary: 9, guard: 41 },
    traffic: { primary: 90, guard: null },
    fruitless_agents: { code: '57014' },
  },
};
const memoryRows = (over: Partial<{ first_date: string | null; last_at: unknown; past: unknown }> = {}) =>
  async () => ({ rows: [{ first_date: '2026-11-20', last_at: new Date('2026-11-29T13:05:00Z'), past: SNAPSHOT_23, ...over }] });

describe('колонка «7 дней назад»: живое число против снимка за 23.11', () => {
  const render = (body: unknown) =>
    renderToStaticMarkup(createElement(PulseBlock, { view: pulseViewOf(200, body as never) }));

  it('четыре исхода на одном чтении; пара client_errors — просмотры, а не события ошибок', async () => {
    fakeDb({ memory: memoryRows() });
    const r = await readVedarPulse(NOW);
    const s = byKey(r.signals);
    const v = (k: PulseKey) => s[k].past?.verdict;
    // 20 из 40 → 8 из 40: падение больше случая (P = 0,018).
    expect(v('kuzmich')).toEqual({ outcome: 'better', reason: 'down_not_chance', events: 28 });
    // 9 при 100 просмотрах → 4 при 112: в пределах случая (P = 0,094). С парой из
    // событий ошибок (31 < 100) вышло бы «не лучше».
    expect(v('client_errors')).toEqual({ outcome: 'too_early', reason: 'within_chance', events: 13 });
    // Непроверенных меньше, но и вариантов меньше: 41 → 40.
    expect(v('park_status')).toMatchObject({ outcome: 'not_better', reason: 'guard_worse' });
    expect(v('tour_seasons')).toMatchObject({ outcome: 'too_early', reason: 'row_new' });
    expect(v('fruitless_agents')).toMatchObject({ outcome: 'cannot_check', reason: 'then_unread' });
    expect(s.fruitless_agents.past).toMatchObject({ value: null, missing: 'not_read', code: '57014' });
    // Несудимые строки: прошлое число есть, приговора нет.
    expect(s.partner_sites.past).toMatchObject({ value: { primary: 3, guard: null }, verdict: null });
    expect(s.traffic.past).toMatchObject({ value: { primary: 90, guard: null }, verdict: null });
    expect(r.memory).toEqual({
      state: 'read', past_date: PAST_DATE, first_date: '2026-11-20', last_snapshot_at: '2026-11-29T13:05:00.000Z',
    });

    const html = render({ success: true, ...r });
    expect(html).toContain('7 дней назад (снимок за 23.11)');
    expect(html).toMatch(/>20</);
    for (const word of ['лучше', 'не лучше', 'судить рано', 'не смог проверить']) expect(html).toContain(`>${word}<`);
    expect(html).toContain('исходов: было 40 · сейчас 40');
    expect(html).toContain('просмотров людей: было 100 · сейчас 112');
    expect(html).toContain(REASON_WORDS.guard_worse);
    // Причина у строки без записи сказана один раз: под «записи нет», не ещё и под плашкой.
    // Строк, которых в снимке 23.11 не было, восемь: туры, три строки этапа 2.3 и четыре — этапа 2.2.
    const rowNew = r.signals.filter((x) => x.past?.missing === 'row_new').map((x) => x.key).sort();
    expect(rowNew).toEqual([
      'hands', 'owner_github', 'owner_tour_edits', 'refusal_replaced', 'refusals', 'requests_unanswered', 'seat_requests', 'tour_seasons',
    ]);
    expect(html.split(REASON_WORDS.row_new).length - 1).toBe(rowNew.length);
    expect(html).toContain('тогда не ответил за 3 с');
    expect(html).not.toContain(REASON_WORDS.then_unread);
    expect(html).toContain('без приговора: «изменился» — не беда и не успех');
    expect(html).toContain('Память с 20.11 · последний снимок');
    expect(html).toContain('«Лучше» — только если число упало, а парное число не ухудшилось; у счёта событий за неделю падение должно быть ещё и больше, чем даёт случай.');
  });

  it('память моложе недели и пустая — «судить рано»; старше недели без снимка — «не смог проверить»', async () => {
    const judgedVerdicts = (r: Awaited<ReturnType<typeof readVedarPulse>>) =>
      r.signals.filter((x) => PULSE_JUDGE[x.key].judged).map((x) => x.past?.verdict);
    fakeDb({ memory: memoryRows({ first_date: '2026-11-25', past: null }) });
    for (const v of judgedVerdicts(await readVedarPulse(NOW))) expect(v).toMatchObject({ outcome: 'too_early', reason: 'memory_young' });
    fakeDb({ memory: async () => ({ rows: EMPTY_MEMORY }) });
    const empty = await readVedarPulse(NOW);
    for (const v of judgedVerdicts(empty)) expect(v).toMatchObject({ outcome: 'too_early', reason: 'memory_young' });
    expect(render({ success: true, ...empty })).toContain('Память пуста: снимков ещё нет.');
    fakeDb({ memory: memoryRows({ first_date: '2026-11-01', past: null }) });
    for (const v of judgedVerdicts(await readVedarPulse(NOW))) expect(v).toMatchObject({ outcome: 'cannot_check', reason: 'no_snapshot' });
  });

  it('первый снимок ровно в день «тогда» — память не «моложе недели»', async () => {
    fakeDb({ memory: memoryRows({ first_date: PAST_DATE }) });
    expect(byKey((await readVedarPulse(NOW)).signals).kuzmich.past?.verdict?.outcome).toBe('better');
  });

  it('отказ памяти (42P01): числа строк те же, unavailable не изменился, подпись под таблицей', async () => {
    const plain = await readVedarPulse(NOW);
    clientQuery.mockClear();
    fakeDb({ memory: async () => { throw pgError('42P01'); } });
    const r = await readVedarPulse(NOW);
    expect(r.signals.map((x) => [x.key, x.value])).toEqual(plain.signals.map((x) => [x.key, x.value]));
    expect(r.unavailable).toEqual(plain.unavailable);
    const calls = sqlCalls();
    expect(calls[calls.indexOf(PULSE_MEMORY_SQL) + 1]).toBe('ROLLBACK TO SAVEPOINT vedar_pulse_source');
    expect(calls.at(-1)).toBe('COMMIT');
    expect(r.memory).toEqual({ state: 'failed', past_date: PAST_DATE, code: '42P01' });
    for (const x of r.signals.filter((y) => PULSE_JUDGE[y.key].judged)) {
      expect(x.past?.verdict).toMatchObject({ outcome: 'cannot_check', reason: 'memory_unread' });
    }
    const html = render({ success: true, ...r });
    expect(html).toContain('Память не прочитана (42P01).');
    expect(html).not.toContain('role="alert"');
  });

  for (const [name, past] of [
    ['версия 2', { ...SNAPSHOT_23, v: 2 }],
    ['число строкой', { ...SNAPSHOT_23, signals: { ...SNAPSHOT_23.signals, kuzmich: { primary: '5', guard: 40 } } }],
    ['отрицательное число', { ...SNAPSHOT_23, signals: { ...SNAPSHOT_23.signals, park_status: { primary: -1, guard: 41 } } }],
  ] as const) {
    it(`снимок не той формы (${name}) — «не смог проверить», а не ноль`, async () => {
      fakeDb({ memory: memoryRows({ past }) });
      const r = await readVedarPulse(NOW);
      for (const x of r.signals.filter((y) => PULSE_JUDGE[y.key].judged)) {
        expect(x.past).toMatchObject({ value: null, missing: 'not_read', code: 'compute_error' });
        expect(x.past?.verdict).toMatchObject({ outcome: 'cannot_check', reason: 'then_unread' });
      }
    });
  }

  it('«нет данных» — по числу непрочитанных сейчас; «записи нет» — отдельно, по числу пустых прошлых', async () => {
    fakeDb({ memory: memoryRows(), traffic: async () => { throw pgError('57014'); } });
    const r = await readVedarPulse(NOW);
    const html = render({ success: true, ...r });
    expect(html.match(/нет данных/g)?.length).toBe(r.unavailable.length);
    expect(r.unavailable).toHaveLength(1);
    const emptyPast = r.signals.filter((x) => x.past && x.past.value === null).length;
    // Туры и агенты — как прежде; трёх строк этапа 2.3 и четырёх этапа 2.2 в снимке 23.11 ещё не было.
    expect(emptyPast).toBe(9);
    expect(html.split(`>${NO_RECORD}<`).length - 1).toBe(emptyPast);
    // Пара ошибок браузера не прочитана — «не смог проверить», а не ноль просмотров.
    expect(byKey(r.signals).client_errors.past?.verdict).toMatchObject({ outcome: 'cannot_check', reason: 'guard_unread' });
  });

  it('чужой ключ в снимке пропускается: только свои ключи словаря, не унаследованные', () => {
    const snap = parseSnapshot(JSON.parse(JSON.stringify({
      ...SNAPSHOT_23, signals: { kuzmich: { primary: 20, guard: 40 }, toString: { primary: 1, guard: 1 }, constructor: { code: 'x' } },
    })));
    expect(snap).not.toBeNull();
    expect(Object.keys(snap!.signals)).toEqual(['kuzmich']);
  });

  it('перепись без входа сейчас — «судить не о чем», а не «источник не прочитан»', async () => {
    const withTours = { ...SNAPSHOT_23, signals: { ...SNAPSHOT_23.signals, tour_seasons: { primary: 2, guard: 4 } } };
    fakeDb({ memory: memoryRows({ past: withTours }), tour_seasons: async () => ({ rows: [] }) });
    const r = await readVedarPulse(NOW);
    expect(r.unavailable).toEqual([{ source: 'tour_seasons', code: 'no_rows' }]);
    expect(byKey(r.signals).tour_seasons.past?.verdict).toMatchObject({ outcome: 'cannot_check', reason: 'no_input' });
    expect(render({ success: true, ...r })).toContain(REASON_WORDS.no_input);
  });

  it('круг «писатель → читатель»: снимок из чтения отдаёт те же числа каждой строки', async () => {
    fakeDb({ park_status: async () => { throw pgError('57014'); } });
    const read = await readVedarPulse(NOW);
    const snap = JSON.parse(JSON.stringify(snapshotOf(read, PAST_DATE))) as unknown;
    const memory = { state: 'read' as const, first_date: PAST_DATE, last_at: null, past: snap };
    for (const x of read.signals) {
      const back = pastSideOf(x.key, memory, PAST_DATE);
      if (x.value) expect(back.value, x.key).toEqual({ primary: x.value.primary, guard: x.value.guard ?? null });
      else expect(back.side, x.key).toMatchObject({ kind: 'absent', why: 'not_read', code: '57014' });
    }
    // В снимке — только числа и коды: ни подписей, ни частей, ни ключей агентов.
    const text = JSON.stringify(snap);
    for (const s of PULSE_SOURCES) expect(text).not.toContain(s.label);
    expect(text).not.toContain(STUCK.key);
    // withPast с тем же снимком: сравнение сам с собой — «не лучше» (не убыло) у переписей.
    const self = withPast(read.signals, memory, NOW + 7 * 86_400_000);
    expect(byKey(self).tour_seasons.past?.verdict).toMatchObject({ outcome: 'not_better', reason: 'not_down' });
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
    // Блок «Правки: помогло ли» (этап 5) — свой адрес под тем же началом пути.
    if (url === EDITS_URL) {
      reply = { status: 200, body: {
        success: true, measured_at: '2026-11-30T00:00:00Z', lookback_days: 60, edits: [],
        tally: { better: 0, not_better: 0, too_early: 0, cannot_check: 0 },
      } };
    } else if (url === LOOP_URL) {
      // Блок «Петля самоулучшения» внутри карточки «Пульса» — тоже свой адрес.
      reply = { status: 200, body: {
        success: true, measured_at: '2026-11-30T00:00:00Z',
        self: {
          window_days: 60, claimed: 4, judged: 3, better: 2, pending: 1,
          hand: { claimed: 0, judged: 0, better: 0, pending: 0 },
        },
        loop: judgeLoop({
          today: '2026-11-30', last_snapshot: { date: '2026-11-30' }, triage_days: { n: 0 }, hand_days: { n: 9 },
          hand_failed: { n: 1 }, gate: { streak: 0, read: 30 }, edits: { claimed: 0 },
        }),
      } };
    } else if (url.startsWith('/api/admin/agents/pulse')) reply = await pulseReply();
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
  const EDITS_URL = '/api/admin/agents/pulse/edits';
  const LOOP_URL = '/api/admin/agents/pulse/loop';
  const pulseUrls = () => urls.filter((u) => u.startsWith('/api/admin/agents/pulse') && u !== EDITS_URL && u !== LOOP_URL);
  /** Тревога самого «Пульса»: у блока петли внутри карточки тревога своя. */
  const pulseAlert = (host: Element) =>
    [...host.querySelectorAll('[role="alert"]')].find((el) => !el.closest('section[aria-label="Петля самоулучшения"]'));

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
    expect(pulseAlert(a.host)?.textContent).toContain('Пульс недоступен');
    await act(async () => { a.root.unmount(); });
    a.host.remove();

    pulseReply = async () => ({ status: 502, body: undefined });
    const b = mount();
    await act(async () => { b.root.render(createElement(PulseSection, { refreshToken: 0 })); });
    await flush();
    expect(pulseAlert(b.host)?.textContent).toContain('Пульс недоступен (HTTP 502).');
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
    // Блок правок стоит под «Пульсом» и читается так же: при открытии и по «Обновить».
    expect(host.querySelector('section[aria-label="Правки: помогло ли"]')?.textContent)
      .toContain('ни один влитый PR не назвал строку «Пульса»');
    expect(urls.filter((u) => u === EDITS_URL)).toHaveLength(2);
    // Петля самоулучшения — внутри карточки «Пульса», над таблицей: кнопка с
    // панели приводит сразу к ней. Читается при открытии и по «Обновить».
    const loop = host.querySelector('section[aria-label="Пульс Ведара"] section[aria-label="Петля самоулучшения"]');
    expect(loop?.querySelector('[role="alert"]')?.textContent).toBe('Петля разорвана на шаге 3');
    expect(loop?.textContent).toContain('2 — правок с приговором «лучше» за 60 дней, из 3 с вынесенным приговором');
    const table = host.querySelector('section[aria-label="Пульс Ведара"] .divide-y');
    expect(loop && table && (loop.compareDocumentPosition(table) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
    expect(urls.filter((u) => u === LOOP_URL)).toHaveLength(2);
    await act(async () => { root.unmount(); });
    host.remove();
  });
});
