/**
 * Текущий пароль у дверей вошедшего — одна сверка и один счёт неверных паролей.
 *
 * Пароль спрашивают двери, где одной сессии мало: настройка второго фактора
 * (lib/auth/mfa-password) и смена пароля (/api/auth/change-password,
 * /api/tourist/profile/password). До 02.12 смена пароля неверные пароли не
 * считала вовсе (одна дверь) или считала только на адрес (другая): вор
 * сессии подбирал там пароль, а с паролем проходил и двери второго фактора.
 * Теперь счёт один на все эти двери и на аккаунт — mfaPasswordAttempts в
 * lib/auth/mfa-attempts: пять неверных за четверть часа, с любых адресов и в
 * любой из дверей вместе.
 *
 * Место под попытку занимается до сверки (она идёт с ожиданием, и залп
 * одновременных запросов иначе прошёл бы счёт целиком). Сбой сверки место
 * возвращает и бросается дальше: «не смог проверить» не равно «неверный».
 *
 * Сторожа: tests/unit/mfa-second-factor-guards.test.ts,
 * tests/unit/password-change-doors.test.ts.
 */
import { verifyPassword } from '@/lib/auth/password';
import { mfaPasswordAttempts } from '@/lib/auth/mfa-attempts';

/**
 * Исходы сверки: верный; не прислан; у аккаунта пароля нет; неверный;
 * попытки исчерпаны. Пароля нет — попытка не тратится: сверять не с чем.
 */
export type SessionPasswordCheck = 'ok' | 'not_sent' | 'no_password' | 'wrong' | 'locked';

export async function checkSessionPassword(
  accountId: string,
  password: string | undefined,
  passwordHash: string | null,
): Promise<SessionPasswordCheck> {
  if (!password) return 'not_sent';
  if (!passwordHash) return 'no_password';
  const attempt = mfaPasswordAttempts.begin(accountId);
  if (!attempt) return 'locked';
  let matches: boolean;
  try {
    matches = await verifyPassword(password, passwordHash);
  } catch (err) {
    // Сверка не состоялась — попытка не считается.
    attempt.release();
    throw err;
  }
  if (!matches) {
    // Место остаётся занятым: это и есть неверная попытка.
    return 'wrong';
  }
  attempt.right();
  return 'ok';
}
