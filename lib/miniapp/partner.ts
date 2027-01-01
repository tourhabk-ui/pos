/**
 * Кабинеты ролей в мини-приложении /m (P1b, блок 2; владелец 22.12.2026 «делай»).
 *
 * Один защищённый вход для четырёх партнёрских ролей: гид, туроператор,
 * жильё, перевозчик/прокат. Вход — только подписанная сессия мини-приложения
 * (cookie vedar_miniapp, 4 часа, P1a). Карточки партнёра ищутся тем же
 * правилом владения, что и роли в /api/miniapp/me: partners.user_id,
 * max_owner_user_id / telegram_owner_user_id / telegram_chat_id и активное
 * членство в команде оператора. Чат, подключённый ссылкой op_, открывает одну
 * свою карточку, а не весь аккаунт её владельца.
 *
 * Наружу — только своё: названия своих туров, объектов, машин, состояния
 * дней и числа заявок. Ни имён, ни телефонов туристов, ни размера группы.
 * Без сессии или без своей карточки — 200 с outcome guest / not_partner,
 * экран показывает гостевое состояние. Сбой базы — outcome failed, без 500.
 */
import { readMiniappSession, sessionCookieFrom } from '@/lib/miniapp/session';
import { MINIAPP_USER_SQL } from '@/lib/miniapp/my-trip';
import type { MiniappPlatform } from '@/lib/miniapp/init-data';
import { kamchatkaDate, isRealDate } from '@/lib/analytics/kamchatka-day';
import { closeTourDates } from '@/lib/tours/availability-close';
import { setObjectBusy } from '@/lib/stay/busy-flow';
import { setOperatorMark, loadCalendarCars } from '@/lib/rental/car-calendar-store';
import { holdsRoomSql } from '@/lib/stay/availability';

export type Query = <T>(text: string, params?: unknown[]) => Promise<{ rows: T[] }>;

export type PartnerRole = 'guide' | 'operator' | 'stay' | 'carrier';
export const PARTNER_ROLES: readonly PartnerRole[] = ['guide', 'operator', 'stay', 'carrier'];

export function isPartnerRole(v: unknown): v is PartnerRole {
  return typeof v === 'string' && (PARTNER_ROLES as readonly string[]).includes(v);
}

export interface PartnerCard { id: string; category: string; title: string }

/** Карточки партнёра человека — то же правило владения, что у ролей /api/miniapp/me. */
export const MINIAPP_PARTNER_CARDS_SQL = [
  'SELECT DISTINCT p.id::text AS id, p.category AS category,',
  "       COALESCE(NULLIF(p.company_name, ''), p.name) AS title",
  '  FROM partners p',
  ' WHERE ($1::uuid IS NOT NULL AND p.user_id = $1::uuid)',
  "    OR ($3 = 'max' AND p.max_owner_user_id = $2::bigint)",
  "    OR ($3 = 'telegram' AND (p.telegram_owner_user_id = $2::bigint OR p.telegram_chat_id IN ($2::bigint)))",
  'UNION',
  "SELECT p.id::text, 'operator', COALESCE(NULLIF(p.company_name, ''), p.name)",
  '  FROM operator_members m',
  '  JOIN partners p ON p.id = m.partner_id',
  " WHERE m.status = 'active'",
  '   AND (($1::uuid IS NOT NULL AND m.user_id = $1::uuid)',
  "     OR ($3 = 'telegram' AND m.telegram_chat_id IN ($2::bigint)))",
].join('\n');

/** Только карточки самого владельца — без членства в команде: решения владельца менеджеру не открыты. */
export const MINIAPP_OWNER_CARDS_SQL = MINIAPP_PARTNER_CARDS_SQL.split('\nUNION\n')[0]!;

/** Карточки продавца туров, которыми человек владеет сам (#5013: перенос, календарь). */
export async function ownedTourCards(q: Query, who: Who): Promise<string[]> {
  const { rows } = await q<PartnerCard>(MINIAPP_OWNER_CARDS_SQL, [who.userId, who.messengerId, who.platform]);
  return rows.filter((r) => r.category === 'operator' || r.category === 'guide').map((r) => r.id);
}

const CATEGORIES: Record<PartnerRole, readonly string[]> = {
  guide: ['guide'],
  operator: ['operator', 'agent'],
  stay: ['stay'],
  carrier: ['transfer', 'transfer_operator', 'cars', 'gear'],
};

export interface Who {
  platform: MiniappPlatform;
  messengerId: number;
  userId: string | null;
}

/** Человек по сессии мини-приложения; null — сессии нет или она не прошла подпись. */
export async function whoFromSession(headers: Headers, q: Query, env: NodeJS.ProcessEnv = process.env, nowSec?: number): Promise<Who | null> {
  const s = readMiniappSession(sessionCookieFrom(headers), { env, ...(nowSec !== undefined ? { nowSec } : {}) });
  if (!s) return null;
  // Аккаунт — из базы, а не из сессии, и только по users.*: владельца карточки
  // по чату не ищем (ссылку op_ пересылают) — см. шапку lib/miniapp/me.ts.
  const { rows } = await q<{ id: string }>(MINIAPP_USER_SQL[s.platform], [s.messengerId]);
  const userId = rows.length === 1 ? rows[0]!.id : null;
  return { platform: s.platform, messengerId: s.messengerId, userId };
}

