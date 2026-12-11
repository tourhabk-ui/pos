// @vitest-environment node
/**
 * Состояние очереди заявок без адресата в `source_data` и правило «одна заявка
 * не останавливает очередь для остальных» (lib/leads/followup-state, проверка
 * 11.12).
 *
 * `source_data` публичной формы — свободный ввод, и очередь хранит в нём же
 * своё состояние. До 11.12 ключ не той формы ронял прогон на этой заявке, и до
 * заявок новее очередь не доходила, пока «кривая» не старела. Здесь судится
 * вызовом: чтение состояния (`queueStateOf`) и сам прогон крона на подменённой
 * базе. Что запись состояния ложится в пустой `source_data`, что отбор не
 * падает на значениях не того вида и что компания без `slug` получает заявку
 * один раз — на настоящем PostgreSQL, tests/integration/leads-followup.pg.test.ts.
 * Дверь создания заявки — tests/unit/lead-entry-stamp.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const queryMock = vi.fn();
// Рассылка очереди выключена до подсчёта накопленных заявок (lib/leads/followup-switch);
// здесь судится работа включённой очереди. Выключенную держит tests/unit/leads-followup-switch.test.ts.
vi.mock('@/lib/leads/followup-switch', () => ({ LEADS_FOLLOWUP_SENDS: true }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => queryMock(...a) } }));
const alertMock = vi.fn();
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: (...a: unknown[]) => alertMock(...a) }));
const noticeMock = vi.fn();
vi.mock('@/lib/partners/notice', () => ({ sendPartnerNotice: (...a: unknown[]) => noticeMock(...a) }));
vi.mock('@/lib/crm/events', () => ({ recordSourceEventQuietly: vi.fn() }));
vi.mock('@/lib/config', () => ({ getPublicBaseUrl: () => 'https://vedarai.ru' }));
const claimMock = vi.fn();
vi.mock('@/lib/agents/cron-lease', () => ({
  claimCronWindow: (...a: unknown[]) => claimMock(...a),
  shouldRun: (o: string) => o !== 'held',
  leaseSkipBody: (agent: string, w: number) => ({ success: true, skipped: 'lease_held', agent_id: agent, window_min: w }),
}));
const heartbeatMock = vi.fn();
vi.mock('@/lib/agents/cron-heartbeat', () => ({ recordCronRun: (...a: unknown[]) => heartbeatMock(...a) }));

import { GET } from '@/app/api/cron/leads-followup/route';
import { FOLLOWUP_LEADS_SQL, TAKE_LEAD_INTO_WORK_SQL } from '@/lib/leads/followup-scope';
import { QUEUE_COMPANIES_MAX, QUEUE_STATE_KEYS, queueStateOf } from '@/lib/leads/followup-state';

describe('queueStateOf: состояние очереди читается сквозь проверку формы', () => {
  it('не объект — «не записано», а не исключение', () => {
    const empty = { interests: [], notified: [], undelivered: [], offered: 0, delivered: 0, sentUnconfirmed: 0 };
    for (const sd of [null, undefined, 'строка', 5, true, [], [{ notified_operators: ['a'] }]]) {
      expect(queueStateOf(sd)).toEqual(empty);
    }
  });

  it('записанное очередью читается как записано', () => {
    expect(queueStateOf({
      interests: ['volcano', 'fishing'], notified_operators: ['a', 'b'], undelivered_operators: ['c'],
      followup_count: 2, delivered_count: 2,
    })).toEqual({
      interests: ['volcano', 'fishing'], notified: ['a', 'b'], undelivered: ['c'], offered: 2, delivered: 2, sentUnconfirmed: 0,
    });
  });

  it('«дошло» — только записанное: счёт прежней очереди без него — отправки, исход которых не записан', () => {
    // До 11.12 `followup_count` рос на каждую отправку, принял её чат или нет.
    expect(queueStateOf({ notified_operators: ['a', 'b'], followup_count: 2 }))
      .toMatchObject({ offered: 2, delivered: 0, sentUnconfirmed: 2 });
    // Заявку вела и прежняя очередь, и нынешняя.
    expect(queueStateOf({ notified_operators: ['a', 'b', 'c'], followup_count: 3, delivered_count: 1 }))
      .toMatchObject({ offered: 3, delivered: 1, sentUnconfirmed: 2 });
    // Больше, чем отправлено, дойти не могло: счёт «дошло» не печатается как записано.
    expect(queueStateOf({ followup_count: 1, delivered_count: 4 }))
      .toMatchObject({ offered: 1, delivered: 1, sentUnconfirmed: 0 });
    expect(queueStateOf({ delivered_count: 4 })).toMatchObject({ offered: 0, delivered: 0, sentUnconfirmed: 0 });
  });

  it.each([
    ['телефон числом', 79990000003],
    ['строка', '1'],
    ['дробное', 1.5],
    ['отрицательное', -1],
    ['NaN', Number.NaN],
    ['объект', { n: 1 }],
    ['логическое', true],
    ['null', null],
  ])('счёт «дошло» не числом очереди (%s) — «дошло» не утверждается ни про одну компанию', (_label, bad) => {
    expect(queueStateOf({ notified_operators: ['a', 'b'], followup_count: 2, delivered_count: bad }))
      .toMatchObject({ offered: 2, delivered: 0, sentUnconfirmed: 2 });
  });

  it.each([
    ['строка вместо списка', 'вулканы'],
    ['число вместо списка', 5],
    ['объект вместо списка', { a: 1 }],
    ['null', null],
    ['логическое', true],
  ])('ключ не той формы (%s) — пустой список', (_label, bad) => {
    const state = queueStateOf({ interests: bad, notified_operators: bad, undelivered_operators: bad });
    expect(state.interests).toEqual([]);
    expect(state.notified).toEqual([]);
    expect(state.undelivered).toEqual([]);
  });

  it('в списке остаются только непустые строки: null, числа и объекты среди ключей компаний выброшены', () => {
    const state = queueStateOf({ notified_operators: [null, 'a', 7, { slug: 'x' }, '', '   ', ' b ', ['c']] });
    expect(state.notified).toEqual(['a', 'b']);
  });

  it('пределы: ключ компании длиннее 200 знаков и интерес длиннее 60 выброшены, списки не длиннее предела', () => {
    expect(queueStateOf({ notified_operators: ['a'.repeat(201), 'ok'] }).notified).toEqual(['ok']);
    expect(queueStateOf({ interests: ['и'.repeat(61), 'volcano'] }).interests).toEqual(['volcano']);
    const many = Array.from({ length: QUEUE_COMPANIES_MAX + 40 }, (_, i) => `c${i}`);
    expect(queueStateOf({ notified_operators: many }).notified).toHaveLength(QUEUE_COMPANIES_MAX);
    expect(queueStateOf({ interests: Array.from({ length: 50 }, (_, i) => `i${i}`) }).interests).toHaveLength(20);
  });

  it.each([
    ['телефон числом', 79990000003],
    ['строка', '2'],
    ['дробное', 1.5],
    ['отрицательное', -1],
    ['NaN', Number.NaN],
    ['бесконечность', Number.POSITIVE_INFINITY],
    ['больше предела очереди', QUEUE_COMPANIES_MAX + 1],
    ['объект', { n: 2 }],
  ])('счёт отправок не числом очереди (%s) — считается по списку компаний, а не печатается как записано', (_label, bad) => {
    expect(queueStateOf({ followup_count: bad }).offered).toBe(0);
    expect(queueStateOf({ followup_count: bad, notified_operators: ['a', 'b'] }).offered).toBe(2);
  });

  it('счёт отправок не записан — число компаний по списку; отказавшийся адресат группы в него не входит', () => {
    expect(queueStateOf({ notified_operators: ['a', 'b', 'c'] }).offered).toBe(3);
    // Адресат стоит в списке, чтобы заявку ему не предложили второй раз, но сообщения очереди он не получал.
    expect(queueStateOf({ notified_operators: ['first-op'], declined_by: 'first-op' }).offered).toBe(0);
    expect(queueStateOf({ notified_operators: ['first-op', 'b'], declined_by: ' first-op ' }).offered).toBe(1);
    // Записанный счёт главнее списка: его пишет сама очередь.
    expect(queueStateOf({ notified_operators: ['first-op', 'b'], declined_by: 'first-op', followup_count: 1 }).offered).toBe(1);
    expect(queueStateOf({ notified_operators: ['a'], followup_count: 0 }).offered).toBe(0);
    expect(queueStateOf({ followup_count: QUEUE_COMPANIES_MAX }).offered).toBe(QUEUE_COMPANIES_MAX);
    expect(queueStateOf({ followup_count: QUEUE_COMPANIES_MAX, delivered_count: QUEUE_COMPANIES_MAX }).delivered).toBe(QUEUE_COMPANIES_MAX);
  });

  it('ключи состояния — ровно те, что пишет очередь', () => {
    expect([...QUEUE_STATE_KEYS].sort()).toEqual([
      'declined_by', 'delivered_count', 'escalated_at', 'escalated_reason', 'escalated_to_admin',
      'followup_count', 'followup_started_at', 'last_followup', 'notified_operators', 'undelivered_operators',
    ]);
  });
});

// ── Прогон очереди ────────────────────────────────────────────────────────────

const PLAIN = { id: 'l-plain', name: 'Анна Обычная', phone: '+79990000003', source_data: { interests: ['volcano'] }, pd_consent_version: '2026-09-01' };
const SECOND = { id: 'l-second', name: 'Борис Второй', phone: '+79990000008', source_data: {}, pd_consent_version: '2026-09-01' };
/** Заявка с ключами очереди не той формы: так её до 11.12 могла записать публичная форма. */
const CROOKED = {
  id: 'l-crooked', name: 'Вера Кривая', phone: '+79990000011', pd_consent_version: '2026-09-01',
  source_data: {
    interests: 'вулканы', notified_operators: 5, undelivered_operators: { a: 1 },
    followup_count: 79991112233, last_followup: 'вчера', escalated_to_admin: 'да',
  },
};
const OPERATOR = { id: '7f3b2c1a-0000-4000-8000-000000000001', name: 'Туроператор', slug: 'tour-op', telegram_chat_id: null, user_telegram_id: null, max_chat_id: '555' };

