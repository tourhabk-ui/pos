/**
 * lib/trips/day-availability.ts — что страница плана поездки (/trip/[token])
 * говорит о местах тура на дату дня. Производитель — share-API
 * (app/api/trips/share/[token]/route.ts), потребитель — страница
 * (app/trip/[token]/_TripShareClient.tsx) и её строка `dayAvailabilityLine`.
 *
 * Пять исходов (§4.0): места есть; мест нет (тур ведёт расписание) и, если
 * нашлась, ближайшая свободная дата; расписания нет — дату подтвердит оператор;
 * проверить не смогли. До пруфа с прода 06.11 страница знала только первый, а
 * остальные три молча превращались в «от … ₽ · оставить заявку». Пятый — с
 * 07.11 (аудит планировщика, H14): места есть, но на всю группу не хватает;
 * до этого одно место на двоих было «места есть».
 */
import { kamchatkaStamp } from '@/lib/safety/place-day-status';
import { VEDAR_SEATS_DAY_WORDS } from '@/lib/tours/seats-origin';

/**
 * `short` (аудит 07.11, H14) — места на дату есть, но на всю группу не
 * хватает. Число людей в ответ не входит: состав группы по ссылке не виден.
 */
export type TripDayAvailabilityState = 'open' | 'none' | 'on_request' | 'unread' | 'short';

export interface TripDayAvailability {
  date: string;
  /**
   * Свободных мест на дату. Нет поля у `open` и `short` — дату открыл Ведар
   * (`vedar`): числа, которого оператор не подтверждал, ответ не несёт.
   */
  remaining?: number;
  /**
   * Дату открыл Ведар, а не оператор (метка 1543, пункт 0.8 плана броней):
   * места на ней оператор не подтверждал, и числа в ответе нет.
   */
  vedar?: true;
  /** Нет поля — старый ответ API: только «места есть». */
  state?: TripDayAvailabilityState;
  /** У `none` и `short`: ближайшая дата в окне поиска, где хватит мест на всю группу. */
  next?: string;
  /** Дату `next` тоже открыл Ведар: «хватит мест» о ней не говорится. */
  nextVedar?: true;
  /**
   * Когда share-API прочитал места (ISO). Дата, ответ наличия и время
   * проверки — доказательство (совет, пересланный владельцем 07.11,
   * принцип 2): страница называет время у «места есть» и «мест нет».
   */
  checkedAt?: string;
}

/** «12.08» из YYYY-MM-DD. */
export function ddmmOf(iso: string): string {
  const [, m, d] = iso.split('-');
  return d && m ? `${d}.${m}` : iso;
}

function seatsWord(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return 'место';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'места';
  return 'мест';
}

export interface DayAvailabilityView {
  tone: 'ok' | 'warn' | 'muted';
  text: string;
  /** Подпись действия у тура дня. */
  cta: string;
  /** Дата, на которую вести заявку (`?date=`), или null — без даты. */
  ctaDate: string | null;
}

/** « · проверено 07.11, 14:05 по Камчатке»; нет времени — пусто (старый ответ API). */
function checkedWords(a: TripDayAvailability): string {
  return a.checkedAt && Number.isFinite(Date.parse(a.checkedAt))
    ? ` · проверено ${kamchatkaStamp(a.checkedAt)} по Камчатке`
    : '';
}

/** Ближайшая дата для всей группы: у даты, открытой Ведаром, — без «свободная» и «хватит». */
function nextWords(a: TripDayAvailability, lead: string): string {
  if (!a.next) return '';
  return a.nextVedar
    ? `; ближайшая дата для заявки на всю группу — ${ddmmOf(a.next)} (её открыл Ведар, места оператор не подтверждал)`
    : `; ${lead} — ${ddmmOf(a.next)}`;
}

/** Строка мест и подпись действия у тура дня — чистая, под тестом. */
export function dayAvailabilityLine(a: TripDayAvailability): DayAvailabilityView {
  const state = a.state ?? 'open';
  if (state === 'open' && a.vedar) {
    // Дату открыл Ведар: «места есть» — слово оператора, а он их не подтверждал.
    return { tone: 'muted', text: `на ${ddmmOf(a.date)} ${VEDAR_SEATS_DAY_WORDS}${checkedWords(a)}`, cta: 'оставить заявку', ctaDate: a.date };
  }
  if (state === 'open') {
    const n = a.remaining ?? 0;
    return { tone: 'ok', text: `на ${ddmmOf(a.date)} — ${n} ${seatsWord(n)}${checkedWords(a)}`, cta: 'оставить заявку', ctaDate: a.date };
  }
  if (state === 'none') {
    return {
      tone: 'warn',
      text: `на ${ddmmOf(a.date)} свободных мест нет${a.next ? nextWords(a, 'ближайшая свободная дата') : '; в ближайшие два месяца свободных дат не нашли'}${checkedWords(a)}`,
      cta: a.next ? `заявка на ${ddmmOf(a.next)}` : 'другие даты',
      ctaDate: a.next ?? null,
    };
  }
  if (state === 'short') {
    const what = a.vedar
      ? `на ${ddmmOf(a.date)} ${VEDAR_SEATS_DAY_WORDS}, и по числу Ведара на всю группу мест не хватит`
      : `на ${ddmmOf(a.date)} свободно ${a.remaining ?? 0} ${seatsWord(a.remaining ?? 0)} — на всю группу не хватит`;
    return {
      tone: 'warn',
      text: `${what}${nextWords(a, 'ближайшая дата, где хватит на всех,')}${checkedWords(a)}`,
      cta: a.next ? `заявка на ${ddmmOf(a.next)}` : 'спросить оператора',
      ctaDate: a.next ?? a.date,
    };
  }
  if (state === 'on_request') {
    return {
      tone: 'muted',
      text: `расписания в системе нет — дату ${ddmmOf(a.date)} подтвердит оператор по заявке`,
      cta: 'оставить заявку',
      ctaDate: a.date,
    };
  }
  return {
    tone: 'muted',
    text: `места на ${ddmmOf(a.date)} проверить не удалось — уточните на странице тура`,
    cta: 'проверить даты',
    ctaDate: null,
  };
}
