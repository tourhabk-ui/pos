/**
 * OCTO — что канал реселлеров принимает на вход о туре и датах, и какие дни
 * он вправе назвать свободными у тура без календаря.
 *
 * ── Повод (проверка пишущих маршрутов 02.12) ───────────────────────────────
 *
 *  - Диапазон дат в запросе наличия не был ограничен ничем, кроме вида
 *    «ГГГГ-ММ-ДД». Для тура без календаря роут строил запись на КАЖДЫЙ день
 *    диапазона: запрос «с 0001-01-01 по 9999-12-31» — миллионы записей в
 *    памяти и расчёт цены на них. Дата 2026-02-30 под вид подходит, датой не
 *    является — и уходила в SQL, откуда возвращалась ошибкой 500.
 *  - Дата брони бралась нарезкой `availabilityId` по дефисам: тремя
 *    последними кусками, чем бы они ни были и к какому бы туру ни относилась
 *    остальная строка. Мусор уходил в SQL и возвращался ошибкой 500.
 *  - Тур без календаря отдавался свободным на любой день диапазона — и на
 *    прошедший, и вне сезона. Правило «дата без строки календаря — только по
 *    сезону» (решение владельца 08.10, #2244) у двери сайта стояло, у двери
 *    реселлера — нет.
 *  - Номер тура и опции уходил в SQL как прислан: не число — ошибка 500.
 *
 * ── Правило ────────────────────────────────────────────────────────────────
 *
 * Номер тура и опции — строка цифр; иное — «нет такого», а не сбой. Даты —
 * настоящие, начало не позже конца, диапазон не длиннее
 * OCTO_AVAILABILITY_MAX_DAYS. `availabilityId` — ровно тот, что канал сам
 * выдал для этого тура и этой опции: строит и читает его одна пара функций.
 * У тура без календаря свободными называются только дни от сегодняшнего
 * (по Камчатке) и только в окне сезона — том же, что у брони на сайте
 * (lib/tours/request-window). День, закрытый в календаре, свободным не
 * называется.
 *
 * Сторожа: tests/unit/octo-availability-input.test.ts,
 * tests/integration/octo-key-binding.pg.test.ts.
 */
import { isRealDate } from '@/lib/seat-requests/core';
import { requestWindow, type WindowInput } from '@/lib/tours/request-window';

/** Дней в одном запросе наличия. Год с запасом: реселлеры спрашивают сезон вперёд. */
export const OCTO_AVAILABILITY_MAX_DAYS = 366;

/**
 * Номер строки в базе (тур, опция): bigint, наружу отдаётся строкой цифр без
 * ведущих нулей — ровно так, как его пишет канал. «007» база прочла бы как 7,
 * а номер наличия и поиск повтора брони сравнивают строки: один тур под
 * двумя написаниями дал бы два холда на один и тот же запрос (находка
 * читателя диффа, 02.12). Правило одно на платформу — lib/text/slugify.
 */
export { isRowId } from '@/lib/text/slugify';

const DAY_MS = 86_400_000;

function dayMs(day: string): number {
  return Date.parse(`${day}T00:00:00Z`);
}

/** Сколько дней в диапазоне, считая оба края. NaN — если край не дата. */
export function daySpan(from: string, to: string): number {
  if (!isRealDate(from) || !isRealDate(to)) return Number.NaN;
  return Math.round((dayMs(to) - dayMs(from)) / DAY_MS) + 1;
}

/** Номер наличия: тур, опция и день выезда. Читает его dateOfAvailabilityId. */
export function availabilityIdOf(productId: string | number, optionId: string | number, date: string): string {
  return `${productId}-${optionId}-${date}`;
}

/**
 * День выезда из номера наличия — только если номер ровно тот, что канал
 * выдал для этого тура и этой опции, и день в нём — настоящая дата. Иначе
 * null: чужой, обрезанный или выдуманный номер днём не становится.
 */
export function dateOfAvailabilityId(id: string, productId: string, optionId: string): string | null {
  const prefix = `${productId}-${optionId}-`;
  if (!id.startsWith(prefix)) return null;
  const date = id.slice(prefix.length);
  return isRealDate(date) ? date : null;
}

/**
 * Дни, которые тур БЕЗ календаря вправе отдать реселлеру свободными: от
 * `today` (по Камчатке), внутри запрошенного диапазона и внутри окна сезона,
 * если сезон записан и не прошёл. Сезон не записан или прошёл — окна нет
 * (как у брони на сайте: дату согласует оператор).
 *
 * `closed` — дни, которые в календаре закрыты (оператором или Ведаром): день
 * со строкой календаря — слово оператора, и «закрыто» свободным не называется.
 */
export function freesaleDays(
  tour: WindowInput,
  dateStart: string,
  dateEnd: string,
  today: string,
  closed: ReadonlySet<string> = new Set(),
): string[] {
  if (!isRealDate(dateStart) || !isRealDate(dateEnd) || !isRealDate(today)) return [];
  let from = dateStart > today ? dateStart : today;
  let to = dateEnd;
  const window = requestWindow(tour, today);
  if (window.kind === 'season') {
    if (window.from > from) from = window.from;
    if (window.to < to) to = window.to;
  }
  const days: string[] = [];
  // Предел стоит и здесь, а не только в схеме запроса: функцию может позвать
  // не роут, а список на каждый день диапазона — то, что и было дырой.
  // Счёт идёт по дням диапазона, закрытые в нём тоже считаются: предел — на
  // работу цикла, а не на длину ответа.
  let walked = 0;
  for (let ms = dayMs(from); ms <= dayMs(to) && walked < OCTO_AVAILABILITY_MAX_DAYS; ms += DAY_MS, walked += 1) {
    const day = new Date(ms).toISOString().slice(0, 10);
    if (!closed.has(day)) days.push(day);
  }
  return days;
}
