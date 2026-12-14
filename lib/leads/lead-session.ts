/**
 * Дверь заявки на сервере: без входа — 401 (lib/leads/login-gate, слово
 * владельца 14.12). Проверка идёт до разбора тела, поэтому анонимный вызов
 * ничего не записывает.
 *
 * Вошёл через MAX или Telegram (к аккаунту привязан мессенджер) — контакт уже
 * подтверждён мессенджером: заявка записывается подтверждённой (1551), второй
 * раз код в боте не просим.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { pool } from '@/lib/db-pool';
import { getUserFromRequest, type JWTPayload } from '@/lib/auth/jwt';
import { LEAD_LOGIN_REQUIRED_CODE, LEAD_LOGIN_TEXT } from '@/lib/leads/login-gate';
import type { LeadVerifyChannel } from '@/lib/leads/contact-verify';

export interface LeadSession {
  user: JWTPayload;
  /** Мессенджер аккаунта: им контакт подтверждён. null — вход по почте. */
  messenger: LeadVerifyChannel | null;
}

/** 401 «нужен вход» — одно тело у всех дверей. */
export function leadLoginRequiredResponse(): NextResponse {
  return NextResponse.json(
    { success: false, created: false, error: LEAD_LOGIN_TEXT, code: LEAD_LOGIN_REQUIRED_CODE, login: '/auth/login' },
    { status: 401 },
  );
}

/** Мессенджер аккаунта; база не ответила — null (тогда подтверждение кодом, как было). */
export async function accountMessenger(userId: string): Promise<LeadVerifyChannel | null> {
  try {
    const { rows } = await pool.query<{ mx: boolean; tg: boolean }>(
      `SELECT max_user_id IS NOT NULL AS mx, telegram_id IS NOT NULL AS tg FROM users WHERE id::text = $1 LIMIT 1`,
      [userId],
    );
    const r = rows[0];
    if (!r) return null;
    return r.mx ? 'max' : r.tg ? 'telegram' : null;
  } catch (err) {
    console.error('[leads/session] мессенджер аккаунта не прочитан:', err instanceof Error ? err.message : err);
    return null;
  }
}

/** Вход для двери заявки: сессия или готовый ответ 401. */
export async function requireLeadSession(req: NextRequest, opts: { messenger?: boolean } = {}): Promise<LeadSession | NextResponse> {
  const user = await getUserFromRequest(req);
  if (!user?.userId) return leadLoginRequiredResponse();
  const messenger = opts.messenger ? await accountMessenger(String(user.userId)) : null;
  return { user, messenger };
}
