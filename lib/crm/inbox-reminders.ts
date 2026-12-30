/**
 * lib/crm/inbox-reminders.ts — напоминание партнёру о входящем без ответа
 * (CRM 1г-2, #2325). Зовёт тот же крон, что напоминания о задачах
 * (`GET /api/cron/crm-reminders`, шаг cron-safety-heartbeat.yml, 30 минут).
 *
 * Правила:
 *  - **Одна ступень — 2 часа.** Бронь, заказ, заявка на машину, приглашение
 *    гиду ждут ответа два часа — партнёру одно сообщение со всеми такими
 *    предметами. Через 24 часа о бронях жилья и проката уже пишет
 *    Watchdog (о брони тура — через 48), поэтому окно здесь — до 24 часов:
 *    старше — его дверь, а не наша.
 *  - **Каких предметов нет и почему.** Заявку на подбор через 2 часа
 *    перераспределяет `leads-followup` (решение владельца 09.10 «лид да
 *    2 часа»); заявку на машину он другим не отдаёт (#2447), поэтому о ней
 *    перевозчику напоминаем здесь (#2862); запрос мест сам истекает через
 *    2 часа; отзыв не ждёт ответа «быстро». Места в машине (снятый товар,
 *    13.10) из напоминаний убраны вместе с ящиком.
 *  - **Тихие часы 21:00–09:00 по Камчатке** — те же, что у задач: ночной
 *    предмет догоняется утром.
 *  - **ПД только в MAX** (`sendPdAlert`): имена клиентов — в MAX, в
 *    Telegram — заглушка без них. Названия туров и жилья — не ПД.
 *  - **Три исхода (§4.0)** — max, telegram_stub, unreachable — пишутся в
 *    `crm_inbox_reminders`; отказ доставки строки не пишет и повторяется.
 *    Не прочитался вид — он назван в отчёте, остальные идут своим ходом.
 */
import { leadReleasedSql } from '@/lib/leads/contact-verify';
import { pool } from '@/lib/db-pool';
import { ROLE_HUB } from '@/lib/auth/role-routes';
import { escapeLine } from '@/lib/text/escape-html';
import { reachForPartner, type PartnerReach } from '@/lib/partners/reach';
import { sendPdAlert, type PdAlertParams, type PdAlertResult } from '@/lib/notifications/pd-alert';
import { isQuietHour } from '@/lib/crm/reminders';
import { INBOX_KIND_LABELS } from '@/lib/crm/inbox-kinds';
import type { SourceKind } from '@/lib/crm/contacts';
import { LEAD_WAITING_STATUSES } from '@/lib/leads/owner-lead-words';
import { cabinetPayload } from '@/lib/chat-cabinet/payload';
import { STAY_ANSWER_HINT, stayAnswerButtons } from '@/lib/stay/owner-answer';
import { INBOX_REMIND_AFTER_MINUTES } from '@/lib/crm/reminder-schedule';

interface Queryable {
  query: typeof pool.query;
}

export const INBOX_REMIND_KINDS = [
  'operator_booking', 'accommodation_booking', 'gear_rental', 'charter_request', 'charter_ride', 'guide_invite', 'stay_request',
] as const;
export type InboxRemindKind = (typeof INBOX_REMIND_KINDS)[number];

/** Через сколько минут ожидания напоминаем — в lib/crm/reminder-schedule: его же называет справка оператора (#3960). */
export { INBOX_REMIND_AFTER_MINUTES };
/** Старше — дверь Watchdog (24 ч для жилья, проката, мест; 48 ч для тура). */
export const INBOX_REMIND_WINDOW_HOURS = 24;
export const INBOX_SHOWN_PER_MESSAGE = 10;

const SITE = 'https://vedarai.ru';

/** Не напоминали ли уже — по этому партнёру и этому предмету. */
function notReminded(partnerExpr: string, kind: InboxRemindKind, idExpr: string): string {
  return `NOT EXISTS (SELECT 1 FROM crm_inbox_reminders r
                       WHERE r.partner_id = ${partnerExpr} AND r.item_kind = '${kind}' AND r.item_id = ${idExpr})`;
}

/** Ждёт ответа дольше ступени, но меньше окна. $1 — «сейчас», $2 — минут, $3 — часов окна. */
function waitedWindow(createdExpr: string): string {
  return `${createdExpr} <= $1::timestamptz - ($2::int * INTERVAL '1 minute')
          AND ${createdExpr} > $1::timestamptz - ($3::int * INTERVAL '1 hour')`;
}

/** Клиент CRM по источнику (`source_kind` ленты, у заявки на машину — `lead`). */
function contactJoin(sourceKind: SourceKind, partnerExpr: string, idExpr: string): string {
  return `LEFT JOIN crm_contact_links cl ON cl.partner_id = ${partnerExpr} AND cl.source_kind = '${sourceKind}' AND cl.source_id = ${idExpr}
          LEFT JOIN crm_contacts cc ON cc.id = cl.contact_id AND cc.partner_id = ${partnerExpr}`;
}

