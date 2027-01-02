// @vitest-environment jsdom
/**
 * Заявку внешнего ИИ-агента отправляет сам человек на /confirm (#3399, п. 4;
 * слово владельца 15.11 «Делай»).
 *
 * Сторож держит: хранилище не кладёт в базу сам токен и стирает имя и телефон
 * при отправке; страница не отдаёт телефон целиком; без галочки отправки нет;
 * отправка — один раз; план поправили после черновика — отправки нет; база не
 * ответила — «заявка ещё ждёт», а не «отправлено»; согласие записывается как
 * данное человеком на странице.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { createHash } from 'node:crypto';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({ query: vi.fn(), runPublicTool: vi.fn(), planRevisionOf: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => h.query(...a) } }));
vi.mock('@/app/api/mcp/route', () => ({
  runPublicTool: (...a: unknown[]) => h.runPublicTool(...a),
  planRevisionOf: (...a: unknown[]) => h.planRevisionOf(...a),
}));

import { createPendingRequest, draftHash, draftId, readPendingRequest, claimPendingRequest, maskedPhone, confirmPageUrl, fromVedarPage, consentProof, PENDING_MIN_OPEN_SECONDS } from '@/lib/mcp/pending-request';
import { sendPendingRequest, consentPurposesForTool, PENDING_PLAN_CHANGED_TEXT } from '@/lib/mcp/pending-confirm';
import { confirmWorkDone, solveConfirmWork } from '@/lib/mcp/confirm-work';
import { POST as readRoute } from '@/app/api/requests/pending/route';
import { POST as sendRoute } from '@/app/api/requests/pending/send/route';
import { ConfirmClient, expiresAtLabel } from '@/app/confirm/_ConfirmClient';
// Заявка — только после входа (слово владельца 14.12): в этих проверках турист вошёл по почте.
vi.mock('@/lib/leads/lead-session', async (orig) => ({
  ...(await orig<typeof import('@/lib/leads/lead-session')>()),
  requireLeadSession: vi.fn(async () => ({ user: { userId: 'u-test', email: 'tourist@example.test', role: 'tourist' }, messenger: null })),
}));


const TOKEN = 'A'.repeat(32);
/** Отпечаток строки — тем, что страница получила при чтении. */
const hashOf = (row: { tool?: string; args: Record<string, unknown>; draft_text?: string; plan_revision?: string | null }) =>
  draftHash(TOKEN, { tool: row.tool ?? 'create_booking_request', args: row.args, draftText: row.draft_text as string, planRevision: row.plan_revision ?? null });
/** Тело отправки, как его шлёт страница: отпечаток и ответ на счётную задачу. */
const signed = async (hash = '0'.repeat(64), more: object = {}) =>
  ({ token: TOKEN, pd_consent: true, draft_hash: hash, work: await solveConfirmWork(hash), ...more });
const BOOKED = 'Заявка оператору принята: "Мутновский вулкан", 2099-11-09. Это заявка, не оплата. Человеку дайте ссылку https://vedarai.ru/request-status#k1.';