export async function cardsForRole(q: Query, who: Who, role: PartnerRole): Promise<PartnerCard[]> {
  const { rows } = await q<PartnerCard>(MINIAPP_PARTNER_CARDS_SQL, [who.userId, who.messengerId, who.platform]);
  const cats = CATEGORIES[role];
  return rows.filter((r) => cats.includes(r.category)).map((r) => ({ id: r.id, category: r.category, title: r.title ?? '' }));
}

function sqlFail(where: string, err: unknown): void {
  const code = (err as { code?: unknown } | null)?.code;
  console.error('[miniapp/partner] ' + where + ':', typeof code === 'string' ? 'SQLSTATE=' + code.slice(0, 10) : 'нет SQLSTATE');
}

// ─── Даты ──────────────────────────────────────────────────────────────────

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(day + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
}

export function isMonth(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
}

export function monthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: month + '-01', to: month + '-' + String(last).padStart(2, '0') };
}

export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

function isDay(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && isRealDate(v);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ─── Ответ чтения ──────────────────────────────────────────────────────────

export type DayState = 'open' | 'closed' | 'busy' | 'trip' | 'booked';

export interface CalendarDay { date: string; state: DayState }

export interface Resource { id: string; title: string }

export interface RentalCar { id: string; title: string; days: Array<{ date: string; busy: boolean }> }

export interface Vehicle { id: string; title: string; kind: string; active: boolean }

export interface GuideToday {
  tour: string;
  meetingPoint: string | null;
  operatorName: string | null;
  operatorPhone: string | null;
}

export interface PartnerView {
  outcome: 'ok' | 'guest' | 'not_partner' | 'failed';
  role: PartnerRole;
  today: string;
  month: string;
  resources: Resource[];
  selected: string | null;
  days: CalendarDay[];
  counts: Record<string, number>;
  guideToday?: GuideToday | null;
  /** Заявки, ждущие ответа (P1c, блок 4): тур/объект и дата, без ПД и без числа людей. */
  waiting?: WaitingItem[];
  vehicles?: Vehicle[];
  rental?: { from: string; cars: RentalCar[]; editable: boolean };
}

/** Заявка, ждущая ответа партнёра. id — «s:<uuid>» запрос мест, «b:<номер>» бронь, «h:<uuid>» жильё. */
export interface WaitingItem {
  id: string;
  /** Тур (туры/гид) или объект жилья — ресурс для закрытия даты. */
  resource: string;
  title: string;
  date: string;
  /** Дата уже закрыта владельцем или Ведаром. */
  closed: boolean;
}

const WAITING_LIMIT = 10;

async function waitingTours(q: Query, cardIds: string[], today: string, guide: boolean): Promise<WaitingItem[]> {
  if (cardIds.length === 0) return [];
  const ownTour = guide
    ? 't.operator_id = ANY($1::uuid[])'
    : 't.operator_id = ANY($1::uuid[])';
  const seat = await q<{ id: string; resource: string; title: string; date: string; closed: boolean }>(
    'SELECT r.id::text AS id, r.tour_id::text AS resource, t.title AS title, r.tour_date::text AS date,' +
    ' EXISTS (SELECT 1 FROM tour_availability ta WHERE ta.operator_tour_id = r.tour_id AND ta.date = r.tour_date' +
    '   AND ta.is_cancelled IS TRUE AND ta.deleted_at IS NULL) AS closed' +
    ' FROM tour_seat_requests r JOIN operator_tours t ON t.id = r.tour_id' +
    " WHERE " + ownTour + " AND t.deleted_at IS NULL AND r.status = 'pending' AND r.answered_at IS NULL" +
    ' AND r.tour_date >= $2::date ORDER BY r.tour_date, r.id LIMIT ' + WAITING_LIMIT,
    [cardIds, today],
  );
  const book = await q<{ id: string; resource: string; title: string; date: string; closed: boolean }>(
    'SELECT b.id::text AS id, b.operator_tour_id::text AS resource, t.title AS title, b.booking_date::text AS date,' +
    ' EXISTS (SELECT 1 FROM tour_availability ta WHERE ta.operator_tour_id = b.operator_tour_id AND ta.date = b.booking_date' +
    '   AND ta.is_cancelled IS TRUE AND ta.deleted_at IS NULL) AS closed' +
    ' FROM operator_bookings b JOIN operator_tours t ON t.id = b.operator_tour_id' +
    ' WHERE ' + (guide ? '(t.operator_id = ANY($1::uuid[]) OR b.guide_partner_id = ANY($1::uuid[]))' : 't.operator_id = ANY($1::uuid[])') +
    " AND b.deleted_at IS NULL AND t.deleted_at IS NULL AND b.booking_status = 'new' AND b.booking_date >= $2::date" +
    ' ORDER BY b.booking_date, b.id LIMIT ' + WAITING_LIMIT,
    [cardIds, today],
  );
  const items: WaitingItem[] = [
    ...seat.rows.map((r) => ({ id: 's:' + r.id, resource: r.resource, title: r.title, date: r.date, closed: r.closed === true })),
    ...book.rows.map((r) => ({ id: 'b:' + r.id, resource: r.resource, title: r.title, date: r.date, closed: r.closed === true })),
  ];
  return items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).slice(0, WAITING_LIMIT);
}

