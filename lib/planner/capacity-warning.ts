/**
 * lib/planner/capacity-warning.ts — строка о местах тура на дату для группы.
 *
 * Одно правило у движка при сборке дня (`recommendTrip`), у перечитки дня
 * после правки плана (`tour-day-reread`) и у чтения плана, записанного до
 * метки «дату открыл Ведар» (`seats-origin-on-read`). Модуль без базы: его
 * зовёт и чтение черновика.
 */
import { VEDAR_SEATS_SHORT_TEXT } from '@/lib/tours/seats-origin';

/** «1 место / 2 места / 5 мест». */
function seatsWord(n: number): string {
  const m100 = n % 100;
  if (m100 >= 11 && m100 <= 14) return 'мест';
  const m10 = n % 10;
  if (m10 === 1) return 'место';
  if (m10 >= 2 && m10 <= 4) return 'места';
  return 'мест';
}

/** «из 1 места / из 4 мест»: после «из» — родительный падеж. */
function ofSeats(n: number): string {
  return `из ${n} ${n % 10 === 1 && n % 100 !== 11 ? 'места' : 'мест'}`;
}

/** Начало строки «группа больше потолка тура»: слово о туре, а не о числе мест даты. */
export const CAPACITY_CEILING_PREFIX = 'На выезд тур берёт до ';

/**
 * Строка о местах — тем же правилом, что у движка: мест меньше, чем людей, —
 * «возможно, придётся выбрать другую дату»; три и меньше — «высокий спрос».
 *
 * Группа больше потолка тура — другой разговор (разбор 08.11: 24 человека на
 * тур, который берёт четверых, получали «возможно, придётся выбрать другую
 * дату», хотя другая дата не поможет). Потолок называется как записанный у
 * тура: он бывает и заглушкой автора миграции, подтверждает оператор.
 *
 * `vedar` — дату открыл Ведар, а не оператор (метка 1543, пункт 0.8 плана
 * броней): числа мест в строке нет, «высокого спроса» тоже — места никто не
 * занимал. Мест по числу Ведара на группу не хватает — `VEDAR_SEATS_SHORT_TEXT`.
 */
export function capacityWarningFor(remaining: number, maxParticipants: number | null, participants: number, vedar = false): string | undefined {
  if (maxParticipants !== null && participants > maxParticipants) {
    return `${CAPACITY_CEILING_PREFIX}${maxParticipants} чел. (так записано у тура), вас ${participants}: на одну дату вся группа не войдёт. `
      + 'Заявка на всю группу уйдёт оператору запросом: несколько выездов или своя группа — по договорённости с ним.';
  }
  if (vedar) return remaining < participants ? VEDAR_SEATS_SHORT_TEXT : undefined;
  if (remaining < participants) {
    // Потолок не записан (группа без ограничения) — «из N» не выдумывается (E3).
    const seats = maxParticipants !== null ? `${remaining} ${ofSeats(maxParticipants)}` : `${remaining} ${seatsWord(remaining)}`;
    return `Свободно ${seats}, вас ${participants}. Возможно, придётся выбрать другую дату.`;
  }
  if (remaining <= 3) return `Осталось ${remaining} ${seatsWord(remaining)} — высокий спрос`;
  return undefined;
}
