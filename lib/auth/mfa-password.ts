/**
 * Пароль перед любым действием со вторым фактором.
 *
 * Сессии мало: записать ключ, сменить его и подтвердить первую настройку
 * может только тот, кто знает пароль. Так вор сессии не доходит до сверки
 * кода ни в одной из дверей вошедшего — ни подбирать действующий код в смене
 * ключа, ни тратить хозяину попытки подтверждения (ревью Bugbot, 02.12).
 *
 * Неверные пароли считаются на аккаунт (lib/auth/mfa-attempts): место под
 * попытку занимается до сверки — она идёт с ожиданием, и залп одновременных
 * запросов иначе прошёл бы счёт целиком. Сбой сверки место возвращает.
 *
 * Сторож: tests/unit/mfa-second-factor-guards.test.ts.
 */
import { verifyPassword } from '@/lib/auth/password';
import { MFA_TOO_MANY_ATTEMPTS_TEXT, mfaPasswordAttempts } from '@/lib/auth/mfa-attempts';

export const MFA_PASSWORD_REQUIRED_TEXT =
  'Чтобы настроить или изменить двухфакторную защиту, пришлите текущий пароль: одной сессии для этого мало.';
export const MFA_PASSWORD_MISSING_TEXT =
  'У аккаунта нет пароля, а двухфакторная защита настраивается и меняется только с паролем: её код спрашивают при входе по паролю.';

export type MfaPasswordProof =
  | { ok: true }
  | { ok: false; status: 403 | 429; error: string; flags: Record<string, boolean> };

/**
 * Сверить пароль аккаунта. Исходы: верный — `ok`; не прислан, у аккаунта его
 * нет, неверный или попытки исчерпаны — отказ со своим кодом и словами.
 * Бросает, только если сама сверка упала: попытка при этом не считается.
 */
export async function proveMfaPassword(
  accountId: string,
  password: string | undefined,
  passwordHash: string | null,
): Promise<MfaPasswordProof> {
  if (!password) {
    return { ok: false, status: 403, error: MFA_PASSWORD_REQUIRED_TEXT, flags: { passwordRequired: true } };
  }
  if (!passwordHash) {
    // Пароля у аккаунта нет — «неверный пароль» было бы неправдой, а
    // попытки тратить не на что.
    return { ok: false, status: 403, error: MFA_PASSWORD_MISSING_TEXT, flags: { passwordMissing: true } };
  }
  const attempt = mfaPasswordAttempts.begin(accountId);
  if (!attempt) {
    return { ok: false, status: 429, error: MFA_TOO_MANY_ATTEMPTS_TEXT, flags: {} };
  }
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
    return { ok: false, status: 403, error: 'Неверный пароль', flags: {} };
  }
  attempt.right();
  return { ok: true };
}
