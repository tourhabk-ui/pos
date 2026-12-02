// @vitest-environment node
/**
 * Второй фактор входа: первая настройка — с паролем, смена ключа — одним
 * действием с двумя кодами, неверные попытки считаются на аккаунт (проверка
 * пишущих маршрутов 02.12, lib/auth/mfa-attempts).
 *
 * До этого дня /api/auth/mfa/enable писал новый ключ и ВЫКЛЮЧАЛ второй фактор
 * любому вошедшему: украденной сессии хватало, чтобы снять защиту и включить
 * её со своим ключом. А попытки ввода кода при входе считались только на
 * адрес: знающий пароль подбирал шесть цифр, меняя адреса.
 *
 * Место под попытку занимается до сверки: залп одновременных запросов не
 * проходит счёт целиком. У входа счёт свой — вор сессии вход хозяину не запрёт
 * (находки читателя диффа, 02.12).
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
  transaction: vi.fn(),
  poolQuery: vi.fn(),
  verifyMfaPendingToken: vi.fn(),
  createToken: vi.fn(),
  /** Задержка сверки пароля: сцена залпа держит здесь все запросы разом. */
  passwordGate: vi.fn(),
}));

const CURRENT_SESSION = 'current-session-value';
vi.mock('@/lib/auth', () => ({ verifyAuth: mocks.verifyAuth, getTokenFromRequest: () => CURRENT_SESSION }));
vi.mock('@/lib/database', () => ({ query: mocks.query, transaction: mocks.transaction }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: mocks.poolQuery } }));
vi.mock('@/lib/auth/jwt', () => ({
  verifyMfaPendingToken: mocks.verifyMfaPendingToken,
  createToken: mocks.createToken,
}));
// Сверка пароля — bcrypt; здесь судится, что роут её спрашивает и слушается.
const HASH_OF = (plain: string) => `hash-of:${plain}`;
vi.mock('@/lib/auth/password', () => ({
  verifyPassword: async (plain: string, hash: string) => {
    await mocks.passwordGate();
    return hash === HASH_OF(plain);
  },
}));

import { decryptMfaSecret, encryptMfaSecret } from '@/lib/auth/mfa-crypto';
import {
  MFA_ATTEMPTS_PER_ACCOUNT, MFA_ATTEMPTS_WINDOW_MS, MFA_TOO_MANY_ATTEMPTS_TEXT,
  createMfaAttemptCounter, isTotpSecret, normalizeTotpSecret,
} from '@/lib/auth/mfa-attempts';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** base32 от слов: ключи для теста собираются на ходу, строкой в файле их нет. */
function base32(text: string): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of Buffer.from(text, 'utf8')) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

const PREVIOUS = base32('previous totp seed for tests');
const FRESH = base32('fresh totp seed for tests!!');
const ACCOUNT_PASSWORD = 'test-password-1';

/** RFC 6238 своей рукой: код на текущий шаг по ключу в base32. */
function totpNow(seed: string, stepShift = 0): string {
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of seed.toUpperCase().replace(/=+$/, '')) {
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
function wrongCode(seed: string): string {
  const valid = new Set([-1, 0, 1].map((d) => totpNow(seed, d)));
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

/** Ворота: всё, что их ждёт, стоит, пока сцена не откроет. */
function gate(): { wait: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => { open = resolve; });
  return { wait, open };
}

/**
 * Залп встал у ворот: дождаться, пока до них дойдут ровно столько запросов,
 * сколько мест, и дать время лишним — если счёт их пропускает, они успеют
 * дойти, и сцена их увидит. Ожидание по условию, а не по часам: на медленной
 * машине запросы доходят до ворот дольше.
 */
async function volleyAtGate(reached: () => number): Promise<void> {
  await vi.waitFor(() => expect(reached()).toBeGreaterThanOrEqual(MFA_ATTEMPTS_PER_ACCOUNT), { timeout: 5000, interval: 5 });
  await new Promise((resolve) => setTimeout(resolve, 60));
}

/** Запросов в залпе — заведомо больше предела. */
const VOLLEY = MFA_ATTEMPTS_PER_ACCOUNT * 3;

beforeEach(() => {
  vi.stubEnv('MFA_ENCRYPTION_KEY', 'test-key-for-mfa-encryption');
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
    const sixteen = PREVIOUS.slice(0, 16);
    for (const ok of [PREVIOUS, sixteen, sixteen.toLowerCase(), `${sixteen}====`]) expect(isTotpSecret(ok), ok).toBe(true);
    for (const bad of ['', 'A', PREVIOUS.slice(0, 15), `${PREVIOUS.slice(0, 15)}1`, 'ключ-ключ-ключ-ключ']) {
      expect(isTotpSecret(bad), bad).toBe(false);
    }
  });

  it('ключ группами по четыре знака, как его показывает приложение, принимается и хранится слитно', () => {
    const grouped = PREVIOUS.match(/.{1,4}/g)!.join(' ');
    const dashed = PREVIOUS.toLowerCase().match(/.{1,4}/g)!.join('-');
    for (const shown of [grouped, dashed]) {
      expect(isTotpSecret(shown), shown).toBe(true);
      expect(normalizeTotpSecret(shown)).toBe(PREVIOUS);
    }
  });
});

