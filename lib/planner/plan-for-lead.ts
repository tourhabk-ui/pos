/**
 * lib/planner/plan-for-lead.ts — план поездки в заявке (#2304, шаг 2). Чистый
 * модуль: сводку собирает и браузер (/planner), и сервер (MCP по plan_id).
 *
 * ── Что было до 09.10 ─────────────────────────────────────────────────────
 *
 * Из /planner в заявку уходили названия дней (`day_plan`) и зоны — без
 * состава группы, уровня, туров и цен. Оператор видел «День 3. Вулканы —
 * Авачинская зона» и звонил переспрашивать то, что человек уже выбрал. Поля
 * `day_plan` и `recommendation` при этом не читал никто: ни админка, ни
 * уведомление — объявление без потребителя (§10.09).
 *
 * ── Что здесь ─────────────────────────────────────────────────────────────
 *
 * Одна форма плана для заявки: состав и уровень, дни с датами и турами (тур,
 * оператор, цена с единицей или «цену называет оператор»), смета на группу
 * (`estimateGroup` — та же формула, что на экране). И одна запись словами —
 * `planLeadLines`: её читают уведомление в Телеграм и карточка лида в
 * админке, чтобы две поверхности не разошлись в подписях.
 *
 * Персональных данных здесь нет и быть не должно: сводка уходит в разбор
 * лида моделью (lead-processor), а имя и телефон живут в своих колонках.
 */
import { estimateGroup, type EstimateDay, type EstimateProfile, type GroupEstimate } from '@/lib/planner/estimate';
import type { BudgetTier, DayType, ZoneId } from '@/lib/planner/constants';
import { asTripOrigin, type TripOrigin } from '@/lib/planner/trip-origin';
import { PRICE_UNIT_SHORT } from '@/lib/tours/labels';
import type { PlanChoices } from '@/lib/planner/plan-choices';
import { planItemStatus, uncheckedItemsLine, type PlanItemDay, type PlanItemStatus, type TourCalendar } from '@/lib/planner/item-status';

/** День в том объёме, что нужен заявке. День движка и день экрана подходят. */
export interface PlanLeadInputDay extends EstimateDay {
  realTour?: EstimateDay['realTour'] & { operatorName?: string; calendar?: TourCalendar };
  availableDate?: string;
  /** Ответ наличия на дату дня (движок): `none` — в этот день мест нет. */
  availability?: 'open' | 'none' | 'unread';
  availabilityCheckedAt?: string;
  capacityWarning?: string;
  /** Дату тура открыл Ведар, а не оператор (метка 1543, пункт 0.8 плана броней). */
  vedarSeats?: boolean;
  activityMode?: PlanItemDay['activityMode'];
}

export interface PlanLeadDay {
  day: number;
  /** Дата дня, `YYYY-MM-DD`; null — план без дат. */
  date: string | null;
  type: DayType;
  title: string;
  zone: ZoneId;
  tour?: {
    id: string;
    operator?: string;
    /** Цена за единицу по правилу брони; нет — смотри `price_missing`. */
    price?: number;
    unit?: string;
    price_missing?: string;
    /** Ближайшая свободная дата тура в окне поездки. */
    available_date?: string;
    /** В день плана у тура мест нет (разбор планера 14.11: строка терялась). */
    no_seats?: true;
    /**
     * Дату `available_date` открыл Ведар, а не оператор: «свободно» о ней не
     * говорится — места оператор не подтверждал (пункт 0.8 плана броней).
     */
    vedar_seats?: true;
  };
  /** День продолжения многодневного тура: цена — в первом дне. */
  continues_tour?: true;
  /**
   * Метка пункта (#3399, п. 7) — та, что человек видел на карточке дня. Нет
   * поля — заявка до 15.11 или день не про занятие.
   */
  status?: PlanItemStatus;
}