async function waitingStay(q: Query, cardIds: string[], today: string): Promise<WaitingItem[]> {
  if (cardIds.length === 0) return [];
  const { rows } = await q<{ id: string; resource: string; title: string; date: string; closed: boolean }>(
    'SELECT s.id::text AS id, s.accommodation_id::text AS resource, a.name AS title, s.check_in_date::text AS date,' +
    ' EXISTS (SELECT 1 FROM accommodation_availability av WHERE av.accommodation_id = s.accommodation_id AND av.room_id IS NULL' +
    '   AND av.is_blocked IS TRUE AND av.date = s.check_in_date) AS closed' +
    ' FROM stay_requests s JOIN accommodations a ON a.id = s.accommodation_id' +
    ' WHERE a.partner_id = ANY($1::uuid[]) AND s.owner_answer IS NULL AND s.check_in_date >= $2::date' +
    ' ORDER BY s.check_in_date, s.id LIMIT ' + WAITING_LIMIT,
    [cardIds, today],
  );
  return rows.map((r) => ({ id: 'h:' + r.id, resource: r.resource, title: r.title, date: r.date, closed: r.closed === true }));
}

function emptyView(outcome: PartnerView['outcome'], role: PartnerRole, today: string, month: string): PartnerView {
  return { outcome, role, today, month, resources: [], selected: null, days: [], counts: {} };
}

/** Номер для tel: — только цифры и ведущий плюс; мусор — null. */
export function telPhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const digits = raw.replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '');
  const n = digits.replace(/\D/g, '');
  if (n.length < 5 || n.length > 15) return null;
  return digits.startsWith('+') ? digits : '+' + (n.length === 11 && n.startsWith('8') ? '7' + n.slice(1) : n);
}

interface TourRow { id: string; title: string }

async function toursOf(q: Query, cardIds: string[]): Promise<TourRow[]> {
  if (cardIds.length === 0) return [];
  const { rows } = await q<TourRow>(
    'SELECT t.id::text AS id, t.title FROM operator_tours t' +
    ' WHERE t.operator_id = ANY($1::uuid[]) AND t.deleted_at IS NULL' +
    ' ORDER BY t.is_active DESC NULLS LAST, t.title, t.id',
    [cardIds],
  );
  return rows;
}

/**
 * Состояние дней туров. closed — день закрыт владельцем (is_cancelled) на
 * всех выбранных турах; trip — есть живая бронь или открытая дата; open — иначе.
 */
async function tourDays(q: Query, tourIds: string[], from: string, to: string): Promise<CalendarDay[]> {
  const days: CalendarDay[] = [];
  const total = tourIds.length;
  const closed = new Map<string, number>();
  const trips = new Set<string>();
  if (total > 0) {
    const c = await q<{ d: string; n: number }>(
      'SELECT ta.date::text AS d, COUNT(DISTINCT ta.operator_tour_id)::int AS n FROM tour_availability ta' +
      ' WHERE ta.operator_tour_id = ANY($1::bigint[]) AND ta.is_cancelled IS TRUE AND ta.deleted_at IS NULL' +
      ' AND ta.date BETWEEN $2::date AND $3::date GROUP BY ta.date',
      [tourIds, from, to],
    );
    for (const r of c.rows) closed.set(r.d, Number(r.n));
    const b = await q<{ d: string }>(
      'SELECT DISTINCT d.day::date::text AS d FROM operator_bookings b' +
      " CROSS JOIN LATERAL generate_series(b.booking_date, GREATEST(COALESCE(b.end_date, b.booking_date), b.booking_date), INTERVAL '1 day') AS d(day)" +
      " WHERE b.operator_tour_id = ANY($1::bigint[]) AND b.deleted_at IS NULL" +
      " AND b.booking_status NOT IN ('cancelled', 'rejected', 'no_show')" +
      ' AND d.day::date BETWEEN $2::date AND $3::date',
      [tourIds, from, to],
    );
    for (const r of b.rows) trips.add(r.d);
  }
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const state: DayState = total > 0 && (closed.get(d) ?? 0) >= total ? 'closed' : trips.has(d) ? 'trip' : 'open';
    days.push({ date: d, state });
  }
  return days;
}