beforeEach(() => {
  h.query.mockReset();
  h.runPublicTool.mockReset();
  h.planRevisionOf.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('хранилище отложенных заявок', () => {
  it('в базу — sha256 токена, не сам токен; ссылка — с токеном во фрагменте', async () => {
    h.query.mockResolvedValue({ rows: [] });
    const token = await createPendingRequest({ tool: 'create_lead', args: { name: 'Тест', phone: '+70000000000' }, draftText: 'черновик', consentPurposes: ['stay', 'operators'], planRevision: null, via: 'mcp' });
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    const insert = h.query.mock.calls.find((c) => /INSERT INTO mcp_pending_requests/.test(String(c[0])))!;
    expect(insert[1][0]).toBe(createHash('sha256').update(token!).digest('hex'));
    expect(JSON.stringify(insert[1])).not.toContain(token);
    // Тексты согласия — те, что дал проход исполнителя, хранятся при заявке.
    expect(insert[1]).toContainEqual(['stay', 'operators']);
    // Просроченные заявки уносят ПД с собой — удаляются перед записью новой.
    expect(String(h.query.mock.calls[0]![0])).toMatch(/DELETE FROM mcp_pending_requests\s+WHERE expires_at < NOW\(\)/);
    // Шаг воронки «черновик собран» (#3951): инструмент и дверь, без имени,
    // телефона и токена.
    const step = h.query.mock.calls.find((c) => /INSERT INTO funnel_events/.test(String(c[0])))!;
    expect(step[1]).toEqual(['agent_draft_created', 'create_lead', null, false, null, 'mcp']);
    expect(JSON.stringify(step[1])).not.toMatch(/Тест|\+7|черновик/);
    expect(JSON.stringify(step[1])).not.toContain(token);
    expect(confirmPageUrl(token!)).toBe(`https://vedarai.ru/confirm#${token}`);
  });

  it('база не ответила — токена нет (вызывающий не скажет «готово»)', async () => {
    h.query.mockRejectedValue(Object.assign(new Error('down'), { code: '57P01' }));
    expect(await createPendingRequest({ tool: 'create_lead', args: {}, draftText: 'ч', consentPurposes: [], planRevision: null, via: 'mcp' })).toBeNull();
  });

  it('забрать — один запрос, который отмечает отправку, стирает аргументы и текст черновика и ставит срок на сутки', async () => {
    h.query.mockResolvedValueOnce({ rows: [{ tool: 'create_lead', args: { name: 'Тест' }, draft_text: 'черновик', expires_at: '2099-01-01 10:00:00.123456+00', plan_revision: null, via: 'a2a' }] });
    const c = await claimPendingRequest(TOKEN);
    // Стёртое и прежний срок ссылки забор отдаёт вызывающему: с ними заявка возвращается в ожидание.
    expect(c).toEqual({
      kind: 'claimed', tool: 'create_lead', args: { name: 'Тест' }, draftText: 'черновик', expiresAt: '2099-01-01 10:00:00.123456+00',
      planRevision: null, via: 'a2a', isSelf: false,
    });
    const sql = String(h.query.mock.calls[0]![0]);
    expect(sql).toMatch(/SET sent_at = NOW\(\), args = '\{\}'::jsonb, draft_text = '', expires_at = NOW\(\) \+ INTERVAL '1 day'/);
    expect(sql).toMatch(/sent_at IS NULL AND expires_at > NOW\(\)/);
    // Нет строки: вторая выборка отличает «нет/отправлена/просрочена» от «рано».
    h.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] });
    expect(await claimPendingRequest(TOKEN)).toEqual({ kind: 'gone' });
  });

  it('забрать заявку можно только открытую и не раньше PENDING_MIN_OPEN_SECONDS (PR-1 разведки PT 02.12)', async () => {
    expect(PENDING_MIN_OPEN_SECONDS).toBe(3);
    h.query.mockResolvedValueOnce({ rows: [{ tool: 'create_lead', args: {}, plan_revision: null, via: 'mcp' }] });
    await claimPendingRequest(TOKEN);
    const [sql, params] = h.query.mock.calls[0]! as [string, unknown[]];
    // Условие — в самом забирающем запросе (атомарно, гонки «проверил — забрал» нет);
    // NULL opened_at (не открывали) условие не проходит. Дверь изменения его обходит.
    expect(sql).toMatch(/AND \(\$2::boolean OR opened_at <= NOW\(\) - \(\$4::int \* INTERVAL '1 second'\)\)/);
    expect(params).toEqual([createHash('sha256').update(TOKEN).digest('hex'), false, 'change_request', 3]);
  });

  it('не забрана: не открывали — not_opened, открыли только что — too_early; ничего не стёрто', async () => {
    h.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ opened: false }] });
    expect(await claimPendingRequest(TOKEN)).toEqual({ kind: 'not_ready', reason: 'not_opened' });
    h.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ opened: true }] });
    expect(await claimPendingRequest(TOKEN)).toEqual({ kind: 'not_ready', reason: 'too_early' });
    // Вторая выборка только читает.
    expect(h.query.mock.calls.every((c) => !/UPDATE|DELETE/.test(String(c[0])) || /WITH old AS/.test(String(c[0])))).toBe(true);
    // Сбой второй выборки — «не смог», не «рано» и не «нет».
    h.query.mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(new Error('down'));
    expect(await claimPendingRequest(TOKEN)).toEqual({ kind: 'failed' });
  });

  it('дверь изменения заявки открытия не требует и второй выборки не делает', async () => {
    h.query.mockResolvedValueOnce({ rows: [] });
    expect(await claimPendingRequest(TOKEN, 'change')).toEqual({ kind: 'gone' });
    expect(h.query).toHaveBeenCalledTimes(1);
    expect(h.query.mock.calls[0]![1]).toEqual([createHash('sha256').update(TOKEN).digest('hex'), true, 'change_request', 3]);
  });

  it('прочитать: отправленная — без данных, просроченная — «истекла», сбой — «не прочиталась»', async () => {
    h.query.mockResolvedValueOnce({ rows: [{ tool: 'create_lead', args: {}, draft_text: 'ч', expires_at: new Date(), sent_at: new Date(), expired: false }] });
    expect(await readPendingRequest(TOKEN)).toEqual({ kind: 'sent' });
    h.query.mockResolvedValueOnce({ rows: [{ tool: 'create_lead', args: { name: 'Тест' }, draft_text: 'ч', expires_at: new Date(), sent_at: null, expired: true }] });
    expect(await readPendingRequest(TOKEN)).toEqual({ kind: 'expired' });
    h.query.mockRejectedValueOnce(new Error('down'));
    expect(await readPendingRequest(TOKEN)).toEqual({ kind: 'failed' });
  });

  it('телефон на странице — с замаскированными цифрами', () => {
    expect(maskedPhone('+79001234567')).toBe('+7 *** ***-45-67');
    expect(maskedPhone('+79001234567')).not.toMatch(/900|123/);
  });
});

