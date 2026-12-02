/**
 * Ключ второго фактора на настоящем PostgreSQL (проверка пишущих маршрутов
 * 02.12, app/api/auth/mfa/enable).
 *
 * Запись ключа идёт с условием на то состояние, которое было прочитано:
 * «второй фактор не включён» у первой настройки, «включён и ключ прежний» у
 * смены. Подменная база в юнит-тесте это условие исполняет сама, своим кодом,
 * — и снятое из SQL условие не заметила бы. Здесь его исполняет сервер:
 *  - выполняются ли запросы вообще (типы параметров, NULL в mfa_enabled);
 *  - две смены ключа разом — проходит одна;
 *  - состояние изменилось между чтением и записью — запись не проходит;
 *  - запись ключа и отзыв остальных сессий — одна транзакция: отказ отзыва
 *    запись откатывает. Подменная база откат изображает своим кодом, здесь
 *    его делает сервер.
 *
 * Здесь же — смена пароля из кабинета (lib/auth/password-change): новый
 * пароль и отзыв остальных сессий тоже одной транзакцией, и откат при отказе
 * отзыва тоже исполняет сервер. Правило смены вызовом обеих дверей —
 * tests/unit/password-change-doors.test.ts.
 *
 * Правило вызовом роутов на подменной базе —
 * tests/unit/mfa-second-factor-guards.test.ts.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { createTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[mfa-key-replace.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'mfa_key_replace_test';
const ACCOUNT_PASSWORD = 'test-password-1';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

const state = vi.hoisted(() => ({
  userId: '',
  /**
   * Что сделать сразу после того, как роут прочитал состояние аккаунта. Запись
   * ключа и подтверждение читают его одним и тем же запросом: сцена ставит
   * действие перед вызовом того роута, который проверяет.
   */
  afterRead: null as null | (() => Promise<void>),
}));

const CURRENT_SESSION = 'current-session-value';
vi.mock('@/lib/auth', () => ({
  verifyAuth: async () => ({ isAuthenticated: true, userId: state.userId, role: 'tourist', email: 'x@example.test' }),
  getTokenFromRequest: () => CURRENT_SESSION,
}));
// Смена пароля спрашивает вход через requireAuth: тот же аккаунт сцены.
vi.mock('@/lib/auth/middleware', () => ({
  requireAuth: async () => ({ userId: state.userId, role: 'tourist', email: 'x@example.test' }),
}));
// Настоящая база; обёртка только даёт вставить чужое действие между чтением
// состояния и записью — иначе гонку пришлось бы ловить на удачу.
vi.mock('@/lib/database', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/database')>();
  return {
    ...real,
    query: async (sql: string, params?: unknown[]) => {
      const out = await real.query(sql, params as never);
      if (/^\s*SELECT (?:mfa_enabled, mfa_secret, password_hash|password_hash FROM users)/i.test(sql) && state.afterRead) {
        const act = state.afterRead;
        state.afterRead = null;
        await act();
      }
      return out;
    },
  };
});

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

function totpNow(seed: string): string {
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of seed) {
    value = (value << 5) | ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / 30)));
  const hmac = createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const code = ((hmac[offset]! & 0x7f) << 24) | (hmac[offset + 1]! << 16) | (hmac[offset + 2]! << 8) | hmac[offset + 3]!;
  return String(code % 1_000_000).padStart(6, '0');
}

const FIRST = base32('first totp seed for pg test');
const SECOND = base32('second totp seed for pg test');
const THIRD = base32('third totp seed for pg test!');

