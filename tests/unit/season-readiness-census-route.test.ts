// @vitest-environment node
/**
 * Пункт 0.6 плана броней: крон еженедельной переписи готовности сезона,
 * GET /api/cron/season-readiness-census.
 *
 * Маршрут вызывается настоящий, вместе с арендой окна, журналом прогонов и
 * сборкой переписи и текста. Подменены только база и отправка в Telegram.
 * База ПОМНИТ строки журнала прогонов: «уже отправлено на этой неделе»
 * читается из того, что записал предыдущий вызов, а не из заготовленного
 * ответа.
 *
 * Сети нет, модель не зовётся: подмена провайдеров считает сам импорт.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface RunRow { agent_id: string; status: string; items: number | null; error_msg: string | null; metadata: Record<string, unknown> | null }

const db = vi.hoisted(() => ({
  history: [] as RunRow[],
  /** Что ответит аренда окна: занято нами, занято другим, база не ответила. */
  lease: 'claimed' as 'claimed' | 'held' | 'unknown',
  journalBroken: false,
  historyBroken: false,
  companiesBroken: false,
  noCompanies: false,
  datesBroken: false,
  calls: [] as Array<{ sql: string; params: unknown[] }>,
}));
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
          agent_id: String(params[0]), status: String(params[1]), items: (params[5] as number | null) ?? null,
          error_msg: (params[8] as string | null) ?? null,
          metadata: params[9] ? (JSON.parse(String(params[9])) as Record<string, unknown>) : null,
        });
        return { rows: [], rowCount: 1 };
      }
      if (/metadata->>'delivered' = 'true'/.test(sql)) {
        if (db.journalBroken) throw Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });
        return rows(db.history.filter((r) =>
          r.agent_id === params[1] && r.metadata?.week === params[0] && r.metadata?.delivered === true,
        ).slice(0, 1).map(() => ({ '?column?': 1 })));
      }
      if (/AS any_day_summer/.test(sql)) {
        if (db.companiesBroken) throw Object.assign(new Error('relation "partners" does not exist'), { code: '42P01' });
        if (db.noCompanies) return rows([]);
        return rows([
          { partner_id: 'p-1', name: 'Вулкан-Тур', live_tours: 3, any_day_summer: 0, any_day_no_season: 0, telegram_chat_id: null, user_telegram_id: null, max_chat_id: 7001, has_account: true, settings_recorded: true, auto_confirm: false },
          { partner_id: 'p-2', name: 'Гейзер', live_tours: 1, any_day_summer: 1, any_day_no_season: 0, telegram_chat_id: 12, user_telegram_id: null, max_chat_id: null, has_account: true, settings_recorded: false, auto_confirm: null },
        ]);
      }
      if (/AS origin/.test(sql)) {
        if (db.datesBroken) throw Object.assign(new Error('statement timeout'), { code: '57014' });
        return rows([{ partner_id: 'p-1', origin: 'operator_chat', dates: 6, tours: 2 }]);
      }
      if (/AS new_over_24h/.test(sql)) {
        return rows([{ partner_id: 'p-1', new_over_24h: 1, new_next_days: 0, paid_without_paid_at: 0, consent_api: 0, test_bookings: 0 }]);
      }
      if (/HAVING COUNT\(\*\) >= 2/.test(sql)) return rows([]);
      if (/AS responded_at/.test(sql)) return rows([]);
      throw new Error(`неожиданный запрос: ${sql.slice(0, 80)}`);
    },
  },
}));

const tgSend = vi.hoisted(() => vi.fn(async (..._a: unknown[]): Promise<{ ok: true } | { ok: false; reason: string }> => ({ ok: true })));
vi.mock('@/lib/notifications/tg-send', () => ({ tgSend: (...a: unknown[]) => tgSend(...a) }));

// Перепись модель не зовёт. Пустая подмена: импорт считается, а обращение к
// любому имени из неё vitest превращает в ошибку.
vi.mock('@/lib/ai/providers', () => {
  providers.imports += 1;
  return {};
});

import { GET } from '@/app/api/cron/season-readiness-census/route';
import { SEASON_READINESS_AGENT_ID } from '@/lib/bookings/season-readiness-census';