/** Полдень по Камчатке (UTC+12): вне тихих часов. */
const NOON = new Date(Date.UTC(2026, 11, 11, 0, 0));

let selected: unknown[] = [];
let operators: Array<typeof OPERATOR> = [];
/** Сбой записи по заявке: id → ошибка. */
let failOn: Record<string, Error> = {};
const savedSecret = process.env.CRON_SECRET;
let errorSpy: { mock: { calls: unknown[][] }; mockRestore: () => void };

beforeEach(() => {
  process.env.CRON_SECRET = 'test-secret';
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOON);
  selected = [PLAIN, SECOND];
  operators = [OPERATOR];
  failOn = {};
  alertMock.mockReset(); alertMock.mockResolvedValue({ delivered: true, channel: 'max' });
  noticeMock.mockReset(); noticeMock.mockResolvedValue('max');
  claimMock.mockReset(); claimMock.mockResolvedValue('claimed');
  heartbeatMock.mockReset();
  queryMock.mockReset();
  queryMock.mockImplementation(async (sql: string, params?: unknown[]) => {
    if (sql === FOLLOWUP_LEADS_SQL) return { rows: selected };
    if (/COUNT\(\*\) AS total/.test(sql)) return { rows: [{ total: '1', with_telegram: '0', with_max: '1' }] };
    if (/FROM partners p/.test(sql)) {
      const excluded = (params?.at(-1) ?? []) as string[];
      return { rows: operators.filter((o) => !excluded.includes(o.slug)) };
    }
    // Прогон берёт заявку в работу; сбой `failOn` — на записи состояния после отправки.
    // Строка взятия несёт `source_data` заявки: дальше прогон читает его.
    if (sql === TAKE_LEAD_INTO_WORK_SQL) {
      return { rows: [{ source_data: (selected as Array<{ id: string; source_data?: unknown }>).find((l) => l.id === params?.[0])?.source_data ?? null }] };
    }
    if (/^\s*UPDATE leads/.test(sql)) {
      const broken = Object.keys(failOn).find((id) => (params ?? []).includes(id));
      if (broken) throw failOn[broken];
    }
    return { rows: [], rowCount: 1 };
  });
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  errorSpy.mockRestore();
  if (savedSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = savedSecret;
});

