/**
 * Дневной предел ИИ кабинета оператора (#3961, шаг 3).
 *
 * Заполнение тура (`runAutoFillAI` — и из кабинета, и командой агента
 * оператора), разбор PDF и теги фото зовут модель на каждый запрос. До этого
 * их держал только общий дневной стоп расхода (`lib/ai/daily-spend-gate.ts`)
 * — тот же, что у Кузьмича: оператор в цикле выбирал его до конца дня, и
 * Кузьмич для туристов «отдыхал».
 *
 * Теперь два предела за камчатские сутки, оба — в числе вызовов, а не в
 * долларах: расход модели пишется в книгу после ответа и не у каждого
 * провайдера назван, а число вызовов известно до вызова.
 *   - у компании: 20 вызовов, пока профиль не одобрен — 5;
 *   - у всех кабинетов вместе: 100 — чтобы и много компаний разом не
 *     выбирали общий стоп Кузьмича.
 *
 * Вызов считается до похода к модели, а не после успеха: цикл неудачных
 * вызовов тоже стоит денег. Проверка и счёт — в одной транзакции под одной
 * блокировкой, иначе два запроса разом прошли бы оба на последнем месте.
 *
 * У ответа третий исход (§4.0): не смогли проверить — вызова нет, причина
 * в лог, человеку — «попробуйте через минуту», а не «лимит исчерпан».
 *
 * Общий дневной стоп проверяется ДО счёта (Bugbot #4026): закрыт — к модели
 * вызов всё равно не пойдёт, и списывать за него место компании нельзя.
 * Стоп считает сутки по UTC, предел — по Камчатке: без этой проверки
 * закрытые UTC-сутки до полудня по Камчатке съедали бы свежий предел.
 */
import type { PoolClient } from 'pg';
import { transaction } from '@/lib/database';
import { assertDailyLlmBudget } from '@/lib/ai/daily-spend-gate';
import { kamchatkaToday } from '@/lib/seat-requests/core';

export type OperatorAiKind = 'auto_fill' | 'pdf_import' | 'photo_tags';

/** Вызовов ИИ в сутки на компанию. Менять — видимым коммитом. */
export const OPERATOR_AI_DAILY_CALLS = { approved: 20, notApproved: 5 } as const;
/** Вызовов ИИ в сутки на все кабинеты вместе. */
export const CABINETS_AI_DAILY_CALLS = 100;

export type AiQuotaOutcome =
  | { ok: true; used: number; limit: number }
  | { ok: false; reason: 'company_limit'; limit: number; approved: boolean }
  | { ok: false; reason: 'cabinets_limit' }
  | { ok: false; reason: 'check_failed' };

/** Одна блокировка на все кабинеты: вызовов мало, а потолок общий. */
export const AI_QUOTA_LOCK_SQL = `SELECT pg_advisory_xact_lock(hashtext('operator_ai_calls'))`;
export const AI_QUOTA_PROFILE_SQL = `SELECT profile_status FROM partners WHERE id = $1::uuid`;
export const AI_QUOTA_USED_SQL = `
  SELECT COALESCE(SUM(n) FILTER (WHERE partner_id = $2::uuid), 0)::int AS mine,
         COALESCE(SUM(n), 0)::int AS total
    FROM operator_ai_calls
   WHERE day = $1::date`;
export const AI_QUOTA_TAKE_SQL = `
  INSERT INTO operator_ai_calls (day, partner_id, kind)
  VALUES ($1::date, $2::uuid, $3)
  ON CONFLICT (day, partner_id, kind)
  DO UPDATE SET n = operator_ai_calls.n + 1`;

type Exec = Pick<PoolClient, 'query'>;

/**
 * Проверить пределы и, если место есть, засчитать вызов. Запросы на клиенте
 * транзакции идут по одному (CLAUDE.md §4).
 */
export async function takeOperatorAiCallOn(
  client: Exec,
  partnerId: string,
  kind: OperatorAiKind,
  day: string,
): Promise<Exclude<AiQuotaOutcome, { reason: 'check_failed' }>> {
  await client.query(AI_QUOTA_LOCK_SQL);
  const profile = await client.query<{ profile_status: string | null }>(AI_QUOTA_PROFILE_SQL, [partnerId]);
  const approved = profile.rows[0]?.profile_status === 'approved';
  const limit = approved ? OPERATOR_AI_DAILY_CALLS.approved : OPERATOR_AI_DAILY_CALLS.notApproved;
  const used = await client.query<{ mine: number; total: number }>(AI_QUOTA_USED_SQL, [day, partnerId]);
  const mine = Number(used.rows[0]?.mine ?? 0);
  const total = Number(used.rows[0]?.total ?? 0);
  if (mine >= limit) return { ok: false, reason: 'company_limit', limit, approved };
  if (total >= CABINETS_AI_DAILY_CALLS) return { ok: false, reason: 'cabinets_limit' };
  await client.query(AI_QUOTA_TAKE_SQL, [day, partnerId, kind]);
  return { ok: true, used: mine + 1, limit };
}

/**
 * Засчитать вызов ИИ компании за сегодняшние камчатские сутки. Бросает только
 * `DailyBudgetStopped` — общий стоп закрыт, вызов не засчитан; входы кабинета
 * уже отвечают на него словами лимита (503).
 */
export async function takeOperatorAiCall(
  partnerId: string,
  kind: OperatorAiKind,
  now: number = Date.now(),
): Promise<AiQuotaOutcome> {
  await assertDailyLlmBudget();
  try {
    return await transaction((client) => takeOperatorAiCallOn(client, partnerId, kind, kamchatkaToday(now)));
  } catch (err) {
    const code = (err as { code?: string } | null)?.code ?? 'нет SQLSTATE';
    console.error('[operator-ai-quota] предел ИИ не проверен', kind, code);
    return { ok: false, reason: 'check_failed' };
  }
}

/** Отказ человеку: код и слова. Лимит — не сбой, поэтому 429, а не 500. */
export function aiQuotaRefusal(outcome: Exclude<AiQuotaOutcome, { ok: true }>): { status: number; error: string } {
  switch (outcome.reason) {
    case 'company_limit':
      return {
        status: 429,
        error: outcome.approved
          ? `Лимит ИИ на сегодня исчерпан: у компании ${outcome.limit} вызовов в сутки. Заполните поля вручную или попробуйте завтра.`
          : `Лимит ИИ на сегодня исчерпан: пока профиль компании не одобрен, ИИ доступен ${outcome.limit} раз в сутки. Заполните поля вручную или попробуйте завтра.`,
      };
    case 'cabinets_limit':
      return {
        status: 429,
        error: 'Общий лимит ИИ всех кабинетов на сегодня исчерпан. Заполните поля вручную или попробуйте завтра.',
      };
    case 'check_failed':
      return { status: 503, error: 'Не удалось проверить лимит ИИ — попробуйте через минуту.' };
  }
}
