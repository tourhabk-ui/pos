/**
 * Срок, который назвала сводка: «06:00 24.10–06:00 25.10» и момент его конца.
 *
 * Отдельно от разбора сводки (`mchs-bulletin`): страница /safety берёт отсюда
 * только срок, а разбор тянет `schedule-terms` с просмотром назад — на нём
 * Safari до 16.4 падает при загрузке страницы (23.12). Чистый модуль.
 *
 * Сторожа: tests/unit/mchs-bulletin-2410.test.ts,
 * tests/unit/client-regex-no-lookbehind.test.tsx.
 */
import { kamchatkaDate } from '@/lib/analytics/kamchatka-day';

export interface BulletinPeriod {
  /** Как в сводке, без года, если источник год не написал: «06:00 24.10–06:00 25.10». */
  label: string;
}

const PERIOD_RE =
  /(?:с\s+)?(\d{1,2}:\d{2})\s+(\d{1,2})\.(\d{1,2})\.?(?:\s*(?:\d{4}|\d{2}))?\s*(?:по|до|[–—-])\s*(?:по\s+)?(\d{1,2}:\d{2})\s+(\d{1,2})\.(\d{1,2})\.?/;

function pad2(n: string): string {
  return n.padStart(2, '0');
}

function validTime(t: string): boolean {
  const [h, m] = t.split(':').map(Number);
  return h >= 0 && h <= 23 && m >= 0 && m <= 59;
}

function validDay(day: string, month: string): boolean {
  const d = Number(day);
  const mo = Number(month);
  return d >= 1 && d <= 31 && mo >= 1 && mo <= 12;
}

/** Период, который сводка назвала сама. Не разобралось — null, не «сегодня». */
export function parseBulletinPeriod(text: string): BulletinPeriod | null {
  const m = PERIOD_RE.exec(text);
  if (!m) return null;
  const t1 = m[1];
  const d1 = m[2];
  const mo1 = m[3];
  const t2 = m[4];
  const d2 = m[5];
  const mo2 = m[6];
  if (!validTime(t1) || !validTime(t2) || !validDay(d1, mo1) || !validDay(d2, mo2)) return null;
  return { label: `${pad2(t1.split(':')[0])}:${pad2(t1.split(':')[1])} ${pad2(d1)}.${pad2(mo1)}–${pad2(t2.split(':')[0])}:${pad2(t2.split(':')[1])} ${pad2(d2)}.${pad2(mo2)}` };
}

/** Камчатка — UTC+12 круглый год. */
const KAMCHATKA_OFFSET_MS = 12 * 3_600_000;

/**
 * Конец периода сводки «06:00 06.11–06:00 07.11» — момент UTC в мс; null —
 * период не разобран или года не из чего взять. Года в сводке нет: он берётся
 * из даты публикации по Камчатке, а период, кончающийся в январе после
 * декабрьской публикации, — в следующем году.
 */
export function periodEndMs(label: string | null, publishedIso: string | null | undefined): number | null {
  if (!label || !publishedIso) return null;
  const m = /–(\d{2}):(\d{2}) (\d{2})\.(\d{2})$/.exec(label);
  const published = Date.parse(publishedIso);
  if (!m || Number.isNaN(published)) return null;
  const [y, pubMonth] = kamchatkaDate(new Date(published)).split('-').map(Number);
  const month = Number(m[4]);
  const year = month < pubMonth - 6 ? y + 1 : y;
  return Date.UTC(year, month - 1, Number(m[3]), Number(m[1]), Number(m[2])) - KAMCHATKA_OFFSET_MS;
}
