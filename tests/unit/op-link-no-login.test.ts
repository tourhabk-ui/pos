/**
 * Пересланная ссылка op_ не даёт входа в кабинет и не заводит партнёрский
 * аккаунт (аудит входа 04.12, пункт 1; CHAT_MINIAPPS_PLAN §6.2 п. 5).
 *
 * Ссылка op_ — многоразовая 72 часа и пересылается «любым способом»: «Старт» по
 * ней пишет в partners чат и id открывшего (max_owner_user_id /
 * telegram_owner_user_id / *_chat_id). С 03.11 (миграция 1386) вход через MAX и
 * Telegram по этим колонкам находил кабинет и переносил id на аккаунт
 * владельца — так кабинет получал тот, кому ссылку переслали. Теперь вход
 * ищет только users.max_user_id / users.telegram_id (их пишет сам владелец из
 * вошедшей сессии: /start link_, либо администратор кнопкой «Вход через MAX /
 * Telegram»).
 *
 * Сторожа:
 *  1. вызовом роутов входа, против подставной базы, где чужой id записан только
 *     в partners: ни одного запроса в partners / operator_members / функции
 *     vedar_messenger_owner, ни UPDATE users, токен — туриста;
 *  2. владелец с записанным users.*_id входит в свой кабинет (роль оператора);
 *  3. чтением исходников: ни один вход не импортирует lib/auth/messenger-link, а
 *     linkMessengerLoginToPartner нигде в приложении не вызывается.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash, createHmac } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { NextRequest } from 'next/server';

const OWNER_ID = 910_001;
const STRANGER_ID = 910_002;
const OPERATOR_UUID = '11111111-1111-4111-8111-111111111111';
const TOURIST_UUID = '22222222-2222-4222-8222-222222222222';

interface Call { sql: string; params: unknown[] }
const calls: Call[] = [];

/** Подставная база: users с одним владельцем; partners записан на чужого. */
function fakeQuery(sql: string, params: unknown[] = []): Promise<{ rows: unknown[]; rowCount: number }> {
  calls.push({ sql, params });
  const id = Number(params[0] ?? params[2]);
  if (/FROM users WHERE (max_user_id|telegram_id) = \$1/.test(sql)) {
    return Promise.resolve(id === OWNER_ID
      ? { rows: [{ id: OPERATOR_UUID, email: 'owner@example.test', name: 'Владелец', role: 'operator' }], rowCount: 1 }
      : { rows: [], rowCount: 0 });
  }
  // Как отвечала бы база прода, пока вход ходил за владельцем по чату карточки:
  // чужой id записан в partners у карточки с аккаунтом — владелец «найден».
  if (/vedar_messenger_owner/.test(sql)) return Promise.resolve({ rows: [{ owner: OPERATOR_UUID }], rowCount: 1 });
  if (/SELECT EXISTS/.test(sql)) return Promise.resolve({ rows: [{ ok: false }], rowCount: 1 });
  if (/UPDATE users SET (max_user_id|telegram_id) = \$2/.test(sql)) {
    return Promise.resolve({ rows: [{ id: OPERATOR_UUID, email: 'owner@example.test', name: 'Владелец', role: 'operator' }], rowCount: 1 });
  }
  if (/INSERT INTO users/.test(sql)) {
    return Promise.resolve({ rows: [{ id: TOURIST_UUID, email: String(params[0]), name: String(params[1]), role: 'tourist' }], rowCount: 1 });
  }
  return Promise.resolve({ rows: [], rowCount: 0 });
}

vi.mock('@/lib/database', () => ({
  query: (sql: string, params?: unknown[]) => fakeQuery(sql, params),
  pool: { connect: vi.fn(() => { throw new Error('транзакция входа не нужна'); }) },
}));
const createToken = vi.fn(async (p: { userId: string; role: string }) => `jwt-${p.role}`);
vi.mock('@/lib/auth/jwt', () => ({ createToken: (p: { userId: string; email: string; role: string }) => createToken(p) }));
vi.mock('@/lib/telegram/welcome', () => ({ sendWelcomeMessage: vi.fn() }));
vi.mock('@/lib/auth/max-login', () => ({
  getMaxLoginSession: vi.fn(async () => ({ status: 'authenticated', expired: false })),
  consumeMaxLoginSession: vi.fn(),
}));

/** Всё, что значит «искать владельца по чату карточки» или «заводить кабинет». */
const FORBIDDEN_SQL = /vedar_messenger_owner|vedar_messenger_placeholder_empty|operator_members|FROM partners|UPDATE partners|UPDATE users|INSERT INTO partners|DELETE FROM user_sessions/;

beforeEach(() => {
  calls.length = 0;
  createToken.mockClear();
  vi.resetModules();
});

async function maxLogin(maxUserId: number) {
  const login = await import('@/lib/auth/max-login');
  vi.mocked(login.getMaxLoginSession).mockResolvedValue({ status: 'authenticated', expired: false, max_user_id: String(maxUserId) } as never);
  vi.mocked(login.consumeMaxLoginSession).mockResolvedValue({ maxUserId, name: 'Гость', username: null } as never);
  const { GET } = await import('@/app/api/auth/max/status/route');
  // Чужой id — новый аккаунт: ему нужна галочка согласия (07.12), иначе туриста нет вовсе.
  const res = await GET(new NextRequest(`https://vedarai.ru/api/auth/max/status?nonce=${'n'.repeat(24)}&pd_consent=1`));
  return { res, body: await res.json() };
}