async function guideAssignments(q: Query, guideIds: string[], from: string, to: string): Promise<Set<string>> {
  const out = new Set<string>();
  if (guideIds.length === 0) return out;
  const { rows } = await q<{ d: string }>(
    'SELECT DISTINCT d.day::date::text AS d FROM operator_bookings b' +
    " CROSS JOIN LATERAL generate_series(b.booking_date, GREATEST(COALESCE(b.end_date, b.booking_date), b.booking_date), INTERVAL '1 day') AS d(day)" +
    ' JOIN operator_tours t ON t.id = b.operator_tour_id' +
    ' JOIN partners g ON g.id = b.guide_partner_id' +
    ' WHERE b.guide_partner_id = ANY($1::uuid[]) AND g.guide_operator_id = t.operator_id' +
    " AND b.deleted_at IS NULL AND t.deleted_at IS NULL" +
    " AND b.booking_status NOT IN ('cancelled', 'rejected', 'no_show')" +
    ' AND d.day::date BETWEEN $2::date AND $3::date',
    [guideIds, from, to],
  );
  for (const r of rows) out.add(r.d);
  return out;
}

async function guideToday(q: Query, guideIds: string[], today: string): Promise<GuideToday | null> {
  if (guideIds.length === 0) return null;
  const { rows } = await q<{ tour: string; meeting_point: string | null; operator_name: string | null; operator_phone: string | null }>(
    'SELECT t.title AS tour, t.meeting_point,' +
    "       COALESCE(NULLIF(op.company_name, ''), op.name) AS operator_name," +
    "       COALESCE(NULLIF(op.contacts->>'phone', ''), op.phone) AS operator_phone" +
    '  FROM operator_bookings b' +
    '  JOIN operator_tours t ON t.id = b.operator_tour_id' +
    '  JOIN partners g ON g.id = b.guide_partner_id' +
    '  JOIN partners op ON op.id = t.operator_id' +
    ' WHERE b.guide_partner_id = ANY($1::uuid[]) AND g.guide_operator_id = t.operator_id' +
    '   AND b.deleted_at IS NULL AND t.deleted_at IS NULL' +
    "   AND b.booking_status NOT IN ('cancelled', 'rejected', 'no_show')" +
    '   AND b.booking_date <= $2::date AND COALESCE(b.end_date, b.booking_date) >= $2::date' +
    ' ORDER BY b.booking_date, b.id LIMIT 1',
    [guideIds, today],
  );
  const r = rows[0];
  if (r) return { tour: r.tour, meetingPoint: r.meeting_point, operatorName: r.operator_name, operatorPhone: telPhone(r.operator_phone) };
  // Нет назначения — оператор команды гида, чтобы было кому позвонить и написать.
  const team = await q<{ operator_name: string | null; operator_phone: string | null }>(
    "SELECT COALESCE(NULLIF(op.company_name, ''), op.name) AS operator_name," +
    "       COALESCE(NULLIF(op.contacts->>'phone', ''), op.phone) AS operator_phone" +
    '  FROM partners g JOIN partners op ON op.id = g.guide_operator_id' +
    " WHERE g.id = ANY($1::uuid[]) AND g.category = 'guide' LIMIT 1",
    [guideIds],
  );
  const t = team.rows[0];
  if (!t) return null;
  return { tour: '', meetingPoint: null, operatorName: t.operator_name, operatorPhone: telPhone(t.operator_phone) };
}

async function count(q: Query, sql: string, params: unknown[]): Promise<number> {
  const { rows } = await q<{ n: number }>(sql, params);
  return Number(rows[0]?.n ?? 0);
}

async function operatorCounts(q: Query, cardIds: string[], today: string): Promise<Record<string, number>> {
  const waitingSeats = await count(q,
    "SELECT COUNT(*)::int AS n FROM tour_seat_requests r WHERE r.operator_id = ANY($1::uuid[]) AND r.status = 'pending' AND r.tour_date >= $2::date",
    [cardIds, today]);
  const waitingBookings = await count(q,
    "SELECT COUNT(*)::int AS n FROM operator_bookings b JOIN operator_tours t ON t.id = b.operator_tour_id" +
    " WHERE t.operator_id = ANY($1::uuid[]) AND b.deleted_at IS NULL AND b.booking_status = 'new' AND b.booking_date >= $2::date",
    [cardIds, today]);
  // Выезд — «тур + дата», а не бронь: плитка считает то же, что список под ней (#5013).
  const departures = async (day: string) => count(q,
    'SELECT COUNT(DISTINCT b.operator_tour_id)::int AS n FROM operator_bookings b JOIN operator_tours t ON t.id = b.operator_tour_id' +
    " WHERE t.operator_id = ANY($1::uuid[]) AND b.deleted_at IS NULL" +
    " AND b.booking_status NOT IN ('cancelled', 'rejected', 'no_show') AND b.booking_date = $2::date",
    [cardIds, day]);
  return {
    waiting: waitingSeats + waitingBookings,
    today: await departures(today),
    tomorrow: await departures(addDays(today, 1)),
  };
}

async function stayObjects(q: Query, cardIds: string[]): Promise<Resource[]> {
  const { rows } = await q<Resource>(
    'SELECT a.id::text AS id, a.name AS title FROM accommodations a' +
    ' WHERE a.partner_id = ANY($1::uuid[]) AND a.is_active IS NOT FALSE ORDER BY a.name, a.id LIMIT 30',
    [cardIds],
  );
  return rows;
}

