/**
 * GET /api/operator/calendar/ical
 * Экспорт подтверждённых бронирований оператора в формате RFC 5545 (.ics).
 * Совместим с Google Calendar, Apple Calendar, Outlook.
 *
 * Query params:
 *   months — кол-во месяцев вперёд (default: 3, max: 12)
 */

import { NextRequest, NextResponse } from 'next/server';
import { oneLine } from '@/lib/security/one-line';
import { pool } from '@/lib/db-pool';
import { requireOperatorTeam } from '@/lib/operators/team-access';

export const dynamic = 'force-dynamic';

interface BookingRow {
  id: string;
  tour_title: string;
  booking_date: string;
  participants: number;
  tourist_name: string | null;
  tourist_phone: string | null;
  final_price: string | null;
  booking_status: string;
  special_requests: string | null;
  created_at: Date;
}

function icalDate(dateStr: string): string {
  // YYYY-MM-DD → YYYYMMDD (all-day event)
  return dateStr.replace(/-/g, '');
}

function nextDay(dateStr: string): string {
  // DTEND у all-day события ЭКСКЛЮЗИВНЫЙ (RFC 5545): равный DTSTART он даёт
  // событие нулевой длины, которое часть календарей вовсе не показывает
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

function icalDateTime(dt: Date): string {
  return dt.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
}

function escapeIcal(str: string): string {
  return str
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '');
}

function foldLine(line: string): string {
  // RFC 5545: fold lines longer than 75 octets
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;

  const lines: string[] = [];
  let pos = 0;
  let first = true;
  while (pos < line.length) {
    const chunk = line.slice(pos, pos + (first ? 75 : 74));
    lines.push(first ? chunk : ' ' + chunk);
    pos += first ? 75 : 74;
    first = false;
  }
  return lines.join('\r\n');
}

/** Имя календаря — имя кабинета, а не того, кто его скачал (менеджер команды). */
async function getCabinetName(partnerId: string): Promise<string> {
  const { rows } = await pool.query(
    `SELECT name FROM partners WHERE id = $1`,
    [partnerId]
  );
  return (rows[0]?.name as string | undefined) ?? 'Оператор';
}

export async function GET(request: NextRequest) {
  // Кабинет — свой у владельца или командный у менеджера (CRM 2г). Брони с
  // контактами туристов менеджер и так ведёт в списке броней.
  const ctx = await requireOperatorTeam(request, { noProfileStatus: 404 });
  if (ctx instanceof NextResponse) return ctx;
  const operatorId = ctx.partnerId;

  const { searchParams } = new URL(request.url);
  const months = Math.min(12, Math.max(1, Number(searchParams.get('months') ?? '3')));

  const dateFrom = new Date().toISOString().slice(0, 10);
  const dateTo   = new Date(Date.now() + months * 30 * 86_400_000).toISOString().slice(0, 10);

  const { rows } = await pool.query<BookingRow>(
    `SELECT
       b.id::text,
       t.title            AS tour_title,
       b.booking_date::text,
       b.participants,
       b.tourist_name,
       b.tourist_phone,
       b.final_price,
       b.booking_status,
       b.special_requests,
       b.created_at
     FROM operator_bookings b
     JOIN operator_tours t ON b.operator_tour_id = t.id
     WHERE t.operator_id = $1
       AND b.booking_date >= $2
       AND b.booking_date <= $3
       AND b.booking_status IN ('confirmed', 'new', 'completed')
       AND b.deleted_at IS NULL
     ORDER BY b.booking_date ASC, b.created_at ASC`,
    [operatorId, dateFrom, dateTo]
  );

  const operatorName = await getCabinetName(operatorId);
  const now = new Date();

  const STATUS_ICAL: Record<string, string> = {
    confirmed: 'CONFIRMED',
    new:       'TENTATIVE',
    completed: 'CONFIRMED',
  };

  const events = rows.map(b => {
    const status    = STATUS_ICAL[b.booking_status] ?? 'TENTATIVE';
    const summary   = escapeIcal(oneLine(`${b.tour_title} — ${b.tourist_name ?? 'Гость'} (${b.participants} чел)`));
    const startDay  = icalDate(b.booking_date);
    const price     = b.final_price ? Number(b.final_price).toLocaleString('ru-RU') + ' ₽' : '';
    const descParts = [
      b.tourist_name  ? `Турист: ${oneLine(b.tourist_name)}` : '',
      b.tourist_phone ? `Тел: ${oneLine(b.tourist_phone)}`   : '',
      price           ? `Сумма: ${price}`            : '',
      b.special_requests ? `Запросы: ${oneLine(b.special_requests)}` : '',
    ].filter(Boolean);
    // Перенос настоящий: escapeIcal сам пишет его как «\n». Готовое «\n» он
    // экранировал второй раз, и календарь показывал его буквами.
    const description = escapeIcal(descParts.join('\n'));

    return [
      'BEGIN:VEVENT',
      // UID сменил домен вместе с брендом: при повторном импорте старого и
      // нового файла событие может задублироваться — разовая цена ребренда
      foldLine(`UID:booking-${b.id}@vedarai.ru`),
      foldLine(`DTSTART;VALUE=DATE:${startDay}`),
      foldLine(`DTEND;VALUE=DATE:${nextDay(b.booking_date)}`),
      foldLine(`DTSTAMP:${icalDateTime(now)}`),
      foldLine(`CREATED:${icalDateTime(b.created_at)}`),
      foldLine(`SUMMARY:${summary}`),
      description ? foldLine(`DESCRIPTION:${description}`) : '',
      'LOCATION:Камчатка',
      `STATUS:${status}`,
      foldLine(`CATEGORIES:Туры\\,Ведар`),
      'END:VEVENT',
    ].filter(Boolean).join('\r\n');
  });

  const calendar = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Vedar//TourCalendar//RU',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    foldLine(`X-WR-CALNAME:Туры — ${escapeIcal(oneLine(operatorName))}`),
    'X-WR-TIMEZONE:Asia/Kamchatka',
    'X-WR-CALDESC:Бронирования туров на платформе Ведар',
    ...events,
    'END:VCALENDAR',
  ].join('\r\n');

  const filename = `vedar-tours-${dateFrom}.ics`;

  return new NextResponse(calendar, {
    status: 200,
    headers: {
      'Content-Type':        'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control':       'no-store',
    },
  });
}
