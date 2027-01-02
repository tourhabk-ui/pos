/** Строгая проверка входа календаря занятости (#5013): лишнее поле — отказ. Серверный файл. */
import { z } from 'zod';
import { isRealDate } from '@/lib/analytics/kamchatka-day';
import { CLOSURE_MAX_TOURS } from '@/lib/tours/closures/rules';
import type { CalendarWriteInput } from '@/lib/tours/closures/screen-types';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isRealDate);
const tour = z.string().regex(/^[1-9]\d{0,17}$/);
const role = z.enum(['operator', 'guide']);
const uuid = z.string().uuid();
const spec = {
  tours: z.union([z.literal('all'), z.array(tour).min(1).max(CLOSURE_MAX_TOURS)]),
  mode: z.enum(['day', 'period', 'weekly']), from: day, to: day,
  weekdays: z.array(z.number().int().min(1).max(7)).max(7).refine((w) => new Set(w).size === w.length),
};
export const CalendarWrite: z.ZodType<CalendarWriteInput> = z.discriminatedUnion('action', [
  z.object({ action: z.literal('preview'), role, page: z.number().int().min(0).max(200).optional(), ...spec }).strict(),
  z.object({
    action: z.literal('apply'), role, id: uuid, reason: z.enum(['no_seats', 'not_working', 'weather']), seen: z.string().regex(/^(?:none|[0-9a-f]{32})$/), ...spec,
  }).strict(),
  z.object({ action: z.literal('reopen'), role, id: uuid }).strict(),
  z.object({ action: z.literal('open_day'), role, tours: z.array(tour).min(1).max(CLOSURE_MAX_TOURS), date: day }).strict(),
]);
