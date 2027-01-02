/**
 * «Сообщить, когда появится выезд» (#5034, часть 2). Турист сохранил тур, выбрал
 * дни поездки, а выезда в эти дни нет. Раз в сутки проверяем те же дни тем же
 * правилом, что каталог и избранное (lib/tours/trip-dates), и пишем один раз.
 *
 * Исход «появился» двойной, как в избранном: выезд из календаря с датой либо
 * «дату подтвердит оператор». Отказ чтения — не «выезда нет»: просьба остаётся
 * и ждёт следующего прогона (§4.0). Числа мест в сообщении нет.
 *
 * Куда и чем писать — lib/wishlist/notice-delivery. Данных туриста в тексте нет.
 * Сторожа: tests/unit/wishlist-departure-notice.test.tsx,
 * tests/integration/tourist-cabinet.pg.test.ts.
 */
import { pool } from '@/lib/db-pool';
import { getPublicBaseUrl } from '@/lib/config';
import { kamchatkaDate } from '@/lib/analytics/kamchatka-day';
import { TOURIST_TG_CHAT_SQL } from '@/lib/notifications/tourist-telegram';
import { oneLine } from '@/lib/security/one-line';
import { loadToursForTrip } from '@/lib/tours/trip-dates';
import { tripLabel, type TripWindow } from '@/lib/tours/trip-window';
import { wishlistHref } from '@/lib/wishlist/contract';
import { deliverNotice, noticeChannels, type Contacts, type NoticeChannel } from '@/lib/wishlist/notice-delivery';

/** За сколькими разными поездками следим у одного человека. */
export const MAX_TRIPS_PER_PERSON = 5;
/** Туров в одном сообщении; остальные — в избранном. */
const MAX_TOURS_IN_TEXT = 10;
/** Прогон не начинает новое сообщение позже: у вызова крона предел 120 секунд. */
const RUN_BUDGET_MS = 90_000;

const CONTACTS = `u.max_user_id::text AS max_user_id, (${TOURIST_TG_CHAT_SQL})::text AS tg_chat_id, u.email`;

export const CONTACTS_SQL = `SELECT ${CONTACTS} FROM users u WHERE u.id = $1`;

/** Дни других поездок, за которыми уже следим: `$1` — анкета, `$2`, `$3` — новые дни. */
export const OTHER_TRIPS_SQL = `
  SELECT COUNT(DISTINCT (notify_from, notify_to))::int AS n
    FROM tourist_wishlist
   WHERE tourist_id = $1 AND notify_on_availability AND notify_from IS NOT NULL
     AND (notify_from, notify_to) <> ($2::date, $3::date)`;

export const ASK_NOTICE_SQL = `
  UPDATE tourist_wishlist
     SET notify_on_availability = TRUE, notify_from = $3::date, notify_to = $4::date,
         notify_try_at = NULL, notified_at = NULL
   WHERE tourist_id = $1 AND item_type = 'tour' AND item_id = $2`;

export const CANCEL_NOTICE_SQL = `
  UPDATE tourist_wishlist
     SET notify_on_availability = FALSE, notify_from = NULL, notify_to = NULL, notify_try_at = NULL
   WHERE tourist_id = $1 AND item_type = 'tour' AND item_id = $2`;

export type AskResult =
  | { ok: true; channel: NoticeChannel }
  | { ok: false; why: 'no_channel' | 'too_many' | 'not_saved' };

export async function askDepartureNotice(userId: string, profileId: string, tourId: string, trip: TripWindow): Promise<AskResult> {
  const contacts = await pool.query<Contacts>(CONTACTS_SQL, [userId]);
  const channel = contacts.rows[0] ? noticeChannels(contacts.rows[0])[0] : undefined;
  if (!channel) return { ok: false, why: 'no_channel' };
  const other = await pool.query<{ n: number }>(OTHER_TRIPS_SQL, [profileId, trip.from, trip.to]);
  if ((other.rows[0]?.n ?? 0) >= MAX_TRIPS_PER_PERSON) return { ok: false, why: 'too_many' };
  const saved = await pool.query(ASK_NOTICE_SQL, [profileId, tourId, trip.from, trip.to]);
  return saved.rowCount ? { ok: true, channel } : { ok: false, why: 'not_saved' };
}

export async function cancelDepartureNotice(profileId: string, tourId: string): Promise<boolean> {
  return ((await pool.query(CANCEL_NOTICE_SQL, [profileId, tourId])).rowCount ?? 0) > 0;
}

// ── Крон ────────────────────────────────────────────────────────────────────

/** Поездка прошла — следить не за чем. `$1` — сегодня по Камчатке. */
export const EXPIRE_SQL = `
  UPDATE tourist_wishlist SET notify_on_availability = FALSE
   WHERE notify_on_availability AND notify_to < $1::date`;

export const WAITING_SQL = `
  SELECT w.id::text AS id, w.tourist_id::text AS person, w.item_id AS tour_id, ot.title,
         w.notify_from::text AS "from", w.notify_to::text AS "to", ${CONTACTS}
    FROM tourist_wishlist w
    JOIN tourist_profiles tp ON tp.id = w.tourist_id
    JOIN users u ON u.id = tp.user_id
    JOIN operator_tours ot ON ot.id::text = w.item_id
   WHERE w.notify_on_availability AND w.item_type = 'tour'
     AND w.notify_from IS NOT NULL AND w.notify_to >= $1::date
   ORDER BY w.notify_from, w.notify_to, w.tourist_id, w.created_at`;

