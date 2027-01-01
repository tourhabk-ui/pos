/**
 * Поля ответа get_tours — structuredContent по объявленной outputSchema (#5017).
 *
 * Чужой агент получал список туров только текстом и пересказывал его своими
 * словами; на пересказе терялись оговорки («мест не подтверждены», «цена за
 * группу»). Здесь те же туры — полями, в том же порядке и на той же странице,
 * что в тексте: порядок задаёт правило 1в (lib/tours/offer-order), страницу —
 * paginateTourText. Поля берутся из записи каталога, из которой напечатана
 * строка (CatalogTourEntry), а не разбором строки.
 *
 * Третье состояние у каждого поля (§4.0): нет цены — `price: null`, нет числа
 * мест — `seats: null` с причиной в `seats_note`, а не ноль.
 *
 * Полный текст ответа кладёт рядом поле `text` (lib/mcp/answer-text): клиент,
 * который показывает модели только поля, получает и все оговорки текста.
 *
 * Чистый модуль. Сторож: tests/unit/mcp-tours-structured.test.ts.
 */
import type { CatalogTourEntry } from '@/lib/kuzmich/core';
import { ANSWER_TEXT_PROPERTY } from '@/lib/mcp/answer-text-schema';
import { tourPath } from '@/lib/tours/tour-url';

/** Почему число мест такое, какое есть. */
export type SeatsNote =
  /** Число из календаря оператора на ближайшую дату. */
  | 'calendar'
  /** Дату и число мест открыл Ведар: места подтвердит оператор, числа не называем. */
  | 'vedar_opened'
  /** Календаря у тура нет: дату и места подтверждает оператор по заявке. */
  | 'no_schedule'
  /** Календарь есть, свободных мест на открытые даты нет. */
  | 'none_free'
  /** Не записано или не прочитано. */
  | 'unknown';

export interface StructuredTour {
  id: number;
  title: string;
  url: string;
  operator: string | null;
  price: { amount: number; unit: 'per_person' | 'per_tour' | 'per_day_per_person' | null; per_person_estimate: number | null } | null;
  duration: string | null;
  nearest_free_date: string | null;
  any_day_open: boolean | null;
  seats: number | null;
  seats_note: SeatsNote;
  season: { start: string | null; end: string | null };
}

export interface ToursStructured {
  tours: StructuredTour[];
}

/** Номера туров в порядке строк текста: «ID123: …» в начале строки. */
export function tourIdsInText(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/^ID(\d+):/gm)) {
    if (!out.includes(m[1]!)) out.push(m[1]!);
  }
  return out;
}

/** Единицы цены, которые объявляет схема; другая записанная — как «не записано» (null). */
const PRICE_UNITS = new Set(['per_person', 'per_tour', 'per_day_per_person']);

function unitOf(unit: string | null): 'per_person' | 'per_tour' | 'per_day_per_person' | null {
  return unit && PRICE_UNITS.has(unit) ? (unit as 'per_person' | 'per_tour' | 'per_day_per_person') : null;
}

function seatsOf(e: CatalogTourEntry): { seats: number | null; seats_note: SeatsNote } {
  const c = e.card;
  if (e.hasSchedule === false) return { seats: null, seats_note: 'no_schedule' };
  if (c?.vedarSeats) return { seats: null, seats_note: 'vedar_opened' };
  if (c?.seats == null) return { seats: null, seats_note: 'unknown' };
  return c.seats > 0 ? { seats: c.seats, seats_note: 'calendar' } : { seats: 0, seats_note: 'none_free' };
}

/**
 * Поля для туров, напечатанных в `text`. Тур, которого нет в указателе или
 * у которого нет полей карточки, в поля не попадает: выдумывать его поля
 * нельзя, а текст ответа (поле `text`) его всё равно называет.
 */
export function toursStructured(text: string, entries: ReadonlyMap<string, CatalogTourEntry>, base: string): ToursStructured {
  const tours: StructuredTour[] = [];
  for (const id of tourIdsInText(text)) {
    const e = entries.get(id);
    if (!e?.card) continue;
    tours.push({
      id: Number(id),
      title: e.card.title,
      url: `${base}${tourPath({ id })}`,
      operator: e.card.operator,
      price: e.price ? { amount: e.price.amount, unit: unitOf(e.price.unit), per_person_estimate: e.price.each } : null,
      duration: e.card.duration,
      nearest_free_date: e.order.nearestFreeDate ? String(e.order.nearestFreeDate).slice(0, 10) : null,
      any_day_open: e.order.anyDayOpen ?? null,
      ...seatsOf(e),
      season: { start: e.seasonStart ? String(e.seasonStart).slice(0, 10) : null, end: e.seasonEnd ? String(e.seasonEnd).slice(0, 10) : null },
    });
  }
  return { tours };
}

const NULLABLE_STRING = { type: ['string', 'null'] } as const;

/** outputSchema get_tours: текст целиком и туры этой страницы полями. */
export const TOURS_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    text: ANSWER_TEXT_PROPERTY,
    tours: {
      type: 'array',
      description: 'Tours on this page, in the same order as the text (platform rule, not a recommendation). Conditions, descriptions and the next page are in the text',
      items: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          title: { type: 'string', description: 'As the operator wrote it' },
          url: { type: 'string' },
          operator: NULLABLE_STRING,
          price: {
            type: ['object', 'null'],
            description: 'null — no price on file: the operator names it, do not quote a number',
            properties: {
              amount: { type: 'number', description: 'RUB' },
              unit: { type: ['string', 'null'], enum: ['per_person', 'per_tour', 'per_day_per_person', null], description: 'null — unit not on file, amount cannot be compared' },
              per_person_estimate: { type: ['number', 'null'], description: 'Only for a per-group price: estimate per person for a full group' },
            },
            required: ['amount', 'unit', 'per_person_estimate'],
          },
          duration: NULLABLE_STRING,
          nearest_free_date: { type: ['string', 'null'], description: 'YYYY-MM-DD, nearest date with free seats' },
          any_day_open: { type: ['boolean', 'null'], description: 'Operator accepts requests for any day of the season' },
          seats: { type: ['integer', 'null'], description: 'Free seats on nearest_free_date; null — see seats_note' },
          seats_note: {
            type: 'string',
            enum: ['calendar', 'vedar_opened', 'no_schedule', 'none_free', 'unknown'],
            description: 'calendar — operator calendar; vedar_opened — date opened by Vedar, the operator confirms seats; no_schedule — no calendar, the operator confirms the date; none_free — no free seats on open dates; unknown — not on file',
          },
          season: {
            type: 'object',
            properties: { start: NULLABLE_STRING, end: NULLABLE_STRING },
            required: ['start', 'end'],
          },
        },
        required: ['id', 'title', 'url', 'operator', 'price', 'duration', 'nearest_free_date', 'any_day_open', 'seats', 'seats_note', 'season'],
      },
    },
  },
  required: ['text', 'tours'],
} as const;