const run = (query = '') => GET(new NextRequest(`https://vedarai.ru/api/cron/leads-followup${query}`, {
  headers: { authorization: 'Bearer test-secret' },
}));
const updates = () => queryMock.mock.calls.filter(([sql]) => /^\s*UPDATE leads/.test(String(sql)));
/** Что очередь записала о заявке после взятия её в работу. */
const marks = (leadId: string): Array<Record<string, unknown>> => updates()
  .filter(([sql, params]) => sql !== TAKE_LEAD_INTO_WORK_SQL && (params as unknown[]).includes(leadId))
  .map(([, params]) => JSON.parse(String((params as unknown[]).find((v) => typeof v === 'string' && v.startsWith('{')))) as Record<string, unknown>);
/** Всё, что прогон написал в лог, одной строкой. */
const logged = () => errorSpy.mock.calls.map((args) => args.map(String).join(' ')).join('\n');
/** Сообщение базы цитирует значение строки — слова человека из формы. */
const dbError = (code: string) => Object.assign(
  new Error('malformed array literal: "Анна Обычная, звоните +7 999 000-00-03"'),
  { code, routine: 'array_in' },
);

describe('заявка с ключами не той формы очередь не останавливает', () => {
  it('«кривая» заявка обработана как заявка без состояния, и заявка за ней — тоже', async () => {
    selected = [CROOKED, PLAIN];
    const res = await run();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, processed: 2, failed: 0, undelivered: 0 });
    expect(noticeMock).toHaveBeenCalledTimes(2);
    // Компании спрашивались со списками, а не с тем, что лежало в заявке:
    // `ANY(5)` и `ANY('вулканы')` база не выполнила бы (22P02).
    const companyQueries = queryMock.mock.calls.filter(([sql]) => sql !== FOLLOWUP_LEADS_SQL
      && /FROM partners p/.test(String(sql)) && !/COUNT\(\*\)/.test(String(sql)));
    expect(companyQueries.length).toBeGreaterThan(0);
    for (const [, params] of companyQueries) {
      for (const p of params as unknown[]) expect(Array.isArray(p)).toBe(true);
    }
    // Оба счёта начаты заново, а не продолжены от записанного телефона.
    expect(marks('l-crooked')).toEqual([expect.objectContaining({ notified_operators: ['tour-op'], followup_count: 1, delivered_count: 1 })]);
    expect(heartbeatMock.mock.calls.at(-1)![2]).toBe('success');
  });

  it('счёт из давней заявки менеджеру не печатается как записано: в сообщении нет цифр телефона', async () => {
    selected = [{ ...CROOKED, source_data: { ...CROOKED.source_data, notified_operators: ['tour-op'] } }];
    await run();
    expect(noticeMock).not.toHaveBeenCalled();
    expect(alertMock).toHaveBeenCalledTimes(1);
    const alert = alertMock.mock.calls[0]![0] as { text: string; stub: string };
    for (const body of [alert.text, alert.stub]) {
      expect(body).not.toContain('79991112233');
      // Компаний — по списку: одна. «Получили» о ней не говорится: дошло ли, не записано.
      expect(body).toContain('Раньше очередь отправляла заявку компаниям: 1 — дошло ли сообщение, тогда не записывалось. Её никто не взял.');
      expect(body).not.toContain('получили компаний');
    }
  });
});

