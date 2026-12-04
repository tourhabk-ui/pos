/**
 * Пароль перед любым действием со вторым фактором.
 *
 * Сессии мало: записать ключ, сменить его и подтвердить первую настройку
 * может только тот, кто знает пароль. Так вор сессии не доходит до сверки
 * кода ни в одной из дверей вошедшего — ни подбирать действующий код в смене
 * ключа, ни тратить хозяину попытки подтверждения (ревью Bugbot, 02.12).
 *
 * Сверка и счёт неверных паролей — общие со сменой пароля
 * (lib/auth/session-password): пять неверных за четверть часа на аккаунт во
 * всех дверях вошедшего вместе. Здесь — только слова отказов.
 *
 * Сторож: tests/unit/mfa-second-factor-guards.test.ts.
 */
import { MFA_TOO_MANY_ATTEMPTS_TEXT } from '@/lib/auth/mfa-attempts';
import { checkSessionPassword } from '@/lib/auth/session-password';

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
  switch (await checkSessionPassword(accountId, password, passwordHash)) {
    case 'ok':
      return { ok: true };
    case 'not_sent':
      return { ok: false, status: 403, error: MFA_PASSWORD_REQUIRED_TEXT, flags: { passwordRequired: true } };
    case 'no_password':
      // Пароля у аккаунта нет — «неверный пароль» было бы неправдой, а
      // попытки тратить не на что.
      return { ok: false, status: 403, error: MFA_PASSWORD_MISSING_TEXT, flags: { passwordMissing: true } };
    case 'locked':
      return { ok: false, status: 429, error: MFA_TOO_MANY_ATTEMPTS_TEXT, flags: {} };
    case 'wrong':
      return { ok: false, status: 403, error: 'Неверный пароль', flags: {} };
  }
}
