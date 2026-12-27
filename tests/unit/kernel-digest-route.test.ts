// @vitest-environment node
/**
 * Шаг 5 серии «ядро» (30.11): крон утренней сводки ядра,
 * GET /api/cron/kernel-digest.
 *
 * Маршрут вызывается настоящий, вместе с арендой окна, журналом прогонов и
 * сборкой текста. Подменены только база и отправка в Telegram. База здесь
 * ПОМНИТ строки журнала прогонов: «уже отправлено» читается из того, что
 * записал предыдущий вызов, а не из заготовленного ответа.
 *
 * Сети нет, модель не зовётся: подмена провайдеров считает сам импорт.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface RunRow { agent_id: string; status: string; error_msg: string | null; metadata: Record<string, unknown> | null }

const db = vi.hoisted(() => ({
  history: [] as RunRow[],
  /** Что ответит аренда окна: занято нами, занято другим, база не ответила. */
  lease: 'claimed' as 'claimed' | 'held' | 'unknown',
  journalBroken: false,
  /** Журнал прогонов не принимает запись. */
  historyBroken: false,
  calls: [] as Array<{ sql: string; params: unknown[] }>,
}));
/** Счётчик, а не vi.fn(): историю вызовов vitest чистит перед каждым тестом, а модуль грузится раньше. */
const providers = vi.hoisted(() => ({ imports: 0 }));

vi.mock('@/lib/db-pool', () => ({
  pool: {
    query: async (sql: string, params: unknown[] = []) => {
      db.calls.push({ sql, params });
      const rows = (r: unknown[]) => ({ rows: r, rowCount: r.length });
      if (/INSERT INTO cron_leases/.test(sql)) {
        if (db.lease === 'unknown') throw new Error('connection terminated');
        return { rows: [], rowCount: db.lease === 'claimed' ? 1 : 0 };
      }
      if (/INSERT INTO agent_run_history/.test(sql)) {
        if (db.historyBroken) throw Object.assign(new Error('could not extend file'), { code: '53100' });
        db.history.push({
          agent_id: String(params[0]), status: String(params[1]), error_msg: (params[8] as string | null) ?? null,
          metadata: params[9] ? (JSON.parse(String(params[9])) as Record<string, unknown>) : null,
        });
        return { rows: [], rowCount: 1 };
      }
      // День последнего снимка «Пульса» — первый шаг петли самоулучшения.
      if (/MAX\(h\.metadata->>'pulse_date'\)/.test(sql)) return rows([{ last_date: '2026-12-01' }]);
      if (/metadata->>'delivered' = 'true'/.test(sql)) {
        if (db.journalBroken) throw Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });
        return rows(db.history.filter((r) =>
          r.agent_id === params[1] && r.metadata?.digest_date === params[0] && r.metadata?.delivered === true,
        ).slice(0, 1).map(() => ({ '?column?': 1 })));
      }
      // Строка о туристах: новые заявки и три запроса строк «Пульса».
      if (/AS bookings_day/.test(sql)) {
        return rows([{ bookings_day: 0, bookings_week: 2, leads_day: 1, leads_week: 3, stays_day: 0, stays_week: 0 }]);
      }
      if (/AS bookings_unanswered/.test(sql)) {
        return rows([{ bookings_total: 4, bookings_unanswered: 1, leads_total: 6, leads_unanswered: 0, stays_total: 0, stays_unanswered: 0 }]);
      }
      if (/FROM answer_notices/.test(sql)) return rows([{ reason: 'seats', n: 2 }]);
      if (/FROM other_offer_asks/.test(sql)) return rows([{ asked: 0, taken: 0, told: 0 }]);
      if (/make_interval\(days/.test(sql)) {
        return rows([{ agent_id: 'scout-digest', runs: 2, ok: 2, partial: 0, failed: 0, measured_runs: 2, productive_runs: 2, items_processed: 40, items_created: 20, llm_calls: 3, cost_usd: 0.1, last_run: null, last_productive: null }]);
      }
      if (/state = 'awaiting_merge'/.test(sql)) return rows([{ n: 0 }]);
      if (/FROM llm_usage_log/.test(sql)) {
        return rows([{ day_start: new Date('2026-11-30T21:00:00Z'), prev_spent: '1.24', today_spent: '0.03', prev_unpriced: 0, today_unpriced: 0, prev_runner: '0.8', today_runner: '0' }]);
      }
      if (/llm-budget-stop:/.test(sql)) return rows([{ which: 'prev', stop_at: null, agents_denied: 0 }, { which: 'today', stop_at: null, agents_denied: 0 }]);
      if (/FROM agent_events|FROM agent_effects|FROM agent_run_history|FROM agent_tasks/.test(sql)) return rows([]);
      throw new Error(`неожиданный запрос: ${sql.slice(0, 80)}`);
    },
  },
}));