const SECRET = 'cron-test';
const OWNER_CHAT = '555000111';
/** Понедельник 07.12.2026, 10:12 по Камчатке — внутри окна 10:00–13:00. */
const IN_WINDOW = '2026-12-06T22:12:00Z';
const call = (path = '/api/cron/season-readiness-census', secret: string | null = SECRET) =>
  GET(new Request(`https://vedarai.ru${path}`, { headers: secret === null ? {} : { authorization: `Bearer ${secret}` } }));
/** Пульс крона пишется без ожидания — даём записи дойти до «базы». */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const runs = () => db.history.filter((r) => r.agent_id === SEASON_READINESS_AGENT_ID);
const sqls = () => db.calls.map((c) => c.sql);
const censusQueries = () => sqls().filter((s) => /AS any_day_summer|AS origin|AS new_over_24h|AS responded_at/.test(s));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(IN_WINDOW));
  vi.stubEnv('CRON_SECRET', SECRET);
  vi.stubEnv('TELEGRAM_OWNER_ID', OWNER_CHAT);
  db.history.length = 0;
  db.calls.length = 0;
  Object.assign(db, { lease: 'claimed', journalBroken: false, historyBroken: false, companiesBroken: false, noCompanies: false, datesBroken: false });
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
      expect((await call('/api/cron/season-readiness-census', secret)).status).toBe(401);
      expect((await call('/api/cron/season-readiness-census?dry=1', secret)).status).toBe(401);
    }
    await settle();
    expect(db.calls).toHaveLength(0);
    expect(tgSend).not.toHaveBeenCalled();
  });

  it('секрет на сервере не задан — 500, а не открытая дверь', async () => {
    vi.stubEnv('CRON_SECRET', '');
    expect((await call()).status).toBe(500);
    expect(db.calls).toHaveLength(0);
    expect(tgSend).not.toHaveBeenCalled();
  });
});

describe('пропуски названы', () => {
  it('окно занято другим планировщиком — тело аренды, перепись не читается', async () => {
    db.lease = 'held';
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, skipped: 'lease_held', agent_id: SEASON_READINESS_AGENT_ID, window_min: 30 });
    await settle();
    expect(tgSend).not.toHaveBeenCalled();
    expect(runs()).toHaveLength(0);
    expect(censusQueries()).toHaveLength(0);
  });

  it('аренда не ответила — работаем: от дубля держит отметка «отправлено»', async () => {
    db.lease = 'unknown';
    const res = await call();
    expect(await res.json()).toMatchObject({ ok: true, delivered: true });
    expect(tgSend).toHaveBeenCalledTimes(1);
  });

  it('вне окна — «outside_window»: ни журнала, ни переписи, ни отправки', async () => {
    for (const at of ['2026-12-06T21:59:00Z', '2026-12-07T01:00:00Z', '2026-12-07T22:12:00Z']) {
      db.calls.length = 0;
      vi.setSystemTime(new Date(at));
      const res = await call();
      expect(await res.json()).toEqual({ ok: true, skipped: 'outside_window' });
      expect(censusQueries()).toHaveLength(0);
      expect(sqls().some((s) => /metadata->>'delivered'/.test(s))).toBe(false);
    }
    await settle();
    expect(tgSend).not.toHaveBeenCalled();
    expect(runs().map((r) => r.metadata)).toEqual(Array(3).fill({ skip_reason: 'outside_window' }));
  });
});

