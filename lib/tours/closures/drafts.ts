/**
 * Черновик закрытия из чата (#5013): строка `tour_closures` со статусом draft.
 * Номер черновика становится номером закрытия, поэтому второе нажатие той же
 * кнопки второго закрытия не делает. Черновик дат не закрывает.
 */
import { randomUUID } from 'node:crypto';
import { CLOSURE_MAX_TOURS, type ClosureMode, type ClosureReason } from '@/lib/tours/closures/rules';
import { db, loadClosure, loadClosureTours, type Closure, type ClosureActor } from '@/lib/tours/closures/service';

export interface DraftFields {
  scope?: 'all' | 'selected';
  tourIds?: readonly string[];
  mode?: ClosureMode;
  from?: string | null;
  to?: string | null;
  weekdays?: readonly number[];
}

/** Недельной давности черновики никому не нужны: кнопки под ними уже не действуют. */
const SWEEP_SQL = `DELETE FROM tour_closures WHERE partner_id = $1::uuid AND status <> 'applied' AND updated_at < NOW() - INTERVAL '7 days'`;

export async function createDraft(actor: ClosureActor, f: DraftFields): Promise<Closure> {
  const partnerId = actor.partnerIds[0]!;
  const id = randomUUID();
  await db.query(SWEEP_SQL, [partnerId]);
  await db.query(
    `INSERT INTO tour_closures (id, partner_id, scope, tour_ids, mode, date_from, date_to, weekdays, created_via, created_by)
     VALUES ($1::uuid, $2::uuid, $3::text, $4::bigint[], $5::text, $6::date, $7::date, $8::smallint[], $9::text, $10::uuid)`,
    [id, partnerId, f.scope ?? 'all', [...(f.tourIds ?? [])], f.mode ?? 'day', f.from ?? null, f.to ?? null, [...(f.weekdays ?? [])], actor.via, actor.userId],
  );
  const d = await loadClosure(actor, id);
  if (!d) throw new Error('черновик закрытия не прочитан после записи');
  return d;
}

/** Поменять выбор; прежний показ заявок после этого не действует. null — черновика уже нет. */
export async function updateDraft(actor: ClosureActor, d: Closure, f: DraftFields): Promise<Closure | null> {
  const has = (k: keyof DraftFields): boolean => f[k] !== undefined;
  const { rows } = await db.query(
    `UPDATE tour_closures SET scope = $3::text, tour_ids = $4::bigint[], mode = $5::text, date_from = $6::date, date_to = $7::date,
            weekdays = $8::smallint[], seen = NULL, updated_at = NOW()
      WHERE id = $1::uuid AND partner_id = ANY($2::uuid[]) AND status = 'draft' RETURNING id`,
    [d.id, [...actor.partnerIds], f.scope ?? d.scope, [...(f.tourIds ?? d.tourIds)], f.mode ?? d.mode, has('from') ? f.from : d.from, has('to') ? f.to : d.to, [...(f.weekdays ?? d.weekdays)]],
  );
  return rows.length > 0 ? loadClosure(actor, d.id) : null;
}

/** Причина и список заявок, который сейчас покажут. */
export async function markDraft(actor: ClosureActor, id: string, reason: ClosureReason, seen: string): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE tour_closures SET reason = $3::text, seen = $4::text, updated_at = NOW()
      WHERE id = $1::uuid AND partner_id = ANY($2::uuid[]) AND status = 'draft' RETURNING id`, [id, [...actor.partnerIds], reason, seen],
  );
  return rows.length > 0;
}

/** «Отмена» и «Не закрывать». Закрытого не открывает: false — черновика уже нет. */
export async function cancelClosureDraft(actor: ClosureActor, id: string): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE tour_closures SET status = 'cancelled', updated_at = NOW() WHERE id = $1::uuid AND partner_id = ANY($2::uuid[]) AND status = 'draft' RETURNING id`,
    [id, [...actor.partnerIds]],
  );
  return rows.length > 0;
}

/** Отметить или снять тур; `foreign` — тура нет среди своих, `full` — список полон. */
export async function toggleDraftTour(actor: ClosureActor, d: Closure, tourId: string, today: string): Promise<Closure | 'foreign' | 'full' | null> {
  if ((await loadClosureTours(actor.partnerIds, [tourId], today)).length === 0) return 'foreign';
  const was = d.scope === 'selected' ? d.tourIds : [];
  const next = was.includes(tourId) ? was.filter((t) => t !== tourId) : [...was, tourId];
  return next.length > CLOSURE_MAX_TOURS ? 'full' : updateDraft(actor, d, { scope: 'selected', tourIds: next });
}
