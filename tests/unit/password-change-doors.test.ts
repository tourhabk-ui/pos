// @vitest-environment node
/**
 * Смена пароля вошедшим — две двери, одно правило (проверка пишущих маршрутов
 * 02.12, lib/auth/password-change):
 *  - POST /api/auth/change-password (баннер «смените пароль» у оператора);
 *  - PATCH /api/tourist/profile/password (профиль туриста).
 *
 * До этого дня неверный текущий пароль у оператора не считался вовсе, у
 * туриста — только на адрес: вор сессии, меняя адреса, подбирал пароль без
 * предела, а с паролем проходил и двери второго фактора. Остальные сессии
 * после смены жили дальше — сменивший пароль из-за кражи вора не выгонял.
 * Аккаунт без пароля получал сбой.
 *
 * Судится вызовом роутов. Подменены база (запросы записываются) и сверка
 * пароля (bcrypt медленный); правило пароля, счёт попыток, транзакция роута и
 * отзыв сессий — настоящие. Откат транзакции исполняет сервер в
 * tests/integration/mfa-key-replace.pg.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  query: vi.fn(),
  txQuery: vi.fn(),
  transaction: vi.fn(),
}));

const CURRENT_SESSION = 'current-session-value';
vi.mock('@/lib/auth/middleware', () => ({ requireAuth: mocks.requireAuth }));
vi.mock('@/lib/auth', () => ({ getTokenFromRequest: () => CURRENT_SESSION }));
vi.mock('@/lib/database', () => ({ query: mocks.query, transaction: mocks.transaction }));
const HASH_OF = (plain: string) => `hash-of:${plain}`;
vi.mock('@/lib/auth/password', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/password')>()),
  verifyPassword: async (plain: string, hash: string) => hash === HASH_OF(plain),
  hashPassword: async (plain: string) => HASH_OF(plain),
}));

import { POST as operatorDoor } from '@/app/api/auth/change-password/route';
import { PATCH as touristDoor } from '@/app/api/tourist/profile/password/route';
import { PASSWORD_NOT_SET_TEXT, PASSWORD_WRONG_TEXT } from '@/lib/auth/password-change';
import { MFA_ATTEMPTS_PER_ACCOUNT, MFA_TOO_MANY_ATTEMPTS_TEXT } from '@/lib/auth/mfa-attempts';
import { proveMfaPassword } from '@/lib/auth/mfa-password';

const OLD_PASSWORD = 'test-old-Pass1';
const NEW_PASSWORD = 'test-new-Pass2';
const WRONG_PASSWORD = 'test-wrong-Pass3';

let ipSeq = 0;
/** Свой адрес у каждого запроса: предел с адреса здесь не судится — судится счёт на аккаунт. */
const freshIp = (): string => `10.4.${(ipSeq >> 8) & 255}.${ipSeq++ & 255}`;

let userSeq = 0;
/** Свой аккаунт у каждой сцены: счёт попыток на аккаунт живёт в памяти модуля. */
const freshUser = (): string => `00000000-0000-4000-8000-${String(userSeq++).padStart(12, '0')}`;

type Door = {
  name: string;
  call: (current: string, next: string, raw?: string, ip?: string) => Promise<Response>;
};

function request(path: string, method: string, body: string, ip = freshIp()): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-real-ip': ip },
    body,
  });
}

const DOORS: Door[] = [
  {
    name: 'баннер оператора',
    call: (current, next, raw, ip) => operatorDoor(request('/api/auth/change-password', 'POST',
      raw ?? JSON.stringify({ current_password: current, new_password: next }), ip)),
  },
  {
    name: 'профиль туриста',
    call: (current, next, raw, ip) => touristDoor(request('/api/tourist/profile/password', 'PATCH',
      raw ?? JSON.stringify({ currentPassword: current, newPassword: next }), ip)),
  },
];

/** Аккаунт в подменной базе: хэш пароля (или его нет) и настройки. */
function account(userId: string, passwordHash: string | null, preferences: Record<string, unknown> | null = null) {
  mocks.requireAuth.mockResolvedValue({ userId, role: 'tourist', email: 'x@example.test' });
  mocks.query.mockImplementation(async (sql: string, params: unknown[]) => {
    if (/SELECT password_hash, preferences FROM users WHERE id = \$1/.test(sql) && params[0] === userId) {
      return { rows: [{ password_hash: passwordHash, preferences }], rowCount: 1 };
    }
    throw new Error(`нежданный запрос вне транзакции: ${sql}`);
  });
}

/** SQL, ушедший в транзакцию, по порядку. */
const txSql = (): string[] => mocks.txQuery.mock.calls.map((c) => String(c[0]).replace(/\s+/g, ' ').trim());

