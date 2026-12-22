/**
 * Вызов двери брони без токена формы (#4477, решение владельца 22.12 — вариант
 * 2 вопроса 5 плана броней): брони нет, места не заняты. Заявка ложится
 * черновиком той же дверью, что у ИИ-агентов MCP (#3399, п. 4), и человек сам
 * отправляет её на /confirm. После «Отправить» она идёт оператору заявкой, а не
 * бронью, и автомат её не подтверждает.
 */
import { query } from '@/lib/database';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { confirmPageUrl, createPendingRequest, PENDING_REQUEST_TTL_MIN } from '@/lib/mcp/pending-request';
import { draftText } from '@/lib/mcp/human-confirmation';
import { BOOKING_REQUEST_TOOL } from '@/lib/mcp/public-tools';

export const CONFIRM_REQUIRED_CODE = 'CONFIRM_REQUIRED';

export type DirectCallDraft = { kind: 'draft'; url: string; expiresInMin: number } | { kind: 'not_found' } | { kind: 'failed' };

export async function draftDirectCall(b: {
  tourId: number; date: string; participants: number; name: string; phone: string; comment?: string; isSelf: boolean;
}): Promise<DirectCallDraft> {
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