export interface PlanForLead {
  v: 1;
  party: { adults: number; children: number[] };
  budget_tier: BudgetTier;
  trip_origin: TripOrigin;
  arrival: string | null;
  /**
   * Последний день поездки, `YYYY-MM-DD` (разбор планера 14.11): менеджер и
   * Телеграм не видели дат поездки вовсе. Нет поля — план до 14.11.
   */
  departure?: string | null;
  days: PlanLeadDay[];
  estimate: {
    people: number;
    total: [number, number];
    per_person: [number, number];
    from_tours: [number, number];
    lines: Array<{ label: string; basis: string; total: [number, number] | null }>;
    unpriced: string[];
  };
  /**
   * Что ещё человек отметил в планировщике: жильё, трансфер аэропорта, машину
   * напрокат (аудит 07.11, H6). Нет поля — не записано (план до 07.11 или
   * агент без формы), а не «не нужно».
   */
  needs?: PlanNeeds;
  /** Выбранное жильё на стоянки (#2304, шаг 3); нет — не выбирали. */
  lodging?: Array<{
    accommodation_id: string; name: string; zone: ZoneId;
    check_in: string; check_out: string; nights: number;
    /** Цена стоянки на группу по правилу брони; нет — смотри price_note. */
    total?: number; rooms?: number; room?: string; price_note?: string;
  }>;
  /**
   * Места в поездках перевозчиков — только в заявках до 13.10: продажу мест
   * сняли (владелец: «бронируют целую машину а не место в ней»), и planForLead
   * их больше не пишет. Читатель оставлен ради старых заявок в карточке лида.
   */
  transfers?: Array<{
    trip_id: string; date: string; from: string; to: string; seats: number;
    price_per_seat?: number; carrier: string;
  }>;
}

/** Галочки «что ещё нужно» из планировщика. */
export interface PlanNeeds {
  lodging: boolean;
  transfer: boolean;
  car: boolean;
}

