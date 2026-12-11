/**
 * Черновик для оператора (02.11, владелец: «хорошо Карт-бланш»): к новой
 * заявке — живые места на запрошенную дату и ближайшая свободная дата из
 * базы, в момент отправки (без кэша). Это только подсказка оператору: гостю
 * ничего не уходит, решает оператор кнопками заявки (#2931). Без ПД — строки
 * видны и в Telegram. Не прочиталось — так и сказано, цифр не выдумываем.
 */
import { liveFreeSeats, type LiveSeats } from '@/lib/operators/live-seats';
import { loadNearestFreeDates } from '@/lib/tours/nearest-free-date';
import { VEDAR_SEATS_OPERATOR_CHAT_NOTE, vedarSeatsChatTag } from '@/lib/tours/seats-origin';

export interface PredraftFacts {
  /** null — на дату нет строки календаря; 'failed' — база не ответила. */
  seatsOnDate: LiveSeats;
  /** `vedar` — число мест на ближайшей дате назвал Ведар (метка 1543). */
  nearest: { date: string; seats: number | null; vedar?: boolean; slots?: number | null } | null | 'failed';
}

/**
 * Общее число мест на дате назвал Ведар, а не оператор (метка 1543, пункт
 * 0.8): свободные оператору остаются, рядом — общее число с пометкой
 * (`vedarSeatsChatTag`), и «мест хватает» сказано как счёт по числу Ведара,
 * а не как факт. Объяснение — одно, в конце черновика.
 */
export function predraftLines(date: string, participants: number | null, f: PredraftFacts): string[] {
  const out = ['<b>Черновик для вас</b> (гостю не отправлен):'];
  const vedarNote = (lines: string[]) => [...lines, `- ${VEDAR_SEATS_OPERATOR_CHAT_NOTE}`];
  let vedar = false;
  if (f.seatsOnDate === 'failed') out.push(`- Места на ${date}: не прочитались, проверьте календарь.`);
  else if (f.seatsOnDate == null) out.push(`- На ${date} даты в календаре нет.`);
  else {
    const { free } = f.seatsOnDate;
    vedar = f.seatsOnDate.vedar;
    const enough = participants == null || free >= participants;
    const notes = [participants ? `просят ${participants}` : null, vedar ? vedarSeatsChatTag(f.seatsOnDate.slots) : null].filter(Boolean);
    out.push(`- Свободно на ${date}: ${free}${notes.length ? ` (${notes.join('; ')})` : ''}.`);
    if (enough && free > 0) {
      if (!vedar) { out.push('- Мест хватает — можно «Подтвердить».'); return out; }
      out.push('- По числу Ведара мест хватает — если у вас на деле столько мест всего, можно «Подтвердить».');
      return vedarNote(out);
    }
  }
  if (f.nearest === 'failed') out.push('- Ближайшая свободная дата не прочиталась.');
  else if (f.nearest && f.nearest.date !== date) {
    const nearVedar = f.nearest.vedar === true && f.nearest.seats != null;
    vedar = vedar || nearVedar;
    const seats = f.nearest.seats == null ? ''
      : nearVedar ? ` (свободно ${f.nearest.seats}, ${vedarSeatsChatTag(f.nearest.slots)})` : ` (мест ${f.nearest.seats})`;
    out.push(`- Ближайшая свободная дата: ${f.nearest.date}${seats} — можно «Другая дата».`);
  } else if (!f.nearest) out.push('- Свободных дат в календаре нет.');
  return vedar ? vedarNote(out) : out;
}

export async function loadPredraftFacts(tourId: number, date: string): Promise<PredraftFacts> {
  const seatsOnDate: PredraftFacts['seatsOnDate'] = await liveFreeSeats(tourId, date);
  const nd = await loadNearestFreeDates([tourId]);
  const nearest: PredraftFacts['nearest'] = nd.state === 'failed' ? 'failed'
    : nd.byId.get(String(tourId)) ? {
      date: nd.byId.get(String(tourId))!,
      seats: nd.seatsById.get(String(tourId)) ?? null,
      vedar: nd.vedarById.get(String(tourId)) === true,
      slots: nd.slotsById.get(String(tourId)) ?? null,
    } : null;
  return { seatsOnDate, nearest };
}

export async function operatorPredraft(tourId: number, date: string, participants: number | null): Promise<string[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
  return predraftLines(date, participants, await loadPredraftFacts(tourId, date));
}
