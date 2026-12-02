// @vitest-environment node
/**
 * Второй фактор входа: смена ключа только с текущим кодом и счёт попыток на
 * аккаунт (проверка пишущих маршрутов 02.12, lib/auth/mfa-attempts).
 *
 * До этого дня /api/auth/mfa/enable писал новый ключ и выключал второй фактор
 * любому вошедшему: украденной сессии хватало, чтобы снять защиту и включить
 * её со своим ключом. А попытки ввода кода при входе считались только на
 * адрес: знающий пароль подбирал шесть цифр, меняя адреса.
 *
 * Судится вызовом роутов. Код TOTP считается здесь своей реализацией RFC 6238
 * и сверяется настоящей verifyTOTP — подмены сверки нет.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { createHmac } from 'node:crypto';

const mocks = vi.hoisted(() => ({
  verifyAuth: vi.fn(),
  query: vi.fn(),
  poolQuery: vi.fn(),
  verifyMfaPendingToken: vi.fn(),
  createToken: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ verifyAuth: mocks.verifyAuth }));
vi.mock('@/lib/database', () => ({ query: mocks.query }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: mocks.poolQuery } }));
vi.mock('@/lib/auth/jwt', () => ({
  verifyMfaPendingToken: mocks.verifyMfaPendingToken,
  createToken: mocks.createToken,
}));

import { decryptMfaSecret, encryptMfaSecret } from '@/lib/auth/mfa-crypto';
import {
  MFA_ATTEMPTS_PER_ACCOUNT, MFA_ATTEMPTS_WINDOW_MS, MFA_TOO_MANY_ATTEMPTS_TEXT, isTotpSecret,
} from '@/lib/auth/mfa-attempts';

const OLD_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const NEW_SECRET = 'KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 6238 своей рукой: код на текущий шаг по ключу в base32. */
function totpNow(secret: string, stepShift = 0): string {
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of secret.toUpperCase().replace(/=+$/, '')) {
    value = (value << 5) | ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / 30) + stepShift));
  const hmac = createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const code = ((hmac[offset]! & 0x7f) << 24) | (hmac[offset + 1]! << 16) | (hmac[offset + 2]! << 8) | hmac[offset + 3]!;
  return String(code % 1_000_000).padStart(6, '0');
}

/** Заведомо неверный код: не совпадает ни с одним из трёх принимаемых шагов. */
function wrongCode(secret: string): string {
  const valid = new Set([-1, 0, 1].map((d) => totpNow(secret, d)));
  for (let n = 0; n < 1_000_000; n++) {
    const code = String(n).padStart(6, '0');
    if (!valid.has(code)) return code;
  }
  throw new Error('нет неверного кода');
}

let ipSeq = 0;
/** Свой адрес у каждого запроса: предел с адреса здесь не судится — судится счёт на аккаунт. */
const freshIp = (): string => `10.2.${(ipSeq >> 8) & 255}.${ipSeq++ & 255}`;

let userSeq = 0;
/** Свой аккаунт у каждого теста: счёт попыток на аккаунт живёт в памяти модуля. */
const freshUser = (): string => `user-${userSeq++}`;