describe('сбой на одной заявке — прогон идёт дальше', () => {
  it('запись по первой заявке упала — вторая обработана; прогон partial и называет, сколько не обработано', async () => {
    failOn = { 'l-plain': dbError('22P02') };
    const res = await run();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, processed: 1, failed: 1, leads_found: 2 });
    expect(marks('l-second')).toEqual([expect.objectContaining({ notified_operators: ['tour-op'], followup_count: 1, delivered_count: 1 })]);
    const [agent, , status, opts] = heartbeatMock.mock.calls.at(-1)! as [string, number, string, { items: number; error?: string; metadata: Record<string, unknown> }];
    expect(agent).toBe('leads-followup');
    expect(status).toBe('partial');
    expect(opts.items).toBe(1);
    expect(opts.error).toBe('не обработано заявок: 1');
    expect(opts.metadata).toMatchObject({ failed: 1 });
  });

  it('в лог идут номер заявки, SQLSTATE и место — без текста ошибки: он цитирует слова человека', async () => {
    failOn = { 'l-plain': dbError('22P02') };
    await run();
    const log = logged();
    expect(log).toContain('заявка l-plain: не обработана');
    expect(log).toContain('sqlstate=22P02');
    expect(log).toContain('routine=array_in');
    expect(log).not.toMatch(/Анна|Обычная|999 000|000-00-03|malformed/);
  });

  it('не обработана ни одна — прогон не состоялся: 500 и failed, а не «частично»', async () => {
    failOn = { 'l-plain': dbError('22P02'), 'l-second': dbError('57014') };
    const res = await run();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ ok: false, error: 'Internal error', failed: 2, leads_found: 2 });
    const [, , status, opts] = heartbeatMock.mock.calls.at(-1)! as [string, number, string, { items: number; error?: string }];
    expect(status).toBe('failed');
    expect(opts.items).toBe(0);
    expect(opts.error).toBe('не обработано заявок: 2');
  });

  it('недоставленное и необработанное называются оба', async () => {
    selected = [PLAIN, SECOND];
    failOn = { 'l-second': dbError('22P02') };
    noticeMock.mockImplementation(async (_to: unknown, _body: unknown, link: { url: string }) => (link.url.endsWith('l-plain') ? null : 'max'));
    const res = await run();
    expect(await res.json()).toMatchObject({ processed: 1, failed: 1, undelivered: 1 });
    expect((heartbeatMock.mock.calls.at(-1)![3] as { error: string }).error).toBe('не доставлено 1 сообщений; не обработано заявок: 1');
  });
});