describe('отправка человеком', () => {
  const UNTIL = '2099-01-01 10:00:00.123456+00';
  /** Отпечаток последнего забранного черновика: страница показала именно его. */
  let seen = '';
  const claimed = (args: Record<string, unknown>, planRevision: string | null = null, via = 'mcp') => {
    seen = hashOf({ args, draft_text: 'Черновик заявки', plan_revision: planRevision });
    return h.query.mockResolvedValueOnce({ rows: [{ tool: 'create_booking_request', args, draft_text: 'Черновик заявки', expires_at: UNTIL, plan_revision: planRevision, via }] });
  };

  it('уходит тем же исполнителем с согласием человека, не агента; вход заявки — откуда пришла', async () => {
    claimed({ tour: '36', date: '2099-11-09', participants: 2, name: 'Тест', phone: '+70000000000' }, null, 'a2a');
    h.runPublicTool.mockResolvedValue({ kind: 'ok', text: BOOKED, handoffUrl: null });
    const out = await sendPendingRequest(TOKEN, { ip: '10.1.1.1', consentIp: '10.1.1.1', userAgent: 'Mozilla', proof: 'browser' as const, draftHash: seen });
    expect(out).toMatchObject({ kind: 'sent', created: true });
    expect(h.runPublicTool).toHaveBeenCalledWith(expect.objectContaining({
      toolName: 'create_booking_request',
      rawArguments: expect.objectContaining({ consent: true, tour: '36' }),
      sentByHuman: { ip: '10.1.1.1', proof: 'browser', risk: { ack: [] } },
      via: 'a2a',
    }));
  });

  it('план поправили после черновика — отправки нет', async () => {
    claimed({ tour: '36', plan_id: 'p-1', name: 'Тест', phone: '+70000000000' }, 'r1');
    h.planRevisionOf.mockResolvedValue('r2');
    expect(await sendPendingRequest(TOKEN, { ip: '10.1.1.1', consentIp: '10.1.1.1', userAgent: '', proof: 'browser' as const, draftHash: seen })).toEqual({ kind: 'plan_changed' });
    expect(h.runPublicTool).not.toHaveBeenCalled();
    // Заявка точно не записана — ключ повтора свободен (#4466).
    expect(h.query.mock.calls.find((c) => /SET request_recorded/.test(String(c[0])))![1][1]).toBe(false);
  });

  it('лимит заявок с адреса — заявка возвращается в ожидание, человек нажмёт позже', async () => {
    claimed({ tour: '36', name: 'Тест', phone: '+70000000000' });
    h.runPublicTool.mockResolvedValue({ kind: 'rate_limited', text: 'Слишком много заявок' });
    h.query.mockResolvedValueOnce({ rowCount: 1, rows: [] });
    const out = await sendPendingRequest(TOKEN, { ip: '10.1.1.1', consentIp: '10.1.1.1', userAgent: '', proof: 'browser' as const, draftHash: seen });
    expect(out).toMatchObject({ kind: 'retry' });
    const release = h.query.mock.calls.at(-1)!;
    expect(String(release[0])).toMatch(/SET sent_at = NULL, args = \$2::jsonb/);
    expect(JSON.parse(String(release[1][1]))).toMatchObject({ tour: '36', phone: '+70000000000' });
    // Возвращаются и текст черновика, и прежний срок ссылки — не сутки отправленной строки.
    expect(release[1].slice(2)).toEqual(['Черновик заявки', UNTIL]);
    expect(String(release[0])).toMatch(/expires_at = \$4::timestamptz\s+WHERE token_hash = \$1 AND sent_at IS NOT NULL AND \$4::timestamptz > NOW\(\)/);
  });

  it('лимит, а срок ссылки уже вышел — заявка не возвращается, и отмечено, что до записи не дошло', async () => {
    claimed({ tour: '36', name: 'Тест', phone: '+70000000000' });
    h.runPublicTool.mockResolvedValue({ kind: 'rate_limited', text: 'Слишком много заявок' });
    // Возврат не нашёл строку с живым сроком ссылки.
    h.query.mockResolvedValueOnce({ rowCount: 0, rows: [] });
    h.query.mockResolvedValue({ rowCount: 1, rows: [] });
    const out = await sendPendingRequest(TOKEN, { ip: '10.1.1.1', consentIp: '10.1.1.1', userAgent: '', proof: 'browser' as const, draftHash: seen });
    expect(out).toMatchObject({ kind: 'sent', created: false });
    // Без отметки повтор агента с тем же ключом сутки слышал бы «исход неизвестен».
    expect(h.query.mock.calls.filter((c) => /SET request_recorded/.test(String(c[0]))).map((c) => c[1][1])).toEqual([false]);
  });

  it('шаг «черновик отправлен» — только когда заявка записана; отказ исполнителя его не пишет (#3951)', async () => {
    const sentSteps = () => h.query.mock.calls.filter(
      (c) => /INSERT INTO funnel_events/.test(String(c[0])) && Array.isArray(c[1]) && c[1][0] === 'agent_draft_sent',
    );
    claimed({ tour: '36', name: 'Тест', phone: '+70000000000' });
    h.runPublicTool.mockResolvedValue({ kind: 'refused', text: 'Тура с таким номером нет в каталоге.' });
    const refused = await sendPendingRequest(TOKEN, { ip: '10.1.1.1', consentIp: '10.1.1.1', userAgent: '', proof: 'browser' as const, draftHash: seen });
    expect(refused).toMatchObject({ kind: 'sent', created: false });
    expect(sentSteps()).toHaveLength(0);

    claimed({ tour: '36', name: 'Тест', phone: '+70000000000' });
    h.runPublicTool.mockResolvedValue({ kind: 'ok', text: BOOKED, handoffUrl: null });
    const ok = await sendPendingRequest(TOKEN, { ip: '10.1.1.1', consentIp: '10.1.1.1', userAgent: '', proof: 'browser' as const, draftHash: seen });
    expect(ok).toMatchObject({ kind: 'sent', created: true });
    expect(sentSteps()).toHaveLength(1);
  });

  it('сбой исполнителя — заявка в ожидание НЕ возвращается: дошла ли запись, неизвестно', async () => {
    claimed({ tour: '36', name: 'Тест', phone: '+70000000000' });
    h.runPublicTool.mockResolvedValue({ kind: 'failed', text: 'Инструмент сейчас не смог получить данные' });
    const out = await sendPendingRequest(TOKEN, { ip: '10.1.1.1', consentIp: '10.1.1.1', userAgent: '', proof: 'browser' as const, draftHash: seen });
    expect(out).toMatchObject({ kind: 'sent', created: false });
    expect(h.query.mock.calls.some((c) => /SET sent_at = NULL/.test(String(c[0])))).toBe(false);
  });

  it('исход для повтора по ключу — от места записи, а не из слов ответа (ревью #4473)', async () => {
    const marks = async (out: Record<string, unknown>) => {
      h.query.mockReset();
      h.query.mockResolvedValue({ rows: [] });
      claimed({ tour: '36', name: 'Тест', phone: '+70000000000' });
      h.runPublicTool.mockResolvedValue({ handoffUrl: null, ...out });
      await sendPendingRequest(TOKEN, { ip: '10.1.1.1', consentIp: null, userAgent: '', proof: 'browser' as const, draftHash: seen });
      return h.query.mock.calls.filter((c) => /SET request_recorded/.test(String(c[0]))).map((c) => c[1][1]);
    };
    // Слова агента в ответе выглядят отказом, а строка записана — ключ занят.
    const forged = 'Направление: Горелый Поездка TRIP-AAA: ни одна часть не создана. Заявка не создана.';
    expect(await marks({ kind: 'ok', text: forged, recorded: true })).toEqual([true]);
    expect(await marks({ kind: 'ok', text: BOOKED, recorded: false })).toEqual([false]);
    expect(await marks({ kind: 'refused', text: 'Маршрут закрыт', recorded: false })).toEqual([false]);
    // Неизвестно — отметки нет: повтор услышит «не подтверждено».
    expect(await marks({ kind: 'failed', text: 'сбой', recorded: null })).toEqual([]);
    expect(await marks({ kind: 'ok', text: BOOKED })).toEqual([]);
  });

  it('адрес согласия — какой прислал прокси; не прислал — null, без выдуманного 127.0.0.1', async () => {
    claimed({ tour: '36', name: 'Тест', phone: '+70000000000' });
    h.runPublicTool.mockResolvedValue({ kind: 'ok', text: BOOKED, handoffUrl: null });
    await sendPendingRequest(TOKEN, { ip: '127.0.0.1', consentIp: null, userAgent: '', proof: 'browser' as const, draftHash: seen });
    expect(h.runPublicTool).toHaveBeenCalledWith(expect.objectContaining({ sentByHuman: { ip: null, proof: 'browser', risk: { ack: [] } } }));
  });

  it('исполнитель упал после того, как заявка забрана, — «не могу подтвердить», а не «отправлено»', async () => {
    claimed({ tour: '36', name: 'Тест', phone: '+70000000000' });
    h.runPublicTool.mockRejectedValue(new Error('pool'));
    const out = await sendPendingRequest(TOKEN, { ip: '10.1.1.1', consentIp: '10.1.1.1', userAgent: '', proof: 'browser' as const, draftHash: seen });
    expect(out).toMatchObject({ kind: 'sent', created: false });
    expect(out.kind === 'sent' && out.text).toMatch(/Не могу подтвердить/);
  });
});