/**
 * По всем партнёрам сразу — крон обходит всех; скоуп партнёра стоит в
 * строке ответа и в записи исхода. Форма строки одна у всех видов.
 */
export const INBOX_REMIND_SQL: Readonly<Record<InboxRemindKind, string>> = {
  operator_booking: `
    SELECT t.operator_id AS partner_id, p.category, b.id::text AS item_id, b.created_at,
           t.title, b.booking_date::text AS item_date, cc.display_name AS contact_name
      FROM operator_bookings b
      JOIN operator_tours t ON t.id = b.operator_tour_id
      JOIN partners p ON p.id = t.operator_id
      ${contactJoin('operator_booking', 't.operator_id', 'b.id::text')}
     WHERE b.booking_status = 'new' AND b.deleted_at IS NULL
       AND ${waitedWindow('b.created_at')}
       AND ${notReminded('t.operator_id', 'operator_booking', 'b.id::text')}`,

  accommodation_booking: `
    SELECT a.partner_id, p.category, ab.id::text AS item_id, ab.created_at,
           a.name AS title, ab.check_in_date::text AS item_date, cc.display_name AS contact_name
      FROM accommodation_bookings ab
      JOIN accommodations a ON a.id = ab.accommodation_id
      JOIN partners p ON p.id = a.partner_id
      ${contactJoin('accommodation_booking', 'a.partner_id', 'ab.id::text')}
     WHERE ab.status = 'pending'
       AND ${waitedWindow('ab.created_at')}
       AND ${notReminded('a.partner_id', 'accommodation_booking', 'ab.id::text')}`,

  gear_rental: `
    SELECT gi.partner_id, p.category, gr.id::text AS item_id, gr.created_at,
           gi.name AS title, gr.start_date::text AS item_date, cc.display_name AS contact_name
      FROM gear_rentals gr
      JOIN gear_items gi ON gi.id = gr.gear_id
      JOIN partners p ON p.id = gi.partner_id
      ${contactJoin('gear_rental', 'gi.partner_id', 'gr.id::text')}
     WHERE gr.status = 'pending'
       AND ${waitedWindow('gr.created_at')}
       AND ${notReminded('gi.partner_id', 'gear_rental', 'gr.id::text')}`,

  // Заявка на машину (#2862): ждёт, пока перевозчик не ответил кнопкой
  // (partner_answered) и не написал заказчику (1350) — то же «ждёт», что у
  // вида charter_request в lib/crm/inbox-sql. Направление — слова заказчика:
  // в MAX оно идёт как есть (там и его имя), в заглушку Telegram не идёт.
  charter_request: `
    SELECT l.operator_id AS partner_id, p.category, l.id::text AS item_id, l.created_at,
           COALESCE(NULLIF(btrim(l.source_data->>'destination'), ''), NULLIF(btrim(l.route_title), '')) AS title,
           NULLIF(btrim(l.source_data->>'date_from'), '') AS item_date, cc.display_name AS contact_name
      FROM leads l
      JOIN partners p ON p.id = l.operator_id
      ${contactJoin('lead', 'l.operator_id', 'l.id::text')}
     WHERE l.is_self = FALSE AND ${leadReleasedSql('l')} AND l.source_data->>'kind' = 'charter'
       AND l.status IN (${LEAD_WAITING_STATUSES.map((s) => `'${s}'`).join(', ')})
       AND NOT EXISTS (SELECT 1 FROM lead_activity_log a WHERE a.lead_id = l.id AND a.action = 'partner_answered')
       AND NOT EXISTS (SELECT 1 FROM request_messages m WHERE m.lead_id = l.id AND m.author = 'owner')
       AND ${waitedWindow('COALESCE(l.contact_verified_at, l.created_at)')}
       AND ${notReminded('l.operator_id', 'charter_request', 'l.id::text')}`,

  // «Поездка состоялась?» (#2862 этап B): вопрос «создан» в полночь по
  // Камчатке после последнего дня поездки (то же правило, что у вида
  // charter_ride в lib/crm/inbox-sql) — напоминание уходит утром следующего
  // дня, когда кончатся тихие часы. Только по заявке с ответом «Беру» и без
  // записанного исхода.
  charter_ride: `
    SELECT l.operator_id AS partner_id, p.category, l.id::text AS item_id,
           ((d.last_day + 1)::timestamp AT TIME ZONE 'Asia/Kamchatka') AS created_at,
           COALESCE(NULLIF(btrim(l.source_data->>'destination'), ''), NULLIF(btrim(l.route_title), '')) AS title,
           NULLIF(btrim(l.source_data->>'date_from'), '') AS item_date, cc.display_name AS contact_name
      FROM leads l
      JOIN partners p ON p.id = l.operator_id
      CROSS JOIN LATERAL (
        SELECT COALESCE(
                 CASE WHEN l.source_data->>'date_to' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (l.source_data->>'date_to')::date END,
                 CASE WHEN l.source_data->>'date_from' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (l.source_data->>'date_from')::date END
               ) AS last_day
      ) d
      ${contactJoin('lead', 'l.operator_id', 'l.id::text')}
     WHERE l.is_self = FALSE AND ${leadReleasedSql('l')} AND l.source_data->>'kind' = 'charter' AND d.last_day IS NOT NULL
       AND EXISTS (SELECT 1 FROM lead_activity_log t
                    WHERE t.lead_id = l.id AND t.action = 'partner_answered' AND t.details->>'answer' = 'take')
       AND NOT EXISTS (SELECT 1 FROM lead_activity_log a WHERE a.lead_id = l.id AND a.action = 'ride_outcome')
       AND ${waitedWindow(`((d.last_day + 1)::timestamp AT TIME ZONE 'Asia/Kamchatka')`)}
       AND ${notReminded('l.operator_id', 'charter_ride', 'l.id::text')}`,

  guide_invite: `
    SELECT i.guide_partner_id AS partner_id, p.category, i.id::text AS item_id, i.created_at,
           op.name AS title, NULL::text AS item_date, NULL::text AS contact_name
      FROM guide_operator_invites i
      JOIN partners p ON p.id = i.guide_partner_id
      JOIN partners op ON op.id = i.operator_id
     WHERE i.status = 'pending'
       AND ${waitedWindow('i.created_at')}
       AND ${notReminded('i.guide_partner_id', 'guide_invite', 'i.id::text')}`,

  // Заявка хозяину жилья (1206, 30.10): ждёт, пока хозяин не ответил кнопкой
  // (owner_answer, 1359) и не написал гостю в переписке (1349) — то же «ждёт»,
  // что у вида stay_request в lib/crm/inbox-sql, и пока не наступил заезд.
  stay_request: `
    SELECT a.partner_id, p.category, s.id::text AS item_id, s.created_at,
           a.name AS title, s.check_in_date::text AS item_date, cc.display_name AS contact_name
      FROM stay_requests s
      JOIN accommodations a ON a.id = s.accommodation_id
      JOIN partners p ON p.id = a.partner_id
      ${contactJoin('stay_request', 'a.partner_id', 's.id::text')}
     WHERE s.owner_answer IS NULL
       AND s.check_in_date >= ($1::timestamptz AT TIME ZONE 'Asia/Kamchatka')::date
       AND NOT EXISTS (SELECT 1 FROM request_messages m WHERE m.stay_request_id = s.id AND m.author = 'owner')
       AND ${waitedWindow('s.created_at')}
       AND ${notReminded('a.partner_id', 'stay_request', 's.id::text')}`,
};

