/**
 * POST /api/miniapp/voucher — полный PDF ваучера владельцу брони из
 * мини-приложения (решение владельца 06.12, шаг #3909) и отправка PDF в личный
 * чат бота MAX (P2, `action: 'send_to_chat'`).
 *
 * AUTH: подписанная initData, что у /api/miniapp/my-trip, а если её нет или
 * она протухла (5 минут) — сессия мини-приложения (cookie vedar_miniapp,
 * 4 часа, P1a): ваучер открывается и позже, пока жива сессия (P1c, блок 3).
 * Номер брони —
 * в теле запроса, не в адресе: ни токена, ни вечной ссылки, которую можно
 * переслать. Чужая, неподтверждённая или несуществующая бронь — одинаковый
 * 404, без «нет доступа». Бронь с датой раньше сегодняшней (Камчатка) — тоже
 * 404: ваучер прошлой поездки не открывается. Число участников и сумма — только внутри этого PDF
 * (исключение владельца 06.12 к правилу «размер группы не уходит в браузер»).
 * Ответ не кэшируется нигде: Cache-Control: private, no-store.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { query } from '@/lib/database';
import { createRateLimiter, getTrustedClientIp } from '@/lib/rate-limit';

import { normalizeBookingId } from '@/lib/bookings/booking-id';
import { generateBookingVoucherPDF } from '@/lib/pdf/booking-voucher';
import { kamchatkaToday } from '@/lib/seat-requests/core';
import { MINIAPP_INIT_HEADER, MINIAPP_PLATFORM_HEADER, MINIAPP_USER_SQL, MINIAPP_VOUCHER_SQL, miniappAuth, type MiniappAuth } from '@/lib/miniapp/my-trip';
import { readMiniappSession, sessionCookieFrom } from '@/lib/miniapp/session';
import { verifyInitData } from '@/lib/miniapp/init-data';
import { NO_STORE, json, refusal } from '@/lib/miniapp/respond';
import { sendMaxPdfToUser } from '@/lib/max/send-file';
import { writeAllowed } from '@/lib/miniapp/write-guard';

export const dynamic = 'force-dynamic';

const limiter = createRateLimiter({ windowMs: 60_000, max: 10 });

const USER_MAX_ID_SQL = 'SELECT max_user_id::text AS max_user_id FROM users WHERE id = $1::uuid AND is_active IS NOT FALSE LIMIT 1';

interface VoucherRow {
  id: string; date: string; participants: number | null; total_price: number | string | null;
  status: string | null; payment_status: string | null; tour_name: string; operator_name: string | null;
}

/**
 * Вход: свежая initData, иначе сессия мини-приложения. Сессия даёт того же
 * человека, что и initData (аккаунт сайта по id мессенджера); без аккаунта —
 * unlinked. Причина отказа initData сохраняется, если сессии нет.
 */
export async function voucherAuth(headers: Headers): Promise<MiniappAuth> {
  const auth = await miniappAuth(headers, { query });
  if (auth.outcome !== 'forbidden') return auth;
  const session = readMiniappSession(sessionCookieFrom(headers));
  if (!session) return auth;
  // Если запуск прислал подпись (пусть и протухшую), она должна быть настоящей
  // и принадлежать тому же человеку, что сессия: чужая оставшаяся cookie не
  // открывает брони другому открывшему (Bugbot, #4460).
  const initData = headers.get(MINIAPP_INIT_HEADER) ?? '';
  if (initData !== '') {
    const platform = headers.get(MINIAPP_PLATFORM_HEADER);
    if (platform !== 'max' && platform !== 'telegram') return auth;
    const v = verifyInitData(platform, initData, { maxAgeSec: STALE_INIT_MAX_AGE_SEC });
    if (v.outcome !== 'ok') return auth;
    if (platform !== session.platform || v.user.id !== session.messengerId) return auth;
  }
  try {
    // Аккаунт — тем же правилом, что у свежей подписи: ровно один активный по id мессенджера.
    const { rows } = await query<{ id: string }>(MINIAPP_USER_SQL[session.platform], [session.messengerId]);
    if (rows.length !== 1) return { outcome: 'unlinked', platform: session.platform };
    return { outcome: 'ok', userId: rows[0]!.id, platform: session.platform };
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error('[miniapp/voucher] сессия не разобралась:', typeof code === 'string' ? 'SQLSTATE=' + code.slice(0, 10) : 'нет SQLSTATE');
    return { outcome: 'failed' };
  }
}

