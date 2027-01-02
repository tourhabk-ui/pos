/**
 * lib/planner/export-ics.ts — экспорт маршрута Ведара в календарь (.ics, RFC 5545).
 *
 * Формирует валидный файл iCalendar с зоной Asia/Kamchatka (UTC+12), датами,
 * названием, описанием, зоной/координатами и ссылкой на vedarai.ru.
 * Чистый модуль: работает в браузере без сети и в юнит-тестах.
 */
import { hidePlanCapacity } from '@/lib/planner/hide-plan-capacity';
import { ZONE_NAMES, type ZoneId } from './constants';

export interface IcsPlanDay {
  day: number;
  type?: string;
  title: string;
  description?: string;
  zone?: string;
  coords?: [number, number] | null;
  placeHref?: string | null;
  dayWarnings?: readonly string[];
  realTour?: {
    tourId?: string;
    slug?: string | null;
    operatorName?: string;
  } | null;
}

export interface ExportIcsInput {
  tripTitle?: string;
  tripId?: string | null;
  /** Дата прилёта YYYY-MM-DD; если не задана — используется fallbackStartDate. */
  arrivalDate?: string | null;
  /** Запасная дата старта YYYY-MM-DD (по умолчанию завтра по Камчатке). */
  fallbackStartDate?: string;
  days: readonly IcsPlanDay[];
  origin?: string;
  /** Фиксированный штамп генерации (для детерминированных тестов). */
  now?: Date;
}

const DEFAULT_ORIGIN = 'https://vedarai.ru';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Экранирование текста по RFC 5545 §3.3.11. */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

/** Сворачивание длинных строк на границе 75 октетов UTF-8 (RFC 5545 §3.1). */
export function foldIcsLine(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let currentBytes = 0;
  let maxBytes = 75;

  for (const ch of line) {
    const chBytes = enc.encode(ch).length;
    if (currentBytes + chBytes > maxBytes && current.length > 0) {
      parts.push(current);
      current = ` ${ch}`;
      currentBytes = 1 + chBytes;
      maxBytes = 75;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current.length > 0) parts.push(current);
  return parts.join('\r\n');
}

function addDaysIso(isoDate: string, offsetDays: number): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(ms)) return isoDate;
  return new Date(ms + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

function formatUtcStamp(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return `${y}${m}${d}T${hh}${mm}${ss}Z`;
}

function tomorrowKamchatka(now: Date): string {
  const kam = new Date(now.getTime() + 12 * 3_600_000 + 86_400_000);
  return kam.toISOString().slice(0, 10);
}

function resolveDayUrl(day: IcsPlanDay, origin: string, tripId?: string | null): string {
  if (day.placeHref) {
    if (day.placeHref.startsWith('http://') || day.placeHref.startsWith('https://')) return day.placeHref;
    if (day.placeHref.startsWith('/')) return `${origin}${day.placeHref}`;
  }
  if (day.realTour?.slug) {
    return `${origin}/tours/${day.realTour.slug}`;
  }
  if (tripId) {
    return `${origin}/hub/tourist/trips/${tripId}`;
  }
  return `${origin}/planner`;
}

function resolveLocation(day: IcsPlanDay): string {
  const zoneLabel = day.zone && day.zone in ZONE_NAMES
    ? ZONE_NAMES[day.zone as ZoneId]
    : (day.zone || 'Камчатка');
  return `${zoneLabel}, Камчатский край`;
}

function validCoords(coords: [number, number] | null | undefined): coords is [number, number] {
  return Array.isArray(coords) && coords.length === 2
    && Number.isFinite(coords[0]) && Number.isFinite(coords[1])
    && (coords[0] !== 0 || coords[1] !== 0);
}

/** Собирает полный RFC 5545 .ics текст для маршрута. */
export function buildPlanIcs(input: ExportIcsInput): string {
  const now = input.now ?? new Date();
  const dtstamp = formatUtcStamp(now);
  const origin = (input.origin || DEFAULT_ORIGIN).replace(/\/+$/, '');
  const calName = (input.tripTitle || 'Маршрут по Камчатке — Ведар').trim();
  const baseDate = input.arrivalDate && DATE_RE.test(input.arrivalDate.slice(0, 10))
    ? input.arrivalDate.slice(0, 10)
    : (input.fallbackStartDate && DATE_RE.test(input.fallbackStartDate)
      ? input.fallbackStartDate
      : tomorrowKamchatka(now));
  const uidBase = (input.tripId || baseDate).replace(/[^a-zA-Z0-9_-]/g, '');

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Vedar Kamchatka//Planner 2.0//RU',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(calName)}`,
    'X-WR-TIMEZONE:Asia/Kamchatka',
    'BEGIN:VTIMEZONE',
    'TZID:Asia/Kamchatka',
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:+1200',
    'TZOFFSETTO:+1200',
    'TZNAME:+12',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];

  for (const day of input.days) {
    const dayDate = addDaysIso(baseDate, Math.max(0, day.day - 1)).replace(/-/g, '');
    const url = resolveDayUrl(day, origin, input.tripId);
    const descParts: string[] = [];
    if (day.description?.trim()) descParts.push(day.description.trim());
    if (day.realTour?.operatorName) descParts.push(`Оператор: ${day.realTour.operatorName}`);
    if (day.dayWarnings && day.dayWarnings.length > 0) {
      descParts.push(`Важно: ${day.dayWarnings.map(hidePlanCapacity).join(' ')}`);
    }
    descParts.push(`Подробнее на Ведаре: ${url}`);

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:vedar-${uidBase}-day-${day.day}@vedarai.ru`);
    lines.push(`DTSTAMP:${dtstamp}`);
    lines.push(`DTSTART;TZID=Asia/Kamchatka:${dayDate}T090000`);
    lines.push(`DTEND;TZID=Asia/Kamchatka:${dayDate}T180000`);
    lines.push(`SUMMARY:${escapeIcsText(`День ${day.day}: ${day.title}`)}`);
    lines.push(`DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`);
    lines.push(`LOCATION:${escapeIcsText(resolveLocation(day))}`);
    if (validCoords(day.coords)) {
      lines.push(`GEO:${day.coords[0].toFixed(5)};${day.coords[1].toFixed(5)}`);
    }
    lines.push(`URL:${url}`);
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}

/** Имя файла для скачивания .ics. */
export function buildIcsFilename(arrivalDate?: string | null): string {
  const cleanDate = arrivalDate && DATE_RE.test(arrivalDate.slice(0, 10))
    ? `-${arrivalDate.slice(0, 10)}`
    : '';
  return `vedar-kamchatka${cleanDate}.ics`;
}

/** Скачивает .ics файл в браузере в один тап. */
export function downloadIcsFile(content: string, filename: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
