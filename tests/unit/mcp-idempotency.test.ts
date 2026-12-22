/**
 * idempotency_key у заявок MCP (#4466) — правила ключа и двери, вызовом.
 *
 * Весь путь с базой — tests/integration/mcp-idempotency.pg.test.ts. Здесь то,
 * что база не решает: какой ключ годен, что считается теми же данными, и что
 * дверь говорит агенту, когда повтор проверить нечем.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({ query: vi.fn(), createLead: vi.fn(async (_: Record<string, unknown>) => 'lead-1' as string | null), log: vi.fn() }));
vi.mock('@/lib/leads/create', () => ({
  createLead: (p: Record<string, unknown>) => h.createLead(p),
  createLeadDetailed: async (p: Record<string, unknown>) => { const id = await h.createLead(p); return id ? { id, created: true } : null; },
  findRecentLeadByCommentPrefix: async () => null,
}));
vi.mock('@/lib/kuzmich/core', () => ({ executeKuzmichTool: async () => 'ok' }));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: async () => ({ channel: 'max', delivered: true, reason: 'подставной' }) }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: h.query, connect: async () => ({ query: h.query, release: () => {} }) } }));
vi.mock('@/lib/mcp/call-log', async (orig) => ({ ...(await orig<Record<string, unknown>>()), logMcpToolCall: (p: unknown) => h.log(p), logMcpClient: () => undefined }));

import { POST, runPublicTool } from '@/app/api/mcp/route';
import { readIdempotencyKey, requestIdentity } from '@/lib/mcp/idempotency';
import { PUBLIC_MCP_TOOLS, WRITE_TOOL_NAMES } from '@/lib/mcp/public-tools';
import { SEND_INPUT_KEY } from '@/lib/mcp/send-elicitation';

const KEY = '0b1f7f0e-6a51-4c53-9f8e-5b6d2f4a4466';
const LEAD = { name: 'Иван Петров', phone: '+79001234567', consent: true, comment: 'Хотим на вулкан в августе, 4 человека, бюджет 200000 руб' };
const MODERN = '2026-07-28';

type Row = { same: boolean; sent: boolean; recorded: boolean | null; expired: boolean };
/** База: строка под ключом и вставка черновика; прочее — пусто. */
function db(row: Row | null, inserted: boolean | null = true) {
  h.query.mockImplementation(async (sql: string) => {
    if (/COUNT\(\*\)/.test(sql)) return { rows: [{ a: '0', b: '0', c: '0' }] };
    if (/args_fingerprint IS NOT DISTINCT FROM/.test(sql)) return { rows: row ? [row] : [] };
    if (/INSERT INTO mcp_pending_requests/.test(sql)) return { rows: inserted === null ? [] : [{ inserted }] };
    return { rows: [] };
  });
}
const wrote = (re: RegExp) => h.query.mock.calls.filter((c) => re.test(String(c[0])));

let ip = 0;
async function call(args: Record<string, unknown>, modern = false) {
  ip += 1;
  const res = await POST(new NextRequest('http://localhost/api/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json', 'x-real-ip': `10.66.${Math.floor(ip / 250)}.${(ip % 250) + 1}`,
      ...(modern ? { 'mcp-protocol-version': MODERN, 'mcp-method': 'tools/call', 'mcp-name': 'create_lead' } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
      name: 'create_lead', arguments: args,
      ...(modern ? { _meta: {
        'io.modelcontextprotocol/protocolVersion': MODERN,
        'io.modelcontextprotocol/clientInfo': { name: 'TestClient', version: '1.0.0' },
        'io.modelcontextprotocol/clientCapabilities': { elicitation: { url: {} } },
      } } : {}),
    } }),
  }));
  const { result } = await res.json() as { result: { content?: Array<{ text: string }>; isError?: boolean; inputRequests?: Record<string, unknown>; structuredContent?: { error?: { code: string }; confirmation?: { url: string; state?: string } } } };
  return { text: result.content?.[0]?.text ?? '', isError: result.isError === true, sc: result.structuredContent, inputRequests: result.inputRequests };
}

beforeEach(() => {
  process.env.MCP_HASH_SALT = 'соль-для-теста';
  process.env.MCP_STATE_SECRET = 'ключ-состояния-для-теста-0123456789';
  h.query.mockReset();
  h.createLead.mockClear();
  h.log.mockClear();
  db(null);
});

