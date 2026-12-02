import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getTokenFromRequest, verifyAuth } from '@/lib/auth';
import { query } from '@/lib/database';
import { createRateLimiter, getClientIp } from '@/lib/rate-limit';
import { decryptMfaSecret, encryptMfaSecret } from '@/lib/auth/mfa-crypto';
import { verifyTOTP } from '@/lib/auth/totp';
import { verifyPassword } from '@/lib/auth/password';
import {
  MFA_TOO_MANY_ATTEMPTS_TEXT, createMfaAttemptCounter, isTotpSecret, mfaCodeAttempts, normalizeTotpSecret,
} from '@/lib/auth/mfa-attempts';
import { revokeOtherSessions } from '@/lib/auth/mfa-sessions';

/**
 * POST /api/auth/mfa/enable — записать ключ второго фактора (TOTP).
 *
 * ── Что было (проверка пишущих маршрутов 02.12) ────────────────────────────
 *
 * Роут писал новый ключ и ВЫКЛЮЧАЛ второй фактор любому вошедшему. Украденной
 * сессии хватало, чтобы снять защиту с аккаунта, а затем включить её со своим
 * ключом — и хозяин больше не мог войти.
 *
 * ── Что теперь ─────────────────────────────────────────────────────────────
 *
 * Два случая, и ни в одном защита не выключается.
 *
 *  1. Второй фактор ещё не включён — первая настройка. Нужен текущий пароль
 *     (как при смене пароля): одной сессии мало, чтобы запереть аккаунт
 *     чужим ключом. Ключ записывается выключенным; включает его
 *     /api/auth/mfa/verify, когда человек введёт первый код из приложения.
 *  2. Второй фактор включён — смена ключа одним действием: действующий код по
 *     ПРЕЖНЕМУ ключу и первый код по НОВОМУ в одном запросе. Новый ключ
 *     записывается сразу включённым. Между «прежний снят» и «новый
 *     подтверждён» нет ни минуты: такое окно позволяло войти по одному
 *     паролю и перехватить ключ (находка читателя диффа, 02.12).
 *
 * Запись идёт с условием на то состояние, которое было прочитано: если оно
 * изменилось, пока шёл запрос, — отказ, а не запись поверх.
 *
 * Неверные пароль и код считаются на аккаунт (lib/auth/mfa-attempts); счёт
 * кода — общий со входом и подтверждением, чтобы перебор не шёл через
 * соседнюю дверь. После смены ключа остальные сессии аккаунта отзываются
 * (lib/auth/mfa-sessions).
 * Потерян доступ к приложению с кодами — сбросить ключ отсюда нельзя: это
 * делает администратор.
 */

const mfaEnableLimiter = createRateLimiter({ windowMs: 60_000, max: 3 });
/** Неверные пароли первой настройки. Код считается общим счётчиком mfaCodeAttempts. */
const passwordAttempts = createMfaAttemptCounter();

const Code = z.string().trim().regex(/^\d{6}$/, 'Код должен состоять из 6 цифр');

const MfaEnableSchema = z.object({
  secret: z.string().refine(isTotpSecret, 'Ключ должен быть в base32, не короче 16 знаков').transform(normalizeTotpSecret),
  /** Первая настройка: текущий пароль аккаунта. */
  password: z.string().min(1).max(200).optional(),
  /** Смена ключа: действующий код по прежнему ключу. */
  currentCode: Code.optional(),
  /** Смена ключа: первый код по новому ключу. */
  newCode: Code.optional(),
});

function refuse(status: number, error: string, extra: Record<string, boolean> = {}) {
  return NextResponse.json({ error, ...extra }, { status });
}