function dateOf(arrival: string | null | undefined, day: number): string | null {
  if (!arrival) return null;
  const t = Date.parse(`${arrival.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(t) || day < 1 ? null : new Date(t + (day - 1) * 86_400_000).toISOString().slice(0, 10);
}

export function planForLead(
  days: PlanLeadInputDay[],
  profile: EstimateProfile & { arrivalDate?: string | null; departureDate?: string | null },
  choices?: PlanChoices,
  needs?: PlanNeeds,
): PlanForLead {
  // Смета заявки — та же, что на экране: с машиной напрокат без трансфера
  // аэропорта, если его не просили (аудит 07.11, E7).
  const est: GroupEstimate = estimateGroup(days, needs ? { ...profile, needs: { car: needs.car, transfer: needs.transfer } } : profile, choices);
  return {
    v: 1,
    ...(needs ? { needs: { lodging: needs.lodging, transfer: needs.transfer, car: needs.car } } : {}),
    party: { adults: profile.adults, children: [...profile.children] },
    budget_tier: profile.budgetTier,
    trip_origin: asTripOrigin(profile.tripOrigin),
    arrival: profile.arrivalDate ?? null,
    // Последний день — названный отъезд, иначе дата последнего дня плана.
    departure: profile.departureDate
      ?? dateOf(profile.arrivalDate, days.reduce((m, d) => Math.max(m, d.day), 0)),
    days: days.map((d): PlanLeadDay => {
      const status = planItemStatus(d);
      const base: PlanLeadDay = {
        day: d.day, date: dateOf(profile.arrivalDate, d.day), type: d.type, title: d.title, zone: d.zone,
        ...(status ? { status } : {}),
      };
      if (!d.realTour) return base;
      // Продолжение многодневного тура — без второй цены: она в первом дне.
      if (!d.realPrice && !d.priceMissing) return { ...base, continues_tour: true };
      return {
        ...base,
        tour: {
          id: d.realTour.tourId,
          ...(d.realTour.operatorName ? { operator: d.realTour.operatorName } : {}),
          ...(d.realPrice ? { price: d.realPrice } : {}),
          ...(d.realTour.priceUnit ? { unit: d.realTour.priceUnit } : {}),
          ...(d.priceMissing ? { price_missing: d.priceMissing } : {}),
          // Занятость не прочиталась (сверка метки при чтении записанного плана
          // не удалась) — «свободно с …» о дате не говорится (ревью #4207).
          ...(d.availableDate && d.availability !== 'unread' ? { available_date: d.availableDate } : {}),
          ...(d.availability === 'none' ? { no_seats: true as const } : {}),
          // Сохранённая поездка занятости не хранит (`availability` нет), а
          // метку хранит: «свободно с …» о такой дате не пишется и там (ревью #4207).
          ...(d.vedarSeats === true && d.availability !== 'none' && d.availability !== 'unread' ? { vedar_seats: true as const } : {}),
        },
      };
    }),
    estimate: {
      people: est.people,
      total: est.total,
      per_person: est.perPerson,
      from_tours: est.fromTours,
      lines: est.lines.map((l) => ({ label: l.label, basis: l.basis, total: l.total })),
      unpriced: est.unpriced,
    },
    ...(choices && choices.stays.length > 0 ? {
      lodging: choices.stays.map((st) => ({
        accommodation_id: st.accommodationId, name: st.name, zone: st.zone,
        check_in: st.checkIn, check_out: st.checkOut, nights: st.nights,
        ...(st.price?.kind === 'priced'
          ? { total: st.price.total, rooms: st.price.rooms, room: st.price.roomName }
          : { price_note: st.price ? 'группа в один тип номеров не помещается — номера и цену подберёт хозяин' : 'цену на группу назовёт хозяин' }),
      })),
    } : {}),
  };
}

// ── Словами: уведомление и карточка лида ─────────────────────────────────────

const BUDGET_WORD: Record<BudgetTier, string> = { economy: 'эконом', comfort: 'комфорт', premium: 'премиум' };
const rub = (n: number) => `${Math.round(n).toLocaleString('ru-RU')} ₽`;
const range = ([a, b]: [number, number]) => (a === b ? rub(a) : `${rub(a)}–${rub(b)}`);
const ddmm = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
const plural = (n: number, one: string, few: string, many: string) =>
  (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);

/** Узнать сводку плана в source_data заявки (форма — с версией). */
export function asPlanForLead(v: unknown): PlanForLead | null {
  if (!v || typeof v !== 'object') return null;
  const p = v as Partial<PlanForLead>;
  if (p.v !== 1 || !p.party || !Array.isArray(p.days) || !p.estimate) return null;
  return p as PlanForLead;
}

/** Состав группы словами: «2 взр., дети 6, 10 лет». */
export function partyWords(party: PlanForLead['party']): string {
  const kids = party.children.length === 0 ? ''
    : party.children.length === 1 ? `, ребёнок ${party.children[0]} лет` : `, дети ${party.children.join(', ')} лет`;
  return `${party.adults} взр.${kids}`;
}

/** Тур дня словами: «Тур «Х» (ID12), Оператор, 13 000 ₽/чел., свободно с 03.08». */
export function tourWords(d: PlanLeadDay): string | null {
  if (!d.tour) return null;
  const price = d.tour.price_missing
    ? 'цену называет оператор'
    : d.tour.price
      ? `${rub(d.tour.price)}${(d.tour.unit && PRICE_UNIT_SHORT[d.tour.unit]) || ', за что — не записано'}`
      : null;
  return [
    `«${d.title}» (ID${d.tour.id})`,
    d.tour.operator,
    price,
    d.tour.no_seats
      ? (d.tour.available_date ? `в этот день мест нет, ближайшая свободная — ${ddmm(d.tour.available_date)}` : 'в этот день мест нет')
      : d.tour.available_date
        ? (d.tour.vedar_seats
          ? `дату ${ddmm(d.tour.available_date)} открыл Ведар, места на ней оператор не подтверждал`
          : `свободно с ${ddmm(d.tour.available_date)}`)
        : null,
  ].filter(Boolean).join(', ');
}

/** «ещё нужно: жильё, машина напрокат» — только отмеченное; ничего — null. */
export function needsWords(needs: PlanForLead['needs']): string | null {
  if (!needs) return null;
  const asked = [
    needs.lodging ? 'жильё' : null,
    needs.transfer ? 'трансфер из аэропорта' : null,
    needs.car ? 'машина напрокат' : null,
  ].filter(Boolean);
  return asked.length > 0 ? `ещё нужно: ${asked.join(', ')}` : null;
}

/** Цены туров в плане на группу; нет — так и сказано. */
function toursLine(est: PlanForLead['estimate']): string {
  const t = est.from_tours;
  return Array.isArray(t) && t[1] > 0 ? `Цены туров в плане: ${range(t)} на группу` : 'Цен туров в плане нет';
}

/**
 * Строки для человека: состав, смета, туры по дням. `withDates: false` — даты
 * поездки уже стоят своей строкой выше (заявка из анкеты планировщика).
 */
export function planLeadLines(plan: PlanForLead, opts: { withDates?: boolean } = {}): string[] {
  // Что ещё нужно — в строке группы, а не отдельной: уведомление в Телеграм
  // берёт первые две строки как группу и смету, остальное — как дни.
  const needs = needsWords(plan.needs);
  // Даты поездки — в строке группы (разбор планера 14.11): у заявки из MCP с
  // планом даты лежат только в плане, и менеджер их не видел.
  const dates = plan.arrival && opts.withDates !== false
    ? ` · ${ddmm(plan.arrival)}${plan.departure && plan.departure !== plan.arrival ? `–${ddmm(plan.departure)}` : ''}`
    : '';
  const lines = [
    `Группа: ${partyWords(plan.party)}${dates} · уровень «${BUDGET_WORD[plan.budget_tier] ?? plan.budget_tier}»${needs ? ` · ${needs}` : ''}`,
    // Только цены туров (слово владельца 14.11 «5 -1»); выбранное жильё —
    // своими строками ниже, со своей ценой. Итог `total` здесь не читается:
    // в заявках до 14.11 он нёс вилки «ориентир», зашитые в код, и оператор
    // читал их как смету.
    toursLine(plan.estimate)
      + (Array.isArray(plan.estimate.unpriced) && plan.estimate.unpriced.length > 0 ? ` · без цены: ${plan.estimate.unpriced.length}` : ''),
  ];
  for (const d of plan.days) {
    const t = tourWords(d);
    const when = `День ${d.day}${d.date ? ` (${ddmm(d.date)})` : ''}`;
    if (t) lines.push(`${when}: ${t}`);
    // Занятие без тура — тоже строка (разбор планера 14.11): план без туров
    // доходил до менеджера одной сметой, без единого дня.
    else if (d.type === 'activity' && !d.continues_tour) lines.push(`${when}: «${d.title}» — без тура`);
  }
  // Пункты, про которые не известно, что они состоятся, — одной строкой: план
  // с ними не готов, и заявка говорит это до отправки (#3399, п. 7).
  const unchecked = uncheckedItemsLine(plan.days.map((d) => ({ day: d.day, status: d.status ?? null })));
  if (unchecked) lines.push(unchecked);
  for (const l of plan.lodging ?? []) {
    const price = l.total !== undefined && l.rooms !== undefined
      ? `${l.rooms} ${plural(l.rooms, 'номер', 'номера', 'номеров')} «${l.room}», ${rub(l.total)}`
      : l.price_note ?? 'цену назовёт хозяин';
    // Названия может не быть: у не взятой заявки без адресата кабинет и очередь
    // убирают из `source_data` ключи с именами (`lib/leads/unclaimed-contact`),
    // и строка печатала «undefined» (нашлось 11.12). Без названия — без кавычек.
    const name = typeof l.name === 'string' && l.name.trim() !== '' ? `«${l.name}», ` : '';
    lines.push(`Жильё: ${name}${ddmm(l.check_in)}–${ddmm(l.check_out)} `
      + `(${l.nights} ${plural(l.nights, 'ночь', 'ночи', 'ночей')}), ${price}`);
  }
  for (const t of plan.transfers ?? []) {
    const seats = `${t.seats} ${plural(t.seats, 'место', 'места', 'мест')}`;
    const price = t.price_per_seat !== undefined ? `${seats} × ${rub(t.price_per_seat)}` : `${seats}, цену назовёт перевозчик`;
    lines.push(`Трансфер: ${t.from} — ${t.to}, ${ddmm(t.date)}, ${price} (${t.carrier})`);
  }
  return lines;
}