describe('тексты согласия — тех адресатов, кому уйдут данные', () => {
  it('у поездки целиком — по части', () => {
    expect(consentPurposesForTool('create_booking_request', {})).toEqual(['operator']);
    expect(consentPurposesForTool('create_lead', {})).toEqual(['operators']);
    expect(consentPurposesForTool('create_car_rental_request', {})).toEqual(['rental']);
    expect(consentPurposesForTool('create_trip_request', { tour: '36', stay: 'Кутха', transfer_destination: 'аэропорт', carrier: 'Шатун' }))
      .toEqual(['operator', 'stay', 'carrier']);
    expect(consentPurposesForTool('create_trip_request', { stay_wanted: true })).toEqual(['operators']);
  });
});

const PAGE_HASH = 'a'.repeat(64);
const PAGE = { origin: 'https://vedarai.ru', 'sec-fetch-site': 'same-origin' };
// Свой адрес у каждого вызова: предел роута — десять отправок в минуту с адреса.
let calls = 0;
const post = (body: unknown, from: Record<string, string> = PAGE) => new NextRequest('http://localhost/api/requests/pending', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': `10.2.2.${calls++ % 250}`, ...from }, body: JSON.stringify(body),
});

describe('открыть и отправить — только из браузера со страницы Ведара', () => {
  it('Origin сайта и same-origin — да; без Origin, чужой сайт, cross-site — нет', () => {
    const hd = (o: Record<string, string>) => new Headers(o);
    expect(fromVedarPage(hd(PAGE))).toBe(true);
    // Старый браузер без Sec-Fetch-Site: судит Origin.
    expect(fromVedarPage(hd({ origin: 'https://vedarai.ru' }))).toBe(true);
    expect(fromVedarPage(hd({ origin: 'https://www.vedarai.ru.evil.example', host: 'vedarai.ru' }))).toBe(false);
    expect(fromVedarPage(hd({}))).toBe(false);
    expect(fromVedarPage(hd({ origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }))).toBe(false);
    expect(fromVedarPage(hd({ origin: 'https://vedarai.ru', 'sec-fetch-site': 'cross-site' }))).toBe(false);
    expect(fromVedarPage(hd({ origin: 'null' }))).toBe(false);
  });

  it('серверный запрос агента без Origin — 403 на обоих роутах, база не тронута', async () => {
    expect((await readRoute(post({ token: TOKEN }, {}))).status).toBe(403);
    expect((await sendRoute(post({ token: TOKEN, pd_consent: true }, {}))).status).toBe(403);
    expect((await sendRoute(post({ token: TOKEN, pd_consent: true }, { origin: 'https://evil.example' }))).status).toBe(403);
    expect(h.query).not.toHaveBeenCalled();
    expect(h.runPublicTool).not.toHaveBeenCalled();
  });
});

