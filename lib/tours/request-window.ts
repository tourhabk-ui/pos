/**
 * Даты без календаря — только по сезону (решение владельца 08.10, #2244, #2245).
 *
 * Строка `tour_availability` — слово оператора о конкретной дате: открыл —
 * дата его, закрыл — не его. Дата БЕЗ строки до 08.10 принималась любая: и в
 * заявке оператору у тура без расписания («все даты свободны для заявки»), и
 * в обычной брони. Оттуда два случая одного дефекта:
 *
 *   - #2244: «Летняя рыбалка на кижуча» продавалась на октябрь. Оператор
 *     пишет о себе «летний сезон — с июня по сентябрь», а октябрьские даты
 *     поставила наша сессия 29.09. Владелец: «только по сезону»;
 *   - #2245: «Край Вулканов» без расписания принимал заявку на любую дату
 *     вперёд, а оператор берёт предварительную бронь на сезон 2027 года «с мая
 *     по 1 октября».
 *
 * Правило: если у тура записан сезон (`season_start`, `season_end`) и он ещё
 * не кончился, дата выезда без строки календаря принимается только внутри
 * него, и поездка должна закончиться в сезоне (то же, что у каталога,
 * `catalogAvailability`). Строка календаря сильнее сезона: дату, которую
 * оператор открыл сам, правило не трогает.
 *
 * Сезон не записан или уже прошёл — окна нет, и дата принимается как раньше:
 * дату согласует оператор. Прошедший сезон — не запрет на всё будущее:
 * следующего в данных нет, и придумывать его здесь нельзя (§4.0). Чтобы тур
 * закрылся до следующего сезона, сезон записывается вперёд — так сделано для
 * рыбалки 6 и 9 (миграция 1183).
 *
 * Сторож: tests/unit/tour-request-window.test.ts.
 */

import { tourDays, type AvailabilityInput } from './catalog-availability';

export type WindowInput = Pick<AvailabilityInput, 'duration_type' | 'multi_day_count' | 'duration_hours'> & {
  season_start: string | Date | null;
  season_end: string | Date | null;
};

export type RequestWindow =
  /** Даты ВЫЕЗДА с `from` по `to` включительно; сезон — для подписи. */
  | { kind: 'season'; from: string; to: string; seasonStart: string; seasonEnd: string }
  /** Окна нет: сезон не записан, прошёл или короче самого тура. */
  | { kind: 'unbounded'; why: 'not_recorded' | 'past' | 'too_short' };

const ISO = /^\d{4}-\d{2}-\d{2}/;

/**
 * День из колонки DATE. Строка (`::text`) — её первые десять знаков. Date —
 * по местным частям: драйвер собирает DATE полночью пояса процесса, и UTC-части
 * в поясе восточнее Гринвича дали бы вчерашний день.
 */
export function isoDay(v: string | Date | null | undefined): string | null {
  if (v == null) return null;
  if (v instanceof Date) {
    if (!Number.isFinite(v.getTime())) return null;
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  }
  return ISO.test(v) ? v.slice(0, 10) : null;
}

function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

/** Окно дат выезда без календаря на день `today` (YYYY-MM-DD, по Камчатке). */
export function requestWindow(t: WindowInput, today: string): RequestWindow {
  const seasonStart = isoDay(t.season_start);
  const seasonEnd = isoDay(t.season_end);
  if (!seasonStart || !seasonEnd) return { kind: 'unbounded', why: 'not_recorded' };
  const lastStart = addDays(seasonEnd, -(tourDays(t) - 1));
  if (lastStart < seasonStart) return { kind: 'unbounded', why: 'too_short' };
  if (lastStart < today) return { kind: 'unbounded', why: 'past' };
  return { kind: 'season', from: seasonStart > today ? seasonStart : today, to: lastStart, seasonStart, seasonEnd };
}

/** Можно ли выехать в этот день без строки календаря. */
export function dateInWindow(w: RequestWindow, date: string): boolean {
  return w.kind === 'unbounded' || (date >= w.from && date <= w.to);
}

