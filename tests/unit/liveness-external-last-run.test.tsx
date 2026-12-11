/**
 * Панель «AI и автоматизации»: кроны с расписанием снаружи (П1, 11.12).
 *
 * Связка одним прогоном: объявление (`EXTERNAL_SCHEDULE`: имя агента и
 * ожидаемый период) → дверь живости (`/api/admin/agents/liveness`) → экран
 * (`OutsideCronsSection`). Экран рисуется из ответа двери, а не из выдуманных
 * данных: поле, которое дверь перестала отдавать, с экрана пропадёт и здесь.
 *
 * - расписание снаружи не подтверждается никогда (`liveness: 'unverifiable'`);
 * - у крона, который сам пишет прогоны, видна работа: последний прогон с
 *   работой, его исход и суждение по ожидаемому периоду;
 * - запись о пропуске («вне окна», «уже отправлен») прогоном с работой не
 *   считается: день без дайджеста не читается «прогон 5 минут назад, успех»;
 * - журнал не прочитался — 500, а не панель без прогонов.
 *
 * Журнал здесь подменён и SQL не исполняет: отбор «без пропусков» на настоящей
 * базе держит сцена двери живости в tests/integration/leads-followup.pg.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import React from 'react';
import { NextRequest } from 'next/server';

const queryMock = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));
vi.mock('@/lib/auth/middleware', () => ({ requireAdmin: async () => ({ id: 'admin' }) }));

import { GET } from '@/app/api/admin/agents/liveness/route';
import { OutsideCronsSection, type OutsideCrons } from '@/app/hub/admin/volcano/_AgentsClient';
import { EXTERNAL_SCHEDULE } from '@/lib/agents/cron-schedulers';

const NOW = new Date('2026-12-11T03:00:00Z');

/** Строка журнала прогонов: сколько минут назад и не пропуск ли это. */
type JournalRow = { agent_id: string; status: string; minutesAgo: number; skip?: string };
let journal: JournalRow[] = [];
/** Какое чтение журнала падает: кронов реестра или внешних. */
let failing: 'registry' | 'outside' | null = null;
const asked: Array<{ workOnly: boolean; alive: boolean; ids: string[] }> = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  journal = [];
  failing = null;
  asked.length = 0;
  queryMock.mockReset();
  // Журнал отвечает последней строкой по каждому запрошенному агенту. Чтение
  // «только работа» узнаётся по условию на `skip_reason` в запросе, чтение
  // «жив ли» — по второму параметру: пропуски, которые говорят «жив».
  queryMock.mockImplementation(async (sql: string, params: [string[], string[]?]) => {
    const ids = params[0];
    const outside = sql.includes('skip_reason');
    const aliveSkips = outside && Array.isArray(params[1]) ? params[1] : null;
    const workOnly = outside && aliveSkips === null;
    asked.push({ workOnly, alive: aliveSkips !== null, ids });
    if (failing !== null && (failing === 'outside') === outside) throw new Error('журнал не отвечает');
    const latest = new Map<string, JournalRow>();
    for (const row of journal) {
      if (!ids.includes(row.agent_id)) continue;
      if (workOnly && row.skip) continue;
      if (aliveSkips !== null && row.skip && !aliveSkips.includes(row.skip)) continue;
      const seen = latest.get(row.agent_id);
      if (!seen || row.minutesAgo < seen.minutesAgo) latest.set(row.agent_id, row);
    }
    return {
      rows: [...latest.values()].map((r) => ({
        agent_id: r.agent_id, status: r.status, started_at: new Date(NOW.getTime() - r.minutesAgo * 60_000).toISOString(),
      })),
    };
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

type External = OutsideCrons['external'][number];

async function door(): Promise<{ status: number; outside?: OutsideCrons; body: Record<string, unknown> }> {
  const res = await GET(new NextRequest('http://localhost/api/admin/agents/liveness'));
  const body = await res.json() as Record<string, unknown> & { outside?: OutsideCrons };
  return { status: res.status, outside: body.outside, body };
}

/** Дверь → экран: что администратор видит в карточке крона. */
async function shown(): Promise<{ external: Map<string, External>; card: (endpoint: string) => string }> {
  const { status, outside } = await door();
  expect(status).toBe(200);
  render(<OutsideCronsSection outside={outside!} />);
  const card = (endpoint: string): string => {
    // Адрес — в строке ярлыков, строка — в карточке крона.
    const el = screen.getByText(endpoint).parentElement?.parentElement;
    return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  };
  return { external: new Map(outside!.external.map((e) => [e.endpoint, e])), card };
}

describe('панель «Вне GitHub Actions»: дверь живости и экран', () => {
  it('крон, который пишет прогоны: последний прогон с работой, его исход и суждение — в ответе двери и на экране', async () => {
    journal = [
      { agent_id: 'leads-followup', status: 'success', minutesAgo: 12 },
      { agent_id: 'leads-followup', status: 'failed', minutesAgo: 400 },
      { agent_id: 'digest', status: 'failed', minutesAgo: 600 },
    ];
    const { external, card } = await shown();

    expect(external.get('/api/cron/leads-followup')).toEqual({
      endpoint: '/api/cron/leads-followup', note: EXTERNAL_SCHEDULE['leads-followup']!.note, writes: true,
      liveness: 'unverifiable', agent_id: 'leads-followup',
      last_run: new Date(NOW.getTime() - 12 * 60_000).toISOString(), last_status: 'success',
      minutes_since: 12, expected_every_min: 30, run_liveness: 'alive',
    });
    expect(external.get('/api/cron/digest')).toMatchObject({
      liveness: 'unverifiable', agent_id: 'digest', last_status: 'failed', minutes_since: 600, expected_every_min: 1440, run_liveness: 'alive',
    });

    const followup = card('/api/cron/leads-followup');
    expect(followup).toContain('жив');
    expect(followup).toContain('Последний прогон с работой: 12 мин назад');
    expect(followup).toContain('OK');
    expect(followup).toContain('Ждём раз в 30 мин.');
    // О расписании экран по-прежнему не судит: «жив» — про работу, не про планировщик.
    expect(followup).not.toContain('не подтверждается');

    const digest = card('/api/cron/digest');
    expect(digest).toContain('Последний прогон с работой: 10 ч назад');
    expect(digest).toContain('ошибка');
    expect(digest).toContain('Ждём раз в сутки.');
  });

  it('запись о пропуске — не прогон с работой: день без дайджеста не читается «5 минут назад, успех»', async () => {
    journal = [
      { agent_id: 'digest', status: 'success', minutesAgo: 5, skip: 'outside_window' },
      { agent_id: 'digest', status: 'success', minutesAgo: 35, skip: 'already_sent' },
      { agent_id: 'digest', status: 'failed', minutesAgo: 3 * 1440 },
    ];
    const { external, card } = await shown();
    expect(external.get('/api/cron/digest')).toMatchObject({ last_status: 'failed', minutes_since: 3 * 1440, run_liveness: 'late' });
    const digest = card('/api/cron/digest');
    expect(digest).toContain('опоздал');
    expect(digest).toContain('Последний прогон с работой: 3 дн назад');
    expect(digest).toContain('ошибка');
    expect(digest).not.toContain('5 мин назад');

    // Одни пропуски — работы в журнале нет вовсе.
    cleanup();
    journal = [{ agent_id: 'digest', status: 'success', minutesAgo: 5, skip: 'outside_window' }];
    const empty = await shown();
    expect(empty.external.get('/api/cron/digest')).toMatchObject({ last_run: null, last_status: null, minutes_since: null, run_liveness: 'never' });
    expect(empty.card('/api/cron/digest')).toContain('не запускался');
    expect(empty.card('/api/cron/digest')).toContain('Прогонов с работой в журнале нет.');
  });

  // Пороги — правило кронов реестра для разряда ops: опоздал после двух
  // периодов и 15 минут, мёртв после четырёх и 15 минут. Очередь заявок идёт
  // раз в 30 минут: 75 минут — ещё жива, 76 — опоздала, 136 — мертва.
  it.each([
    [75, 'alive', 'жив'],
    [76, 'late', 'опоздал'],
    [135, 'late', 'опоздал'],
    [136, 'dead', 'мёртв'],
  ] as const)('очередь заявок молчит %i минут — %s', async (minutesAgo, status, label) => {
    journal = [{ agent_id: 'leads-followup', status: 'success', minutesAgo }];
    const { external, card } = await shown();
    expect(external.get('/api/cron/leads-followup')).toMatchObject({ minutes_since: minutesAgo, run_liveness: status });
    expect(card('/api/cron/leads-followup')).toContain(label);
  });

  it('крон без журнала прогонов: ни последнего прогона, ни суждения — «не подтверждается»', async () => {
    journal = [{ agent_id: 'leads-followup', status: 'success', minutesAgo: 12 }];
    const { external, card } = await shown();
    expect(external.get('/api/cron/payouts')).toEqual({
      endpoint: '/api/cron/payouts', note: EXTERNAL_SCHEDULE.payouts!.note, writes: false, liveness: 'unverifiable',
    });
    const payouts = card('/api/cron/payouts');
    expect(payouts).toContain('не подтверждается');
    expect(payouts).not.toContain('Последний прогон');
    expect(payouts).not.toContain('Прогонов с работой');
    expect(payouts).not.toContain('Ждём');
  });

  it('каждый объявленный крон с журналом спрошен чтением «только работа», и ни один — общим чтением', async () => {
    await door();
    const declared = Object.values(EXTERNAL_SCHEDULE).flatMap((d) => (d.agentId ? [d.agentId] : []));
    expect(declared).toEqual(expect.arrayContaining(['leads-followup', 'digest']));
    const work = asked.filter((q) => q.workOnly);
    expect(work).toHaveLength(1);
    expect([...work[0].ids].sort()).toEqual([...declared].sort());
    const alive = asked.filter((q) => q.alive);
    expect(alive).toHaveLength(1);
    expect([...alive[0].ids].sort()).toEqual([...declared].sort());
    for (const q of asked.filter((x) => !x.workOnly && !x.alive)) {
      for (const id of declared) expect(q.ids).not.toContain(id);
    }
  });

  it('тихие часы: очередь жива, но последний прогон с работой — сбой перед ночью, а не ночной пропуск', async () => {
    // Ночная строка «успех» без работы прятала сбой прогона перед ней до утра,
    // а при удачном утре — навсегда (ревью 11.12).
    journal = [
      { agent_id: 'leads-followup', status: 'success', minutesAgo: 5, skip: 'quiet_hours' },
      { agent_id: 'leads-followup', status: 'failed', minutesAgo: 40 },
      { agent_id: 'leads-followup', status: 'success', minutesAgo: 70 },
    ];
    const { external, card } = await shown();
    expect(external.get('/api/cron/leads-followup')).toMatchObject({ last_status: 'failed', minutes_since: 40, run_liveness: 'alive' });
    expect(card('/api/cron/leads-followup')).not.toContain('OK');
    // Ночь длиннее периода: по одной работе очередь была бы «опоздавшей», а она стучится и молчит по правилу.
    journal = [
      { agent_id: 'leads-followup', status: 'success', minutesAgo: 10, skip: 'quiet_hours' },
      { agent_id: 'leads-followup', status: 'success', minutesAgo: 540 },
    ];
    cleanup();
    const night = await shown();
    expect(night.external.get('/api/cron/leads-followup')).toMatchObject({ last_status: 'success', minutes_since: 540, run_liveness: 'alive' });
    // Пропуск «вне окна» у дайджеста живым его не делает: он судится по отправке.
    journal = [
      { agent_id: 'digest', status: 'success', minutesAgo: 5, skip: 'outside_window' },
      { agent_id: 'digest', status: 'success', minutesAgo: 3000 },
    ];
    cleanup();
    const day = await shown();
    expect(day.external.get('/api/cron/digest')!.run_liveness).not.toBe('alive');
  });

  it('журнал не прочитался — 500 и причина, а не панель без прогонов', async () => {
    for (const which of ['outside', 'registry'] as const) {
      failing = which;
      const r = await door();
      expect(r.status, which).toBe(500);
      expect(r.body, which).toEqual({ success: false, error: 'журнал не отвечает' });
    }
  });
});
