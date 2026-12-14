/**
 * GET /api/cron/health
 * Проверка здоровья системы — AI-провайдеры, БД, зависшие платежи, необработанные лиды.
 * При проблемах — алерт в Telegram admin.
 *
 * Запуск: cron-job.org каждый час
 *   URL: https://vedarai.ru/api/cron/health?secret=<CRON_SECRET>
 */

import { NextRequest, NextResponse } from 'next/server';
import { resolveTelegramBotUsername, botUsernameIssue } from '@/lib/telegram/bot-username';
import { pool } from '@/lib/db-pool';
import { checkInvariant as checkEcoInvariant } from '@/lib/eco/ledger';
import { callAnthropic, callOpenrouter, callDeepSeek, callFugu, callQwen, diagnosticSaysAlive, isAcceptedOpenRouterGeoBlock, probeOpenRouterKeyStatus, probeQwenKeyStatus, probeQwenRegions, qwenRefusalKind, probeDeepSeekKeyStatus, probeAnthropicKeyStatus, probeTimewebAgentStatus, explainDeepSeekFailure, explainAnthropicFailure, isAcceptedAnthropicFromProd, isAcceptedQwenQuota, explainQwenFailure, explainOpenRouterFailure, callTimewebGateway } from '@/lib/ai/providers';
import { getTimewebAgents } from '@/lib/ai/provider-config';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import type { ChatMessage } from '@/lib/ai/prompts';
import { getCronSecret, diagnoseCronAuth } from '@/lib/auth/cron';
import { recordCronRun } from '@/lib/agents/cron-heartbeat';
import { SKIP_REASON_LABELS } from '@/lib/agents/scout-digest';
import { claimCronWindow, shouldRun, leaseSkipBody } from '@/lib/agents/cron-lease';
import { agentMemory } from '@/lib/agents/memory/agent-memory';
import { hashPayload } from '@/lib/safety/ledger';
import { recordSourceEventQuietly, statusChangeTitle } from '@/lib/crm/events';
import { tgSend, type TgSendOutcome } from '@/lib/notifications/tg-send';
import { WIDGET_CHAT_PSEUDO_LEAD_SQL } from '@/lib/leads/widget-chat-pseudo';
import { UNATTENDED_LEAD_STATUSES } from '@/lib/types/statuses';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { parseStartupMigrationsState, startupMigrationsIssue } from '@/lib/agents/migration-startup-state';
import { processMemoryMb } from '@/lib/observability/process-memory';
import { embeddingModelStatus } from '@/lib/ai/semantic-search-state';
import { withSpendAgent } from '@/lib/ai/usage-context';

/** Окно, в котором дословно тот же WARN не повторяется (как у Watchdog). */
const HEALTH_WARN_DEBOUNCE_HOURS = 12;

function healthDebounceKey(text: string): string {
  return `warn:${hashPayload({ text }).slice(0, 16)}`;
}

export const dynamic = 'force-dynamic';

// ── Telegram ─────────────────────────────────────────────────────────────────

/**
 * Отправить сводку и, ТОЛЬКО если Telegram её принял, записать дебаунс WARN.
 *
 * Находка аудита 15.10 (P4-01): здесь стоял свой `tgAlert` с
 * `.catch(() => {})`, ответ Telegram не читался, а `alert_sent` писался после
 * него безусловно. При 403 «bot was blocked», смене токена или сетевом отказе
 * предупреждение о мёртвом провайдере не доходило — и следующие 12 часов не
 * повторялось, потому что память считала его отправленным. «Решили
 * тревожить» выдавалось за «доставлено» — та же болезнь, что у Watchdog 30.08
 * (шапка lib/notifications/tg-send.ts).
 *
 * Теперь недоставка оставляет память пустой: следующий прогон попробует
 * снова. Цена — возможный повтор, если Telegram принял, а ответ потерялся;
 * повтор дешевле молчания о мёртвом провайдере.
 */
export async function deliverHealthAlert(
  text: string,
  warnTextsDue: readonly string[],
): Promise<TgSendOutcome> {
  const outcome = await tgSend('cron/health', text);
  if (!outcome.ok) return outcome;
  const expires = new Date(Date.now() + HEALTH_WARN_DEBOUNCE_HOURS * 3_600_000);
  await Promise.all(warnTextsDue.map((t) => agentMemory.remember({
    agent_id: 'health',
    memory_type: 'alert_sent',
    key: healthDebounceKey(t),
    value: { sent_at: new Date().toISOString() },
    expires_at: expires,
  }).catch((err: unknown) => {
    console.error('[cron/health] память дебаунса не записана:', err instanceof Error ? err.message : err);
  })));
  return outcome;
}

// ── AI probe ──────────────────────────────────────────────────────────────────

const PING: ChatMessage[] = [
  { role: 'system', content: 'Ты помощник. Отвечай одним словом.' },
  { role: 'user', content: 'Скажи: ок' },
];

/**
 * Исход быстрой пробы провайдера. Их ТРИ, и третий — не второй.
 *
 * 20.09: раньше функция возвращала boolean, и таймаут в 8 секунд был
 * неотличим от отказа. Диагностика того же DeepSeek с бюджетом 10 секунд в ту
 * же минуту получила HTTP 200 с настоящим `chat.completion` — а владельцу
 * ушёл CRIT «Все AI-провайдеры недоступны», в теле которого этот 200 стоял
 * причиной недоступности. §4.0: место, где нельзя сказать «не знаю»,
 * заполняется неправдой.
 */
export type ProbeOutcome = 'ok' | 'slow' | 'fail';

/** Бюджет быстрой пробы. Замер 04.09: DeepSeek отвечал за 0,3 с. */
export const AI_PROBE_TIMEOUT_MS = 8_000;

const PROBE_TIMED_OUT = Symbol('probe_timeout');