describe('отправка раз в неделю', () => {
  it('в окне — одно сообщение владельцу, затем отметка; в ответе и журнале только числа', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      ok: true, delivered: true, week: '2026-12-07', marked: true, failures: [],
      companies: 2, meets_goal: 2, goal_origin_not_recorded: 0, channel_max: 1, channel_telegram_only: 1, auto_confirm_on: 0,
      new_over_24h: 1, failed_measures: 0,
    });

    expect(tgSend).toHaveBeenCalledTimes(1);
    const [scope, text, opts] = tgSend.mock.calls[0] as [string, string, { chatId: string }];
    expect(scope).toBe('season-readiness-census');
    expect(opts).toEqual({ chatId: OWNER_CHAT });
    expect(text).toContain('<b>Готовность к лету 2027</b>');
    expect(text).toContain('<b>Вулкан-Тур</b>');
    expect(text).toContain('Сейчас: 2 из 2.');

    expect(runs()).toEqual([{
      agent_id: SEASON_READINESS_AGENT_ID, status: 'success', items: 2, error_msg: null,
      metadata: {
        week: '2026-12-07', delivered: true, companies: 2, meets_goal: 2, goal_origin_not_recorded: 0, channel_max: 1,
        channel_telegram_only: 1, auto_confirm_on: 0, new_over_24h: 1, failed_measures: 0,
      },
    }]);
    // Названий компаний нет ни в ответе крона (он печатается в лог Actions), ни в журнале.
    expect(JSON.stringify(body)).not.toMatch(/Вулкан|Гейзер/);
    expect(JSON.stringify(runs())).not.toMatch(/Вулкан|Гейзер/);
    expect(providers.imports).toBe(0);
  });

  it('второй вызов на той же неделе — «already_sent», второго сообщения нет, перепись не читается', async () => {
    await call();
    vi.setSystemTime(new Date('2026-12-06T22:42:00Z')); // следующее получасовое окно
    db.calls.length = 0;
    const res = await call();
    expect(await res.json()).toEqual({ ok: true, skipped: 'already_sent', week: '2026-12-07' });
    expect(tgSend).toHaveBeenCalledTimes(1);
    expect(censusQueries()).toHaveLength(0);
    await settle();
    expect(runs().at(-1)).toMatchObject({ status: 'success', metadata: { skip_reason: 'already_sent', week: '2026-12-07' } });
  });

  it('пропуски «вне окна» и «уже отправлено» отметкой отправки не считаются', async () => {
    vi.setSystemTime(new Date('2026-12-06T21:30:00Z')); // пн 09:30 КМЧ — рано
    await call();
    await settle();
    vi.setSystemTime(new Date(IN_WINDOW));
    expect(await (await call()).json()).toMatchObject({ delivered: true });
    expect(tgSend).toHaveBeenCalledTimes(1);
  });

  it('на следующей неделе перепись уходит снова', async () => {
    await call();
    vi.setSystemTime(new Date('2026-12-13T22:12:00Z')); // пн 14.12 10:12 КМЧ
    expect(await (await call()).json()).toMatchObject({ ok: true, delivered: true, week: '2026-12-14' });
    expect(tgSend).toHaveBeenCalledTimes(2);
  });

  it('замер не прочитался — перепись уходит с названным отказом, прогон partial', async () => {
    db.datesBroken = true;
    const res = await call();
    expect(await res.json()).toMatchObject({ ok: true, delivered: true, failures: ['летние даты'] });
    const [, text] = tgSend.mock.calls[0] as [string, string];
    expect(text).toContain('Не прочитано: летние даты. Это отказ замера, а не ноль.');
    // Число из непрочитанного замера — null, а не ноль: и в журнале, и в ответе крона.
    expect(runs()[0]).toMatchObject({
      status: 'partial', error_msg: 'не прочитано: летние даты',
      metadata: { delivered: true, failed_measures: 1, meets_goal: null, goal_origin_not_recorded: null, new_over_24h: 1 },
    });
  });
});

