/**
 * Модерация правок тура: очередь администратора и решение (план готовности
 * 23.11, этап 4).
 *
 * Одобрение применяет правку к живой строке ТОЙ ЖЕ функцией, которой тур
 * пишется всегда (lib/tours/tour-write): тип колонки, главное фото и сброс
 * чисел условий отмены не расходятся с обычной записью.
 *
 * Гонка «одобрение против новой правки» закрыта сверкой: администратор
 * одобряет то, что видел. Список отдаёт отпечаток содержания (`seen`),
 * решение его возвращает; владелец успел дописать — отпечаток другой, исход
 * `changed`, ничего не применено.
 *
 * Карточка очереди несёт пробелы тура, запреты и статус профиля владельца, а
 * решение судит публикацию тем же правилом (lib/tours/moderation-gate, #3959):
 * без календаря и без сезона, как и при неодобренном профиле, публикация не
 * одобряется; правку тура на сайте эти причины не запирают.
 *
 * Подключают только двери администратора: здесь `node:crypto`.
 */
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool } from '@/lib/db-pool';
import { draftMayApply } from '@/lib/moderation/gate';
import { writeTourPatch, type TourPatchInput } from '@/lib/tours/tour-write';
import {
  MODERATED_TOUR_COLUMNS, TOUR_FIELD_LABELS, TOUR_PHOTO_FIELDS,
  canonicalJson, effectiveContent, mainPlaceIdsOf, routeIdsOf, tourEditChanges, tourValueText,
  type ModeratedTourColumn, type PendingTourEdit, type TourContentLine, type TourContentPatch, type TourValueContext,
} from '@/lib/tours/moderation';
import { MainPlaceRejected } from '@/lib/tours/main-place';
import { cleanPatch, fieldsOf, isoTime as iso, loadPlaceNames, loadRouteNames } from '@/lib/tours/moderation-read';
import { photoAddressesOf, rejectedPhotoAddresses } from '@/lib/tours/photo-address';
import { cleanProposedBy, proposedByWords, splitByAuthor } from '@/lib/tours/automaton';
import { LIVE_CONTENT_COLUMNS } from '@/lib/tours/moderation-store';
import { keepsScheduleSql } from '@/lib/tours/schedule';
import { tourModerationGate, type TourGap } from '@/lib/tours/moderation-gate';
import { loadSimilarTours } from '@/lib/tours/similar-tours';

function sqlState(err: unknown): string {
  return (err as { code?: string })?.code ?? 'нет';
}

/** Отпечаток того, что станет витриной после одобрения. */
export function seenToken(live: Record<string, unknown>, patch: TourContentPatch, wantsPublish: boolean): string {
  const body = canonicalJson({ content: effectiveContent(live, patch), publish: wantsPublish });
  return createHash('sha256').update(body).digest('hex');
}

// ─── Очередь администратора ───────────────────────────────────────────────────

type LiveRow = Record<string, unknown> & { title: string; is_published: boolean | null };

interface PendingListRow extends LiveRow {
  e_id: string;
  e_tour_id: string;
  e_partner_id: string;
  e_patch: unknown;
  e_proposed_by: unknown;
  e_wants_publish: boolean;
  e_updated_at: Date | string;
  partner_name: string;
  partner_category: string | null;
  partner_profile_status: string | null;
  partner_has_contact: boolean;
  has_schedule: boolean;
}

/**
 * В профиле владельца записан контакт: `contacts` — объект, и хоть одно
 * значение в нём — непустая строка или число. NULL — «контакта нет».
 *
 * Не копия условия лент витрин (`p.contacts::text <> '{}'`): у колонки
 * умолчание `'[]'`, и то условие считает пустой массив контактом — карточка
 * сказала бы «пробела нет» у профиля без единого телефона.
 */
const PARTNER_HAS_CONTACT_SQL = `COALESCE(jsonb_typeof(p.contacts) = 'object'
      AND jsonb_path_exists(p.contacts, '$.* ? ((@.type() == "string" && @ like_regex "[^[:space:]]") || @.type() == "number")'), FALSE)`;

function photosOf(v: unknown): string[] {
  if (typeof v === 'string') return v.trim() ? [v] : [];
  return Array.isArray(v) ? v.filter((p): p is string => typeof p === 'string' && p.trim().length > 0) : [];
}

function contentLines(content: Record<ModeratedTourColumn, unknown>, ctx: TourValueContext): TourContentLine[] {
  return MODERATED_TOUR_COLUMNS.map((field) => ({
    field,
    label: TOUR_FIELD_LABELS[field],
    text: tourValueText(field, content[field], ctx),
    ...(TOUR_PHOTO_FIELDS.includes(field) ? { photos: photosOf(content[field]) } : {}),
  }));
}