describe('какой ключ годен', () => {
  it('нет и пусто — ключа нет; короткий, длинный, с пробелом и не строка — отказ, а не молчание', () => {
    for (const raw of [undefined, null, '', '  ']) expect(readIdempotencyKey(raw)).toEqual({ kind: 'none' });
    expect(readIdempotencyKey(` ${KEY} `)).toEqual({ kind: 'ok', key: KEY });
    expect(readIdempotencyKey('a'.repeat(16)).kind).toBe('ok');
    expect(readIdempotencyKey('a'.repeat(128)).kind).toBe('ok');
    for (const raw of ['a'.repeat(15), 'a'.repeat(129), `${KEY} x`, 'ключ-из-кириллицы-0001', 1234567890123456, {}]) expect(readIdempotencyKey(raw)).toEqual({ kind: 'bad' });
  });

  it('негодный ключ: отказ кодом, черновика нет, ключ в журнал не попал', async () => {
    const r = await call({ ...LEAD, idempotency_key: 'коротко' });
    expect(r.isError).toBe(true);
    expect(r.sc?.error?.code).toBe('bad_idempotency_key');
    expect(wrote(/INSERT INTO mcp_pending_requests/)).toHaveLength(0);
    expect(h.log).toHaveBeenCalledWith(expect.objectContaining({ ok: false, errorCode: 'bad_idempotency_key' }));
    expect(JSON.stringify(h.log.mock.calls)).not.toContain('коротко');
  });

  it('поле есть у всех шести заявок, необязательно, и описание говорит о повторе', () => {
    for (const t of PUBLIC_MCP_TOOLS.filter((x) => WRITE_TOOL_NAMES.has(x.name))) {
      const schema = t.inputSchema as { properties: Record<string, { type: string; description: string }>; required: string[] };
      expect(schema.properties.idempotency_key?.type, t.name).toBe('string');
      expect(schema.properties.idempotency_key?.description, t.name).toMatch(/^Optional .*retry with the same key and data/);
      expect(schema.required, t.name).not.toContain('idempotency_key');
    }
  });
});

