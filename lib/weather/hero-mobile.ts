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

/**
 * Слово уровня для строки предупреждения на телефоне (v6): без заливки, поэтому
 * уровень назван ТЕКСТОМ, цвет его не заменяет. Красный — только у уровня 3.
 */
export const WARNING_LEVEL_TITLE: Record<MeteoWarningItem['severity'], string> = {
  1: 'Жёлтое предупреждение',
  2: 'Оранжевое предупреждение',
  3: 'Красное предупреждение',
};

/**
 * Вторая строка предупреждения: явление и район из заголовка Росгидромета.
 * «Ветер — жёлтый уровень (юг края)» → «Ветер, юг края». Заголовок другой формы
 * не режем и не переписываем: он идёт как есть.
 */
export function warningPhenomenon(title: string): string {
  const m = /^(.+?)\s+[—–-]\s+\S+\s+уровень(?:\s*\((.+)\))?\s*$/u.exec(title.trim());
  if (!m) return title.trim();
  return m[2] ? `${m[1].trim()}, ${m[2].trim()}` : m[1].trim();
}

const MONTH_SHORT = ['янв.', 'фев.', 'мар.', 'апр.', 'мая', 'июн.', 'июл.', 'авг.', 'сен.', 'окт.', 'ноя.', 'дек.'];

/** «6 дек. 21:00» по Камчатке; не разобрали срок — null (не выдумываем). */
export function untilShort(iso: string | null | undefined): { text: string; iso: string } | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kamchatka',
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const month = MONTH_SHORT[Number(get('month')) - 1];
  if (!month) return null;
  return { text: `${Number(get('day'))} ${month} ${get('hour')}:${get('minute')}`, iso: d.toISOString() };
}

/** «обновлено 14:29» — время получения прогноза по Камчатке; нет времени — null. */
export function updatedAtShort(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kamchatka' }).format(d);
}