async function stayDays(q: Query, accId: string, from: string, to: string): Promise<CalendarDay[]> {
  const blocked = new Set<string>();
  const booked = new Set<string>();
  const b = await q<{ d: string }>(
    'SELECT av.date::text AS d FROM accommodation_availability av' +
    ' WHERE av.accommodation_id = $1::uuid AND av.room_id IS NULL AND av.is_blocked IS TRUE AND av.date BETWEEN $2::date AND $3::date',
    [accId, from, to],
  );
  for (const r of b.rows) blocked.add(r.d);
  const k = await q<{ ci: string; co: string }>(
    'SELECT b.check_in_date::text AS ci, b.check_out_date::text AS co FROM accommodation_bookings b' +
    " WHERE b.accommodation_id = $1::uuid AND " + holdsRoomSql('b') +
    ' AND b.check_out_date > $2::date AND b.check_in_date <= $3::date',
    [accId, from, to],
  );
  for (const r of k.rows) {
    for (let d = r.ci < from ? from : r.ci; d < r.co && d <= to; d = addDays(d, 1)) booked.add(d);
  }
  const days: CalendarDay[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    days.push({ date: d, state: booked.has(d) ? 'booked' : blocked.has(d) ? 'busy' : 'open' });
  }
  return days;
}

async function stayCounts(q: Query, cardIds: string[], today: string): Promise<Record<string, number>> {
  const waiting = await count(q,
    'SELECT COUNT(*)::int AS n FROM stay_requests s JOIN accommodations a ON a.id = s.accommodation_id' +
    ' WHERE a.partner_id = ANY($1::uuid[]) AND s.owner_answer IS NULL AND s.check_in_date >= $2::date',
    [cardIds, today]);
  const arrivals = async (day: string) => count(q,
    'SELECT COUNT(*)::int AS n FROM accommodation_bookings b JOIN accommodations a ON a.id = b.accommodation_id' +
    " WHERE a.partner_id = ANY($1::uuid[]) AND " + holdsRoomSql('b') + " AND b.check_in_date = $2::date",
    [cardIds, day]);
  return { waiting, arrivalsToday: await arrivals(today), arrivalsTomorrow: await arrivals(addDays(today, 1)) };
}

async function vehiclesOf(q: Query, cardIds: string[]): Promise<Vehicle[]> {
  const { rows } = await q<{ id: string; title: string; kind: string; is_active: boolean }>(
    'SELECT v.id::text AS id, v.title, v.kind, v.is_active FROM transfer_fleet_vehicles v' +
    ' WHERE v.partner_id = ANY($1::uuid[]) ORDER BY v.is_active DESC, v.title, v.id LIMIT 30',
    [cardIds],
  );
  return rows.map((v) => ({ id: v.id, title: v.title, kind: v.kind, active: v.is_active === true }));
}

async function rentalOf(q: Query, cardIds: string[], today: string): Promise<{ from: string; cars: RentalCar[]; editable: boolean }> {
  const cars: RentalCar[] = [];
  for (const id of cardIds) {
    const list = await loadCalendarCars(id, '');
    if (list.outcome === 'db_error') throw new Error('rental cars');
    for (const c of list.cars) cars.push({ id: c.id, title: c.title, days: [] });
  }
  const to = addDays(today, 29);
  if (cars.length > 0) {
    const { rows } = await q<{ offer_id: string; day: string; busy: boolean }>(
      'SELECT offer_id::text AS offer_id, day::text AS day, busy FROM rental_car_busy' +
      ' WHERE offer_id = ANY($1::uuid[]) AND day BETWEEN $2::date AND $3::date',
      [cars.map((c) => c.id), today, to],
    );
    const marks = new Map<string, boolean>();
    for (const r of rows) marks.set(r.offer_id + '|' + r.day, r.busy === true);
    for (const c of cars) {
      for (let d = today; d <= to; d = addDays(d, 1)) c.days.push({ date: d, busy: marks.get(c.id + '|' + d) === true });
    }
  }
  return { from: today, cars: cars.slice(0, 30), editable: true };
}

export interface ReadInput {
  role: PartnerRole;
  month?: string | null;
  resource?: string | null;
}

