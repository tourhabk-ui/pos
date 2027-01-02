/**
 * Закрытие дат партнёром (#5013, раздел 4): один сервис на /m и чат кабинета.
 *
 * Два действия: предпросмотр (что закроется и какие заявки на эти даты уже
 * есть) и применение. Применение запирает строки туров, читает заявки заново и
 * сверяет их с тем, что партнёр видел: список изменился — ничего не закрыто, и
 * возвращается новый. Заявку, пришедшую в этот миг, держат те же замки:
 * бронь берёт строку тура (lib/bookings/reserve), запрос мест и заявку судит
 * триггер базы (миграция 1678).
 *
 * Статусы заявок и броней закрытие не меняет. Дату, закрытую Ведаром, не
 * трогает ни закрытие, ни «Открыть снова». Отказ базы — исключение: вызывающий
 * говорит «не закрыто», а не «закрыто».
 */
import { createHash } from 'node:crypto';
import { pool } from '@/lib/db-pool';
import { transaction } from '@/lib/database';
import { logText } from '@/lib/log/log-text';
import { shiftDate } from '@/lib/analytics/kamchatka-day';
import { tourDurationDays } from '@/lib/bookings/duration';
import { tourDurationOf } from '@/lib/bookings/reserve';
import { forgetLiveSeats } from '@/lib/operators/live-seats';
import { requestWindow } from '@/lib/tours/request-window';
import { SOURCES_SQL, type Db, type SourceKind } from '@/lib/requests/reschedule/sources';
import {
  CLOSURE_MAX_TOURS, closureHorizon, expandDates, reasonLabel, reasonOfLabel, type ClosedGroup, type ClosureMode, type ClosureReason,
} from '@/lib/tours/closures/rules';

export const db = pool as unknown as Db;

export interface ClosureActor {
  /** Карточки партнёра, чьи туры он вправе закрывать. */
  partnerIds: readonly string[];
  userId: string | null;
  via: 'max' | 'telegram' | 'miniapp';
}

/** Что закрыть. `tours: 'all'` — все туры партнёра на момент закрытия. */
export interface ClosureSpec {
  tours: 'all' | readonly string[];
  mode: ClosureMode;
  from: string;
  to: string;
  weekdays: readonly number[];
}

export function logFail(what: string, err: unknown): void {
  const code = (err as { code?: unknown })?.code;
  console.error(`[tour-closures] ${what}:`, typeof code === 'string' ? `SQLSTATE=${logText(code, 10)}` : 'SQLSTATE=нет');
}

// ── Туры ─────────────────────────────────────────────────────────────────────

export interface ClosureTour { id: string; title: string; partnerId: string; days: number; lastStart: string | null }

const TOURS_SQL = (lock: boolean): string => `
  SELECT ot.id::text AS id, ot.title, ot.operator_id::text AS partner_id, ot.multi_day_count, ot.duration_hours, ot.duration_type,
         ot.season_start::text AS season_start, ot.season_end::text AS season_end
    FROM operator_tours ot
   WHERE ot.operator_id = ANY($1::uuid[]) AND ot.deleted_at IS NULL AND ($2::bigint[] IS NULL OR ot.id = ANY($2::bigint[]))
   ORDER BY ${lock ? 'ot.id FOR UPDATE' : 'ot.is_active DESC NULLS LAST, ot.title, ot.id'}`;