/** «1 мая 2027» — с годом всегда: окно легко оказывается в следующем году. */
export function longDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).replace(/\s*г\.$/, '');
}

/** «сезон 1 мая 2027 — 1 октября 2027, выезд с 1 мая по 24 сентября 2027». */
export function windowLabel(w: Extract<RequestWindow, { kind: 'season' }>): string {
  const season = `сезон ${longDay(w.seasonStart)} — ${longDay(w.seasonEnd)}`;
  return w.to === w.seasonEnd && w.from === w.seasonStart
    ? season
    : `${season}, выезд с ${longDay(w.from)} по ${longDay(w.to)}`;
}

const MONTHS_NOMINATIVE = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];

/** «июль — октябрь 2027», «июль 2027», «декабрь 2026 — март 2027». */
export function monthSpan(fromDay: string, toDay: string): string {
  const [fy, fm] = [Number(fromDay.slice(0, 4)), Number(fromDay.slice(5, 7)) - 1];
  const [ty, tm] = [Number(toDay.slice(0, 4)), Number(toDay.slice(5, 7)) - 1];
  if (fy === ty && fm === tm) return `${MONTHS_NOMINATIVE[fm]} ${fy}`;
  if (fy === ty) return `${MONTHS_NOMINATIVE[fm]} — ${MONTHS_NOMINATIVE[tm]} ${fy}`;
  return `${MONTHS_NOMINATIVE[fm]} ${fy} — ${MONTHS_NOMINATIVE[tm]} ${ty}`;
}

/**
 * Одна строка о датах у тура без календаря (#3473, слово владельца 16.11:
 * «Сезон июль — октябрь 2027, даты — по запросу у оператора»). До этого
 * каталог писал «Даты по запросу», а карточка — сезон, и это читалось как
 * две разные версии. Сезон записан и ещё не прошёл — строка называет его;
 * иначе — прежнее «Даты по запросу».
 */
export function onRequestLine(t: WindowInput, today: string): string {
  const w = requestWindow(t, today);
  if (w.kind !== 'season') return 'Даты по запросу';
  return `Сезон ${monthSpan(w.seasonStart, w.seasonEnd)}, даты — по запросу у оператора`;
}

/**
 * Строка витрины у тура, который принимает заявку на любую дату (слово
 * владельца 02.12 «1»: «давай сделаем свободные места на пустые и пусть
 * оператор сам уже решает по туристам»).
 *
 * Такой тур не ведёт календаря, а окна сезона у него нет: сезон не записан,
 * кончился или короче самого тура (правило 08.10). Дату туриста не запрещает
 * ничто, места подтверждает оператор. До этого дня карточка писала «Даты по
 * запросу» или «Сезон завершён, даты по запросу», и читалось это как «дат
 * нет». «Пульс» считает эти туры строкой «Туры: заявка на любую дату» (16 из
 * 77 на 02.12).
 *
 * Свободных мест строка не обещает: сколько их, оператор не записал (§0,
 * §4.0). Порядок витрины она не меняет: он идёт по датам со свободными
 * местами, а не по этой строке (`lib/tours/offer-order.ts`).
 */
export const ANY_DATE_LINE = 'Любая дата — места подтвердит оператор';

/**
 * Принимает ли тур заявку на любую дату — то же правило, что перепись
 * сезонов (`lib/tours/season-census.ts`): календаря нет и окна сезона нет.
 * `keeps_schedule` не пришёл (null или нет поля) — «не знаем», и строка не
 * ставится: тур с календарём, где кончились места, любую дату не принимает.
 */
export function acceptsAnyDate(t: WindowInput & { keeps_schedule?: boolean | null }, today: string): boolean {
  return t.keeps_schedule === false && requestWindow(t, today).kind === 'unbounded';
}

/**
 * Что говорит блок дат на странице тура, у которого нет расписания (31.12).
 *
 * До этого дня под кнопкой заявки стояло «Свободных дат пока нет», а форма
 * ниже говорила «Любая дата — места подтвердит оператор»: первое читалось
 * отказом. Расписание есть, но места кончились (`true`), или проверка не
 * удалась (`null`) — строки нет, и блок остаётся при своих словах.
 */