export async function readPartnerView(
  headers: Headers,
  input: ReadInput,
  deps: { query: Query; now?: Date; env?: NodeJS.ProcessEnv },
): Promise<PartnerView> {
  const now = deps.now ?? new Date();
  const today = kamchatkaDate(now);
  const month = isMonth(input.month) ? input.month : today.slice(0, 7);
  const { role } = input;
  const q = deps.query;
  let who: Who | null;
  try {
    who = await whoFromSession(headers, q, deps.env ?? process.env);
  } catch (err) {
    sqlFail('сессия не разобралась', err);
    return emptyView('failed', role, today, month);
  }
  if (!who) return emptyView('guest', role, today, month);
  try {
    const cards = await cardsForRole(q, who, role);
    if (cards.length === 0) return emptyView('not_partner', role, today, month);
    const ids = cards.map((c) => c.id);

    const { from, to } = monthBounds(month);
    const view = emptyView('ok', role, today, month);

    if (role === 'guide') {
      const tours = await toursOf(q, ids);
      view.resources = tours;
      const days = await tourDays(q, tours.map((t) => t.id), from, to);
      const assigned = await guideAssignments(q, ids, from, to);
      view.days = days.map((d) => (d.state === 'open' && assigned.has(d.date) ? { ...d, state: 'trip' } : d));
      view.guideToday = await guideToday(q, ids, today);
      view.counts = { tours: tours.length, closed: view.days.filter((d) => d.state === 'closed').length };
      view.waiting = await waitingTours(q, ids, today, true);
      return view;
    }

    if (role === 'operator') {
      const tours = await toursOf(q, ids);
      view.resources = tours;
      const sel = input.resource && tours.some((t) => t.id === input.resource) ? input.resource : null;
      view.selected = sel;
      const scope = sel ? [sel] : tours.map((t) => t.id);
      view.days = await tourDays(q, scope, from, to);
      view.counts = { ...(await operatorCounts(q, ids, today)), tours: tours.length };
      view.waiting = await waitingTours(q, ids, today, false);
      return view;
    }

    if (role === 'stay') {
      const objects = await stayObjects(q, ids);
      view.resources = objects;
      const sel = input.resource && objects.some((o) => o.id === input.resource) ? input.resource : objects[0]?.id ?? null;
      view.selected = sel;
      if (sel) view.days = await stayDays(q, sel, from, to);
      else for (let d = from; d <= to; d = addDays(d, 1)) view.days.push({ date: d, state: 'open' });
      view.counts = { ...(await stayCounts(q, ids, today)), busy: view.days.filter((d) => d.state === 'busy' || d.state === 'booked').length };
      view.waiting = await waitingStay(q, ids, today);
      return view;
    }

    view.vehicles = await vehiclesOf(q, ids);
    view.rental = await rentalOf(q, ids, today);
    view.resources = view.rental.cars.map((c) => ({ id: c.id, title: c.title }));
    view.counts = {
      vehicles: view.vehicles.length,
      onLine: view.vehicles.filter((v) => v.active).length,
    };
    return view;
  } catch (err) {
    sqlFail('кабинет роли ' + role + ' не прочитался', err);
    return emptyView('failed', role, today, month);
  }
}

// ─── Запись ────────────────────────────────────────────────────────────────

export type WriteInput =
  | { role: 'guide' | 'operator'; action: 'toggle_day'; date: string; resource?: string | null }
  /** P1c, блок 4: «Нет мест → закрыть эту дату» — только закрыть, никогда не открыть (повтор безопасен). */
  | { role: 'guide' | 'operator' | 'stay'; action: 'close_date'; date: string; resource: string }
  | { role: 'stay'; action: 'toggle_day'; date: string; resource: string }
  | { role: 'carrier'; action: 'toggle_rental'; date: string; resource: string }
  | { role: 'carrier'; action: 'toggle_vehicle'; resource: string };

export type WriteOutcome =
  | { outcome: 'saved'; state: DayState | 'active' | 'inactive' }
  | { outcome: 'guest' | 'not_partner' | 'bad_request' | 'locked' | 'past' | 'failed' };

export function parseWrite(body: unknown): WriteInput | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (!isPartnerRole(b.role)) return null;
  const resource = typeof b.resource === 'string' ? b.resource : null;
  if (b.action === 'close_date' && (b.role === 'guide' || b.role === 'operator' || b.role === 'stay')) {
    if (!isDay(b.date) || !resource) return null;
    if (b.role === 'stay' ? !UUID_RE.test(resource) : !/^\d{1,18}$/.test(resource)) return null;
    return { role: b.role, action: 'close_date', date: b.date, resource };
  }
  if (b.action === 'toggle_day' && (b.role === 'guide' || b.role === 'operator' || b.role === 'stay')) {
    if (!isDay(b.date)) return null;
    if (b.role === 'stay') {
      if (!resource || !UUID_RE.test(resource)) return null;
      return { role: 'stay', action: 'toggle_day', date: b.date, resource };
    }
    if (resource !== null && !/^\d{1,18}$/.test(resource)) return null;
    return { role: b.role, action: 'toggle_day', date: b.date, resource };
  }
  if (b.role === 'carrier' && b.action === 'toggle_rental') {
    if (!isDay(b.date) || !resource || !UUID_RE.test(resource)) return null;
    return { role: 'carrier', action: 'toggle_rental', date: b.date, resource };
  }
  if (b.role === 'carrier' && b.action === 'toggle_vehicle') {
    if (!resource || !UUID_RE.test(resource)) return null;
    return { role: 'carrier', action: 'toggle_vehicle', resource };
  }
  return null;
}

