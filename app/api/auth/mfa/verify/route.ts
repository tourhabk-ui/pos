import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getTokenFromRequest, verifyAuth } from '@/lib/auth';
import { query, transaction } from '@/lib/database';
import { createRateLimiter, getClientIp } from '@/lib/rate-limit';
import { decryptMfaSecret } from '@/lib/auth/mfa-crypto';
import { verifyTOTP } from '@/lib/auth/totp';
import { MFA_TOO_MANY_ATTEMPTS_TEXT, mfaSessionAttempts } from '@/lib/auth/mfa-attempts';
import { proveMfaPassword } from '@/lib/auth/mfa-password';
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
 *  - перед кодом — текущий пароль (lib/auth/mfa-password): одной сессии мало.
 *    Вор сессии до сверки кода не доходит — не подбирает его и не тратит
 *    хозяину попытки подтверждения (ревью Bugbot, 02.12);
 *  - неверные коды считаются на аккаунт тем же счётчиком, что у смены ключа
 *    (lib/auth/mfa-attempts): место под попытку занимается до сверки;
 *  - включается ровно тот ключ, по которому сверен код, и только пока защита
 *    выключена: запись идёт с условием на прочитанное состояние. Два
 *    подтверждения разом — проходит одно; второе получает отказ и чужих
 *    сессий не отзывает (без условия оба отзывали сессии друг друга, и
 *    аккаунт оставался с включённой защитой и без единой живой сессии);
 *  - остальные сессии аккаунта отзываются той же транзакцией, что включает
 *    защиту (lib/auth/mfa-sessions): либо защита включена и чужих сессий нет,
 *    либо не изменилось ничего — отказ отзыва включение откатывает.
 */

const mfaVerifyLimiter = createRateLimiter({ windowMs: 60_000, max: 5 });

// Та же форма кода, что у входа (login-verify): шесть цифр TOTP.
const BodySchema = z.object({
  token: z.string().trim().regex(/^\d{6}$/, 'Код должен состоять из 6 цифр'),
  /** Текущий пароль аккаунта: одной сессии мало, чтобы подтвердить ключ. */
  password: z.string().min(1).max(200).optional(),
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
    const result = await query<{ mfa_enabled: boolean | null; mfa_secret: string | null; password_hash: string | null }>(
      'SELECT mfa_enabled, mfa_secret, password_hash FROM users WHERE id = $1',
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
    // Пароль — перед кодом: без него до сверки кода и до её счёта не дойти.
    const proof = await proveMfaPassword(userId, parsed.data.password, user.password_hash);
    if (!proof.ok) {
      return NextResponse.json({ error: proof.error, ...proof.flags }, { status: proof.status });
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

    // Включение и отзыв остальных сессий — одной транзакцией. null — запись
    // не прошла: состояние изменилось, пока шло подтверждение.
    const keepToken = getTokenFromRequest(request);
    const sessionsRevoked = await transaction(async (db) => {
      const enabled = await db.query(
        `UPDATE users SET mfa_enabled = true
          WHERE id = $1 AND mfa_secret = $2 AND mfa_enabled IS NOT TRUE`,
        [userId, user.mfa_secret]
      );
      if ((enabled.rowCount ?? 0) === 0) return null;
      return revokeOtherSessions(db, userId, keepToken);
    });
    if (sessionsRevoked === null) {
      return NextResponse.json(
        { error: 'Защита уже включена или ключ изменился, пока шло подтверждение. Проверьте состояние защиты и при необходимости повторите.' },
        { status: 409 },
      );
    }
    return NextResponse.json({ success: true, sessionsRevoked });
  } catch (err) {
    const e = err as { code?: string; message?: string };
    console.error('[mfa/verify] сбой:', e?.message ?? String(err), `SQLSTATE=${e?.code ?? 'нет'}`);
    return NextResponse.json({ error: 'Внутренняя ошибка, попробуйте позже' }, { status: 500 });
  }
}
