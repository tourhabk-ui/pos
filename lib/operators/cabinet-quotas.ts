/**
 * Квоты до одобрения профиля: туры и загрузки снимков (#3961, шаг 4).
 *
 * Регистрация оператора и гида открыта, кабинет доступен сразу после неё. До
 * этого шага новый аккаунт мог завести сколько угодно черновиков туров
 * (CSV-импорт — по 200 строк, сколько угодно раз) и залить в хранилище
 * сколько угодно снимков. Критерий #3961: «новый аккаунт не может завести
 * сотни черновиков и гигабайты фото».
 *
 *   - Туры: пока профиль карточки (оператора или гида) не одобрен
 *     (`partners.profile_status`), у неё не больше 10 неудалённых туров. После
 *     одобрения предела нет. Проверка стоит в каждой функции записи тура:
 *     `createTour` (форма и CSV-импорт оператора), черновик агента оператора,
 *     `createOwnTourDraft` (свои туры гида).
 *   - Снимки: одни ворота на всех дверях, где вошедший пишет файл в
 *     хранилище (`uploadGate`). Счёт — на компанию, если у оператора или гида
 *     она есть: 30 за камчатские сутки до одобрения, 300 после. Иначе — на сам
 *     аккаунт: 30. Администратор — вне счёта. Роль выбирается при регистрации,
 *     поэтому исключений по роли, кроме администратора, нет (проверка
 *     безопасности #4027).
 *
 * Проверка и запись — в одной транзакции под блокировкой по компании или
 * аккаунту: два запроса разом на последнем месте не проходят оба. Запросы на
 * клиенте транзакции идут по одному (CLAUDE.md §4).
 */
import type { PoolClient } from 'pg';
import { NextResponse } from 'next/server';
import { operatorAccess } from '@/lib/operators/team-access';
import { getGuidePartnerId } from '@/lib/auth/guide-helpers';
import { transaction } from '@/lib/database';
import { kamchatkaToday } from '@/lib/seat-requests/core';

/** Туров до одобрения профиля. Менять — видимым коммитом. */
export const TOURS_BEFORE_APPROVAL = 10;
/** Загрузок снимков за сутки на компанию. */
export const UPLOADS_PER_DAY = { approved: 300, notApproved: 30 } as const;
/** Загрузок снимков за сутки на аккаунт без компании. */
export const ACCOUNT_UPLOADS_PER_DAY = 30;

type Exec = Pick<PoolClient, 'query'>;

export const PROFILE_STATUS_SQL = `SELECT profile_status FROM partners WHERE id = $1::uuid`;

// ── Туры ────────────────────────────────────────────────────────────────────

export const TOUR_QUOTA_LOCK_SQL = `SELECT pg_advisory_xact_lock(hashtext('operator_tours_quota:' || $1::text))`;
export const TOUR_QUOTA_COUNT_SQL = `
  SELECT COUNT(*)::int AS n FROM operator_tours WHERE operator_id = $1::uuid AND deleted_at IS NULL`;

export const tourQuotaText = (limit: number): string =>
  `Пока профиль не одобрен, можно завести не больше ${limit} туров. ` +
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

/** На кого считается загрузка: компания (оператор, гид) или сам аккаунт. */
export type UploadSubject = { kind: 'partner'; id: string } | { kind: 'user'; id: string };

export type UploadScope = 'company_approved' | 'company_pending' | 'account';

export type UploadQuotaOutcome =
  | { ok: true; used: number; limit: number }
  | { ok: false; reason: 'daily_limit'; limit: number; scope: UploadScope }
  | { ok: false; reason: 'check_failed' };

const subjectKey = (s: UploadSubject): string => `${s.kind}:${s.id}`;

export const UPLOAD_QUOTA_LOCK_SQL = `SELECT pg_advisory_xact_lock(hashtext('account_uploads:' || $1::text))`;
export const UPLOAD_QUOTA_USED_SQL = `SELECT n FROM account_uploads WHERE day = $1::date AND subject = $2`;
export const UPLOAD_QUOTA_TAKE_SQL = `
  INSERT INTO account_uploads (day, subject, n) VALUES ($1::date, $2, $3::int)
  ON CONFLICT (day, subject) DO UPDATE SET n = account_uploads.n + EXCLUDED.n`;

