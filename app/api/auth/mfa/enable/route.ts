import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAuth } from '@/lib/auth';
import { query } from '@/lib/database';
import { createRateLimiter, getClientIp } from '@/lib/rate-limit';
import { decryptMfaSecret, encryptMfaSecret } from '@/lib/auth/mfa-crypto';
import { verifyTOTP } from '@/lib/auth/totp';
import { MFA_TOO_MANY_ATTEMPTS_TEXT, createMfaAttemptLimiter, isTotpSecret } from '@/lib/auth/mfa-attempts';

/**
 * POST /api/auth/mfa/enable — записать ключ второго фактора (TOTP).
 *
 * Ключ записывается выключенным: включает его /api/auth/mfa/verify, когда
 * человек введёт первый код из приложения.
 *
 * ── Смена ключа — только с текущим кодом (проверка 02.12) ──────────────────
 *
 * До этого дня роут писал новый ключ и выключал второй фактор любому
 * вошедшему. Украденной сессии хватало, чтобы снять защиту с аккаунта, а
 * затем включить её со СВОИМ ключом — и хозяин аккаунта больше не мог войти.
 * Теперь, если второй фактор уже включён, новый ключ принимается только
 * вместе с действующим кодом по прежнему ключу. Попытки ввода кода считаются
 * на аккаунт (lib/auth/mfa-attempts).
 *
 * Потерян доступ к приложению с кодами — сбросить ключ отсюда нельзя: это
 * делает администратор.
 */

const mfaEnableLimiter = createRateLimiter({ windowMs: 60_000, max: 3 });
const currentCodeAttempts = createMfaAttemptLimiter();

const MfaEnableSchema = z.object({
  secret: z.string().trim().refine(isTotpSecret, 'Ключ должен быть в base32, не короче 16 знаков'),
  /** Действующий код по прежнему ключу — обязателен, когда второй фактор уже включён. */
  currentCode: z.string().trim().regex(/^\d{6}$/, 'Код должен состоять из 6 цифр').optional(),
});

export async function POST(request: NextRequest) {
  const ip = getClientIp(request.headers);
  if (!mfaEnableLimiter.check(ip)) {
    return NextResponse.json(
      { error: 'Слишком много попыток. Попробуйте позже.' },
      { status: 429 }
    );
  }

  try {
    const auth = await verifyAuth(request);
    if (!auth.isAuthenticated || !auth.userId) {
      return NextResponse.json({ error: 'Не авторизован' }, { status: 401 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Некорректное тело запроса' }, { status: 400 });
    }
    const parsed = MfaEnableSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Некорректные данные' }, { status: 400 });
    }

    const { secret, currentCode } = parsed.data;

    // Включён ли второй фактор сейчас. Не прочиталось — ключ не меняем:
    // «не смог проверить» не равно «защиты нет» (§4.0), это уходит в 500.
    const current = await query<{ mfa_enabled: boolean | null; mfa_secret: string | null }>(
      'SELECT mfa_enabled, mfa_secret FROM users WHERE id = $1',
      [auth.userId]
    );
    const user = current.rows[0];
    if (!user) {
      return NextResponse.json({ error: 'Не авторизован' }, { status: 401 });
    }

    if (user.mfa_enabled === true) {
      if (!currentCode) {
        return NextResponse.json(
          { error: 'Двухфакторная защита уже включена. Чтобы сменить ключ, пришлите текущий код из приложения.', currentCodeRequired: true },
          { status: 403 }
        );
      }
      if (!currentCodeAttempts.check(auth.userId)) {
        return NextResponse.json({ error: MFA_TOO_MANY_ATTEMPTS_TEXT }, { status: 429 });
      }
      // Включён, а прежнего ключа в записи нет — сверить код не с чем, и это
      // не повод принять новый ключ без проверки.
      const verified = user.mfa_secret ? verifyTOTP(decryptMfaSecret(user.mfa_secret), currentCode) : false;
      if (!verified) {
        return NextResponse.json({ error: 'Неверный текущий код' }, { status: 403 });
      }
    }

    await query(
      'UPDATE users SET mfa_secret = $1, mfa_enabled = false WHERE id = $2',
      [encryptMfaSecret(secret), auth.userId]
    );

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('[mfa/enable] сбой:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Внутренняя ошибка, попробуйте позже' }, { status: 500 });
  }
}