beforeEach(() => {
  mocks.requireAuth.mockReset();
  mocks.query.mockReset();
  mocks.txQuery.mockReset().mockImplementation(async (sql: string) => {
    if (/^\s*DELETE FROM user_sessions/i.test(sql)) return { rows: [], rowCount: 2 };
    return { rows: [], rowCount: 1 };
  });
  mocks.transaction.mockReset().mockImplementation(async (work: (db: { query: typeof mocks.txQuery }) => Promise<unknown>) =>
    work({ query: mocks.txQuery }));
});

afterEach(() => { vi.restoreAllMocks(); });

describe.each(DOORS)('смена пароля: $name', (door) => {
  it('верный текущий пароль — новый записан, остальные сессии отозваны одной транзакцией, текущая осталась', async () => {
    const id = freshUser();
    account(id, HASH_OF(OLD_PASSWORD));
    const res = await door.call(OLD_PASSWORD, NEW_PASSWORD);
    expect(res.status).toBe(200);
    const body = await res.json() as { success: boolean; sessionsRevoked: number };
    expect(body.success).toBe(true);
    expect(body.sessionsRevoked).toBe(2);

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    const [update, revoke] = txSql();
    expect(update).toMatch(/^UPDATE users SET password_hash = \$1/);
    const updateParams = mocks.txQuery.mock.calls[0]![1] as unknown[];
    expect(updateParams[0]).toBe(HASH_OF(NEW_PASSWORD));
    expect(updateParams[2]).toBe(id);
    expect(revoke).toMatch(/^DELETE FROM user_sessions/);
    expect(mocks.txQuery.mock.calls[1]![1]).toEqual([id, CURRENT_SESSION]);
  });

  it('флаг «сменить пароль» снимается той же записью, остальные настройки целы', async () => {
    const id = freshUser();
    account(id, HASH_OF(OLD_PASSWORD), { force_password_change: true, lang: 'ru' });
    expect((await door.call(OLD_PASSWORD, NEW_PASSWORD)).status).toBe(200);
    const updateParams = mocks.txQuery.mock.calls[0]![1] as unknown[];
    expect(JSON.parse(String(updateParams[1]))).toEqual({ lang: 'ru' });
  });

  it('неверный текущий пароль — отказ словами, в базу ничего не пишется', async () => {
    const id = freshUser();
    account(id, HASH_OF(OLD_PASSWORD));
    const res = await door.call(WRONG_PASSWORD, NEW_PASSWORD);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: PASSWORD_WRONG_TEXT });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('вход через мессенджер пишет пустой пароль, а не NULL — тот же прямой отказ', async () => {
    // app/api/auth/telegram, app/api/auth/max/status, lib/partners/messenger-login кладут в password_hash ''.
    account(freshUser(), '');
    const res = await door.call(OLD_PASSWORD, NEW_PASSWORD);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: PASSWORD_NOT_SET_TEXT });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('у аккаунта пароля нет — прямой отказ словами, не сбой; попытка не тратится', async () => {
    const id = freshUser();
    account(id, null);
    const res = await door.call(OLD_PASSWORD, NEW_PASSWORD);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: PASSWORD_NOT_SET_TEXT });
    expect(mocks.transaction).not.toHaveBeenCalled();

    // Пароль появился — все пять попыток на месте.
    account(id, HASH_OF(OLD_PASSWORD));
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT; i++) {
      expect((await door.call(WRONG_PASSWORD, NEW_PASSWORD)).status, `попытка ${i + 1}`).toBe(400);
    }
    expect((await door.call(WRONG_PASSWORD, NEW_PASSWORD)).status).toBe(429);
  });

  it('пять неверных с разных адресов — дальше отказ даже верному паролю, в базу ничего не пишется', async () => {
    const id = freshUser();
    account(id, HASH_OF(OLD_PASSWORD));
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT; i++) {
      expect((await door.call(WRONG_PASSWORD, NEW_PASSWORD)).status, `попытка ${i + 1}`).toBe(400);
    }
    const locked = await door.call(OLD_PASSWORD, NEW_PASSWORD);
    expect(locked.status).toBe(429);
    expect(await locked.json()).toEqual({ success: false, error: MFA_TOO_MANY_ATTEMPTS_TEXT });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('верный пароль обнуляет счёт: считаются ошибки, а не смены', async () => {
    const id = freshUser();
    account(id, HASH_OF(OLD_PASSWORD));
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT - 1; i++) {
      expect((await door.call(WRONG_PASSWORD, NEW_PASSWORD)).status).toBe(400);
    }
    expect((await door.call(OLD_PASSWORD, NEW_PASSWORD)).status).toBe(200);
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT; i++) {
      expect((await door.call(WRONG_PASSWORD, NEW_PASSWORD)).status, `попытка ${i + 1} после смены`).toBe(400);
    }
    expect((await door.call(WRONG_PASSWORD, NEW_PASSWORD)).status).toBe(429);
  });

  it('отзыв сессий не вышел — 500 словами, отказ в логе с именем двери и кодом', async () => {
    const id = freshUser();
    account(id, HASH_OF(OLD_PASSWORD));
    mocks.txQuery.mockImplementation(async (sql: string) => {
      if (/^\s*DELETE FROM user_sessions/i.test(sql)) throw Object.assign(new Error('отзыв не прошёл'), { code: 'XX000' });
      return { rows: [], rowCount: 1 };
    });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await door.call(OLD_PASSWORD, NEW_PASSWORD);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: 'Не удалось сменить пароль. Попробуйте ещё раз.' });
    const line = logged.mock.calls.map((c) => JSON.stringify(c)).join('\n');
    expect(line).toMatch(/смена пароля не выполнен/);
    expect(line).toMatch(/XX000/);
    // Запись пароля шла в той же транзакции, что отзыв, — её откатит сервер.
    expect(txSql()[0]).toMatch(/^UPDATE users SET password_hash/);
  });

  it('тело не JSON — 400 словами, база не спрашивается', async () => {
    account(freshUser(), HASH_OF(OLD_PASSWORD));
    const res = await door.call('', '', '{не json');
    expect(res.status).toBe(400);
    expect(((await res.json()) as { success: boolean }).success).toBe(false);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('текущий пароль длиннее 200 знаков — 400 до базы и до сверки', async () => {
    const id = freshUser();
    account(id, HASH_OF(OLD_PASSWORD));
    const res = await door.call('x'.repeat(201), NEW_PASSWORD);
    expect(res.status).toBe(400);
    expect(mocks.query).not.toHaveBeenCalled();
    // Попытка не потрачена: верный пароль проходит пять раз подряд с ошибками перед ним.
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT - 1; i++) await door.call(WRONG_PASSWORD, NEW_PASSWORD);
    expect((await door.call(OLD_PASSWORD, NEW_PASSWORD)).status).toBe(200);
  });

  it('с одного адреса — пять смен в минуту, шестая получает 429 до базы', async () => {
    const ip = freshIp();
    for (let i = 0; i < 5; i++) {
      account(freshUser(), HASH_OF(OLD_PASSWORD));
      expect((await door.call(OLD_PASSWORD, NEW_PASSWORD, undefined, ip)).status, `смена ${i + 1}`).toBe(200);
    }
    account(freshUser(), HASH_OF(OLD_PASSWORD));
    mocks.query.mockClear();
    expect((await door.call(OLD_PASSWORD, NEW_PASSWORD, undefined, ip)).status).toBe(429);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('не вошедший — отказ входа, база не спрашивается', async () => {
    mocks.requireAuth.mockResolvedValue(NextResponse.json({ success: false, error: 'Требуется авторизация' }, { status: 401 }));
    const res = await door.call(OLD_PASSWORD, NEW_PASSWORD);
    expect(res.status).toBe(401);
    expect(mocks.query).not.toHaveBeenCalled();
  });
});

describe('счёт неверных паролей — один на все двери вошедшего', () => {
  it('две ошибки у баннера, две в профиле, одна у второго фактора — шестая попытка в любой двери получает 429', async () => {
    const id = freshUser();
    account(id, HASH_OF(OLD_PASSWORD));
    const [operator, tourist] = DOORS;
    expect((await operator!.call(WRONG_PASSWORD, NEW_PASSWORD)).status).toBe(400);
    expect((await operator!.call(WRONG_PASSWORD, NEW_PASSWORD)).status).toBe(400);
    expect((await tourist!.call(WRONG_PASSWORD, NEW_PASSWORD)).status).toBe(400);
    expect((await tourist!.call(WRONG_PASSWORD, NEW_PASSWORD)).status).toBe(400);
    const mfa = await proveMfaPassword(id, WRONG_PASSWORD, HASH_OF(OLD_PASSWORD));
    expect(mfa).toMatchObject({ ok: false, status: 403 });

    expect((await tourist!.call(OLD_PASSWORD, NEW_PASSWORD)).status).toBe(429);
    expect((await operator!.call(OLD_PASSWORD, NEW_PASSWORD)).status).toBe(429);
    expect(await proveMfaPassword(id, OLD_PASSWORD, HASH_OF(OLD_PASSWORD))).toMatchObject({ ok: false, status: 429 });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('счёт — на аккаунт: чужие ошибки соседа не запирают', async () => {
    const victim = freshUser();
    const neighbour = freshUser();
    account(neighbour, HASH_OF(OLD_PASSWORD));
    for (let i = 0; i < MFA_ATTEMPTS_PER_ACCOUNT + 1; i++) await DOORS[0]!.call(WRONG_PASSWORD, NEW_PASSWORD);
    account(victim, HASH_OF(OLD_PASSWORD));
    expect((await DOORS[0]!.call(OLD_PASSWORD, NEW_PASSWORD)).status).toBe(200);
  });
});