async function toggleTourDay(q: Query, tours: Array<TourRow & { owner: string }>, date: string, reason: string): Promise<WriteOutcome> {
  if (tours.length === 0) return { outcome: 'not_partner' };
  const ids = tours.map((t) => t.id);
  const { rows } = await q<{ tour: string; closed: boolean; platform: boolean }>(
    'SELECT ta.operator_tour_id::text AS tour, (ta.is_cancelled IS TRUE) AS closed,' +
    "       (ta.is_cancelled IS TRUE AND ta.closed_by = 'platform') AS platform" +
    '  FROM tour_availability ta WHERE ta.operator_tour_id = ANY($1::bigint[]) AND ta.date = $2::date AND ta.deleted_at IS NULL',
    [ids, date],
  );
  const closedTours = new Set(rows.filter((r) => r.closed).map((r) => r.tour));
  const allClosed = ids.every((id) => closedTours.has(id));
  if (!allClosed) {
    // Дату, закрытую Ведаром, не трогаем: повторное закрытие стёрло бы closed_by,
    // и следующий тап открыл бы её (Bugbot, PR #4458).
    const platform = new Set(rows.filter((r) => r.platform).map((r) => r.tour));
    for (const t of tours) {
      if (platform.has(t.id)) continue;
      const r = await closeTourDates({ query: <T,>(sql: string, p?: unknown[]) => q<T>(sql, p) } as never, {
        operatorId: t.owner, tourId: t.id, dates: [date], reason,
      });
      if (!r.ok) return { outcome: r.reason === 'tour_not_found' ? 'not_partner' : 'failed' };
    }
    return { outcome: 'saved', state: 'closed' };
  }
  // Дни, закрытые Ведаром, остаются закрытыми; свои закрытия владелец снимает (Bugbot, PR #4458).
  const platform = new Set(rows.filter((r) => r.platform).map((r) => r.tour));
  const reopen = ids.filter((id) => !platform.has(id));
  if (reopen.length === 0) return { outcome: 'locked' };
  await reopenTourDay(q, reopen, date);
  return { outcome: 'saved', state: platform.size > 0 ? 'closed' : 'open' };
}

/**
 * Открыть снова закрытый день у туров владельца. Как DELETE
 * /api/operator/calendar/block: дата с местами открывается, пустая от
 * блокировки удаляется.
 */
export async function reopenTourDay(q: Query, reopen: string[], date: string): Promise<void> {
  await q(
    'UPDATE tour_availability SET is_cancelled = false, cancellation_reason = NULL, company_opened_via = \'miniapp\', updated_at = NOW()' +
    ' WHERE operator_tour_id = ANY($1::bigint[]) AND date = $2::date AND available_slots > 0 AND deleted_at IS NULL',
    [reopen, date],
  );
  await q(
    'DELETE FROM tour_availability WHERE operator_tour_id = ANY($1::bigint[]) AND date = $2::date' +
    ' AND available_slots = 0 AND COALESCE(is_cancelled, FALSE)',
    [reopen, date],
  );
}

async function toursWithOwner(q: Query, cardIds: string[], only: string | null): Promise<Array<TourRow & { owner: string }>> {
  if (cardIds.length === 0) return [];
  const { rows } = await q<TourRow & { owner: string }>(
    'SELECT t.id::text AS id, t.title, t.operator_id::text AS owner FROM operator_tours t' +
    ' WHERE t.operator_id = ANY($1::uuid[]) AND t.deleted_at IS NULL' +
    ' AND ($2::bigint IS NULL OR t.id = $2::bigint) ORDER BY t.id',
    [cardIds, only],
  );
  return rows;
}