export async function POST(request: NextRequest) {
  const ip = getClientIp(request.headers);
  if (!mfaEnableLimiter.check(ip)) {
    return refuse(429, 'Слишком много попыток. Попробуйте позже.');
  }

  try {
    const auth = await verifyAuth(request);
    if (!auth.isAuthenticated || !auth.userId) {
      return refuse(401, 'Не авторизован');
    }
    const userId = auth.userId;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return refuse(400, 'Некорректное тело запроса');
    }
    const parsed = MfaEnableSchema.safeParse(body);
    if (!parsed.success) {
      return refuse(400, parsed.error.issues[0]?.message || 'Некорректные данные');
    }
    const { secret, password, currentCode, newCode } = parsed.data;

    // Что записано сейчас. Не прочиталось — ключ не меняем: «не смог
    // проверить» не равно «защиты нет» (§4.0), это уходит в 500.
    const current = await query<{ mfa_enabled: boolean | null; mfa_secret: string | null; password_hash: string | null }>(
      'SELECT mfa_enabled, mfa_secret, password_hash FROM users WHERE id = $1',
      [userId]
    );
    const user = current.rows[0];
    if (!user) {
      return refuse(401, 'Не авторизован');
    }

    if (user.mfa_enabled === true) {
      // ── Смена ключа: прежний код и первый код по новому — одним действием.
      if (!currentCode || !newCode) {
        return refuse(
          403,
          'Двухфакторная защита уже включена. Чтобы сменить ключ, пришлите текущий код и первый код по новому ключу — защита при смене не выключается.',
          { currentCodeRequired: true, newCodeRequired: true },
        );
      }
      if (mfaCodeAttempts.blocked(userId)) {
        return refuse(429, MFA_TOO_MANY_ATTEMPTS_TEXT);
      }
      // Включён, а прежнего ключа в записи нет — сверить код не с чем, и это
      // не повод принять новый ключ без проверки.
      const oldOk = user.mfa_secret ? verifyTOTP(decryptMfaSecret(user.mfa_secret), currentCode) : false;
      if (!oldOk) {
        mfaCodeAttempts.fail(userId);
        return refuse(403, 'Неверный текущий код');
      }
      if (!verifyTOTP(secret, newCode)) {
        // Не подбор чужого: новый ключ человек прислал сам. В счёт не идёт.
        return refuse(400, 'Код по новому ключу не подошёл. Проверьте, что приложение показывает код именно этого ключа.');
      }
      const replaced = await query(
        `UPDATE users SET mfa_secret = $1, mfa_enabled = true
          WHERE id = $2 AND mfa_enabled = true AND mfa_secret = $3`,
        [encryptMfaSecret(secret), userId, user.mfa_secret]
      );
      if ((replaced.rowCount ?? 0) === 0) {
        return refuse(409, 'Ключ изменился, пока шла смена. Повторите с текущим кодом.');
      }
      mfaCodeAttempts.clear(userId);
      const sessionsRevoked = await revokeOtherSessions(userId, getTokenFromRequest(request));
      return NextResponse.json({ success: true, enabled: true, sessionsRevoked });
    }

    // ── Первая настройка: нужен пароль, одной сессии мало.
    if (!password) {
      return refuse(403, 'Чтобы настроить двухфакторную защиту, пришлите текущий пароль.', { passwordRequired: true });
    }
    if (passwordAttempts.blocked(userId)) {
      return refuse(429, MFA_TOO_MANY_ATTEMPTS_TEXT);
    }
    const passwordOk = user.password_hash ? await verifyPassword(password, user.password_hash) : false;
    if (!passwordOk) {
      passwordAttempts.fail(userId);
      return refuse(403, 'Неверный пароль');
    }
    const stored = await query(
      `UPDATE users SET mfa_secret = $1, mfa_enabled = false
        WHERE id = $2 AND mfa_enabled IS NOT TRUE`,
      [encryptMfaSecret(secret), userId]
    );
    if ((stored.rowCount ?? 0) === 0) {
      // Защиту включили, пока шёл этот запрос: поверх включённой не пишем.
      return refuse(409, 'Двухфакторная защита уже включена. Чтобы сменить ключ, пришлите текущий код и первый код по новому ключу.', {
        currentCodeRequired: true, newCodeRequired: true,
      });
    }
    passwordAttempts.clear(userId);
    return NextResponse.json({ success: true, enabled: false });
  } catch (err) {
    console.error('[mfa/enable] сбой:', err instanceof Error ? err.message : err);
    return refuse(500, 'Внутренняя ошибка, попробуйте позже');
  }
}
