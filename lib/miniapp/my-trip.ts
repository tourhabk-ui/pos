/**
 * «Моя поездка» мини-приложения MAX и Telegram (набор v2 Эскиза, 06.12;
 * слово владельца 07.12 «да, пусть Фло начинает приложение параллельно»).
 *
 * Кто спрашивает — только по подписанной `initData` (`verifyInitData`,
 * lib/miniapp/init-data.ts) и только существующий аккаунт, у которого этот id
 * мессенджера уже записан в `users.telegram_id` / `users.max_user_id` (так его
 * пишут двери входа сайта). Аккаунт здесь НЕ создаётся и НЕ привязывается:
 * новый аккаунт — только через /auth/login с согласием (#4230). Нет такого
 * аккаунта — «unlinked», экран показывает кнопку входа на сайте.
 *
 * Что отдаём — только брони ЭТОГО аккаунта (`b.user_id`) и только то, что
 * нужно экранам: тур, дата, состояние словами, обстановка. Числа участников,
 * суммы, ФИО и телефона туриста в ответе нет по построению (их нет даже в
 * SELECT). Число участников и сумма живут только внутри PDF ваучера
 * (решение владельца 06.12) — POST /api/miniapp/voucher.
 *
 * Телефон оператора — только владельцу брони и только когда бронь
 * подтверждена (решение владельца 06.12): в остальных состояниях поля нет
 * вовсе. Номер — тот же, что печатается в ваучере оператора
 * (партнёр → контакты, иначе телефон его аккаунта); общий, чужой или
 * резервный номер не подставляется.
 *
 * Ничего не кэшируется: ни ответ (Cache-Control: private, no-store в роуте),
 * ни брони, ни обстановка.
 */
import { verifyInitData, type MiniappPlatform } from '@/lib/miniapp/init-data';
import { kamchatkaToday } from '@/lib/seat-requests/core';
import { SITUATION_FORECAST_DAYS, situationLine } from '@/lib/trips/situation';
import { TRIP_TOURS_SQL } from '@/lib/requests/my-trip';
import type { DepartingTour, SituationSources } from '@/lib/trips/situation-store';
import type { MiniappSituation, MiniappTrip, MiniappTripItem, MiniappTripState } from '@/lib/miniapp/trip-item';

export type { MiniappSituation, MiniappTrip, MiniappTripItem, MiniappTripState } from '@/lib/miniapp/trip-item';

/** Заголовки, в которых мини-приложение присылает подпись (не адрес: адрес попадает в журналы). */
export const MINIAPP_INIT_HEADER = 'x-vedar-init-data';
export const MINIAPP_PLATFORM_HEADER = 'x-vedar-platform';

/** Сколько броней показываем: ближайшие и свежие. */
export const MINIAPP_TRIP_MAX_ITEMS = 5;

type Query = <T>(text: string, params?: unknown[]) => Promise<{ rows: T[] }>;

export type MiniappAuth =
  | { outcome: 'ok'; userId: string; platform: MiniappPlatform }
  /** Подпись верна, но аккаунта с этим id мессенджера нет (или их несколько). */
  | { outcome: 'unlinked'; platform: MiniappPlatform }
  | { outcome: 'forbidden'; reason: string }
  | { outcome: 'not_configured' }
  | { outcome: 'failed' };

const COLUMN: Record<MiniappPlatform, 'telegram_id' | 'max_user_id'> = {
  telegram: 'telegram_id',
  max: 'max_user_id',
};

/** Аккаунт по id мессенджера: ровно один активный, иначе «не связан». */
export const MINIAPP_USER_SQL: Record<MiniappPlatform, string> = {
  telegram: `SELECT id::text AS id FROM users WHERE ${COLUMN.telegram} = $1::bigint AND is_active IS NOT FALSE LIMIT 2`,
  max: `SELECT id::text AS id FROM users WHERE ${COLUMN.max} = $1::bigint AND is_active IS NOT FALSE LIMIT 2`,
};

function platformOf(raw: string | null): MiniappPlatform | null {
  return raw === 'telegram' || raw === 'max' ? raw : null;
}

/**
 * Кто открыл приложение. Только чтение: ни INSERT, ни UPDATE здесь нет
 * (сторож — tests/unit/miniapp-my-trip.test.ts). `initData` и токен в лог не
 * пишутся.
 */
