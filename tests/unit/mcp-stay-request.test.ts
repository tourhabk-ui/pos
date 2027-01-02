/**
 * Сторож: MCP-инструмент create_stay_request — заявка хозяину жилья
 * (решение владельца 10.10: «да делай» на «то же, что новая форма: даты,
 * гости, телефон, сообщение хозяину в MAX»).
 *
 * Поведенчески, через POST роута:
 *   - путь тот же, что у формы (lib/stay/stay-request-service): строка
 *     stay_requests с согласием варианта «владельцу жилья» и источником mcp,
 *     сообщение хозяину строго в его адрес и оператору платформы всегда;
 *   - три исхода доставки называются агенту по-разному, «не дошло никому» —
 *     отказ, а не «владелец перезвонит»;
 *   - без согласия ничего не пишется и не отправляется;
 *   - объект с сайтом брони или своими номерами заявку не принимает, и ответ
 *     называет его путь; «не найдено» и «база не ответила» — разные ответы;
 *   - даты проверяются до записи; телефон человека в ответ модели не уходит;
 *   - ключ статуса (14.10, миграция 1238): на строку заявки, в ответе ключ и
 *     страница заявки, а ответа владельца, которого платформа не видит, хвост
 *     не обещает; не дошло никому — ключа нет.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { createHash } from 'node:crypto';

const { query, sendPdAlertMock } = vi.hoisted(() => ({
  query: vi.fn(),
  sendPdAlertMock: vi.fn(),
}));

vi.mock('@/lib/kuzmich/core', () => ({ executeKuzmichTool: async () => 'ok' }));
vi.mock('@/lib/db-pool', () => ({
  pool: { query, connect: async () => ({ query, release: () => {} }) },
}));
vi.mock('@/lib/notifications/pd-alert', () => ({
  sendPdAlert: (p: unknown) => sendPdAlertMock(p),
}));

// Отложенные заявки агента — в памяти: отправку «нажимает» тест за человека.
vi.mock('@/lib/mcp/pending-request', async (orig) => (await import('../helpers/mcp-two-step')).memoryPendingModule(await orig()));

import { POST } from '@/app/api/mcp/route';
import type { PublicToolOutcome } from '@/lib/mcp/tool-outcome';
import { STAY_REQUEST_TOOL, WRITE_TOOL_NAMES, CALLABLE_MCP_TOOL_NAMES } from '@/lib/mcp/public-tools';
import { PD_CONSENT_STAY_VERSION } from '@/lib/legal/pd-consent';
import { isDraft, sendAsHuman } from '../helpers/mcp-two-step';

const KUTHA_ID = '3b2551c7-ed5c-47c8-bb93-41ca6a278c1e';

type Found = { id: string; name: string; has_site: boolean; has_rooms: boolean; has_phone: boolean };
let lookup: Found[] | Error;
let owner: { max_chat_id: string | null; telegram_chat_id: string | null } | null;

let ip = 0;
function call(args: Record<string, unknown>) {
  ip += 1;
  return POST(new NextRequest('http://localhost/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': `10.9.${Math.floor(ip / 250)}.${ip % 250}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_stay_request', arguments: args } }),
  }));
}
const result = async (res: Response) => (await res.json()).result as { isError?: boolean; content: Array<{ text: string }> };

const ARGS = {
  accommodation: 'Кутха', check_in: '2027-07-10', check_out: '2027-07-12', guests: 9,
  name: 'Иван Петров', phone: '8 900 123-45-67', comment: 'Баня вечером', consent: true,
};

const inserts = () => query.mock.calls.filter(([sql]) => /INSERT INTO stay_requests/.test(String(sql)));

const written = () => [
  query.mock.calls.filter(([sql]) => /INSERT INTO (stay_requests|agent_request_keys|agent_request_notify)|UPDATE stay_requests/.test(String(sql))).length,
  sendPdAlertMock.mock.calls.length,
];
/** Исход отправки человеком — в форме результата tools/call (как переводит POST). */
function asResult(out: PublicToolOutcome): { isError?: boolean; content: Array<{ text: string }> } {
  if (out.kind === 'ok') return { content: [{ text: out.text }] };
  return { isError: true, content: [{ text: out.kind === 'unknown_tool' ? out.message : out.text }] };
}
let sendIp = 0;
const lastSendIp = () => `10.9.251.${sendIp}`;
/** «Отправить» человеком на странице. */
async function humanSends(draftText: string) {
  sendIp += 1;
  return asResult(await sendAsHuman(draftText, lastSendIp()));
}
/**
 * Заявку внешнего агента отправляет человек на /confirm (lib/mcp/pending-request,
 * pending-confirm). Вызов агента дошёл до записи — черновик: ни строки
 * заявки, ни ключа, ни сообщения хозяину; тогда «нажимает» человек, и
 * возвращается исход его отправки. Ответ до записи (отказ, объект не
 * принимает заявку) ссылки не несёт и возвращается как есть.
 */
