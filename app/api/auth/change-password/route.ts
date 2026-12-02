import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { passwordSchema } from '@/lib/auth/password';
import { requireAuth } from '@/lib/auth/middleware';
import { getTokenFromRequest } from '@/lib/auth';
import { createRateLimiter, getClientIp } from '@/lib/rate-limit';
import { changeSessionPassword } from '@/lib/auth/password-change';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

/**
 * POST /api/auth/change-password — смена пароля вошедшим (баннер «смените
 * пароль» у оператора, components/operator/ForcePasswordChangeBanner).
 * Тело: { current_password, new_password }.
 *
 * Правило смены — одно с профилем туриста (lib/auth/password-change): счёт
 * неверных паролей на аккаунт, отзыв остальных сессий одной транзакцией с
 * новым паролем, прямой отказ аккаунту без пароля.
 *
 * Сторож: tests/unit/password-change-doors.test.ts.
 */

const Schema = z.object({
  current_password: z.string().min(1, 'Текущий пароль обязателен').max(200, 'Пароль длиннее 200 символов'),
  new_password: passwordSchema,
});

const limiter = createRateLimiter({ windowMs: 60_000, max: 5 });

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!limiter.check(getClientIp(req.headers))) {
    return NextResponse.json({ success: false, error: 'Слишком много попыток. Попробуйте позже.' }, { status: 429 });
  }
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Некорректное тело запроса' }, { status: 400 });
  }
  const parsed = Schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Некорректные данные' },
      { status: 400 },
    );
  }

  try {
    const outcome = await changeSessionPassword(
      auth.userId,
      getTokenFromRequest(req),
      parsed.data.current_password,
      parsed.data.new_password,
    );
    if (!outcome.ok) {
      return NextResponse.json({ success: false, error: outcome.error }, { status: outcome.status });
    }
    return NextResponse.json({ success: true, sessionsRevoked: outcome.sessionsRevoked });
  } catch (err) {
    logSwallowedFailure('auth/change-password', 'смена пароля', err);
    return NextResponse.json({ success: false, error: 'Не удалось сменить пароль. Попробуйте ещё раз.' }, { status: 500 });
  }
}
