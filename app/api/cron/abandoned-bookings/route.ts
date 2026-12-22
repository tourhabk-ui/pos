/**
 * GET /api/cron/abandoned-bookings?secret=<CRON_SECRET>[&dry=1]
 *
 * Восстановление незавершённых бронирований (статус pending_payment):
 * — 2+ часа без оплаты → Telegram-напоминание оператору
 * — 24+ часа без оплаты → авто-отмена (booking_status = 'cancelled')
 *
 * Запускать каждый час (GitHub Actions или Timeweb).
 *
 * ВОЗРАСТ БРОНИ СЧИТАЕТСЯ ОТ created_at, А НЕ ОТ updated_at.
 * На operator_bookings висит триггер trigger_operator_bookings_timestamp
 * (миграция 040), который двигает updated_at при ЛЮБОМ UPDATE — в том числе
 * при нашей же отметке об отправленном напоминании. То есть по updated_at
 * напоминание отодвигало собственный срок отмены на два часа, а любое касание
 * брони оператором продлевало её бесконечно. Часы, которые переставляет тот,
 * кого они считают, — не часы.
 *
 * `?dry=1` — сухой прогон: те же выборки, ни одной записи. Нужен, чтобы
 * увидеть размер партии отмены ДО того, как она случится.
 *
 * ОТМЕНА НЕ ТРОГАЕТ БРОНЬ, НА КОТОРОЙ ЛЕЖАТ ДЕНЬГИ. Настоящее столкновение с
 * оплатой идёт не здесь, а через приёмник Точки: тот читает бронь, УХОДИТ
 * СПРАШИВАТЬ БАНК и только потом пишет подтверждение. В этом окне отмена
 * успевает отменить, приёмник записывает ноль строк, а деньги у банка приняты.
 * Чинится оно на своей стороне (см. вебхук), но и здесь условие отмены обязано
 * отказываться от строки, несущей оплату: `paid_at` или `payment_status =
 * 'paid'` означают деньги, и отменять такую бронь автомату нельзя ни при каком
 * порядке событий. Любая будущая правка приёмника, разводящая отметку оплаты и
 * смену статуса по разным запросам, без этого условия становится потерей денег
 * туриста.
 */

import { NextRequest, NextResponse } from 'next/server';
import { oneLine } from '@/lib/security/one-line';
import { pool } from '@/lib/db-pool';
import { reachFrom, type PartnerReachRow } from '@/lib/partners/reach';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { recordCronRun } from '@/lib/agents/cron-heartbeat';
import { getCronSecret, diagnoseCronAuth } from '@/lib/auth/cron';
import { claimCronWindow, shouldRun, leaseSkipBody } from '@/lib/agents/cron-lease';
import { sendPdAlert } from '@/lib/notifications/pd-alert';
import { getPublicBaseUrl } from '@/lib/config';
import { sweepAbandonedDrafts, type SweepResult } from '@/lib/requests/request-drafts';
import { recordSourceEventQuietly, statusChangeTitle } from '@/lib/crm/events';

export const dynamic     = 'force-dynamic';
export const maxDuration = 60;

function escHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export async function GET(req: NextRequest) {
  const secret = getCronSecret(req);
  if (!timingSafeCompare(secret, process.env.CRON_SECRET ?? '')) {
    return NextResponse.json({ error: 'Unauthorized', ...diagnoseCronAuth(req) }, { status: 401 });
  }

  const dryRun = req.nextUrl.searchParams.get('dry') === '1';

  // Два планировщика (GitHub и супервизор контейнера, start.js): без аренды
  // окна оба, сработав в один час, отменили бы одну и ту же партию и дважды
  // написали операторам. Ключ — agentId записи реестра. Сухой прогон окно НЕ
  // занимает: он ничего не пишет, и пробный вызов рукой не должен отнять у
  // настоящего прогона его час.
  if (!dryRun) {
    const lease = await claimCronWindow('payments', 60, 'external');
    if (!shouldRun(lease)) return NextResponse.json(leaseSkipBody('payments', 60));
  }
  const startedAt = Date.now();
  const now = new Date();

  // Счётчики раздельные намеренно. Прежде всё сводилось к одному `reminded`,
  // который рос и когда telegram_id не было вовсе, и когда отправка падала, —
  // то есть считал не напоминания, а итерации цикла.
  let reminded = 0;          // сообщение ушло оператору
  let noTelegram = 0;        // оператору некуда писать: у пользователя нет telegram_id
  let sendFailed = 0;        // отправка не удалась
  let markFailed = 0;        // отправили, но не смогли записать отметку → уйдёт снова

  try {
    // ── 1. Найти брони 2–24 ч без оплаты → уведомить оператора ──────
    const { rows: remindRows } = await pool.query<{
      id: number;
      tourist_name: string;
      final_price: number;
      created_at: Date;
    } & PartnerReachRow>(`
      -- Адрес читается ОБЕИМИ колонками, а решает reachFrom: раньше здесь
      -- была только users.telegram_id, и оператор с адресом в профиле
      -- партнёра напоминания не получал. Прежний INNER JOIN users вдобавок
      -- выбрасывал из выборки партнёров без аккаунта целиком: напоминание не
      -- уходило даже туда, где адрес в MAX был записан.
      SELECT ob.id, ob.tourist_name, ob.final_price, ob.created_at,
             p.telegram_chat_id,
             u_reach.telegram_id AS user_telegram_id,
             p.max_chat_id
      FROM operator_bookings ob
      JOIN operator_tours ot ON ot.id = ob.operator_tour_id
      JOIN partners p         ON p.id  = ot.operator_id
      LEFT JOIN users u_reach ON u_reach.id = p.user_id
      WHERE ob.booking_status = 'pending_payment'
        AND ob.created_at < NOW() - INTERVAL '2 hours'
        AND ob.created_at > NOW() - INTERVAL '24 hours'
        AND (ob.metadata->>'reminder_sent_2h') IS NULL
    `);

    for (const row of remindRows) {
      const reach = reachFrom(row);
      if (!reach.reachable) {
        noTelegram++;
        continue;
      }

      const hoursAgo = Math.round(
        (now.getTime() - new Date(row.created_at).getTime()) / 3_600_000,
      );
      // Имя туриста — ПД: уходит оператору в MAX. В Telegram при
      // недоступности MAX идёт то же напоминание без имени.
      const common = [
        '<b>Незавершённая оплата</b>',
        '',
        `Бронирование #${row.id} ждёт оплаты уже ${hoursAgo} ч.`,
        `Сумма: ${Number(row.final_price).toLocaleString('ru-RU')} ₽`,
        '',
        `Автоматически отменится через ${Math.max(0, 24 - hoursAgo)} ч.`,
      ];
      const text = [...common.slice(0, 3), `Турист: ${escHtml(oneLine(row.tourist_name))}`, ...common.slice(3)].join('\n');
      const stub = [...common, 'Имя туриста — в MAX и в кабинете.'].join('\n');

      if (dryRun) { reminded++; continue; }

      const res = await sendPdAlert({
        text,
        stub,
        buttons: [{ text: 'Открыть бронирования', url: `${getPublicBaseUrl()}/hub/operator/bookings` }],
        to: { maxChatId: reach.maxChatId, telegramChatId: reach.telegramChatId },
      });
      // Оператору с одним Telegram уходит заглушка: `delivered` у неё false по
      // построению (ПД не доставлены), но напоминание ДОШЛО — в ней всё, что
      // нужно (номер брони, сумма, срок), кроме имени. Считать её отказом значило
      // слать то же напоминание каждый час до отмены брони.
      const reminderReached = res.delivered || res.channel === 'telegram-stub';
      if (!reminderReached) {
        console.error(`[cron/abandoned-bookings] бронь ${row.id}: напоминание не доставлено (${res.channel}) — ${res.reason}`);
        sendFailed++;
        continue; // отметку не ставим: пусть попробует ещё раз через час
      }

      // Отметка о напоминании. Её отказ нельзя глотать: без неё то же самое
      // напоминание уйдёт оператору снова на следующем часе, и так до отмены.
      try {
        await pool.query(
          `UPDATE operator_bookings
           SET metadata = COALESCE(metadata, '{}'::jsonb) || $1::jsonb
           WHERE id = $2`,
          [JSON.stringify({ reminder_sent_2h: new Date().toISOString() }), row.id],
        );
      } catch (err) {
        markFailed++;
        console.error('[abandoned-bookings] отметка reminder_sent_2h не записана',
          row.id, err instanceof Error ? err.message : err);
      }

      reminded++;
    }

    // ── 2. Авто-отмена бронирований 24+ ч без оплаты ─────────────────
    // Гонки с оплатой здесь нет: приёмники платежей меняют статус только
    // условием booking_status = 'pending_payment', а PostgreSQL в READ
    // COMMITTED перепроверяет WHERE на новой версии строки после взятия
    // блокировки. Кто закоммитил первым — тот и выиграл, второй строку
    // пропустит. Отдельный SELECT ... FOR UPDATE ничего к этому не добавит.
    const cancelSql = `
      SELECT id FROM operator_bookings
      WHERE booking_status = 'pending_payment'
        AND created_at < NOW() - INTERVAL '24 hours'
        AND paid_at IS NULL
        AND (payment_status IS NULL OR payment_status <> 'paid')`;

    let cancelled: number;
    if (dryRun) {
      const { rows } = await pool.query<{ id: number }>(cancelSql);
      cancelled = rows.length;
    } else {
      const { rows } = await pool.query<{ id: number }>(
        `UPDATE operator_bookings
         SET booking_status       = 'cancelled',
             cancellation_reason  = 'Оплата не поступила в течение 24 часов',
             cancelled_at         = NOW(),
             updated_at           = NOW()
         WHERE booking_status = 'pending_payment'
           AND created_at < NOW() - INTERVAL '24 hours'
           AND paid_at IS NULL
           AND (payment_status IS NULL OR payment_status <> 'paid')
         RETURNING id`,
      );
      cancelled = rows.length;
      for (const r of rows) {
        await recordSourceEventQuietly({
          kind: 'status_change', sourceKind: 'operator_booking', sourceId: r.id,
          actorKind: 'system', title: statusChangeTitle('operator_booking', 'pending_payment', 'cancelled'),
          payload: { from: 'pending_payment', to: 'cancelled', reason: 'payment_timeout' },
        });
      }
    }

    // ── 3. Неотправленные заявки туристов: одно напоминание по согласию ──
    // (возврат брошенной заявки, 01.11; lib/requests/request-drafts). Свой
    // try: сбой здесь не должен ронять напоминания операторам и отмены выше.
    let drafts: SweepResult | { error: string };
    try {
      drafts = await sweepAbandonedDrafts(getPublicBaseUrl(), { dryRun });
    } catch (e) {
      drafts = { error: e instanceof Error ? e.message : 'drafts sweep failed' };
      console.error('[abandoned-bookings] напоминания о заявках:', drafts.error);
    }

    // Сухой прогон отметки НЕ ставит. `recordCronRun` пишет строку в
    // `agent_run_history`, а по ней Watchdog судит, что крон жив. Сухой вызов
    // (`?dry=1`) ничего не отправил и не отменил — значит, работы не было, и
    // отметка «успех» погасила бы тревогу «прогон не отмечался N ч» о кроне,
    // который на самом деле не запускался (29.09, замечено перед первым сухим
    // прогоном на проде). Тот же класс подмены, что «сходил и работы не нашлось»
    // против «не запускался» у Editor: третий исход выдан за первый (§4.0).
    if (!dryRun) {
      recordCronRun('payments', startedAt, 'success', { items: reminded + cancelled });
    }

    return NextResponse.json({
      ok: true,
      dry_run: dryRun,
      reminded,
      no_telegram: noTelegram,
      send_failed: sendFailed,
      mark_failed: markFailed,
      cancelled,
      request_drafts: drafts,
      ts: now.toISOString(),
    });

  } catch (err) {
    // Отказ прогона обязан быть виден Watchdog'у. Прежде heartbeat писался
    // 'success' ДО работы, и упавший крон выглядел живым и здоровым.
    const msg = err instanceof Error ? err.message : 'Ошибка';
    console.error('[abandoned-bookings] прогон не удался:', msg);
    recordCronRun('payments', startedAt, 'failed', { error: msg });
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