async function send(args: Record<string, unknown>) {
  const before = written();
  const first = await result(await call(args));
  const text = first.content[0]?.text ?? '';
  if (!isDraft(text)) return first;
  expect(first.isError).toBeUndefined();
  expect(written()).toEqual(before);
  return humanSends(text);
}

beforeEach(() => {
  process.env.MCP_HASH_SALT = 'соль-для-теста';
  lookup = [{ id: KUTHA_ID, name: 'Кутха', has_site: false, has_rooms: false, has_phone: true }];
  owner = { max_chat_id: '777', telegram_chat_id: null };
  sendPdAlertMock.mockReset().mockResolvedValue({ delivered: true, channel: 'max', reason: 'доставлено в MAX' });
  query.mockReset().mockImplementation(async (sql: string) => {
    if (/COUNT\(\*\)/.test(sql)) return { rows: [{ a: '0', b: '0', c: '0' }] };
    if (/AS has_site/.test(sql)) {
      if (lookup instanceof Error) throw lookup;
      return { rows: lookup };
    }
    if (/AS max_chat_id/.test(sql)) {
      return { rows: owner ? [{ name: 'Кутха', price_from: '24000', price_to: '28000', ...owner }] : [] };
    }
    if (/INSERT INTO stay_requests/.test(sql)) return { rows: [{ id: 'sr-1' }] };
    return { rows: [] };
  });
});

describe('инструмент объявлен как заявка', () => {
  it('пишущий, требует объект, имя, телефон и согласие; даты — названные или из плана', () => {
    expect(CALLABLE_MCP_TOOL_NAMES.has('create_stay_request')).toBe(true);
    expect(WRITE_TOOL_NAMES.has('create_stay_request')).toBe(true);
    // Даты обязательны без плана — это держит исполнение (отказ «Дата заезда»);
    // с plan_id они берутся из плана (аудит планировщика 07.11, M7).
    expect([...STAY_REQUEST_TOOL.inputSchema.required]).toEqual(['accommodation', 'name', 'phone', 'consent']);
    expect(STAY_REQUEST_TOOL.inputSchema.properties).toHaveProperty('plan_id');
    // Согласие называет настоящего получателя — владельца жилья.
    expect(STAY_REQUEST_TOOL.inputSchema.properties.consent.description).toMatch(/передачу владельцу жилья/);
    expect(STAY_REQUEST_TOOL.description).toMatch(/не бронь и не оплата/);
  });
});

describe('путь формы: запись, согласие, доставка', () => {
  it('хозяин подключён: строка с согласием «жильё» человека со страницы, дверь mcp, хозяину в его адрес и оператору', async () => {
    const r = await send(ARGS);
    expect(r.isError).toBeUndefined();
    expect(r.content[0].text).toMatch(/Заявка передана владельцу в мессенджер: "Кутха", заезд 2027-07-10, выезд 2027-07-12 \(ночей: 2\), гостей 9/);
    expect(r.content[0].text).toMatch(/не бронь и не оплата/);

    expect(inserts()).toHaveLength(1);
    const params = inserts()[0][1] as unknown[];
    expect(params[0]).toBe(KUTHA_ID);
    expect(params.slice(1, 7)).toEqual(['2027-07-10', '2027-07-12', 9, 'Иван Петров', '+79001234567', 'Баня вечером']);
    // Согласие дал человек на странице отправки (#3399, п. 4) — с адресом
    // страницы, а не заявление агента с адресом вызова.
    expect(params[8]).toBe(lastSendIp());
    expect(params[9]).toBe('request-page');
    expect(params[10]).toBe(PD_CONSENT_STAY_VERSION);
    // Дверь (1213) — в той же вставке.
    expect(params[11]).toBe('mcp');
    // Исход записан: хозяину и платформе — в MAX.
    const upd = query.mock.calls.filter(([sql]) => /UPDATE stay_requests/.test(String(sql)));
    expect(upd).toHaveLength(1);
    expect(upd[0][1]).toEqual(['sr-1', 'max', 'доставлено в MAX', 'max', 'доставлено в MAX']);

    expect(sendPdAlertMock).toHaveBeenCalledTimes(2);
    const [toOwner, toAdmin] = sendPdAlertMock.mock.calls.map(([p]) => p as { to?: unknown; text: string; stub: string });
    expect(toOwner.to).toEqual({ maxChatId: '777', telegramChatId: null });
    expect(toAdmin.to).toBeUndefined();
    // ПД — в тексте для MAX, заглушка без них.
    expect(toOwner.text).toContain('+79001234567');
    expect(toOwner.stub).not.toContain('+79001234567');
  });

  it('телефон человека в ответ модели не уходит', async () => {
    // Ни в черновике первого вызова, ни в ответе на запись.
    const draft = await result(await call(ARGS));
    expect(isDraft(draft.content[0].text)).toBe(true);
    expect(JSON.stringify(draft)).not.toMatch(/9001234567|123-45-67/);
    const r = await send(ARGS);
    expect(JSON.stringify(r)).not.toMatch(/9001234567|123-45-67/);
  });

  it('хозяин не подключён: только оператору, и агент слышит это', async () => {
    owner = { max_chat_id: null, telegram_chat_id: null };
    const r = await send(ARGS);
    expect(r.isError).toBeUndefined();
    expect(r.content[0].text).toMatch(/Заявка передана оператору Ведара/);
    expect(sendPdAlertMock).toHaveBeenCalledTimes(1);
    // Слать хозяину было некуда — это и записано, а не «не дошло».
    const upd = query.mock.calls.filter(([sql]) => /UPDATE stay_requests/.test(String(sql)));
    expect((upd[0][1] as unknown[]).slice(1, 2)).toEqual(['no_address']);
  });

  it('не дошло никому — отказ, а не «владелец перезвонит»', async () => {
    sendPdAlertMock.mockResolvedValue({ delivered: false, channel: 'max', reason: 'сбой' });
    const r = await send(ARGS);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/передать её владельцу сейчас не удалось/);
    expect(r.content[0].text).not.toMatch(/Владелец перезвонит/);
  });
});

