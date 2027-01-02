/**
 * Дни поездки в каталоге (01.01.2027): турист приезжает на свои даты, а каталог
 * умел отбирать только по месяцу сезона. Здесь — правило «тур помещается в
 * поездку» и разбор дат из адреса. Чистые функции: их зовут и сервер, и экран.
 *
 * Тур подходит, если весь, с первого дня до последнего, идёт внутри поездки:
 *   - `date` — ближайший после дня приезда выезд из календаря со свободными местами;
 *   - null   — выезд в эти дни возможен, но дату подтверждает оператор: тур «в
 *     любой день сезона», тур без календаря с сезоном или без записанного сезона.
 * Тур с календарём без свободной даты в эти дни не подходит: «даты по запросу»
 * он не обещал. Закрытый оператором день внутри поездки тур снимает — то же
 * правило, что у брони (lib/tours/closed-days).
 *
 * Сезон прошёл, а следующего в данных нет: оператор примет заявку на любую дату
 * (слово владельца 02.12), но летний тур на январские дни не предлагается —
 * поездка должна задевать те же месяцы, что записанный сезон.
 *
 * Сторож: tests/unit/catalog-trip-dates.test.tsx; SQL —
 * tests/integration/public-tour-gate.pg.test.ts.
 */
import { DAY_MS, isRealDate, shiftDate } from '@/lib/analytics/kamchatka-day';
import { tourDays } from '@/lib/tours/catalog-availability';
import { dateInWindow, isoDay, requestWindow, type WindowInput } from '@/lib/tours/request-window';

export interface TripWindow { from: string; to: string }

/** Длиннее поездку не разбираем: это уже не отпуск, а весь сезон. */
export const TRIP_MAX_DAYS = 60;

const at = (day: string): number => Date.parse(`${day}T00:00:00Z`);

/** Поездка из двух дат; прошедшая, перевёрнутая, слишком длинная или дальше года — null. */
export function tripWindow(from: string, to: string, today: string): TripWindow | null {
  if (!isRealDate(from) || !isRealDate(to) || to < from || to < today) return null;
  if (at(to) - at(from) > (TRIP_MAX_DAYS - 1) * DAY_MS || from > shiftDate(today, 365)) return null;
  return { from, to };
}

/** Значение параметра `?trip=2027-07-10_2027-07-20` без сверки с сегодняшним днём — для подписи. */
export function readTrip(value: string | null | undefined): TripWindow | null {
  const [from = '', to = '', rest] = (value ?? '').split('_');
  return rest === undefined && isRealDate(from) && isRealDate(to) && from <= to ? { from, to } : null;
}

/** То же, но поездка ещё впереди и не слишком длинная. */
export function parseTrip(value: string | null | undefined, today: string): TripWindow | null {
  const t = readTrip(value);
  return t && tripWindow(t.from, t.to, today);
}

export const tripParam = (t: TripWindow): string => `${t.from}_${t.to}`;

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

/** «10–20 июля», «28 июня – 5 июля», «10 июля». */
export function tripLabel(t: TripWindow): string {
  const day = (d: string) => Number(d.slice(8, 10));
  const month = (d: string) => MONTHS[Number(d.slice(5, 7)) - 1] ?? '';
  if (t.from === t.to) return `${day(t.from)} ${month(t.from)}`;
  if (t.from.slice(0, 7) === t.to.slice(0, 7)) return `${day(t.from)}–${day(t.to)} ${month(t.to)}`;
  return `${day(t.from)} ${month(t.from)} – ${day(t.to)} ${month(t.to)}`;
}

export interface TripTour extends WindowInput {
  /** Ведёт ли тур календарь (`keepsScheduleSql`); у тура «в любой день сезона» — нет. */
  keeps_schedule: boolean | null;
  /** Свободные даты календаря внутри поездки, по возрастанию. */
  free: readonly string[];
  /** Закрытые дни календаря внутри поездки. */
  closed: readonly string[];
  /** Дни календаря, где мест не осталось: выехать в такой день нельзя. */
  full: readonly string[];
}

/** Подходит ли тур: `{ date }` с датой выезда, `{ date: null }` — дату подтвердит оператор, null — не подходит. */
export function tourForTrip(t: TripTour, trip: TripWindow, firstDay: string): { date: string | null } | null {
  const days = Math.max(1, tourDays(t));
  const from = trip.from > firstDay ? trip.from : firstDay;
  const last = shiftDate(trip.to, 1 - days);
  if (last < from) return null;
  const closed = new Set(t.closed);
  const open = (start: string): boolean => {
    for (let i = 0; i < days; i++) if (closed.has(shiftDate(start, i))) return false;
    return true;
  };
  const w = requestWindow(t, firstDay);
  // Ведёт календарь (или не знаем, ведёт ли) — выезд только по нему. Строки тура
  // «в любой день сезона» календарём не считаются: они закрывают день или
  // ограничивают места, а дату подтверждает оператор (ревью #5027).
  if (t.keeps_schedule !== false) {
    const fits = t.free.filter((d) => d >= from && d <= last && open(d));
    // В день приезда человек ещё в самолёте: выезд с утра предлагаем на него,
    // только когда другого в эти дни нет.
    // Форма заявки подставляет из ссылки только дату в сезоне: такие — вперёд.
    const inForm = fits.filter((d) => dateInWindow(w, d));
    const pool = inForm.length > 0 ? inForm : fits;
    const date = pool.find((d) => d > trip.from) ?? pool[0];
    return date ? { date } : null;
  }
  for (let start = from; start <= last; start = shiftDate(start, 1)) {
    if (!open(start) || t.full.includes(start)) continue;
    // День, который оператор открыл сам, сильнее сезона (lib/tours/request-window).
    if (t.free.includes(start)) return { date: null };
    if (w.kind === 'season' ? start >= w.from && start <= w.to : w.why !== 'past' || inSeasonMonths(t, start)) return { date: null };
  }
  return null;
}

function inSeasonMonths(t: WindowInput, day: string): boolean {
  const start = isoDay(t.season_start);
  const end = isoDay(t.season_end);
  if (!start || !end) return true;
  const [s, e, m] = [start, end, day].map((d) => Number(d.slice(5, 7))) as [number, number, number];
  return s <= e ? m >= s && m <= e : m >= s || m <= e;
}