describe('роуты страницы', () => {
  it('прочитать: телефон замаскирован, целиком в ответе его нет; комментарий — как уйдёт', async () => {
    h.query.mockResolvedValueOnce({ rows: [{ tool: 'create_booking_request', args: { tour: '36', name: 'Тест', phone: '+79001234567', comment: 'с ребёнком 7 лет' }, draft_text: 'Черновик заявки', consent_purposes: [], expires_at: new Date(), sent_at: null, expired: false }] });
    const res = await readRoute(post({ token: TOKEN }));
    const j = await res.json();
    expect(j.data).toMatchObject({ state: 'pending', draft: 'Черновик заявки', name: 'Тест', phone: '+7 *** ***-45-67', comment: 'с ребёнком 7 лет', consent_purposes: ['operator'] });
    expect(JSON.stringify(j)).not.toContain('9001234567');
  });

  it('прочитать: текст подбора тура виден человеку — он уходит адресату так же, как комментарий (ревью #5117)', async () => {
    h.query.mockResolvedValueOnce({ rows: [{ tool: 'create_trip_request', args: { selection: 'вулкан в августе, бюджет 200 тысяч', name: 'Тест', phone: '+79001234567', comment: 'с ребёнком 7 лет' }, draft_text: 'ч', consent_purposes: ['operators'], expires_at: new Date(), sent_at: null, expired: false }] });
    const j = await (await readRoute(post({ token: TOKEN }))).json();
    expect(j.data.comment).toBe('Подбор тура: вулкан в августе, бюджет 200 тысяч\nс ребёнком 7 лет');
  });

  it('прочитать: тексты согласия — записанные при черновике, а не догадка по аргументам', async () => {
    // Жильё названо алиасом (accommodation): догадка по аргументам его не видит, проход исполнителя — видел.
    h.query.mockResolvedValueOnce({ rows: [{ tool: 'create_trip_request', args: { tour: '36', accommodation: 'Кутха', name: 'Тест', phone: '+79001234567' }, draft_text: 'ч', consent_purposes: ['operator', 'stay', 'bogus'], expires_at: new Date(), sent_at: null, expired: false }] });
    const j = await (await readRoute(post({ token: TOKEN }))).json();
    expect(j.data.consent_purposes).toEqual(['operator', 'stay']);
  });

  it('прочитать: база не ответила — 503, а не «ссылка недействительна»', async () => {
    h.query.mockRejectedValueOnce(new Error('down'));
    expect((await readRoute(post({ token: TOKEN }))).status).toBe(503);
  });

  it('отправить без галочки — 400, заявка не трогается', async () => {
    const res = await sendRoute(post({ token: TOKEN, pd_consent: false }));
    expect(res.status).toBe(400);
    expect(h.query).not.toHaveBeenCalled();
  });

  it('отправить: второй раз — 410; сбой базы — 503', async () => {
    h.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] });
    expect((await sendRoute(post(await signed()))).status).toBe(410);
    h.query.mockRejectedValueOnce(new Error('down'));
    expect((await sendRoute(post(await signed()))).status).toBe(503);
  });
});