describe('отказы — не «отправлено»', () => {
  it('журнал отправок не прочитался — не шлём, 502, прогон failed', async () => {
    db.journalBroken = true;
    const res = await call();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ ok: false, error: 'Журнал отправок не прочитался' });
    expect(tgSend).not.toHaveBeenCalled();
    expect(censusQueries()).toHaveLength(0);
    await settle();
    expect(runs()).toEqual([{
      agent_id: SEASON_READINESS_AGENT_ID, status: 'failed', items: null, error_msg: 'журнал отправок не прочитался: sqlstate=57014',
      metadata: { week: '2026-12-07', delivered: false },
    }]);
  });

  it('список компаний не прочитался — 502, failed с SQLSTATE, ничего не отправлено', async () => {
    db.companiesBroken = true;
    const res = await call();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ ok: false, error: 'Список компаний не прочитался' });
    expect(tgSend).not.toHaveBeenCalled();
    await settle();
    expect(runs()).toEqual([expect.objectContaining({
      status: 'failed', error_msg: 'список компаний не прочитался: sqlstate=42P01', metadata: { week: '2026-12-07', delivered: false },
    })]);
  });

  it('компаний на витрине ноль — не «всё в порядке»: 502, failed, пустая перепись не уходит', async () => {
    db.noCompanies = true;
    const res = await call();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ ok: false, error: 'Компаний с турами на витрине нет' });
    expect(tgSend).not.toHaveBeenCalled();
    await settle();
    expect(runs()).toEqual([expect.objectContaining({ status: 'failed', metadata: { week: '2026-12-07', delivered: false } })]);
  });

  it('Telegram не принял — 502 и failed без отметки; следующий вызов шлёт снова', async () => {
    tgSend.mockResolvedValueOnce({ ok: false, reason: 'Telegram ответил 429' });
    const res = await call();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ ok: false, reason: 'Telegram ответил 429' });
    await settle();
    expect(runs()).toEqual([expect.objectContaining({
      status: 'failed', error_msg: 'Telegram ответил 429', metadata: { week: '2026-12-07', delivered: false },
    })]);

    vi.setSystemTime(new Date('2026-12-06T22:42:00Z'));
    expect(await (await call()).json()).toMatchObject({ ok: true, delivered: true });
    expect(tgSend).toHaveBeenCalledTimes(2);
  });

  it('отправка бросила исключение — 502, failed, отметки нет, текста ошибки в ответе нет', async () => {
    tgSend.mockRejectedValueOnce(new Error('socket hang up 10.0.0.7'));
    const res = await call();
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).toEqual({ ok: false, error: 'Перепись не отправлена' });
    expect(JSON.stringify(body)).not.toContain('10.0.0.7');
    await settle();
    expect(runs()).toEqual([expect.objectContaining({ status: 'failed', metadata: { week: '2026-12-07', delivered: false } })]);
  });

  it('Telegram принял, а отметка не записалась — ответ говорит об этом; следующий вызов пришлёт ещё раз', async () => {
    db.historyBroken = true;
    const res = await call();
    expect(await res.json()).toMatchObject({ ok: true, delivered: true, marked: false });
    expect(runs()).toHaveLength(0);
    db.historyBroken = false;
    vi.setSystemTime(new Date('2026-12-06T22:42:00Z'));
    expect(await (await call()).json()).toMatchObject({ delivered: true, marked: true });
    expect(tgSend).toHaveBeenCalledTimes(2);
  });
});

describe('пробный прогон ?dry=1', () => {
  it('перепись и текст в ответе; ничего не отправлено, окно не занято, в журнал ничего не записано', async () => {
    const res = await call('/api/cron/season-readiness-census?dry=1');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, dry: true });
    expect(body.census.companies.map((c: { name: string }) => c.name)).toEqual(['Вулкан-Тур', 'Гейзер']);
    expect(body.text).toContain('<b>Гейзер</b>');
    await settle();
    expect(tgSend).not.toHaveBeenCalled();
    expect(sqls().some((s) => /cron_leases|INSERT/.test(s))).toBe(false);
    expect(db.history).toHaveLength(0);
  });

  it('работает вне окна и после настоящей отправки — и её не отменяет', async () => {
    vi.setSystemTime(new Date('2026-12-08T05:00:00Z'));
    expect((await (await call('/api/cron/season-readiness-census?dry=1')).json()).dry).toBe(true);
    vi.setSystemTime(new Date(IN_WINDOW));
    await call('/api/cron/season-readiness-census?dry=1');
    expect(await (await call()).json()).toMatchObject({ delivered: true });
    expect(tgSend).toHaveBeenCalledTimes(1);
    // После настоящей отправки пробный вызов по-прежнему собирает перепись и ничего не шлёт.
    const after = await (await call('/api/cron/season-readiness-census?dry=1')).json();
    expect(after).toMatchObject({ ok: true, dry: true });
    expect(after.text).toContain('<b>Гейзер</b>');
    await settle();
    expect(tgSend).toHaveBeenCalledTimes(1);
  });

  it('список компаний не прочитался — 502 без подробностей', async () => {
    db.companiesBroken = true;
    const res = await call('/api/cron/season-readiness-census?dry=1');
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ ok: false, dry: true, error: 'Перепись не собрана' });
  });
});