/**
 * GitHub для петли самоулучшения подменён на уровне запроса: сам читатель
 * петли — настоящий, и запрет на импорт провайдеров ниже судит и его.
 */
const gh = vi.hoisted(() => ({
  /** Сколько дней назад рука запускалась успешно. */
  handDays: 0,
  handFailures: 0,
  /** Исходы последних прогонов проверки защищённых зон, свежие первыми. */
  gate: ['success'] as string[],
  down: false,
  urls: [] as string[],
}));
vi.mock('@/lib/agents/evo/github-fetch', () => ({
  githubFetch: async (url: string) => {
    gh.urls.push(url);
    if (gh.down) throw new TypeError('fetch failed');
    const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as unknown as Response;
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    if (url.includes('/search/issues')) return json({ total_count: 0, incomplete_results: false, items: [] });
    if (url.includes('/jobs?')) return json({ jobs: [{ steps: [{ name: 'Run Claude', conclusion: 'success' }] }] });
    if (url.includes('/runs?status=completed')) return json({ total_count: 2500, workflow_runs: gh.gate.map((conclusion) => ({ conclusion })) });
    if (url.includes('/runs?status=success')) {
      const days = url.includes('/claude.yml/') ? gh.handDays : 0;
      return json({ total_count: 9, workflow_runs: [{ id: 1, event: 'issues', updated_at: at(days) }] });
    }
    if (url.includes('/runs?status=failure')) {
      const n = url.includes('/claude.yml/') ? gh.handFailures : 0;
      return json({ total_count: n, workflow_runs: Array.from({ length: n }, () => ({ event: 'issues' })) });
    }
    return json([]);
  },
}));

const tgSend = vi.hoisted(() => vi.fn(async (..._a: unknown[]): Promise<{ ok: true } | { ok: false; reason: string }> => ({ ok: true })));
vi.mock('@/lib/notifications/tg-send', () => ({ tgSend: (...a: unknown[]) => tgSend(...a) }));

// Сводка модель не зовёт. Пустая подмена: импорт считается, а обращение к
// любому имени из неё vitest превращает в ошибку.
vi.mock('@/lib/ai/providers', () => {
  providers.imports += 1;
  return {};
});

import { GET } from '@/app/api/cron/kernel-digest/route';
import { KERNEL_DIGEST_AGENT_ID } from '@/lib/agents/kernel-digest';
import { resetPulseGitHubCache } from '@/lib/agents/pulse/pulse-github';
import { resetPulseEditsCache } from '@/lib/agents/pulse/pulse-edits-read';

const SECRET = 'cron-test';
const OWNER_CHAT = '555000111';
/** 01.12 09:12 по Камчатке — внутри окна 08:30–12:00. */
const IN_WINDOW = '2026-11-30T21:12:00Z';
const call = (path = '/api/cron/kernel-digest', secret: string | null = SECRET) =>
  GET(new Request(`https://vedarai.ru${path}`, { headers: secret === null ? {} : { authorization: `Bearer ${secret}` } }));
/** Пульс крона пишется без ожидания — даём записи дойти до «базы». */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const digestRuns = () => db.history.filter((r) => r.agent_id === KERNEL_DIGEST_AGENT_ID);
const sqls = () => db.calls.map((c) => c.sql);
const dataQueries = () => sqls().filter((s) => /FROM agent_events|FROM agent_effects|FROM llm_usage_log|make_interval\(days|ROW_NUMBER\(\)/.test(s));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(IN_WINDOW));
  vi.stubEnv('CRON_SECRET', SECRET);
  vi.stubEnv('TELEGRAM_OWNER_ID', OWNER_CHAT);
  vi.stubEnv('KERNEL_DIGEST', '');
  db.history.length = 0;
  db.calls.length = 0;
  db.lease = 'claimed';
  db.journalBroken = false;
  db.historyBroken = false;
  Object.assign(gh, { handDays: 0, handFailures: 0, gate: ['success'], down: false });
  gh.urls.length = 0;
  resetPulseGitHubCache();
  resetPulseEditsCache();
  tgSend.mockReset().mockResolvedValue({ ok: true });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('доступ', () => {
  it('без секрета и с чужим секретом — 401, ничего не читается и не уходит', async () => {
    for (const secret of [null, 'wrong-secret']) {
      const res = await call('/api/cron/kernel-digest', secret);
      expect(res.status).toBe(401);
    }
    await settle();
    expect(db.calls).toHaveLength(0);
    expect(tgSend).not.toHaveBeenCalled();
  });

  it('секрет на сервере не задан — 500, а не открытая дверь', async () => {
    vi.stubEnv('CRON_SECRET', '');
    const res = await call();
    expect(res.status).toBe(500);
    expect(tgSend).not.toHaveBeenCalled();
  });
});

