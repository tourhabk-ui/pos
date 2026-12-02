import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getTokenFromRequest, verifyAuth } from '@/lib/auth';
import { query } from '@/lib/database';
import { createRateLimiter, getClientIp } from '@/lib/rate-limit';
import { decryptMfaSecret } from '@/lib/auth/mfa-crypto';
import { verifyTOTP } from '@/lib/auth/totp';
import { MFA_TOO_MANY_ATTEMPTS_TEXT, mfaSessionAttempts } from '@/lib/auth/mfa-attempts';
import { revokeOtherSessions } from '@/lib/auth/mfa-sessions';

/**
 * POST /api/auth/mfa/verify — подтвердить первую настройку второго фактора:
 * первый код из приложения включает записанный ключ.
 *
 * ── Не оракул для подбора (ревью безопасности 02.12) ───────────────────────
 *
 * До этого дня роут сверял код по записанному ключу и у аккаунта с УЖЕ
 * включённой защитой, отвечая «верно» или «неверно», а попытки считал только
 * на адрес. Украденная сессия подбирала здесь действующий код и предъявляла
 * его в смене ключа. Теперь:
 *  - защита уже включена — отказ без сверки кода: подтверждать нечего;
 *  - неверные коды считаются на аккаунт тем же счётчиком, что у смены ключа
 *    (lib/auth/mfa-attempts): место под попытку занимается до сверки;
 *  - включается ровно тот ключ, по которому сверен код: запись идёт с
 *    условием на прочитанное состояние;
 *  - после включения остальные сессии аккаунта отзываются
 *    (lib/auth/mfa-sessions).
 */

const mfaVerifyLimiter = createRateLimiter({ windowMs: 60_000, max: 5 });

// Та же форма кода, что у входа (login-verify): шесть цифр TOTP.
const BodySchema = z.object({
  token: z.string().trim().regex(/^\d{6}$/, 'Код должен состоять из 6 цифр'),
});

export async function POST(request: NextRequest) {
  const ip = getClientIp(request.headers);
  if (!mfaVerifyLimiter.check(ip)) {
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
    const userId = auth.userId;

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json({ error: 'Некорректное тело запроса' }, { status: 400 });
    }
    const parsed = BodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Некорректный код' },
        { status: 400 }
      );
    }
    const mfaToken = parsed.data.token;

    // Получаем сохранённый MFA secret из БД
    const result = await query<{ mfa_enabled: boolean | null; mfa_secret: string | null }>(
      'SELECT mfa_enabled, mfa_secret FROM users WHERE id = $1',
      [userId]
    );

    const user = result.rows[0];
    if (!user?.mfa_secret) {
      return NextResponse.json({ error: 'Двухфакторная защита не настроена' }, { status: 400 });
    }
    // Уже включена — код не сверяется вовсе: ответ «верно/неверно» здесь
    // был бы подсказкой подбирающему.
    if (user.mfa_enabled === true) {
      return NextResponse.json({ error: 'Двухфакторная защита уже включена' }, { status: 409 });
    }
    const attempt = mfaSessionAttempts.begin(userId);
    if (!attempt) {
      return NextResponse.json({ error: MFA_TOO_MANY_ATTEMPTS_TEXT }, { status: 429 });
    }

    let verified: boolean;
    try {
      verified = verifyTOTP(decryptMfaSecret(user.mfa_secret), mfaToken);
    } catch (err) {
      // Ключ не расшифровался — сверки не было, попытка не считается.
      attempt.release();
      throw err;
    }
    if (!verified) {
      // Место остаётся занятым: это и есть неверная попытка.
      return NextResponse.json({ success: false, error: 'Неверный код' }, { status: 400 });
    }
    attempt.right();

    const enabled = await query(
      `UPDATE users SET mfa_enabled = true
        WHERE id = $1 AND mfa_secret = $2`,
      [userId, user.mfa_secret]
    );
    if ((enabled.rowCount ?? 0) === 0) {
      return NextResponse.json({ error: 'Ключ изменился, пока шло подтверждение. Повторите.' }, { status: 409 });
    }
    const sessionsRevoked = await revokeOtherSessions(userId, getTokenFromRequest(request));
    return NextResponse.json({ success: true, sessionsRevoked });
  } catch (err) {
    console.error('[mfa/verify] сбой:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Внутренняя ошибка, попробуйте позже' }, { status: 500 });
  }
}