describe('счёт неверных попыток на аккаунт', () => {
  it('место занимается до сверки: пять занятых — шестого нет, чужой аккаунт не задет', () => {
    const counter = createMfaAttemptCounter();
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT; i++) expect(counter.begin('a'), `место ${i + 1}`).not.toBeNull();
    expect(counter.begin('a')).toBeNull();
    expect(counter.begin('b')).not.toBeNull();
  });

  it('считаются ошибки, а не входы: верный ввод счёт обнуляет', () => {
    const counter = createMfaAttemptCounter();
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT - 1; i++) counter.begin('a');
    counter.begin('a')!.right();
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT; i++) expect(counter.begin('a'), `место ${i + 1}`).not.toBeNull();
    expect(counter.begin('a')).toBeNull();
  });

  it('сверки не было — место возвращается: попытка не считается', () => {
    const counter = createMfaAttemptCounter();
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT * 3; i++) counter.begin('a')!.release();
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT; i++) expect(counter.begin('a'), `место ${i + 1}`).not.toBeNull();
    expect(counter.begin('a')).toBeNull();
  });

  it('исход у места один: повторный возврат счёт не двигает', () => {
    const counter = createMfaAttemptCounter();
    const first = counter.begin('a')!;
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT - 1; i++) counter.begin('a');
    first.release();
    first.release();
    first.release();
    // Вернулось одно место, не три.
    expect(counter.begin('a')).not.toBeNull();
    expect(counter.begin('a')).toBeNull();
  });

  it('верный ввод после возврата счёт не обнуляет: исход уже сказан', () => {
    const counter = createMfaAttemptCounter();
    const first = counter.begin('a')!;
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT - 1; i++) counter.begin('a');
    first.release();
    first.right();
    expect(counter.begin('a')).not.toBeNull();
    expect(counter.begin('a')).toBeNull();
  });

  it('опоздавший возврат чужое окно не трогает', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2031-07-10T10:00:00Z'));
    const counter = createMfaAttemptCounter();
    // Сверка затянулась дольше окна.
    const slow = counter.begin('a')!;
    vi.setSystemTime(new Date(Date.parse('2031-07-10T10:00:00Z') + MFA_ATTEMPTS_WINDOW_MS + 1000));
    // Новое окно занято неверными попытками целиком.
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT; i++) expect(counter.begin('a')).not.toBeNull();
    slow.release();
    expect(counter.begin('a')).toBeNull();
  });

  it('окно не тянется от попытки, которой не было: возвращённое место окна не открывает', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2031-07-10T10:00:00Z'));
    const counter = createMfaAttemptCounter();
    counter.begin('a')!.release();
    // Пять неверных попыток — почти через окно после возвращённой.
    vi.setSystemTime(new Date(Date.parse('2031-07-10T10:00:00Z') + MFA_ATTEMPTS_WINDOW_MS - 1000));
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT; i++) expect(counter.begin('a')).not.toBeNull();
    // Окно идёт от первой из пяти, а не от той, которой не было.
    vi.setSystemTime(new Date(Date.parse('2031-07-10T10:00:00Z') + MFA_ATTEMPTS_WINDOW_MS + 1000));
    expect(counter.begin('a')).toBeNull();
  });

  it('окно отсчитывается от первого занятого места и проходит', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2031-07-10T10:00:00Z'));
    const counter = createMfaAttemptCounter();
    counter.begin('a');
    // Остальные места заняты под конец окна — окно от этого не сдвигается.
    vi.setSystemTime(new Date(Date.parse('2031-07-10T10:00:00Z') + MFA_ATTEMPTS_WINDOW_MS - 2000));
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT - 1; i++) counter.begin('a');
    expect(counter.begin('a')).toBeNull();
    vi.setSystemTime(new Date(Date.parse('2031-07-10T10:00:00Z') + MFA_ATTEMPTS_WINDOW_MS - 1000));
    expect(counter.begin('a')).toBeNull();
    vi.setSystemTime(new Date(Date.parse('2031-07-10T10:00:00Z') + MFA_ATTEMPTS_WINDOW_MS + 1000));
    expect(counter.begin('a')).not.toBeNull();
  });

  it('предел: пять неверных попыток за четверть часа', () => {
    expect(MFA_ATTEMPTS_PER_ACCOUNT).toBe(5);
    expect(MFA_ATTEMPTS_WINDOW_MS).toBe(15 * 60_000);
  });
});