describe('пропуски названы', () => {
  it('KERNEL_DIGEST=off — «disabled»: ни аренды, ни чтения, ни отправки', async () => {
    vi.stubEnv('KERNEL_DIGEST', ' OFF ');
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, skipped: 'disabled' });
    await settle();
    expect(tgSend).not.toHaveBeenCalled();
    expect(sqls().some((s) => /cron_leases/.test(s))).toBe(false);
    expect(dataQueries()).toHaveLength(0);
    expect(digestRuns()).toEqual([expect.objectContaining({ status: 'success', metadata: { skip_reason: 'disabled' } })]);
  });

  it('окно занято другим планировщиком — тело аренды, строки прогона нет', async () => {
    db.lease = 'held';
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, skipped: 'lease_held', agent_id: KERNEL_DIGEST_AGENT_ID, window_min: 30 });
    await settle();
    expect(tgSend).not.toHaveBeenCalled();
    expect(digestRuns()).toHaveLength(0);
    expect(dataQueries()).toHaveLength(0);
  });

  it('аренда не ответила — работаем: от дубля держит отметка «отправлено»', async () => {
    db.lease = 'unknown';
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, delivered: true });
    expect(tgSend).toHaveBeenCalledTimes(1);
  });

  it('вне окна — «outside_window»: данные не читаются, ничего не уходит', async () => {
    for (const at of ['2026-11-30T20:29:00Z', '2026-12-01T00:00:00Z', '2026-12-01T09:00:00Z']) {
      db.calls.length = 0;
      vi.setSystemTime(new Date(at));
      const res = await call();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, skipped: 'outside_window' });
      expect(dataQueries()).toHaveLength(0);
      expect(sqls().some((s) => /metadata->>'delivered'/.test(s))).toBe(false);
    }
    await settle();
    expect(tgSend).not.toHaveBeenCalled();
    expect(digestRuns().map((r) => r.metadata)).toEqual(Array(3).fill({ skip_reason: 'outside_window' }));
  });
});