/** Туры партнёра; `today` — чтобы назвать последний день выезда сезона, если он записан. */
export async function loadClosureTours(
  partnerIds: readonly string[], ids: readonly string[] | null, today: string, exec: Db = db, lock = false,
): Promise<ClosureTour[]> {
  if (partnerIds.length === 0) return [];
  const { rows } = await exec.query<{
    id: string; title: string; partner_id: string; multi_day_count: number | null; duration_hours: string | number | null; duration_type: string | null;
    season_start: string | null; season_end: string | null;
  }>(TOURS_SQL(lock), [[...partnerIds], ids === null ? null : [...ids]]);
  return rows.map((r) => {
    const w = requestWindow({
      season_start: r.season_start, season_end: r.season_end, duration_type: r.duration_type, multi_day_count: r.multi_day_count,
      duration_hours: r.duration_hours === null ? null : Number(r.duration_hours),
    }, today);
    return { id: r.id, title: r.title, partnerId: r.partner_id, days: tourDurationDays(tourDurationOf(r)), lastStart: w.kind === 'season' ? w.to : null };
  });
}

// ── Заявки на эти даты ───────────────────────────────────────────────────────

export type AffectedKind = SourceKind | 'reschedule_request';
export interface Affected {
  kind: AffectedKind;
  id: string;
  tourId: string;
  tourTitle: string;
  partnerId: string;
  /** День выезда; у заявки на перенос — дата, которую выбрал турист. */
  date: string;
  endDate: string;
  /** ПД: только владельцу в MAX. */
  name: string | null;
  confirmed: boolean;
}

/** `$1` — карточки, `$2` — дни выезда (text[]), `$3` — тур или NULL (здесь всегда NULL). */
export const AFFECTED_SQL = `
  WITH src AS (${SOURCES_SQL})
  SELECT src.kind, src.id, src.tour_id::text AS tour_id, to_char(src.d, 'YYYY-MM-DD') AS date, to_char(b.end_date, 'YYYY-MM-DD') AS end_date,
         src.name, src.confirmed, src.created_at
    FROM src LEFT JOIN operator_bookings b ON src.kind = 'booking' AND b.id::text = src.id
  UNION ALL
  SELECT 'reschedule_request', q.id::text, q.tour_id::text, to_char(q.to_date, 'YYYY-MM-DD'), NULL, NULL, FALSE, q.created_at
    FROM departure_reschedule_requests q JOIN operator_tours ot ON ot.id = q.tour_id AND ot.operator_id = ANY($1::uuid[])
   WHERE q.status = 'pending' AND q.to_date = ANY($2::text[]::date[])
   ORDER BY date, created_at, kind, id`;

/** Самый длинный тур, хвост которого проверяется: дольше двух месяцев туров нет. */
const MAX_TRIP_DAYS = 60;

/** Действующие заявки и брони, чья поездка задевает хоть один из дней. */
export async function loadAffected(exec: Db, tours: readonly ClosureTour[], dates: readonly string[]): Promise<Affected[]> {
  if (tours.length === 0 || dates.length === 0) return [];
  const byId = new Map(tours.map((t) => [t.id, t]));
  const longest = Math.min(MAX_TRIP_DAYS, Math.max(...tours.map((t) => t.days)));
  const starts = new Set<string>();
  for (const d of dates) for (let i = 0; i < longest; i += 1) starts.add(shiftDate(d, -i));
  const { rows } = await exec.query<{ kind: AffectedKind; id: string; tour_id: string; date: string; end_date: string | null; name: string | null; confirmed: boolean }>(
    AFFECTED_SQL, [[...new Set(tours.map((t) => t.partnerId))], [...starts], null],
  );
  const want = new Set(dates);
  const out: Affected[] = [];
  for (const r of rows) {
    const t = byId.get(r.tour_id);
    if (!t) continue;
    const byTour = shiftDate(r.date, t.days - 1);
    const endDate = r.end_date && r.end_date > byTour ? r.end_date : byTour;
    let hit = false;
    for (let d = r.date; d <= endDate && !hit; d = shiftDate(d, 1)) hit = want.has(d);
    if (hit) {
      out.push({
        kind: r.kind, id: r.id, tourId: t.id, tourTitle: t.title, partnerId: t.partnerId, date: r.date, endDate,
        name: r.name?.trim() || null, confirmed: r.confirmed,
      });
    }
  }
  return out;
}

