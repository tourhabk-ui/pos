/**
 * GET /api/cron/digest
 * Ежедневный AI-дайджест: анализирует метрики платформы и отправляет в Telegram admin.
 *
 * Запуск: cron-job.org 1 раз в день в 09:00 KMT (21:00 UTC)
 *   URL: https://vedarai.ru/api/cron/digest?secret=<CRON_SECRET>
 * и вторая нога — супервизор контейнера (start.js, каждые 30 минут; П1 «Ни одна
 * заявка не лежит молча», 11.12): он стучится круглые сутки, поэтому роут сам
 * пускает работу только в окно 09:00–12:00 КМЧ и один раз за камчатскую дату
 * (lib/leads/daily-digest). `?force=1` — вручную вне окна, без аренды и отметки.
 *
 * Счёт «новых (необработанных)» — по UNATTENDED_LEAD_STATUSES: лид, разобранный
 * конвейером (`ai_qualified`), без ответа человека — всё ещё необработанный.
 */

import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db-pool';
import { callAIWithModelDirect } from '@/lib/ai/providers';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { getLatestIntelligence } from '@/lib/services/intelligence-monitor.service';
import type { ChatMessage } from '@/lib/ai/prompts';
import { getCronSecret, diagnoseCronAuth } from '@/lib/auth/cron';
import { WIDGET_CHAT_PSEUDO_LEAD_SQL } from '@/lib/leads/widget-chat-pseudo';
import { withSpendAgent } from '@/lib/ai/usage-context';
import { UNATTENDED_LEAD_STATUSES } from '@/lib/types/statuses';
import { claimCronWindow, shouldRun, leaseSkipBody } from '@/lib/agents/cron-lease';
import { recordCronRun } from '@/lib/agents/cron-heartbeat';
import { logAgentRun } from '@/lib/agents/run-logger';
import {
  DAILY_DIGEST_AGENT_ID, dailyDigestAlreadySent, dailyDigestDate, isDailyDigestWindow,
} from '@/lib/leads/daily-digest';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// ── Telegram helpers ──────────────────────────────────────────────────────────