export async function listPendingTourEdits(): Promise<{ outcome: 'ok'; edits: PendingTourEdit[] } | { outcome: 'db_error' }> {
  try {
    const { rows } = await pool.query<PendingListRow>(
      `SELECT e.id::text AS e_id, e.tour_id::text AS e_tour_id, e.partner_id::text AS e_partner_id,
              e.patch AS e_patch, e.proposed_by AS e_proposed_by,
              e.wants_publish AS e_wants_publish, e.updated_at AS e_updated_at,
              p.name AS partner_name, p.category AS partner_category,
              p.profile_status AS partner_profile_status,
              ${PARTNER_HAS_CONTACT_SQL} AS partner_has_contact,
              ${keepsScheduleSql('ot.id')} AS has_schedule,
              ot.is_published, ${LIVE_CONTENT_COLUMNS}
         FROM operator_tour_edits e
         JOIN operator_tours ot ON ot.id = e.tour_id AND ot.deleted_at IS NULL
         JOIN partners p ON p.id = e.partner_id
        WHERE e.moderation_status = 'pending'
        ORDER BY e.created_at ASC
        LIMIT 200`,
    );
    // Главное место в карточке — именем: одно чтение на всю очередь. Не
    // прочиталось — карточки говорят «название не прочитано», очередь цела.
    const placeNames = await loadPlaceNames(mainPlaceIdsOf(...rows.flatMap((row) => [row, cleanPatch(row.e_patch)])));
    const routeNames = await loadRouteNames(routeIdsOf(...rows.flatMap((row) => [row, cleanPatch(row.e_patch)])));
    const ctx: TourValueContext = { placeNames, routeNames };
    // Похожие туры — одним запросом на всю очередь (#3959): название, цена и
    // главное место — какими они станут после одобрения. Не прочитались —
    // карточки говорят «не прочитано», очередь цела.
    const similar = await loadSimilarTours(rows.map((row) => {
      const content = effectiveContent(row, cleanPatch(row.e_patch));
      const price = Number(content.base_price);
      return {
        editId: row.e_id, tourId: row.e_tour_id, partnerId: row.e_partner_id,
        title: typeof content.title === 'string' ? content.title : null,
        price: Number.isFinite(price) && price > 0 ? price : null,
        mainPlaceId: typeof content.main_place_id === 'string' && content.main_place_id ? content.main_place_id : null,
        routeId: typeof content.route_id === 'string' && content.route_id ? content.route_id : null,
      };
    }));
    const edits = rows.map((row): PendingTourEdit => {
      const patch = cleanPatch(row.e_patch);
      const wantsPublish = row.e_wants_publish === true && row.is_published !== true;
      const content = effectiveContent(row, patch);
      const kind = wantsPublish ? 'publish' : 'edit';
      // Пробелы, запреты и статус профиля — тем же правилом, что судит решение.
      const gate = tourModerationGate({
        tourId: row.e_tour_id, kind, content, hasSchedule: row.has_schedule === true,
        profileStatus: row.partner_profile_status, hasOperatorContact: row.partner_has_contact === true,
      });
      return {
        id: row.e_id,
        tourId: row.e_tour_id,
        tourTitle: String(content.title ?? row.title ?? ''),
        partnerId: row.e_partner_id,
        partnerName: row.partner_name,
        partnerCategory: row.partner_category,
        kind,
        // Чьё предложение — в строке диффа: поле автомата администратор
        // одобряет, зная, что владелец его не присылал.
        changes: tourEditChanges(row, patch, { ...ctx, proposedBy: proposedByWords(cleanProposedBy(row.e_proposed_by)) }),
        content: contentLines(content, ctx),
        seen: seenToken(row, patch, wantsPublish),
        since: iso(row.e_updated_at) ?? '',
        gaps: gate.gaps,
        blockers: gate.blockers,
        profileStatus: gate.profileStatus,
        similar: similar === null ? null : (similar.get(row.e_id) ?? []),
      };
    });
    return { outcome: 'ok', edits };
  } catch (err) {
    console.error('[tour-edit] очередь правок не прочитана, SQLSTATE', sqlState(err));
    return { outcome: 'db_error' };
  }
}

// ─── Решение ──────────────────────────────────────────────────────────────────