describe('/api/auth/mfa/enable', () => {
  interface Stored { mfa_enabled: boolean | null; mfa_secret: string | null; password_hash: string | null }
  interface Write { sql: string; params: unknown[] }

  /**
   * Аккаунт в «базе». UPDATE исполняется по своему условию WHERE, как это
   * сделал бы сервер: условие на прочитанное состояние — часть правила.
   */
  function account(userId: string, stored: Stored | null) {
    const writes: Write[] = [];
    /** Запросы на отзыв сессий: [аккаунт, сессия, которую оставить]. */
    const revocations: unknown[][] = [];
    /** Сцена велит отзыву сессий упасть этой ошибкой. */
    const failing: { revoke: Error | null } = { revoke: null };
    mocks.verifyAuth.mockResolvedValue({ isAuthenticated: true, userId, role: 'tourist', email: 'x@example.test' });
    /**
     * Запись, включающая защиту, и отзыв сессий исполняются только на
     * соединении транзакции: вне её «база» такого запроса не ждёт.
     */
    const run = async (sql: string, params: unknown[], inTransaction: boolean) => {
      if (/^\s*SELECT/i.test(sql)) return { rows: stored ? [{ ...stored }] : [] };
      const outside = (): never => { throw new Error(`тест не ждал этой записи вне транзакции: ${sql}`); };
      if (/DELETE FROM user_sessions/i.test(sql)) {
        if (!inTransaction) outside();
        if (failing.revoke) throw failing.revoke;
        revocations.push(params);
        return { rows: [], rowCount: 2 };
      }
      if (/^\s*UPDATE users SET mfa_enabled = true/i.test(sql)) {
        if (!inTransaction) outside();
        // Подтверждение первой настройки: включается ровно прочитанный ключ, и только пока защита выключена.
        const guarded = /mfa_enabled IS NOT TRUE/i.test(sql);
        if (!stored || stored.mfa_secret !== params[1] || (guarded && stored.mfa_enabled === true)) return { rows: [], rowCount: 0 };
        stored.mfa_enabled = true;
        writes.push({ sql, params });
        return { rows: [], rowCount: 1 };
      }
      if (/^\s*UPDATE users/i.test(sql)) {
        if (!stored) return { rows: [], rowCount: 0 };
        const replacing = /mfa_enabled = true\s+WHERE/i.test(sql);
        if (replacing && !inTransaction) outside();
        const fits = replacing
          ? stored.mfa_enabled === true && stored.mfa_secret === params[2]
          : stored.mfa_enabled !== true;
        if (!fits) return { rows: [], rowCount: 0 };
        stored.mfa_secret = params[0] as string;
        stored.mfa_enabled = replacing;
        writes.push({ sql, params });
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`тест не ждал запроса: ${sql}`);
    };
    mocks.query.mockImplementation((sql: string, params: unknown[]) => run(sql, params, false));
    // Транзакция «базы»: упал запрос внутри — записанное возвращается как было.
    // Настоящий откат исполняет сервер: tests/integration/mfa-key-replace.pg.test.ts.
    mocks.transaction.mockImplementation(async (work: (db: { query: (sql: string, params: unknown[]) => Promise<unknown> }) => Promise<unknown>) => {
      const before = stored ? { ...stored } : null;
      const marks = { writes: writes.length, revocations: revocations.length };
      try {
        return await work({ query: (sql, params) => run(sql, params, true) });
      } catch (err) {
        if (stored && before) Object.assign(stored, before);
        writes.length = marks.writes;
        revocations.length = marks.revocations;
        throw err;
      }
    });
    return { writes, stored, revocations, failing };
  }

  const off = (): Stored => ({ mfa_enabled: false, mfa_secret: null, password_hash: HASH_OF(ACCOUNT_PASSWORD) });
  const on = (): Stored => ({ mfa_enabled: true, mfa_secret: encryptMfaSecret(PREVIOUS), password_hash: HASH_OF(ACCOUNT_PASSWORD) });

  async function enable(body: unknown) {
    const { POST } = await import('@/app/api/auth/mfa/enable/route');
    const res = await POST(post('/api/auth/mfa/enable', body));
    return {
      status: res.status,
      body: await res.json() as {
        success?: boolean; enabled?: boolean; error?: string; sessionsRevoked?: number;
        passwordRequired?: boolean; passwordMissing?: boolean; currentCodeRequired?: boolean; newCodeRequired?: boolean;
      },
    };
  }

  /** Подтверждение первой настройки. `password: null` — запрос без пароля, как у вора сессии. */
  async function confirm(code: string, password: string | null = ACCOUNT_PASSWORD) {
    const { POST } = await import('@/app/api/auth/mfa/verify/route');
    const res = await POST(post('/api/auth/mfa/verify', password === null ? { token: code } : { token: code, password }));
    return {
      status: res.status,
      body: await res.json() as {
        success?: boolean; error?: string; sessionsRevoked?: number; passwordRequired?: boolean; passwordMissing?: boolean;
      },
    };
  }

  describe('первая настройка (второй фактор ещё не включён)', () => {
    it('с верным паролем ключ записывается выключенным и зашифрованным', async () => {
      const userId = freshUser();
      const { writes, stored } = account(userId, off());
      expect(await enable({ secret: FRESH, password: ACCOUNT_PASSWORD })).toEqual({ status: 200, body: { success: true, enabled: false } });
      expect(writes).toHaveLength(1);
      expect(writes[0]!.params[1]).toBe(userId);
      expect(String(writes[0]!.params[0])).not.toContain(FRESH);
      expect(decryptMfaSecret(stored!.mfa_secret!)).toBe(FRESH);
      expect(stored!.mfa_enabled).toBe(false);
    });

    it('без пароля — 403: одной сессии мало, чтобы запереть аккаунт чужим ключом', async () => {
      const { writes } = account(freshUser(), off());
      const res = await enable({ secret: FRESH });
      expect(res.status).toBe(403);
      expect(res.body.passwordRequired).toBe(true);
      expect(writes).toHaveLength(0);
    });

    it('с неверным паролем — 403, ключ не записан', async () => {
      const { writes } = account(freshUser(), off());
      expect((await enable({ secret: FRESH, password: 'test-wrong-password' })).status).toBe(403);
      expect(writes).toHaveLength(0);
    });

    it('у аккаунта нет пароля (вход через мессенджер) — отказ прямым словом, а не «неверный пароль»; попытки не тратятся', async () => {
      const { writes } = account(freshUser(), { ...off(), password_hash: null });
      // Больше предела: будь это попытками, последние получили бы 429.
      for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT + 2; i++) {
        const res = await enable({ secret: FRESH, password: ACCOUNT_PASSWORD });
        expect(res.status, `запрос ${i + 1}`).toBe(403);
        expect(res.body.passwordMissing).toBe(true);
        expect(res.body.error).toContain('нет пароля');
        expect(res.body.error).not.toContain('Неверный пароль');
      }
      expect(writes).toHaveLength(0);
    });

    it('верный пароль обнуляет счёт ошибок: четыре промаха, верный, ещё четыре промаха — не заперт', async () => {
      account(freshUser(), off());
      for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT - 1; i++) expect((await enable({ secret: FRESH, password: `test-guess-${i}` })).status).toBe(403);
      expect((await enable({ secret: FRESH, password: ACCOUNT_PASSWORD })).status).toBe(200);
      for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT - 1; i++) expect((await enable({ secret: FRESH, password: `test-guess-${i}` })).status).toBe(403);
      expect((await enable({ secret: FRESH, password: ACCOUNT_PASSWORD })).status).toBe(200);
    });

    it('залп паролей: сверяются не больше пяти, остальным — 429, пока первые ещё идут', async () => {
      const { writes } = account(freshUser(), off());
      const held = gate();
      mocks.passwordGate.mockImplementation(() => held.wait);
      const volley = Array.from({ length: VOLLEY }, (_, i) => enable({ secret: FRESH, password: `test-guess-${i}` }));
      await volleyAtGate(() => mocks.passwordGate.mock.calls.length);
      // Ни одна сверка ещё не кончилась, а мест уже нет.
      expect(mocks.passwordGate).toHaveBeenCalledTimes(MFA_ATTEMPTS_PER_ACCOUNT);
      held.open();
      const statuses = (await Promise.all(volley)).map((r) => r.status).sort();
      expect(statuses.filter((x) => x === 403)).toHaveLength(MFA_ATTEMPTS_PER_ACCOUNT);
      expect(statuses.filter((x) => x === 429)).toHaveLength(VOLLEY - MFA_ATTEMPTS_PER_ACCOUNT);
      expect(writes).toHaveLength(0);
    });

    it('сверка пароля упала — попытка не считается: после пяти сбоев верный пароль проходит', async () => {
      const { writes } = account(freshUser(), off());
      mocks.passwordGate.mockRejectedValue(new Error('bcrypt unavailable'));
      for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT + 1; i++) {
        expect((await enable({ secret: FRESH, password: ACCOUNT_PASSWORD })).status, `сбой ${i + 1}`).toBe(500);
      }
      mocks.passwordGate.mockReset();
      expect((await enable({ secret: FRESH, password: ACCOUNT_PASSWORD })).status).toBe(200);
      expect(writes).toHaveLength(1);
    });

    it('перебор пароля: после предела неверных — 429 даже на верный пароль', async () => {
      const { writes } = account(freshUser(), off());
      for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT; i++) {
        expect((await enable({ secret: FRESH, password: `test-guess-${i}` })).status, `попытка ${i + 1}`).toBe(403);
      }
      const stopped = await enable({ secret: FRESH, password: ACCOUNT_PASSWORD });
      expect(stopped.status).toBe(429);
      expect(stopped.body.error).toBe(MFA_TOO_MANY_ATTEMPTS_TEXT);
      expect(writes).toHaveLength(0);
    });

    it('защиту включили, пока шёл запрос, — поверх включённой ключ не пишется: 409', async () => {
      const { writes, stored } = account(freshUser(), off());
      const realImpl = mocks.query.getMockImplementation()!;
      mocks.query.mockImplementation(async (sql: string, params: unknown[]) => {
        const out = await realImpl(sql, params);
        // Между чтением состояния и записью хозяин подтвердил свой ключ.
        if (/^\s*SELECT/i.test(sql)) { stored!.mfa_enabled = true; stored!.mfa_secret = encryptMfaSecret(PREVIOUS); }
        return out;
      });
      const res = await enable({ secret: FRESH, password: ACCOUNT_PASSWORD });
      expect(res.status).toBe(409);
      expect(writes).toHaveLength(0);
      expect(decryptMfaSecret(stored!.mfa_secret!)).toBe(PREVIOUS);
      expect(stored!.mfa_enabled).toBe(true);
    });
  });

  describe('смена ключа (второй фактор включён)', () => {
    it('текущий код и первый код по новому ключу — ключ сменён, защита не выключалась', async () => {
      const userId = freshUser();
      const { writes, stored, revocations } = account(userId, on());
      const res = await enable({ secret: FRESH, password: ACCOUNT_PASSWORD, currentCode: totpNow(PREVIOUS), newCode: totpNow(FRESH) });
      expect(res).toEqual({ status: 200, body: { success: true, enabled: true, sessionsRevoked: 2 } });
      // Остальные сессии аккаунта отозваны, текущая оставлена.
      expect(revocations).toEqual([[userId, CURRENT_SESSION]]);
      expect(writes).toHaveLength(1);
      // В базу идёт не сам ключ, а его шифр.
      expect(String(writes[0]!.params[0])).not.toContain(FRESH);
      expect(decryptMfaSecret(stored!.mfa_secret!)).toBe(FRESH);
      // Главное: между «прежний снят» и «новый подтверждён» окна нет.
      expect(stored!.mfa_enabled).toBe(true);
    });

    it('пароля для смены мало: без кодов — 403, ключ не тронут', async () => {
      const { writes, stored } = account(freshUser(), on());
      const res = await enable({ secret: FRESH, password: ACCOUNT_PASSWORD });
      expect(res.status).toBe(403);
      expect(res.body.currentCodeRequired).toBe(true);
      expect(res.body.newCodeRequired).toBe(true);
      expect(writes).toHaveLength(0);
      expect(stored!.mfa_enabled).toBe(true);
    });

    it('кодов для смены мало: без пароля — 403 с прямым словом, ключ не тронут, код не сверяется', async () => {
      const { writes, stored } = account(freshUser(), on());
      const right = await enable({ secret: FRESH, currentCode: totpNow(PREVIOUS), newCode: totpNow(FRESH) });
      const wrong = await enable({ secret: FRESH, currentCode: wrongCode(PREVIOUS), newCode: totpNow(FRESH) });
      expect(right.status).toBe(403);
      expect(right.body.passwordRequired).toBe(true);
      expect(right.body.error).toContain('одной сессии для этого мало');
      // Верный и неверный код неотличимы: подбирать здесь нечего.
      expect(right).toEqual(wrong);
      expect(writes).toHaveLength(0);
      expect(decryptMfaSecret(stored!.mfa_secret!)).toBe(PREVIOUS);
    });

    it('чего не хватает для смены, сказано разом: и пароля, и кодов', async () => {
      account(freshUser(), on());
      const res = await enable({ secret: FRESH });
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ passwordRequired: true, currentCodeRequired: true, newCodeRequired: true });
    });

    it('только текущий код, без кода по новому ключу — 403: менять вслепую нельзя', async () => {
      const { writes } = account(freshUser(), on());
      expect((await enable({ secret: FRESH, password: ACCOUNT_PASSWORD, currentCode: totpNow(PREVIOUS) })).status).toBe(403);
      expect(writes).toHaveLength(0);
    });

    it('неверный текущий код — 403, ключ не тронут', async () => {
      const { writes, stored } = account(freshUser(), on());
      const res = await enable({ secret: FRESH, password: ACCOUNT_PASSWORD, currentCode: wrongCode(PREVIOUS), newCode: totpNow(FRESH) });
      expect(res.status).toBe(403);
      expect(writes).toHaveLength(0);
      expect(decryptMfaSecret(stored!.mfa_secret!)).toBe(PREVIOUS);
    });

    it('код по НОВОМУ ключу вместо текущего — 403: подтверждать смену должен прежний ключ', async () => {
      const { writes } = account(freshUser(), on());
      const res = await enable({ secret: FRESH, password: ACCOUNT_PASSWORD, currentCode: totpNow(FRESH), newCode: totpNow(FRESH) });
      expect(res.status).toBe(403);
      expect(writes).toHaveLength(0);
    });

    it('код по новому ключу не подошёл — 400, ключ не тронут, в счёт подбора не идёт', async () => {
      const { writes, stored } = account(freshUser(), on());
      for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT + 2; i++) {
        const res = await enable({ secret: FRESH, password: ACCOUNT_PASSWORD, currentCode: totpNow(PREVIOUS), newCode: wrongCode(FRESH) });
        expect(res.status, `попытка ${i + 1}`).toBe(400);
      }
      expect(writes).toHaveLength(0);
      expect(stored!.mfa_enabled).toBe(true);
      // Счёт не исчерпан: верная пара проходит.
      expect((await enable({ secret: FRESH, password: ACCOUNT_PASSWORD, currentCode: totpNow(PREVIOUS), newCode: totpNow(FRESH) })).status).toBe(200);
    });

    it('перебор текущего кода: после предела неверных — 429, даже с верным кодом и с новых адресов', async () => {
      const { writes } = account(freshUser(), on());
      for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT; i++) {
        const res = await enable({ secret: FRESH, password: ACCOUNT_PASSWORD, currentCode: wrongCode(PREVIOUS), newCode: totpNow(FRESH) });
        expect(res.status, `попытка ${i + 1}`).toBe(403);
      }
      const stopped = await enable({ secret: FRESH, password: ACCOUNT_PASSWORD, currentCode: totpNow(PREVIOUS), newCode: totpNow(FRESH) });
      expect(stopped.status).toBe(429);
      expect(stopped.body.error).toBe(MFA_TOO_MANY_ATTEMPTS_TEXT);
      expect(writes).toHaveLength(0);
    });

    it('верный текущий код обнуляет счёт ошибок: четыре промаха, смена, ещё четыре промаха — не заперт', async () => {
      const { stored } = account(freshUser(), on());
      const miss = () => enable({ secret: FRESH, password: ACCOUNT_PASSWORD, currentCode: wrongCode(decryptMfaSecret(stored!.mfa_secret!)), newCode: totpNow(FRESH) });
      for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT - 1; i++) expect((await miss()).status).toBe(403);
      expect((await enable({ secret: FRESH, password: ACCOUNT_PASSWORD, currentCode: totpNow(PREVIOUS), newCode: totpNow(FRESH) })).status).toBe(200);
      for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT - 1; i++) expect((await miss()).status).toBe(403);
      expect((await enable({ secret: PREVIOUS, password: ACCOUNT_PASSWORD, currentCode: totpNow(FRESH), newCode: totpNow(PREVIOUS) })).status).toBe(200);
      expect(decryptMfaSecret(stored!.mfa_secret!)).toBe(PREVIOUS);
    });

    it('прежний ключ не расшифровался — сверки не было, попытка не считается', async () => {
      const { stored, writes } = account(freshUser(), { ...on(), mfa_secret: 'v1:AAAA:AAAA:AAAA' });
      for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT + 1; i++) {
        const res = await enable({ secret: FRESH, password: ACCOUNT_PASSWORD, currentCode: totpNow(PREVIOUS), newCode: totpNow(FRESH) });
        expect(res.status, `сбой ${i + 1}`).toBe(500);
      }
      expect(writes).toHaveLength(0);
      // Запись починили — верная пара проходит: счёт сбоями не потрачен.
      stored!.mfa_secret = encryptMfaSecret(PREVIOUS);
      expect((await enable({ secret: FRESH, password: ACCOUNT_PASSWORD, currentCode: totpNow(PREVIOUS), newCode: totpNow(FRESH) })).status).toBe(200);
    });

    it('включён, а прежнего ключа в записи нет — сверить не с чем: 403, а не «принято»', async () => {
      const { writes } = account(freshUser(), { ...on(), mfa_secret: null });
      const res = await enable({ secret: FRESH, password: ACCOUNT_PASSWORD, currentCode: '123456', newCode: totpNow(FRESH) });
      expect(res.status).toBe(403);
      expect(writes).toHaveLength(0);
    });

    it('ключ сменили, пока шёл запрос, — поверх чужой записи не пишем: 409', async () => {
      const { writes, stored } = account(freshUser(), on());
      const other = encryptMfaSecret(base32('someone else changed it meanwhile'));
      const realImpl = mocks.query.getMockImplementation()!;
      mocks.query.mockImplementation(async (sql: string, params: unknown[]) => {
        const out = await realImpl(sql, params);
        if (/^\s*SELECT/i.test(sql)) stored!.mfa_secret = other;
        return out;
      });
      const res = await enable({ secret: FRESH, password: ACCOUNT_PASSWORD, currentCode: totpNow(PREVIOUS), newCode: totpNow(FRESH) });
      expect(res.status).toBe(409);
      expect(writes).toHaveLength(0);
      expect(stored!.mfa_secret).toBe(other);
    });
  });

  describe('подтверждение первой настройки (/api/auth/mfa/verify)', () => {
    const pending = (): Stored => ({ mfa_enabled: false, mfa_secret: encryptMfaSecret(FRESH), password_hash: HASH_OF(ACCOUNT_PASSWORD) });

    it('первый код по записанному ключу включает защиту; остальные сессии отозваны', async () => {
      const userId = freshUser();
      const { stored, revocations } = account(userId, pending());
      expect(await confirm(totpNow(FRESH))).toEqual({ status: 200, body: { success: true, sessionsRevoked: 2 } });
      expect(stored!.mfa_enabled).toBe(true);
      expect(revocations).toEqual([[userId, CURRENT_SESSION]]);
    });

    it('неверный код — 400, защита не включена, сессии не тронуты', async () => {
      const { stored, revocations } = account(freshUser(), pending());
      expect((await confirm(wrongCode(FRESH))).status).toBe(400);
      expect(stored!.mfa_enabled).toBe(false);
      expect(revocations).toHaveLength(0);
    });

    it('защита уже включена — 409 без сверки: верный и неверный код неотличимы, подбирать здесь нечего', async () => {
      const { writes, revocations } = account(freshUser(), on());
      const right = await confirm(totpNow(PREVIOUS));
      const wrong = await confirm(wrongCode(PREVIOUS));
      expect(right).toEqual(wrong);
      expect(right.status).toBe(409);
      expect(writes).toHaveLength(0);
      expect(revocations).toHaveLength(0);
    });

    it('включённый аккаунт: сколько ни слать сюда кодов, счёт подбора не тратится и подсказки нет', async () => {
      const userId = freshUser();
      const { stored } = account(userId, on());
      for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT * 3; i++) expect((await confirm(wrongCode(PREVIOUS))).status).toBe(409);
      // Счёт у подтверждения общий со сменой ключа: будь он потрачен, смена получила бы 429.
      expect((await enable({ secret: FRESH, password: ACCOUNT_PASSWORD, currentCode: totpNow(PREVIOUS), newCode: totpNow(FRESH) })).status).toBe(200);
      expect(decryptMfaSecret(stored!.mfa_secret!)).toBe(FRESH);
    });

    it('перебор кода первой настройки: после предела неверных — 429 даже на верный код', async () => {
      const { stored } = account(freshUser(), pending());
      for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT; i++) expect((await confirm(wrongCode(FRESH))).status).toBe(400);
      const stopped = await confirm(totpNow(FRESH));
      expect(stopped.status).toBe(429);
      expect(stopped.body.error).toBe(MFA_TOO_MANY_ATTEMPTS_TEXT);
      expect(stored!.mfa_enabled).toBe(false);
    });

    it('подтверждение верным кодом обнуляет счёт: смена ключа после него не заперта прежними промахами', async () => {
      account(freshUser(), pending());
      for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT - 1; i++) expect((await confirm(wrongCode(FRESH))).status).toBe(400);
      expect((await confirm(totpNow(FRESH))).status).toBe(200);
      // Счёт у подтверждения и смены ключа общий: не обнулись он, этот промах был бы шестым местом — 429.
      expect((await enable({ secret: PREVIOUS, password: ACCOUNT_PASSWORD, currentCode: wrongCode(FRESH), newCode: totpNow(PREVIOUS) })).status).toBe(403);
    });

    it('записанный ключ не расшифровался — сверки не было, попытка не считается', async () => {
      const { stored } = account(freshUser(), { ...pending(), mfa_secret: 'v1:AAAA:AAAA:AAAA' });
      for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT + 1; i++) expect((await confirm(totpNow(FRESH))).status, `сбой ${i + 1}`).toBe(500);
      stored!.mfa_secret = encryptMfaSecret(FRESH);
      expect((await confirm(totpNow(FRESH))).status).toBe(200);
      expect(stored!.mfa_enabled).toBe(true);
    });

    it('ключ сменили, пока шло подтверждение, — включается только сверенный ключ: 409', async () => {
      const { stored } = account(freshUser(), pending());
      const other = encryptMfaSecret(base32('someone else changed it meanwhile'));
      const realImpl = mocks.query.getMockImplementation()!;
      mocks.query.mockImplementation(async (sql: string, params: unknown[]) => {
        const out = await realImpl(sql, params);
        if (/^\s*SELECT/i.test(sql)) stored!.mfa_secret = other;
        return out;
      });
      expect((await confirm(totpNow(FRESH))).status).toBe(409);
      expect(stored!.mfa_enabled).toBe(false);
    });

    it('защиту включили, пока шло подтверждение (второе подтверждение разом), — 409, и чужих сессий оно не отзывает', async () => {
      const { stored, revocations } = account(freshUser(), pending());
      const realImpl = mocks.query.getMockImplementation()!;
      mocks.query.mockImplementation(async (sql: string, params: unknown[]) => {
        const out = await realImpl(sql, params);
        // Между чтением состояния и записью соседнее подтверждение уже включило защиту.
        if (/^\s*SELECT/i.test(sql)) stored!.mfa_enabled = true;
        return out;
      });
      const res = await confirm(totpNow(FRESH));
      expect(res.status).toBe(409);
      expect(res.body.error).toContain('уже включена');
      // Отозвало бы — у аккаунта не осталось бы ни одной живой сессии.
      expect(revocations).toHaveLength(0);
    });

    it('без пароля подтверждение не идёт: верный код защиту не включает, ответ один на верный и неверный код', async () => {
      const { stored, revocations } = account(freshUser(), pending());
      const right = await confirm(totpNow(FRESH), null);
      const wrong = await confirm(wrongCode(FRESH), null);
      expect(right.status).toBe(403);
      expect(right.body.passwordRequired).toBe(true);
      expect(right).toEqual(wrong);
      expect(stored!.mfa_enabled).toBe(false);
      expect(revocations).toHaveLength(0);
    });

    it('с неверным паролем код не сверяется: верный код защиту не включает', async () => {
      const { stored } = account(freshUser(), pending());
      const res = await confirm(totpNow(FRESH), 'test-wrong-password');
      expect(res.status).toBe(403);
      expect(res.body.error).toBe('Неверный пароль');
      expect(stored!.mfa_enabled).toBe(false);
    });

    it('вор сессии хозяину подтверждение не закрывает: сколько бы кодов без пароля ни слал, место хозяина цело', async () => {
      const { stored } = account(freshUser(), pending());
      // Втрое больше предела: будь это попытками кода, хозяин получил бы 429.
      for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT * 3; i++) {
        expect((await confirm(wrongCode(FRESH), null)).status, `запрос ${i + 1}`).toBe(403);
      }
      expect(await confirm(totpNow(FRESH))).toEqual({ status: 200, body: { success: true, sessionsRevoked: 2 } });
      expect(stored!.mfa_enabled).toBe(true);
    });

    it('у аккаунта нет пароля — подтверждение отвечает этим словом и попыток не тратит', async () => {
      const { stored } = account(freshUser(), { ...pending(), password_hash: null });
      for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT + 2; i++) {
        const res = await confirm(totpNow(FRESH));
        expect(res.status, `запрос ${i + 1}`).toBe(403);
        expect(res.body.passwordMissing).toBe(true);
      }
      expect(stored!.mfa_enabled).toBe(false);
    });

    it('счёт пароля общий у записи ключа и подтверждения: промахи в одной двери закрывают и другую', async () => {
      account(freshUser(), pending());
      for (let i = 0; i < 3; i++) expect((await enable({ secret: FRESH, password: `test-guess-${i}` })).status).toBe(403);
      for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT - 3; i++) expect((await confirm(totpNow(FRESH), `test-guess-x${i}`)).status).toBe(403);
      // Пять неверных паролей на аккаунт — и верный не сверяется ни там, ни там.
      const atConfirm = await confirm(totpNow(FRESH));
      expect(atConfirm.status).toBe(429);
      expect(atConfirm.body.error).toBe(MFA_TOO_MANY_ATTEMPTS_TEXT);
      expect((await enable({ secret: FRESH, password: ACCOUNT_PASSWORD })).status).toBe(429);
    });

    it('ключ не записан — 400; без входа — 401', async () => {
      account(freshUser(), off());
      expect((await confirm('123456')).status).toBe(400);
      mocks.verifyAuth.mockResolvedValue({ isAuthenticated: false, userId: null });
      expect((await confirm('123456')).status).toBe(401);
    });

    it('отзыв сессий упал — защита не включена: запись откатилась, ответ — отказ, а не «включено»; повтор проходит', async () => {
      const { stored, revocations, failing } = account(freshUser(), pending());
      failing.revoke = Object.assign(new Error('deadlock detected'), { code: '40P01' });
      const res = await confirm(totpNow(FRESH));
      expect(res.status).toBe(500);
      expect(res.body.success).toBeUndefined();
      // Включённая защита при живых чужих сессиях — то, чего быть не должно.
      expect(stored!.mfa_enabled).toBe(false);
      expect(revocations).toHaveLength(0);
      expect(vi.mocked(console.error).mock.calls.map((c) => c.join(' ')).join('\n')).toContain('SQLSTATE=40P01');

      // Отказ попыткой не считается, и код ещё действует: повтор включает защиту.
      failing.revoke = null;
      expect(await confirm(totpNow(FRESH))).toEqual({ status: 200, body: { success: true, sessionsRevoked: 2 } });
      expect(stored!.mfa_enabled).toBe(true);
    });
  });

  it('смена ключа: отзыв сессий упал — ключ прежний и защита включена, ответ — отказ; повтор меняет ключ', async () => {
    const { stored, revocations, failing } = account(freshUser(), on());
    failing.revoke = Object.assign(new Error('deadlock detected'), { code: '40P01' });
    const swap = () => enable({ secret: FRESH, password: ACCOUNT_PASSWORD, currentCode: totpNow(PREVIOUS), newCode: totpNow(FRESH) });
    const res = await swap();
    expect(res.status).toBe(500);
    expect(decryptMfaSecret(stored!.mfa_secret!)).toBe(PREVIOUS);
    expect(stored!.mfa_enabled).toBe(true);
    expect(revocations).toHaveLength(0);
    expect(vi.mocked(console.error).mock.calls.map((c) => c.join(' ')).join('\n')).toContain('SQLSTATE=40P01');

    failing.revoke = null;
    expect(await swap()).toEqual({ status: 200, body: { success: true, enabled: true, sessionsRevoked: 2 } });
    expect(decryptMfaSecret(stored!.mfa_secret!)).toBe(FRESH);
  });

  it('ключ из одного знака и не base32 — 400, в базу ничего не пишется и не читается', async () => {
    const { writes } = account(freshUser(), off());
    for (const secret of ['A', '', 'короткий', `${PREVIOUS.slice(0, 15)}1`]) {
      const res = await enable({ secret, password: ACCOUNT_PASSWORD });
      expect(res.status, secret).toBe(400);
    }
    expect(writes).toHaveLength(0);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('ключ, присланный группами по четыре, хранится слитно — код по нему сходится', async () => {
    const { stored } = account(freshUser(), off());
    const grouped = FRESH.toLowerCase().match(/.{1,4}/g)!.join(' ');
    expect((await enable({ secret: grouped, password: ACCOUNT_PASSWORD })).status).toBe(200);
    expect(decryptMfaSecret(stored!.mfa_secret!)).toBe(FRESH);
  });

  it('состояние не прочиталось — 500 без текста базы, ключ не тронут («не смог проверить» не равно «защиты нет»)', async () => {
    mocks.verifyAuth.mockResolvedValue({ isAuthenticated: true, userId: freshUser() });
    mocks.query.mockRejectedValue(new Error('connection terminated'));
    const res = await enable({ secret: FRESH, password: ACCOUNT_PASSWORD });
    expect(res.status).toBe(500);
    expect(res.body.error).not.toContain('connection');
    expect(mocks.query).toHaveBeenCalledTimes(1);
  });

  it('без входа — 401; аккаунта в базе нет — 401', async () => {
    mocks.verifyAuth.mockResolvedValue({ isAuthenticated: false, userId: null });
    expect((await enable({ secret: FRESH, password: ACCOUNT_PASSWORD })).status).toBe(401);
    expect(mocks.query).not.toHaveBeenCalled();

    const { writes } = account(freshUser(), null);
    expect((await enable({ secret: FRESH, password: ACCOUNT_PASSWORD })).status).toBe(401);
    expect(writes).toHaveLength(0);
  });
});