describe('те же данные или другая заявка', () => {
  const id = (over: Partial<Parameters<typeof requestIdentity>[0]> = {}) => requestIdentity({
    tool: 'create_lead', key: KEY, phone: '+79001234567', args: { name: 'Иван', participants: 2, phone: '8900' }, planRevision: null, isSelf: false, ...over,
  })!;

  it('порядок полей, число строкой, согласие и вид номера — не разница', () => {
    expect(id({ args: { phone: '+7900', consent: true, idempotency_key: KEY, participants: '2', name: ' Иван ' } })).toEqual(id());
  });

  it('другие слова, люди или правка плана — тот же ключ, другие данные', () => {
    for (const other of [id({ args: { name: 'Иван', participants: 3 } }), id({ planRevision: 'r2' }), id({ args: { name: 'Иван', participants: 2, comment: 'x' } })]) {
      expect(other.token).toBe(id().token);
      expect(other.fingerprint).not.toBe(id().fingerprint);
    }
  });

  it('другой телефон, инструмент, ключ или проверка владельца — другая ссылка', () => {
    const tokens = [id(), id({ phone: '+79001234568' }), id({ tool: 'create_stay_request' }), id({ key: `${KEY}1` }), id({ isSelf: true })].map((x) => x.token);
    expect(new Set(tokens).size).toBe(5);
    for (const t of tokens) expect(t).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  it('соль сервера решает токен: по ключу и телефону его не вычислить; нет соли — нет и ответа', () => {
    const before = id().token;
    process.env.MCP_HASH_SALT = 'другая-соль';
    expect(id().token).not.toBe(before);
    delete process.env.MCP_HASH_SALT;
    expect(requestIdentity({ tool: 't', key: KEY, phone: '+7', args: {}, planRevision: null, isSelf: false })).toBeNull();
  });
});

describe('что слышит агент', () => {
  it('повтор черновика — та же ссылка и слово «повтор»', async () => {
    const first = await call({ ...LEAD, idempotency_key: KEY });
    expect(first.text).not.toMatch(/повтор по idempotency_key/);
    db({ same: true, sent: false, recorded: null, expired: false }, false);
    const again = await call({ ...LEAD, idempotency_key: KEY });
    expect(again.sc?.confirmation).toEqual({ ...first.sc?.confirmation });
    expect(again.text).toMatch(/повтор по idempotency_key/);
    // В базу ушли не сам ключ-ссылка, а её хэш.
    const token = first.sc!.confirmation!.url.split('#')[1]!;
    expect(JSON.stringify(h.query.mock.calls)).not.toContain(token);
  });

  it('другие данные под тем же ключом — отказ сразу, черновик не пишется', async () => {
    db({ same: false, sent: false, recorded: null, expired: false });
    const r = await call({ ...LEAD, idempotency_key: KEY });
    expect([r.isError, r.sc?.error?.code]).toEqual([true, 'idempotency_key_reused']);
    expect(wrote(/INSERT INTO mcp_pending_requests/)).toHaveLength(0);
  });

  it('база или соль не отвечают — черновика нет и так и сказано: молча собранный второй и был бы дублем', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    h.query.mockImplementation(async (sql: string) => {
      if (/args_fingerprint IS NOT DISTINCT FROM/.test(sql)) throw Object.assign(new Error('down'), { code: '57P01' });
      return { rows: [] };
    });
    const down = await call({ ...LEAD, idempotency_key: KEY });
    expect([down.isError, down.sc?.error?.code]).toEqual([true, 'confirm_unavailable']);
    db(null);
    delete process.env.MCP_HASH_SALT;
    const noSalt = await call({ ...LEAD, idempotency_key: KEY });
    expect(noSalt.sc?.error?.code).toBe('confirm_unavailable');
    expect(wrote(/INSERT INTO mcp_pending_requests/)).toHaveLength(0);
    vi.restoreAllMocks();
  });

  it('отправили, пока исполнитель проверял, — «уже отправлена», а не вторая ссылка', async () => {
    let reads = 0;
    db(null, null);
    const plain = h.query.getMockImplementation()!;
    h.query.mockImplementation(async (sql: string, ...rest: unknown[]) => {
      if (/args_fingerprint IS NOT DISTINCT FROM/.test(sql)) {
        reads += 1;
        return { rows: reads === 1 ? [] : [{ same: true, sent: true, recorded: true, expired: false }] };
      }
      return plain(sql, ...rest);
    });
    const r = await call({ ...LEAD, idempotency_key: KEY });
    expect(r.sc?.confirmation?.state).toBe('sent');
    expect(r.text).toMatch(/вторая не создана/);
  });

  it('клиенту с окном отправки уже отправленную заявку нажимать не предлагают', async () => {
    expect((await call({ ...LEAD, idempotency_key: KEY }, true)).inputRequests).toHaveProperty(SEND_INPUT_KEY);
    for (const recorded of [true, null]) {
      db({ same: true, sent: true, recorded, expired: false });
      const r = await call({ ...LEAD, idempotency_key: KEY }, true);
      expect(r.inputRequests).toBeUndefined();
      expect(r.sc?.confirmation?.state).toBe(recorded ? 'sent' : 'unconfirmed');
    }
  });

  it('негодный телефон при годном ключе — отказ о телефоне, как без ключа', async () => {
    const r = await call({ ...LEAD, phone: 'привет', idempotency_key: KEY });
    expect(r.sc?.error?.code).toBe('bad_phone');
  });

  it('проба (test: true) ключ не занимает', async () => {
    const r = await call({ ...LEAD, test: true, idempotency_key: KEY });
    expect(r.isError).toBe(false);
    expect(wrote(/mcp_pending_requests/)).toHaveLength(0);
  });
});

describe('чем кончилась запись — говорит место записи', () => {
  const press = (over: Record<string, unknown> = {}) => runPublicTool({
    toolName: 'create_lead', rawArguments: { ...LEAD, idempotency_key: KEY, ...over }, ip: `10.67.0.${(ip += 1) % 250}`, userAgent: 'test', self: false,
    sentByHuman: { ip: null, proof: 'browser' },
  });
  it('записана, не записана и «не знаю» — три разных исхода', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await press()).toMatchObject({ kind: 'ok', recorded: true });
    // До записи не дошло.
    expect(await press({ phone: 'привет' })).toMatchObject({ kind: 'refused', recorded: false });
    // Дошло, строки нет.
    h.createLead.mockResolvedValueOnce(null);
    expect(await press()).toMatchObject({ kind: 'refused', code: 'save_failed', recorded: false });
    // Запись началась и оборвалась.
    h.createLead.mockRejectedValueOnce(new Error('обрыв'));
    expect(await press()).toMatchObject({ kind: 'failed', recorded: null });
    vi.restoreAllMocks();
  });

  it('новый ключ — новая заявка: склейка по телефону и тексту к ней не применяется', async () => {
    await press();
    expect(h.createLead).toHaveBeenCalledWith(expect.objectContaining({ distinct: true }));
    h.createLead.mockClear();
    await press({ idempotency_key: undefined });
    expect(h.createLead).toHaveBeenCalledWith(expect.objectContaining({ distinct: false }));
  });

  it('черновик и проба исхода записи не несут: записи не было', async () => {
    for (const a of [{ ...LEAD }, { ...LEAD, test: true }]) {
      const out = await runPublicTool({ toolName: 'create_lead', rawArguments: a, ip: `10.68.0.${(ip += 1) % 250}`, userAgent: 'test', self: false });
      expect(out).not.toHaveProperty('recorded');
    }
  });
});