describe('отправка раз в камчатские сутки', () => {
  it('в окне — одно сообщение владельцу, затем отметка; текста в ответе и в журнале нет', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true, delivered: true, quiet: true, digest_date: '2026-12-01', marked: true });

    expect(tgSend).toHaveBeenCalledTimes(1);
    const [scope, text, opts] = tgSend.mock.calls[0] as [string, string, { chatId: string }];
    expect(scope).toBe('kernel-digest');
    expect(opts).toEqual({ chatId: OWNER_CHAT });
    expect(text).toContain('всё штатно');
    expect(text).toContain('$1.24 из $5.00');
    // Первая строка — заявки туристов, только числа.
    expect(text.split('\n')[0]).toBe(
      'Туристы: заявок за сутки 1, за 7 дней 5 (брони туров 2, заявки 3, жильё 0). '
      + 'Без ответа дольше 48 часов: 1 из 10 за 30 дней. Отказов продавцов за 7 дней: 2.',
    );

    // Отметка записана до ответа крона: ждать фоновую запись не нужно.
    expect(digestRuns()).toEqual([{
      agent_id: KERNEL_DIGEST_AGENT_ID, status: 'success', error_msg: null,
      metadata: {
        digest_date: '2026-12-01', delivered: true, quiet: true, denied_groups: 0, broken: 0, read_failures: 0,
        loop_broken: 0, loop_unknown: 0,
      },
    }]);
    expect(JSON.stringify(body)).not.toContain('штатно');
    expect(JSON.stringify(digestRuns())).not.toContain('штатно');
    // Петля замкнута — о ней в сводке ни слова.
    expect(text).not.toContain('Петля');
  });

  it('обе поломки 04.12 — рука молчит, проверка зон не запускается: сводка называет оба шага', async () => {
    Object.assign(gh, { handDays: 14, handFailures: 2, gate: Array.from({ length: 30 }, () => 'startup_failure') });
    const res = await call();
    expect(res.status).toBe(200);
    const [, text] = tgSend.mock.calls[0] as [string, string];
    expect(text).toContain('всё штатно');
    expect(text).toContain('Петля самоулучшения разорвана на шагах 3, 4:');
    expect(text).toContain('• шаг 3 («Берёт рука»): у руки нет успешного запуска 14 дн., отказов за 7 дней: 2');
    expect(text).toContain('• шаг 4 («Правка под замком»): проверка защищённых зон не запускается: последних прогонов подряд — не меньше 30');
    expect(digestRuns()[0].metadata).toMatchObject({ delivered: true, loop_broken: 2, loop_unknown: 0 });
    // Проверка зон спрошена одним запросом о завершённых прогонах.
    expect(gh.urls.filter((u) => u.includes('/actions/workflows/protected-zones.yml/runs?status=completed'))).toHaveLength(1);
  });

  it('GitHub недоступен — сводка всё равно уходит, шаги названы непрочитанными', async () => {
    gh.down = true;
    const res = await call();
    expect(res.status).toBe(200);
    expect(tgSend).toHaveBeenCalledTimes(1);
    const [, text] = tgSend.mock.calls[0] as [string, string];
    expect(text).toContain('всё штатно');
    expect(text).toContain('Петля самоулучшения: не прочитано — шаг 2');
    expect(text).toContain('github_network');
    expect(text).not.toContain('разорвана');
    expect(digestRuns()[0].metadata).toMatchObject({ delivered: true, loop_broken: 0, loop_unknown: 4 });
  });

  it('второй вызов в те же камчатские сутки — «already_sent», второго сообщения нет', async () => {
    await call();
    vi.setSystemTime(new Date('2026-11-30T21:42:00Z')); // следующее получасовое окно, 09:42 КМЧ
    db.calls.length = 0;
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, skipped: 'already_sent', digest_date: '2026-12-01' });
    expect(tgSend).toHaveBeenCalledTimes(1);
    expect(dataQueries()).toHaveLength(0);
    await settle();
    expect(digestRuns().at(-1)).toMatchObject({ status: 'success', metadata: { skip_reason: 'already_sent', digest_date: '2026-12-01' } });
  });

  it('пропуски «вне окна» и «уже отправлено» отметкой отправки не считаются', async () => {
    vi.setSystemTime(new Date('2026-11-30T20:12:00Z')); // 08:12 КМЧ — рано
    await call();
    await settle();
    vi.setSystemTime(new Date(IN_WINDOW));
    expect(await (await call()).json()).toMatchObject({ delivered: true });
    expect(tgSend).toHaveBeenCalledTimes(1);
  });

  it('на следующие камчатские сутки сводка уходит снова', async () => {
    await call();
    vi.setSystemTime(new Date('2026-12-01T21:12:00Z')); // 02.12 09:12 КМЧ
    const res = await call();
    expect(await res.json()).toMatchObject({ ok: true, delivered: true, digest_date: '2026-12-02' });
    expect(tgSend).toHaveBeenCalledTimes(2);
  });
});