export type DecideTourEdit =
  | {
      outcome: 'approved' | 'rejected';
      partnerId: string;
      tourId: string;
      title: string;
      fields: ModeratedTourColumn[];
      /** Одобрение поставило тур на витрину впервые. */
      published: boolean;
      /** Правка просила первую публикацию (у отказа — «тур не опубликован»). */
      askedPublish: boolean;
      /** Поля, предложенные автоматом платформы: владелец их не присылал. */
      automatonFields: ModeratedTourColumn[];
      /** Категория карточки владельца — в какой кабинет вести из сообщения. */
      partnerCategory: string | null;
    }
  | { outcome: 'already' }
  | { outcome: 'changed' }
  /** В правке новый адрес снимка, который не снимок: одобрить нельзя, только вернуть. */
  | { outcome: 'bad_photo' }
  /** Главное место из правки скрыто или слито, пока правка ждала: одобрить нельзя. */
  | { outcome: 'place_gone' }
  /**
   * Публикацию одобрить нельзя (#3959): нет ни календаря, ни сезона либо
   * профиль владельца не одобрен. Тур не изменён, правка ждёт.
   */
  | { outcome: 'blocked'; blockers: TourGap[] }
  /**
   * Пакет (#3959): правка другой компании или не первая публикация — в пакет
   * не входит, ничего не применено.
   */
  | { outcome: 'not_in_batch' }
  | { outcome: 'not_found' }
  | { outcome: 'db_error' };

interface LockedEdit {
  id: string;
  tour_id: string;
  partner_id: string;
  patch: unknown;
  proposed_by: unknown;
  wants_publish: boolean;
  moderation_status: string;
  partner_category: string | null;
}

const LOCK_EDIT_SQL = `SELECT e.id::text AS id, e.tour_id::text AS tour_id, e.partner_id::text AS partner_id,
          e.patch, e.proposed_by, e.wants_publish, e.moderation_status,
          (SELECT p.category FROM partners p WHERE p.id = e.partner_id) AS partner_category
     FROM operator_tour_edits e
    WHERE e.id = $1::uuid
    FOR UPDATE OF e`;

const LOCK_TOUR_SQL = `SELECT ot.is_published, ${LIVE_CONTENT_COLUMNS}
     FROM operator_tours ot
    WHERE ot.id = $1::bigint AND ot.deleted_at IS NULL
    FOR UPDATE`;

/** Календарь тура — общим правилом (lib/tours/schedule). */
const SCHEDULE_SQL = `SELECT ${keepsScheduleSql('ot.id')} AS has_schedule
     FROM operator_tours ot
    WHERE ot.id = $1::bigint`;

/**
 * Профиль владельца для запрета публикации. FOR SHARE: пока одобрение идёт,
 * профиль не перевели в другой статус — решение судит тот статус, что будет
 * у профиля в момент фиксации.
 */
const PARTNER_GATE_SQL = `SELECT p.profile_status, ${PARTNER_HAS_CONTACT_SQL} AS has_contact
     FROM partners p
    WHERE p.id = $1::uuid
    FOR SHARE`;

const DECIDE_SQL = `UPDATE operator_tour_edits
      SET moderation_status = $2::varchar,
          moderation_reason = $3::text,
          moderated_at = NOW(),
          moderated_by = $4::uuid,
          live_before = $5::jsonb,
          updated_at = NOW()
    WHERE id = $1::uuid AND moderation_status = 'pending'
    RETURNING id`;

/**
 * Решение по правке. Одобрение — одно действие: правка применяется к живой
 * строке и черновик закрывается в одной транзакции. Отказ живую строку не
 * трогает.
 */