/** Засчитать `count` файлов разом: не влезают все — не засчитан ни один. */
export async function takeUploadOn(
  client: Exec,
  subject: UploadSubject,
  count: number,
  day: string,
): Promise<Exclude<UploadQuotaOutcome, { reason: 'check_failed' }>> {
  const key = subjectKey(subject);
  await client.query(UPLOAD_QUOTA_LOCK_SQL, [key]);
  let limit: number = ACCOUNT_UPLOADS_PER_DAY;
  let scope: UploadScope = 'account';
  if (subject.kind === 'partner') {
    const profile = await client.query<{ profile_status: string | null }>(PROFILE_STATUS_SQL, [subject.id]);
    const approved = profile.rows[0]?.profile_status === 'approved';
    limit = approved ? UPLOADS_PER_DAY.approved : UPLOADS_PER_DAY.notApproved;
    scope = approved ? 'company_approved' : 'company_pending';
  }
  const used = await client.query<{ n: number }>(UPLOAD_QUOTA_USED_SQL, [day, key]);
  const mine = Number(used.rows[0]?.n ?? 0);
  if (mine + count > limit) return { ok: false, reason: 'daily_limit', limit, scope };
  await client.query(UPLOAD_QUOTA_TAKE_SQL, [day, key, count]);
  return { ok: true, used: mine + count, limit };
}

/** Засчитать загрузку за сегодняшние камчатские сутки. Не бросает. */
export async function takeUploads(
  subject: UploadSubject,
  count = 1,
  now: number = Date.now(),
): Promise<UploadQuotaOutcome> {
  try {
    return await transaction((client) => takeUploadOn(client, subject, count, kamchatkaToday(now)));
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
  switch (outcome.scope) {
    case 'company_approved':
      return { status: 429, error: `Предел компании — ${outcome.limit} снимков в сутки, на сегодня он исчерпан. Продолжите завтра.` };
    case 'company_pending':
      return { status: 429, error: `Пока профиль не одобрен, можно загружать ${outcome.limit} снимков в сутки, на сегодня предел исчерпан. Продолжите завтра или отправьте профиль на проверку.` };
    case 'account':
      return { status: 429, error: `Предел аккаунта — ${outcome.limit} снимков в сутки, на сегодня он исчерпан. Продолжите завтра.` };
  }
}

/**
 * На кого считать загрузку вошедшего. Оператор — компания общим резолвером
 * кабинета (владелец или менеджер команды); гид — его карточка гида; без
 * компании и прочие роли — сам аккаунт. Администратор — вне счёта.
 * `unavailable` — не смогли проверить кабинет: загрузки нет.
 */
export async function uploadSubjectFor(
  user: { userId: string; role: string },
): Promise<UploadSubject | 'exempt' | 'unavailable'> {
  if (user.role === 'admin') return 'exempt';
  if (user.role === 'operator') {
    const access = await operatorAccess(user.userId);
    // Владелец и менеджер команды — оба с компанией (partnerId).
    if ('partnerId' in access) return { kind: 'partner', id: access.partnerId };
    if (access.kind === 'unavailable') return 'unavailable';
  }
  if (user.role === 'guide') {
    const guide = await getGuidePartnerId(user.userId);
    if (guide) return { kind: 'partner', id: guide };
  }
  return { kind: 'user', id: user.userId };
}

/**
 * Ворота загрузки для всех дверей, где вошедший пишет файл в хранилище:
 * `/api/hub/operator/upload`, `/api/upload/tour-photo`, `/api/upload`,
 * `/api/places/[id]/photos`, `/api/reviews/photo`. `count` — сколько файлов
 * в запросе. null — можно грузить; иначе готовый отказ.
 */
export async function uploadGate(user: { userId: string; role: string }, count = 1): Promise<NextResponse | null> {
  const subject = await uploadSubjectFor(user);
  if (subject === 'exempt') return null;
  if (subject === 'unavailable') {
    return NextResponse.json({ success: false, error: 'Не удалось проверить предел загрузок — попробуйте через минуту.' }, { status: 503 });
  }
  const quota = await takeUploads(subject, count);
  if (quota.ok) return null;
  const refusal = uploadQuotaRefusal(quota);
  return NextResponse.json({ success: false, error: refusal.error }, { status: refusal.status });
}