/** Отпечаток списка: те же заявки на те же дни с тем же состоянием. Имён в нём нет. */
export const affectedMark = (items: readonly Affected[]): string => (items.length === 0 ? 'none'
  : createHash('sha256').update(items.map((a) => `${a.kind}:${a.id}:${a.tourId}:${a.date}:${a.endDate}:${a.confirmed ? 1 : 0}`).sort().join('|')).digest('hex').slice(0, 32));

// ── Предпросмотр ─────────────────────────────────────────────────────────────

export interface ClosurePreview {
  spec: ClosureSpec;
  dates: string[];
  tours: ClosureTour[];
  items: Affected[];
  mark: string;
}
export type PreviewOutcome =
  | { outcome: 'ok'; preview: ClosurePreview }
  | { outcome: 'refused'; why: string }
  /** Тура нет или он чужой: отказ всей операции. */
  | { outcome: 'foreign' };

export async function previewClosure(actor: ClosureActor, spec: ClosureSpec, today: string, exec: Db = db, lock = false): Promise<PreviewOutcome> {
  const ex = expandDates(spec, today);
  if (!ex.ok) return { outcome: 'refused', why: ex.why };
  const ids = spec.tours === 'all' ? null : [...new Set(spec.tours)];
  if (ids && ids.length === 0) return { outcome: 'refused', why: 'Выберите хотя бы один тур.' };
  if (ids && ids.length > CLOSURE_MAX_TOURS) return { outcome: 'refused', why: TOO_MANY_TOURS };
  const tours = await loadClosureTours(actor.partnerIds, ids, today, exec, lock);
  if (ids && tours.length !== ids.length) return { outcome: 'foreign' };
  if (tours.length === 0) return { outcome: 'refused', why: 'Своих туров у вас пока нет — закрывать нечего.' };
  const items = await loadAffected(exec, tours, ex.dates);
  return { outcome: 'ok', preview: { spec, dates: ex.dates, tours, items, mark: affectedMark(items) } };
}
export const TOO_MANY_TOURS = `Выбрано больше ${CLOSURE_MAX_TOURS} туров. Закройте частями или выберите «Все мои туры».`;

// ── Применение ───────────────────────────────────────────────────────────────

export type ApplyOutcome =
  /** `repeat` — то же нажатие уже выполнено. `keptByVedar` — часть дат держит Ведар. */
  | { outcome: 'closed'; id: string; reason: ClosureReason; preview: ClosurePreview; repeat: boolean }
  /** С предпросмотра список заявок изменился — ничего не закрыто. */
  | { outcome: 'changed'; preview: ClosurePreview }
  | { outcome: 'refused'; why: string }
  | { outcome: 'foreign' };

const INSERT_RULE_SQL = `
  INSERT INTO tour_closures AS c (id, partner_id, status, scope, tour_ids, mode, date_from, date_to, weekdays, reason, created_via, created_by, applied_at)
  VALUES ($1::uuid, $2::uuid, 'applied', $3::text, $4::bigint[], $5::text, $6::date, $7::date, $8::smallint[], $9::text, $10::text, $11::uuid, NOW())
  ON CONFLICT (id) DO UPDATE
     SET status = 'applied', scope = EXCLUDED.scope, tour_ids = EXCLUDED.tour_ids, mode = EXCLUDED.mode, date_from = EXCLUDED.date_from,
         date_to = EXCLUDED.date_to, weekdays = EXCLUDED.weekdays, reason = EXCLUDED.reason, applied_at = NOW(), updated_at = NOW()
   WHERE c.status = 'draft' AND c.partner_id = ANY($12::uuid[])
  RETURNING c.id::text AS id`;

/**
 * Закрыть дни и записать, какие из них закрыло именно это правило. Открытая
 * или снятая строка закрывается; уже закрытая партнёром остаётся со своей
 * причиной; закрытую Ведаром правило не берёт вовсе.
 */