export async function decideTourEdit(opts: {
  id: string;
  action: 'approve' | 'reject';
  reason: string | null;
  moderatedBy: string | null;
  /** Отпечаток из списка. Одобрение без него или при расхождении не применяется. */
  seen: string | null;
  /**
   * Пакетное одобрение туров одной компании на первичной загрузке (#3959):
   * правка обязана быть этой компании и просить первую публикацию.
   */
  batchOf?: string;
}): Promise<DecideTourEdit> {
  const next = opts.action === 'approve' ? 'approved' : 'rejected';
  if (opts.action === 'approve' && !draftMayApply(next)) return { outcome: 'db_error' };

  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    console.error('[tour-edit] соединение не взято, SQLSTATE', sqlState(err));
    return { outcome: 'db_error' };
  }
  try {
    await client.query('BEGIN');
    const edit = (await client.query<LockedEdit>(LOCK_EDIT_SQL, [opts.id])).rows[0];
    if (!edit) {
      await client.query('ROLLBACK');
      return { outcome: 'not_found' };
    }
    if (edit.moderation_status !== 'pending') {
      await client.query('ROLLBACK');
      return { outcome: 'already' };
    }
    const live = (await client.query<LiveRow>(LOCK_TOUR_SQL, [edit.tour_id])).rows[0];
    if (!live) {
      // Тур удалён, пока правка ждала: применять не к чему.
      await client.query('ROLLBACK');
      return { outcome: 'not_found' };
    }
    const patch = cleanPatch(edit.patch);
    const fields = fieldsOf(patch);
    const wantsPublish = edit.wants_publish === true && live.is_published !== true;
    if (opts.batchOf !== undefined && (edit.partner_id !== opts.batchOf || !wantsPublish)) {
      await client.query('ROLLBACK');
      return { outcome: 'not_in_batch' };
    }
    const title = String((patch.title as string | undefined) ?? live.title ?? '');
    const base = {
      partnerId: edit.partner_id, tourId: edit.tour_id, fields,
      askedPublish: wantsPublish, partnerCategory: edit.partner_category,
      automatonFields: splitByAuthor(fields, cleanProposedBy(edit.proposed_by)).automaton,
    };

    if (opts.action === 'reject') {
      const done = await client.query(DECIDE_SQL, [edit.id, 'rejected', opts.reason, opts.moderatedBy, null]);
      if (done.rows.length !== 1) {
        await client.query('ROLLBACK');
        return { outcome: 'already' };
      }
      await client.query('COMMIT');
      return { outcome: 'rejected', ...base, title: String(live.title ?? ''), published: false };
    }

    if (opts.seen === null || opts.seen !== seenToken(live, patch, wantsPublish)) {
      await client.query('ROLLBACK');
      return { outcome: 'changed' };
    }
    // Одобрение не ставит на сайт «снимок», который снимком не является
    // (перепроверка 23.11): черновик мог лечь до правила двери. Адрес, уже
    // стоящий у тура, одобрение не судит — оно его не добавляет.
    if (rejectedPhotoAddresses(photoAddressesOf(patch), new Set(photoAddressesOf(live))).length > 0) {
      await client.query('ROLLBACK');
      return { outcome: 'bad_photo' };
    }
    // Публикацию судят сезон и профиль (#3959). Правку тура на сайте — нет:
    // старые туры живут по правилу 08.10, витрина и живые туры не меняются.
    if (wantsPublish) {
      const schedule = (await client.query<{ has_schedule: boolean }>(SCHEDULE_SQL, [edit.tour_id])).rows[0];
      const partner = (await client.query<{ profile_status: string | null; has_contact: boolean }>(PARTNER_GATE_SQL, [edit.partner_id])).rows[0];
      const gate = tourModerationGate({
        tourId: edit.tour_id, kind: 'publish', content: effectiveContent(live, patch),
        hasSchedule: schedule?.has_schedule === true,
        profileStatus: partner?.profile_status ?? null, hasOperatorContact: partner?.has_contact === true,
      });
      if (gate.blockers.length > 0) {
        await client.query('ROLLBACK');
        return { outcome: 'blocked', blockers: gate.blockers };
      }
    }
    const input = { ...patch, ...(wantsPublish ? { is_published: true } : {}) } as TourPatchInput;
    if (Object.keys(input).length > 0) {
      const applied = await writeTourPatch(client, { tourId: edit.tour_id, ownerId: null, input, current: live });
      // «Пусто» — тур уже такой, как просили (связь перенесло слияние маршрутов): решение записываем.
      if (applied.outcome === 'not_found') {
        await client.query('ROLLBACK');
        console.error('[tour-edit] живая строка тура не обновлена, исход', applied.outcome);
        return { outcome: 'db_error' };
      }
    }
    const liveBefore: Record<string, unknown> = {};
    for (const f of fields) liveBefore[f] = live[f] ?? null;
    const done = await client.query(DECIDE_SQL, [edit.id, 'approved', null, opts.moderatedBy, JSON.stringify(liveBefore)]);
    if (done.rows.length !== 1) {
      await client.query('ROLLBACK');
      return { outcome: 'already' };
    }
    await client.query('COMMIT');
    return { outcome: 'approved', ...base, title, published: wantsPublish };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    // Место, выбранное владельцем, к одобрению скрыли или слили в другое:
    // это не сбой базы, а правка, которую уже нельзя применить.
    if (err instanceof MainPlaceRejected) return { outcome: 'place_gone' };
    console.error('[tour-edit] решение по правке не записано, SQLSTATE', sqlState(err));
    return { outcome: 'db_error' };
  } finally {
    client.release();
  }
}