function post(path: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': freshIp() },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.stubEnv('MFA_ENCRYPTION_KEY', 'test-key-for-mfa-secret-encryption');
  for (const m of Object.values(mocks)) m.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('ключ второго фактора', () => {
  it('base32 не короче 16 знаков — ключ; короткое, пустое и не base32 — нет', () => {
    for (const ok of [OLD_SECRET, 'JBSWY3DPEHPK3PXP', 'jbswy3dpehpk3pxp', 'JBSWY3DPEHPK3PXP====']) expect(isTotpSecret(ok), ok).toBe(true);
    for (const bad of ['', 'A', 'JBSWY3DPEHPK3PX', 'JBSWY3DPEHPK3PX1', 'JBSWY3DP EHPK3PXP', 'ключ-ключ-ключ-ключ']) {
      expect(isTotpSecret(bad), bad).toBe(false);
    }
  });
});

describe('/api/auth/mfa/enable — смена ключа', () => {
  interface Stored { mfa_enabled: boolean | null; mfa_secret: string | null }

  /** Аккаунт в «базе» и запись того, что роут в неё пишет. */
  function account(userId: string, stored: Stored | null) {
    const updates: unknown[][] = [];
    mocks.verifyAuth.mockResolvedValue({ isAuthenticated: true, userId, role: 'tourist', email: 'x@example.test' });
    mocks.query.mockImplementation(async (sql: string, params: unknown[]) => {
      if (/^\s*SELECT/i.test(sql)) return { rows: stored ? [stored] : [] };
      if (/^\s*UPDATE users/i.test(sql)) { updates.push(params); return { rows: [], rowCount: 1 }; }
      throw new Error(`тест не ждал запроса: ${sql}`);
    });
    return updates;
  }

  async function enable(body: unknown) {
    const { POST } = await import('@/app/api/auth/mfa/enable/route');
    const res = await POST(post('/api/auth/mfa/enable', body));
    return { status: res.status, body: await res.json() as { success?: boolean; error?: string; currentCodeRequired?: boolean } };
  }

  it('второй фактор выключен — ключ записывается выключенным и зашифрованным', async () => {
    const userId = freshUser();
    const updates = account(userId, { mfa_enabled: false, mfa_secret: null });
    expect(await enable({ secret: NEW_SECRET })).toEqual({ status: 200, body: { success: true } });
    expect(updates).toHaveLength(1);
    const [stored, who] = updates[0] as [string, string];
    expect(who).toBe(userId);
    expect(stored).not.toContain(NEW_SECRET);
    expect(decryptMfaSecret(stored)).toBe(NEW_SECRET);
  });

  it('второй фактор включён, кода нет — 403, ключ не тронут', async () => {
    const updates = account(freshUser(), { mfa_enabled: true, mfa_secret: encryptMfaSecret(OLD_SECRET) });
    const res = await enable({ secret: NEW_SECRET });
    expect(res.status).toBe(403);
    expect(res.body.currentCodeRequired).toBe(true);
    expect(res.body.error).toMatch(/текущий код/);
    expect(updates).toHaveLength(0);
  });

  it('второй фактор включён, код неверный — 403, ключ не тронут', async () => {
    const updates = account(freshUser(), { mfa_enabled: true, mfa_secret: encryptMfaSecret(OLD_SECRET) });
    const res = await enable({ secret: NEW_SECRET, currentCode: wrongCode(OLD_SECRET) });
    expect(res.status).toBe(403);
    expect(updates).toHaveLength(0);
  });

  it('код по НОВОМУ ключу вместо прежнего — 403: подтверждать смену должен прежний', async () => {
    const updates = account(freshUser(), { mfa_enabled: true, mfa_secret: encryptMfaSecret(OLD_SECRET) });
    const res = await enable({ secret: NEW_SECRET, currentCode: totpNow(NEW_SECRET) });
    expect(res.status).toBe(403);
    expect(updates).toHaveLength(0);
  });

  it('второй фактор включён, код по прежнему ключу верный — ключ сменён', async () => {
    const userId = freshUser();
    const updates = account(userId, { mfa_enabled: true, mfa_secret: encryptMfaSecret(OLD_SECRET) });
    expect(await enable({ secret: NEW_SECRET, currentCode: totpNow(OLD_SECRET) })).toEqual({ status: 200, body: { success: true } });
    expect(updates).toHaveLength(1);
    expect(decryptMfaSecret((updates[0] as [string])[0])).toBe(NEW_SECRET);
  });

  it('включён, а прежнего ключа в записи нет — сверить не с чем: 403, а не «принято»', async () => {
    const updates = account(freshUser(), { mfa_enabled: true, mfa_secret: null });
    const res = await enable({ secret: NEW_SECRET, currentCode: '123456' });
    expect(res.status).toBe(403);
    expect(updates).toHaveLength(0);
  });

  it('перебор текущего кода: после предела попыток на аккаунт — 429, даже с верным кодом и с новых адресов', async () => {
    const updates = account(freshUser(), { mfa_enabled: true, mfa_secret: encryptMfaSecret(OLD_SECRET) });
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT; i++) {
      expect((await enable({ secret: NEW_SECRET, currentCode: wrongCode(OLD_SECRET) })).status, `попытка ${i + 1}`).toBe(403);
    }
    const stopped = await enable({ secret: NEW_SECRET, currentCode: totpNow(OLD_SECRET) });
    expect(stopped.status).toBe(429);
    expect(stopped.body.error).toBe(MFA_TOO_MANY_ATTEMPTS_TEXT);
    expect(updates).toHaveLength(0);
  });

  it('ключ из одного знака и не base32 — 400, в базу ничего не пишется и не читается', async () => {
    const updates = account(freshUser(), { mfa_enabled: false, mfa_secret: null });
    for (const secret of ['A', '', 'короткий', 'JBSWY3DPEHPK3PX1']) {
      const res = await enable({ secret });
      expect(res.status, secret).toBe(400);
    }
    expect(updates).toHaveLength(0);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('состояние второго фактора не прочиталось — 500, ключ не тронут («не смог проверить» не равно «защиты нет»)', async () => {
    mocks.verifyAuth.mockResolvedValue({ isAuthenticated: true, userId: freshUser() });
    mocks.query.mockRejectedValue(new Error('connection terminated'));
    const res = await enable({ secret: NEW_SECRET });
    expect(res.status).toBe(500);
    expect(res.body.error).not.toContain('connection');
    expect(mocks.query).toHaveBeenCalledTimes(1);
  });

  it('без входа — 401; аккаунта в базе нет — 401', async () => {
    mocks.verifyAuth.mockResolvedValue({ isAuthenticated: false, userId: null });
    expect((await enable({ secret: NEW_SECRET })).status).toBe(401);
    expect(mocks.query).not.toHaveBeenCalled();

    const updates = account(freshUser(), null);
    expect((await enable({ secret: NEW_SECRET })).status).toBe(401);
    expect(updates).toHaveLength(0);
  });
});

describe('/api/auth/mfa/login-verify — попытки на аккаунт', () => {
  function account(userId: string) {
    mocks.verifyMfaPendingToken.mockResolvedValue(userId);
    mocks.createToken.mockResolvedValue('session-token');
    const sessions: unknown[][] = [];
    mocks.poolQuery.mockImplementation(async (sql: string, params: unknown[]) => {
      if (/^\s*SELECT/i.test(sql)) {
        return { rows: [{
          id: userId, email: 'x@example.test', name: 'Турист', role: 'tourist', preferences: {},
          created_at: '2026-01-01', updated_at: '2026-01-01', mfa_enabled: true, mfa_secret: encryptMfaSecret(OLD_SECRET),
        }] };
      }
      if (/INSERT INTO user_sessions/i.test(sql)) { sessions.push(params); return { rows: [] }; }
      throw new Error(`тест не ждал запроса: ${sql}`);
    });
    return sessions;
  }

  async function loginVerify(code: string) {
    const { POST } = await import('@/app/api/auth/mfa/login-verify/route');
    const res = await POST(post('/api/auth/mfa/login-verify', { mfaPendingToken: 'pending', code }));
    return { status: res.status, body: await res.json() as { success?: boolean; error?: string }, cookie: res.headers.get('set-cookie') };
  }

  it('верный код — сессия выдана', async () => {
    const sessions = account(freshUser());
    const res = await loginVerify(totpNow(OLD_SECRET));
    expect(res.status).toBe(200);
    expect(res.cookie).toContain('auth_token=session-token');
    expect(sessions).toHaveLength(1);
  });

  it('подбор с разных адресов: после предела попыток на аккаунт — 429 даже на верный код, сессии нет', async () => {
    const sessions = account(freshUser());
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT; i++) {
      // Каждая попытка — со своего адреса: предел с адреса тут не срабатывает.
      expect((await loginVerify(wrongCode(OLD_SECRET))).status, `попытка ${i + 1}`).toBe(400);
    }
    mocks.poolQuery.mockClear();
    const stopped = await loginVerify(totpNow(OLD_SECRET));
    expect(stopped.status).toBe(429);
    expect(stopped.body.error).toBe(MFA_TOO_MANY_ATTEMPTS_TEXT);
    expect(stopped.cookie).toBeNull();
    expect(sessions).toHaveLength(0);
    // Шестой код не сверяется вовсе: до базы запрос не дошёл.
    expect(mocks.poolQuery).not.toHaveBeenCalled();
  });

  it('счёт — на аккаунт: исчерпанные попытки одного не запирают другого', async () => {
    account(freshUser());
    for (let i = 0; i <= MFA_ATTEMPTS_PER_ACCOUNT; i++) await loginVerify(wrongCode(OLD_SECRET));
    const sessions = account(freshUser());
    expect((await loginVerify(totpNow(OLD_SECRET))).status).toBe(200);
    expect(sessions).toHaveLength(1);
  });

  it('окно счёта проходит — попытки возвращаются', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2031-07-10T10:00:00Z'));
    const sessions = account(freshUser());
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT; i++) await loginVerify(wrongCode(OLD_SECRET));
    expect((await loginVerify(totpNow(OLD_SECRET))).status).toBe(429);

    vi.setSystemTime(new Date(Date.parse('2031-07-10T10:00:00Z') + MFA_ATTEMPTS_WINDOW_MS + 1000));
    expect((await loginVerify(totpNow(OLD_SECRET))).status).toBe(200);
    expect(sessions).toHaveLength(1);
  });

  it('недействительный pending-токен счёт ничьего аккаунта не тратит', async () => {
    mocks.verifyMfaPendingToken.mockResolvedValue(null);
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT + 3; i++) expect((await loginVerify('000000')).status).toBe(401);
    const sessions = account(freshUser());
    expect((await loginVerify(totpNow(OLD_SECRET))).status).toBe(200);
    expect(sessions).toHaveLength(1);
  });

  it('предел: пять попыток за четверть часа', () => {
    expect(MFA_ATTEMPTS_PER_ACCOUNT).toBe(5);
    expect(MFA_ATTEMPTS_WINDOW_MS).toBe(15 * 60_000);
  });
});