export async function miniappAuth(
  headers: Headers,
  deps: { query: Query; env?: NodeJS.ProcessEnv; nowSec?: number },
): Promise<MiniappAuth> {
  const platform = platformOf(headers.get(MINIAPP_PLATFORM_HEADER));
  const initData = headers.get(MINIAPP_INIT_HEADER) ?? '';
  if (!platform || initData === '') return { outcome: 'forbidden', reason: 'no_init_data' };
  const v = verifyInitData(platform, initData, { env: deps.env, nowSec: deps.nowSec });
  if (v.outcome === 'not_configured') return { outcome: 'not_configured' };
  if (v.outcome === 'forbidden') return { outcome: 'forbidden', reason: v.reason };
  try {
    const { rows } = await deps.query<{ id: string }>(MINIAPP_USER_SQL[platform], [v.user.id]);
    if (rows.length !== 1) return { outcome: 'unlinked', platform };
    return { outcome: 'ok', userId: rows[0]!.id, platform };
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error('[miniapp] аккаунт не прочитался:', typeof code === 'string' ? `SQLSTATE=${code.slice(0, 10)}` : 'нет SQLSTATE');
    return { outcome: 'failed' };
  }
}


/**
 * Брони аккаунта. В SELECT нет ни participants, ни сумм, ни ФИО и телефона
 * туриста — экранам они не нужны и в JSON попасть не могут.
 */
export const MINIAPP_BOOKINGS_SQL = `
  SELECT b.id::text AS id, b.booking_date::text AS date, b.booking_status AS status,
         t.id::int AS tour_id, t.title AS tour,
         CASE WHEN b.booking_status = 'confirmed'
              THEN NULLIF(BTRIM(COALESCE(p.contacts->>'phone', u.phone)), '')
              ELSE NULL END AS operator_phone
    FROM operator_bookings b
    JOIN operator_tours t ON t.id = b.operator_tour_id
    LEFT JOIN partners p  ON p.id = t.operator_id
    LEFT JOIN users u     ON u.id = p.user_id
   WHERE b.user_id = $1::uuid AND b.deleted_at IS NULL
   ORDER BY (b.booking_date >= $2::date AND b.booking_status IN ('new', 'pending', 'pending_payment', 'confirmed')) DESC,
            CASE WHEN b.booking_date >= $2::date THEN b.booking_date END ASC NULLS LAST,
            b.booking_date DESC NULLS LAST, b.id DESC
   LIMIT ${MINIAPP_TRIP_MAX_ITEMS}`;

interface BookingRow {
  id: string;
  date: string | null;
  status: string | null;
  tour_id: number | null;
  tour: string | null;
  operator_phone: string | null;
}

const WAITING = new Set(['new', 'pending', 'pending_payment']);

const HUMAN: Record<string, string> = {
  new: 'Ждём ответа оператора. Брони ещё нет: дату и цену оператор согласует с вами сам.',
  pending: 'Ждём ответа оператора. Брони ещё нет: дату и цену оператор согласует с вами сам.',
  pending_payment: 'Оператор ждёт оплату. Как платить, он скажет сам: через Ведар оплаты нет.',
  confirmed: 'Подтверждена оператором.',
  cancelled: 'Бронь отменена.',
  completed: 'Поездка завершена.',
  no_show: 'Бронь закрыта оператором.',
};

/**
 * Состояние экрана по статусу брони и дате (день тура — по календарю Камчатки).
 * Бронь с датой раньше сегодняшней закрыта при любом статусе: прошедшая
 * подтверждённая не остаётся главной и не держит телефон оператора на экране.
 */
export function tripState(status: string | null, date: string | null, today: string): MiniappTripState {
  if (date !== null && date.slice(0, 10) < today) return 'closed';
  if (status === 'confirmed') return date !== null && date.slice(0, 10) === today ? 'day' : 'confirmed';
  if (status !== null && WAITING.has(status)) return 'waiting';
  return 'closed';
}

/**
 * Ваучер доступен у подтверждённой или завершённой брони и только пока дата
 * поездки не прошла (тот же календарь Камчатки, что у tripState). У прошедшей
 * брони кнопки «Ваучер» нет, а сервер ваучера (MINIAPP_VOUCHER_SQL) отказывает
 * по тому же правилу: одной лишь скрытой кнопки мало.
 */
export function voucherAllowed(status: string | null, date: string | null, today: string): boolean {
  if (status !== 'confirmed' && status !== 'completed') return false;
  return date === null || date.slice(0, 10) >= today;
}

export function tripHuman(status: string | null): string {
  return (status !== null && HUMAN[status]) || 'Статус брони уточните у оператора в чате бота.';
}

/** Телефон — только цифры, «+», пробелы, скобки и дефисы; иначе не отдаём. */
export function cleanPhone(raw: string | null): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!/^\+?[0-9 ()-]{6,24}$/.test(s)) return null;
  return (s.match(/[0-9]/g) ?? []).length >= 6 ? s : null;
}

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

type SituationJudge = (tour: DepartingTour) => Promise<{ text: string; risk: boolean }>;