describe('отбор упал', () => {
  const selectionFails = (code: string) => {
    queryMock.mockReset();
    queryMock.mockRejectedValue(dbError(code));
  };

  it('боевой прогон: 500, в журнале failed с SQLSTATE, в логе нет текста ошибки', async () => {
    selectionFails('22007');
    const res = await run();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ ok: false, error: 'Internal error' });
    expect(heartbeatMock.mock.calls).toEqual([['leads-followup', expect.any(Number), 'failed', { error: 'sqlstate=22007' }]]);
    expect(logged()).toContain('sqlstate=22007');
    expect(logged()).not.toMatch(/Анна|Обычная|999 000|malformed/);
  });

  it.each(['?dryRun=1', '?dry_run=1'])('пробный прогон %s: 500, но ни аренды, ни отметки в журнале — он их не берёт ни при каком исходе', async (q) => {
    selectionFails('22007');
    const res = await run(q);
    expect(res.status).toBe(500);
    expect(claimMock).not.toHaveBeenCalled();
    expect(heartbeatMock).not.toHaveBeenCalled();
    expect(logged()).not.toMatch(/Анна|Обычная|999 000|malformed/);
  });
});

describe('сообщение менеджеру не ушло никуда', () => {
  it('в заявку ложится отметка попытки без метки «передана»: очередь вернётся к ней через два часа, а не займёт ею каждый прогон', async () => {
    selected = [{ ...PLAIN, source_data: { interests: ['volcano'], notified_operators: ['tour-op'], followup_count: 1 } }];
    alertMock.mockResolvedValue({ delivered: false, channel: 'none', reason: 'нет токена' });
    const res = await run();
    expect(await res.json()).toMatchObject({ processed: 1, escalated_to_admin: 0, undelivered: 1, failed: 0 });
    const written = marks('l-plain');
    expect(written).toEqual([{ last_followup: NOON.toISOString() }]);
    expect(heartbeatMock.mock.calls.at(-1)![2]).toBe('partial');
  });

  it('компании, чьи чаты не приняли сообщение в этом прогоне, в отметке попытки сохраняются', async () => {
    selected = [PLAIN];
    noticeMock.mockResolvedValue(null);
    alertMock.mockResolvedValue({ delivered: false, channel: 'none', reason: 'нет токена' });
    await run();
    expect(marks('l-plain')).toEqual([{ undelivered_operators: ['tour-op'], last_followup: NOON.toISOString() }]);
  });
});

describe('запись состояния не теряется в пустом `source_data`', () => {
  it('каждая запись очереди в `source_data` идёт сквозь COALESCE: у заявки с главной он NULL, а NULL || jsonb — NULL', async () => {
    // Шесть путей записи: взята в работу; дошло компании; трём не дошло;
    // передана менеджеру; менеджеру не ушло; заявка на группу освобождена от
    // отказавшегося адресата.
    const seen: string[] = [];
    const collect = () => { seen.push(...updates().map(([sql]) => String(sql))); queryMock.mockClear(); };

    selected = [{ ...PLAIN, source_data: null }];
    await run(); collect();

    operators = [1, 2, 3, 4].map((n) => ({ ...OPERATOR, slug: `tour-op-${n}`, max_chat_id: `55${n}` }));
    noticeMock.mockResolvedValue(null);
    await run(); collect();

    operators = [];
    noticeMock.mockResolvedValue('max');
    await run(); collect();

    alertMock.mockResolvedValue({ delivered: false, channel: 'none', reason: 'нет токена' });
    await run(); collect();

    operators = [OPERATOR];
    alertMock.mockResolvedValue({ delivered: true, channel: 'max' });
    selected = [{ ...PLAIN, source_data: { group_over_seats: true, participants: 14 }, addressee_slug: 'first-op' }];
    await run(); collect();

    const writes = seen.filter((sql) => /source_data/.test(sql));
    // Пять прогонов — пять взятий в работу; кроме них — шесть записей состояния.
    const takes = writes.filter((sql) => sql === TAKE_LEAD_INTO_WORK_SQL);
    expect(takes).toHaveLength(5);
    expect(writes.length - takes.length).toBeGreaterThanOrEqual(6);
    for (const sql of writes) {
      expect(sql).toContain("source_data = COALESCE(source_data, '{}'::jsonb) || ");
      expect(sql).not.toMatch(/source_data\s*=\s*source_data\s*\|\|/);
    }
  });
});