describe('без согласия — ничего', () => {
  it('consent: false у агента — не пишется и не отправляется: черновик, согласие даёт человек', async () => {
    // Согласие агента ничего не решает (#3399, п. 4): вызов агента — черновик
    // при любом consent.
    const r = await result(await call({ ...ARGS, consent: false }));
    expect(r.isError).toBeUndefined();
    expect(isDraft(r.content[0].text)).toBe(true);
    expect(inserts()).toHaveLength(0);
    expect(written()).toEqual([0, 0]);
    expect(sendPdAlertMock).not.toHaveBeenCalled();
    // Строка и сообщения — только нажатием человека, с его согласием.
    const sent = await humanSends(r.content[0].text);
    expect(sent.isError, sent.content[0].text).toBeUndefined();
    expect(inserts()).toHaveLength(1);
    expect((inserts()[0][1] as unknown[])[9]).toBe('request-page');
  });

  it('поля consent нет — отказ «поля нет»', async () => {
    const { consent: _drop, ...noConsent } = ARGS;
    const r = await send(noConsent);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/нет поля consent/);
  });
});

describe('какой объект принимает заявку', () => {
  it('объект с сайтом брони — путь назван, заявки нет', async () => {
    lookup = [{ id: KUTHA_ID, name: 'Гостиница', has_site: true, has_rooms: false, has_phone: true }];
    const r = await send(ARGS);
    expect(r.content[0].text).toMatch(/не принимает: бронь и свободные даты — на сайте объекта/);
    expect(inserts()).toHaveLength(0);
  });

  it('объект со своими номерами — бронь номера на карточке', async () => {
    lookup = [{ id: KUTHA_ID, name: 'База', has_site: false, has_rooms: true, has_phone: true }];
    const r = await send(ARGS);
    expect(r.content[0].text).toMatch(/свои номера на платформе/);
    expect(inserts()).toHaveLength(0);
  });

  it('не найдено и несколько подходящих — разные ответы', async () => {
    lookup = [];
    expect((await send(ARGS)).content[0].text).toMatch(/не найдено среди опубликованных/);
    lookup = [
      { id: KUTHA_ID, name: 'Кутха у реки', has_site: false, has_rooms: false, has_phone: true },
      { id: 'b', name: 'Кутха на горе', has_site: false, has_rooms: false, has_phone: true },
    ];
    expect((await send(ARGS)).content[0].text).toMatch(/подходит несколько объектов: Кутха у реки; Кутха на горе/);
    expect(inserts()).toHaveLength(0);
  });

  it('база не ответила — отказ проверки, а не «не найдено»', async () => {
    lookup = Object.assign(new Error('connection refused'), { code: '08006' });
    const r = await send(ARGS);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/Не удалось проверить объект/);
    expect(r.content[0].text).not.toMatch(/не найдено/);
  });
});