async function probeAI(fn: (m: ChatMessage[]) => Promise<string | null>): Promise<ProbeOutcome> {
  try {
    const res = await Promise.race([
      fn(PING),
      new Promise<typeof PROBE_TIMED_OUT>((resolve) =>
        setTimeout(() => resolve(PROBE_TIMED_OUT), AI_PROBE_TIMEOUT_MS)),
    ]);
    if (res === PROBE_TIMED_OUT) return 'slow';
    return res ? 'ok' : 'fail';
  } catch {
    return 'fail';
  }
}

// ── DB checks ─────────────────────────────────────────────────────────────────

/**
 * Уровень находки health-крона.
 *
 * `known` заведён 08.09 и означает не «хорошо», а **измеренную плохость,
 * которую владелец принял решением**. Повод конкретный: OpenRouter с прода
 * закрыт гео-блоком, работа, которой он нужен, решением владельца переехала на
 * раннер GitHub, — и при этом каждые полчаса в Telegram уходило «OpenRouter
 * недоступен с прода». Предупреждение о принятом положении дел — не сигнал, а
 * шум, и шум опаснее молчания: он учит пролистывать сводку, в которой рядом
 * стоят настоящие тревоги.
 *
 * Граница жёсткая. `known` НЕ значит «замяли»: находка остаётся в теле ответа
 * (`known_states`), её видно на `/hub/admin/health`, и она перестаёт быть
 * `known`, как только меняется ПРИЧИНА. Гео-блок принят; 401, кончившиеся
 * кредиты, испорченная форма ключа — это news, и они по-прежнему `warn`.
 * Иначе получилась бы ровно та подмена «не смотрим» на «всё в порядке»,
 * которую запрещает §4.0.
 */
type HealthLevel = 'known' | 'warn' | 'crit';

interface HealthIssue {
  level: HealthLevel;
  text: string;
}

/**
 * Проверки по базе. Экспорт — для сторожа на настоящем PostgreSQL
 * (tests/integration/leads-followup.pg.test.ts): счёт лидов судится вызовом
 * на строках, а не поиском условия в тексте запроса.
 */