/** true — Telegram принял сообщение. Отказ не глушится: дайджест, которого не дошёл, не «отправлен». */
async function tgSend(text: string, replyMarkup?: object): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return false;
  const res = await fetch(`${process.env.TELEGRAM_API_BASE||'https://api.telegram.org'}/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    }),
  }).catch(() => null);
  return res?.ok === true;
}

// ── Метрики платформы ─────────────────────────────────────────────────────────

/** ПД сюда не читаются вовсе: дайджест их не показывает, значит и брать нечего. */
interface LeadDetail {
  id: string;
  route_title: string | null;
  comment: string | null;
  created_at: string;
}

interface TourNoSlot {
  title: string;
  operator_name: string;
  id: string;
}

interface PlatformMetrics {
  leadsToday: number;
  leadsWeek: number;
  leadsNew: number;
  leadsContacted: number;
  leadsConverted: number;
  bookingsToday: number;
  bookingsPending: number;
  revenueToday: number;
  revenueWeek: number;
  newUsersToday: number;
  totalUsers: number;
  activeOperatorTours: number;
  pageViewsToday: number;
  pageViewsWeek: number;
  aiChatsToday: number;
  // Details
  newLeads: LeadDetail[];
  toursNoSlots: TourNoSlot[];
}

async function collectMetrics(): Promise<PlatformMetrics> {
  const safe = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
    try { return await fn(); } catch { return fallback; }
  };

  const [
    leadsToday, leadsWeek, leadsNew, leadsContacted, leadsConverted,
    bookingsToday, bookingsPending,
    revenueToday, revenueWeek,
    newUsersToday, totalUsers,
    activeOperatorTours,
    pageViewsToday, pageViewsWeek,
    aiChatsToday,
    newLeads,
    toursNoSlots,
  ] = await Promise.all([
    safe(async () => {
      const r = await pool.query<{ cnt: string }>(`SELECT COUNT(*) as cnt FROM leads WHERE created_at >= CURRENT_DATE`);
      return parseInt(r.rows[0]?.cnt ?? '0', 10);
    }, 0),

    safe(async () => {
      const r = await pool.query<{ cnt: string }>(`SELECT COUNT(*) as cnt FROM leads WHERE created_at >= NOW() - INTERVAL '7 days'`);
      return parseInt(r.rows[0]?.cnt ?? '0', 10);
    }, 0),

    // «Новые (не обработаны)» — очередь работы: модель дайджеста называет
    // из неё приоритеты владельцу. Псевдолиды чата виджета (до 15.10) не
    // заявки и `new` навсегда — в очереди они шум (аудит 15.10, W3-pseudo).
    safe(async () => {
      const r = await pool.query<{ cnt: string }>(
        `SELECT COUNT(*) as cnt FROM leads WHERE status = ANY($1::text[]) AND NOT ${WIDGET_CHAT_PSEUDO_LEAD_SQL}`,
        [[...UNATTENDED_LEAD_STATUSES]],
      );
      return parseInt(r.rows[0]?.cnt ?? '0', 10);
    }, 0),

    safe(async () => {
      const r = await pool.query<{ cnt: string }>(`SELECT COUNT(*) as cnt FROM leads WHERE status = 'contacted'`);
      return parseInt(r.rows[0]?.cnt ?? '0', 10);
    }, 0),

    safe(async () => {
      const r = await pool.query<{ cnt: string }>(`SELECT COUNT(*) as cnt FROM leads WHERE status = 'converted' AND updated_at >= NOW() - INTERVAL '7 days'`);
      return parseInt(r.rows[0]?.cnt ?? '0', 10);
    }, 0),

    safe(async () => {
      const r = await pool.query<{ cnt: string }>(`SELECT COUNT(*) as cnt FROM operator_bookings WHERE created_at >= CURRENT_DATE`);
      return parseInt(r.rows[0]?.cnt ?? '0', 10);
    }, 0),

    safe(async () => {
      const r = await pool.query<{ cnt: string }>(`SELECT COUNT(*) as cnt FROM operator_bookings WHERE booking_status = 'new'`);
      return parseInt(r.rows[0]?.cnt ?? '0', 10);
    }, 0),

    safe(async () => {
      const r = await pool.query<{ total: string }>(`SELECT COALESCE(SUM(retail_amount), 0) as total FROM tour_payments WHERE paid_at >= CURRENT_DATE AND status IN ('HELD','RELEASED')`);
      return parseFloat(r.rows[0]?.total ?? '0');
    }, 0),

    safe(async () => {
      const r = await pool.query<{ total: string }>(`SELECT COALESCE(SUM(retail_amount), 0) as total FROM tour_payments WHERE paid_at >= NOW() - INTERVAL '7 days' AND status IN ('HELD','RELEASED')`);
      return parseFloat(r.rows[0]?.total ?? '0');
    }, 0),

    safe(async () => {
      const r = await pool.query<{ cnt: string }>(`SELECT COUNT(*) as cnt FROM users WHERE created_at >= CURRENT_DATE`);
      return parseInt(r.rows[0]?.cnt ?? '0', 10);
    }, 0),

    safe(async () => {
      const r = await pool.query<{ cnt: string }>(`SELECT COUNT(*) as cnt FROM users`);
      return parseInt(r.rows[0]?.cnt ?? '0', 10);
    }, 0),

    safe(async () => {
      const r = await pool.query<{ cnt: string }>(`SELECT COUNT(*) as cnt FROM operator_tours WHERE is_active = true`);
      return parseInt(r.rows[0]?.cnt ?? '0', 10);
    }, 0),

    safe(async () => {
      const r = await pool.query<{ cnt: string }>(`SELECT COUNT(*) as cnt FROM page_views WHERE created_at >= CURRENT_DATE`);
      return parseInt(r.rows[0]?.cnt ?? '0', 10);
    }, 0),

    safe(async () => {
      const r = await pool.query<{ cnt: string }>(`SELECT COUNT(*) as cnt FROM page_views WHERE created_at >= NOW() - INTERVAL '7 days'`);
      return parseInt(r.rows[0]?.cnt ?? '0', 10);
    }, 0),

    safe(async () => {
      const r = await pool.query<{ cnt: string }>(`SELECT COUNT(*) as cnt FROM chat_sessions WHERE updated_at >= CURRENT_DATE`);
      return parseInt(r.rows[0]?.cnt ?? '0', 10);
    }, 0),

    // Последние новые лиды с деталями — без псевдолидов чата, как и счёт выше.
    safe(async () => {
      const r = await pool.query<LeadDetail>(
        `SELECT id::text, route_title, LEFT(comment, 80) as comment, created_at::text
         FROM leads WHERE status = ANY($1::text[]) AND NOT ${WIDGET_CHAT_PSEUDO_LEAD_SQL}
         ORDER BY created_at DESC LIMIT 8`,
        [[...UNATTENDED_LEAD_STATUSES]],
      );
      return r.rows;
    }, [] as LeadDetail[]),

    // Туры без доступных слотов на следующий месяц
    safe(async () => {
      const r = await pool.query<TourNoSlot>(
        `SELECT ot.id::text, ot.title, p.name as operator_name
         FROM operator_tours ot
         JOIN partners p ON p.id = ot.operator_id
         WHERE ot.is_active = true
           AND NOT EXISTS (
             SELECT 1 FROM tour_availability ta
             WHERE ta.operator_tour_id = ot.id
               AND ta.date >= CURRENT_DATE
               AND ta.date <= CURRENT_DATE + INTERVAL '30 days'
               AND ta.available_slots > 0
               AND ta.is_cancelled = FALSE
               AND ta.deleted_at IS NULL
           )
         ORDER BY ot.created_at DESC
         LIMIT 5`
      );
      return r.rows;
    }, [] as TourNoSlot[]),
  ]);

  return {
    leadsToday, leadsWeek, leadsNew, leadsContacted, leadsConverted,
    bookingsToday, bookingsPending,
    revenueToday, revenueWeek,
    newUsersToday, totalUsers,
    activeOperatorTours,
    pageViewsToday, pageViewsWeek,
    aiChatsToday,
    newLeads,
    toursNoSlots,
  };
}

// ── AI-анализ ─────────────────────────────────────────────────────────────────

function buildPrompt(m: PlatformMetrics, date: string): ChatMessage[] {
  // Имя и телефон в промпт НЕ идут: дайджест пишет зарубежная модель, а это
  // была бы трансграничная передача ПД (152-ФЗ). Для сводки они и не нужны —
  // модель считает воронку, а не звонит туристу. Прежняя строка отдавала
  // «имя | телефон | интерес | время» и сканер D1 её не видел: ПД шли в промпт
  // через локальные переменные, а он ловит только прямые `l.phone`/`l.name`.
  const leadsStr = m.newLeads.slice(0, 5).map(l => {
    const interest = l.route_title ?? l.comment ?? '—';
    const time = new Date(l.created_at).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kamchatka' });
    return `  - заявка ${String(l.id).slice(0, 8)} | ${interest} | ${time}`;
  }).join('\n') || '  нет новых лидов';

  const noSlotsStr = m.toursNoSlots.length > 0
    ? m.toursNoSlots.map(t => `  - ${t.title} (${t.operator_name})`).join('\n')
    : '  все туры имеют слоты';

  const metricsText = [
    `Дата: ${date} (Камчатка)`,
    ``,
    `ЛИДЫ (воронка):`,
    `  Сегодня: ${m.leadsToday} | За неделю: ${m.leadsWeek}`,
    `  Новые (не обработаны): ${m.leadsNew}`,
    `  В работе (contacted): ${m.leadsContacted}`,
    `  Закрыты (converted за 7д): ${m.leadsConverted}`,
    ``,
    `НОВЫЕ НЕОБРАБОТАННЫЕ ЛИДЫ:`,
    leadsStr,
    ``,
    `БРОНИРОВАНИЯ:`,
    `  Сегодня: ${m.bookingsToday}`,
    `  Ожидают подтверждения: ${m.bookingsPending}`,
    ``,
    `ФИНАНСЫ:`,
    `  Выручка сегодня: ${m.revenueToday.toLocaleString('ru-RU')} руб`,
    `  Выручка за неделю: ${m.revenueWeek.toLocaleString('ru-RU')} руб`,
    ``,
    `ТРАФИК:`,
    `  Просмотры сегодня: ${m.pageViewsToday}`,
    `  Просмотры за неделю: ${m.pageViewsWeek}`,
    `  AI-диалогов сегодня: ${m.aiChatsToday}`,
    ``,
    `ПОЛЬЗОВАТЕЛИ:`,
    `  Новых сегодня: ${m.newUsersToday} | Всего: ${m.totalUsers}`,
    ``,
    `ТУРЫ БЕЗ СЛОТОВ (30 дней):`,
    noSlotsStr,
    `  Активных туров всего: ${m.activeOperatorTours}`,
  ].join('\n');

  return [
    {
      role: 'system',
      content: `Ты — операционный директор туристической платформы TourHab (Камчатка).
Задача: проанализировать ежедневные метрики и дать конкретные приоритеты владельцу.

Правила:
- Пиши по-русски, деловой стиль, без воды
- 1 строка общей оценки (можно с оценкой тренда)
- 3-4 конкретных приоритета с цифрами из данных
- Если есть необработанные лиды — назови первых 2-3 по имени
- Если туры без слотов — назови их
- Если конверсия низкая (много лидов, мало закрытых) — скажи прямо
- Будь конкретным: не "обработайте лиды", а "5 лидов без ответа, первый — Иван Петров"`,
    },
    {
      role: 'user',
      content: `Метрики за сегодня:\n\n${metricsText}\n\nДай оценку и приоритеты.`,
    },
  ];
}

// ── Main handler ──────────────────────────────────────────────────────────────

export async function GET(request: NextRequest) {
  return withSpendAgent('digest', async () => {
  const secret = getCronSecret(request);

  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return NextResponse.json({ error: 'CRON_SECRET not configured' }, { status: 500 });
  }

  if (!timingSafeCompare(secret, cronSecret)) {
    return NextResponse.json({ error: 'Unauthorized', ...diagnoseCronAuth(request) }, { status: 401 });
  }

  const startedMs = Date.now();
  const nowDate = new Date(startedMs);
  const digestDate = dailyDigestDate(nowDate);
  const force = new URL(request.url).searchParams.get('force') === '1';
  const notDelivered = { digest_date: digestDate, delivered: false };

  if (!force) {
    // Окно и аренда — до работы: супервизор стучится круглые сутки, а дайджест
    // один в сутки. Занятое окно — работу делает другой планировщик, отметки нет.
    const lease = await claimCronWindow(DAILY_DIGEST_AGENT_ID, 30, 'external');
    if (!shouldRun(lease)) return NextResponse.json(leaseSkipBody(DAILY_DIGEST_AGENT_ID, 30));
    if (!isDailyDigestWindow(nowDate)) {
      recordCronRun(DAILY_DIGEST_AGENT_ID, startedMs, 'success', { items: 0, metadata: { skip_reason: 'outside_window' } });
      return NextResponse.json({ ok: true, skipped: 'outside_window' });
    }
    try {
      if (await dailyDigestAlreadySent(digestDate)) {
        recordCronRun(DAILY_DIGEST_AGENT_ID, startedMs, 'success', { items: 0, metadata: { skip_reason: 'already_sent', digest_date: digestDate } });
        return NextResponse.json({ ok: true, skipped: 'already_sent', digest_date: digestDate });
      }
    } catch (err) {
      // Не знаем, уходил ли дайджест: лучше пропустить окно, чем прислать дважды.
      const code = (err as { code?: string })?.code ?? 'нет';
      console.error(`[digest] журнал отправок не прочитался: sqlstate=${code}`);
      recordCronRun(DAILY_DIGEST_AGENT_ID, startedMs, 'failed', { error: `журнал отправок не прочитался: sqlstate=${code}`, metadata: notDelivered });
      return NextResponse.json({ ok: false, error: 'Журнал отправок не прочитался' }, { status: 502 });
    }
  }

  const date = new Date().toLocaleDateString('ru-RU', {
    timeZone: 'Asia/Kamchatka',
    day: 'numeric', month: 'long', year: 'numeric',
  });

  const metrics = await collectMetrics();
  const messages = buildPrompt(metrics, date);

  // Без закреплённого id (29.11.2026, CLAUDE.md §8): модель выбирает водопад
  // по каталогу провайдера, а не снапшот 2024 года через OpenRouter.
  const analysis = await callAIWithModelDirect(messages);

  if (!analysis) {
    recordCronRun(DAILY_DIGEST_AGENT_ID, startedMs, 'failed', { error: 'AI недоступен', metadata: notDelivered });
    return NextResponse.json({ ok: false, error: 'AI недоступен' }, { status: 503 });
  }

  // ── Основное сообщение дайджеста ───────────────────────────────────────────
  const lines: string[] = [
    `<b>Дайджест TourHab — ${date}</b>`,
    ``,
    analysis,
    ``,
    `<b>Сводка:</b>`,
    `Лиды: ${metrics.leadsToday} сегодня / ${metrics.leadsWeek} за неделю | Новых (необраб.): <b>${metrics.leadsNew}</b>`,
    `Брони: ${metrics.bookingsToday} сегодня | Ждут: ${metrics.bookingsPending}`,
    `Выручка: ${metrics.revenueToday.toLocaleString('ru-RU')} руб / ${metrics.revenueWeek.toLocaleString('ru-RU')} руб (7д)`,
    `Трафик: ${metrics.pageViewsToday} / ${metrics.pageViewsWeek} (7д) | AI-чатов: ${metrics.aiChatsToday}`,
  ];

  if (metrics.toursNoSlots.length > 0) {
    lines.push(``, `⚠️ Нет слотов (30д): ${metrics.toursNoSlots.map(t => t.title).join(', ')}`);
  }

  // ── Блок с лидами ─────────────────────────────────────────────────────────
  if (metrics.newLeads.length > 0) {
    lines.push(``, `<b>Необработанные лиды:</b>`);
    metrics.newLeads.slice(0, 5).forEach((l, i) => {
      const time = new Date(l.created_at).toLocaleString('ru-RU', {
        day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
        timeZone: 'Asia/Kamchatka',
      });
      const interest = l.route_title ?? (l.comment ? l.comment.slice(0, 50) : '—');
      // Имя и телефон в Telegram не уходят (решение владельца 23.08) — дайджест
      // здесь сводка, а работа с лидом идёт в MAX и в кабинете.
      lines.push(`${i + 1}. <code>${String(l.id).slice(0, 8)}</code>  <i>${interest}</i>  ${time}`);
    });
  }

  const msg = lines.join('\n');

  // ── Intelligence summary (from latest cron run) ──────────────────────────
  let intelMsg = '';
  try {
    const intel = await getLatestIntelligence();
    if (intel && !intel.includes('no recent data')) {
      // Trim to fit Telegram limits (separate message if needed)
      intelMsg = `<b>Intelligence:</b>\n${intel.substring(0, 1500)}`;
    }
  } catch { /* non-critical */ }

  // ── Inline keyboard (быстрые действия) ────────────────────────────────────
  const replyMarkup = {
    inline_keyboard: [
      [
        { text: '📋 Все лиды', callback_data: 'admin:leads' },
        { text: '📊 Статистика', callback_data: 'admin:stats' },
      ],
      [
        { text: '📦 Брони', callback_data: 'admin:bookings' },
        { text: '💬 Команды', callback_data: 'admin:help' },
      ],
    ],
  };

  const sent = await tgSend(msg, replyMarkup);
  if (!sent) {
    // Telegram не принял: не «отправлено». Следующий вызов в окне повторит.
    console.error('[digest] Telegram не принял дайджест');
    recordCronRun(DAILY_DIGEST_AGENT_ID, startedMs, 'failed', { error: 'Telegram не принял дайджест', metadata: notDelivered });
    return NextResponse.json({ ok: false, error: 'Telegram не принял дайджест' }, { status: 502 });
  }

  // Send intelligence as a follow-up if available
  if (intelMsg) {
    await tgSend(intelMsg);
  }

  // Отметка «отправлено» — после ответа Telegram и до ответа крона: следующий
  // вызов в окне обязан её увидеть. Только числа и дата, текста дайджеста нет.
  // Ручной вызов `?force=1` отметку не пишет: он не должен гасить настоящий дайджест дня.
  if (force) {
    recordCronRun(DAILY_DIGEST_AGENT_ID, startedMs, 'success', { items: 1, metadata: { forced: true, delivered: true } });
  } else {
    const marked = await logAgentRun({
      agent_id: DAILY_DIGEST_AGENT_ID, status: 'success', started_at: new Date(startedMs), duration_ms: Date.now() - startedMs,
      items_processed: 1,
      metadata: { digest_date: digestDate, delivered: true, leads_new: metrics.leadsNew },
    });
    if (!marked) console.error('[digest] дайджест доставлен, отметка не записалась: возможен повтор в следующем получасе');
  }

  // Логируем
  try {
    await pool.query(
      `INSERT INTO ai_actions_log (action_type, metadata) VALUES ($1, $2)`,
      ['daily_digest', JSON.stringify({ leadsNew: metrics.leadsNew, toursNoSlots: metrics.toursNoSlots.length })]
    );
  } catch { /* не критично */ }

  return NextResponse.json({ ok: true, date, leadsNew: metrics.leadsNew, toursNoSlots: metrics.toursNoSlots.length });
  });
}