export const CLOSE_DAYS_SQL = `
  WITH want AS (
    SELECT t.id AS tour_id, d.d AS date FROM unnest($2::bigint[]) AS t(id) CROSS JOIN unnest($3::text[]::date[]) AS d(d)
  ), vedar AS (
    SELECT ta.operator_tour_id AS tour_id, ta.date FROM tour_availability ta JOIN want w ON w.tour_id = ta.operator_tour_id AND w.date = ta.date
     WHERE ta.deleted_at IS NULL AND ta.is_cancelled IS TRUE AND ta.closed_by = 'platform'
  ), written AS (
    INSERT INTO tour_availability AS ta (operator_tour_id, date, available_slots, is_cancelled, cancellation_reason)
    SELECT w.tour_id, w.date, 0, TRUE, $4::text FROM want w
    ON CONFLICT (operator_tour_id, date) DO UPDATE
       SET is_cancelled = TRUE, cancellation_reason = EXCLUDED.cancellation_reason, deleted_at = NULL, updated_at = NOW(),
           -- Снятая строка возвращается закрытой без прежних мест: открытие потом их не воскресит.
           available_slots = CASE WHEN ta.deleted_at IS NULL THEN ta.available_slots ELSE COALESCE(ta.booked_slots, 0) END
     WHERE ta.deleted_at IS NOT NULL OR ta.is_cancelled IS NOT TRUE
    RETURNING ta.operator_tour_id AS tour_id, ta.date
  )
  INSERT INTO tour_closure_days (closure_id, tour_id, date, wrote)
  SELECT $1::uuid, w.tour_id, w.date, EXISTS (SELECT 1 FROM written x WHERE x.tour_id = w.tour_id AND x.date = w.date)
    FROM want w
   WHERE NOT EXISTS (SELECT 1 FROM vedar v WHERE v.tour_id = w.tour_id AND v.date = w.date)`;

/**
 * Закрыть. `seen` — отпечаток списка, который партнёр видел; нет ни одной
 * заявки — 'none'. Повтор с тем же `id` второго закрытия не делает.
 */
export async function applyClosure(
  actor: ClosureActor, input: { id: string; spec: ClosureSpec; reason: ClosureReason; seen: string }, today: string,
): Promise<ApplyOutcome> {
  const out = await transaction(async (client): Promise<ApplyOutcome> => {
    const tx = client as unknown as Db;
    const done = await loadClosure(actor, input.id, tx, true);
    if (done && done.status === 'applied') {
      if (done.dates.length > 0 && done.active.length === 0) return { outcome: 'refused', why: 'Эти даты вы уже открыли снова. Чтобы закрыть их ещё раз, выберите даты заново.' };
      const tours = await loadClosureTours(actor.partnerIds, done.appliedTours, today, tx);
      const items = await loadAffected(tx, tours, done.dates.filter((d) => d >= today));
      return {
        outcome: 'closed', id: done.id, reason: done.reason!, repeat: true,
        preview: { spec: specOf(done), dates: done.dates, tours, items, mark: affectedMark(items) },
      };
    }
    const p = await previewClosure(actor, input.spec, today, tx, true);
    if (p.outcome !== 'ok') return p;
    const { preview } = p;
    if (preview.mark !== input.seen) return { outcome: 'changed', preview };
    const { spec, tours, dates } = preview;
    const { rows: [rule] } = await tx.query<{ id: string }>(INSERT_RULE_SQL, [
      input.id, tours[0]!.partnerId, spec.tours === 'all' ? 'all' : 'selected', tours.map((t) => t.id), spec.mode, spec.from,
      spec.mode === 'day' ? spec.from : spec.to, spec.mode === 'weekly' ? [...spec.weekdays] : [], input.reason, actor.via, actor.userId, [...actor.partnerIds],
    ]);
    // Номер занят чужим или отменённым закрытием: своим его не сделать.
    if (!rule) return { outcome: 'refused', why: 'Это закрытие уже отменено. Выберите даты заново.' };
    await tx.query(CLOSE_DAYS_SQL, [rule.id, tours.map((t) => t.id), dates, reasonLabel(input.reason)]);
    return { outcome: 'closed', id: rule.id, reason: input.reason, preview, repeat: false };
  });
  if (out.outcome === 'closed') for (const t of out.preview.tours) forgetLiveSeats(t.id);
  return out;
}