export async function checkDB(): Promise<HealthIssue[]> {
  const issues: HealthIssue[] = [];

  try {
    // Зависшие HELD-платежи: release_after > 2ч назад, всё ещё HELD
    const held = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*) as cnt FROM tour_payments
       WHERE status = 'HELD' AND release_after < NOW() - INTERVAL '2 hours'`
    );
    const heldCnt = parseInt(held.rows[0]?.cnt ?? '0', 10);
    if (heldCnt > 0) {
      issues.push({ level: 'crit', text: `${heldCnt} HELD-платежей просрочены (cron/payouts завис?)` });
    }
  } catch { /* DB недоступна — поймаем ниже */ }

  try {
    // Необработанные (без ответа человека — UNATTENDED_LEAD_STATUSES: `new`, `ai_*`) лиды
    // старше 6 часов. Псевдолиды чата виджета (первое
    // сообщение посетителя без телефона и согласия, записанные до 15.10) не
    // заявки: обработать их нечем, а `new` они остаются навсегда — тревога о
    // них шум, который учит пролистывать сводку (аудит 15.10, W3-pseudo;
    // тот же предикат у добивки и сторожа «лиды >2ч»).
    const leads = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*) as cnt FROM leads
       WHERE status = ANY($1::text[]) AND created_at < NOW() - INTERVAL '6 hours'
         AND NOT ${WIDGET_CHAT_PSEUDO_LEAD_SQL}`,
      [[...UNATTENDED_LEAD_STATUSES]],
    );
    const leadsCnt = parseInt(leads.rows[0]?.cnt ?? '0', 10);
    if (leadsCnt > 3) {
      issues.push({ level: 'warn', text: `${leadsCnt} лидов без обработки > 6ч (leads-followup?)` });
    }
  } catch (err) {
    // Не молча (§4.0): отказ счёта — не «лидов нет». Тревоги отдельной не
    // поднимаем — недоступность базы называет проверка ниже (аудит 15.10).
    logSwallowedFailure('health', 'счёт лидов без обработки > 6ч', err);
  }

  try {
    // Последний пост Кузьмича — должен быть не старше 26 часов.
    // ВАЖНО: action_type должен совпадать с тем, что реально пишет telegram-channel.ts:
    // kuzmich_post (маршрут), kuzmich_tip (совет), kuzmich_safety_post (безопасность).
    const lastPost = await pool.query<{ created_at: Date }>(
      `SELECT created_at FROM ai_actions_log
       WHERE action_type IN ('kuzmich_post','kuzmich_tip','kuzmich_safety_post')
       ORDER BY created_at DESC LIMIT 1`
    );
    if (lastPost.rows.length > 0) {
      const diffH = (Date.now() - lastPost.rows[0].created_at.getTime()) / 3_600_000;
      if (diffH > 26) {
        issues.push({ level: 'warn', text: `Кузьмич молчит ${Math.round(diffH)}ч — cron/kuzmich не срабатывает` });
      }
    }
  } catch { /* ai_actions_log может не существовать */ }

  // Разведчик: живость меряем по АРТЕФАКТУ (свежесть дайджеста), не по коду
  // ответа крона. Урок 01-08.08: крон success ежедневно, а последний дайджест —
  // недельной давности; шесть немых выходов digest_sent:false прятали причину,
  // и тишину не заметил никто. Причина конкретного пропуска теперь ЛЕЖИТ В
  // ЖУРНАЛЕ (agent_run_history.metadata) и называется прямо в алерте — до
  // этого она жила только в HTTP-ответе крона, то есть до конца запроса.
  try {
    const lastDigest = await pool.query<{ slug: string; metadata: Record<string, unknown> | null }>(
      `SELECT slug, metadata FROM agent_knowledge
        WHERE agent_id = 'scout' AND type = 'intel' AND slug LIKE 'intel/scout/%'
        ORDER BY slug DESC LIMIT 1`,
    );
    const slugDate = lastDigest.rows[0]?.slug?.replace('intel/scout/', '');
    if (!slugDate) {
      issues.push({ level: 'warn', text: 'Разведчик: ни одного дайджеста в agent_knowledge' });
    } else {
      const ageH = (Date.now() - new Date(`${slugDate}T07:00:00Z`).getTime()) / 3_600_000;
      if (ageH > 48) {
        issues.push({
          level: 'warn',
          text: `Разведчик молчит: последний дайджест ${slugDate} (${Math.round(ageH / 24)} дн назад). ${await lastDigestSkipReason()}`,
        });
      }

      /**
       * Второй канал проверяется ОТДЕЛЬНО от первого.
       *
       * AI-пост уходит внутри того же прогона, но после всех фактчек-гейтов:
       * дайджест может быть свежим, а канал молчать неделями — и до 17.08
       * именно так и было (владелец: «нет публикаций в канале, хотя расписание
       * делали»). Свежесть основного выпуска про второй канал не говорит
       * ничего, поэтому «дайджест свежий» больше не считается ответом.
       *
       * Молчание меряется тем же порогом в 48 часов и по тому же артефакту:
       * поля кладёт сам дайджест. `undefined` — прогон о канале не отчитался,
       * и это тоже повод сказать вслух, а не промолчать.
       */
      const meta = lastDigest.rows[0]?.metadata ?? {};
      const aiSent = (meta as { ai_channel_sent?: unknown }).ai_channel_sent;
      const aiSkip = (meta as { ai_channel_skip_reason?: unknown }).ai_channel_skip_reason;
      const aiDetail = (meta as { ai_channel_skip_detail?: unknown }).ai_channel_skip_detail;
      if (aiSent !== true && ageH <= 48) {
        const why = typeof aiSkip === 'string' && aiSkip
          ? (SKIP_REASON_LABELS[aiSkip] ?? aiSkip)
          : 'причина не записана';
        // Деталь (какой провайдер и чем ответил) уже лежит в журнале выпуска —
        // без неё алерт называет исход, но не то, что чинить.
        const detail = typeof aiDetail === 'string' && aiDetail ? ` (${aiDetail.slice(0, 300)})` : '';
        issues.push({
          level: 'warn',
          text: `AI-канал молчит: пост не ушёл в выпуске ${slugDate} — ${why}${detail}`,
        });
      }
    }
  } catch { /* agent_knowledge может не существовать */ }

  // OCTO: expire ON_HOLD bookings (hold_expires_at < NOW).
  // booked_slots не трогаем: OCTO больше не пишет счётчик (единственный
  // писатель — payment-webhook, семантика «оплаченные»); смена статуса на
  // 'cancelled' сама освобождает место в честной занятости. Старый декремент
  // вдобавок выбирал ПРОИЗВОЛЬНЫЙ слот (WHERE booked_slots > 0 LIMIT 1),
  // а не дату брони — портил чужие дни.
  try {
    const expiredBkgResult = await pool.query<{
      id: string; octo_uuid: string; participants: number; octo_api_key_id: string | null;
    }>(
      `SELECT id, octo_uuid, participants, octo_api_key_id
       FROM operator_bookings
       WHERE booking_status = 'new' AND hold_expires_at < NOW()
         AND paid_at IS NULL AND deleted_at IS NULL
       LIMIT 1000`
    );

    if (expiredBkgResult.rows.length > 0) {
      const { notifyOctoWebhooks } = await import('@/lib/octo/webhooks');
      const { getBookingByUuid } = await import('@/lib/octo/service');

      let expired = 0;
      for (const booking of expiredBkgResult.rows) {
        // Условие отбора повторено в самом UPDATE целиком: между отбором и
        // записью бронь могли отменить, подтвердить или оплатить — такая уже не
        // истёкший холд, и события с вебхуком «истёк» о ней не будет.
        // paid_at IS NULL — ответ переписи писателей статуса
        // (tests/unit/cancel-releases-slots): отмена здесь мест не возвращает и
        // оплаченную бронь задеть не может. Оплаченный холд с вышедшим сроком
        // не отбирается вовсе: о такой оплате владельцу уже сказал
        // reportPaidUnconfirmed в момент платежа.
        const marked = await pool.query(
          `UPDATE operator_bookings SET booking_status = 'cancelled', updated_at = NOW()
           WHERE id = $1 AND booking_status = 'new' AND hold_expires_at < NOW()
             AND paid_at IS NULL AND deleted_at IS NULL`,
          [booking.id]
        );
        if (!marked.rowCount) continue;
        expired++;
        await recordSourceEventQuietly({
          kind: 'status_change', sourceKind: 'operator_booking', sourceId: booking.id as string | number,
          actorKind: 'system', title: statusChangeTitle('operator_booking', 'new', 'cancelled'),
          payload: { from: 'new', to: 'cancelled', reason: 'octo_hold_expired' },
        });

        // Webhook notification. Бронь читается глазами её ключа
        // (getBookingByUuid, аудит 22.10); у брони без ключа канала адресата
        // вебхука нет вовсе — notifyOctoWebhooks ищет его по тому же ключу.
        const fullBooking = booking.octo_api_key_id
          ? await getBookingByUuid(booking.octo_uuid, booking.octo_api_key_id)
          : null;
        notifyOctoWebhooks('booking:expired', booking.id, fullBooking ?? {}).catch(() => {});
      }

      if (expired > 0) issues.push({ level: 'warn', text: `${expired} OCTO hold'ы истекли, marked cancelled` });
    }
  } catch { /* OCTO tables могут не существовать */ }

  return issues;
}

// ── Operator registration spike detection ─────────────────────────────────────

interface RegistrationSpikeResult {
  today: number;
  baseline_median: number;
  is_spike: boolean;
}

