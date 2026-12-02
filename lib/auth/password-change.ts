/**
 * Смена пароля вошедшим — одно правило на обе двери: баннер «смените пароль»
 * у оператора (POST /api/auth/change-password) и профиль туриста
 * (PATCH /api/tourist/profile/password). У дверей разные имена полей, а
 * поведение одно.
 *
 * ── Что было (проверка пишущих маршрутов 02.12) ────────────────────────────
 *
 *  - Неверный текущий пароль у оператора не считался вовсе, у туриста — только
 *    на адрес (пять в минуту). Вор сессии, меняя адреса, подбирал здесь пароль
 *    без предела, а с паролем проходил и двери второго фактора.
 *  - Остальные сессии после смены жили дальше: тот, кто сменил пароль из-за
 *    кражи, вора не выгонял. Сброс пароля по ссылке отзывает все сессии, смена
 *    из кабинета — ни одной.
 *  - Аккаунт без пароля (вход через мессенджер) давал сбой 500 у оператора и
 *    «Ошибка при смене пароля» у туриста.
 *
 * ── Правило ────────────────────────────────────────────────────────────────
 *
 *  - Текущий пароль сверяется общим счётом всех дверей вошедшего
 *    (lib/auth/session-password): пять неверных за четверть часа на аккаунт.
 *  - Новый пароль и отзыв остальных сессий — одной транзакцией
 *    (lib/auth/mfa-sessions): текущая сессия остаётся, остальные выходят; не
 *    вышел отзыв — пароль не меняется, человек повторяет.
 *  - Флаг «сменить пароль» снимается той же записью — удалением одного ключа
 *    в SQL, как при сбросе пароля. Прежняя редакция переписывала настройки
 *    целиком снимком, прочитанным до сверки пароля, и правка других ключей
 *    (в том числе ролей), сделанная за это время, терялась (ревью Bugbot #4067).
 *  - Сбой базы бросается: дверь пишет его в лог и отвечает словами.
 *
 * Сторожа: tests/unit/password-change-doors.test.ts,
 * сцены «смена пароля» в tests/integration/mfa-key-replace.pg.test.ts.
 */
import { query, transaction } from '@/lib/database';
import { hashPassword } from '@/lib/auth/password';
import { checkSessionPassword } from '@/lib/auth/session-password';
import { MFA_TOO_MANY_ATTEMPTS_TEXT } from '@/lib/auth/mfa-attempts';
import { revokeOtherSessions } from '@/lib/auth/mfa-sessions';

export const PASSWORD_NOT_SET_TEXT =
  'У этого аккаунта пароля нет: вы входите через мессенджер или по ссылке из письма, и менять здесь нечего. ' +
  'Задать пароль можно через «Забыли пароль?» на странице входа, если в аккаунте указана почта.';

export const PASSWORD_WRONG_TEXT = 'Текущий пароль указан неверно';

export const PASSWORD_USER_MISSING_TEXT = 'Пользователь не найден';

export type PasswordChangeOutcome =
  | { ok: true; sessionsRevoked: number }
  | { ok: false; status: 400 | 404 | 429; error: string };

/**
 * Меняет пароль аккаунта `userId`, если `currentPassword` верен.
 * `keepToken` — сессия этого запроса: она остаётся, остальные отзываются.
 * Отказ базы бросается.
 */
export async function changeSessionPassword(
  userId: string,
  keepToken: string | null,
  currentPassword: string,
  newPassword: string,
): Promise<PasswordChangeOutcome> {
  const { rows: [user] } = await query<{ password_hash: string | null }>(
    `SELECT password_hash FROM users WHERE id = $1`,
    [userId],
  );
  if (!user) return { ok: false, status: 404, error: PASSWORD_USER_MISSING_TEXT };

  switch (await checkSessionPassword(userId, currentPassword, user.password_hash)) {
    case 'ok':
      break;
    case 'no_password':
      return { ok: false, status: 400, error: PASSWORD_NOT_SET_TEXT };
    case 'locked':
      return { ok: false, status: 429, error: MFA_TOO_MANY_ATTEMPTS_TEXT };
    case 'wrong':
    case 'not_sent':
      return { ok: false, status: 400, error: PASSWORD_WRONG_TEXT };
  }

  const newHash = await hashPassword(newPassword);

  const sessionsRevoked = await transaction(async (db) => {
    await db.query(
      `UPDATE users
          SET password_hash = $1,
              preferences = COALESCE(preferences, '{}'::jsonb) - 'force_password_change',
              updated_at = NOW()
        WHERE id = $2`,
      [newHash, userId],
    );
    return revokeOtherSessions(db, userId, keepToken);
  });
  return { ok: true, sessionsRevoked };
}
