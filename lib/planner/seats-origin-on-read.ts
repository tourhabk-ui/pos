/**
 * lib/planner/seats-origin-on-read.ts — метка «дату открыл Ведар» у дней
 * плана, записанных до неё (пункт 0.8 плана броней, ревью #4207).
 *
 * С #4207 движок и перечитка дня на дате с меткой
 * `tour_availability.slots_origin = 'platform_capacity'` пишут `vedarSeats`
 * вместо числа мест. Записанное раньше так и лежит:
 * - черновик плана (`trip_plan_drafts`) — со `slotsRemaining` и строкой о
 *   местах с числом. Правка, которая дат не двигает, тур не перечитывает, а
 *   срок черновика продлевает, — и число уходило бы ИИ-агенту и в браузер
 *   (`/api/trips/share/<id>`) без конца;
 * - сохранённая поездка (`user_trips`) — с датой тура без метки: заявка из
 *   неё писала «свободно с …».
 *
 * Поэтому метку ставит чтение: даты туров дней сверяются с базой одним
 * запросом. На дате с меткой число снимается, ставится `vedarSeats`, а
 * строка о местах пересчитывается тем же правилом, что у движка
 * (`capacityWarningFor`), по числу, записанному в день.
 *
 * Тот же запрос снимает метку, которая больше не держится (ревью Bugbot
 * #4207): оператор поменял число мест — триггер 1543 снял метку в базе, — или
 * дату удалили. Тогда «места оператор не подтверждал» — уже неправда, а
 * нынешнего числа записанный план не знает: метка и строка с ней снимаются,
 * занятость дня — «не прочиталась» (`unread`), пока перечитка дня не вернёт
 * места.
 *
 * Исходы (§4.0): сверили; сверять нечего; сверить не смогли. Последний — не
 * «меток нет»: у дней, которые надо было сверить, снимается число и строка о
 * местах с ним, а занятость становится «не прочиталась» (`unread`): чья дата,
 * мы не знаем, и ни «места есть», ни «свободно с …» о ней не говорится. В лог
 * идёт строка с SQLSTATE.
 */
import { pool } from '@/lib/db-pool';
import { SLOTS_ORIGIN_PLATFORM } from '@/lib/tours/seats-origin';
import { capacityWarningFor, CAPACITY_CEILING_PREFIX } from './capacity-warning';

/** День плана в том объёме, что нужен сверке: день движка, экрана и сохранённой поездки. */
export interface SeatsOriginDay {
  realTour?: { tourId?: string; maxParticipants?: number | null } | null;
  availableDate?: string;
  availability?: 'open' | 'none' | 'unread';
  slotsRemaining?: number;
  capacityWarning?: string;
  vedarSeats?: boolean;
}

export type SeatsOriginRead = 'checked' | 'nothing_to_check' | 'failed';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// operator_tour_id — bigint: иной id в календаре не встретится, а приведение
// чужой строки уронило бы запрос.
const TOUR_ID = /^\d{1,18}$/;

/** Дни, дату тура которых надо сверить: дата есть, мест не «нет» и занятость прочитана. С меткой — тоже: она могла сняться. */
function candidateIndexes(days: readonly SeatsOriginDay[]): number[] {
  const out: number[] = [];
  days.forEach((d, i) => {
    const tourId = d.realTour?.tourId;
    if (typeof tourId !== 'string' || !TOUR_ID.test(tourId)) return;
    if (typeof d.availableDate !== 'string' || !ISO_DATE.test(d.availableDate)) return;
    if (d.availability === 'none' || d.availability === 'unread') return;
    out.push(i);
  });
  return out;
}