async function checkOperatorRegistrationSpike(): Promise<RegistrationSpikeResult> {
  const result = await pool.query<{ day: string; cnt: string }>(
    `SELECT
       DATE_TRUNC('day', created_at)::date::text AS day,
       COUNT(*)::int                              AS cnt
     FROM partners
     WHERE category = 'operator'
       AND created_at >= NOW() - INTERVAL '14 days'
     GROUP BY DATE_TRUNC('day', created_at)
     ORDER BY day DESC`,
  );

  const rows = result.rows;
  if (rows.length === 0) return { today: 0, baseline_median: 0, is_spike: false };

  const todayStr = new Date().toISOString().slice(0, 10);
  const todayRow = rows.find(r => r.day === todayStr);
  const today    = Number(todayRow?.cnt ?? 0);

  const historyCounts = rows
    .filter(r => r.day !== todayStr)
    .map(r => Number(r.cnt))
    .sort((a, b) => a - b);

  let baseline_median = 0;
  if (historyCounts.length > 0) {
    const mid = Math.floor(historyCounts.length / 2);
    baseline_median = historyCounts.length % 2 === 0
      ? (historyCounts[mid - 1] + historyCounts[mid]) / 2
      : historyCounts[mid];
  }

  const is_spike = baseline_median > 0 && today > baseline_median * 3;
  return { today, baseline_median, is_spike };
}

// ── Safety-ingest heartbeat (монитор-над-монитором) ───────────────────────────
// Сейсмо/цунами-ингест обязан отрабатывать ≤5 мин (in-process таймер start.js).
// Раньше его молчание ловил только Telegram-watchdog (который сам задерживался).
// Теперь health следит сам: crit если последний heartbeat старше порога.
// Tsunami от 185 км ≈ 15 мин — за это окно монитор молчать не имеет права.
const SEISMIC_STALE_MIN = 15;

/**
 * Причина последнего пропуска дайджеста — словами, из журнала.
 *
 * Раньше здесь стояло «Причина пропуска — digest_skip_reason в ответе
 * cron/scout-digest»: алерт отправлял человека дёрнуть крон руками, потому что
 * причина жила только до конца запроса. Теперь её пишет сам крон
 * (`metadata.digest_skip_reason`), и монитор её называет.
 *
 * Три исхода различимы, и это главное: причина есть — назвать; прогон был, а
 * причины нет — сказать именно это (пропуск без причины сам по себе дефект);
 * прогонов нет вовсе — сказать и это, потому что «крон не запускался» и «крон
 * запускался и промолчал» лечатся по-разному.
 */
export function formatSkipReason(
  row: { metadata: unknown; started_at: Date | string } | null,
): string {
  if (!row) return 'Прогонов крона в журнале нет — он не запускался.';
  const meta = row.metadata as { digest_skip_reason?: string | null } | null;
  const code = meta?.digest_skip_reason ?? null;
  const when = new Date(row.started_at).toISOString().slice(0, 16).replace('T', ' ');
  if (!code) return `Последний прогон ${when} UTC причину не записал.`;
  return `Причина последнего пропуска (${when} UTC): ${SKIP_REASON_LABELS[code] ?? code}.`;
}

async function lastDigestSkipReason(): Promise<string> {
  try {
    const { rows } = await pool.query<{ metadata: unknown; started_at: Date }>(
      `SELECT metadata, started_at FROM agent_run_history
        WHERE agent_id = 'scout-digest' ORDER BY started_at DESC LIMIT 1`,
    );
    return formatSkipReason(rows[0] ?? null);
  } catch {
    // Журнал недоступен — так и сказать. Молчание здесь означало бы, что
    // причины не было, а это разные вещи.
    return 'Причину прочитать не удалось: журнал прогонов недоступен.';
  }
}

/** Чистая логика: возраст последнего heartbeat → issue (тестируется без БД). */
export function seismicIssueFromAge(
  ageMin: number | null,
  thresholdMin: number = SEISMIC_STALE_MIN,
): HealthIssue | null {
  if (ageMin === null) {
    return { level: 'crit', text: 'Сейсмо-ингест ни разу не отработал (agent_run_history пуст)' };
  }
  if (ageMin > thresholdMin) {
    return {
      level: 'crit',
      text: `Сейсмо-ингест молчит ${Math.round(ageMin)} мин (норма ≤5, heartbeat из start.js)`,
    };
  }
  return null;
}

async function checkSafetyIngest(): Promise<{ ageMin: number | null; issue: HealthIssue | null }> {
  try {
    const r = await pool.query<{ ended: Date | null }>(
      `SELECT MAX(ended_at) AS ended FROM agent_run_history WHERE agent_id = 'safety-ingest'`,
    );
    const ended = r.rows[0]?.ended ?? null;
    const ageMin = ended ? (Date.now() - new Date(ended).getTime()) / 60_000 : null;
    return { ageMin: ageMin === null ? null : Math.round(ageMin * 10) / 10, issue: seismicIssueFromAge(ageMin) };
  } catch {
    // agent_run_history недоступна — не молчим, но и не выдумываем свежесть
    return { ageMin: null, issue: null };
  }
}

// ── Main handler ──────────────────────────────────────────────────────────────