describe('даты проверяются до записи', () => {
  it.each([
    [{ check_out: '2027-07-10' }, /Дата выезда должна быть позже даты заезда/],
    [{ check_out: '2027-10-10' }, /Не больше 60 ночей/],
    [{ check_in: '2020-01-01', check_out: '2020-01-03' }, /Дата заезда уже прошла/],
    [{ check_in: '2027-02-30', check_out: '2027-03-02' }, /нет в календаре/],
  ])('%o — отказ', async (patch, text) => {
    const r = await send({ ...ARGS, ...patch });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(text);
    expect(inserts()).toHaveLength(0);
  });
});

describe('ключ статуса заявки на жильё (14.10, миграция 1238)', () => {
  const keyInserts = () => query.mock.calls.filter(([sql]) => /INSERT INTO agent_request_keys/.test(String(sql)));

  it('ключ — на строку заявки; в ответе ключ и страница заявки, а в базе только его хеш', async () => {
    const r = await send(ARGS);
    expect(r.isError).toBeUndefined();
    const text = r.content[0].text;
    expect(keyInserts()).toHaveLength(1);
    const params = keyInserts()[0][1] as unknown[];
    // lead_id и seat_request_id пусты, цель — строка stay_requests.
    expect(params.slice(1, 5)).toEqual([null, null, 'sr-1', 'create_stay_request']);
    const key = /Ключ статуса заявки: ([A-Za-z0-9_-]{20,})/.exec(text)?.[1];
    expect(key).toBeDefined();
    expect(params[0]).toBe(createHash('sha256').update(key!, 'utf8').digest('hex'));
    expect(text).toContain(`/request-status#${key}`);
    expect(text).toMatch(/согласие на передачу данных владельцу жилья/);
    // Ответ владельца платформа не видит — хвост его не обещает.
    expect(text).not.toMatch(/ответил ли оператор|видит ответ оператора/);
  });

  it('не дошло никому — отказ, и ключа нет', async () => {
    sendPdAlertMock.mockResolvedValue({ delivered: false, channel: 'none', reason: 'сбой' });
    const r = await send(ARGS);
    expect(r.isError).toBe(true);
    expect(keyInserts()).toHaveLength(0);
  });

  it('ключ не записался — заявка всё равно передана, и агент слышит, что ключа нет', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const base = query.getMockImplementation();
    query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (/INSERT INTO agent_request_keys/.test(sql)) throw Object.assign(new Error('relation missing'), { code: '42P01' });
      return base!(sql, params);
    });
    const r = await send(ARGS);
    expect(r.isError).toBeUndefined();
    expect(r.content[0].text).toMatch(/Заявка передана владельцу/);
    expect(r.content[0].text).toMatch(/Ключ статуса заявки не выдан/);
    expect(r.content[0].text).not.toContain('/request-status#');
    spy.mockRestore();
  });
});

describe('notify_url у заявки на жильё (29.10)', () => {
  const URL_ = 'https://hooks.agent-example.ru/in';
  const notifyInserts = () => query.mock.calls.filter(([sql]) => /INSERT INTO agent_request_notify/.test(String(sql)));
  let savedKey: string | undefined;
  beforeEach(() => { savedKey = process.env.ENCRYPTION_KEY; process.env.ENCRYPTION_KEY = 'c'.repeat(64); });
  afterEach(() => { if (savedKey === undefined) delete process.env.ENCRYPTION_KEY; else process.env.ENCRYPTION_KEY = savedKey; });

  it('подписка заводится на ключ этой заявки; агенту сказано, когда придёт уведомление (#4479)', async () => {
    const base = query.getMockImplementation();
    query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (/INSERT INTO agent_request_keys/.test(sql)) return { rows: [{ id: 'key-1' }] };
      if (/INSERT INTO agent_request_notify/.test(sql)) return { rows: [{ id: 'n-1' }] };
      return base!(sql, params);
    });
    const r = await send({ ...ARGS, notify_url: URL_ });
    expect(r.isError).toBeUndefined();
    const text = r.content[0]!.text;
    expect(text).toMatch(/Ключ статуса заявки:/);
    expect(text).toMatch(/номер подписки nr_/);
    expect(text).toMatch(/владелец ответит кнопкой .*или не ответит в срок/);
    expect(notifyInserts()).toHaveLength(1);
    expect((notifyInserts()[0]![1] as unknown[])[0]).toBe('key-1');
  });

  it('неверный адрес — заявка не создаётся, отказ называет поле', async () => {
    const r = await send({ ...ARGS, notify_url: 'http://127.0.0.1/in' });
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toMatch(/notify_url/);
    expect(inserts()).toHaveLength(0);
  });

  it('без notify_url — фразы нет', async () => {
    const r = await send(ARGS);
    expect(r.content[0]!.text).not.toMatch(/notify_url/);
    expect(notifyInserts()).toHaveLength(0);
  });
});