/** Метка на дне: числа нет, строка о местах — по правилу движка. */
function withMark<D extends SeatsOriginDay>(d: D, participants: number | null): D {
  const next: D = { ...d, vedarSeats: true };
  const remaining = d.slotsRemaining;
  delete next.slotsRemaining;
  if (d.capacityWarning && !d.capacityWarning.startsWith(CAPACITY_CEILING_PREFIX)) {
    // Прежняя строка («Свободно 2 из 15 мест…», «Осталось 3 места — высокий
    // спрос») несёт число и слово оператора — пересчитать без них.
    delete next.capacityWarning;
    if (typeof remaining === 'number' && participants !== null) {
      const warn = capacityWarningFor(remaining, d.realTour?.maxParticipants ?? null, participants, true);
      if (warn) next.capacityWarning = warn;
    }
  }
  return next;
}

/** Чья дата и сколько мест, не знаем: ни числа, ни строки с ним, занятость — «не прочиталась». */
function unreadDay<D extends SeatsOriginDay>(d: D): D {
  const next: D = { ...d, availability: 'unread' };
  delete next.slotsRemaining;
  if (d.capacityWarning && !d.capacityWarning.startsWith(CAPACITY_CEILING_PREFIX)) delete next.capacityWarning;
  return next;
}

/** Метка в базе снята (оператор поменял число мест или дату удалили): метки нет, мест не знаем. */
function withoutMark<D extends SeatsOriginDay>(d: D): D {
  const next = unreadDay(d);
  delete next.vedarSeats;
  return next;
}

/**
 * Сверить даты туров дней с меткой «дату открыл Ведар». `participants` —
 * размер группы, если он известен (черновик плана); `null` — строка о местах
 * не пересчитывается (сохранённая поездка ни числа, ни строки не хранит).
 * Возвращает новые дни; исходный массив не меняется.
 */
export async function markVedarSeatsOnRead<D extends SeatsOriginDay>(
  days: readonly D[],
  participants: number | null,
  where: string,
): Promise<{ days: D[]; read: SeatsOriginRead }> {
  const idx = candidateIndexes(days);
  if (idx.length === 0) return { days: [...days], read: 'nothing_to_check' };
  const tourIds = idx.map((i) => days[i].realTour!.tourId!);
  const dates = idx.map((i) => days[i].availableDate!);
  try {
    const { rows } = await pool.query<{ tour_id: string; date: string }>(
      `SELECT ta.operator_tour_id::text AS tour_id, ta.date::text AS date
         FROM tour_availability ta
         JOIN unnest($1::bigint[], $2::date[]) AS q(tour_id, day)
           ON ta.operator_tour_id = q.tour_id AND ta.date = q.day
        WHERE ta.slots_origin = $3
          AND ta.deleted_at IS NULL`,
      [tourIds, dates, SLOTS_ORIGIN_PLATFORM],
    );
    const marked = new Set(rows.map((r) => `${r.tour_id}|${r.date}`));
    const out = [...days];
    for (const i of idx) {
      const holds = marked.has(`${days[i].realTour!.tourId}|${days[i].availableDate}`);
      const had = days[i].vedarSeats === true;
      if (holds && !had) out[i] = withMark(days[i], participants);
      else if (!holds && had) out[i] = withoutMark(days[i]);
    }
    return { days: out, read: 'checked' };
  } catch (err) {
    const e = err as { code?: string; message?: string } | undefined;
    console.error('[planner] метка «дату открыл Ведар» у записанного плана не прочитана', {
      where, sqlstate: e?.code ?? null, message: e?.message ?? null,
    });
    // Не сверили — не знаем, кто открыл дату. Числа и строки с ним не
    // называем, а «места есть» и «свободно с …» — слова оператора: занятость
    // дня — «не прочиталась». Строка о потолке тура остаётся: она о туре, а
    // не о местах даты. Перечитка дня вернёт и число, и метку (ревью #4207).
    // День с меткой не трогаем: числа у него нет, а слова осторожнее
    // «не прочиталась» не станут.
    const out = [...days];
    for (const i of idx) if (days[i].vedarSeats !== true) out[i] = unreadDay(days[i]);
    return { days: out, read: 'failed' };
  }
}