/** Взять просьбы в работу: второй прогон в тот же час их не получит. Дни в условии: просьбу могли сменить или снять, пока читался каталог. */
export const TAKE_SQL = `
  UPDATE tourist_wishlist SET notify_try_at = now()
   WHERE id = ANY($1::uuid[]) AND notify_on_availability
     AND notify_from = $2::date AND notify_to = $3::date
     AND (notify_try_at IS NULL OR notify_try_at < now() - interval '1 hour')
  RETURNING id::text AS id`;

/** Сообщение ушло. Дни в условии: человек мог тем временем попросить о других. */
export const DONE_SQL = `
  UPDATE tourist_wishlist SET notify_on_availability = FALSE, notified_at = now()
   WHERE id = ANY($1::uuid[]) AND notify_from = $2::date AND notify_to = $3::date`;

interface Waiting extends Contacts { id: string; person: string; tour_id: string; title: string; from: string; to: string }
export interface FoundTour { id: string; title: string; /** null — дату подтвердит оператор. */ date: string | null }

const tourUrl = (t: FoundTour): string => `${getPublicBaseUrl()}${wishlistHref('tour', t.id)}${t.date ? `?date=${t.date}` : ''}`;
const when = (t: FoundTour): string =>
  t.date ? `выезд ${tripLabel({ from: t.date, to: t.date })}` : 'дату в эти дни подтвердит оператор';

const ASKED = 'Вы просили сообщить об этом в избранном. Это разовое сообщение.';
const NOT_BOOKED = 'Место не забронировано: оставьте заявку, её подтвердит оператор.';

export function noticeSubject(trip: TripWindow): string {
  return `Тур из избранного: можно поехать ${tripLabel(trip)}`;
}

/** Простой текст — MAX и текстовая часть письма. */
export function noticeText(trip: TripWindow, tours: readonly FoundTour[]): string {
  const shown = tours.slice(0, MAX_TOURS_IN_TEXT);
  const rest = tours.length - shown.length;
  return [
    `${noticeSubject(trip)}.`,
    ...shown.map((t) => `${oneLine(t.title)} — ${when(t)}\n${tourUrl(t)}`),
    ...(rest > 0 ? [`И ещё ${rest} — в избранном: ${getPublicBaseUrl()}/wishlist`] : []),
    `${NOT_BOOKED}\n${ASKED}`,
  ].join('\n\n');
}

export interface DepartureRun {
  waiting: number;
  /** Разных поездок среди просьб. */
  trips: number;
  sent: number;
  failed: number;
  /** Поездок, по которым туры не прочитались. */
  unread: number;
  /** Ушло, а отметка не записалась: завтра сообщение может повториться. */
  unmarked: number;
  /** Сообщений, до которых прогон не дошёл по времени. */
  left: number;
  expired: number;
}

/** Отметка «ушло» — со второй попыткой: без неё завтра было бы то же сообщение. Сбой остальных не задерживает. */
async function markDone(ids: string[], trip: TripWindow): Promise<boolean> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await pool.query(DONE_SQL, [ids, trip.from, trip.to]);
      return true;
    } catch (err) {
      console.error(`[wishlist-departures] отметка «ушло» не записалась, попытка ${attempt}:`, (err as { code?: string })?.code ?? 'нет SQLSTATE');
    }
  }
  return false;
}

/**
 * С какой поездки начать сегодня. Не хватило времени на все — завтра начнём с
 * другого места: при одном порядке поздние поездки ждали бы всегда.
 */
export const startAt = (day: string, trips: number): number =>
  (trips === 0 ? 0 : ((Date.parse(`${day}T00:00:00Z`) / 86_400_000) * 7919) % trips);

export async function runDepartureNotices(now: Date = new Date()): Promise<DepartureRun> {
  const started = Date.now();
  const today = kamchatkaDate(now);
  const expired = (await pool.query(EXPIRE_SQL, [today])).rowCount ?? 0;
  const { rows } = await pool.query<Waiting>(WAITING_SQL, [today]);
  const run: DepartureRun = { waiting: rows.length, trips: 0, sent: 0, failed: 0, unread: 0, unmarked: 0, left: 0, expired };

  // Одна поездка — один вопрос к каталогу; один человек и поездка — одно сообщение.
  const trips = new Map<string, Map<string, Waiting[]>>();
  for (const r of rows) {
    const people = trips.get(`${r.from}_${r.to}`) ?? new Map<string, Waiting[]>();
    people.set(r.person, [...(people.get(r.person) ?? []), r]);
    trips.set(`${r.from}_${r.to}`, people);
  }
  run.trips = trips.size;

  const all = [...trips.values()];
  const first = startAt(today, all.length);
  for (const people of [...all.slice(first), ...all.slice(0, first)]) {
    if (Date.now() - started > RUN_BUDGET_MS) { run.left += people.size; continue; }
    const [any] = [...people.values()][0];
    const trip: TripWindow = { from: any.from, to: any.to };
    const answer = await loadToursForTrip(trip);
    if (answer.state === 'failed') { run.unread++; continue; }
    for (const mine of people.values()) {
      const ready = mine.filter((r) => answer.tours[r.tour_id] !== undefined);
      if (ready.length === 0) continue;
      if (Date.now() - started > RUN_BUDGET_MS) { run.left++; continue; }
      const taken = new Set((await pool.query<{ id: string }>(TAKE_SQL, [ready.map((r) => r.id), trip.from, trip.to])).rows.map((r) => r.id));
      const go = ready.filter((r) => taken.has(r.id));
      if (go.length === 0) continue;
      const found = go.map((r) => ({ id: r.tour_id, title: r.title, date: answer.tours[r.tour_id] }));
      const channel = await deliverNotice(go[0], noticeSubject(trip), noticeText(trip, found));
      if (!channel) { run.failed++; continue; }
      run.sent++;
      if (!(await markDone(go.map((r) => r.id), trip))) run.unmarked++;
    }
  }
  return run;
}