// ── Записанные закрытия ──────────────────────────────────────────────────────

export interface Closure {
  id: string;
  partnerId: string;
  status: 'draft' | 'applied' | 'cancelled';
  scope: 'all' | 'selected';
  tourIds: string[];
  mode: ClosureMode;
  from: string | null;
  to: string | null;
  weekdays: number[];
  reason: ClosureReason | null;
  seen: string | null;
  /** Туры и дни, которые правило держит сейчас; у открытого снова — пусто. */
  activeTours: string[];
  active: string[];
  /** Все дни правила, в том числе открытые снова. */
  dates: string[];
  appliedTours: string[];
}

/**
 * Одно закрытие может держать туры двух карточек одного человека. Дни и туры
 * читаются только по своим карточкам ($1): чужая часть правила не видна и не снимается.
 */
const OWN_DAYS = `FROM tour_closure_days cd JOIN operator_tours own ON own.id = cd.tour_id AND own.operator_id = ANY($1::uuid[])`;
const CLOSURE_COLUMNS = `
  c.id::text AS id, c.partner_id::text AS partner_id, c.status, c.scope, c.tour_ids::text[] AS tour_ids, c.mode,
  to_char(c.date_from, 'YYYY-MM-DD') AS date_from, to_char(c.date_to, 'YYYY-MM-DD') AS date_to, c.weekdays::int[] AS weekdays, c.reason, c.seen,
  ARRAY(SELECT DISTINCT cd.tour_id::text ${OWN_DAYS} WHERE cd.closure_id = c.id AND cd.released_at IS NULL ORDER BY 1) AS active_tours,
  ARRAY(SELECT DISTINCT to_char(cd.date, 'YYYY-MM-DD') ${OWN_DAYS} WHERE cd.closure_id = c.id AND cd.released_at IS NULL ORDER BY 1) AS active,
  ARRAY(SELECT DISTINCT to_char(cd.date, 'YYYY-MM-DD') ${OWN_DAYS} WHERE cd.closure_id = c.id ORDER BY 1) AS dates,
  ARRAY(SELECT DISTINCT cd.tour_id::text ${OWN_DAYS} WHERE cd.closure_id = c.id ORDER BY 1) AS applied_tours`;

interface ClosureRow extends Record<string, unknown> {
  id: string; partner_id: string; status: Closure['status']; scope: Closure['scope']; tour_ids: string[]; mode: ClosureMode; date_from: string | null;
  date_to: string | null; weekdays: number[]; reason: ClosureReason | null; seen: string | null; active_tours: string[]; active: string[]; dates: string[]; applied_tours: string[];
}
const toClosure = (r: ClosureRow): Closure => ({
  id: r.id, partnerId: r.partner_id, status: r.status, scope: r.scope, tourIds: r.tour_ids, mode: r.mode, from: r.date_from, to: r.date_to,
  weekdays: r.weekdays, reason: r.reason, seen: r.seen, activeTours: r.active_tours, active: r.active, dates: r.dates, appliedTours: r.applied_tours,
});
export const specOf = (c: Closure): ClosureSpec => ({
  tours: c.scope === 'all' ? 'all' : c.tourIds, mode: c.mode, from: c.from ?? '', to: c.to ?? c.from ?? '', weekdays: c.weekdays,
});

