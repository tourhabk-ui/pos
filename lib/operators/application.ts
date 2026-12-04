/**
 * Заявка оператора уходит «на проверку» (#3958, шаг 1 плана #3957).
 *
 * До этого шага администратор о новой заявке не узнавал: онбординг переводил
 * профиль в `pending`, но ни строки в журнале заявок (`operator_applications`,
 * миграция 052), ни сообщения администратору не было. Журнал и сообщение
 * жили в двери `POST /api/auth/register-operator`, которую интерфейс не зовёт.
 *
 * Здесь — то, что делается при НАСТОЯЩЕМ переходе в `pending` (из онбординга
 * `none` → `pending` и при повторной подаче после отказа `rejected` →
 * `pending`), в той же транзакции, что и переход:
 *   - журнал: отклонённая строка снова ждёт; если ждущей строки нет —
 *     заводится одна (форма «вставь, если нет», якоря типов у каждого
 *     параметра — случай 24.08, 42P08; запрос в реестре
 *     `app/api/cron/sql-shape-check`);
 * а после фиксации — одно сообщение администратору: название компании и
 * ссылка на очередь, без контактов (`operatorPendingAdminText`).
 */
import type { PoolClient } from 'pg';
import { escapeHtml } from '@/lib/text/escape-html';

type Exec = Pick<PoolClient, 'query'>;

/** Профиль: что было до записи и что стало. Блокировка строки — до UPDATE. */
export const PROFILE_STATUS_FOR_UPDATE_SQL = `SELECT profile_status FROM partners WHERE id = $1::uuid FOR UPDATE`;

export const APPLICATION_REOPEN_SQL = `UPDATE operator_applications SET status = 'pending' WHERE partner_id = $1::uuid AND status = 'rejected'`;

export const APPLICATION_INSERT_SQL = `INSERT INTO operator_applications (partner_id, user_id, status, company_name)
   SELECT $1::uuid, $2::uuid, 'pending', $3::text
    WHERE NOT EXISTS (
      SELECT 1 FROM operator_applications WHERE partner_id = $1::uuid AND status = 'pending'
    )`;

/** Был ли это переход «на проверку»: только из «не подана» и «отклонена». */
export function wentToReview(was: string | null | undefined, now: string | null | undefined): boolean {
  return now === 'pending' && (was === 'none' || was === 'rejected');
}

/**
 * Журнал заявок при переходе «на проверку» — на клиенте транзакции перехода,
 * запросы по одному (CLAUDE.md §4). Ждущая строка у компании одна.
 */
export async function recordOperatorApplication(
  client: Exec,
  opts: { partnerId: string; userId: string; companyName: string | null },
): Promise<void> {
  await client.query(APPLICATION_REOPEN_SQL, [opts.partnerId]);
  await client.query(APPLICATION_INSERT_SQL, [opts.partnerId, opts.userId, opts.companyName]);
}

/**
 * Сообщение администратору: название компании и ссылка на очередь. Без
 * телефона, почты и имени человека — контакты в карточке очереди.
 */
export function operatorPendingAdminText(opts: { companyName: string | null; resubmitted: boolean; site: string }): string {
  const name = opts.companyName?.trim() ? escapeHtml(opts.companyName.trim()) : 'без названия';
  const head = opts.resubmitted
    ? '<b>Оператор снова подал заявку после отказа</b>'
    : '<b>Новая заявка оператора на проверку</b>';
  return [head, `Компания: ${name}`, `Очередь: ${opts.site}/hub/admin/operators`].join('\n');
}