export async function writePartner(
  headers: Headers,
  input: WriteInput,
  deps: { query: Query; now?: Date; env?: NodeJS.ProcessEnv },
): Promise<WriteOutcome> {
  const q = deps.query;
  const today = kamchatkaDate(deps.now ?? new Date());
  let who: Who | null;
  try {
    who = await whoFromSession(headers, q, deps.env ?? process.env);
  } catch (err) {
    sqlFail('сессия не разобралась', err);
    return { outcome: 'failed' };
  }
  if (!who) return { outcome: 'guest' };
  if ('date' in input && input.date < today) return { outcome: 'past' };
  try {
    const cards = await cardsForRole(q, who, input.role);
    if (cards.length === 0) return { outcome: 'not_partner' };
    const ids = cards.map((c) => c.id);

    if (input.action === 'close_date') {
      if (input.role === 'stay') {
        const own = await q<{ partner_id: string }>(
          'SELECT a.partner_id::text AS partner_id FROM accommodations a WHERE a.id = $1::uuid AND a.partner_id = ANY($2::uuid[])',
          [input.resource, ids],
        );
        const partnerId = own.rows[0]?.partner_id;
        if (!partnerId) return { outcome: 'not_partner' };
        const booked = await count(q,
          'SELECT COUNT(*)::int AS n FROM accommodation_bookings b' +
          " WHERE b.accommodation_id = $1::uuid AND " + holdsRoomSql('b') +
          ' AND b.check_in_date <= $2::date AND b.check_out_date > $2::date',
          [input.resource, input.date]);
        if (booked > 0) return { outcome: 'locked' };
        const r = await setObjectBusy({ partnerId, accommodationId: input.resource, from: input.date, to: input.date, action: 'block', via: 'max' });
        if (r.outcome === 'not_yours') return { outcome: 'not_partner' };
        if (r.outcome === 'db_error') return { outcome: 'failed' };
        return { outcome: 'saved', state: 'busy' };
      }
      // Тур должен принадлежать карточке этого человека — чужой тур не закрывается (IDOR).
      const tours = await toursWithOwner(q, ids, input.resource);
      const t = tours.find((x) => x.id === input.resource);
      if (!t) return { outcome: 'not_partner' };
      // Дату, закрытую Ведаром, не переписываем: правка стёрла бы closed_by,
      // и следующий тап по календарю открыл бы её (Bugbot, #4458 и #4460).
      const pl = await q<{ platform: boolean }>(
        "SELECT (ta.is_cancelled IS TRUE AND ta.closed_by = 'platform') AS platform" +
        ' FROM tour_availability ta WHERE ta.operator_tour_id = $1::bigint AND ta.date = $2::date AND ta.deleted_at IS NULL',
        [t.id, input.date],
      );
      if (pl.rows.some((x) => x.platform === true)) return { outcome: 'saved', state: 'closed' };
      const r = await closeTourDates({ query: <T,>(sql: string, p?: unknown[]) => q<T>(sql, p) } as never, {
        operatorId: t.owner, tourId: t.id, dates: [input.date], reason: 'Нет мест',
      });
      if (!r.ok) return { outcome: r.reason === 'tour_not_found' ? 'not_partner' : 'failed' };
      return { outcome: 'saved', state: 'closed' };
    }

    if (input.role === 'guide' || input.role === 'operator') {
      // Гид: 1 тап закрывает день сразу по всем своим турам. Оператор: по выбранному туру или по всем.
      const only = input.role === 'operator' ? input.resource ?? null : null;
      const tours = await toursWithOwner(q, ids, only);
      if (only && tours.length === 0) return { outcome: 'not_partner' };
      return await toggleTourDay(q, tours, input.date, input.role === 'guide' ? 'Закрыто гидом' : 'Заблокировано оператором');
    }

    if (input.role === 'stay') {
      const own = await q<{ partner_id: string }>(
        'SELECT a.partner_id::text AS partner_id FROM accommodations a WHERE a.id = $1::uuid AND a.partner_id = ANY($2::uuid[])',
        [input.resource, ids],
      );
      const partnerId = own.rows[0]?.partner_id;
      if (!partnerId) return { outcome: 'not_partner' };
      const booked = await count(q,
        'SELECT COUNT(*)::int AS n FROM accommodation_bookings b' +
        " WHERE b.accommodation_id = $1::uuid AND " + holdsRoomSql('b') +
        ' AND b.check_in_date <= $2::date AND b.check_out_date > $2::date',
        [input.resource, input.date]);
      if (booked > 0) return { outcome: 'locked' };
      const cur = await count(q,
        'SELECT COUNT(*)::int AS n FROM accommodation_availability av' +
        ' WHERE av.accommodation_id = $1::uuid AND av.room_id IS NULL AND av.is_blocked IS TRUE AND av.date = $2::date',
        [input.resource, input.date]);
      const r = await setObjectBusy({
        partnerId, accommodationId: input.resource, from: input.date, to: input.date,
        action: cur > 0 ? 'release' : 'block', via: 'max',
      });
      if (r.outcome === 'not_yours') return { outcome: 'not_partner' };
      if (r.outcome === 'db_error') return { outcome: 'failed' };
      return { outcome: 'saved', state: cur > 0 ? 'open' : 'busy' };
    }

    if (input.action === 'toggle_vehicle') {
      const { rows } = await q<{ is_active: boolean }>(
        'UPDATE transfer_fleet_vehicles SET is_active = NOT is_active, updated_at = NOW()' +
        ' WHERE id = $1::uuid AND partner_id = ANY($2::uuid[]) RETURNING is_active',
        [input.resource, ids],
      );
      if (rows.length !== 1) return { outcome: 'not_partner' };
      return { outcome: 'saved', state: rows[0]!.is_active ? 'active' : 'inactive' };
    }

    if (input.action !== 'toggle_rental') return { outcome: 'bad_request' };
    const owner = await q<{ partner_id: string }>(
      'SELECT o.partner_id::text AS partner_id FROM car_rental_offers o WHERE o.id = $1::uuid AND o.partner_id = ANY($2::uuid[])',
      [input.resource, ids],
    );
    const partnerId = owner.rows[0]?.partner_id;
    if (!partnerId) return { outcome: 'not_partner' };
    if (input.date > addDays(today, 29)) return { outcome: 'bad_request' };
    const cur = await q<{ busy: boolean }>(
      'SELECT busy FROM rental_car_busy WHERE offer_id = $1::uuid AND day = $2::date',
      [input.resource, input.date],
    );
    const next = !(cur.rows[0]?.busy === true);
    const w = await setOperatorMark(partnerId, input.resource, input.date, next);
    if (w === 'not_yours') return { outcome: 'not_partner' };
    if (w === 'db_error') return { outcome: 'failed' };
    return { outcome: 'saved', state: next ? 'busy' : 'open' };
  } catch (err) {
    sqlFail('запись роли ' + input.role + ' не выполнена', err);
    return { outcome: 'failed' };
  }
}
