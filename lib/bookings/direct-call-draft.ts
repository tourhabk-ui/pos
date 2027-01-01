/**
 * Вызов двери брони без токена формы (#4477, решение владельца 22.12 — вариант
 * 2 вопроса 5 плана броней): брони нет, места не заняты. Заявка ложится
 * черновиком той же дверью, что у ИИ-агентов MCP (#3399, п. 4), и человек сам
 * отправляет её на /confirm. После «Отправить» она идёт оператору заявкой, а не
 * бронью, и автомат её не подтверждает.
 *
 * Дверь брони пропускает больше, чем заявка MCP: группу до ста человек, номер
 * из любых десяти знаков. Черновик с такими данными отказал бы человеку уже
 * после нажатия, поэтому отказ называется сразу, до ссылки.
 */
import { LEAD_PHONE_INVALID } from '@/lib/leads/lead-phone';
import { query } from '@/lib/database';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { confirmPageUrl, createPendingRequest, PENDING_REQUEST_TTL_MIN } from '@/lib/mcp/pending-request';
import { draftText } from '@/lib/mcp/human-confirmation';
import { BOOKING_REQUEST_TOOL } from '@/lib/mcp/public-tools';
import { implausiblePhone, normalizePhone } from '@/lib/mcp/normalize-phone';
import { isRealDate } from '@/lib/seat-requests/core';

export const CONFIRM_REQUIRED_CODE = 'CONFIRM_REQUIRED';

export type DirectCallDraft =
  | { kind: 'draft'; url: string; expiresInMin: number }
  | { kind: 'invalid'; field: string; message: string }
  | { kind: 'not_found' }
  | { kind: 'failed' };

interface DirectCall { tourId: number; date: string; participants: number; name: string; phone: string; comment?: string; isSelf: boolean }

/** Что заявка MCP не примет (bookingRequestArgsSchema в app/api/mcp/route.ts), хотя дверь брони пропустила. */
function refusedByRequest(b: DirectCall): { field: string; message: string } | null {
  const phone = normalizePhone(b.phone);
  if (!phone || implausiblePhone(phone)) return { field: 'tourist_phone', message: LEAD_PHONE_INVALID };
  if (!isRealDate(b.date)) return { field: 'booking_date', message: 'Такой даты нет в календаре. Проверьте дату.' };
  if (b.participants > 30) return { field: 'participants_count', message: 'Не больше 30 участников в одной заявке' };
  if (b.name.trim().length > 120) return { field: 'tourist_name', message: 'Имя длиннее 120 символов' };
  return null;
}

export async function draftDirectCall(b: DirectCall): Promise<DirectCallDraft> {
  const refused = refusedByRequest(b);
  if (refused) return { kind: 'invalid', ...refused };
  let title: string;
  try {
    const { rows } = await query<{ title: string }>(
      `SELECT ot.title FROM operator_tours ot WHERE ot.id = $1::bigint AND ${publicTourSql('ot')}`, [b.tourId],
    );
    if (!rows[0]) return { kind: 'not_found' };
    title = rows[0].title;
  } catch (err) {
    const e = err as { code?: string; message?: string } | null;
    console.error('[bookings/direct-call] тур не прочитан:', `sqlstate=${e?.code ?? 'нет'}`, e?.message ?? String(err));
    return { kind: 'failed' };
  }
  const token = await createPendingRequest({
    tool: BOOKING_REQUEST_TOOL.name,
    args: {
      tour: String(b.tourId), date: b.date, participants: b.participants, name: b.name, phone: b.phone,
      ...(b.comment ? { comment: b.comment } : {}),
    },
    draftText: draftText(`заявка оператору на тур "${title}" (ID${b.tourId}), ${b.date}, участников ${b.participants}.`, 'оператору тура'),
    consentPurposes: ['operator'],
    planRevision: null,
    via: 'mcp',
    isSelf: b.isSelf,
  });
  return token ? { kind: 'draft', url: confirmPageUrl(token), expiresInMin: PENDING_REQUEST_TTL_MIN } : { kind: 'failed' };
}
