/**
 * lib/planner/day-daylight.ts — светлое время дня плана (#5036): одно правило
 * на планер и страницу поездки. Дата — номер дня от прилёта, место — точка дня.
 * Свободный день, план без дат и день, чья точка — подставленный город
 * (`pointUnknown`), строки не получают.
 */
import { planDayDate } from './day-tour-link';
import { daylightLine } from '@/lib/weather/daylight';

export function planDayDaylight(
  day: { day: number; activityType?: string | null; coords?: readonly number[] | null; pointUnknown?: boolean },
  arrival: string | null | undefined,
): string | null {
  const date = arrival?.slice(0, 10);
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || day.activityType === 'rest' || day.pointUnknown) return null;
  return daylightLine(planDayDate(date, day.day - 1), day.coords?.[0], day.coords?.[1]);
}