/** Исход — одной строкой на предмет; повтор и гонка двух прогонов безвредны. */
export const MARK_INBOX_REMINDED_SQL = `
  INSERT INTO crm_inbox_reminders (partner_id, item_kind, item_id, channel)
  SELECT $1, u.kind, u.id, $4
    FROM unnest($2::text[], $3::text[]) AS u(kind, id)
  ON CONFLICT (partner_id, item_kind, item_id) DO NOTHING`;

export interface WaitingRow {
  partner_id: string;
  category: string;
  item_id: string;
  created_at: Date;
  title: string | null;
  item_date: string | null;
  contact_name: string | null;
}

type Item = WaitingRow & { kind: InboxRemindKind };

export function inboxUrl(category: string): string {
  const hub = ROLE_HUB[category];
  return hub ? `${SITE}${hub}/inbox` : `${SITE}/hub`;
}

function shortDate(iso: string | null): string | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [, m, d] = iso.split('-');
  return `${d}.${m}`;
}

/**
 * Сообщение партнёру. `text` — с именами клиентов, уходит только в MAX;
 * `stub` — без них, для Telegram. Всё из базы экранируется: HTML разбирает
 * мессенджер, а названия и имена вводили люди.
 */
export function inboxReminderMessage(items: readonly Item[]): Pick<PdAlertParams, 'text' | 'stub' | 'buttons'> {
  const n = items.length;
  const head = `<b>Ждут ответа больше 2 часов: ${n}</b>`;
  const lines = items.slice(0, INBOX_SHOWN_PER_MESSAGE).map((it) => {
    const what = it.title ? ` «${escapeLine(it.title)}»` : '';
    const when = shortDate(it.item_date);
    const who = it.contact_name ? ` — ${escapeLine(it.contact_name)}` : '';
    return `• ${INBOX_KIND_LABELS[it.kind]}${what}${when ? ` · ${when}` : ''}${who}`;
  });
  const rest = n - lines.length;
  if (rest > 0) lines.push(`…и ещё ${rest}`);
  // Одна заявка на жильё — ответить можно прямо здесь, теми же тремя кнопками,
  // что под самой заявкой (lib/stay/owner-answer, 30.10): хозяину «Кутхи»
  // кабинет не нужен. Несколько предметов — кнопки в карточках «Входящих».
  const only = n === 1 ? items[0] : undefined;
  const direct = only?.kind === 'stay_request' ? (stayAnswerButtons(only.item_id) ?? []) : [];
  return {
    text: [head, ...lines, ...(direct.length ? ['', STAY_ANSWER_HINT] : [])].join('\n'),
    stub: `${head}\nЧто именно — в кабинете, во «Входящих»: имена клиентов в Telegram не пересылаются.`,
    // «Входящие в чате» — кабинет в чате (lib/chat-cabinet), карточки с
    // кнопками ответа. Кнопка-действие — только в MAX: из заглушки Telegram
    // sendPdAlert её убирает, там остаётся ссылка.
    buttons: [
      ...direct,
      { text: 'Входящие в чате', payload: cabinetPayload.openInbox() },
      { text: 'Открыть входящие', url: inboxUrl(items[0]?.category ?? '') },
    ],
  };
}

