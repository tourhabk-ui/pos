/**
 * Остальные сессии аккаунта после включения второго фактора и смены ключа.
 *
 * Сессия, выданная до включения второго фактора, кода не спрашивала и живёт
 * до семи дней. Если её украли раньше, включённая защита её не касается:
 * вор остаётся вошедшим. Поэтому в момент, когда защита включается или ключ
 * меняется, все сессии аккаунта, кроме текущей, отзываются — так же, как при
 * сбросе пароля (lib/auth/password-reset) отзываются все.
 *
 * Отказ отзыва не отменяет уже сделанного (ключ записан) и не выдаётся за
 * успех: возвращается null, причина — в логе (§4.0).
 *
 * Сторожа: tests/unit/mfa-second-factor-guards.test.ts,
 * tests/integration/mfa-key-replace.pg.test.ts.
 */
import { query } from '@/lib/database';

/** Сколько сессий отозвано; null — отозвать не удалось. */
export async function revokeOtherSessions(userId: string, keepToken: string | null): Promise<number | null> {
  try {
    const revoked = await query(
      `DELETE FROM user_sessions
        WHERE user_id = $1::uuid AND ($2::text IS NULL OR token <> $2::text)`,
      [userId, keepToken]
    );
    return revoked.rowCount ?? 0;
  } catch (err) {
    const e = err as { code?: string; message?: string };
    console.error('[mfa] остальные сессии не отозваны:', e?.message ?? String(err), `SQLSTATE=${e?.code ?? 'нет'}`);
    return null;
  }
}