async function liveJudge(): Promise<SituationJudge | null> {
  try {
    const { liveSources, situationFor } = await import('@/lib/trips/situation-store');
    const src: SituationSources = liveSources();
    return async (tour) => {
      const s = await situationFor(tour, src);
      return { text: situationLine(s), risk: s.kind === 'risk' };
    };
  } catch {
    return null;
  }
}

/** Брони аккаунта для экранов «Моей поездки». */
export async function loadMiniappTrip(
  userId: string,
  deps: { query: Query; now?: number; judge?: SituationJudge | null },
): Promise<MiniappTrip> {
  const now = deps.now ?? Date.now();
  const today = kamchatkaToday(now);
  const { rows } = await deps.query<BookingRow>(MINIAPP_BOOKINGS_SQL, [userId, today]);
  if (rows.length === 0) return { outcome: 'none' };

  const horizon = addDays(today, SITUATION_FORECAST_DAYS - 1);
  const soon = rows.filter((r) => r.status === 'confirmed' && r.date !== null && r.tour_id !== null
    && r.date.slice(0, 10) >= today && r.date.slice(0, 10) <= horizon);

  const situations = new Map<string, MiniappSituation>();
  if (soon.length > 0) {
    const judge = deps.judge === undefined ? await liveJudge() : deps.judge;
    let tours = new Map<number, { title: string; operator_id: string; activity_type: string | null; location_type: string | null; zone: string | null; lat: number | null; lng: number | null }>();
    try {
      const ids = [...new Set(soon.map((r) => Number(r.tour_id)))];
      const res = await deps.query<{ tour_id: number; title: string; operator_id: string; activity_type: string | null; location_type: string | null; zone: string | null; lat: number | null; lng: number | null }>(TRIP_TOURS_SQL, [ids]);
      tours = new Map(res.rows.map((t) => [Number(t.tour_id), t]));
    } catch {
      tours = new Map();
    }
    for (const r of soon) {
      const t = tours.get(Number(r.tour_id));
      if (!judge || !t) { situations.set(r.id, { kind: 'unchecked' }); continue; }
      const date = r.date!.slice(0, 10);
      try {
        const s = await judge({
          tourId: Number(r.tour_id), date, title: t.title, operatorId: t.operator_id,
          activityType: t.activity_type, locationType: t.location_type, zone: t.zone,
          lat: t.lat === null ? null : Number(t.lat), lng: t.lng === null ? null : Number(t.lng),
          travellers: 1,
        });
        situations.set(r.id, { kind: 'line', date, text: s.text, risk: s.risk });
      } catch {
        situations.set(r.id, { kind: 'unchecked' });
      }
    }
  }

  const items = rows.map((r): MiniappTripItem => {
    const date = r.date ? r.date.slice(0, 10) : null;
    const state = tripState(r.status, date, today);
    let situation: MiniappSituation = { kind: 'none' };
    if (situations.has(r.id)) situation = situations.get(r.id)!;
    else if (state !== 'closed' && date !== null && date > horizon) situation = { kind: 'later', days: SITUATION_FORECAST_DAYS };
    const item: MiniappTripItem = {
      ref: r.id,
      tour: r.tour?.trim() || 'Тур',
      date,
      state,
      human: state === 'closed' && (r.status === 'confirmed' || (r.status !== null && WAITING.has(r.status)))
        ? 'Дата поездки прошла.'
        : tripHuman(r.status),
      situation,
      voucher: voucherAllowed(r.status, r.date, today),
    };
    const phone = state === 'confirmed' || state === 'day' ? cleanPhone(r.operator_phone) : null;
    if (phone) item.operatorPhone = phone;
    return item;
  });
  return { outcome: 'ok', items };
}

/**
 * Ваучер владельца: та же выборка, что у /api/bookings/[id]/voucher, плюс статус.
 * $3 — сегодняшний день по Камчатке: бронь с датой раньше сегодняшней ваучер
 * не отдаёт (то же правило, что `voucherAllowed` для кнопки на экране).
 */
export const MINIAPP_VOUCHER_SQL = `
  SELECT b.id::text AS id, b.booking_date AS date, b.participants,
         COALESCE(b.final_price, b.base_total_price) AS total_price,
         b.booking_status AS status, b.payment_status,
         t.title AS tour_name, p.name AS operator_name
    FROM operator_bookings b
    JOIN operator_tours t ON b.operator_tour_id = t.id
    LEFT JOIN partners p ON t.operator_id = p.id
   WHERE b.id = $1::bigint AND b.user_id = $2::uuid AND b.deleted_at IS NULL
     AND b.booking_status IN ('confirmed', 'completed')
     AND (b.booking_date IS NULL OR b.booking_date >= $3::date)
   LIMIT 1`;