describe('/api/auth/mfa/login-verify — неверные коды считаются на аккаунт', () => {
  function account(userId: string) {
    mocks.verifyMfaPendingToken.mockResolvedValue(userId);
    mocks.createToken.mockResolvedValue('session-value');
    const sessions: unknown[][] = [];
    mocks.poolQuery.mockImplementation(async (sql: string, params: unknown[]) => {
      if (/^\s*SELECT/i.test(sql)) {
        return { rows: [{
          id: userId, email: 'x@example.test', name: 'Турист', role: 'tourist', preferences: {},
          created_at: '2026-01-01', updated_at: '2026-01-01', mfa_enabled: true, mfa_secret: encryptMfaSecret(PREVIOUS),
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
    const res = await loginVerify(totpNow(PREVIOUS));
    expect(res.status).toBe(200);
    expect(res.cookie).toContain('auth_token=session-value');
    expect(sessions).toHaveLength(1);
  });

  it('подбор с разных адресов: после предела неверных — 429 даже на верный код, сессии нет', async () => {
    const sessions = account(freshUser());
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT; i++) {
      // Каждая попытка — со своего адреса: предел с адреса тут не срабатывает.
      expect((await loginVerify(wrongCode(PREVIOUS))).status, `попытка ${i + 1}`).toBe(400);
    }
    mocks.poolQuery.mockClear();
    const stopped = await loginVerify(totpNow(PREVIOUS));
    expect(stopped.status).toBe(429);
    expect(stopped.body.error).toBe(MFA_TOO_MANY_ATTEMPTS_TEXT);
    expect(stopped.cookie).toBeNull();
    expect(sessions).toHaveLength(0);
    // Шестой код не сверяется вовсе: до базы запрос не дошёл.
    expect(mocks.poolQuery).not.toHaveBeenCalled();
  });

  it('обычные входы счёт не тратят: десять верных кодов подряд — десять сессий', async () => {
    const sessions = account(freshUser());
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT * 2; i++) {
      expect((await loginVerify(totpNow(PREVIOUS))).status, `вход ${i + 1}`).toBe(200);
    }
    expect(sessions).toHaveLength(MFA_ATTEMPTS_PER_ACCOUNT * 2);
  });

  it('верный код обнуляет счёт ошибок: четыре промаха, вход, ещё четыре промаха — не заперт', async () => {
    const sessions = account(freshUser());
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT - 1; i++) await loginVerify(wrongCode(PREVIOUS));
    expect((await loginVerify(totpNow(PREVIOUS))).status).toBe(200);
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT - 1; i++) await loginVerify(wrongCode(PREVIOUS));
    expect((await loginVerify(totpNow(PREVIOUS))).status).toBe(200);
    expect(sessions).toHaveLength(2);
  });

  it('счёт — на аккаунт: исчерпанные попытки одного не запирают другого', async () => {
    account(freshUser());
    for (let i = 0; i <= MFA_ATTEMPTS_PER_ACCOUNT; i++) await loginVerify(wrongCode(PREVIOUS));
    const sessions = account(freshUser());
    expect((await loginVerify(totpNow(PREVIOUS))).status).toBe(200);
    expect(sessions).toHaveLength(1);
  });

  it('окно счёта проходит — попытки возвращаются', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2031-07-10T10:00:00Z'));
    const sessions = account(freshUser());
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT; i++) await loginVerify(wrongCode(PREVIOUS));
    expect((await loginVerify(totpNow(PREVIOUS))).status).toBe(429);

    vi.setSystemTime(new Date(Date.parse('2031-07-10T10:00:00Z') + MFA_ATTEMPTS_WINDOW_MS + 1000));
    expect((await loginVerify(totpNow(PREVIOUS))).status).toBe(200);
    expect(sessions).toHaveLength(1);
  });

  it('залп одновременных запросов: сверяются не больше пяти кодов, остальные не доходят до базы', async () => {
    const sessions = account(freshUser());
    const realImpl = mocks.poolQuery.getMockImplementation()!;
    const held = gate();
    let reads = 0;
    mocks.poolQuery.mockImplementation(async (sql: string, params: unknown[]) => {
      if (/^\s*SELECT/i.test(sql)) { reads += 1; await held.wait; }
      return realImpl(sql, params);
    });
    const volley = Array.from({ length: VOLLEY }, () => loginVerify(wrongCode(PREVIOUS)));
    await volleyAtGate(() => reads);
    // Ни один ключ ещё не прочитан, ни одна ошибка не записана — а мест уже нет.
    expect(reads).toBe(MFA_ATTEMPTS_PER_ACCOUNT);
    held.open();
    const statuses = (await Promise.all(volley)).map((r) => r.status);
    expect(statuses.filter((x) => x === 400)).toHaveLength(MFA_ATTEMPTS_PER_ACCOUNT);
    expect(statuses.filter((x) => x === 429)).toHaveLength(VOLLEY - MFA_ATTEMPTS_PER_ACCOUNT);
    expect(reads).toBe(MFA_ATTEMPTS_PER_ACCOUNT);
    expect(sessions).toHaveLength(0);
  });

  it('ключ не прочитался — попытка не считается: после пяти сбоев верный код входит', async () => {
    const sessions = account(freshUser());
    const realImpl = mocks.poolQuery.getMockImplementation()!;
    mocks.poolQuery.mockImplementation(async (sql: string) => {
      if (/^\s*SELECT/i.test(sql)) throw Object.assign(new Error('connection terminated'), { code: '57P01' });
      throw new Error(`тест не ждал запроса: ${sql}`);
    });
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT + 1; i++) {
      const res = await loginVerify(totpNow(PREVIOUS));
      expect(res.status, `сбой ${i + 1}`).toBe(500);
      expect(res.body.error).not.toContain('connection');
    }
    expect(vi.mocked(console.error).mock.calls.map((c) => c.join(' ')).join('\n')).toContain('SQLSTATE=57P01');
    mocks.poolQuery.mockImplementation(realImpl);
    expect((await loginVerify(totpNow(PREVIOUS))).status).toBe(200);
    expect(sessions).toHaveLength(1);
  });

  it('у аккаунта второй фактор не включён — сверять не с чем, попытка не считается', async () => {
    const userId = freshUser();
    const sessions = account(userId);
    const realImpl = mocks.poolQuery.getMockImplementation()!;
    mocks.poolQuery.mockImplementation(async (sql: string, params: unknown[]) => {
      if (/^\s*SELECT/i.test(sql)) return { rows: [{ id: userId, mfa_enabled: false, mfa_secret: null }] };
      return realImpl(sql, params);
    });
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT + 1; i++) expect((await loginVerify('000000')).status).toBe(400);
    mocks.poolQuery.mockImplementation(realImpl);
    expect((await loginVerify(totpNow(PREVIOUS))).status).toBe(200);
    expect(sessions).toHaveLength(1);
  });

  /** Та же жертва, но с сессией: дверь смены ключа. `password: null` — запрос без пароля, как у вора сессии. */
  async function replaceKey(userId: string, currentCode: string, password: string | null = ACCOUNT_PASSWORD) {
    mocks.verifyAuth.mockResolvedValue({ isAuthenticated: true, userId });
    const writes: unknown[][] = [];
    mocks.query.mockImplementation(async (sql: string, params: unknown[]) => {
      if (/^\s*SELECT/i.test(sql)) {
        return { rows: [{ mfa_enabled: true, mfa_secret: encryptMfaSecret(PREVIOUS), password_hash: `hash-of:${ACCOUNT_PASSWORD}` }] };
      }
      if (/^\s*UPDATE users/i.test(sql)) writes.push(params);
      return { rows: [], rowCount: 1 };
    });
    // Смена ключа пишет в транзакции; здесь она исполняет запросы той же «базой».
    mocks.transaction.mockImplementation(async (work: (db: { query: typeof mocks.query }) => Promise<unknown>) => work({ query: mocks.query }));
    const { POST } = await import('@/app/api/auth/mfa/enable/route');
    const body = { secret: FRESH, currentCode, newCode: totpNow(FRESH), ...(password === null ? {} : { password }) };
    const res = await POST(post('/api/auth/mfa/enable', body));
    return { status: res.status, writes, body: await res.json() as { error?: string; passwordRequired?: boolean } };
  }

  it('исчерпанные попытки смены ключа вход не запирают: у входа свой счёт', async () => {
    const userId = freshUser();
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT; i++) {
      expect((await replaceKey(userId, wrongCode(PREVIOUS))).status, `попытка ${i + 1}`).toBe(403);
    }
    // У двери смены ключа мест больше нет — даже с верным кодом.
    const stopped = await replaceKey(userId, totpNow(PREVIOUS));
    expect(stopped.status).toBe(429);
    expect(stopped.writes).toHaveLength(0);
    // А вход по коду — другая дверь и другой счёт.
    const sessions = account(userId);
    expect((await loginVerify(totpNow(PREVIOUS))).status).toBe(200);
    expect(sessions).toHaveLength(1);
  });

  it('вор сессии без пароля до сверки кода не доходит: ответ один на верный и на неверный код, счёт кода цел', async () => {
    const userId = freshUser();
    // Втрое больше предела: будь это попытками кода, дверь давно была бы заперта.
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT * 3; i++) {
      const wrong = await replaceKey(userId, wrongCode(PREVIOUS), null);
      const right = await replaceKey(userId, totpNow(PREVIOUS), null);
      expect(wrong.status, `запрос ${i + 1}`).toBe(403);
      expect(wrong.body.passwordRequired).toBe(true);
      // Подсказки подбирающему нет: верный код отвечает так же.
      expect({ status: right.status, body: right.body }).toEqual({ status: wrong.status, body: wrong.body });
      expect(right.writes).toHaveLength(0);
    }
    // Хозяин с паролем меняет ключ: ни счёт кода, ни счёт пароля не потрачены.
    const owner = await replaceKey(userId, totpNow(PREVIOUS));
    expect(owner.status).toBe(200);
    expect(owner.writes).toHaveLength(1);
  });

  it('неверный пароль — код не сверяется: ответ один на верный и на неверный код, счёт кода цел', async () => {
    const userId = freshUser();
    // Четыре неверных пароля: счёт пароля не исчерпан, а счёт кода не тронут вовсе.
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT - 1; i++) {
      const code = i % 2 === 0 ? wrongCode(PREVIOUS) : totpNow(PREVIOUS);
      const res = await replaceKey(userId, code, `test-guess-${i}`);
      expect(res.status, `запрос ${i + 1}`).toBe(403);
      expect(res.body.error).toBe('Неверный пароль');
      expect(res.writes).toHaveLength(0);
    }
    // Теперь пять неверных кодов с верным паролем проходят сверку все пять: место кода никто не занимал.
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT; i++) {
      const res = await replaceKey(userId, wrongCode(PREVIOUS));
      expect(res.status, `код ${i + 1}`).toBe(403);
      expect(res.body.error).toBe('Неверный текущий код');
    }
    expect((await replaceKey(userId, totpNow(PREVIOUS))).status).toBe(429);
  });

  it('цена счёта на аккаунт названа: вор сессии тратит счёт пароля — настройка закрыта на четверть часа, вход по коду открыт', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2031-07-10T10:00:00Z'));
    const userId = freshUser();
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT; i++) {
      expect((await replaceKey(userId, wrongCode(PREVIOUS), `test-guess-${i}`)).status).toBe(403);
    }
    // Хозяин с верным паролем и верным кодом ждёт.
    const waiting = await replaceKey(userId, totpNow(PREVIOUS));
    expect(waiting.status).toBe(429);
    expect(waiting.body.error).toBe(MFA_TOO_MANY_ATTEMPTS_TEXT);
    // Войти по коду он может: до двери входа вор сессии не дотягивается.
    const sessions = account(userId);
    expect((await loginVerify(totpNow(PREVIOUS))).status).toBe(200);
    expect(sessions).toHaveLength(1);
    // Окно прошло — настройка снова открыта.
    vi.setSystemTime(new Date(Date.parse('2031-07-10T10:00:00Z') + MFA_ATTEMPTS_WINDOW_MS + 1000));
    expect((await replaceKey(userId, totpNow(PREVIOUS))).status).toBe(200);
  });

  it('исчерпанные попытки входа смену ключа не запирают — и не облегчают: без верного кода она не проходит', async () => {
    const userId = freshUser();
    account(userId);
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT; i++) await loginVerify(wrongCode(PREVIOUS));
    expect((await loginVerify(totpNow(PREVIOUS))).status).toBe(429);

    const wrong = await replaceKey(userId, wrongCode(PREVIOUS));
    expect(wrong.status).toBe(403);
    expect(wrong.writes).toHaveLength(0);
    const right = await replaceKey(userId, totpNow(PREVIOUS));
    expect(right.status).toBe(200);
    expect(right.writes).toHaveLength(1);
  });

  it('недействительный pending-токен счёт ничьего аккаунта не тратит', async () => {
    mocks.verifyMfaPendingToken.mockResolvedValue(null);
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT + 3; i++) expect((await loginVerify('000000')).status).toBe(401);
    const sessions = account(freshUser());
    expect((await loginVerify(totpNow(PREVIOUS))).status).toBe(200);
    expect(sessions).toHaveLength(1);
  });
});