const BOT_TOKEN = 'test-bot-token-for-op-link-guard';
function telegramBody(id: number) {
  const fields: Record<string, string | number> = { id, first_name: 'Гость', auth_date: Math.floor(Date.now() / 1000) };
  const check = Object.entries(fields).map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const key = createHash('sha256').update(BOT_TOKEN).digest();
  return { ...fields, hash: createHmac('sha256', key).update(check).digest('hex') };
}
async function telegramLogin(id: number) {
  process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
  const { POST } = await import('@/app/api/auth/telegram/route');
  const res = await POST(new NextRequest('https://vedarai.ru/api/auth/telegram', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.${Math.floor(id / 256) % 250}.${id % 250}` },
    body: JSON.stringify({ ...telegramBody(id), pd_consent: true }),
  }));
  return { res, body: await res.json() };
}

describe('пересланная op_ + чужой MAX id → кабинета нет', () => {
  it('чужой id, записанный только в partners: токен туриста, partners не читается и не пишется', async () => {
    const { body } = await maxLogin(STRANGER_ID);
    expect(body.status).toBe('authenticated');
    expect(body.data.role).toBe('tourist');
    expect(createToken).toHaveBeenCalledWith(expect.objectContaining({ role: 'tourist', userId: TOURIST_UUID }));
    expect(calls.filter((c) => FORBIDDEN_SQL.test(c.sql)).map((c) => c.sql.slice(0, 60))).toEqual([]);
  });

  it('владелец с записанным users.max_user_id входит в свой кабинет', async () => {
    const { body } = await maxLogin(OWNER_ID);
    expect(body.data).toMatchObject({ id: OPERATOR_UUID, role: 'operator' });
    expect(createToken).toHaveBeenCalledWith(expect.objectContaining({ role: 'operator', userId: OPERATOR_UUID }));
    expect(calls.some((c) => /INSERT INTO users/.test(c.sql))).toBe(false);
  });
});

describe('пересланная op_ + чужой Telegram id → кабинета нет', () => {
  it('чужой id, записанный только в partners: токен туриста, partners не читается и не пишется', async () => {
    const { body } = await telegramLogin(STRANGER_ID);
    expect(body.success).toBe(true);
    expect(body.data.role).toBe('tourist');
    expect(createToken).toHaveBeenCalledWith(expect.objectContaining({ role: 'tourist', userId: TOURIST_UUID }));
    expect(calls.filter((c) => FORBIDDEN_SQL.test(c.sql)).map((c) => c.sql.slice(0, 60))).toEqual([]);
  });

  it('владелец с записанным users.telegram_id (после /start link_) входит в свой кабинет', async () => {
    const { body } = await telegramLogin(OWNER_ID);
    expect(body.data).toMatchObject({ id: OPERATOR_UUID, role: 'operator' });
    expect(createToken).toHaveBeenCalledWith(expect.objectContaining({ role: 'operator', userId: OPERATOR_UUID }));
    expect(calls.some((c) => /INSERT INTO users/.test(c.sql))).toBe(false);
  });
});

describe('сторож исходников: вход не ходит за владельцем по чату карточки', () => {
  const root = process.cwd();
  function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full, out);
      else if (/\.(ts|tsx)$/.test(name)) out.push(full);
    }
    return out;
  }

  it('ни один файл app/api/auth не импортирует lib/auth/messenger-link', () => {
    const offenders = walk(join(root, 'app/api/auth'))
      .filter((f) => /from\s+['"]@\/lib\/auth\/messenger-link['"]|linkMessengerLoginToPartner\s*\(|vedar_messenger_owner\s*\(/.test(readFileSync(f, 'utf-8')))
      .map((f) => relative(root, f));
    expect(offenders, 'вход снова ищет кабинет по чату карточки (op_ пересылается)').toEqual([]);
  });

  it('владельца карточки по чату не ищет никто: мини-приложение обошло прежний сторож, он смотрел только app/api/auth', () => {
    // #4457: lib/miniapp звал функцию сам и открывал весь аккаунт партнёра.
    const offenders = [...walk(join(root, 'app')), ...walk(join(root, 'lib'))]
      .filter((f) => relative(root, f) !== 'lib/auth/messenger-link.ts')
      .filter((f) => /vedar_messenger_owner\s*\(/.test(readFileSync(f, 'utf-8')))
      .map((f) => relative(root, f));
    expect(offenders).toEqual([]);
  });

  it('linkMessengerLoginToPartner нигде в приложении не вызывается', () => {
    const files = [...walk(join(root, 'app')), ...walk(join(root, 'lib')), ...walk(join(root, 'components')), ...walk(join(root, 'contexts'))];
    const callers = files
      .filter((f) => relative(root, f) !== 'lib/auth/messenger-link.ts')
      .filter((f) => /linkMessengerLoginToPartner|from '@\/lib\/auth\/messenger-link'/.test(readFileSync(f, 'utf-8')))
      .map((f) => relative(root, f));
    expect(callers).toEqual([]);
  });
});