export function datesOnRequestLine(t: WindowInput & { keeps_schedule?: boolean | null }, today: string): string | null {
  if (t.keeps_schedule !== false) return null;
  return `${acceptsAnyDate(t, today) ? ANY_DATE_LINE : onRequestLine(t, today)}.`;
}

/** Отказ словами: дата вне окна. Одна формулировка на все двери. */
export function outOfSeasonText(w: Extract<RequestWindow, { kind: 'season' }>, date: string): string {
  return `Тур принимает заявки только по сезону (${windowLabel(w)}). Дата ${longDay(date)} вне сезона.`;
}

/** Окно для формы на карточке тура: границы ввода даты и подпись. */
export interface SeasonWindowView {
  from: string;
  to: string;
  label: string;
}

export function seasonWindowView(w: RequestWindow): SeasonWindowView | null {
  return w.kind === 'season' ? { from: w.from, to: w.to, label: windowLabel(w) } : null;
}

/**
 * Строка человеку: записанный сезон тура кончился, а следующего в данных нет
 * (#3347, 14.11).
 *
 * По правилу 08.10 такой тур без календаря принимает заявку на любую дату —
 * в ноябре это и зима у летнего тура. Запрещать дату нельзя: сезон следующего
 * года знает только оператор, и придумывать его здесь нечем (§4.0). Но и
 * молчать нельзя: человек выбирает дату и не знает, что о ней в данных нет ни
 * слова. Строка говорит, что известно (когда кончился записанный сезон) и чего
 * нет (следующего сезона), и кто ответит.
 *
 * Сезон идёт, записан вперёд или не записан вовсе — строки нет: в первых двух
 * случаях действует окно, в третьем сказать о сезоне нечего.
 */
export function pastSeasonNote(t: WindowInput, today: string): string | null {
  const w = requestWindow(t, today);
  if (w.kind !== 'unbounded' || w.why !== 'past') return null;
  const end = isoDay(t.season_end);
  if (!end) return null;
  // Сезон может ещё идти, а многодневный тур в него уже не помещается.
  const head = end < today
    ? `Записанный сезон этого тура закончился ${longDay(end)}.`
    : `До конца записанного сезона этого тура (${longDay(end)}) поездка уже не успевает.`;
  return `${head} Сезон следующего года оператор не объявил — возьмёт ли он на вашу дату, скажет он сам.`;
}

/**
 * Те же факты для агента (MCP get_tours и get_tour_availability, #3487,
 * сверка 24.11): у тура ID4, 7, 10, 11 сезон 2026 кончился, а ответ агенту
 * звучал «все даты свободны для заявки». Внешний агент пересказывал это
 * человеку как свободные даты, хотя о них в данных нет ни слова. Заявка на
 * дату по-прежнему возможна (решение 08.10 в силе), но строка говорит, что
 * сезон кончился и следующего нет. Без точки на конце: её вставляют в фразу.
 */
export function pastSeasonAgentWords(t: WindowInput, today: string): string | null {
  const w = requestWindow(t, today);
  if (w.kind !== 'unbounded' || w.why !== 'past') return null;
  const end = isoDay(t.season_end);
  if (!end) return null;
  const head = end < today
    ? `записанный сезон тура закончился ${longDay(end)}`
    : `до конца записанного сезона тура (${longDay(end)}) поездка уже не успевает`;
  return `${head}, сезон следующего года оператор не объявил`;
}

/**
 * Та же строка для формы на карточке тура. `datesRecorded` — сколько будущих
 * дат записано в календаре тура: больше нуля — даты называет календарь, и
 * строка о сезоне не нужна; `null` (счёт не прочитался) — не знаем, ведёт ли
 * тур календарь, и про сезон молчим, а не гадаем.
 */
export function formSeasonNote(t: WindowInput, datesRecorded: number | null, today: string): string | null {
  return datesRecorded === 0 ? pastSeasonNote(t, today) : null;
}