withPg('ключ второго фактора на настоящем PostgreSQL', () => {
  let pool: import('pg').Pool;
  let NextRequest: typeof import('next/server').NextRequest;
  let enableRoute: (req: import('next/server').NextRequest) => Promise<Response>;
  let verifyRoute: (req: import('next/server').NextRequest) => Promise<Response>;
  let changePasswordRoute: (req: import('next/server').NextRequest) => Promise<Response>;
  let verifyPassword: typeof import('@/lib/auth/password').verifyPassword;
  let crypto: typeof import('@/lib/auth/mfa-crypto');
  let passwordHash = '';
  let seq = 0;

  const post = (path: string, body: unknown) => new NextRequest(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': `10.3.0.${(seq++ % 250) + 1}` },
    body: JSON.stringify(body),
  });
  const enable = (body: unknown) => enableRoute(post('/api/auth/mfa/enable', body));

  /** Новый аккаунт; `enabledWith` — ключ, с которым второй фактор уже включён. */
  async function account(enabledWith: string | null, enabledFlag: boolean | null = enabledWith ? true : false): Promise<string> {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role, mfa_enabled, mfa_secret)
       VALUES ($1, 'Турист', $2, 'tourist', $3, $4) RETURNING id::text AS id`,
      [`mfa-${Date.now()}-${seq++}@example.test`, passwordHash, enabledFlag, enabledWith ? crypto.encryptMfaSecret(enabledWith) : null],
    );
    state.userId = rows[0]!.id;
    return state.userId;
  }

  async function stored(id: string): Promise<{ enabled: boolean | null; seed: string | null }> {
    const { rows } = await pool.query<{ mfa_enabled: boolean | null; mfa_secret: string | null }>(
      'SELECT mfa_enabled, mfa_secret FROM users WHERE id = $1', [id],
    );
    const row = rows[0]!;
    return { enabled: row.mfa_enabled, seed: row.mfa_secret ? crypto.decryptMfaSecret(row.mfa_secret) : null };
  }

  /** Две сессии аккаунта: текущая и «с другого устройства». */
  async function twoSessions(id: string): Promise<void> {
    await pool.query(
      `INSERT INTO user_sessions (user_id, token, expires_at)
       VALUES ($1, $2, NOW() + interval '7 days'), ($1, $3, NOW() + interval '7 days')`,
      [id, CURRENT_SESSION, `other-device-${id}`],
    );
  }
  const sessionsOf = async (id: string): Promise<string[]> => (await pool.query<{ token: string }>(
    'SELECT token FROM user_sessions WHERE user_id = $1 ORDER BY token', [id],
  )).rows.map((r) => r.token);

  /**
   * Пока идёт `work`, сервер отказывает на удалении любой строки сессий —
   * так сцена ломает отзыв остальных сессий, не трогая код роута.
   */
  async function whileRevocationFails<T>(work: () => Promise<T>): Promise<T> {
    await pool.query(`CREATE OR REPLACE FUNCTION mfa_test_refuse_revocation() RETURNS trigger LANGUAGE plpgsql AS $fn$
      BEGIN RAISE EXCEPTION 'сцена запретила отзыв сессий'; END $fn$`);
    await pool.query(`CREATE TRIGGER mfa_test_refuse_revocation BEFORE DELETE ON user_sessions
      FOR EACH ROW EXECUTE FUNCTION mfa_test_refuse_revocation()`);
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      return await work();
    } finally {
      quiet.mockRestore();
      await pool.query('DROP TRIGGER IF EXISTS mfa_test_refuse_revocation ON user_sessions');
    }
  }

  beforeAll(async () => {
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    process.env.MFA_ENCRYPTION_KEY = process.env.MFA_ENCRYPTION_KEY || 'test-key-for-mfa-encryption';
    const { Pool } = await import('pg');
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    ({ NextRequest } = await import('next/server'));
    crypto = await import('@/lib/auth/mfa-crypto');
    passwordHash = await (await import('@/lib/auth/password')).hashPassword(ACCOUNT_PASSWORD);
    ({ POST: enableRoute } = await import('@/app/api/auth/mfa/enable/route'));
    ({ POST: verifyRoute } = await import('@/app/api/auth/mfa/verify/route'));
    ({ POST: changePasswordRoute } = await import('@/app/api/auth/change-password/route'));
    ({ verifyPassword } = await import('@/lib/auth/password'));
  }, 300_000);

  afterEach(() => { state.afterRead = null; });

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
  });

  it('первая настройка: пароль настоящий — ключ записан выключенным; первый код включает защиту', async () => {
    const id = await account(null);
    const res = await enable({ secret: FIRST, password: ACCOUNT_PASSWORD });
    expect(res.status).toBe(200);
    expect(await stored(id)).toEqual({ enabled: false, seed: FIRST });
    // В базе лежит не сам ключ.
    const raw = (await pool.query<{ mfa_secret: string }>('SELECT mfa_secret FROM users WHERE id = $1', [id])).rows[0]!.mfa_secret;
    expect(raw).not.toContain(FIRST);

    await twoSessions(id);
    const confirmed = await verifyRoute(post('/api/auth/mfa/verify', { token: totpNow(FIRST), password: ACCOUNT_PASSWORD }));
    expect(confirmed.status).toBe(200);
    expect(await confirmed.json()).toEqual({ success: true, sessionsRevoked: 1 });
    expect(await stored(id)).toEqual({ enabled: true, seed: FIRST });
    // Сессия с другого устройства отозвана, текущая осталась.
    expect(await sessionsOf(id)).toEqual([CURRENT_SESSION]);
  });

  it('подтверждение у уже включённой защиты — 409 и ничего не меняет: ни ключа, ни сессий', async () => {
    const id = await account(FIRST);
    await pool.query('DELETE FROM user_sessions WHERE token = $1', [CURRENT_SESSION]);
    await twoSessions(id);
    const res = await verifyRoute(post('/api/auth/mfa/verify', { token: totpNow(FIRST), password: ACCOUNT_PASSWORD }));
    expect(res.status).toBe(409);
    expect(await stored(id)).toEqual({ enabled: true, seed: FIRST });
    expect((await sessionsOf(id))).toHaveLength(2);
  });

  it('ключ сменили между чтением и подтверждением — включается только сверенный ключ: 409', async () => {
    const id = await account(null);
    await pool.query('UPDATE users SET mfa_secret = $1 WHERE id = $2', [crypto.encryptMfaSecret(FIRST), id]);
    state.afterRead = async () => {
      await pool.query('UPDATE users SET mfa_secret = $1 WHERE id = $2', [crypto.encryptMfaSecret(THIRD), id]);
    };
    const res = await verifyRoute(post('/api/auth/mfa/verify', { token: totpNow(FIRST), password: ACCOUNT_PASSWORD }));
    expect(res.status).toBe(409);
    expect(await stored(id)).toEqual({ enabled: false, seed: THIRD });
  });

  it('два подтверждения разом: защита включена одним, второе получает 409 и чужих сессий не отзывает', async () => {
    const id = await account(null);
    await pool.query('UPDATE users SET mfa_secret = $1 WHERE id = $2', [crypto.encryptMfaSecret(FIRST), id]);
    await pool.query('DELETE FROM user_sessions WHERE token = $1', [CURRENT_SESSION]);
    await twoSessions(id);
    // Между чтением состояния и записью соседнее подтверждение (с другого
    // устройства) уже включило защиту и отозвало остальные сессии — в том числе эту.
    state.afterRead = async () => {
      await pool.query('UPDATE users SET mfa_enabled = true WHERE id = $1', [id]);
      await pool.query('DELETE FROM user_sessions WHERE user_id = $1 AND token = $2', [id, CURRENT_SESSION]);
    };
    const res = await verifyRoute(post('/api/auth/mfa/verify', { token: totpNow(FIRST), password: ACCOUNT_PASSWORD }));
    expect(res.status).toBe(409);
    expect(await stored(id)).toEqual({ enabled: true, seed: FIRST });
    // Сессия победившего подтверждения жива: проигравшее её не тронуло.
    // Без условия «защита ещё выключена» оно отозвало бы и её — и у аккаунта
    // с включённой защитой не осталось бы ни одной живой сессии.
    expect(await sessionsOf(id)).toEqual([`other-device-${id}`]);
  });

  it('подтверждение: отзыв остальных сессий упал — защита не включена и сессии целы; повтор включает и отзывает', async () => {
    const id = await account(null);
    await pool.query('UPDATE users SET mfa_secret = $1 WHERE id = $2', [crypto.encryptMfaSecret(FIRST), id]);
    await pool.query('DELETE FROM user_sessions WHERE token = $1', [CURRENT_SESSION]);
    await twoSessions(id);
    const confirm = () => verifyRoute(post('/api/auth/mfa/verify', { token: totpNow(FIRST), password: ACCOUNT_PASSWORD }));

    const failed = await whileRevocationFails(confirm);
    expect(failed.status).toBe(500);
    // Включённая защита при живой чужой сессии — то, чего быть не должно: запись откатилась.
    expect(await stored(id)).toEqual({ enabled: false, seed: FIRST });
    expect(await sessionsOf(id)).toHaveLength(2);

    const again = await confirm();
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ success: true, sessionsRevoked: 1 });
    expect(await stored(id)).toEqual({ enabled: true, seed: FIRST });
    expect(await sessionsOf(id)).toEqual([CURRENT_SESSION]);
  });

  it('смена ключа: отзыв остальных сессий упал — ключ прежний, защита включена, сессии целы', async () => {
    const id = await account(FIRST);
    await pool.query('DELETE FROM user_sessions WHERE token = $1', [CURRENT_SESSION]);
    await twoSessions(id);
    const swap = () => enable({ secret: SECOND, password: ACCOUNT_PASSWORD, currentCode: totpNow(FIRST), newCode: totpNow(SECOND) });

    const failed = await whileRevocationFails(swap);
    expect(failed.status).toBe(500);
    expect(await stored(id)).toEqual({ enabled: true, seed: FIRST });
    expect(await sessionsOf(id)).toHaveLength(2);

    const again = await swap();
    expect(again.status).toBe(200);
    expect(await stored(id)).toEqual({ enabled: true, seed: SECOND });
    expect(await sessionsOf(id)).toEqual([CURRENT_SESSION]);
  });

  it('подтверждение без пароля и с неверным паролем — защита не включена, сессии целы', async () => {
    const id = await account(null);
    await pool.query('UPDATE users SET mfa_secret = $1 WHERE id = $2', [crypto.encryptMfaSecret(FIRST), id]);
    await pool.query('DELETE FROM user_sessions WHERE token = $1', [CURRENT_SESSION]);
    await twoSessions(id);
    expect((await verifyRoute(post('/api/auth/mfa/verify', { token: totpNow(FIRST) }))).status).toBe(403);
    expect((await verifyRoute(post('/api/auth/mfa/verify', { token: totpNow(FIRST), password: 'test-wrong-password' }))).status).toBe(403);
    expect(await stored(id)).toEqual({ enabled: false, seed: FIRST });
    expect(await sessionsOf(id)).toHaveLength(2);
  });

  it('смена ключа без пароля — ключ прежний, даже с верными кодами', async () => {
    const id = await account(FIRST);
    const res = await enable({ secret: SECOND, currentCode: totpNow(FIRST), newCode: totpNow(SECOND) });
    expect(res.status).toBe(403);
    expect(await stored(id)).toEqual({ enabled: true, seed: FIRST });
  });

  it('первая настройка: неверный пароль — в базе ничего не изменилось', async () => {
    const id = await account(null);
    expect((await enable({ secret: FIRST, password: 'test-wrong-password' })).status).toBe(403);
    expect(await stored(id)).toEqual({ enabled: false, seed: null });
  });

  it('mfa_enabled пуст (NULL) — это «не включён»: первая настройка проходит', async () => {
    const id = await account(null, null);
    expect((await enable({ secret: FIRST, password: ACCOUNT_PASSWORD })).status).toBe(200);
    expect(await stored(id)).toEqual({ enabled: false, seed: FIRST });
  });

  it('смена ключа: текущий код и код по новому — ключ сменён, защита осталась включённой, остальные сессии аккаунта отозваны, чужой аккаунт не тронут', async () => {
    // Сосед: другой аккаунт со своей сессией.
    const neighbour = await account(null);
    await pool.query(
      `INSERT INTO user_sessions (user_id, token, expires_at) VALUES ($1, $2, NOW() + interval '7 days')`,
      [neighbour, `neighbour-${neighbour}`],
    );
    const id = await account(FIRST);
    await pool.query('DELETE FROM user_sessions WHERE token = $1', [CURRENT_SESSION]);
    await twoSessions(id);
    const res = await enable({ secret: SECOND, password: ACCOUNT_PASSWORD, currentCode: totpNow(FIRST), newCode: totpNow(SECOND) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, enabled: true, sessionsRevoked: 1 });
    expect(await stored(id)).toEqual({ enabled: true, seed: SECOND });
    expect(await sessionsOf(id)).toEqual([CURRENT_SESSION]);
    // Отзыв — только по своему аккаунту.
    expect(await sessionsOf(neighbour)).toEqual([`neighbour-${neighbour}`]);
  });

  it('смена ключа с одним паролем, без кодов — в базе ничего не изменилось', async () => {
    const id = await account(FIRST);
    expect((await enable({ secret: SECOND, password: ACCOUNT_PASSWORD })).status).toBe(403);
    expect(await stored(id)).toEqual({ enabled: true, seed: FIRST });
  });

  it('две смены ключа разом по одному текущему коду — проходит одна, вторая получает отказ', async () => {
    const id = await account(FIRST);
    const code = totpNow(FIRST);
    const [a, b] = await Promise.all([
      enable({ secret: SECOND, password: ACCOUNT_PASSWORD, currentCode: code, newCode: totpNow(SECOND) }),
      enable({ secret: THIRD, password: ACCOUNT_PASSWORD, currentCode: code, newCode: totpNow(THIRD) }),
    ]);
    // Отказ второму — 409 (прочитал прежний ключ, а записать уже не смог) или
    // 403 (прочитал уже новый, и код по прежнему не подошёл): как лягут
    // запросы, решает сервер. Точный случай 409 — сценой ниже.
    expect([a.status, b.status].filter((code2) => code2 === 200)).toHaveLength(1);
    expect([403, 409]).toContain(a.status === 200 ? b.status : a.status);
    const after = await stored(id);
    expect(after.enabled).toBe(true);
    expect(after.seed).toBe(a.status === 200 ? SECOND : THIRD);
  });

  it('ключ сменили между чтением и записью — поверх чужой записи не пишем: 409', async () => {
    const id = await account(FIRST);
    state.afterRead = async () => {
      await pool.query('UPDATE users SET mfa_secret = $1 WHERE id = $2', [crypto.encryptMfaSecret(THIRD), id]);
    };
    const res = await enable({ secret: SECOND, password: ACCOUNT_PASSWORD, currentCode: totpNow(FIRST), newCode: totpNow(SECOND) });
    expect(res.status).toBe(409);
    expect(await stored(id)).toEqual({ enabled: true, seed: THIRD });
  });

  it('смена ключа: защиту сняли между чтением и записью (стирание аккаунта, запись в базе) — смена её обратно не включает: 409', async () => {
    const id = await account(FIRST);
    state.afterRead = async () => {
      await pool.query('UPDATE users SET mfa_enabled = false WHERE id = $1', [id]);
    };
    const res = await enable({ secret: SECOND, password: ACCOUNT_PASSWORD, currentCode: totpNow(FIRST), newCode: totpNow(SECOND) });
    expect(res.status).toBe(409);
    expect(await stored(id)).toEqual({ enabled: false, seed: FIRST });
  });

  it('защиту включили между чтением и записью первой настройки — поверх включённой не пишем: 409', async () => {
    const id = await account(null);
    state.afterRead = async () => {
      await pool.query('UPDATE users SET mfa_secret = $1, mfa_enabled = true WHERE id = $2', [crypto.encryptMfaSecret(THIRD), id]);
    };
    const res = await enable({ secret: SECOND, password: ACCOUNT_PASSWORD });
    expect(res.status).toBe(409);
    expect(await stored(id)).toEqual({ enabled: true, seed: THIRD });
  });

  describe('смена пароля из кабинета', () => {
    const NEW_PASSWORD = 'test-new-Pass2';
    const change = (current: string) => changePasswordRoute(post('/api/auth/change-password', {
      current_password: current, new_password: NEW_PASSWORD,
    }));
    const hashOf = async (id: string): Promise<string> =>
      (await pool.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [id])).rows[0]!.password_hash;

    it('верный пароль — новый записан, флаг «сменить пароль» снят, остальные сессии отозваны, чужой аккаунт не тронут', async () => {
      const neighbour = await account(null);
      await pool.query(
        `INSERT INTO user_sessions (user_id, token, expires_at) VALUES ($1, $2, NOW() + interval '7 days')`,
        [neighbour, `neighbour-${neighbour}`],
      );
      const id = await account(null);
      await pool.query(`UPDATE users SET preferences = '{"force_password_change": true, "lang": "ru"}'::jsonb WHERE id = $1`, [id]);
      await pool.query('DELETE FROM user_sessions WHERE token = $1', [CURRENT_SESSION]);
      await twoSessions(id);

      const res = await change(ACCOUNT_PASSWORD);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ success: true, sessionsRevoked: 1 });
      expect(await verifyPassword(NEW_PASSWORD, await hashOf(id))).toBe(true);
      const prefs = (await pool.query<{ preferences: Record<string, unknown> }>('SELECT preferences FROM users WHERE id = $1', [id])).rows[0]!.preferences;
      expect(prefs).toEqual({ lang: 'ru' });
      expect(await sessionsOf(id)).toEqual([CURRENT_SESSION]);
      expect(await sessionsOf(neighbour)).toEqual([`neighbour-${neighbour}`]);
    });

    it('настройки поменялись между чтением и записью — новые ключи целы, снят только флаг «сменить пароль»', async () => {
      const id = await account(null);
      await pool.query(`UPDATE users SET preferences = '{"force_password_change": true}'::jsonb WHERE id = $1`, [id]);
      // Пока шла сверка пароля, аккаунту добавили роль (соседний запрос, админка).
      state.afterRead = async () => {
        await pool.query(`UPDATE users SET preferences = preferences || '{"roles": ["tourist", "operator"]}'::jsonb WHERE id = $1`, [id]);
      };
      expect((await change(ACCOUNT_PASSWORD)).status).toBe(200);
      const prefs = (await pool.query<{ preferences: Record<string, unknown> }>('SELECT preferences FROM users WHERE id = $1', [id])).rows[0]!.preferences;
      expect(prefs).toEqual({ roles: ['tourist', 'operator'] });
    });

    it('настроек нет (NULL) — смена проходит, настройки становятся пустыми', async () => {
      const id = await account(null);
      await pool.query('UPDATE users SET preferences = NULL WHERE id = $1', [id]);
      expect((await change(ACCOUNT_PASSWORD)).status).toBe(200);
      const prefs = (await pool.query<{ preferences: unknown }>('SELECT preferences FROM users WHERE id = $1', [id])).rows[0]!.preferences;
      expect(prefs).toEqual({});
    });

    it('отзыв остальных сессий упал — пароль прежний, сессии целы; повтор меняет и отзывает', async () => {
      const id = await account(null);
      await pool.query('DELETE FROM user_sessions WHERE token = $1', [CURRENT_SESSION]);
      await twoSessions(id);
      const before = await hashOf(id);

      const failed = await whileRevocationFails(() => change(ACCOUNT_PASSWORD));
      expect(failed.status).toBe(500);
      // Новый пароль при живой чужой сессии — то, чего быть не должно: запись откатилась.
      expect(await hashOf(id)).toBe(before);
      expect(await sessionsOf(id)).toHaveLength(2);

      const again = await change(ACCOUNT_PASSWORD);
      expect(again.status).toBe(200);
      expect(await verifyPassword(NEW_PASSWORD, await hashOf(id))).toBe(true);
      expect(await sessionsOf(id)).toEqual([CURRENT_SESSION]);
    });

    it('неверный пароль — в базе ничего не изменилось', async () => {
      const id = await account(null);
      await pool.query('DELETE FROM user_sessions WHERE token = $1', [CURRENT_SESSION]);
      await twoSessions(id);
      const before = await hashOf(id);
      expect((await change('test-wrong-password')).status).toBe(400);
      expect(await hashOf(id)).toBe(before);
      expect(await sessionsOf(id)).toHaveLength(2);
    });
  });
});
