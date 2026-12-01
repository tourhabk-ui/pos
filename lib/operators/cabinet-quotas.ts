/**
 * Квоты кабинета оператора до одобрения профиля (#3961, шаг 4).
 *
 * Регистрация оператора открыта, кабинет доступен сразу после неё. До этого
 * шага новый аккаунт мог завести сколько угодно черновиков туров (CSV-импорт
 * — по 200 строк, сколько угодно раз) и залить в хранилище сколько угодно
 * снимков. Критерий #3961: «новый аккаунт не может завести сотни черновиков
 * и гигабайты фото».
 *
 *   - Туры: пока профиль компании не одобрен (`partners.profile_status`), в
 *     кабинете не больше 10 неудалённых туров. После одобрения предела нет.
 *   - Снимки: 30 загрузок за камчатские сутки до одобрения и 300 после — от
 *     цикла загрузок и у одобренной компании.
 *
 * Проверка и запись — в одной транзакции под блокировкой по компании: два
 * запроса разом на последнем месте не проходят оба. Запросы на клиенте
 * транзакции идут по одному (CLAUDE.md §4).
 */
import type { PoolClient } from 'pg';
import { NextResponse } from 'next/server';
import { accessFailure, operatorAccess } from '@/lib/operators/team-access';
import { transaction } from '@/lib/database';
import { kamchatkaToday } from '@/lib/seat-requests/core';

/** Туров до одобрения профиля. Менять — видимым коммитом. */
export const TOURS_BEFORE_APPROVAL = 10;
/** Загрузок снимков за сутки на компанию. */
export const UPLOADS_PER_DAY = { approved: 300, notApproved: 30 } as const;

type Exec = Pick<PoolClient, 'query'>;

export const PROFILE_STATUS_SQL = `SELECT profile_status FROM partners WHERE id = $1::uuid`;

// ── Туры ────────────────────────────────────────────────────────────────────

export const TOUR_QUOTA_LOCK_SQL = `SELECT pg_advisory_xact_lock(hashtext('operator_tours_quota:' || $1::text))`;
export const TOUR_QUOTA_COUNT_SQL = `
  SELECT COUNT(*)::int AS n FROM operator_tours WHERE operator_id = $1::uuid AND deleted_at IS NULL`;

export const tourQuotaText = (limit: number): string =>
  `Пока профиль компании не одобрен, в кабинете можно завести не больше ${limit} туров. ` +
  'Отправьте профиль на проверку — после одобрения этого предела нет.';

/** Предел туров до одобрения исчерпан. Тур не создан. */
export class TourQuotaReached extends Error {
  readonly code = 'TOUR_QUOTA_REACHED' as const;
  constructor(readonly limit: number) {
    super(tourQuotaText(limit));
    this.name = 'TourQuotaReached';
  }
}

/**
 * Перед вставкой тура, на клиенте той же транзакции: блокировка по компании,
 * затем статус профиля и число туров. Одобрена — проходит без счёта.
 */
export async function assertTourQuota(client: Exec, operatorId: string): Promise<void> {
  await client.query(TOUR_QUOTA_LOCK_SQL, [operatorId]);
  const profile = await client.query<{ profile_status: string | null }>(PROFILE_STATUS_SQL, [operatorId]);
  if (profile.rows[0]?.profile_status === 'approved') return;
  const count = await client.query<{ n: number }>(TOUR_QUOTA_COUNT_SQL, [operatorId]);
  if (Number(count.rows[0]?.n ?? 0) >= TOURS_BEFORE_APPROVAL) throw new TourQuotaReached(TOURS_BEFORE_APPROVAL);
}

// ── Снимки ──────────────────────────────────────────────────────────────────

export type UploadQuotaOutcome =
  | { ok: true; used: number; limit: number }
  | { ok: false; reason: 'daily_limit'; limit: number; approved: boolean }
  | { ok: false; reason: 'check_failed' };

export const UPLOAD_QUOTA_LOCK_SQL = `SELECT pg_advisory_xact_lock(hashtext('operator_uploads:' || $1::text))`;
export const UPLOAD_QUOTA_USED_SQL = `SELECT n FROM operator_uploads WHERE day = $1::date AND partner_id = $2::uuid`;
export const UPLOAD_QUOTA_TAKE_SQL = `
  INSERT INTO operator_uploads (day, partner_id) VALUES ($1::date, $2::uuid)
  ON CONFLICT (day, partner_id) DO UPDATE SET n = operator_uploads.n + 1`;

export async function takeUploadOn(
  client: Exec,
  partnerId: string,
  day: string,
): Promise<Exclude<UploadQuotaOutcome, { reason: 'check_failed' }>> {
  await client.query(UPLOAD_QUOTA_LOCK_SQL, [partnerId]);
  const profile = await client.query<{ profile_status: string | null }>(PROFILE_STATUS_SQL, [partnerId]);
  const approved = profile.rows[0]?.profile_status === 'approved';
  const limit = approved ? UPLOADS_PER_DAY.approved : UPLOADS_PER_DAY.notApproved;
  const used = await client.query<{ n: number }>(UPLOAD_QUOTA_USED_SQL, [day, partnerId]);
  const mine = Number(used.rows[0]?.n ?? 0);
  if (mine >= limit) return { ok: false, reason: 'daily_limit', limit, approved };
  await client.query(UPLOAD_QUOTA_TAKE_SQL, [day, partnerId]);
  return { ok: true, used: mine + 1, limit };
}

/** Засчитать загрузку снимка компании за сегодняшние камчатские сутки. Не бросает. */
export async function takeOperatorUpload(partnerId: string, now: number = Date.now()): Promise<UploadQuotaOutcome> {
  try {
    return await transaction((client) => takeUploadOn(client, partnerId, kamchatkaToday(now)));
  } catch (err) {
    const code = (err as { code?: string } | null)?.code ?? 'нет SQLSTATE';
    console.error('[cabinet-quotas] предел загрузок не проверен', code);
    return { ok: false, reason: 'check_failed' };
  }
}

/** Отказ человеку: код и слова. Предел — не сбой, поэтому 429. */
export function uploadQuotaRefusal(outcome: Exclude<UploadQuotaOutcome, { ok: true }>): { status: number; error: string } {
  if (outcome.reason === 'check_failed') {
    return { status: 503, error: 'Не удалось проверить предел загрузок — попробуйте через минуту.' };
  }
  return {
    status: 429,
    error: outcome.approved
      ? `На сегодня загружено ${outcome.limit} снимков — это предел компании на сутки. Продолжите завтра.`
      : `Пока профиль компании не одобрен, можно загружать ${outcome.limit} снимков в сутки. Продолжите завтра или отправьте профиль на проверку.`,
  };
}

/**
 * Ворота загрузки снимка для двух дверей (`/api/hub/operator/upload`,
 * `/api/upload/tour-photo`): вошедший оператор — компания находится общим
 * резолвером кабинета (владелец или менеджер команды), загрузка
 * засчитывается ей. Администратор и гид — вне квоты кабинета оператора.
 * null — можно грузить; иначе готовый отказ.
 */
export async function operatorUploadGate(user: { userId: string; role: string }): Promise<NextResponse | null> {
  if (user.role !== 'operator') return null;
  const access = await operatorAccess(user.userId);
  if (access.kind !== 'owner' && access.kind !== 'manager') return accessFailure(access);
  const quota = await takeOperatorUpload(access.partnerId);
  if (quota.ok) return null;
  const refusal = uploadQuotaRefusal(quota);
  return NextResponse.json({ success: false, error: refusal.error }, { status: refusal.status });
}