describe('отправка раньше времени (PR-1 разведки PT 02.12, дыра 1)', () => {
  const notReady = (opened: boolean) =>
    h.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ opened }] });

  it('страницу открыли только что — 425, исполнитель не вызван, текст зовёт подождать', async () => {
    notReady(true);
    const res = await sendRoute(post(await signed()));
    expect(res.status).toBe(425);
    const j425 = await res.json();
    expect(j425.error).toMatch(/подождите 3 секунды/);
    expect(j425.reason).toBe('too_early');
    expect(h.runPublicTool).not.toHaveBeenCalled();
  });

  it('страницу не открывали — 409, исполнитель не вызван, текст зовёт открыть ссылку заново', async () => {
    notReady(false);
    const res = await sendRoute(post(await signed()));
    expect(res.status).toBe(409);
    const j409 = await res.json();
    expect(j409.error).toMatch(/Откройте ссылку/);
    expect(j409.reason).toBe('not_opened');
    expect(h.runPublicTool).not.toHaveBeenCalled();
  });

  it('plan_changed — тоже 409, но без reason: заявка уже забрана, это не «рано»', async () => {
    h.query.mockResolvedValueOnce({ rows: [{ tool: 'create_booking_request', args: { tour: '36', plan_id: 'p-1' }, draft_text: 'ч', plan_revision: 'r1', via: 'mcp' }] });
    h.planRevisionOf.mockResolvedValue('r2');
    const res = await sendRoute(post(await signed(hashOf({ args: { tour: '36', plan_id: 'p-1' }, draft_text: 'ч', plan_revision: 'r1' }))));
    expect(res.status).toBe(409);
    expect((await res.json()).reason).toBeUndefined();
  });

  it('рано — заявка не отпускается и не стирается: ни одного UPDATE/DELETE помимо отказавшего забора', async () => {
    notReady(true);
    await sendRoute(post(await signed()));
    const writes = h.query.mock.calls.filter((c) => /UPDATE mcp_pending_requests|DELETE FROM mcp_pending_requests/.test(String(c[0])));
    expect(writes).toHaveLength(1);
    expect(String(writes[0]![0])).toMatch(/WITH old AS/);
  });

  it('исход not_ready не доходит до записи: sendPendingRequest возвращает причину', async () => {
    notReady(true);
    expect(await sendPendingRequest(TOKEN, { ip: '10.1.1.1', consentIp: '10.1.1.1', userAgent: '', proof: 'browser', draftHash: '0'.repeat(64) }))
      .toEqual({ kind: 'not_ready', reason: 'too_early' });
    expect(h.runPublicTool).not.toHaveBeenCalled();
  });

  it('сила доказательства: browser — только same-origin и обычный режим; одного Origin — origin', () => {
    const hd = (o: Record<string, string>) => new Headers(o);
    expect(consentProof(hd({ origin: 'https://vedarai.ru', 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors' }))).toBe('browser');
    expect(consentProof(hd({ origin: 'https://vedarai.ru', 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'same-origin' }))).toBe('browser');
    // Подставлен один заголовок Origin (скрипт) или старый браузер без Fetch Metadata.
    expect(consentProof(hd({ origin: 'https://vedarai.ru' }))).toBe('origin');
    expect(consentProof(hd({ origin: 'https://vedarai.ru', 'sec-fetch-site': 'same-origin' }))).toBe('origin');
    expect(consentProof(hd({ origin: 'https://vedarai.ru', 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate' }))).toBe('origin');
    expect(consentProof(hd({}))).toBe('origin');
  });

  it('роут передаёт исполнителю силу доказательства из заголовков запроса', async () => {
    const claimedRow = { rows: [{ tool: 'create_booking_request', args: { tour: '36', date: '2099-11-09', participants: 2, name: 'Тест', phone: '+70000000000' }, draft_text: 'ч', plan_revision: null, via: 'mcp' }] };
    const body = await signed(hashOf(claimedRow.rows[0]!));
    h.runPublicTool.mockResolvedValue({ kind: 'ok', text: BOOKED, handoffUrl: null });
    h.query.mockResolvedValueOnce(claimedRow);
    await sendRoute(post(body, { ...PAGE, 'sec-fetch-mode': 'cors' }));
    expect(h.runPublicTool).toHaveBeenLastCalledWith(expect.objectContaining({ sentByHuman: expect.objectContaining({ proof: 'browser' }) }));
    h.query.mockResolvedValueOnce(claimedRow);
    await sendRoute(post(body, { origin: 'https://vedarai.ru' }));
    expect(h.runPublicTool).toHaveBeenLastCalledWith(expect.objectContaining({ sentByHuman: expect.objectContaining({ proof: 'origin' }) }));
  });
});

describe('отправляется только то, что человек видел (#5111)', () => {
  const args = { tour: '36', date: '2099-11-09', name: 'Тест', phone: '+79001234567' };
  const row = { tool: 'create_booking_request', args, draft_text: 'Черновик', expires_at: '2099-01-01 10:00:00+00', plan_revision: null, via: 'mcp' };
  const writes = (re: RegExp) => h.query.mock.calls.filter((c) => re.test(String(c[0])));

  it('отпечаток, показанный страницей, подходит отправке; порядок ключей в базе не важен', async () => {
    h.query.mockResolvedValueOnce({ rows: [{ ...row, consent_purposes: [], expires_at: new Date(), sent_at: null, expired: false }] });
    const shown = (await (await readRoute(post({ token: TOKEN }))).json()).data.draft_hash;
    h.query.mockResolvedValueOnce({ rows: [{ ...row, args: Object.fromEntries(Object.entries(args).reverse()) }] });
    h.runPublicTool.mockResolvedValue({ kind: 'ok', text: BOOKED, handoffUrl: null });
    expect((await sendRoute(post(await signed(shown)))).status).toBe(200);
    expect(h.runPublicTool).toHaveBeenCalledTimes(1);
  });

  it('под открытой страницей сменились данные или текст — отказ без записи, заявка ждёт', async () => {
    const shown = hashOf(row);
    for (const now of [{ ...row, draft_text: 'Черновик. Маршрут закрыт' }, { ...row, args: { ...args, phone: '+79990000000' } }, { ...row, args: { ...args, date: '2099-12-01' } }]) {
      h.query.mockReset();
      h.query.mockResolvedValueOnce({ rows: [now] }).mockResolvedValueOnce({ rowCount: 1, rows: [] });
      const res = await sendRoute(post(await signed(shown)));
      expect(res.status).toBe(409);
      expect((await res.json()).reason).toBe('draft_changed');
      expect(writes(/SET sent_at = NULL/)).toHaveLength(1);
    }
    expect(h.runPublicTool).not.toHaveBeenCalled();
  });

  it('без отпечатка или без решённой задачи заявка не забирается', async () => {
    const ok = await signed();
    const wrong = (await confirmWorkDone(ok.draft_hash, 0)) ? 1 : 0;
    for (const body of [{ ...ok, draft_hash: undefined }, { ...ok, work: undefined }, { ...ok, work: wrong }, { ...ok, draft_hash: '1'.repeat(64) }]) {
      expect((await sendRoute(post(body))).status).toBe(409);
    }
    expect(h.query).not.toHaveBeenCalled();
  });

  it('новая опасность — 409 с её словами, заявка ждёт; отметка человека доходит до исполнителя', async () => {
    const hash = hashOf(row);
    const found = [{ key: 'kvert:Шивелуч:red', text: 'Шивелуч: красный код KVERT.' }];
    h.runPublicTool.mockImplementation(async (c: { sentByHuman: { risk: { ack: string[]; found?: unknown } } }) => {
      c.sentByHuman.risk.found = found;
      return c.sentByHuman.risk.ack.includes(found[0]!.key) ? { kind: 'ok', text: BOOKED, handoffUrl: null } : { kind: 'refused', text: 'т', code: 'risk_unconfirmed' };
    });
    h.query.mockResolvedValueOnce({ rows: [row] }).mockResolvedValueOnce({ rowCount: 1, rows: [] });
    const res = await sendRoute(post(await signed(hash)));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: 'risk', risks: found });
    expect(writes(/SET sent_at = NULL/)).toHaveLength(1);
    h.query.mockResolvedValueOnce({ rows: [row] });
    expect((await sendRoute(post(await signed(hash, { risk_ack: [found[0]!.key] })))).status).toBe(200);
  });

  it('опасность не прочиталась — «ещё ждёт», а не отправка вслепую', async () => {
    h.runPublicTool.mockResolvedValue({ kind: 'refused', text: 'т', code: 'risk_unread' });
    h.query.mockResolvedValueOnce({ rows: [row] }).mockResolvedValueOnce({ rowCount: 1, rows: [] });
    const res = await sendRoute(post(await signed(hashOf(row))));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/вулканов.*ещё ждёт/);
  });

  it('номер черновика и отпечаток не выдают ни ссылку, ни телефон', () => {
    expect(draftId(TOKEN)).toMatch(/^[0-9a-f]{12}$/);
    expect(hashOf(row)).toMatch(/^[0-9a-f]{64}$/);
    // Тот же черновик под другой ссылкой — другой отпечаток: телефон перебором не подобрать.
    expect(draftHash('B'.repeat(32), { tool: row.tool, args, draftText: 'Черновик', planRevision: null })).not.toBe(hashOf(row));
  });
});

describe('страница /confirm', () => {
  it('предупреждение у мест тура: кнопка ждёт отдельной отметки, отправка уходит с ней', async () => {
    window.location.hash = `#${TOKEN}`;
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (url === '/api/requests/pending') return new Response(JSON.stringify({ success: true, data: { state: 'pending', draft: 'Черновик', name: 'Тест', phone: '+7', consent_purposes: ['operator'], draft_hash: PAGE_HASH, expires_at: new Date().toISOString() } }));
      bodies.push(JSON.parse(String(init.body)));
      return bodies.length === 1
        ? new Response(JSON.stringify({ success: false, error: 'Заявка ещё не отправлена', reason: 'risk', risks: [{ key: 'k1', text: 'Шивелуч: красный код KVERT.' }] }), { status: 409 })
        : new Response(JSON.stringify({ success: true, data: { created: true, text: 'Заявка создана.' } }));
    }));
    render(<ConfirmClient />);
    await screen.findByText('Черновик');
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Отправить/ }));
    await screen.findByText('Шивелуч: красный код KVERT.');
    const button = screen.getByRole('button', { name: /Отправить/ }) as HTMLButtonElement;
    await waitFor(() => expect(button.textContent).toBe('Отправить'));
    expect(button.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: /Предупреждение прочитано/ }));
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await screen.findByText('Заявка отправлена');
    expect(bodies.map((b) => b.risk_ack)).toEqual([[], ['k1']]);
    vi.unstubAllGlobals();
  });

  it('заявка обновилась — страница показывает новую и просит согласие заново', async () => {
    window.location.hash = `#${TOKEN}`;
    let reads = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url !== '/api/requests/pending') return new Response(JSON.stringify({ success: false, error: 'Данные заявки обновились', reason: 'draft_changed' }), { status: 409 });
      reads += 1;
      return new Response(JSON.stringify({ success: true, data: { state: 'pending', draft: `Черновик ${reads}`, name: 'Тест', phone: '+7', consent_purposes: ['operator'], draft_hash: PAGE_HASH, expires_at: new Date().toISOString() } }));
    }));
    render(<ConfirmClient />);
    await screen.findByText('Черновик 1');
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Отправить/ }));
    await screen.findByText('Черновик 2');
    expect(screen.getByText('Данные заявки обновились')).toBeTruthy();
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    vi.unstubAllGlobals();
  });

  it('черновик, имя и замаскированный телефон; «Отправить» — только с галочкой; исход — словами сервера', async () => {
    window.location.hash = `#${TOKEN}`;
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/requests/pending') {
        return new Response(JSON.stringify({ success: true, data: { state: 'pending', draft: 'Черновик заявки: тур «Мутновский вулкан»', name: 'Тест', phone: '+7 *** ***-45-67', consent_purposes: ['operator'], draft_hash: PAGE_HASH, expires_at: new Date().toISOString() } }));
      }
      return new Response(JSON.stringify({ success: true, data: { created: true, text: 'Заявка создана.' } }));
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<ConfirmClient />);
    await screen.findByText('Черновик заявки: тур «Мутновский вулкан»');
    expect(screen.getByText('+7 *** ***-45-67')).toBeTruthy();
    const button = screen.getByRole('button', { name: /Отправить/ });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox'));
    expect((button as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByText('Заявка отправлена')).toBeTruthy());
    const sent = fetchMock.mock.calls.find((c) => c[0] === '/api/requests/pending/send')!;
    expect(JSON.parse(String((sent[1] as RequestInit).body))).toEqual({ token: TOKEN, pd_consent: true, draft_hash: PAGE_HASH, work: expect.any(Number), risk_ack: [] });
    vi.unstubAllGlobals();
  });

  it('комментарий виден; временный отказ — форма остаётся, нажать можно снова', async () => {
    window.location.hash = `#${TOKEN}`;
    let sends = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/requests/pending') {
        return new Response(JSON.stringify({ success: true, data: { state: 'pending', draft: 'Черновик', name: 'Тест', phone: '+7 *** ***-45-67', comment: 'с ребёнком 7 лет', consent_purposes: ['operator'], draft_hash: PAGE_HASH, expires_at: new Date().toISOString() } }));
      }
      sends += 1;
      return sends === 1
        ? new Response(JSON.stringify({ success: false, error: 'Слишком много заявок с этого адреса за час — эта заявка не отправлена, но ещё ждёт.' }), { status: 503 })
        : new Response(JSON.stringify({ success: true, data: { created: true, text: 'Заявка создана.' } }));
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<ConfirmClient />);
    await screen.findByText('с ребёнком 7 лет');
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Отправить/ }));
    await screen.findByText(/ещё ждёт/);
    expect(screen.queryByText('Заявка не отправлена')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Отправить/ }));
    await waitFor(() => expect(screen.getByText('Заявка отправлена')).toBeTruthy());
    vi.unstubAllGlobals();
  });

  it('«рано» (425) и «не открывали» (409) — не итог: форма остаётся, повторить можно', async () => {
    window.location.hash = `#${TOKEN}`;
    const answers = [
      new Response(JSON.stringify({ success: false, error: 'Заявка ещё не отправлена: страница открылась только что.', reason: 'too_early' }), { status: 425 }),
      new Response(JSON.stringify({ success: false, error: 'Откройте ссылку из сообщения помощника заново', reason: 'not_opened' }), { status: 409 }),
      new Response(JSON.stringify({ success: true, data: { created: true, text: 'Заявка создана.' } })),
    ];
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/requests/pending') {
        return new Response(JSON.stringify({ success: true, data: { state: 'pending', draft: 'Черновик', name: 'Тест', phone: '+7 *** ***-45-67', consent_purposes: ['operator'], draft_hash: PAGE_HASH, expires_at: new Date().toISOString() } }));
      }
      return answers.shift()!;
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<ConfirmClient />);
    await screen.findByText('Черновик');
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Отправить/ }));
    await screen.findByText(/страница открылась только что/);
    expect(screen.queryByText('Заявка не отправлена')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Отправить/ }));
    await screen.findByText(/Откройте ссылку/);
    expect(screen.queryByText('Заявка не отправлена')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Отправить/ }));
    await waitFor(() => expect(screen.getByText('Заявка отправлена')).toBeTruthy());
    vi.unstubAllGlobals();
  });

  it('409 plan_changed (без reason) — окончательный итог, а не повторяемая ошибка', async () => {
    window.location.hash = `#${TOKEN}`;
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/requests/pending') {
        return new Response(JSON.stringify({ success: true, data: { state: 'pending', draft: 'Черновик', name: 'Тест', phone: '+7 *** ***-45-67', consent_purposes: ['operator'], draft_hash: PAGE_HASH, expires_at: new Date().toISOString() } }));
      }
      return new Response(JSON.stringify({ success: false, error: PENDING_PLAN_CHANGED_TEXT }), { status: 409 });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<ConfirmClient />);
    await screen.findByText('Черновик');
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Отправить/ }));
    await screen.findByText('Заявка не отправлена');
    expect(screen.getByText(/План поездки изменился/)).toBeTruthy();
    // Повтора нет: форма ушла, кнопки «Отправить» больше нет, второго запроса не было.
    expect(screen.queryByRole('button', { name: /Отправить/ })).toBeNull();
    expect(fetchMock.mock.calls.filter((c) => c[0] === '/api/requests/pending/send')).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it('на телефоне понятно, почему кнопка не жмётся и до какого времени ссылка; после отправки фокус — на итоге (проход 25.11)', async () => {
    window.location.hash = `#${TOKEN}`;
    const expires = new Date(Date.now() + 60 * 60_000).toISOString();
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/requests/pending') {
        return new Response(JSON.stringify({ success: true, data: { state: 'pending', draft: 'Черновик', name: 'Тест', phone: '+7 *** ***-45-67', consent_purposes: ['operator'], draft_hash: PAGE_HASH, expires_at: expires } }));
      }
      return new Response(JSON.stringify({ success: true, data: { created: true, text: 'Заявка создана.' } }));
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<ConfirmClient />);
    await screen.findByText('Черновик');
    const button = screen.getByRole('button', { name: /Отправить/ });
    const hint = screen.getByText('Отметьте согласие выше, чтобы отправить.');
    expect(button.getAttribute('aria-describedby')).toBe(hint.id);
    expect(screen.getByText(new RegExp(`Ссылка действует до ${expiresAtLabel(expires)!}`))).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.queryByText('Отметьте согласие выше, чтобы отправить.')).toBeNull();
    expect(button.getAttribute('aria-describedby')).toBeNull();
    fireEvent.click(button);
    await screen.findByText('Заявка отправлена');
    // Фокус ставит эффект после отрисовки (useEffect в _ConfirmClient): текст
    // в документе раньше, чем фокус на итоге. Проверка сразу после текста
    // гонялась с эффектом и под нагрузкой падала — CI на main 26.11 (#3852).
    // Ждём сам фокус; не перейдёт вовсе — waitFor падает по сроку.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText('Заявка отправлена').closest('section')));
    vi.unstubAllGlobals();
  });

  it('время ссылки: «ЧЧ:ММ»; дата не разобралась — строки нет', () => {
    expect(expiresAtLabel('2099-01-01T10:05:00Z')).toMatch(/^\d{2}:\d{2}$/);
    expect(expiresAtLabel('')).toBeNull();
    expect(expiresAtLabel('не дата')).toBeNull();
  });

  it('неполная ссылка — объяснение, а не запрос к серверу', async () => {
    window.location.hash = '#abc';
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<ConfirmClient />);
    await screen.findByText(/Ссылка неполная/);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
