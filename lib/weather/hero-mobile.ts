/**
 * Правила мобильного героя /weather (v4, слово владельца 05.12: «мобильную
 * передавай»): строка условия «Пасмурно, сегодня небольшой снег» и плашка
 * предупреждения. Чистые функции — их проверяют вызовом, а не вёрсткой.
 *
 * Только поля, которые уже отдаёт прогноз: `w.now` (сейчас) и день из
 * `w.days` (сутки). Снег в строке не выдумывается: нет осадков за сутки —
 * дописки нет.
 */
import type { ForecastDay } from '@/lib/planner/intelligence';
import { PRECIP_DRY_MM } from '@/lib/weather/day-parts';
import type { MeteoWarningItem } from '@/lib/weather/weather-page';

/** Снег по кодам WMO: снегопад, зёрна, снежные ливни. */
const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);
/** Дождь по кодам WMO: морось, дождь, ледяной дождь, ливни. */
const RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82]);

const isPrecipCode = (c: number | null | undefined): boolean =>
  c !== null && c !== undefined && (SNOW_CODES.has(c) || RAIN_CODES.has(c) || c >= 95);

/**
 * Дописка к состоянию «сейчас»: «сегодня небольшой снег». Только если сейчас
 * осадков нет, а за сутки код осадков и миллиметры ≥ порога «сухо». Меньше
 * 1 мм — «небольшой». Грозу не дописываем: слово «гроза» говорит само небо.
 */
export function todayPrecipTail(
  nowCode: number | null | undefined,
  day: Pick<ForecastDay, 'weatherCode' | 'precipMm'> | undefined,
): string | null {
  if (!day || isPrecipCode(nowCode)) return null;
  if (day.precipMm === null || day.precipMm < PRECIP_DRY_MM) return null;
  const code = day.weatherCode;
  if (code === null || code === undefined) return null;
  const word = SNOW_CODES.has(code) ? 'снег' : RAIN_CODES.has(code) ? 'дождь' : null;
  if (!word) return null;
  return `сегодня ${day.precipMm < 1 ? 'небольшой ' : ''}${word}`;
}

/** «Пасмурно, сегодня небольшой снег»; нет описания — null. */
export function conditionLine(
  description: string | null | undefined,
  nowCode: number | null | undefined,
  day: Pick<ForecastDay, 'weatherCode' | 'precipMm'> | undefined,
): string | null {
  if (!description) return null;
  const tail = todayPrecipTail(nowCode, day);
  return tail ? `${description}, ${tail}` : description;
}

export type WarningTone = { word: string; bg: string; fg: string };

/** Слово и цвет плашки по высшему уровню. Красный — только КРАСНЫЙ Росгидромета, со словом. */
export const WARNING_TONE: Record<MeteoWarningItem['severity'], WarningTone> = {
  1: { word: 'ЖЁЛТОЕ ПРЕДУПРЕЖДЕНИЕ', bg: '#F5B83D', fg: '#2B1B00' },
  2: { word: 'ОРАНЖЕВОЕ ПРЕДУПРЕЖДЕНИЕ', bg: '#FB923C', fg: '#2B1200' },
  3: { word: 'КРАСНОЕ ПРЕДУПРЕЖДЕНИЕ', bg: '#B91C1C', fg: '#FFFFFF' },
};

/** Предупреждение для плашки: высший уровень, при равных — как пришло (список уже по убыванию). */
export function leadWarning(items: ReadonlyArray<MeteoWarningItem>): { item: MeteoWarningItem; more: number } | null {
  if (items.length === 0) return null;
  const item = items.reduce((m, w) => (w.severity > m.severity ? w : m), items[0]);
  return { item, more: items.length - 1 };
}