/** null — закрытия нет или оно чужое. */
export async function loadClosure(actor: Pick<ClosureActor, 'partnerIds'>, id: string, exec: Db = db, lock = false): Promise<Closure | null> {
  const { rows: [r] } = await exec.query<ClosureRow>(
    `SELECT ${CLOSURE_COLUMNS} FROM tour_closures c
      WHERE c.id = $2::uuid AND (c.partner_id = ANY($1::uuid[]) OR (c.status = 'applied' AND EXISTS (SELECT 1 ${OWN_DAYS} WHERE cd.closure_id = c.id)))
      ${lock ? 'FOR UPDATE OF c' : ''}`,
    [[...actor.partnerIds], id],
  );
  return r ? toClosure(r) : null;
}

/** Действующие закрытия, которые держат дни с `from` по `to`. */
export async function listClosures(partnerIds: readonly string[], from: string, to: string, exec: Db = db): Promise<Closure[]> {
  const { rows } = await exec.query<ClosureRow>(
    `SELECT ${CLOSURE_COLUMNS} FROM tour_closures c
      WHERE c.status = 'applied' AND c.date_to >= $2::date AND c.date_from <= $3::date
        AND c.id IN (SELECT cd.closure_id ${OWN_DAYS} WHERE cd.released_at IS NULL AND cd.date BETWEEN $2::date AND $3::date)
      ORDER BY c.date_from, c.created_at LIMIT 60`,
    [[...partnerIds], from, to],
  );
  return rows.map(toClosure);
}

// ── «Открыть снова» ──────────────────────────────────────────────────────────

const RELEASE_SQL = `
  UPDATE tour_closure_days SET released_at = NOW()
   WHERE closure_id = $1::uuid AND released_at IS NULL AND ($2::date IS NULL OR date = $2::date) AND tour_id = ANY($3::bigint[])
  RETURNING tour_id::text AS tour_id, to_char(date, 'YYYY-MM-DD') AS date, wrote`;

/**
 * День держит и другое действующее правило — он остаётся закрытым и переходит
 * к нему: вместе с правом открыть и с причиной.
 */
const HAND_OVER_SQL = `
  WITH d AS (SELECT * FROM unnest($1::bigint[], $2::text[]::date[]) AS t(tour_id, date)),
  heir AS (
    SELECT DISTINCT ON (cd.tour_id, cd.date) cd.closure_id, cd.tour_id, cd.date,
           CASE c.reason WHEN 'no_seats' THEN 'Нет мест' WHEN 'not_working' THEN 'Не работаю' ELSE 'Погода' END AS words
      FROM tour_closure_days cd JOIN d ON d.tour_id = cd.tour_id AND d.date = cd.date JOIN tour_closures c ON c.id = cd.closure_id
     WHERE cd.released_at IS NULL
     ORDER BY cd.tour_id, cd.date, c.created_at
  ), mark AS (
    UPDATE tour_closure_days cd SET wrote = TRUE FROM heir h
     WHERE cd.closure_id = h.closure_id AND cd.tour_id = h.tour_id AND cd.date = h.date
  ), words AS (
    UPDATE tour_availability ta SET cancellation_reason = h.words, updated_at = NOW() FROM heir h
     WHERE ta.operator_tour_id = h.tour_id AND ta.date = h.date AND ta.deleted_at IS NULL AND ta.is_cancelled IS TRUE
       AND ta.closed_by IS NULL AND ($3::text IS NULL OR ta.cancellation_reason = $3::text)
  )
  SELECT tour_id::text AS tour_id, to_char(date, 'YYYY-MM-DD') AS date FROM heir`;

