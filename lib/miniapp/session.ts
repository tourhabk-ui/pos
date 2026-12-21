/**
 * Сессия мини-приложения MAX / Telegram (P1a, владелец 22.12.2026 «делай»).
 *
 * Зачем: подписанная `initData` живёт 5 минут (DEFAULT_MAX_AGE_SEC), а
 * мессенджер не перевыпускает её без перезапуска. На входе `/m` валидная
 * `initData` меняется на подписанную HttpOnly-cookie `vedar_miniapp` с TTL
 * 4 часа: повторные запросы читают сессию, даже если `initData` уже протухла.
 *
 * Формат: `v1.<payload b64url>.<HMAC-SHA256 b64url>`. Подпись — ключом,
 * выведенным из JWT_SECRET с отдельной меткой назначения, поэтому токен
 * сессии сайта этим ключом не подделать и наоборот. Внутри только платформа,
 * id человека в мессенджере (нужен, чтобы найти карточку партнёра по
 * `max_owner_user_id`), id аккаунта (или null) и сроки. Ни имени, ни телефона.
 * Сам токен, `initData` и ключ в лог не пишутся.
 *
 * Cookie живёт только в памяти вкладки браузера на стороне сервера: HttpOnly,
 * Secure, SameSite=None (мини-приложение открыто во фрейме web.max.ru), Path=/.
 * Проверка — только чтение; ничего не пишется в БД.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { MiniappPlatform } from '@/lib/miniapp/init-data';

export const MINIAPP_SESSION_COOKIE = 'vedar_miniapp';
/** TTL сессии: 4 часа (требование — не меньше часа). */
export const MINIAPP_SESSION_TTL_SEC = 4 * 60 * 60;

export interface MiniappSession {
  platform: MiniappPlatform;
  /** id человека в мессенджере. */
  messengerId: number;
  /** id аккаунта сайта, если он связан; иначе null. */
  userId: string | null;
  issuedAt: number;
  expiresAt: number;
}

function keyOf(env: NodeJS.ProcessEnv): Buffer | null {
  const secret = typeof env.JWT_SECRET === 'string' ? env.JWT_SECRET.trim() : '';
  if (secret.length < 32) return null;
  return createHmac('sha256', secret).update('vedar-miniapp-session-v1').digest();
}

const b64u = (b: Buffer) => b.toString('base64url');

function sign(payload: string, key: Buffer): string {
  return b64u(createHmac('sha256', key).update(`v1.${payload}`).digest());
}

/** Подписанный токен сессии; null — ключ подписи не настроен. */
export function issueMiniappSession(
  input: { platform: MiniappPlatform; messengerId: number; userId: string | null },
  opts: { nowSec?: number; ttlSec?: number; env?: NodeJS.ProcessEnv } = {},
): { token: string; session: MiniappSession } | null {
  const key = keyOf(opts.env ?? process.env);
  if (!key) return null;
  const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const ttl = Math.max(opts.ttlSec ?? MINIAPP_SESSION_TTL_SEC, 60 * 60);
  const session: MiniappSession = { ...input, issuedAt: now, expiresAt: now + ttl };
  const payload = b64u(Buffer.from(JSON.stringify({
    p: session.platform, m: session.messengerId, u: session.userId, iat: session.issuedAt, exp: session.expiresAt,
  })));
  return { token: `v1.${payload}.${sign(payload, key)}`, session };
}

/** Проверить токен сессии: подпись, формат и срок. Иначе null. */
export function readMiniappSession(
  token: string | null | undefined,
  opts: { nowSec?: number; env?: NodeJS.ProcessEnv } = {},
): MiniappSession | null {
  if (typeof token !== 'string' || token.length === 0 || token.length > 1024) return null;
  const key = keyOf(opts.env ?? process.env);
  if (!key) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const [, payload, sig] = parts as [string, string, string];
  const expected = Buffer.from(sign(payload, key));
  const received = Buffer.from(sig);
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;
  let data: unknown;
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch (err) {
    // Подпись наша, но тело битое — такой сессии нет; причина без содержимого.
    console.error('[miniapp/session] тело сессии не разобралось:', err instanceof Error ? err.name : 'unknown');
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.p !== 'max' && d.p !== 'telegram') return null;
  if (typeof d.m !== 'number' || !Number.isSafeInteger(d.m) || d.m <= 0) return null;
  if (!(d.u === null || (typeof d.u === 'string' && /^[0-9a-f-]{36}$/i.test(d.u)))) return null;
  if (typeof d.iat !== 'number' || typeof d.exp !== 'number') return null;
  const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
  if (d.exp <= now || d.iat - now > 60) return null;
  return { platform: d.p, messengerId: d.m, userId: d.u, issuedAt: d.iat, expiresAt: d.exp };
}

/** Значение cookie из заголовка Cookie. */
export function sessionCookieFrom(headers: Headers): string | null {
  const raw = headers.get('cookie');
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === MINIAPP_SESSION_COOKIE) return part.slice(i + 1).trim() || null;
  }
  return null;
}

export function sessionClearCookie(): string {
  return MINIAPP_SESSION_COOKIE + '=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None';
}

export function sessionSetCookie(token: string, ttlSec = MINIAPP_SESSION_TTL_SEC): string {
  return `${MINIAPP_SESSION_COOKIE}=${token}; Path=/; Max-Age=${ttlSec}; HttpOnly; Secure; SameSite=None`;
}