export interface InboxReminderReport {
  quiet: boolean;
  /** Предметов, о которых пора напомнить. */
  due: number;
  partners: number;
  sent_max: number;
  sent_stub: number;
  unreachable: number;
  failed: number;
  reach_unknown: number;
  /** Виды, которые не прочитались: о них в этом прогоне не напомнили. */
  failed_kinds: InboxRemindKind[];
}

export interface InboxReminderDeps {
  db?: Queryable;
  reach?: (partnerId: string) => Promise<PartnerReach | null>;
  send?: (p: PdAlertParams) => Promise<PdAlertResult>;
}

const CHANNEL_OF = { max: 'max', 'telegram-stub': 'telegram_stub' } as const;

export async function runInboxReminders(now: Date, deps: InboxReminderDeps = {}): Promise<InboxReminderReport> {
  const db = deps.db ?? pool;
  const reach = deps.reach ?? reachForPartner;
  const send = deps.send ?? sendPdAlert;
  const report: InboxReminderReport = {
    quiet: false, due: 0, partners: 0, sent_max: 0, sent_stub: 0, unreachable: 0, failed: 0, reach_unknown: 0, failed_kinds: [],
  };
  if (isQuietHour(now)) return { ...report, quiet: true };

  const params = [now.toISOString(), INBOX_REMIND_AFTER_MINUTES, INBOX_REMIND_WINDOW_HOURS];
  const settled = await Promise.allSettled(
    INBOX_REMIND_KINDS.map((k) => db.query<WaitingRow>(INBOX_REMIND_SQL[k], params)),
  );
  const items: Item[] = [];
  settled.forEach((r, i) => {
    const kind = INBOX_REMIND_KINDS[i];
    if (r.status === 'fulfilled') items.push(...r.value.rows.map((row) => ({ ...row, kind })));
    else {
      const code = (r.reason as { code?: string })?.code ?? 'нет SQLSTATE';
      console.error(`[crm-inbox-reminders] ${kind} не прочитан, SQLSTATE`, code);
      report.failed_kinds.push(kind);
    }
  });
  report.due = items.length;

  const byPartner = new Map<string, Item[]>();
  for (const it of items) {
    const list = byPartner.get(it.partner_id);
    if (list) list.push(it);
    else byPartner.set(it.partner_id, [it]);
  }
  report.partners = byPartner.size;

  const mark = (partnerId: string, list: Item[], channel: 'max' | 'telegram_stub' | 'unreachable') =>
    db.query(MARK_INBOX_REMINDED_SQL, [partnerId, list.map((i) => i.kind), list.map((i) => i.item_id), channel]);

  for (const [partnerId, list] of byPartner) {
    // Дольше всех ждёт — первым в сообщении.
    list.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    const to = await reach(partnerId);
    if (!to) {
      report.reach_unknown += 1;
      continue;
    }
    if (!to.reachable) {
      await mark(partnerId, list, 'unreachable');
      report.unreachable += 1;
      continue;
    }
    const res = await send({ ...inboxReminderMessage(list), to: { maxChatId: to.maxChatId, telegramChatId: to.telegramChatId } });
    if (res.channel === 'none') {
      console.error('[crm-inbox-reminders] напоминание не доставлено, повтор в следующем прогоне:', res.reason);
      report.failed += 1;
      continue;
    }
    await mark(partnerId, list, CHANNEL_OF[res.channel]);
    if (res.channel === 'max') report.sent_max += 1;
    else report.sent_stub += 1;
  }
  return report;
}