/** Дата с местами открывается; дата без мест появилась от закрытия — строка удаляется. Закрытую Ведаром не трогает. */
const OPEN_DAYS_SQL = `
  WITH d AS (SELECT * FROM unnest($1::bigint[], $2::text[]::date[]) AS t(tour_id, date)),
  opened AS (
    UPDATE tour_availability ta SET is_cancelled = FALSE, cancellation_reason = NULL, company_opened_via = $4::text, updated_at = NOW() FROM d
     WHERE ta.operator_tour_id = d.tour_id AND ta.date = d.date AND ta.deleted_at IS NULL AND ta.is_cancelled IS TRUE AND ta.closed_by IS NULL
       AND ($3::text IS NULL OR ta.cancellation_reason = $3::text) AND ta.available_slots > 0
    RETURNING 1
  ), removed AS (
    DELETE FROM tour_availability ta USING d
     WHERE ta.operator_tour_id = d.tour_id AND ta.date = d.date AND ta.deleted_at IS NULL AND ta.is_cancelled IS TRUE AND ta.closed_by IS NULL
       AND ($3::text IS NULL OR ta.cancellation_reason = $3::text) AND ta.available_slots = 0
    RETURNING 1
  )
  SELECT ((SELECT count(*) FROM opened) + (SELECT count(*) FROM removed))::int AS n`;

type TourDay = { tour_id: string; date: string };

/**
 * Открыть дни, которые больше никто из правил не держит; остальные передать
 * правилу, которое их держит. `words` — открывать только закрытое этими словами.
 * Возвращает число открытых строк. Вызывается под замком туров.
 */
export async function openUncovered(tx: Db, days: readonly TourDay[], words: string | null, via: ClosureActor['via']): Promise<number> {
  if (days.length === 0) return 0;
  const { rows: kept } = await tx.query<TourDay>(HAND_OVER_SQL, [days.map((d) => d.tour_id), days.map((d) => d.date), words]);
  const held = new Set(kept.map((k) => `${k.tour_id}|${k.date}`));
  const free = days.filter((d) => !held.has(`${d.tour_id}|${d.date}`));
  if (free.length === 0) return 0;
  const { rows: [r] } = await tx.query<{ n: number }>(OPEN_DAYS_SQL, [free.map((d) => d.tour_id), free.map((d) => d.date), words, via === 'miniapp' ? 'miniapp' : 'chat']);
  return Number(r?.n ?? 0);
}

export type ReopenOutcome =
  /** `stillClosed` — дни, которые держит другое закрытие или Ведар. */
  | { outcome: 'opened'; closure: Closure; stillClosed: string[] }
  | { outcome: 'not_found' };

const STILL_CLOSED_SQL = `
  SELECT DISTINCT to_char(ta.date, 'YYYY-MM-DD') AS date FROM tour_availability ta
    JOIN unnest($1::bigint[], $2::text[]::date[]) AS d(tour_id, date) ON d.tour_id = ta.operator_tour_id AND d.date = ta.date
   WHERE ta.deleted_at IS NULL AND ta.is_cancelled IS TRUE ORDER BY 1`;

/** Снять закрытие целиком или один его день. Заявки не меняются; повтор отвечает тем же. */
export async function reopenClosure(actor: ClosureActor, id: string, date: string | null = null): Promise<ReopenOutcome> {
  const out = await transaction(async (client): Promise<ReopenOutcome> => {
    const tx = client as unknown as Db;
    const c = await loadClosure(actor, id, tx, true);
    if (!c || c.status !== 'applied') return { outcome: 'not_found' };
    await tx.query('SELECT id FROM operator_tours WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE', [c.appliedTours]);
    const { rows: released } = await tx.query<TourDay & { wrote: boolean }>(RELEASE_SQL, [c.id, date, c.appliedTours]);
    await openUncovered(tx, released.filter((r) => r.wrote), reasonLabel(c.reason!), actor.via);
    await tx.query(
      `UPDATE tour_closures SET reopened_at = NOW(), updated_at = NOW()
        WHERE id = $1::uuid AND reopened_at IS NULL AND NOT EXISTS (SELECT 1 FROM tour_closure_days WHERE closure_id = $1::uuid AND released_at IS NULL)`, [c.id],
    );
    const { rows: still } = await tx.query<{ date: string }>(STILL_CLOSED_SQL, [released.map((r) => r.tour_id), released.map((r) => r.date)]);
    return { outcome: 'opened', closure: c, stillClosed: still.map((s) => s.date) };
  });
  if (out.outcome === 'opened') for (const t of out.closure.appliedTours) forgetLiveSeats(t);
  return out;
}

