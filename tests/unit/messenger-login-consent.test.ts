/**
 * Вход через Telegram и MAX не заводит НОВЫЙ аккаунт без согласия на обработку
 * персональных данных (07.12, зона auth-doors; слово владельца — в теле PR).
 *
 * До этого оба роута создавали туриста с pd_consent_given = TRUE сами, а
 * /auth/login писал «Telegram-аккаунт создаётся автоматически»: согласие не
 * спрашивали, но записывали как данное. Теперь:
 *  - новый аккаунт — только при `pd_consent: true` в запросе Telegram и
 *    `pd_consent=1` в опросе MAX; без них ни одной вставки в users, ни
 *    сессии, ни токена;
 *  - у MAX сессия без согласия НЕ гасится (человек отметит галочку, и тот же
 *    nonce завершит вход);
 *  - согласие записывается как у регистрации по почте: pd_consent_at (NOW())
 *    и доверенный pd_consent_ip;
 *  - существующий аккаунт входит и без галочки, его согласие не трогается.
 *
 * Всё — вызовом роутов против подставной базы, без сети и без сообщений.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash, createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';

const KNOWN_TG = 920_001;
const NEW_TG = 920_002;
const KNOWN_MAX = 930_001;
const NEW_MAX = 930_002;
const USER_UUID = '33333333-3333-4333-8333-333333333333';
const NEW_UUID = '44444444-4444-4444-8444-444444444444';

interface Call { sql: string; params: unknown[] }
const calls: Call[] = [];

function fakeQuery(sql: string, params: unknown[] = []): Promise<{ rows: unknown[]; rowCount: number }> {
  calls.push({ sql, params });
  if (/FROM users WHERE (max_user_id|telegram_id) = \$1/.test(sql)) {
    const id = Number(params[0]);
    return Promise.resolve(id === KNOWN_TG || id === KNOWN_MAX
      ? { rows: [{ id: USER_UUID, email: 'known@example.test', name: 'Знакомый', role: 'tourist' }], rowCount: 1 }
      : { rows: [], rowCount: 0 });
  }
  if (/INSERT INTO users/.test(sql)) {
    return Promise.resolve({ rows: [{ id: NEW_UUID, email: String(params[0]), name: String(params[1]), role: 'tourist' }], rowCount: 1 });
  }
  return Promise.resolve({ rows: [], rowCount: 1 });
}

vi.mock('@/lib/database', () => ({
  query: (sql: string, params?: unknown[]) => fakeQuery(sql, params),
  pool: { connect: vi.fn(() => { throw new Error('транзакция входа не нужна'); }) },
}));
const createToken = vi.fn(async (p: { role: string }) => `jwt-${p.role}`);
vi.mock('@/lib/auth/jwt', () => ({ createToken: (p: { userId: string; email: string; role: string }) => createToken(p) }));
vi.mock('@/lib/telegram/welcome', () => ({ sendWelcomeMessage: vi.fn() }));
vi.mock('@/lib/auth/max-login', () => ({
  getMaxLoginSession: vi.fn(),
  consumeMaxLoginSession: vi.fn(),
}));

const inserts = () => calls.filter((c) => /INSERT INTO users/.test(c.sql));
const sessionRows = () => calls.filter((c) => /INSERT INTO user_sessions/.test(c.sql));
const consentWrites = () => calls.filter((c) => /UPDATE users/.test(c.sql) && /pd_consent/.test(c.sql));

beforeEach(() => {
  calls.length = 0;
  createToken.mockClear();
  vi.resetModules();
});

// ── Telegram ────────────────────────────────────────────────────────────────

const BOT_TOKEN = 'test-bot-token-for-messenger-consent';
let seq = 0;
function signed(id: number): Record<string, string | number> {
  const fields: Record<string, string | number> = { id, first_name: 'Гость', auth_date: Math.floor(Date.now() / 1000) };
  const check = Object.entries(fields).map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const key = createHash('sha256').update(BOT_TOKEN).digest();
  return { ...fields, hash: createHmac('sha256', key).update(check).digest('hex') };
}
async function telegramLogin(id: number, extra: Record<string, unknown> = {}) {
  process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
  const { POST } = await import('@/app/api/auth/telegram/route');
  seq += 1;
  const res = await POST(new NextRequest('https://vedarai.ru/api/auth/telegram', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.20.${seq % 250}.${Math.floor(seq / 250) + 1}`, 'x-real-ip': '203.0.113.7' },
    body: JSON.stringify({ ...signed(id), ...extra }),
  }));
  return { res, body: await res.json() };
}

describe('Telegram: новый аккаунт — только с согласием', () => {
  it('без согласия: 403 consent_required, аккаунта, сессии и токена нет', async () => {
    const { res, body } = await telegramLogin(NEW_TG);
    expect(res.status).toBe(403);
    expect(body).toMatchObject({ success: false, code: 'consent_required' });
    expect(body.error).toMatch(/согласие на обработку персональных данных/);
    expect(inserts()).toEqual([]);
    expect(sessionRows()).toEqual([]);
    expect(createToken).not.toHaveBeenCalled();
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it.each([
    ['false', { pd_consent: false }],
    ['строка "true"', { pd_consent: 'true' }],
    ['число 1', { pd_consent: 1 }],
    ['null', { pd_consent: null }],
  ])('значение %s — не согласие', async (_label, extra) => {
    const { res, body } = await telegramLogin(NEW_TG, extra);
    expect(res.status).toBe(403);
    expect(body.code).toBe('consent_required');
    expect(inserts()).toEqual([]);
  });

  it('с согласием: аккаунт создан, согласие записано (время и доверенный IP), поле не ломает подпись', async () => {
    const { res, body } = await telegramLogin(NEW_TG, { pd_consent: true });
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ success: true, data: { id: NEW_UUID, role: 'tourist' } });
    const [ins] = inserts();
    expect(ins.sql).toMatch(/pd_consent_given, pd_consent_at, pd_consent_ip/);
    expect(ins.sql).toMatch(/TRUE, TRUE, NOW\(\), \$5/);
    expect(ins.params).toEqual([`tg_${NEW_TG}@telegram.local`, 'Гость', NEW_TG, null, '203.0.113.7']);
    expect(sessionRows()).toHaveLength(1);
    expect(res.headers.get('set-cookie')).toMatch(/auth_token=/);
  });

  it('существующий аккаунт без галочки входит; согласие не перезаписывается', async () => {
    const { res, body } = await telegramLogin(KNOWN_TG);
    expect(res.status).toBe(200);
    expect(body.data).toMatchObject({ id: USER_UUID, role: 'tourist' });
    expect(inserts()).toEqual([]);
    expect(consentWrites()).toEqual([]);
    expect(sessionRows()).toHaveLength(1);
  });

  it('существующий аккаунт с галочкой тоже ничего не перезаписывает', async () => {
    const { res } = await telegramLogin(KNOWN_TG, { pd_consent: true });
    expect(res.status).toBe(200);
    expect(inserts()).toEqual([]);
    expect(consentWrites()).toEqual([]);
  });

  it('поддельная подпись при согласии — по-прежнему 401', async () => {
    process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
    const { POST } = await import('@/app/api/auth/telegram/route');
    const res = await POST(new NextRequest('https://vedarai.ru/api/auth/telegram', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.99.0.1' },
      body: JSON.stringify({ ...signed(NEW_TG), hash: 'a'.repeat(64), pd_consent: true }),
    }));
    expect(res.status).toBe(401);
    expect(inserts()).toEqual([]);
  });
});

// ── MAX ─────────────────────────────────────────────────────────────────────

const NONCE = 'n'.repeat(24);
async function maxStatus(maxUserId: string | null, query = '') {
  const login = await import('@/lib/auth/max-login');
  vi.mocked(login.getMaxLoginSession).mockResolvedValue({
    status: 'authenticated', max_user_id: maxUserId, max_name: 'Анна', max_username: null, consumed: false,
    expires_at: new Date(Date.now() + 60_000).toISOString(), expired: false,
  });
  const id = Number.parseInt(maxUserId ?? '', 10);
  vi.mocked(login.consumeMaxLoginSession).mockResolvedValue({ maxUserId: id, name: 'Анна', username: null });
  const { GET } = await import('@/app/api/auth/max/status/route');
  const res = await GET(new NextRequest(`https://vedarai.ru/api/auth/max/status?nonce=${NONCE}${query}`, {
    headers: { 'x-real-ip': '203.0.113.9', 'x-forwarded-for': `10.30.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` },
  }));
  return { res, body: await res.json(), login };
}

describe('MAX: новый аккаунт — только с согласием', () => {
  it('без согласия: consent_required, сессия не погашена, аккаунта и токена нет', async () => {
    const { res, body, login } = await maxStatus(String(NEW_MAX));
    expect(body).toMatchObject({ success: false, status: 'consent_required' });
    expect(body.error).toMatch(/согласие на обработку персональных данных/);
    expect(login.consumeMaxLoginSession).not.toHaveBeenCalled();
    expect(inserts()).toEqual([]);
    expect(sessionRows()).toEqual([]);
    expect(createToken).not.toHaveBeenCalled();
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it.each(['0', 'true', 'yes', ''])('pd_consent=%j — не согласие', async (v) => {
    const { body, login } = await maxStatus(String(NEW_MAX), `&pd_consent=${v}`);
    expect(body.status).toBe('consent_required');
    expect(login.consumeMaxLoginSession).not.toHaveBeenCalled();
    expect(inserts()).toEqual([]);
  });

  it('после галочки тот же nonce доводит вход: сессия погашена, аккаунт и согласие записаны', async () => {
    const first = await maxStatus(String(NEW_MAX));
    expect(first.body.status).toBe('consent_required');
    calls.length = 0;
    const { res, body, login } = await maxStatus(String(NEW_MAX), '&pd_consent=1');
    expect(body).toMatchObject({ success: true, status: 'authenticated', data: { id: NEW_UUID, role: 'tourist' } });
    expect(login.consumeMaxLoginSession).toHaveBeenCalledTimes(1);
    const [ins] = inserts();
    expect(ins.sql).toMatch(/pd_consent_given, pd_consent_at, pd_consent_ip/);
    expect(ins.sql).toMatch(/TRUE, TRUE, NOW\(\), \$5/);
    expect(ins.params).toEqual([`max_${NEW_MAX}@max.local`, 'Анна', NEW_MAX, null, '203.0.113.9']);
    expect(res.headers.get('set-cookie')).toMatch(/auth_token=/);
  });

  it('существующий аккаунт без галочки входит; согласие не перезаписывается', async () => {
    const { body, login } = await maxStatus(String(KNOWN_MAX));
    expect(body).toMatchObject({ success: true, status: 'authenticated', data: { id: USER_UUID } });
    expect(login.consumeMaxLoginSession).toHaveBeenCalledTimes(1);
    expect(inserts()).toEqual([]);
    expect(consentWrites()).toEqual([]);
  });

  it('существующий аккаунт с галочкой тоже ничего не перезаписывает', async () => {
    const { body } = await maxStatus(String(KNOWN_MAX), '&pd_consent=1');
    expect(body.status).toBe('authenticated');
    expect(inserts()).toEqual([]);
    expect(consentWrites()).toEqual([]);
  });

  it('у подтверждённой сессии нет читаемого max_user_id, галочки нет → expired, ничего не создано', async () => {
    const { body, login } = await maxStatus(null);
    expect(body.status).toBe('expired');
    expect(login.consumeMaxLoginSession).not.toHaveBeenCalled();
    expect(inserts()).toEqual([]);
  });

  it('аккаунт пропал между проверкой и вставкой, согласия нет → ничего не создано', async () => {
    const login = await import('@/lib/auth/max-login');
    vi.mocked(login.getMaxLoginSession).mockResolvedValue({
      status: 'authenticated', max_user_id: String(KNOWN_MAX), max_name: null, max_username: null, consumed: false,
      expires_at: new Date(Date.now() + 60_000).toISOString(), expired: false,
    });
    // consume отдаёт ДРУГОЙ id (аккаунта нет) — как если бы строку удалили в этот миг
    vi.mocked(login.consumeMaxLoginSession).mockResolvedValue({ maxUserId: NEW_MAX, name: 'Анна', username: null });
    const { GET } = await import('@/app/api/auth/max/status/route');
    const res = await GET(new NextRequest(`https://vedarai.ru/api/auth/max/status?nonce=${NONCE}`, {
      headers: { 'x-forwarded-for': '10.31.0.1' },
    }));
    expect((await res.json()).status).toBe('expired');
    expect(inserts()).toEqual([]);
    expect(createToken).not.toHaveBeenCalled();
  });
});
