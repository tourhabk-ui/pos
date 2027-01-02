/**
 * Выезды партнёра на сегодня и завтра с живой проверкой обстановки (#5013):
 * одно чтение для «Сегодня» в боте и в /m.
 *
 * В выезды входят и дни, где есть только неподтверждённые заявки. Числа людей
 * и туристов здесь нет. Отказ базы — исключение: вызывающий говорит «не
 * прочиталось», а не «выездов нет».
 */
import { kamchatkaDate, shiftDate } from '@/lib/analytics/kamchatka-day';
import { tourDurationDays } from '@/lib/bookings/duration';
import { tourDurationOf } from '@/lib/bookings/reserve';
import { checkDeparture, type DepartureCheck, type DepartureCheckDeps, type DepartureWarning } from '@/lib/trips/departure-warnings';
import { liveSources } from '@/lib/trips/situation-store';
import { db, logFail } from '@/lib/requests/reschedule/offers';
import { loadPartnerDepartures, type Db } from '@/lib/requests/reschedule/sources';

export interface TodayTrip {
  tourId: number;
  date: string;
  title: string;
  /** Есть подтверждённая бронь; иначе — только заявки. */
  confirmed: boolean;
  /** null — проверку выполнить не удалось. */
  check: DepartureCheck | null;
  /** Последнее отправленное предложение переноса по этому выезду. */
  offerId: string | null;
}

const SENT_OFFERS_SQL = `
  SELECT DISTINCT ON (o.tour_id, o.original_date)
         o.id::text AS id, o.tour_id::text AS tour_id, to_char(o.original_date, 'YYYY-MM-DD') AS date
    FROM departure_reschedule_offers o
   WHERE o.partner_id = ANY($1::uuid[]) AND o.original_date = ANY($2::date[]) AND o.only_source_kind IS NULL
     AND o.status IN ('sending', 'sent', 'partially_sent', 'error')
   ORDER BY o.tour_id, o.original_date, o.sent_at DESC`;

export async function loadTodayTrips(
  partnerIds: readonly string[], now: Date = new Date(), deps: DepartureCheckDeps = {}, exec: Db = db,
): Promise<{ today: string; tomorrow: string; trips: TodayTrip[] }> {
  const today = kamchatkaDate(now);
  const tomorrow = shiftDate(today, 1);
  const rows = await loadPartnerDepartures(exec, partnerIds, [today, tomorrow]);
  if (rows.length === 0) return { today, tomorrow, trips: [] };
  const { rows: sent } = await exec.query<{ id: string; tour_id: string; date: string }>(SENT_OFFERS_SQL, [[...partnerIds], [today, tomorrow]]);
  const offers = new Map(sent.map((o) => [`${o.tour_id}|${o.date}`, o.id]));
  // Источники общие на все выезды: прогноз и лента одного места читаются один раз.
  const shared: DepartureCheckDeps = { now: () => now.getTime(), ...deps, sources: deps.sources ?? liveSources() };
  const trips = await Promise.all(rows.map(async (r): Promise<TodayTrip> => ({
    tourId: r.tourId, date: r.date, title: r.title, confirmed: r.hasBooking,
    check: await checkDeparture(r.tourId, r.date, tourDurationDays(tourDurationOf(r)), shared)
      .catch((err: unknown) => { logFail('обстановка выезда не проверена', err); return null; }),
    offerId: offers.get(`${r.tourId}|${r.date}`) ?? null,
  })));
  return { today, tomorrow, trips };
}

/** Предупреждения выездов без повторов: одно на несколько туров показывается один раз. */
export function uniqueWarnings(trips: readonly TodayTrip[]): Array<{ warning: DepartureWarning; checkedAt: string }> {
  const seen = new Map<string, { warning: DepartureWarning; checkedAt: string }>();
  for (const t of trips) {
    for (const w of t.check?.warnings ?? []) {
      const key = `${w.source}|${w.alertId}`;
      const had = seen.get(key);
      if (!had || (had.warning.level === 'yellow' && w.level === 'red')) seen.set(key, { warning: w, checkedAt: t.check!.checkedAt });
    }
  }
  return [...seen.values()].sort((a, b) => Number(b.warning.level === 'red') - Number(a.warning.level === 'red'));
}