/**
 * Открыть день, закрытый не правилом: прежним календарём, стоп-продажей,
 * переносом. День, который держит правило или Ведар, остаётся закрытым.
 */
export async function openPlainDay(actor: ClosureActor, tourIds: readonly string[], date: string, today: string): Promise<{ outcome: 'opened'; n: number } | { outcome: 'foreign' }> {
  return transaction(async (client) => {
    const tx = client as unknown as Db;
    const ids = [...new Set(tourIds)];
    const tours = await loadClosureTours(actor.partnerIds, ids, today, tx, true);
    if (ids.length === 0 || tours.length !== ids.length) return { outcome: 'foreign' as const };
    return { outcome: 'opened' as const, n: await openUncovered(tx, ids.map((tour_id) => ({ tour_id, date })), null, actor.via) };
  });
}

// ── Календарь месяца ─────────────────────────────────────────────────────────

export const CLOSED_DAYS_MONTH_SQL = `
  SELECT to_char(ta.date, 'YYYY-MM-DD') AS date, COALESCE(ta.closed_by = 'platform', FALSE) AS vedar,
         COALESCE(NULLIF(btrim(ta.cancellation_reason), ''), 'закрыто') AS words, array_agg(ta.operator_tour_id::text ORDER BY ta.operator_tour_id) AS tours
    FROM tour_availability ta
   WHERE ta.operator_tour_id = ANY($1::bigint[]) AND ta.date BETWEEN $2::date AND $3::date AND ta.deleted_at IS NULL AND ta.is_cancelled IS TRUE
   GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`;

/** Закрытые дни туров. Причина Ведара партнёру не цитируется: её писал не он. */
export async function loadClosedDaysOf(tours: readonly ClosureTour[], from: string, to: string, exec: Db = db): Promise<ClosedGroup[]> {
  if (tours.length === 0) return [];
  const { rows } = await exec.query<{ date: string; vedar: boolean; words: string; tours: string[] }>(CLOSED_DAYS_MONTH_SQL, [tours.map((t) => t.id), from, to]);
  return rows.map((r) => ({
    date: r.date, by: r.vedar ? 'vedar' as const : 'partner' as const, reason: r.vedar ? null : reasonOfLabel(r.words),
    words: r.vedar ? 'закрыто Ведаром' : r.words, tours: r.tours.length === tours.length ? 'all' as const : r.tours,
  }));
}

/** Дни с действующими заявками и бронями: у каждого дня — туры. */
export async function loadRequestDays(tours: readonly ClosureTour[], from: string, to: string, exec: Db = db): Promise<Array<{ date: string; tours: string[] }>> {
  const dates: string[] = [];
  for (let d = from; d <= to && dates.length < 62; d = shiftDate(d, 1)) dates.push(d);
  const by = new Map<string, Set<string>>();
  for (const a of await loadAffected(exec, tours, dates)) {
    for (let d = a.date; d <= a.endDate; d = shiftDate(d, 1)) {
      if (d < from || d > to) continue;
      (by.get(d) ?? by.set(d, new Set()).get(d)!).add(a.tourId);
    }
  }
  return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([date, t]) => ({ date, tours: [...t] }));
}

/** Последний день сезона выбранных туров; у кого-то сезон не записан — null: дату называет партнёр. */
export function seasonEndOf(tours: readonly Pick<ClosureTour, 'lastStart'>[], today: string): string | null {
  const ends = tours.map((t) => t.lastStart);
  if (ends.length === 0 || ends.some((e) => e === null)) return null;
  const last = (ends as string[]).reduce((a, b) => (a > b ? a : b));
  return last > closureHorizon(today) ? closureHorizon(today) : last;
}