/** Протухшая подпись принимается для сверки с сессией не дольше суток. */
const STALE_INIT_MAX_AGE_SEC = 24 * 60 * 60;

/** Имя файла — только цифры номера брони, без кавычек и переводов строк. */
function voucherFilename(id: string): string {
  const safe = String(id).replace(/[^0-9]/g, '').slice(0, 19) || 'booking';
  return 'vedar-voucher-' + safe + '.pdf';
}

export function voucherDisposition(id: string): string {
  return 'inline; filename="' + voucherFilename(id) + '"';
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export async function POST(req: NextRequest) {
  if (!limiter.check(getTrustedClientIp(req.headers))) return json({ outcome: 'rate_limited' }, 429);
  // Действие по cookie: чужая страница не отправит человеку его ваучер в чат.
  if (!writeAllowed(req)) return json({ outcome: 'bad_request' }, 415);
  const auth = await voucherAuth(req.headers);
  const refused = refusal(auth);
  if (refused || auth.outcome !== 'ok') return refused!;

  let ref: string | null = null;
  let action: 'download' | 'send_to_chat' = 'download';
  try {
    const body = (await req.json()) as { ref?: unknown; action?: unknown };
    ref = typeof body?.ref === 'string' ? normalizeBookingId(body.ref) : null;
    if (body?.action === 'send_to_chat') action = 'send_to_chat';
  } catch (err) {
    // Пустое или битое тело — номера брони нет, ответ 404 как у чужой брони.
    console.error('[miniapp/voucher] тело запроса не разобралось:', err instanceof Error ? err.name : 'unknown');
    ref = null;
  }
  if (!ref) return json({ outcome: 'not_found' }, 404);

  try {
    const { rows } = await query<VoucherRow>(MINIAPP_VOUCHER_SQL, [ref, auth.userId, kamchatkaToday()]);
    const b = rows[0];
    if (!b) return json({ outcome: 'not_found' }, 404);
    const pdf = await generateBookingVoucherPDF({
      id: b.id,
      tourName: b.tour_name,
      operatorName: b.operator_name,
      date: b.date,
      participants: b.participants,
      totalPrice: b.total_price != null ? Number(b.total_price) : null,
      status: b.status,
      paymentStatus: b.payment_status,
    });

    if (action === 'send_to_chat') {
      if (auth.platform !== 'max') {
        return json({ outcome: 'max_only' }, 400);
      }
      const userRes = await query<{ max_user_id: string | null }>(USER_MAX_ID_SQL, [auth.userId]);
      const rawMaxId = userRes.rows[0]?.max_user_id;
      const maxUserId = rawMaxId ? Number(rawMaxId) : NaN;
      if (!Number.isSafeInteger(maxUserId) || maxUserId <= 0) {
        return json({ outcome: 'no_max_user_id' }, 400);
      }
      const caption = [
        '<b>Ваучер по брони</b>',
        `Тур: ${escapeHtml(b.tour_name)}`,
        b.date ? `Дата: ${escapeHtml(b.date)}` : null,
        'Сохраните файл в чате — он откроется и без связи.',
      ].filter(Boolean).join('\n');
      const sent = await sendMaxPdfToUser({
        maxUserId,
        pdf,
        filename: voucherFilename(b.id),
        caption,
      });
      if (!sent.ok) {
        const outcome = sent.reason === 'not_configured' ? 'not_configured' : 'send_failed';
        return json({ outcome }, 503);
      }
      return json({ outcome: 'sent' }, 200);
    }

    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        ...NO_STORE,
        'Content-Type': 'application/pdf',
        'Content-Disposition': voucherDisposition(b.id),
      },
    });
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error('[miniapp/voucher] ваучер не собрался:', typeof code === 'string' ? `SQLSTATE=${code.slice(0, 10)}` : 'нет SQLSTATE');
    return json({ outcome: 'failed' }, 503);
  }
}