describe('отказы — не «отправлено»', () => {
  it('журнал отправок не прочитался — не шлём, 502, прогон failed', async () => {
    db.journalBroken = true;
    const res = await call();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ ok: false, error: 'Журнал отправок не прочитался' });
    expect(tgSend).not.toHaveBeenCalled();
    expect(dataQueries()).toHaveLength(0);
    await settle();
    expect(digestRuns()).toEqual([{
      agent_id: KERNEL_DIGEST_AGENT_ID, status: 'failed', error_msg: 'журнал отправок не прочитался: sqlstate=57014',
      metadata: { digest_date: '2026-12-01', delivered: false },
    }]);
  });

  it('Telegram не принял — 502 и failed без отметки; следующий вызов шлёт снова', async () => {
    tgSend.mockResolvedValueOnce({ ok: false, reason: 'Telegram ответил 429' });
    const res = await call();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ ok: false, reason: 'Telegram ответил 429' });
    await settle();
    expect(digestRuns()).toEqual([{
      agent_id: KERNEL_DIGEST_AGENT_ID, status: 'failed', error_msg: 'Telegram ответил 429',
      metadata: { digest_date: '2026-12-01', delivered: false },
    }]);
    expect(digestRuns().some((r) => r.metadata?.delivered === true)).toBe(false);

    vi.setSystemTime(new Date('2026-11-30T21:42:00Z'));
    const again = await call();
    expect(await again.json()).toMatchObject({ ok: true, delivered: true });
    expect(tgSend).toHaveBeenCalledTimes(2);
  });

  it('Telegram принял, а отметка не записалась — ответ говорит об этом; следующий вызов пришлёт сводку ещё раз', async () => {
    db.historyBroken = true;
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, delivered: true, quiet: true, digest_date: '2026-12-01', marked: false });
    expect(tgSend).toHaveBeenCalledTimes(1);
    expect(digestRuns()).toHaveLength(0);

    // Известное окно: отметки нет — получас спустя сводка уйдёт повторно.
    db.historyBroken = false;
    vi.setSystemTime(new Date('2026-11-30T21:42:00Z'));
    expect(await (await call()).json()).toMatchObject({ delivered: true, marked: true });
    expect(tgSend).toHaveBeenCalledTimes(2);
  });

  it('отправка бросила исключение — 502, failed, отметки нет, текста ошибки в ответе нет', async () => {
    tgSend.mockRejectedValueOnce(new Error('socket hang up 10.0.0.7'));
    const res = await call();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ ok: false, error: 'Сводка не собрана' });
    await settle();
    expect(digestRuns()).toEqual([expect.objectContaining({ status: 'failed', metadata: { digest_date: '2026-12-01', delivered: false } })]);
  });
});

describe('пробный прогон ?dry=1', () => {
  it('текст в ответе; ничего не отправлено, окно не занято, в журнал ничего не записано', async () => {
    const res = await call('/api/cron/kernel-digest?dry=1');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, dry: true, quiet: true });
    expect(body.text).toContain('всё штатно');
    await settle();
    expect(tgSend).not.toHaveBeenCalled();
    expect(sqls().some((s) => /cron_leases/.test(s))).toBe(false);
    expect(sqls().some((s) => /INSERT/.test(s))).toBe(false);
    expect(db.history).toHaveLength(0);
  });

  it('работает и вне окна, и после настоящей отправки — и её не отменяет', async () => {
    vi.setSystemTime(new Date('2026-12-01T05:00:00Z')); // 17:00 КМЧ
    expect((await (await call('/api/cron/kernel-digest?dry=1')).json()).dry).toBe(true);
    vi.setSystemTime(new Date(IN_WINDOW));
    await call('/api/cron/kernel-digest?dry=1');
    expect(await (await call()).json()).toMatchObject({ delivered: true });
    expect(tgSend).toHaveBeenCalledTimes(1);
  });

  it('без секрета пробный прогон закрыт', async () => {
    const res = await call('/api/cron/kernel-digest?dry=1', null);
    expect(res.status).toBe(401);
    expect(JSON.stringify(await res.json())).not.toContain('штатно');
  });

  it('выключатель закрывает и пробный прогон', async () => {
    vi.stubEnv('KERNEL_DIGEST', 'off');
    expect(await (await call('/api/cron/kernel-digest?dry=1')).json()).toEqual({ ok: true, skipped: 'disabled' });
  });
});

describe('что маршрут спрашивает у базы', () => {
  it('исполненное и провалы — по событию перехода и to_state, не по updated_at', async () => {
    await call();
    const transitions = db.calls.filter((c) => /event_type = 'transition'/.test(c.sql));
    expect(transitions.map((c) => c.params)).toEqual([['succeeded'], ['failed_terminal']]);
    for (const c of transitions) expect(c.sql).toMatch(/e\.to_state = \$1/);
    expect(sqls().join('\n')).not.toContain('updated_at');
  });

  it('траты — фильтром стопа, раннер отдельной суммой', async () => {
    await call();
    const spend = sqls().find((s) => /FROM llm_usage_log/.test(s))!;
    expect(spend).toContain("spent_where IS DISTINCT FROM 'runner'");
    expect(spend).toContain("spent_where = 'runner'");
    expect(spend).toMatch(/AS prev_runner/);
    expect(spend).toMatch(/AS today_runner/);
  });

  it('модель не зовётся: провайдеры не импортированы вовсе', async () => {
    await call();
    await call('/api/cron/kernel-digest?dry=1');
    expect(providers.imports).toBe(0);
  });
});