export async function GET(request: NextRequest) {
  return withSpendAgent('health', async () => {
  // SECURITY: CRON_SECRET must be configured - unauthenticated access is critical risk
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return NextResponse.json(
      { error: 'CRON_SECRET not configured on server' },
      { status: 500 }
    );
  }

  const secret = getCronSecret(request);

  if (!timingSafeCompare(secret, cronSecret)) {
    return NextResponse.json({ error: 'Unauthorized', ...diagnoseCronAuth(request) }, { status: 401 });
  }

  const lease = await claimCronWindow('health', 60, 'external');
  if (!shouldRun(lease)) return NextResponse.json(leaseSkipBody('health', 60));

  const started = Date.now();
  const issues: HealthIssue[] = [];

  // Тело обёрнуто в try целиком ради одного: у прогона должен быть исход
  // «не смог» (§4.0). Без него падение оставляло в журнале пустоту, и
  // liveness Watchdog'а не отличал «крон упал» от «крон не запускался» —
  // разные беды с разными действиями. Отступы внутри намеренно не сдвинуты:
  // правка ради одного исхода не должна переписывать сто строк проверок.
  try {

  // AI-провайдеры + registration spike (параллельно).
  // MiMo (прямой api.xiaomimimo.com) отключён 04.07.2026 — эндпоинт не отвечал,
  // провайдер убран из живых гонок (см. providers.ts). Поэтому и не мониторим.
  const [orProbe, anthropicProbe, dsProbe, fuguProbe, qwenProbe, gatewayProbe, regSpike, orKeyDiag, qwenKeyDiag, dsKeyDiag, timewebDiag, anthropicKeyDiag] = await Promise.all([
    probeAI(callOpenrouter),
    probeAI(callAnthropic),
    probeAI(callDeepSeek),
    probeAI(callFugu),
    probeAI(callQwen),
    // Шлюз Timeweb AI Gateway текстовой ногой (14.12): пока он отвечает, CRIT
    // «Все AI-провайдеры недоступны» не поднимается. Ключа нет — нога не настроена.
    process.env.TIMEWEB_AI_GATEWAY_KEY?.trim() ? probeAI(callTimewebGateway) : Promise.resolve<ProbeOutcome>('fail'),
    checkOperatorRegistrationSpike().catch(() => ({ today: 0, baseline_median: 0, is_spike: false })),
    // Диагностика ПРИЧИНЫ падения OpenRouter: 401/кредиты/сеть + какая env
    // переменная реально используется (OR_API_KEY приоритетнее OPENROUTER_API_KEY —
    // замена второй при живой первой ничего не меняет).
    probeOpenRouterKeyStatus().catch(() => null),
    // Диагностика Qwen: точный статус (401/402 ключ-баланс, 404 модель, conn база/RF)
    process.env.DASHSCOPE_API_KEY ? probeQwenKeyStatus().catch(() => null) : Promise.resolve(null),
    // Диагностика DeepSeek: первичный решатель эволюции, а алерт про него был
    // единственным без причины («недоступен» — и всё).
    probeDeepSeekKeyStatus().catch(() => null),
    // Диагностика шлюза Timeweb (§8, замер 23.08): опционален, владелец
    // подключает сам через TIMEWEB_AI_AGENTS — не настроено, значит нечего
    // проверять, не сбой. Не заводит алертов: это диагностика, а не критичный
    // путь (решатель падает на OpenRouter/Anthropic/DeepSeek без него).
    Object.keys(getTimewebAgents()).length > 0 ? probeTimewebAgentStatus().catch(() => null) : Promise.resolve(null),
    // Диагностика Anthropic (24.09): предупреждение о нём было единственным
    // без причины, а причин у отказа три разных — баланс, ключ, путь.
    process.env.ANTHROPIC_API_KEY ? probeAnthropicKeyStatus().catch(() => null) : Promise.resolve(null),
  ]);

  // Быстрая проба сказала «ок» ЛИБО диагностика того же провайдера ответила
  // 2xx. Второе — это и есть третий исход: проба не уложилась в 8 секунд, но
  // провайдер жив, и обвинять его в недоступности нельзя (20.09).
  const openrouterOk = orProbe === 'ok';
  const anthropicOk  = anthropicProbe === 'ok';
  const deepseekOk   = dsProbe === 'ok';
  const fuguOk       = fuguProbe === 'ok';
  const qwenOk       = qwenProbe === 'ok';

  const deepseekAlive   = deepseekOk   || diagnosticSaysAlive(dsKeyDiag?.http_status);
  const openrouterAlive = openrouterOk || diagnosticSaysAlive(orKeyDiag?.http_status);
  const qwenAlive       = qwenOk       || diagnosticSaysAlive(qwenKeyDiag?.http_status);

  const gatewayOk = gatewayProbe === 'ok';
  const anyOk = openrouterAlive || anthropicOk || deepseekAlive || fuguOk || qwenAlive || gatewayOk;

  // Разбор причин по каждому провайдеру — ВСЕГДА, а не только когда хоть один
  // жив. До 17.09 он стоял в `else` за `if (!anyOk)`: при пяти отказах разом
  // крон слал голое «Все AI-провайдеры недоступны», а `known_states` уходил
  // пустым — хотя 402 DeepSeek, 403 квоты Qwen и известный гео-блок OpenRouter
  // лежали в том же JSON. Правило этого файла — «причина в текст алерта, а не
  // только в JSON» — нарушалось ровно в тот момент, когда важнее всего:
  // владелец получил CRIT в 07:44 и был вынужден спрашивать, что случилось.
  //
  // Поэтому провайдерские находки сначала собираются сюда, а в `issues` идут
  // по-разному: хоть один жив — как есть (warn/known по каждому); все мертвы —
  // один CRIT с причинами через точку с запятой плюс `known` (принятое
  // положение обязано оставаться видимым в known_states и тогда).
  const providerIssues: Array<HealthIssue & { reason: string }> = [];
  {
    // Предупреждаем только о РЕАЛЬНЫХ проблемах, а не об ожидаемом:
    // — провайдеры без ключа = не настроены, это не сбой
    // — Anthropic-direct блокируется регионом, но Claude доступен через OpenRouter,
    //   поэтому это проблема, только если и OpenRouter лёг
    // Причина — в текст алерта, а не только в JSON: qwen_key_diag собирался и
    // раньше, но в Telegram уходил перечень гипотез вместо готового ответа.
    // Qwen 08.09 снимался с ТЕКСТОВЫХ путей («qwen не используем») и 24.09
    // возвращён туда решением владельца — второй ногой цикла инструментов
    // Кузьмича и первой фазой scout-innovator. Главным в предупреждении всё
    // равно остаётся зрение: у текста есть следующие ступени, у фото — нет.
    //
    // Зрение (qwen-vl, разбор фото в чате и в загрузке снимков)
    // живёт на том же ключе DashScope, а замены ему с прода нет — Gemini
    // гео-блокируется из РФ, Anthropic отвечает «credit balance is too low».
    // Ключ отвергнут — значит Кузьмич не видит присланное фото, и это факт о
    // работе платформы, а не о составе провайдеров.
    //
    // Проба текстовая, а проверяет она ПРИЁМ КЛЮЧА — то самое, на чём стоит
    // зрение. Разными были бы вердикты про модель; отказ ключа общий.
    if (process.env.DASHSCOPE_API_KEY && !qwenOk) {
      // На 401/403 однобазовая проба даёт лишь подсказку «проверь регион».
      // У DashScope два независимых шлюза, и ключ из одного отвечает такой же
      // 401 в другом — стучимся в оба и кладём в алерт ответ, а не гипотезу.
      let why = qwenKeyDiag ? `: ${explainQwenFailure(qwenKeyDiag)}` : ' (ключ задан, диагностика недоступна)';
      if (qwenKeyDiag?.http_status === 401 || qwenKeyDiag?.http_status === 403) {
        const regions = await probeQwenRegions().catch(() => null);
        if (regions) why = `: ${regions.verdict}`;
      }
      // Квота одной модели — не мёртвый ключ (24.09): проба шлёт ping
      // ТЕКСТОВОЙ модели, а зрение идёт на своей модели со своей квотой.
      // Заявлять «зрение не работает» по отказу квоты чужой модели — ложь:
      // в тот день health так и написал, а проба 571 тем же ключом разобрала
      // снимок. Про зрение говорим только когда отвергнут сам ключ.
      const kind = qwenKeyDiag ? qwenRefusalKind(qwenKeyDiag.http_status, qwenKeyDiag.detail) : null;
      const keyAlive = kind === 'quota' || kind === 'arrears';
      providerIssues.push({
        // Кончилась бесплатная квота при принятом ключе — принято владельцем
        // 07.11 («убери этот сторож, я знаю про qwen»): в Telegram не идёт,
        // в known_states остаётся. Отвергнутый ключ и долг будят (зрение).
        level: isAcceptedQwenQuota(qwenKeyDiag) ? 'known' : 'warn',
        text: keyAlive
          ? `Qwen (текст, ${qwenKeyDiag?.model ?? 'модель'}) не отвечает${why}. В цикле инструментов и первой фазе разведчика Qwen пропускается, отвечают следующие ступени; зрение идёт на другой модели и этой пробой не проверяется`
          : `Зрение Кузьмича не работает — ключ DashScope не принят${why}. Разбирать фото с прода больше нечем; в цикле инструментов и первой фазе разведчика Qwen пропускается, отвечают следующие ступени`,
        reason: `Qwen${why}`,
      });
    }
    // Бесплатная квота кончилась у части моделей, а Qwen отвечает на соседних
    // (25.09, lib/ai/qwen-free-quota). Владелец решил остаться на бесплатной —
    // положение принято, будить нечем, но подмена обязана быть видна.
    const exhausted = qwenKeyDiag?.exhausted ?? [];
    if (process.env.DASHSCOPE_API_KEY && qwenOk && exhausted.length) {
      providerIssues.push({
        level: 'known',
        text: `Qwen: бесплатная квота кончилась у ${exhausted.join(', ')} — отвечают соседние модели (цикл инструментов: ${qwenKeyDiag?.model ?? 'не установлено'})`,
        reason: `Qwen: бесплатная квота кончилась у ${exhausted.join(', ')}`,
      });
    }
    // DeepSeek — первичный решатель эволюции. Молчим, если ключ просто не
    // задан (как для Qwen/Fugu/Anthropic: не настроен ≠ сбой), а если задан —
    // называем причину, а не просто «недоступен».
    if (!deepseekOk && dsKeyDiag?.key_set !== false) {
      if (deepseekAlive) {
        // Жив, но медленный. Это НОВОСТЬ, а не отказ: 04.09 он отвечал за
        // 0,3 секунды, теперь ему мало восьми. Прежде эта новость уходила
        // словом «недоступен» и тонула в CRIT.
        const t = `${Math.round(AI_PROBE_TIMEOUT_MS / 1000)} с`;
        providerIssues.push({
          level: 'warn',
          text: `DeepSeek отвечает дольше ${t} — проба не дождалась, но диагностика получила HTTP ${dsKeyDiag?.http_status}. Провайдер жив, замедлился`,
          reason: `DeepSeek: жив, но медленнее ${t}`,
        });
      } else {
        const why = dsKeyDiag ? `: ${explainDeepSeekFailure(dsKeyDiag)}` : '';
        providerIssues.push({ level: 'warn', text: `DeepSeek недоступен${why}`, reason: `DeepSeek${why || ': недоступен'}` });
      }
    }
    // Причина, а не одно слово. Прежде предупреждение было безусловным и
    // покрывало три случая разом: ключа нет, ключ отвергнут, сеть упала. Из-за
    // этого задача в бэклоге называлась «ключ пропал с прода» при живом ключе.
    // «С ПРОДА» — не украшение, а граница замера (07.09). Владелец положил
    // рядом два экрана: этот алерт со словом «недоступен» и консоль OpenRouter,
    // где приложение vedarai.ru жжёт 50-90 тыс. токенов В СУТКИ. Оба верны:
    // проба ходит только отсюда и честно получает 403, а те токены жжёт раннер
    // GitHub (evo-judge, evo-review, editor-runner, astra-probe), которому
    // OpenRouter доступен — туда же 07.09 решением владельца переехал Editor.
    // Слово без места превращает «здесь не работает» в «не работает вообще» —
    // ровно та подмена, которую §4.0 запрещает. Раннерный путь этой пробой не
    // измеряется, и молчать об этом нельзя: молчание читается как «проверено».
    //
    // 08.09: гео-блок 403 при целом ключе переведён в `known`. Владелец на это
    // предупреждение ОТВЕТИЛ делом — «поменяли площадку, вернули в гитхаб»: то,
    // чему нужен OpenRouter, считается на раннере. Значит положение измерено,
    // объяснено и принято, и будить им каждые полчаса больше нечем. Всё прочее
    // (401, нет ключа, битая форма, сеть не дошла) остаётся warn — это news.
    if (!openrouterOk) {
      const why = orKeyDiag ? ` — ${explainOpenRouterFailure(orKeyDiag)}` : ' (диагностика не собралась)';
      providerIssues.push({
        level: isAcceptedOpenRouterGeoBlock(orKeyDiag) ? 'known' : 'warn',
        text: `OpenRouter недоступен с прода${why}. Путь с раннера GitHub этой пробой не проверялся`,
        reason: `OpenRouter${why}`,
      });
    }
    if (process.env.ANTHROPIC_API_KEY && !anthropicOk && !openrouterOk) {
      // Причина — из диагностики, как у DeepSeek и OpenRouter. Без неё
      // «недоступен» не отличал пустой баланс от закрытого пути и от ключа.
      const why = anthropicKeyDiag ? `: ${explainAnthropicFailure(anthropicKeyDiag)}` : ' (диагностика не собралась)';
      providerIssues.push({
        // 24.09 владелец принял: с прода Anthropic не рабочий путь (гео-блок
        // напрямую, отказ ключа через релей) — в known, как гео-блок
        // OpenRouter. Прочие причины будят (см. isAcceptedAnthropicFromProd).
        level: isAcceptedAnthropicFromProd(anthropicKeyDiag) ? 'known' : 'warn',
        text: `Anthropic недоступен с прода — и напрямую, и через OpenRouter${why}`,
        reason: `Anthropic: недоступен с прода, и напрямую, и через OpenRouter${why}`,
      });
    }
    if (process.env.TIMEWEB_AI_GATEWAY_KEY?.trim() && !gatewayOk) {
      providerIssues.push({
        level: 'warn',
        text: 'Шлюз Timeweb AI Gateway (текст) не отвечает — поздняя ступень текстового водопада и цикл инструментов Кузьмича без этой ноги',
        reason: 'Шлюз Timeweb AI Gateway: не отвечает',
      });
    }
    if (process.env.FUGU_API_KEY && !fuguOk) {
      providerIssues.push({
        level: 'warn',
        text: 'Fugu недоступен (ключ задан, но провайдер не отвечает)',
        reason: 'Fugu: не отвечает',
      });
    }
  }

  if (anyOk) {
    for (const { reason: _reason, ...issue } of providerIssues) issues.push(issue);
  } else {
    // Пять отказов разом — один CRIT, и в нём КАЖДАЯ причина. Провайдер без
    // ключа в список не попадает (не настроен ≠ сбой), поэтому «причин нет»
    // возможно только при пяти незаданных ключах — и тогда это сказано словами,
    // а не спрятано за общим «недоступны».
    const reasons = providerIssues.map((i) => i.reason);
    issues.push({
      level: 'crit',
      text: reasons.length
        ? `Все AI-провайдеры недоступны — ${reasons.join('; ')}`
        : 'Все AI-провайдеры недоступны — ни один ключ не задан, диагностик нет',
    });
    for (const { reason: _reason, ...issue } of providerIssues) {
      if (issue.level === 'known') issues.push(issue);
    }
  }

  // Всплеск регистраций операторов
  if (regSpike.is_spike) {
    issues.push({
      level: 'warn',
      text: `Всплеск регистраций операторов: сегодня ${regSpike.today} (медиана 14д: ${regSpike.baseline_median}) — возможен спам/бот-импорт`,
    });
  }

  // БД
  const dbIssues = await checkDB();
  issues.push(...dbIssues);

  // Сейсмо-heartbeat (монитор-над-монитором)
  const seismic = await checkSafetyIngest();
  if (seismic.issue) issues.push(seismic.issue);

  // Имя бота в переменной против getMe (15.10): опечатка в
  // NEXT_PUBLIC_TELEGRAM_BOT_USERNAME вела ссылки подключения операторов в
  // несуществующего пользователя, и узнать об этом было неоткуда.
  const botIssue = botUsernameIssue(await resolveTelegramBotUsername());
  if (botIssue) issues.push(botIssue);

  // Накат миграций при старте этого контейнера (аудит 15.10, A08). start.js
  // отказ наката не роняет — SOS и поле важнее новой фичи, — и сказать о нём
  // владельцу может только сторож. failed — CRIT (схема отстаёт от кода),
  // unknown — WARN: «не знаю» не выдаётся за «ok» (§4.0).
  const startupMigrations = parseStartupMigrationsState(process.env.MIGRATIONS_STARTUP_STATE);
  const migrationsIssue = startupMigrationsIssue(startupMigrations);
  if (migrationsIssue) issues.push(migrationsIssue);

  // Инвариант реестра эко: сумма по всем счетам обязана быть нулём. Не сошлась —
  // значит эко родились из воздуха или исчезли, и обещание «не врать цифрами»
  // нарушено прямо сейчас. Это crit, а не предупреждение.
  const eco = await checkEcoInvariant().catch(() => null);
  if (eco && !eco.ok) {
    issues.push({
      level: 'crit',
      text: `Реестр эко не сходится: SUM(balance) = ${eco.sum} вместо 0 (счетов: ${eco.accounts}, в обращении: ${eco.circulating})`,
    });
  }

  // Отправить алерт если есть проблемы.
  //
  // `known` в Telegram не уходит — но и не пропадает: он в теле ответа ниже,
  // отдельным списком `known_states`. Разница между «не шумим» и «не знаем»
  // должна быть видна глазами, иначе принятое положение через месяц станет
  // забытым (§4.0).
  const crits = issues.filter(i => i.level === 'crit');
  const warns = issues.filter(i => i.level === 'warn');
  const known = issues.filter(i => i.level === 'known');

  // Дебаунс WARN (02.10) — тот же приём, что у Watchdog (06.09). Владелец на
  // скрине: «AI-канал молчит … выпуск 2026-10-01» дословно четыре раза подряд,
  // каждый час: факт про вчерашний выпуск не меняется до следующего прогона,
  // а повтор приучает пролистывать весь канал тревог, заодно и CRIT.
  // Ключ — хэш ТЕКСТА: изменилась причина или число — это новое сообщение и
  // оно уходит сразу. CRIT не дебаунсится никогда. Отказ памяти — не повод
  // молчать: тогда шлём, как раньше.
  const warnsDue: typeof warns = [];
  const warnsRepeated: typeof warns = [];
  for (const w of warns) {
    const seen = await agentMemory.get('health', 'alert_sent', healthDebounceKey(w.text)).catch((err: unknown) => {
      console.error('[cron/health] память дебаунса не прочитана:', err instanceof Error ? err.message : err);
      return null;
    });
    (seen ? warnsRepeated : warnsDue).push(w);
  }

  // null — слать было нечего; иначе исход доставки, и он уходит в ответ:
  // недоставленная тревога видна в логе прогона, а не только в логе сервера.
  let alertDelivery: TgSendOutcome | null = null;
  if (crits.length > 0 || warnsDue.length > 0) {
    const lines: string[] = [
      crits.length > 0
        ? '<b>TourHab ALERT</b> — критические проблемы'
        : '<b>TourHab</b> — предупреждения системы',
      '',
      ...crits.map(i => `CRIT: ${i.text}`),
      ...warnsDue.map(i => `WARN: ${i.text}`),
      ...(warnsRepeated.length > 0
        ? [`(и ещё ${warnsRepeated.length} без изменений — писали в последние ${HEALTH_WARN_DEBOUNCE_HOURS} ч, не повторяю)`]
        : []),
      '',
      `Проверено: ${new Date().toLocaleString('ru-RU', { timeZone: 'Asia/Kamchatka' })} (KMT)`,
    ];

    alertDelivery = await deliverHealthAlert(lines.join('\n'), warnsDue.map((w) => w.text));
  }

  recordCronRun('health', started, 'success', { items: issues.length });
  return NextResponse.json({
    ok: crits.length === 0,
    ms: Date.now() - started,
    // Принятые положения дел — отдельным списком, а не растворённые в общем
    // счёте. Их не видно в Telegram, и единственное место, где их можно
    // пересмотреть, — здесь.
    known_states: known.map(i => i.text),
    // Повторы, не ушедшие в Telegram, остаются видны здесь (§4.0).
    warns_repeated: warnsRepeated.map(i => i.text),
    alert: alertDelivery,
    ai: { qwen: qwenOk, openrouter: openrouterOk, anthropic: anthropicOk, deepseek: deepseekOk, fugu: fuguOk },
    openrouter_key_diag: orKeyDiag,
    integrations: {
      github_token: !!process.env.GITHUB_TOKEN,
      // Соль отпечатков публичного MCP (миграция 940). Отдаётся ТОЛЬКО
      // булево — значение соли не должно покидать контейнер никогда, иначе
      // отпечатки в журнале перестают быть необратимыми и адрес клиента
      // восстанавливается перебором.
      //
      // Нужно это ровно затем, чтобы убрать откат на CRON_SECRET по ФАКТУ, а
      // не по памяти: отличить «своя соль» от «работает откатом» снаружи
      // иначе нечем, а снять откат вслепую значит остановить запись, если
      // переменная не доехала до контейнера.
      mcp_hash_salt: !!process.env.MCP_HASH_SALT,
      // Секрет запуска рассылки кампании. Тоже булево и по той же причине:
      // отличить «переменная доехала» от «не доехала» снаружи иначе нечем, а
      // узнать об этом на первой рассылке значит узнать поздно — она честно
      // ответит 503, но в тот момент, когда её уже запускали.
      sales_campaign_secret: !!process.env.SALES_CAMPAIGN_SECRET,
      // Подтверждение прав в Яндекс.Вебмастере. Код мета-тег отдаёт всегда
      // (app/layout.tsx, verification.yandex), но ровно тогда, когда есть
      // переменная — иначе Next просто не печатает тег, молча.
      //
      // Разница дорогая: без подтверждения Вебмастер не считает сайт нашим,
      // и «мало трафика» становится неотличимо от «нас не индексируют».
      // Отличить снаружи иначе нечем: по HTML видно только отсутствие тега,
      // а причина — не задано или сломалось — из него не следует.
      yandex_verification: !!process.env.YANDEX_VERIFICATION,
    },
    operator_registration: regSpike,
    qwen_key_diag: qwenKeyDiag,
    deepseek_key_diag: dsKeyDiag,
    anthropic_key_diag: anthropicKeyDiag,
    timeweb_agent_diag: timewebDiag,
    safety_ingest_age_min: seismic.ageMin,
    migrations: startupMigrations,
    // Память процесса Next и модель поиска по смыслу (аудит 15.10, A21).
    // Тревоги не заводят — это замер: cron-health.yml печатает тело каждый
    // час, и ряд rss_mb за сезон ляжет в логи прогонов. Решение по модели —
    // в апреле, по этим числам (2.11).
    process_memory: processMemoryMb(),
    semantic_search: embeddingModelStatus(),
    eco_ledger: eco,
    issues,
  });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Ошибка';
    console.error('[cron/health] прогон не удался:', msg);
    recordCronRun('health', started, 'failed', { error: msg });
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
  });
}
