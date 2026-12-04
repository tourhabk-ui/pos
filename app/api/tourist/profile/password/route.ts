import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth/middleware';
import { passwordSchema } from '@/lib/auth/password';
import { getTokenFromRequest } from '@/lib/auth';
import { createRateLimiter, getClientIp } from '@/lib/rate-limit';
import { changeSessionPassword } from '@/lib/auth/password-change';
import { redactPII } from '@/lib/security/pii-redact';

const ChangePasswordSchema = z.object({
  currentPassword: z
    .string({ message: 'Текущий пароль обязателен' })
    .min(1, 'Текущий пароль не может быть пустым')
    .max(200, 'Пароль длиннее 200 символов'),
  newPassword: passwordSchema,
});

const passwordLimiter = createRateLimiter({ windowMs: 60_000, max: 5 });

/** Метка «тело не JSON»: `null` в теле — тоже JSON, его судит схема. */
const NOT_JSON = Symbol('not-json');

export const dynamic = 'force-dynamic';

/**
 * PATCH /api/tourist/profile/password — смена пароля в профиле туриста.
 * Тело: { currentPassword, newPassword }.
 *
 * Правило смены — одно с баннером оператора (lib/auth/password-change): счёт
 * неверных паролей на аккаунт, отзыв остальных сессий одной транзакцией с
 * новым паролем, прямой отказ аккаунту без пароля.
 *
 * Сторож: tests/unit/password-change-doors.test.ts.
 */
export async function PATCH(request: NextRequest) {
  if (!passwordLimiter.check(getClientIp(request.headers))) {
    return NextResponse.json(
      { success: false, error: 'Слишком много попыток смены пароля. Попробуйте позже.' },
      { status: 429 },
    );
  }

  const auth = await requireAuth(request);
  if (auth instanceof NextResponse) return auth;

  const body: unknown = await request.json().catch(() => NOT_JSON);
  if (body === NOT_JSON) {
    return NextResponse.json({ success: false, error: 'Некорректный формат запроса' }, { status: 400 });
  }
  const parsed = ChangePasswordSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message || 'Некорректные данные' },
      { status: 400 },
    );
  }

  try {
    const outcome = await changeSessionPassword(
      auth.userId,
      getTokenFromRequest(request),
      parsed.data.currentPassword,
      parsed.data.newPassword,
    );
    if (!outcome.ok) {
      return NextResponse.json({ success: false, error: outcome.error }, { status: outcome.status });
    }
    return NextResponse.json({
      success: true,
      message: 'Пароль успешно изменён',
      sessionsRevoked: outcome.sessionsRevoked,
    });
  } catch (error) {
    // Код отказа базы (SQLSTATE) — в лог; текст — через маску ПД.
    const sqlstate = typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code) : 'нет';
    console.error('[tourist/profile/password] смена пароля не выполнена', {
      sqlstate,
      message: redactPII(error instanceof Error ? error.message : String(error)),
    });
    return NextResponse.json({ success: false, error: 'Не удалось сменить пароль. Попробуйте ещё раз.' }, { status: 500 });
  }
}
