/**
 * lib/agents/watchdog.ts
 *
 * Watchdog — реальный мониторинг платформы.
 * Запускается каждые 30 мин через /api/cron/watchdog.
 *
 * Проверяет:
 *   1. Бронирования без подтверждения > 24ч
 *   2. Операторы без ответа > 48ч
 *   3. Лиды без обработки > 2ч
 *   4. SOS-сигналы без реакции > 15 мин
 *   5. Сейсмо-крон (safety-ingest) мёртв > 15 мин
 *   6. Любой safety-крон из реестра мёртв (liveness по cron-registry), а с
 *      19.09 — и любой крон вне безопасности: три часа немоты мониторинга
 *      здоровья не заметил никто, потому что вопрос «запускался ли вообще»
 *      задавался одной восьмой реестра
 *   7. Крон работает вхолостую — запускается, отчитывается успехом, не делает
 *      работы (cron-idle)
 *   8. Крон падает подряд — запускается и каждый раз отчитывается отказом
 *      (cron-failing). Между 6 и 7 была щель: liveness считает упавший прогон
 *      отметкой о жизни, а сторож холостых смотрит только успешные прогоны и
 *      постоянно падающего не видит вовсе.
 *
 * Все алерты → Telegram (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID).
 */

import { pool } from '@/lib/db-pool';
import {
  notCancelledBookingSql,
  cancelledBookingSql,
  CANCELLED_STATUS_PARAM,
} from '@/lib/payments/release-eligibility';
import { reachFrom, partnerReachCensus, type PartnerReachRow } from '@/lib/partners/reach';
import { SOS_ACTIVE_SQL } from '@/lib/safety/sos-status';
import { UNATTENDED_LEAD_STATUSES } from '@/lib/types/statuses';
import { WIDGET_CHAT_PSEUDO_LEAD_SQL } from '@/lib/leads/widget-chat-pseudo';
import { knowledgeBase } from '@/lib/agents/memory/agent-knowledge';
import { getPublicBaseUrl } from '@/lib/config';
import { CRON_REGISTRY, type CronEntry } from '@/lib/agents/cron-registry';
import { detectRegistrationSpike } from '@/lib/agents/agencies/operator-agency';
import { computeLiveness, livenessWatch } from '@/lib/agents/cron-liveness';
import { blameSilentCrons, describeBlame, type CronWitness, type CronBlame, witnessEligibleAgentIds } from '@/lib/agents/cron-blame';
import { tgSend as tgSendShared, type TgSendOutcome } from '@/lib/notifications/tg-send';
import { buildWatchdogMessage, rejectedAsBadMessage } from '@/lib/agents/watchdog-message';
import { sendPartnerNotice, type NoticeChannel, type NoticeTarget } from '@/lib/partners/notice';
import { nudgePartnerOncePerDay, nudgeSummary, type NudgeOutcome } from '@/lib/partners/daily-nudge';
import { ownerBookingsListUrl } from '@/lib/partners/cabinet-links';
import { escapeHtml } from '@/lib/text/escape-html';
import { findIdleCrons, formatIdleCrons, IDLE_RUNS_THRESHOLD, type CronRunRow } from '@/lib/agents/cron-idle';
import { findFailingCrons, formatFailingCrons, FAILING_RUNS_THRESHOLD, type CronStatusRow } from '@/lib/agents/cron-failing';
import { findFruitlessCrons, formatFruitlessCrons, FRUITLESS_RUNS_THRESHOLD, type CronOutcomeRow } from '@/lib/agents/cron-fruitless';
import { findUnappliedMigrations, formatUnappliedMigrations } from '@/lib/agents/migration-status';
import { needsEscalation, type SosOriginClass } from '@/lib/safety/sos-origin';
import { hashPayload } from '@/lib/safety/ledger';
import { agentMemory } from '@/lib/agents/memory/agent-memory';
import { redactPII } from '@/lib/security/pii-redact';
import {
  MCP_CATALOG_LAUNCH_DATE, MCP_SILENCE_ALERT_FROM_DAYS, MCP_SILENCE_ALERT_UNTIL_DAYS,
} from '@/lib/mcp/catalogs';
import { readdirSync } from 'fs';
import { join } from 'path';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import { BOOKING_ANSWER_DEADLINE_HOURS, BOOKING_OPERATOR_NUDGE_HOURS, hoursGenitive } from '@/lib/bookings/answer-ladder';

export interface WatchdogAlert {
  type: 'unconfirmed_booking' | 'operator_no_response' | 'unprocessed_lead' | 'sos_ignored' | 'sos_unattributed' | 'sos_abandoned' | 'seismic_cron_dead' | 'unconfirmed_stay_booking' | 'safety_cron_dead' | 'pending_gear_rental' | 'pending_transfer_booking' | 'push_undelivered' | 'cron_idle' | 'cron_failing' | 'migration_unapplied' | 'migration_failed' | 'operator_registration_spike' | 'payout_release_stuck' | 'payment_held_for_cancelled_booking' | 'cron_fruitless' | 'operator_unreachable' | 'mcp_silent' | 'nonsafety_cron_dead' | 'seat_request_failed' | 'lead_delivery_failed' | 'answer_notice_stuck' | 'tourist_mail_undelivered';
  count: number;
  details: string;
  /**
   * По чему считать «то же самое» для дебаунса. Не задано — по `details`.
   *
   * Нужно там, где текст алерта содержит ВОЗРАСТ: «не отмечался 5ч» через час
   * станет «6ч», хэш изменится, и дебаунс пропустит сообщение как новое. Так
   * стоячее условие превращается в ежечасный повтор — ровно та болезнь, от
   * которой дебаунс и заводился 06.09 (три одинаковых письма про Intelligence
   * Monitor за час). Здесь передаётся СОСТАВ нарушения, а не его возраст:
   * добавился молчащий крон — это новая информация и новое сообщение,
   * постарел прежний — нет.
   */
  debounceOn?: string;
  /**
   * Явная критичность там, где её не вывести из типа. У холостых кронов вес
   * зависит от того, кто именно встал: слепой слой вулканов — КРИТ, трое суток
   * без сигналов разведки — внимание. Ровнять их одной меткой значит либо
   * недооценить первое, либо приучить пролистывать второе.
   */
  critical?: boolean;
}

/**
 * Проверка не смогла выполниться. Третий исход, отличный от null.
 *
 * До 31.08 исходов у проверки было два: тревога либо `null`. А `null` значил
 * СРАЗУ ДВЕ вещи — «проверил, нарушений нет» и «не смог проверить». Отличие
 * жило только в `console.error`, то есть в логе контейнера, который никто не
 * читает по расписанию. Отсюда состояние, ради предотвращения которого сторож
 * и существует: при недоступной БД все 18 проверок падали, `alerts` выходил
 * пустым, Telegram молчал, а прогон записывался в историю как `success`.
 *
 * §4.0: «у проверки три исхода, не два: „хорошо“, „плохо“, „не смог
 * проверить“. Третий не равен первому».
 */
export interface CheckFailure {
  readonly kind: 'check_failed';
  check: string;
  reason: string;
}

/** Результат одной проверки: тревога, чистая проверка (null) или отказ. */
type CheckResult = WatchdogAlert | CheckFailure | null;

/**
 * Отказ проверки как значение. Запись в лог НЕ делается здесь намеренно:
 * `console.error` остаётся в теле каждой проверки, где уже стоит и где его
 * держит сторож `watchdog-checks-wired` («ни одна проверка не глушит отказ»).
 * Довод того сторожа сильнее удобства: логирование, спрятанное в помощника,
 * легко потерять при следующей правке, а имя проверки рядом с её же ошибкой
 * читается без прыжка по файлу.
 */
function checkFailure(check: string, err: unknown): CheckFailure {
  return { kind: 'check_failed', check, reason: err instanceof Error ? err.message : String(err) };
}

function isCheckFailure(v: CheckResult): v is CheckFailure {
  return v !== null && 'kind' in v && v.kind === 'check_failed';
}

/**
 * Судьба тревоги — три исхода, а не «ушло/не знаем».
 *
 * `nothing_to_send` (тревог не было) и `delivered` (ушло) — разные факты, и
 * ни один из них не равен `failed`. До 30.08 различить их было нечем:
 * `tgSend` возвращал void, и недоставка выглядела как отсутствие нарушений.
 */
export type WatchdogDelivery =
  | { status: 'nothing_to_send' }
  /** `note` — тревога дошла, но не как задумано (ушла простым текстом). */
  | { status: 'delivered'; note?: string }
  | { status: 'failed'; reason: string }
  /**
   * Нарушения ЕСТЬ, но по каждому из них Telegram уже писали в пределах
   * окна дебаунса (06.09) — новый текст не отправлен, а не «нечего слать».
   * Разница важна: nothing_to_send читается как «всё чисто», а здесь
   * проблема стоит, просто владельца о ней не долбят повторно каждые 30 мин.
   */
  | { status: 'debounced'; suppressed: number };

/**
 * Перепись прогона: сколько проверок выполнилось, сколько не смогло.
 *
 * Без неё пустой `alerts` означал сразу и «нарушений нет», и «ничего не
 * проверилось». Теперь эти два состояния различает `failed`.
 */
export interface WatchdogChecks {
  total: number;
  /** Проверки, не сумевшие выполниться, поимённо и с причиной. */
  failed: Array<{ check: string; reason: string }>;
}

export interface WatchdogResult {
  alerts: WatchdogAlert[];
  checked_at: string;
  duration_ms: number;
  /** Дошла ли собранная тревога до владельца. Пишется в agent_run_history. */
  delivery: WatchdogDelivery;
  /** Сколько проверок отработало и какие отказали. Пишется туда же. */
  checks: WatchdogChecks;
}

/**
 * Отправка тревоги — общая для платформы (`lib/notifications/tg-send.ts`).
 *
 * Правило «читать ответ, а не отправлять вслепую» выведено здесь 30.08, но
 * жило только здесь: евалы Кузьмича и сканер противоречий слали вслепую и
 * записывали решение тревожить как факт доставки (находка аудита 08.09).
 * Реализация вынесена, чтобы правило было одно (§12).
 */
async function tgSend(text: string): Promise<TgSendOutcome> {
  return tgSendShared('watchdog', text);
}

/** Сколько операторов тревога о брони без ответа называет поимённо; остальные — числом. */
export const UNCONFIRMED_NAMED_MAX = 10;

function bookingsWord(n: number): string {
  const d = n % 10;
  const dd = n % 100;
  if (d === 1 && dd !== 11) return 'бронь';
  if (d >= 2 && d <= 4 && (dd < 12 || dd > 14)) return 'брони';
  return 'броней';
}

/**
 * Брони тура без ответа дольше срока (#3960): владельцу — кто именно молчит и
 * сколько у него таких броней, а не общее число. Срок — тот же, что называет
 * справка оператора (lib/bookings/answer-ladder).
 */
async function checkUnconfirmedBookings(): Promise<CheckResult> {
  try {
    const { rows } = await pool.query<{ operator_id: string | null; partner_name: string | null; count: string; oldest_hours: string }>(`
      SELECT
        ot.operator_id::text    AS operator_id,
        COALESCE(p.company_name, p.name) AS partner_name,
        COUNT(*)::text          AS count,
        MAX(EXTRACT(EPOCH FROM (NOW() - ob.created_at))/3600)::text AS oldest_hours
      FROM operator_bookings ob
      LEFT JOIN operator_tours ot ON ot.id = ob.operator_tour_id
      LEFT JOIN partners p ON p.id = ot.operator_id
      WHERE ob.booking_status = 'new'
        AND ob.created_at < NOW() - ($1::int * INTERVAL '1 hour')
        AND ob.deleted_at IS NULL
      GROUP BY ot.operator_id, p.company_name, p.name
      ORDER BY COUNT(*) DESC, MIN(ob.created_at)
    `, [BOOKING_ANSWER_DEADLINE_HOURS]);
    const count = rows.reduce((sum, r) => sum + (parseInt(r.count, 10) || 0), 0);
    if (count === 0) return null;
    const hours = Math.round(Math.max(...rows.map((r) => parseFloat(r.oldest_hours) || BOOKING_ANSWER_DEADLINE_HOURS)));
    const named = rows.slice(0, UNCONFIRMED_NAMED_MAX)
      .map((r) => `«${r.partner_name?.trim() || 'оператор не записан'}» — ${r.count}`);
    const rest = rows.length - named.length;
    return {
      type: 'unconfirmed_booking',
      count,
      details:
        `${count} ${bookingsWord(count)} без ответа оператора дольше ${hoursGenitive(BOOKING_ANSWER_DEADLINE_HOURS)}: ` +
        `${named.join(', ')}${rest > 0 ? ` и ещё операторов: ${rest}` : ''}. Старейшая — ${hours} ч назад.`,
      // Часы в тексте растут каждый прогон: без своего ключа дебаунс не
      // срабатывал, и одна забытая бронь давала тревогу каждый час (23.11).
      // Повторяем раз в окно либо когда меняется, у кого и сколько броней.
      debounceOn: `unconfirmed_booking:${count}:${rows.map((r) => `${r.operator_id ?? '-'}=${r.count}`).join(',')}`,
    };
  } catch (err) {
    // §4.0: «не смог проверить» — не «всё хорошо». Сторож, чей запрос
    // упал, обязан оставить след, иначе поломка неотличима от тишины.
    console.error('[watchdog] checkUnconfirmedBookings:', err instanceof Error ? err.message : err);
    return checkFailure('checkUnconfirmedBookings', err);
  }
}

/**
 * Запросы мест, которые не довели до конца (миграция 1108, status='failed').
 *
 * Читатель для статуса, у которого иначе не было бы ни одного: туристу и
 * оператору в этих случаях сказано «мы разбираемся, администратор увидит
 * запрос», и это обещание держится ЗДЕСЬ. Без проверки оно было бы объявлением
 * без исполнителя (CLAUDE.md, правило 10.09).
 *
 * Причины (failure_kind) требуют разного:
 *   accounting — оператор сказал «есть», а учёт платформы видит дату закрытой
 *                или занятой: расхождение с календарём оператора;
 *   system     — сбой при заведении/подтверждении брони, бронь может висеть
 *                'new' у оператора;
 *   unfinished — ответ принят, исход не записан: узнать у оператора, что он
 *                ответил;
 *   delivery   — оператору не дошло сообщение с запросом.
 * Окно — сутки: дальше запрос уже не действует, а стоячая тревога хуже
 * отсутствующей. ПД туриста в тексте нет.
 */
async function checkFailedSeatRequests(): Promise<CheckResult> {
  try {
    const { rows } = await pool.query<{ count: string; kinds: string | null; ids: string | null }>(`
      SELECT COUNT(*)::text AS count,
             string_agg(DISTINCT failure_kind, ', ' ORDER BY failure_kind) AS kinds,
             string_agg(LEFT(id::text, 8), ', ' ORDER BY updated_at DESC) AS ids
        FROM tour_seat_requests
       WHERE status = 'failed' AND updated_at > NOW() - INTERVAL '24 hours'
    `);
    const count = parseInt(rows[0]?.count ?? '0', 10);
    if (count === 0) return null;
    const kinds = rows[0]?.kinds ?? 'причина не названа';
    return {
      type: 'seat_request_failed',
      count,
      details:
        `${count} запросов свободных мест не доведены до конца за сутки (причины: ${kinds}). ` +
        `Разобрать в таблице tour_seat_requests (failure_reason); туристу сказано «мы разбираемся». ` +
        `Номера: ${rows[0]?.ids ?? '—'}.`,
      // Состав нарушения, а не возраст: новый упавший запрос — новое сообщение.
      debounceOn: `seat_request_failed:${rows[0]?.ids ?? ''}`,
    };
  } catch (err) {
    console.error('[watchdog] checkFailedSeatRequests:', err instanceof Error ? err.message : err);
    return checkFailure('checkFailedSeatRequests', err);
  }
}

/**
 * Напоминание оператору — в тот канал, где он ЕСТЬ.
 *
 * Раньше напоминание умело только в Telegram, а основной канал операторов у
 * платформы — MAX (в него им и велят написать боту Кузьмича, чтобы завести
 * адрес). Оператор, у которого есть MAX и нет Telegram, не получал ничего и
 * при этом числился «не подключённым к боту».
 *
 * Возвращает канал доставки или null — вызывающему нужно знать, ушло ли,
 * а не только что мы попытались.
 */
async function notifyOperatorDirectly(
  to: NoticeTarget,
  partnerName: string,
  count: number,
  oldest: string,
  category: string | null,
): Promise<NoticeChannel | null> {
  const body = [
    `<b>Привет, ${escapeHtml(partnerName)}!</b>`,
    '',
    `У тебя ${count} ${count === 1 ? 'бронирование ожидает' : 'бронирований ожидают'} ответа уже больше ${hoursGenitive(BOOKING_OPERATOR_NUDGE_HOURS)}.`,
    `Самое раннее — ${oldest}.`,
  ].join('\n');
  return sendPartnerNotice(
    to, body,
    // Гид со своими турами — в «Свои туры»: кабинет оператора его не пустит.
    { text: 'Мои бронирования', url: ownerBookingsListUrl(category) },
    `напоминание оператору «${partnerName}»`,
  );
}

/**
 * Оператор продаёт, но до него не дозвониться — и это видно ДО первой заявки.
 *
 * ── Почему понадобилась отдельная проверка ────────────────────────────────
 *
 * Недостижимость уже ловилась — но только внутри `checkOperatorNoResponse`,
 * то есть ПОСЛЕ того, как заявка сорок восемь часов пролежала без ответа.
 * Порядок выходил такой: турист оставил бронь, двое суток ждал, и лишь потом
 * платформа узнавала, что отправить её было некуда. Цена задержки — не
 * сообщение в логе, а человек, который за эти двое суток купил поездку у
 * кого-то другого.
 *
 * Условие при этом СТОЯЧЕЕ и проверяемое в любой момент: у партнёра есть
 * активные туры и нет ни одного канала. Заявка для этого не нужна.
 *
 * ── Почему сейчас ──────────────────────────────────────────────────────────
 *
 * Замер 11.09 (`GET /api/cron/operator-reach`, прогон маркера prod-check 51):
 * `operators_with_live_tours: 2, reachable: 0, unreachable: 2,
 * tours_behind_unreachable: 12, verdict: "gap"`. То есть недостижимы НЕ
 * отдельные операторы, а все до единого, и двенадцать живых туров продаются
 * так, что продавец о продаже не узнает. Перепись это знала — но её никто не
 * зовёт: она заведена ручной, и между «репозиторий может ответить» и
 * «репозиторий говорит» лежала ровно эта проверка.
 *
 * ── Чего проверка НЕ утверждает ───────────────────────────────────────────
 *
 * Что достижимый оператор ответит. Она про наличие адреса, а не про человека
 * на другом конце; молчание достижимого — предмет `checkOperatorNoResponse`,
 * и путать эти два состояния нельзя: первое чиним мы, второе — оператор.
 *
 * Не КРИТ: чинится не за минуту и не ночью — нужен живой контакт с
 * оператором. Значит идёт с дебаунсом в 12 часов, как прочие стоячие
 * условия, чтобы не приучать пролистывать Telegram.
 */
async function checkUnreachableOperators(): Promise<CheckResult> {
  try {
    const census = await partnerReachCensus();
    const unreachable = census.filter((r) => !r.has_telegram && !r.has_max);
    if (unreachable.length === 0) return null;

    const tours = unreachable.reduce((sum, r) => sum + r.live_tours, 0);
    // Имена — в тревогу: «двое операторов» не даёт начать действовать, а
    // имя даёт. Адресов здесь нет и быть не должно: перепись их не отдаёт.
    const named = unreachable
      .map((r) => `${r.name} (${r.live_tours})`)
      .join(', ');

    return {
      type: 'operator_unreachable',
      count: unreachable.length,
      details:
        `${unreachable.length} оператор(ов) с активными турами без единого канала `
        + `(ни MAX, ни Telegram): ${named}. За ними ${tours} тур(ов) — заявка по ним `
        + 'никуда не уедет. Это наша недоставка, а не молчание оператора; '
        + 'подробности: GET /api/cron/operator-reach.',
    };
  } catch (err) {
    console.error('[watchdog] checkUnreachableOperators:', err instanceof Error ? err.message : err);
    return checkFailure('checkUnreachableOperators', err);
  }
}

async function checkOperatorNoResponse(): Promise<CheckResult> {
  try {
    const { rows } = await pool.query<{
      operator_id: string;
      partner_slug: string | null;
      partner_name: string | null;
      partner_category: string | null;
      count: string;
      oldest: string;
    } & PartnerReachRow>(
      // `max_chat_id` спрашивается наравне с телеграмным (08.09, issue #1719).
      // Прежде достижимость мерялась ОДНИМ телеграмом, тогда как основной
      // канал операторов у платформы — MAX. Оператор с MAX и без Telegram
      // выходил «не подключённым к боту» и не получал напоминания вовсе.
      //
      // И телеграмных колонок ДВЕ: profile партнёра и аккаунт человека
      // (lib/partners/reach). Сторож читал первую и молчал про операторов, у
      // которых адрес во второй, — тех самых, до кого бронь из чата доезжала.
      `SELECT ot.operator_id::text,
              p.slug AS partner_slug,
              COALESCE(p.company_name, p.name) AS partner_name,
              p.category AS partner_category,
              p.telegram_chat_id,
              u_reach.telegram_id AS user_telegram_id,
              p.max_chat_id,
              COUNT(*)::text AS count,
              MIN(ob.created_at)::date::text AS oldest
       FROM operator_bookings ob
       JOIN operator_tours ot ON ot.id = ob.operator_tour_id
       LEFT JOIN partners p ON p.id = ot.operator_id
       LEFT JOIN users u_reach ON u_reach.id = p.user_id
       WHERE ob.booking_status = 'new'
         AND ob.created_at < NOW() - ($1::int * INTERVAL '1 hour')
         AND ob.deleted_at IS NULL
       GROUP BY ot.operator_id, p.slug, p.company_name, p.name, p.category,
                p.telegram_chat_id, u_reach.telegram_id, p.max_chat_id`,
      [BOOKING_OPERATOR_NUDGE_HOURS],
    );
    if (rows.length === 0) return null;

    const dateStr = new Date().toISOString().slice(0, 10);
    // Две разные беды с одинаковым видом в базе (issue #1719). Заявка по туру
    // оператора без единого адреса создаётся и НИКУДА НЕ УЕЗЖАЕТ — а через 48
    // часов эта проверка записывала оператору «не ответил на бронирование».
    // Вина уезжала на него за нашу недоставку, и запись оставалась в Brain
    // паттерном ЕГО поведения: факт о нас, записанный как факт о нём.
    const unreachable = rows.filter(r => !reachFrom(r).reachable);
    const reachable = rows.filter(r => reachFrom(r).reachable);

    for (const row of reachable) {
      // Паттерн поведения пишется ТОЛЬКО тому, до кого заявка дошла.
      const slug = `patterns/operators/${row.partner_slug ?? row.operator_id}`;
      const entry = `${dateStr}: ${row.count} бронирований без ответа >48ч`;
      knowledgeBase.upsert({
        slug,
        type: 'pattern',
        title: `Паттерн оператора: ${row.partner_slug ?? row.operator_id}`,
        compiled_truth: entry,
        metadata: { last_checked: dateStr, pending_count: Number(row.count) },
        agent_id: 'watchdog',
      }).then(() => knowledgeBase.appendTimeline(slug, entry)).catch(() => {});

      const reach = reachFrom(row);
      const partnerName = row.partner_name;
      if (partnerName) {
        // Раз в сутки и не ночью (#3433 п. 6): прежде — при каждом прогоне.
        await nudgePartnerOncePerDay(row.operator_id, 'operator_booking', () => notifyOperatorDirectly(
          { maxChatId: reach.maxChatId, telegramChatId: reach.telegramChatId },
          partnerName,
          parseInt(row.count, 10),
          row.oldest,
          row.partner_category,
        ));
      }
    }

    for (const row of unreachable) {
      // След остаётся — но НАШ, и назван нашими словами. Без него недоставка
      // была бы просто вычеркнута из отчёта, а это второй способ соврать.
      const name = row.partner_name ?? row.partner_slug ?? row.operator_id;
      console.error(
        `[watchdog] у оператора «${name}» нет ни MAX, ни Telegram — ${row.count} заявок (с ${row.oldest}) до него не дошли; это недоставка платформы, не молчание оператора`,
      );
    }

    const details = [
      reachable.length > 0
        ? `${reachable.length} оператор(ов) не ответили на бронирование > 48ч.`
        : null,
      unreachable.length > 0
        ? `${unreachable.length} оператор(ов) без MAX и Telegram — их заявки до них НЕ ДОШЛИ, это наша недоставка (подробности: GET /api/cron/operator-reach).`
        : null,
    ].filter(Boolean).join(' ');

    return {
      type: 'operator_no_response',
      count: rows.length,
      details,
    };
  } catch (err) {
    // §4.0: «не смог проверить» — не «всё хорошо». Сторож, чей запрос
    // упал, обязан оставить след, иначе поломка неотличима от тишины.
    console.error('[watchdog] checkOperatorNoResponse:', err instanceof Error ? err.message : err);
    return checkFailure('checkOperatorNoResponse', err);
  }
}

/** Владельцу жилья — в MAX или Telegram, где он есть (lib/partners/notice). Без ПД гостя. */
async function notifyStayOwnerDirectly(
  to: NoticeTarget,
  ownerName: string,
  count: number,
  oldest: string,
): Promise<NoticeChannel | null> {
  const body = [
    `<b>Привет, ${escapeHtml(ownerName)}!</b>`,
    '',
    `У тебя ${count} ${count === 1 ? 'бронь жилья ожидает' : 'броней жилья ожидают'} подтверждения уже больше 24 часов.`,
    `Самая ранняя — ${oldest}. Подтверди или отклони.`,
  ].join('\n');
  return sendPartnerNotice(
    to, body,
    { text: 'Брони жилья', url: `${getPublicBaseUrl()}/hub/stay/bookings` },
    `напоминание владельцу жилья «${ownerName}»`,
  );
}

async function checkUnconfirmedStayBookings(): Promise<CheckResult> {
  try {
    const { rows } = await pool.query<{
      partner_id: string | null;
      owner_name: string | null;
      count: string;
      oldest: string;
    } & PartnerReachRow>(
      `SELECT a.partner_id::text,
              COALESCE(p.company_name, p.name) AS owner_name,
              p.telegram_chat_id,
              u_reach.telegram_id AS user_telegram_id,
              p.max_chat_id,
              COUNT(*)::text AS count,
              MIN(b.created_at)::date::text AS oldest
       FROM accommodation_bookings b
       JOIN accommodations a ON a.id = b.accommodation_id
       LEFT JOIN partners p ON p.id = a.partner_id
       LEFT JOIN users u_reach ON u_reach.id = p.user_id
       WHERE b.status = 'pending'
         AND b.created_at < NOW() - INTERVAL '24 hours'
       GROUP BY a.partner_id, p.company_name, p.name,
                p.telegram_chat_id, u_reach.telegram_id, p.max_chat_id`,
    );
    if (rows.length === 0) return null;

    let total = 0;
    const nudges: NudgeOutcome[] = [];
    for (const row of rows) {
      total += parseInt(row.count, 10) || 0;
      const reach = reachFrom(row);
      const ownerName = row.owner_name;
      if (reach.reachable && ownerName) {
        const nudge = await nudgePartnerOncePerDay(row.partner_id, 'stay_booking',
          () => notifyStayOwnerDirectly(reach, ownerName, parseInt(row.count, 10), row.oldest));
        nudges.push(nudge);
      }
    }

    return {
      type: 'unconfirmed_stay_booking',
      count: total,
      details: `${total} бронь(и) жилья без подтверждения > 24ч у ${rows.length} владельц(ев).${nudgeSummary(nudges)}`,
      // Исход напоминаний меняется от прогона к прогону («уведомлено» →
      // «уже напоминали сегодня»); дебаунс тревоги владельцу — по самому
      // условию, иначе он вышел бы чаще прежнего.
      debounceOn: `${total} бронь(и) жилья без подтверждения > 24ч у ${rows.length} владельц(ев).`,
    };
  } catch (err) {
    // §4.0: «не смог проверить» — не «всё хорошо». Сторож, чей запрос
    // упал, обязан оставить след, иначе поломка неотличима от тишины.
    console.error('[watchdog] checkUnconfirmedStayBookings:', err instanceof Error ? err.message : err);
    return checkFailure('checkUnconfirmedStayBookings', err);
  }
}

/** Прокату — в MAX или Telegram, где он есть (lib/partners/notice). Без ПД арендатора. */
async function notifyGearPartnerDirectly(
  to: NoticeTarget,
  partnerName: string,
  count: number,
  oldest: string,
): Promise<NoticeChannel | null> {
  const body = [
    `<b>Привет, ${escapeHtml(partnerName)}!</b>`,
    '',
    `${count} заявк(и) на аренду снаряжения ждут подтверждения уже больше суток (самая ранняя — ${oldest}). Подтверди или отклони.`,
  ].join('\n');
  return sendPartnerNotice(
    to, body,
    { text: 'Аренды', url: `${getPublicBaseUrl()}/hub/gear/rentals` },
    `напоминание прокату «${partnerName}»`,
  );
}

async function checkPendingGearRentals(): Promise<CheckResult> {
  try {
    // Симметрия с турами и жильём: заявка на аренду снаряжения без реакции
    // проката > 24ч. До этого gear был слепым пятном сторожа — заявка могла
    // висеть в pending неделями, и никто об этом не узнавал.
    const { rows } = await pool.query<{
      partner_id: string | null;
      partner_name: string | null;
      count: string;
      oldest: string;
    } & PartnerReachRow>(
      `SELECT p.id::text AS partner_id,
              COALESCE(p.company_name, p.name) AS partner_name,
              p.telegram_chat_id,
              u_reach.telegram_id AS user_telegram_id,
              p.max_chat_id,
              COUNT(*)::text AS count,
              MIN(gr.created_at)::date::text AS oldest
       FROM gear_rentals gr
       JOIN gear_items gi ON gi.id = gr.gear_id
       LEFT JOIN partners p ON p.id = gi.partner_id
       LEFT JOIN users u_reach ON u_reach.id = p.user_id
       WHERE gr.status = 'pending'
         AND gr.created_at < NOW() - INTERVAL '24 hours'
       GROUP BY p.id, p.company_name, p.name, p.telegram_chat_id, u_reach.telegram_id, p.max_chat_id`,
    );
    if (rows.length === 0) return null;

    let total = 0;
    const nudges: NudgeOutcome[] = [];
    for (const row of rows) {
      total += parseInt(row.count, 10) || 0;
      const reach = reachFrom(row);
      const partnerName = row.partner_name;
      if (reach.reachable && partnerName) {
        const nudge = await nudgePartnerOncePerDay(row.partner_id, 'gear_rental',
          () => notifyGearPartnerDirectly(reach, partnerName, parseInt(row.count, 10), row.oldest));
        nudges.push(nudge);
      }
    }

    return {
      type: 'pending_gear_rental',
      count: total,
      details: `${total} заявк(и) на аренду снаряжения без подтверждения > 24ч у ${rows.length} прокат(ов).${nudgeSummary(nudges)}`,
      // Исход напоминаний меняется от прогона к прогону («уведомлено» →
      // «уже напоминали сегодня»); дебаунс тревоги владельцу — по самому
      // условию, иначе он вышел бы чаще прежнего.
      debounceOn: `${total} заявк(и) на аренду снаряжения без подтверждения > 24ч у ${rows.length} прокат(ов).`,
    };
  } catch (err) {
    // §4.0: «не смог проверить» — не «всё хорошо». Сторож, чей запрос
    // упал, обязан оставить след, иначе поломка неотличима от тишины.
    console.error('[watchdog] checkPendingGearRentals:', err instanceof Error ? err.message : err);
    return checkFailure('checkPendingGearRentals', err);
  }
}

/**
 * Опасные алерты созданы, но пуш не ушёл.
 *
 * Найдено на живом проде 28.07: в ответе safety-ingest годами висело
 * «VAPID keys not configured — push skipped» — цунами-предупреждения,
 * пожары и дорожные ограничения НЕ доставлялись, и об этом никто не знал:
 * dispatchPushAlerts возвращает ошибку в тело ответа крона, а тело никто
 * не читает. Классическая молчаливая деградация safety-функции.
 *
 * Проверка ловит ЛЮБУЮ причину недоставки (нет VAPID, нет подписок, отказ
 * сервиса) — она смотрит на факт: алерт, подлежащий рассылке, старше
 * 30 минут (шесть пропущенных прогонов пятиминутного крона) и до сих пор
 * без push_sent_at.
 */
async function checkUndeliveredSafetyPush(): Promise<CheckResult> {
  try {
    const { rows } = await pool.query<{ count: string; oldest_title: string | null }>(
      `SELECT COUNT(*)::text AS count,
              (ARRAY_AGG(title ORDER BY created_at ASC))[1] AS oldest_title
         FROM external_alerts
        -- Критерий обязан совпадать с dispatchPushAlerts (safety-ingest) —
        -- иначе сторож бьёт тревогу о том, что крон и не пытался слать (или
        -- наоборот, молчит о реальной недоставке). road_closure убран из
        -- обоих мест разом 06.09 (решение владельца, отменяет #836).
        WHERE (severity >= 2 OR alert_type = 'tsunami_warning')
          AND push_sent_at IS NULL
          -- Заглушённый дубль (миграция 957) — решение, а не недоставка:
          -- диспетчер исключает такие строки из выборки, и сторож обязан
          -- спрашивать то же. Без этой строки тревога о заглушённом дубле не
          -- гасла до истечения алерта — КРИТ «туристы не предупреждены» о том,
          -- о чём турист уже был предупреждён первым звонком (29.09).
          AND push_suppressed_at IS NULL
          AND created_at < ${UTC_WALL_NOW_SQL} - INTERVAL '30 minutes'
          AND created_at > ${UTC_WALL_NOW_SQL} - INTERVAL '7 days'
          -- Истёкший недоставленный алерт уже не починить: диспетчер ретраит
          -- только пока expires_at > NOW() (та же граница, 31.07). Кричать о
          -- неисправимом ещё 7 суток — глушить сторож; пока алерт был жив,
          -- сторож бил каждые 30 минут — этого сигнала достаточно.
          AND expires_at > ${UTC_WALL_NOW_SQL}`,
    );
    const count = parseInt(rows[0]?.count ?? '0', 10);
    if (count === 0) return null;

    // Точный диагноз причины недоставки, а не общее «проверь VAPID и подписки»
    // (из-за него 02.08 ключи чинили полночи, а дыра была в нуле подписчиков).
    // Три разных состояния — три разных действия:
    const vapidSet = !!process.env.NEXT_PUBLIC_VAPID_KEY && !!process.env.VAPID_PRIVATE_KEY;
    // Три состояния, а не два: число, измеренный ноль и «не смог посчитать».
    //
    // До 30.08 `subs` инициализировался нулём, а пустой catch его не трогал —
    // значит отказ запроса становился ИЗМЕРЕННЫМ нулём. Дальше ветка «канал
    // пуст» ниже объявляла фактом «подписчиков 0, доставлять некому» И
    // понижала КРИТ о непредупреждённых туристах до предупреждения. То есть
    // выдуманное число гасило тревогу в контуре безопасности — дословный
    // случай из §4.0 («обязательное число — выдумывается»).
    //
    // null значит «не знаю»: ветка пустого канала на нём не срабатывает,
    // критичность сохраняется, причина называется неустановленной.
    let subs: number | null = null;
    try {
      const s = await pool.query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM push_subscriptions`);
      subs = parseInt(s.rows[0]?.n ?? '0', 10);
    } catch (err) {
      // Ловить можно, молчать нельзя (§4.0).
      console.error('[watchdog] push_subscriptions count:', err instanceof Error ? err.message : err);
    }

    // ── Пустой канал — не поломка доставки ─────────────────────────────────
    //
    // Здесь алерт был КРИТом безусловно, с текстом «Туристы не предупреждены».
    // При нуле подписчиков он не может позеленеть НИКОГДА: любая запись с
    // severity ≥ 2 держит его до своего истечения, то есть до семи суток, и
    // никакая работа его не гасит. Монитор, который нельзя погасить работой,
    // приучает себя пролистывать — а он же носит настоящие криты (SOS,
    // мёртвый сейсмо-приём).
    //
    // Ноль подписчиков — это ОДИН стоячий факт о воронке, а не N критов о
    // недоставке. Отсутствие получателей приняло вид отказа доставки: тот же
    // класс подмены, что и весь сегодняшний день.
    //
    // КРИТ остаётся там, где он означает действие: подписчики есть, а
    // доставка не проходит. Это чинится. Нет ключей — тоже чинится (задать
    // переменные), и канал закрыт целиком, поэтому тоже КРИТ.
    //
    // Решение владельца 05.09: пока подписчиков нет, алерта нет ВОВСЕ. Он
    // приходил каждые полчаса с 23.08 и не гас ничем, кроме появления
    // первого подписчика, а это не действие дежурного. Факт не глушится —
    // он уходит в лог, и вернётся алертом сам, как только подписчик появится,
    // а доставка нет: ветка ниже на subs > 0 не тронута.
    if (vapidSet && subs === 0) {
      console.info(
        `[watchdog] Push-канал пуст: подписчиков 0, ${count} предупрежд(ений) доставлять некому — ` +
        `алерт не поднимается (решение владельца 05.09), нужны подписки туристов (кнопка на /safety)`,
      );
      return null;
    }

    const cause = !vapidSet
      ? 'VAPID-ключи не заданы на Timeweb (NEXT_PUBLIC_VAPID_KEY + VAPID_PRIVATE_KEY, нужен передеплой).'
      : subs === null
        // Причина НЕ установлена — и так и сказано. Прежний текст назвал бы
        // здесь «подписок 0», хотя ноль был не измерен, а не получен.
        ? 'VAPID ок, но число подписок посчитать не удалось — причина недоставки не установлена (запрос к push_subscriptions упал, см. лог).'
        : `VAPID ок, подписок ${subs}, но доставка не проходит — проверь endpoint/лимиты push-сервиса.`;

    return {
      type: 'push_undelivered',
      count,
      critical: true,
      details:
        `${count} опасн(ых) алерт(ов) без доставки push > 30 мин ` +
        `(самый ранний: ${(rows[0]?.oldest_title ?? '').slice(0, 80)}). ` +
        `Туристы не предупреждены. ${cause}`,
    };
  } catch (err) {
    // §4.0: «не смог проверить» — не «всё хорошо». Сторож, чей запрос
    // упал, обязан оставить след, иначе поломка неотличима от тишины.
    console.error('[watchdog] checkUndeliveredSafetyPush:', err instanceof Error ? err.message : err);
    return checkFailure('checkUndeliveredSafetyPush', err);
  }
}

async function checkPendingTransferBookings(): Promise<CheckResult> {
  try {
    // Замыкает симметрию сторожа: туры, жильё и снаряжение уже под
    // >24ч-проверкой, места в трансферах оставались слепым пятном.
    //
    // ── Перенацелено 01.09 на схему 926 ──────────────────────────────────
    //
    // Прежний запрос шёл в `transfer_bookings` и `operators`, которых на проде
    // НЕТ (перепись реестра схемы, прогон 2, канарейка видна). Он не «иногда
    // не находил» — он падал с 42P01 на каждом прогоне, и Watchdog честно
    // краснел «НЕ ПРОВЕРЕНО: checkPendingTransferBookings». Проверка стерегла
    // настоящую заботу, поэтому её перенесли, а не удалили.
    //
    // Заодно исчез повод для прежнего трюка: перевозчик теперь партнёр, и
    // telegram_chat_id берётся у него напрямую. Сопоставление по email через
    // LATERAL было нужно лишь потому, что `operators` жила отдельно от
    // `partners`; сущности больше нет — нет и склейки по совпадению почты.
    const { rows } = await pool.query<{
      partner_id: string;
      operator_name: string | null;
      count: string;
      oldest: string;
    } & PartnerReachRow>(
      `SELECT p.id::text AS partner_id,
              p.name AS operator_name,
              p.telegram_chat_id,
              u_reach.telegram_id AS user_telegram_id,
              p.max_chat_id,
              COUNT(*)::text AS count,
              MIN(sb.created_at)::date::text AS oldest
       FROM transfer_seat_bookings sb
       JOIN transfer_trips t ON t.id = sb.trip_id
       JOIN transfer_fleet_vehicles v ON v.id = t.vehicle_id
       JOIN partners p ON p.id = v.partner_id
       LEFT JOIN users u_reach ON u_reach.id = p.user_id
       WHERE sb.status = 'requested'
         AND sb.created_at < NOW() - INTERVAL '24 hours'
       GROUP BY p.id, p.name, p.telegram_chat_id, u_reach.telegram_id, p.max_chat_id`,
    );
    if (rows.length === 0) return null;

    let total = 0;
    const nudges: NudgeOutcome[] = [];
    for (const row of rows) {
      total += parseInt(row.count, 10) || 0;
      const reach = reachFrom(row);
      const operatorName = row.operator_name;
      if (reach.reachable && operatorName) {
        const nudge = await nudgePartnerOncePerDay(row.partner_id, 'transfer_seat',
          () => notifyTransferOperatorDirectly(reach, operatorName, parseInt(row.count, 10), row.oldest));
        nudges.push(nudge);
      }
    }

    return {
      type: 'pending_transfer_booking',
      count: total,
      details: `${total} запрос(ов) мест в трансфере без ответа > 24ч у ${rows.length} перевозчик(ов).${nudgeSummary(nudges)}`,
      // Исход напоминаний меняется от прогона к прогону («уведомлено» →
      // «уже напоминали сегодня»); дебаунс тревоги владельцу — по самому
      // условию, иначе он вышел бы чаще прежнего.
      debounceOn: `${total} запрос(ов) мест в трансфере без ответа > 24ч у ${rows.length} перевозчик(ов).`,
    };
  } catch (err) {
    // §4.0: «не смог проверить» — не «всё хорошо». Сторож, чей запрос
    // упал, обязан оставить след, иначе поломка неотличима от тишины.
    console.error('[watchdog] checkPendingTransferBookings:', err instanceof Error ? err.message : err);
    return checkFailure('checkPendingTransferBookings', err);
  }
}

/**
 * Перевозчику — в MAX или Telegram, где он есть (lib/partners/notice). Без ПД
 * пассажиров. Кабинет перевозчика на схеме 926 построен (/hub/carrier) — до
 * 09.10 ссылка вела в общий /hub, потому что его ещё не было.
 */
async function notifyTransferOperatorDirectly(
  to: NoticeTarget,
  operatorName: string,
  count: number,
  oldest: string,
): Promise<NoticeChannel | null> {
  const body = [
    `<b>Привет, ${escapeHtml(operatorName)}!</b>`,
    '',
    `${count} запрос(ов) мест в трансфере ждут ответа уже больше суток (самый ранний — ${oldest}).`,
  ].join('\n');
  return sendPartnerNotice(
    to, body,
    { text: 'Кабинет перевозчика', url: `${getPublicBaseUrl()}/hub/carrier` },
    `напоминание перевозчику «${operatorName}»`,
  );
}

/**
 * Всплеск регистраций операторов: сегодня втрое выше медианы за две недели.
 *
 * Резкий наплыв «операторов» — не рост, а типичный след накрутки или чужого
 * скрипта. Движок (`detectRegistrationSpike`) был написан, подписан «used by
 * health cron» и не вызывался ниоткуда — то есть сигнал считался и терялся.
 *
 * Молчим при исходе `unknown` (истории нет — сравнивать не с чем): это не
 * «спокойно», а «судить рано», и поднимать по нему тревогу значит приучить
 * пролистывать её.
 */
async function checkOperatorRegistrationSpike(): Promise<CheckResult> {
  try {
    const spike = await detectRegistrationSpike();
    if (spike.verdict !== 'spike') return null;
    return {
      type: 'operator_registration_spike',
      count: spike.today,
      details:
        `Регистраций операторов сегодня: ${spike.today} при обычных ` +
        `${spike.baseline_median} в день (медиана за 14 дней). Проверить, не накрутка ли.`,
    };
  } catch (err) {
    // Отказ проверки не выдаём за отсутствие всплеска: §4.0 — «не смог» это
    // третий исход, и он обязан попасть хотя бы в лог.
    console.error('[watchdog] checkOperatorRegistrationSpike:', err instanceof Error ? err.message : err);
    return checkFailure('checkOperatorRegistrationSpike', err);
  }
}

/**
 * Платежи, которые пора было отпустить оператору, но они всё ещё удержаны.
 *
 * `/api/cron/payouts` переводит `tour_payments` из HELD в RELEASED, когда
 * наступил `release_after` (конец тура + 36 ч). Шапка роута обещает запуск
 * «каждый час» — но запускает его не GitHub Actions, а внешний планировщик,
 * которого из репозитория не видно (перепись достижимости 22.08,
 * `lib/agents/cron-schedulers.ts`). Проверить чужую панель нельзя; проверить
 * СЛЕД можно, и он однозначен: если джоба идёт, HELD с наступившим сроком
 * живёт максимум час.
 *
 * Порог — 6 часов: шесть пропущенных запусков подряд, случайной задержкой уже
 * не объясняются. Тревога говорит и о деньгах, и о причине: молчащий крон.
 *
 * ОТМЕНЁННЫЕ БРОНИ СЮДА НЕ ВХОДЯТ (11.09, #1813). С этого дня релиз намеренно
 * НЕ выплачивает платёж отменённой брони — значит такой платёж останется в
 * HELD навсегда и звенел бы здесь вечно, утопив настоящий сигнал о молчащем
 * кроне в собственном шуме. Но «убрать из этой тревоги» не значит «спрятать»:
 * у них своя тревога ниже — `checkHeldForCancelled`. Деньги туриста лежат у
 * нас, и это отдельный факт с отдельным именем, а не разница двух чисел.
 */
async function checkStuckPayouts(): Promise<CheckResult> {
  try {
    const { rows } = await pool.query<{ count: string; total: string | null; oldest_hours: string | null }>(`
      SELECT COUNT(*)::text                                              AS count,
             COALESCE(SUM(net_amount), 0)::text                          AS total,
             MAX(EXTRACT(EPOCH FROM (NOW() - release_after)) / 3600)::text AS oldest_hours
      FROM tour_payments tp
      WHERE tp.status = 'HELD'
        AND tp.release_after IS NOT NULL
        AND tp.release_after < NOW() - INTERVAL '6 hours'
        AND ${notCancelledBookingSql('tp', 1)}
    `, [CANCELLED_STATUS_PARAM]);
    const count = parseInt(rows[0]?.count ?? '0', 10);
    if (count === 0) return null;

    const total = Math.round(parseFloat(rows[0]?.total ?? '0'));
    const oldest = Math.round(parseFloat(rows[0]?.oldest_hours ?? '0'));
    return {
      type: 'payout_release_stuck',
      count,
      critical: true,
      details:
        `${count} платежей на ${total} руб. удерживаются после срока релиза ` +
        `(самый старый — ${oldest} ч). Похоже, /api/cron/payouts не запускается: ` +
        `его планировщик внешний и из репозитория не виден.`,
    };
  } catch (err) {
    // «Не смог проверить» — не «всё хорошо» (§4.0). Деньги оператора: молчать
    // об отказе проверки здесь дороже всего.
    console.error('[watchdog] checkStuckPayouts:', err instanceof Error ? err.message : err);
    return checkFailure('checkStuckPayouts', err);
  }
}

/**
 * Деньги туриста за ОТМЕНЁННУЮ бронь лежат у нас и ждут ДЕЙСТВИЯ человека.
 *
 * С 11.09 релиз таких платежей не делает (#1813): платить оператору за тур,
 * которого не было, нельзя. Но и молчать о них нельзя — это ровно тот случай,
 * когда «мы ничего не делаем» выглядит как «всё в порядке».
 *
 * Решение владельца 11.09: возврат — 100%, без исключений по срокам.
 * Технический возврат через платёжный API не подключён (отдельное решение),
 * поэтому деньги переводит администратор вручную и отмечает через
 * `POST /api/admin/finance/refunds` (UI — вкладка «Выплаты», секция «Ждут
 * возврата»). Эта тревога перестаёт звенеть о конкретном платеже, когда
 * отметка сделана — не раньше, потому что до неё возврата не было НИГДЕ,
 * кроме как в намерении.
 *
 * ОТСЧЁТ ИДЁТ ОТ ОТМЕНЫ, А НЕ ОТ СРОКА РЕЛИЗА, и это не мелочь. Первая
 * редакция этой проверки считала от `release_after` — то есть от конца тура
 * плюс 36 часов. Турист, отменивший бронь за два месяца до поездки, ждал бы
 * упоминания о своих деньгах эти два месяца: платёж не «застревает» по
 * календарю релиза, он становится чужим в момент отмены. Проверка, которая
 * почти никогда не срабатывает вовремя, — это молчание с видом наблюдения.
 *
 * Порог 48 часов от `cancelled_at`: человеку нужно время разобрать отмену, но
 * не двое суток тишины. Брони без `cancelled_at` (статус поставлен мимо
 * штатного пути) считаются от `updated_at` — иначе они выпали бы из счёта
 * совсем, а «не знаю когда» не значит «не считать».
 */
async function checkHeldForCancelled(): Promise<CheckResult> {
  try {
    const { rows } = await pool.query<{ count: string; total: string | null; oldest_hours: string | null }>(`
      SELECT COUNT(*)::text                        AS count,
             COALESCE(SUM(tp.retail_amount), 0)::text AS total,
             MAX(EXTRACT(EPOCH FROM (NOW() - COALESCE(ob.cancelled_at, ob.updated_at))) / 3600)::text AS oldest_hours
      FROM tour_payments tp
      JOIN operator_bookings ob ON ob.id = tp.booking_id
      WHERE tp.status = 'HELD'
        AND ob.booking_status = ANY($1::text[])
        AND COALESCE(ob.cancelled_at, ob.updated_at) < NOW() - INTERVAL '48 hours'
    `, [CANCELLED_STATUS_PARAM]);
    const count = parseInt(rows[0]?.count ?? '0', 10);
    if (count === 0) return null;

    const total = Math.round(parseFloat(rows[0]?.total ?? '0'));
    const oldest = Math.round(parseFloat(rows[0]?.oldest_hours ?? '0'));
    return {
      type: 'payment_held_for_cancelled_booking',
      count,
      critical: true,
      details:
        `${count} платежей на ${total} руб. за ОТМЕНЁННЫЕ брони удерживаются платформой ` +
        `(самая старая отмена — ${oldest} ч назад). Оператору они не уйдут; туристу положено ` +
        `100% (решение владельца 11.09) — отметьте возврат вручную: /hub/admin/finance, вкладка «Выплаты».`,
    };
  } catch (err) {
    // «Не смог проверить» — не «всё хорошо» (§4.0). Здесь это чужие деньги.
    console.error('[watchdog] checkHeldForCancelled:', err instanceof Error ? err.message : err);
    return checkFailure('checkHeldForCancelled', err);
  }
}

async function checkUnprocessedLeads(): Promise<CheckResult> {
  try {
    // «Человек не отреагировал» — не только `new`: конвейер ИИ переводит лид
    // в `ai_qualified` почти сразу, и прежний фильтр по одному `new` не видел
    // таких лидов вовсе. Набор — UNATTENDED_LEAD_STATUSES.
    // Псевдолиды чата виджета (первое сообщение без телефона и согласия,
    // записанные до 15.10) заявками не были: ответить на них нечем, и тревога
    // о них — шум (lib/leads/widget-chat-pseudo, аудит 15.10, WID-safety).
    // Ответ партнёра клиенту в переписке по заявке (1350) — реакция, даже
    // если статус ещё не переведён: так же считают «Входящие» (lib/crm/inbox-sql).
    const { rows } = await pool.query<{ count: string }>(`
      SELECT COUNT(*)::text AS count
      FROM leads
      WHERE status = ANY($1::text[])
        AND created_at < NOW() - INTERVAL '2 hours'
        AND NOT ${WIDGET_CHAT_PSEUDO_LEAD_SQL}
        AND NOT EXISTS (SELECT 1 FROM request_messages m WHERE m.lead_id = leads.id AND m.author = 'owner')
    `, [[...UNATTENDED_LEAD_STATUSES]]);
    const count = parseInt(rows[0]?.count ?? '0', 10);
    if (count === 0) return null;
    return {
      type: 'unprocessed_lead',
      count,
      details: `${count} лидов больше 2ч без реакции оператора (новые или разобранные ИИ, предложение не отправлено).`,
    };
  } catch (err) {
    // §4.0: «не смог проверить» — не «всё хорошо». Сторож, чей запрос
    // упал, обязан оставить след, иначе поломка неотличима от тишины.
    console.error('[watchdog] checkUnprocessedLeads:', err instanceof Error ? err.message : err);
    return checkFailure('checkUnprocessedLeads', err);
  }
}

/**
 * Сигналы, снятые с тревоги по суткам молчания.
 *
 * `/api/cron/sos-events-bridge` через 24 часа без ответа переводит SOS в
 * закрытые. Само по себе это правильно: звонить 112 по вчерашнему сигналу
 * без координат нечего. Неправильно было ДРУГОЕ — исход записывался словом
 * «resolved», то есть «с человеком всё в порядке», хотя означал обратное:
 * никто не пришёл, и что стало с человеком, неизвестно. Самый громкий из
 * возможных отказов записывался как успех и переставал быть виден.
 *
 * Миграция 928 развела эти состояния (`outcome = 'unknown_no_response'`), а
 * эта проверка делает состояние слышимым. Окно — час, а не «все за всё
 * время»: Watchdog бежит каждые полчаса, и вечный долг в сводке читается
 * ровно так же, как отсутствие тревоги. Событие объявляется один-два раза,
 * дальше молчит — но в базе остаётся навсегда и находится переписью.
 */
async function checkAbandonedSOS(): Promise<CheckResult> {
  try {
    const { rows } = await pool.query<{ n: string; ids: string }>(`
      SELECT COUNT(*)::text AS n,
             STRING_AGG(id::text, ', ' ORDER BY created_at) AS ids
      FROM sos_events
      WHERE outcome = 'unknown_no_response'
        AND outcome_at > NOW() - INTERVAL '60 minutes'
    `);
    const count = parseInt(rows[0]?.n ?? '0', 10);
    if (count === 0) return null;
    return {
      type: 'sos_abandoned',
      count,
      details: `${count} SOS сняты с тревоги по 24 часам молчания. Это НЕ «разрешено»: `
        + `никто не ответил, исход неизвестен. Сигналы: ${rows[0]?.ids ?? '—'}.`,
    };
  } catch (err) {
    // Та же причина, что у checkIgnoredSOS: молчание проверки на слое
    // безопасности неотличимо от «нарушений нет» (§4.0).
    console.error('[watchdog] checkAbandonedSOS failed:', err);
    return checkFailure('checkAbandonedSOS', err);
  }
}

async function checkIgnoredSOS(): Promise<CheckResult> {
  try {
    // Единственный сторож SOS-таймаутов (EVO-3: Rescue-дубль убран). Порог 15 мин
    // вместо прежних 30: Watchdog бежит каждые 30 мин, при 15-мин пороге
    // непокрытый SOS ловится на следующем прогоне (~15-45 мин), а не 30-60.
    // Координаты старейшего и «112» — из бывшего Rescue, чтобы деталь не потерять.
    // Сигналы разделены по тому, что известно об ИСТОЧНИКЕ (миграция 928,
    // lib/safety/sos-origin.ts). 02.09 в канал пришёл SOS без имени, без
    // телефона, без координат и без типа, с IP дата-центра — и требовал
    // звонить 112 каждые полчаса. Звонить было не о ком: ни человека, ни
    // места. Такие сигналы НЕ исчезают и ложной тревогой не объявляются —
    // они называются отдельной строкой, потому что «не знаю» не равно
    // «всё хорошо». Строки до миграции 928 (origin_class IS NULL) считаются
    // требующими эскалации: чего не измерили, то не смягчаем.
    const { rows } = await pool.query<{
      id: number; lat: number | null; lng: number | null;
      age_min: number; origin_class: string | null;
    }>(`
      SELECT id, lat, lng, origin_class,
             ROUND(EXTRACT(EPOCH FROM (NOW() - created_at)) / 60)::int AS age_min
      FROM sos_events
      WHERE ${SOS_ACTIVE_SQL}
        AND created_at < NOW() - INTERVAL '15 minutes'
      ORDER BY created_at ASC
    `);
    if (rows.length === 0) return null;

    const escalatable = rows.filter((r) => needsEscalation(r.origin_class as SosOriginClass | null));
    const unknownOrigin = rows.length - escalatable.length;

    if (escalatable.length === 0) {
      return {
        type: 'sos_unattributed',
        count: unknownOrigin,
        details: `${unknownOrigin} SOS с НЕУСТАНОВЛЕННЫМ источником висят >15 мин: ни авторизации, `
          + 'ни заголовков браузера, ни единого поля. Звонить 112 не о ком — ни человека, ни места. '
          + 'Разобрать и закрыть руками; молча не закрывать.',
      };
    }

    const oldest = escalatable[0];
    const coords = oldest.lat != null && oldest.lng != null
      ? `${oldest.lat}, ${oldest.lng}`
      : 'координаты не переданы';
    const tail = unknownOrigin > 0
      ? ` Ещё ${unknownOrigin} — с неустановленным источником, отдельно.`
      : '';
    return {
      type: 'sos_ignored',
      count: escalatable.length,
      details: `ВНИМАНИЕ: ${escalatable.length} активных SOS без реакции >15 мин. Старейший SOS #${oldest.id} — ${oldest.age_min} мин, координаты: ${coords}. Вызвать МЧС: 112.${tail}`,
    };
  } catch (err) {
    // SOS-чек не имеет права падать молча: сломанный запрос здесь уже прятал
    // мёртвый алерт месяцами (FROM sos_signals — таблицы не существует)
    console.error('[watchdog] checkIgnoredSOS failed:', err);
    return checkFailure('checkIgnoredSOS', err);
  }
}

/**
 * Самый свежий прогон ЛЮБОГО крона — свидетель того, что CRON_SECRET и
 * эндпоинт живы (секрет один на весь префикс `/api/cron/*`). Нужен, чтобы
 * советы про молчание не называли виноватым доказанно исправное — разбор в
 * lib/agents/cron-blame.ts.
 *
 * Отказ запроса возвращает null, и вердикт становится «не смог установить»:
 * §4.0 — непроверенное не равно исправному.
 */
async function readCronWitness(): Promise<CronWitness | null> {
  try {
    // Свидетелем годится не всякий агент: в историю пишут и прогоны, начатые
    // человеком из админки (admin-JWT, не CRON_SECRET). Отбор — по реестру.
    const eligible = witnessEligibleAgentIds(CRON_REGISTRY);
    if (eligible.length === 0) return null;
    const { rows } = await pool.query<{ agent_id: string; min_ago: string }>(`
      SELECT agent_id,
             EXTRACT(EPOCH FROM (NOW() - MAX(ended_at))) / 60 AS min_ago
        FROM agent_run_history
       WHERE ended_at IS NOT NULL AND agent_id = ANY($1)
       GROUP BY agent_id
       ORDER BY MAX(ended_at) DESC
       LIMIT 1
    `, [eligible]);
    const r = rows[0];
    if (!r) return null;
    return { agentId: r.agent_id, minutesAgo: Math.max(0, Math.round(Number(r.min_ago))) };
  } catch (err) {
    console.error('[watchdog] readCronWitness failed:', err instanceof Error ? err.message : err);
    return null;
  }
}

async function checkSeismicCronDead(): Promise<CheckResult> {
  // safety-ingest cron — самый критичный. Молчание >15 мин = система слепа к землетрясениям.
  try {
    const { rows } = await pool.query<{ last_seen: string | null }>(`
      SELECT MAX(ended_at)::text AS last_seen
      FROM agent_run_history
      WHERE agent_id = 'safety-ingest'
        AND ended_at > NOW() - INTERVAL '2 hours'
    `);
    const lastSeen = rows[0]?.last_seen;
    if (!lastSeen) {
      const blame = blameSilentCrons(await readCronWitness(), 120);
      return {
        type: 'seismic_cron_dead',
        count: 1,
        details: `КРИТИЧНО: Сейсмо-мониторинг не запускался >2ч. Система слепа к землетрясениям и цунами. ${describeBlame(blame)}`,
      };
    }
    const silenceMin = Math.round((Date.now() - new Date(lastSeen).getTime()) / 60000);
    if (silenceMin > 15) {
      // Причина берётся у СВИДЕТЕЛЯ, а не у часов. Прежде она выводилась из
      // числа минут («>2ч — проверь CRON_SECRET»), и 29.08 этот совет отправил
      // проверять секрет, которым в ту же минуту успешно ходили другие кроны,
      // и вкладку Actions, где все прогоны были зелёные. Разбор — cron-blame.ts.
      const blame = blameSilentCrons(await readCronWitness(), silenceMin);
      return {
        type: 'seismic_cron_dead',
        count: silenceMin,
        details: `КРИТИЧНО: Сейсмо-мониторинг молчит ${silenceMin} мин (норма ≤5 мин). ${describeBlame(blame)}`,
      };
    }
    return null;
  } catch (err) {
    // §4.0: «не смог проверить» — не «всё хорошо». Сторож, чей запрос
    // упал, обязан оставить след, иначе поломка неотличима от тишины.
    console.error('[watchdog] checkSeismicCronDead:', err instanceof Error ? err.message : err);
    return checkFailure('checkSeismicCronDead', err);
  }
}

/**
 * ── Задержка сейсмо-канала из Telegram ─────────────────────────────────────
 *
 * `checkSeismicCronDead` выше меряет ЛЮБОЙ прогон safety-ingest. А его каждые
 * пять минут удовлетворяет heartbeat из start.js — то есть сторож смотрит на
 * путь, который работает, и потому слеп к пути, который опаздывает.
 *
 * Пути два, и они очень разные. USGS и МЧС сервер тянет сам, вовремя. КБГС и
 * EQKam живут в Telegram, а `t.me` для хостинга гео-закрыт — их приносит
 * снаружи тот, кто там живёт. До 03.09 это был только GitHub Actions с
 * разрывами 102-740 мин; с 03.09 первичен воркер Cloudflare (каждые 5 минут,
 * infra/safety-relay), раннер — запасной. Про задержку мы узнали 14.08
 * СЛУЧАЙНО, разбирая другой сбой: измерения не было вовсе. Живость самого
 * реле меряет checkSeismicRelayAlive ниже — этой проверке с порогом в сутки
 * она не видна.
 *
 * Уровни выбраны по цене ошибки, а не по громкости. Задержку расписания
 * GitHub владелец починить не может — КРИТ на неё был бы красным, которое не
 * гаснет работой (этот урок уже стоил нам вечного push_undelivered). А вот
 * остановка воркфлоу чинится: секрет, отключённый workflow, сломанный шаг.
 *
 * ── Перекалибровка 02.09: порог стоял НИЖЕ нормальной работы ────────────────
 *
 * Владелец: «отключи тг канал сейсмики он мертвый». Замер 30 последних
 * прогонов `cron-safety-ingest` показал, что мёртв не канал, а порог:
 *
 *   запрошено расписанием   каждые 5 мин
 *   фактические интервалы   102 … 740 мин, медиана 256
 *
 * При таком разбросе прежний WARN в 90 минут срабатывал на КАЖДОЙ доставке —
 * даже самая быстрая (102 мин) его превышала. КРИТ в 360 минут срабатывал на
 * обычных промежутках (407, 740). То есть тревога сообщала не о поломке, а о
 * том, что расписание GitHub такое, какое есть.
 *
 * Сигнал, который горит при исправной работе, человек выключает — и вместе с
 * ним выключает настоящую поломку, когда она придёт. Поэтому:
 *
 *   WARN снят целиком: «немного опаздывает» в этом диапазоне не существует;
 *   КРИТ поднят выше наблюдаемого максимума с запасом — ниже суток это
 *   расписание, выше суток воркфлоу действительно встал, и ЭТО чинится.
 *
 * Данные при этом НЕ отключены: КБГС и EQKam — единственный источник местных
 * землетрясений, USGS отдаёт только сильные. Гасить их значило бы убрать
 * точки с радара, а не убрать ложную тревогу.
 */
/**
 * Снят 02.09: любое значение выше него было нормой (минимальный наблюдаемый
 * интервал доставки — 102 мин). Оставлен как ноль, чтобы ветка WARN не
 * воскресла случайной правкой числа.
 */
export const SEISMIC_WORKFLOW_WARN_MIN = 0;
/** Сутки: выше наблюдаемого максимума (740 мин) с запасом. */
export const SEISMIC_WORKFLOW_CRIT_MIN = 1440;

/**
 * @param ageMin     минут с последней доставки от воркфлоу; null — доставок нет
 * @param observedMin сколько минут мы вообще наблюдаем приём (по журналу)
 * @param blame      вердикт о виноватом (lib/agents/cron-blame.ts). Необязателен:
 *   без него КРИТ говорит только измеренное и никого не обвиняет. Появился
 *   29.08, когда текст «Это уже не задержка расписания» оказался ложью —
 *   доставка шла раз в 6.5 часов ИМЕННО из-за расписания, а порог в 360 минут
 *   стоял на посылке «столько задержка не длится», к тому дню устаревшей.
 */
export function seismicWorkflowDelayIssue(
  ageMin: number | null,
  observedMin: number,
  blame?: CronBlame,
): WatchdogAlert | null {
  if (ageMin === null) {
    // Ни одной доставки. Судить можно только если наблюдаем дольше, чем
    // разумно ждать первую: сразу после выката строк ещё нет, и алерт здесь
    // был бы ложной тревогой на пустом месте. Та же осторожность, что в
    // evaluateDeadSources (observedHours).
    if (observedMin <= SEISMIC_WORKFLOW_CRIT_MIN) return null;
    return {
      type: 'safety_cron_dead',
      count: Math.round(observedMin),
      critical: true,
      details:
        `Сейсмо-канал Telegram (КБГС, EQKam) не доставлялся НИ РАЗУ за ` +
        `${Math.round(observedMin)} мин наблюдения. Воркфлоу cron-safety-ingest ` +
        `не доходит до сервера. ${blame ? describeBlame(blame) : 'Проверь его прогоны.'} ` +
        `USGS и МЧС идут напрямую и не затронуты.`,
    };
  }
  if (ageMin > SEISMIC_WORKFLOW_CRIT_MIN) {
    // Прежде здесь стояло «Это уже не задержка расписания». Утверждение
    // опиралось на порог, а не на улику, и 29.08 оказалось ложным: доставка
    // шла раз в 6.5 часов именно из-за расписания GitHub. Теперь говорим
    // измеренное, а виноватого называет свидетель — или не называет никто.
    return {
      type: 'safety_cron_dead',
      count: Math.round(ageMin),
      critical: true,
      details:
        `Сейсмо-канал Telegram молчит ${Math.round(ageMin)} мин ` +
        `(порог ${SEISMIC_WORKFLOW_CRIT_MIN}), воркфлоу cron-safety-ingest. ` +
        `${blame ? describeBlame(blame) : 'Проверь его прогоны.'} USGS и МЧС идут напрямую.`,
    };
  }
  // Ветки WARN больше нет: при интервалах 102-740 мин «слегка опаздывает»
  // не бывает, и прежний порог в 90 мин делал тревогу постоянной. Молчание
  // здесь означает «идёт как обычно для этого расписания», а не «свежо».
  return null;
}

async function checkSeismicWorkflowDelay(): Promise<CheckResult> {
  try {
    const { rows } = await pool.query<{ last_post: string | null; first_any: string | null }>(`
      SELECT MAX(ended_at) FILTER (WHERE metadata->>'trigger' = 'workflow_post')::text AS last_post,
             MIN(ended_at)::text                                                        AS first_any
        FROM agent_run_history
       WHERE agent_id = 'safety-ingest'
         AND ended_at > NOW() - INTERVAL '7 days'
    `);
    const now = Date.now();
    const lastPost = rows[0]?.last_post ?? null;
    const firstAny = rows[0]?.first_any ?? null;
    if (!firstAny) return null; // приёма нет вовсе — это забота checkSeismicCronDead
    const observedMin = (now - new Date(firstAny).getTime()) / 60_000;
    const ageMin = lastPost === null ? null : (now - new Date(lastPost).getTime()) / 60_000;
    return seismicWorkflowDelayIssue(ageMin, observedMin, blameSilentCrons(await readCronWitness(), observedMin));
  } catch (err) {
    // §4.0: «не смог проверить» — не «всё хорошо». Сторож, чей запрос
    // упал, обязан оставить след, иначе поломка неотличима от тишины.
    console.error('[watchdog] checkSeismicWorkflowDelay:', err instanceof Error ? err.message : err);
    return checkFailure('checkSeismicWorkflowDelay', err);
  }
}

/**
 * ── Живость сейсмо-реле Cloudflare ──────────────────────────────────────────
 *
 * С 03.09 t.me-каналы приносит не раннер GitHub, а воркер
 * `infra/safety-relay` на кроне Cloudflare каждые 5 минут (проба 514,
 * 17.09: telegram_seismic_age_min = 1 при последнем прогоне раннера два часа
 * назад). Раннер остался запасным путём — 5-6 доставок в сутки.
 *
 * Оба шлют с одной меткой workflow_post, а порог checkSeismicWorkflowDelay —
 * сутки: он молчит и при живом реле (5 мин), и при мёртвом (часы). То есть
 * реле объявлено, а сторожа у него не было — и «сейсмика идёт пятиминутным
 * путём» держалось на памяти о выкатке, не на замере.
 *
 * Мера — число POST'ов за последний час: живое реле даёт ~12, один раннер —
 * не больше одного. Порог 3 — с трёхкратным запасом на дрожание крона
 * Cloudflare. Уровень — WARN, не КРИТ: пока реле стоит, данные всё равно
 * приходят раннером, это деградация, а не слепота; КРИТ на сутки остаётся у
 * соседней проверки. Чинится: `wrangler deploy` / cron-триггер в панели.
 */
export const SEISMIC_RELAY_MIN_POSTS_PER_HOUR = 3;
/** Сколько минут наблюдать журнал, прежде чем судить о реле (первый час после выката пуст). */
export const SEISMIC_RELAY_MIN_OBSERVED_MIN = 120;

export function seismicRelayIssue(postsLastHour: number, observedMin: number): WatchdogAlert | null {
  if (observedMin < SEISMIC_RELAY_MIN_OBSERVED_MIN) return null;
  if (postsLastHour >= SEISMIC_RELAY_MIN_POSTS_PER_HOUR) return null;
  return {
    type: 'safety_cron_dead',
    count: postsLastHour,
    critical: false,
    details:
      `Сейсмо-реле Cloudflare встало: ${postsLastHour} POST за час при норме ~12 ` +
      `(порог ${SEISMIC_RELAY_MIN_POSTS_PER_HOUR}). Доставка КБГС/EQKam упала до расписания ` +
      `GitHub (часы). Проверь воркер vedar-safety-relay: wrangler deploy / cron-триггер. ` +
      `USGS и МЧС идут напрямую.`,
  };
}

async function checkSeismicRelayAlive(): Promise<CheckResult> {
  try {
    const { rows } = await pool.query<{ posts_last_hour: string; first_any: string | null }>(`
      SELECT COUNT(*) FILTER (WHERE metadata->>'trigger' = 'workflow_post'
                                AND ended_at > NOW() - INTERVAL '60 minutes')::text AS posts_last_hour,
             MIN(ended_at)::text AS first_any
        FROM agent_run_history
       WHERE agent_id = 'safety-ingest'
         AND ended_at > NOW() - INTERVAL '7 days'
    `);
    const firstAny = rows[0]?.first_any ?? null;
    if (!firstAny) return null; // приёма нет вовсе — это забота checkSeismicCronDead
    const observedMin = (Date.now() - new Date(firstAny).getTime()) / 60_000;
    return seismicRelayIssue(Number(rows[0]?.posts_last_hour ?? 0), observedMin);
  } catch (err) {
    // §4.0: «не смог проверить» — не «всё хорошо».
    console.error('[watchdog] checkSeismicRelayAlive:', err instanceof Error ? err.message : err);
    return checkFailure('checkSeismicRelayAlive', err);
  }
}

/**
 * Любой safety-крон из реестра, который тихо встал. Обобщение checkSeismicCronDead
 * на весь safety-tier: liveness по cron-registry × agent_run_history. Алерт только
 * на 'dead' (был жив, перестал) — не на 'never' (ещё ни разу не отметился после
 * инструментирования, ложную тревогу не поднимаем).
 *
 * Кто сюда попадает, решает `livenessWatch` (lib/agents/cron-liveness.ts), а не
 * условие на месте: там же названы и оба исключения — safety-ingest со своим
 * более строгим сторожем и сам Watchdog, который о своей живости судить не
 * может. Условие на месте молчало о том, кто остался снаружи, и снаружи
 * оказались семь восьмых реестра (19.09, см. checkDeadNonSafetyCrons).
 * Два порога, а не один. Причина — измерение: 28.07 пришёл КРИТ «safety-агент не
 * отвечает» по danger-analysis и sos-events-bridge, а оба крона в тот момент
 * отрабатывали успешно. Виновата была не платформа, а расписание GitHub
 * Actions: у 30-минутного крона наблюдались разрывы между прогонами до 3ч47м
 * (227 мин) при пороге 150. Ложный КРИТ на платформе безопасности дороже
 * пропущенного: он приучает не читать алерты.
 *
 * Поэтому молчание между порогами — ВНИМАНИЕ («прогон не отмечался»), и только
 * сверх верхнего порога — КРИТ. Верхний взят с запасом от наблюдавшегося
 * максимума: 6 ч — это дюжина пропущенных прогонов 30-минутного крона, столько
 * штатная задержка не длится.
 *
 * Формулировка тоже изменена. «Агент не отвечает» — утверждение о состоянии
 * агента, которого liveness не знает: он видит только отметку о последнем
 * прогоне в agent_run_history. Алерт говорит ровно то, что измерено.
 */
const GITHUB_DELAY_FLOOR_MIN = 150;
const SAFETY_CRON_CRITICAL_MIN = 360;

/**
 * Молчащие кроны из ПОДМНОЖЕСТВА реестра. Счёт один на обоих сторожей ниже.
 *
 * Своего цикла у каждого из них быть не должно: правило «молчит дольше
 * порога» уже однажды разошлось между checkSeismicCronDead и этой проверкой
 * (одна мерила любой прогон, другая — задержку канала), и стоило это
 * отдельного разбора. Здесь считается один раз, а решают — что делать с
 * найденным — вызывающие.
 */
async function silentCronsIn(
  pick: (e: CronEntry) => boolean,
): Promise<{ silent: string[]; labels: string[]; worstMinutes: number }> {
  const entries = CRON_REGISTRY.filter(e => e.agentId !== null && pick(e));
  if (entries.length === 0) return { silent: [], labels: [], worstMinutes: 0 };

  const ids = entries.map(e => e.agentId as string);
  const { rows } = await pool.query<{ agent_id: string; last_seen: string | null }>(
    `SELECT agent_id, MAX(ended_at)::text AS last_seen
       FROM agent_run_history
      WHERE agent_id = ANY($1)
      GROUP BY agent_id`,
    [ids],
  );
  const lastById = new Map(rows.map(r => [r.agent_id, r.last_seen]));

  const now = Date.now();
  const silent: string[] = [];
  // Состав отдельно от текста: по нему считается дебаунс, и возраста в нём
  // быть не должно (см. WatchdogAlert.debounceOn).
  const labels: string[] = [];
  let worstMinutes = 0;
  for (const e of entries) {
    const last = lastById.get(e.agentId as string) ?? null;
    const lastMs = last ? new Date(last).getTime() : null;
    const lv = computeLiveness(e, lastMs, now);
    // 'dead' по liveness И сверх floor задержки GitHub Actions — иначе штатная
    // задержка scheduled-cron поднимала тревогу на ровном месте.
    if (lv.status === 'dead' && (lv.minutesSince ?? 0) >= GITHUB_DELAY_FLOOR_MIN) {
      const mins = lv.minutesSince ?? 0;
      worstMinutes = Math.max(worstMinutes, mins);
      const ago = mins > 120 ? `${Math.round(mins / 60)}ч` : `${mins} мин`;
      silent.push(`${e.label} — прогон не отмечался ${ago} (расписание: ${e.schedule})`);
      labels.push(e.label);
    }
  }
  return { silent, labels, worstMinutes };
}

async function checkDeadSafetyCrons(): Promise<CheckResult> {
  try {
    const { silent, labels, worstMinutes } = await silentCronsIn(e => livenessWatch(e) === 'safety');
    if (silent.length === 0) return null;

    const critical = worstMinutes >= SAFETY_CRON_CRITICAL_MIN;
    // Совет выводится из СВИДЕТЕЛЯ, а не из порога минут. Прежняя развилка
    // («сверх 6ч — проверь CRON_SECRET») опиралась на посылку «столько
    // штатная задержка не длится»: в июле верную, к концу августа — нет.
    // 29.08 она выдала КРИТ с советом проверить секрет и Actions, где всё
    // было исправно: прогоны зелёные, секрет живой. Длительность молчания о
    // причине молчания не говорит ничего — разбор в lib/agents/cron-blame.ts.
    const hint = describeBlame(blameSilentCrons(await readCronWitness(), worstMinutes));

    return {
      type: 'safety_cron_dead',
      count: silent.length,
      critical,
      details: `${silent.join('; ')}. ${hint}`,
      debounceOn: labels.join('|'),
    };
  } catch (err) {
    console.error('[watchdog] checkDeadSafetyCrons failed:', err);
    return checkFailure('checkDeadSafetyCrons', err);
  }
}

/** Сколько молчащих кронов вне безопасности перечислять поимённо. */
const NONSAFETY_CRON_LIST_LIMIT = 8;

/**
 * Кроны ВНЕ разряда безопасности, которые перестали запускаться (19.09).
 *
 * Повод — пересланное владельцем предупреждение о недоступности DeepSeek.
 * Разбор показал, что предупреждение было трёхчасовой давности: `health`
 * объявлен в реестре как «каждый час», а между прогонами в ту ночь набегало
 * от 2ч37м до 5ч34м, и с 01:14 до 04:25 UTC не прошёл ни один. Заметить это
 * было НЕЧЕМ: liveness-проверка отбирала `tier === 'safety'`, а `health` —
 * `ops`. Сторож, сообщающий о поломках, сам оставался без сторожа.
 *
 * Асимметрия была именно здесь, и видна она рядом: из трёх вопросов к крону
 * «отчитался успехом, не сделав работы» (checkIdleCrons) и «падает подряд»
 * (checkFailingCrons) давно задаются ВСЕМУ реестру, и только первый и самый
 * простой — «запускался ли вообще» — спрашивался у одной восьмой его.
 *
 * Отдельная проверка, а не расширенный фильтр у соседней, по двум причинам.
 * Уровень: молчание safety-крона доходит до КРИТ, молчание контент-крона
 * не должно — иначе редакторский крон, вставший на ночь, закрывает собой
 * сейсмику. И текст: смешивать их в одной строке значит получить стену, в
 * которой безопасность не найти глазами. Здесь же перечисление ограничено
 * восемью именами, остальные считаются числом: список длиной в реестр не
 * читает никто, а дебаунс (12 ч) держит повтор.
 */
async function checkDeadNonSafetyCrons(): Promise<CheckResult> {
  try {
    const { silent, labels, worstMinutes } = await silentCronsIn(e => livenessWatch(e) === 'nonsafety');
    if (silent.length === 0) return null;

    const shown = silent.slice(0, NONSAFETY_CRON_LIST_LIMIT);
    const tail = silent.length > shown.length ? `; и ещё ${silent.length - shown.length}` : '';
    const hint = describeBlame(blameSilentCrons(await readCronWitness(), worstMinutes));

    return {
      type: 'nonsafety_cron_dead',
      count: silent.length,
      // Никогда не КРИТ: вне безопасности молчание крона стоит данных и
      // времени, но не здоровья человека в поле.
      critical: false,
      details: `Вне разряда безопасности не запускаются ${silent.length}: ${shown.join('; ')}${tail}. ${hint}`,
      // Возраст молчания в текст идёт, в ключ дебаунса — нет: иначе стоячее
      // условие повторялось бы каждый час вместо раза в двенадцать.
      debounceOn: labels.join('|'),
    };
  } catch (err) {
    console.error('[watchdog] checkDeadNonSafetyCrons failed:', err);
    return checkFailure('checkDeadNonSafetyCrons', err);
  }
}

/**
 * История прогонов — ОТДЕЛЬНОЕ окно на каждого агента.
 *
 * Находка аудита 08.09. Все три проверки кронов (idle, failing, fruitless)
 * брали историю одним запросом с общим `ORDER BY ended_at DESC LIMIT N`, где
 * N считался как «число агентов × порог × запас». Комментарий над каждым
 * обещал «с запасом ПО ПРОГОНАМ НА АГЕНТА» — а SQL брал верхние N по ВСЕМ
 * агентам сразу.
 *
 * Разница не косметическая, и смещена она ровно в опасную сторону. Крон,
 * идущий каждые полчаса, кладёт 48 строк в сутки; суточный safety-крон — одну.
 * В общем окне частые вытесняют редких, у редкого остаётся меньше `threshold`
 * строк, а все три чистые функции короткую историю МОЛЧА ПРОПУСКАЮТ
 * («предмет liveness, не этой проверки»). То есть чем реже крон — тем вернее
 * он выпадал из наблюдения, а редкие у нас как раз safety.
 *
 * `ROW_NUMBER() OVER (PARTITION BY agent_id ...)` нумерует внутри агента, и
 * отсечка идёт по этому номеру: каждому достаётся своё окно, независимо от
 * соседей. Та же форма, что в починке сводки SOS: отбор ДО ограничения.
 *
 * `projection` и `extraWhere` — константы из кода этого файла, не данные
 * запроса; значения по-прежнему идут параметрами $1/$2.
 */
async function fetchPerAgentHistory<T extends import('pg').QueryResultRow>(
  projection: string,
  extraWhere: string,
  ids: string[],
  perAgent: number,
): Promise<T[]> {
  const { rows } = await pool.query<T>(
    `SELECT ${projection}
       FROM (
         SELECT *, ROW_NUMBER() OVER (PARTITION BY agent_id ORDER BY ended_at DESC) AS rn
           FROM agent_run_history
          WHERE agent_id = ANY($1) AND ended_at IS NOT NULL ${extraWhere}
       ) h
      WHERE h.rn <= $2`,
    [ids, perAgent],
  );
  return rows;
}

/**
 * Кроны, которые запускаются и ничего не делают. Второй вопрос после «жив ли»:
 * liveness видит только факт запуска, а KVERT в день выброса Шивелуча был жив,
 * зелен и слеп. Судим лишь там, где ноль объявлен ненормальным, и лишь по серии
 * подряд — разбор порога и оговорок в lib/agents/cron-idle.ts.
 */
async function checkIdleCrons(): Promise<CheckResult> {
  try {
    const ids = CRON_REGISTRY.map(e => e.agentId).filter((id): id is string => id !== null);
    if (ids.length === 0) return null;

    // Окно НА КАЖДОГО агента (см. fetchPerAgentHistory): общий LIMIT давал
    // редким safety-кронам выпасть из наблюдения целиком.
    const rows = await fetchPerAgentHistory<CronRunRow>(
      'agent_id, items_processed AS items, ended_at::text AS ended_at',
      "AND status = 'success'",
      ids,
      IDLE_RUNS_THRESHOLD * 4,
    );

    const idle = findIdleCrons(CRON_REGISTRY, rows);
    if (idle.length === 0) return null;

    const safetyKeys = new Set(CRON_REGISTRY.filter(e => e.tier === 'safety').map(e => e.key));
    const critical = idle.some(c => safetyKeys.has(c.key));

    return {
      type: 'cron_idle',
      count: idle.length,
      critical,
      details: `Крон отчитывается успехом, не делая работы — ${formatIdleCrons(idle)}.`,
    };
  } catch (err) {
    console.error('[watchdog] checkIdleCrons failed:', err);
    return checkFailure('checkIdleCrons', err);
  }
}

/**
 * Кроны, которые падают подряд. Третий вопрос после «жив ли» и «сделал ли».
 *
 * Между ними есть щель: liveness читает историю без разбора статуса и считает
 * упавший прогон отметкой о жизни; сторож холостых берёт `status = 'success'` и
 * у постоянно падающего не находит истории вовсе. Синк авиационных кодов
 * вулканов прожил в этой щели тринадцать дней. Разбор — в lib/agents/cron-failing.ts.
 */
async function checkFailingCrons(): Promise<CheckResult> {
  try {
    const ids = CRON_REGISTRY.map(e => e.agentId).filter((id): id is string => id !== null);
    if (ids.length === 0) return null;

    // Статус берём вместе со строкой; окно — НА КАЖДОГО агента отдельно.
    const rows = await fetchPerAgentHistory<CronStatusRow>(
      'agent_id, status, ended_at::text AS ended_at, error_msg AS error',
      '',
      ids,
      FAILING_RUNS_THRESHOLD * 4,
    );

    const failing = findFailingCrons(CRON_REGISTRY, rows);
    if (failing.length === 0) return null;

    const safetyKeys = new Set(CRON_REGISTRY.filter(e => e.tier === 'safety').map(e => e.key));
    const critical = failing.some(c => safetyKeys.has(c.key));

    return {
      type: 'cron_failing',
      count: failing.length,
      critical,
      details: `Крон отчитывается отказом подряд — ${formatFailingCrons(failing)}.`,
    };
  } catch (err) {
    console.error('[watchdog] checkFailingCrons failed:', err);
    return checkFailure('checkFailingCrons', err);
  }
}

/**
 * Миграции, которые не применились. Раннер намеренно не роняет деплой на
 * упавшей миграции (пишет «[migrate] ✗», считает ошибку и всё равно поднимает
 * сервер) — решение верное: платформа, которой пользуются в поле, не должна
 * ложиться из-за одной кривой миграции. Но провал при этом оставался строчкой
 * в логе деплоя, которую никто не читает на следующий день, а схема тихо
 * расходилась с кодом. Сравниваем файлы на диске с таблицей учёта.
 */
/**
 * Кроны, которые идут и не доводят дело до конца. Четвёртый вопрос.
 *
 * 23.08.2026: разведчик молчал двадцать два дня при зелёном кроне. Каждое утро
 * он запускался, находил свежие материалы в лентах — значит для сторожа
 * холостых «работу сделал», — и не выпускал ничего, потому что фактчек-судья
 * не мог ответить: провайдеры молчали. Статус таких прогонов `partial`, а
 * сторож падающих считает только `failed`. Двадцать два прогона подряд не
 * подняли ни одной тревоги, и немоту нашёл владелец руками.
 *
 * Разбор порога и оговорок — в lib/agents/cron-fruitless.ts.
 */
async function checkFruitlessCrons(): Promise<CheckResult> {
  try {
    const ids = CRON_REGISTRY.map(e => e.agentId).filter((id): id is string => id !== null);
    if (ids.length === 0) return null;

    // Причину пропуска крон кладёт в metadata; берём её вместе со статусом,
    // иначе тревога скажет «молчит» и не скажет, где чинить.
    //
    // Ключ ОБЩИЙ — `skip_reason`. Читать только `digest_skip_reason` значило
    // спрашивать причину у одного разведчика: любой другой крон в эту графу
    // не попадал по построению, и 23.08 тревога так и сказала про Intelligence
    // Monitor — «причина пропуска не записана». Исторический ключ разведчика
    // оставлен вторым: в уже записанных прогонах лежит он.
    const rows = await fetchPerAgentHistory<CronOutcomeRow>(
      `agent_id, status, ended_at::text AS ended_at,
       COALESCE(metadata->>'skip_reason', metadata->>'digest_skip_reason') AS skip_reason,
       -- Первая названная причина пустоты: разведка кладёт сюда
       -- «домен: N из M лент ответили и пусты, K отказали: имена».
       -- Без неё алерт называет класс беды, а чинят конкретную ленту.
       NULLIF(metadata->'empty_reasons'->>0, '') AS detail`,
      '',
      ids,
      FRUITLESS_RUNS_THRESHOLD * 8,
    );

    const fruitless = findFruitlessCrons(CRON_REGISTRY, rows, Date.now());
    if (fruitless.length === 0) return null;

    const safetyKeys = new Set(CRON_REGISTRY.filter(e => e.tier === 'safety').map(e => e.key));
    return {
      type: 'cron_fruitless',
      count: fruitless.length,
      critical: fruitless.some(c => safetyKeys.has(c.key)),
      details: `Крон идёт, но результата нет — ${formatFruitlessCrons(fruitless)}.`,
    };
  } catch (err) {
    console.error('[watchdog] checkFruitlessCrons:', err instanceof Error ? err.message : err);
    return checkFailure('checkFruitlessCrons', err);
  }
}

async function checkUnappliedMigrations(): Promise<CheckResult> {
  try {
    const dir = join(process.cwd(), 'migrations');
    const files = readdirSync(dir).filter(f => f.endsWith('.sql'));
    if (files.length === 0) return null; // каталога нет в образе — не судим

    const { rows } = await pool.query<{ name: string }>('SELECT name FROM _migrations');
    const unapplied = findUnappliedMigrations(files, rows.map(r => r.name));
    if (unapplied.length === 0) return null;

    // Причина падения — там же, в базе. Раньше она уезжала отдельным алертом, а
    // это письмо отправляло человека в лог деплоя за тем, что у нас уже есть.
    const reasons: Record<string, string> = {};
    const failures = await pool.query<{ name: string; error: string }>(
      `SELECT name, error FROM _migration_failures WHERE name = ANY($1::text[])`,
      [unapplied],
    ).catch(() => ({ rows: [] as Array<{ name: string; error: string }> }));
    for (const f of failures.rows) reasons[f.name] = f.error ?? '';

    return {
      type: 'migration_unapplied',
      count: unapplied.length,
      details: formatUnappliedMigrations(unapplied, reasons),
    };
  } catch (err) {
    console.error('[watchdog] checkUnappliedMigrations failed:', err);
    return checkFailure('checkUnappliedMigrations', err);
  }
}

/**
 * Миграция ПЫТАЛАСЬ примениться и УПАЛА.
 *
 * Повод (август 2026): миграция 806 упала на деплое и молчала. Формально её
 * ловил `checkUnappliedMigrations` — упавшая ведь не попадает в `_migrations`.
 * Но «не применены N миграций» читается как задержка деплоя и пролистывается, а
 * причина падения лежала в `_migration_failures` непрочитанной. Итог: тур
 * пропал с витрины, потом отдавал 404, потом остался без галереи — три дня
 * ловли симптомов вместо одной строки «806: column ... does not exist».
 *
 * `start.js` намеренно не роняет деплой при сбое миграции — сервер поднимется в
 * любом случае. Значит единственный, кто может об этом сказать, — сторож.
 */
async function checkFailedMigrations(): Promise<CheckResult> {
  try {
    const { rows } = await pool.query<{ name: string; error: string; attempts: number }>(
      `SELECT name, error, attempts
         FROM _migration_failures
        ORDER BY last_failed_at DESC
        LIMIT 5`,
    );
    if (rows.length === 0) return null;

    const details = rows
      .map(r => `${r.name} (попыток: ${r.attempts}): ${String(r.error ?? '').slice(0, 200)}`)
      .join('\n');

    return {
      type: 'migration_failed',
      count: rows.length,
      details,
      // Упавшая миграция — это расхождение кода и схемы: код уже раздаётся и
      // рассчитывает на колонки, которых нет. Пролистывать такое нельзя.
      critical: true,
    };
  } catch (err) {
    // Таблицы может не быть на свежем окружении — это не повод для тревоги.
    console.error('[watchdog] checkFailedMigrations failed:', err);
    return checkFailure('checkFailedMigrations', err);
  }
}

/**
 * Является ли алерт КРИТ по итоговому правилу отображения. Та же формула,
 * что решает префикс `КРИТ:`/`ВНИМАНИЕ:` в тексте — вынесена в функцию,
 * чтобы дебаунс ниже судил ТЕМ ЖЕ критерием и не разошёлся с текстом сам с
 * собой (типичный способ, каким уже разъезжались критерии в этом файле —
 * см. push-delivery-guard.test.ts про watchdog и safety-ingest).
 */
function isDisplayedCritical(a: WatchdogAlert): boolean {
  return a.critical === true || a.type === 'seismic_cron_dead' || a.type === 'sos_ignored';
}

/**
 * Сколько часов молчать про ОДИН И ТОТ ЖЕ (тип + содержание) алерт, прежде
 * чем напомнить снова. Та же цифра, что у дебаунса мёртвых источников
 * разведки (source-health.ALERT_COOLDOWN_HOURS) — тот же класс задачи:
 * стоячее условие, а не разовое событие.
 */
/**
 * MCP-канал после публикации в каталогах: зовут ли нас вообще.
 *
 * 18.09 сервер встал в реестр, Smithery и Glama. Владелец: «через 1–2 недели
 * смотреть mcp_call_log: ноль вызовов = узкое место не в API, а в том, кто и
 * как ищет». Смотреть глазами — значит забыть; сторож спрашивает журнал
 * `mcp_tool_calls` сам и говорит ОДИН раз, в окне 7–14 суток после
 * публикации (`lib/mcp/catalogs.ts`): раньше тишина ничего не значит, позже
 * вопрос отвечен и долбёжка дважды в день (дебаунс 12 ч) нового факта не
 * несёт. Панель /hub/admin/mcp остаётся полным срезом и до, и после.
 *
 * Журнал считает ВСЕ вызовы, включая наши собственные пробы через коннектор;
 * ноль значит «никто, включая нас». Ненулевое число здесь не доказательство
 * чужих агентов — за этим в панель, к именам клиентов из `initialize`.
 *
 * Уровень — ВНИМАНИЕ: это про рост, не про безопасность туриста.
 */
export function mcpSilenceIssue(input: {
  callsSinceLaunch: number;
  distinctCallers: number;
  daysSinceLaunch: number;
}): WatchdogAlert | null {
  if (input.daysSinceLaunch < MCP_SILENCE_ALERT_FROM_DAYS) return null;
  if (input.daysSinceLaunch >= MCP_SILENCE_ALERT_UNTIL_DAYS) return null;
  if (input.callsSinceLaunch > 0) return null;
  return {
    type: 'mcp_silent',
    count: 0,
    critical: false,
    // Без счётчика дней в тексте: ключ дебаунса считается по details, и
    // меняющееся число превратило бы один сигнал в ежедневный.
    details:
      `MCP-канал молчит: с публикации в каталогах (${MCP_CATALOG_LAUNCH_DATE}) ни одного вызова ` +
      `инструментов в mcp_tool_calls — ни чужого, ни нашего. Эндпоинт и каталоги здесь ни при чём, ` +
      `вопрос в том, кто и как ищет: реестр, Glama, список awesome-remote. Срез: /hub/admin/mcp.`,
  };
}

/**
 * Заявка не дошла до оператора: личная доставка (MAX/Telegram) записана
 * исходом 'failed' (lib/leads/delivery-outcome) за последние сутки.
 * Только внутренняя тревога админу — ничего не переотправляет, операторов
 * не ранжирует (правило 1в). ПД нет: лишь число и id заявок для дебаунса.
 */
async function checkFailedLeadDeliveries(): Promise<CheckResult> {
  try {
    const { rows } = await pool.query<{ count: string; ids: string | null; channels: string | null }>(`
      SELECT COUNT(DISTINCT lead_id)::text AS count,
             string_agg(DISTINCT lead_id::text, ',') AS ids,
             string_agg(DISTINCT COALESCE(details->>'channel', '?'), ', ') AS channels
        FROM lead_activity_log
       WHERE action = 'partner_notified'
         AND details->>'state' = 'failed'
         AND (details->>'at')::timestamptz > NOW() - INTERVAL '24 hours'
    `);
    const count = parseInt(rows[0]?.count ?? '0', 10);
    if (count === 0) return null;
    return {
      type: 'lead_delivery_failed',
      count,
      details: `${count} заявок за сутки не доставлены оператору лично (каналы: ${rows[0]?.channels ?? '?'}). Проверить связь вручную.`,
      debounceOn: `lead_delivery_failed:${rows[0]?.ids ?? ''}`,
    };
  } catch (err) {
    console.error('[watchdog] checkFailedLeadDeliveries:', err instanceof Error ? err.message : err);
    return checkFailure('checkFailedLeadDeliveries', err);
  }
}

/**
 * Сообщение человеку после ответа партнёра застряло (план «после отказа», 2б,
 * answer_notices 1424; с 2б-2 — и «Не могу» перевозчика и прокатчика, 1425) —
 * выборка NOTICE_STUCK_SQL в lib/requests/answer-notice, окно — сутки. Две
 * разные беды, и слова у них разные: до человека не дошло и менеджер не знает —
 * звонить; дошло, а «звонить не нужно» менеджеру не ушло — НЕ звонить. Без ПД:
 * число и короткие номера заявок.
 */
async function checkStuckAnswerNotices(): Promise<CheckResult> {
  try {
    const { NOTICE_STUCK_SQL } = await import('@/lib/requests/answer-notice');
    const { rows } = await pool.query<{ count: string; ids: string | null; uncleared: string; uncleared_ids: string | null }>(NOTICE_STUCK_SQL);
    const stuck = parseInt(rows[0]?.count ?? '0', 10);
    const uncleared = parseInt(rows[0]?.uncleared ?? '0', 10);
    if (stuck + uncleared === 0) return null;
    const parts = [
      stuck > 0 ? `${stuck} ответов партнёра (оператора, перевозчика или прокатчика) не дошли до человека, и менеджеру письмо не ушло (заявки: ${rows[0]?.ids ?? '?'}) — позвонить по ним из админки.` : null,
      uncleared > 0 ? `${uncleared} ответов дошли до человека уже после письма менеджеру, а «звонить не нужно» ему не ушло (заявки: ${rows[0]?.uncleared_ids ?? '?'}) — по ним звонить не нужно.` : null,
    ].filter(Boolean);
    return {
      type: 'answer_notice_stuck',
      count: stuck + uncleared,
      details: parts.join(' '),
      debounceOn: `answer_notice_stuck:${rows[0]?.ids ?? ''}|${rows[0]?.uncleared_ids ?? ''}`,
    };
  } catch (err) {
    console.error('[watchdog] checkStuckAnswerNotices:', err instanceof Error ? err.message : err);
    return checkFailure('checkStuckAnswerNotices', err);
  }
}

/**
 * Письмо туристу о брони не ушло, и ни повтор, ни тревога о нём не дошли —
 * их держал таймер в памяти, и процесс перезапустился (#3433 п. 4, слово
 * владельца 16.11 «Тревога надёжно»). Факт — tourist_mail_failures (1450),
 * выборка — TOURIST_MAIL_STUCK_SQL. Без ПД: номера броней.
 */
async function checkUndeliveredTouristMail(): Promise<CheckResult> {
  try {
    const { TOURIST_MAIL_STUCK_SQL } = await import('@/lib/notifications/tourist-mail');
    const { rows } = await pool.query<{ count: string; ids: string | null }>(TOURIST_MAIL_STUCK_SQL);
    const count = parseInt(rows[0]?.count ?? '0', 10);
    if (count === 0) return null;
    return {
      type: 'tourist_mail_undelivered',
      count,
      details: `${count} писем туристам о брони не ушли, а повтор и тревога не состоялись — сервер перезапускался (брони: ${rows[0]?.ids ?? '?'}). Турист мог не получить ссылку на бронь — передайте её вручную из /hub/admin/bookings.`,
      debounceOn: `tourist_mail_undelivered:${rows[0]?.ids ?? ''}`,
    };
  } catch (err) {
    console.error('[watchdog] checkUndeliveredTouristMail:', err instanceof Error ? err.message : err);
    return checkFailure('checkUndeliveredTouristMail', err);
  }
}

async function checkMcpSilent(): Promise<CheckResult> {
  try {
    const { rows } = await pool.query<{ calls: string; callers: string }>(
      `SELECT COUNT(*)::text AS calls, COUNT(DISTINCT caller_hash)::text AS callers
         FROM mcp_tool_calls
        WHERE created_at >= $1::date`,
      [MCP_CATALOG_LAUNCH_DATE],
    );
    const daysSinceLaunch = (Date.now() - new Date(`${MCP_CATALOG_LAUNCH_DATE}T00:00:00Z`).getTime()) / 86_400_000;
    return mcpSilenceIssue({
      callsSinceLaunch: Number(rows[0]?.calls ?? 0),
      distinctCallers: Number(rows[0]?.callers ?? 0),
      daysSinceLaunch,
    });
  } catch (err) {
    // §4.0: «не смог проверить» — не «вызовов нет».
    console.error('[watchdog] checkMcpSilent:', err instanceof Error ? err.message : err);
    return checkFailure('checkMcpSilent', err);
  }
}

export const WATCHDOG_ALERT_DEBOUNCE_HOURS = 12;

/**
 * Дебаунс Telegram-сообщений Watchdog (06.09).
 *
 * Владелец на живом скрине: «Watchdog — требует внимания» с ДОСЛОВНО
 * одинаковым текстом про Intelligence Monitor три раза за час (14:04, 14:46,
 * 15:08) — крон идёт каждые 30 мин, и пока условие не исчезнет, шлёт одно и
 * то же без остановки. Та же болезнь, что была у push-алертов туристам
 * (road_closure с нескольких источников): рупор, который не может замолчать
 * даже когда сказать нечего нового, приучает не читать, а не читать —
 * заодно и КРИТ, когда он реально будет нужен.
 *
 * КРИТ намеренно НЕ дебаунсится: это уже решено раньше (комментарий у
 * `checkUndeliveredSafetyPush`) — «красное, что не гаснет работой, приучает
 * пролистывать» относится к ложному КРИТ, а не к настоящему; настоящий
 * обязан долбить, пока не почини́ли. Дебаунс — только для ВНИМАНИЕ: там
 * повтор ничего не решает и только приучает пролистывать весь Telegram.
 *
 * Ключ — тип + хэш содержания (не только тип): если условие ИЗМЕНИЛОСЬ
 * (другая причина, другое число прогонов), это уже другое сообщение и
 * дебаунс на него не распространяется — молчать разрешено только про
 * ПОВТОР, не про новую информацию под тем же типом.
 */
function watchdogDebounceKey(a: WatchdogAlert): string {
  return `${a.type}:${hashPayload({ details: a.debounceOn ?? a.details }).slice(0, 16)}`;
}

/** Разносит алерты на «слать» и «уже говорили недавно, не повторяем». */
async function splitByDebounce(
  alerts: readonly WatchdogAlert[],
): Promise<{ due: WatchdogAlert[]; suppressed: WatchdogAlert[] }> {
  const due: WatchdogAlert[] = [];
  const suppressed: WatchdogAlert[] = [];
  for (const a of alerts) {
    if (isDisplayedCritical(a)) { due.push(a); continue; }
    const seen = await agentMemory.get('watchdog', 'alert_sent', watchdogDebounceKey(a));
    if (seen) suppressed.push(a); else due.push(a);
  }
  return { due, suppressed };
}

/** Предел текста ВНИМАНИЯ в памяти сторожа. */
export const DEBOUNCE_TEXT_MAX = 300;

/**
 * Короткий текст ВНИМАНИЯ для памяти сторожа (слово Фло 01.12). Сообщение
 * говорит «и ещё N без изменений — писали в последние 12 ч, не повторяю», а в
 * памяти до этого лежали только тип и время: что именно «без изменений»,
 * прочитать было негде. Текст — тот же `details`, без телефонов и почт
 * (`redactPII`), в одну строку, не длиннее DEBOUNCE_TEXT_MAX. Читается в
 * /hub/admin/brain, в ленте памяти агентов (watchdog · alert_sent).
 */
export function debounceMemoryText(details: string): string {
  const flat = redactPII(details).replace(/\s+/g, ' ').trim();
  if (flat.length <= DEBOUNCE_TEXT_MAX) return flat;
  // Суррогатную пару не рвём: одинокая половина (\ud83c) не проходит в JSONB,
  // remember() молча теряет строку, и ВНИМАНИЕ уходило бы каждые полчаса.
  return `${flat.slice(0, DEBOUNCE_TEXT_MAX - 1).replace(/[\uD800-\uDBFF]$/, '')}…`;
}

/** Отмечает отправленные ВНИМАНИЕ-алерты, чтобы не повторять их в окне дебаунса. */
async function markDebounced(alerts: readonly WatchdogAlert[]): Promise<void> {
  const expires = new Date(Date.now() + WATCHDOG_ALERT_DEBOUNCE_HOURS * 3_600_000);
  await Promise.all(
    alerts
      .filter((a) => !isDisplayedCritical(a))
      .map((a) => agentMemory.remember({
        agent_id: 'watchdog',
        memory_type: 'alert_sent',
        key: watchdogDebounceKey(a),
        value: { type: a.type, sent_at: new Date().toISOString(), text: debounceMemoryText(a.details) },
        expires_at: expires,
      })),
  );
}

export async function runWatchdog(): Promise<WatchdogResult> {
  const start = Date.now();

  // Проверки перечислены СПИСКОМ, а не позиционной деструктуризацией.
  //
  // Так было до 22.08.2026: пятнадцать вызовов в `Promise.all` разбирались в
  // четырнадцать имён. Лишний вызов молча уезжал за край — `checkFailedMigrations()`
  // выполнялся каждые полчаса, и его результат выбрасывался: тревога «миграция
  // упала» не срабатывала ни разу. Заодно все имена, начиная с девятого,
  // держали чужое значение, и читать этот код было нельзя.
  //
  // Позиционное сопоставление длинного списка — ловушка без сигнала: добавил
  // проверку, забыл имя — и потеря выглядит как тишина. Здесь имён нет, терять
  // нечего. Сторож состава — `tests/unit/watchdog-checks-wired.test.ts`.
  const CHECKS: Array<() => Promise<CheckResult>> = [
    checkUnconfirmedBookings,
    checkUnconfirmedStayBookings,
    checkFailedSeatRequests,
    checkPendingGearRentals,
    checkPendingTransferBookings,
    checkUnreachableOperators,
    checkOperatorNoResponse,
    checkOperatorRegistrationSpike,
    checkStuckPayouts,
    checkHeldForCancelled,
    checkUnprocessedLeads,
    checkIgnoredSOS,
    checkAbandonedSOS,
    checkSeismicCronDead,
    // Отдельно от предыдущей: та меряет ЛЮБОЙ прогон и удовлетворяется
    // heartbeat'ом, который Telegram получить не может. Задержка канала,
    // приносящего КБГС и EQKam, до этой правки не измерялась вовсе.
    checkSeismicWorkflowDelay,
    // Реле Cloudflare — пятиминутный путь t.me (03.09). Соседняя проверка
    // с порогом в сутки его остановку не видит: раннер всё ещё доставляет.
    checkSeismicRelayAlive,
    checkDeadSafetyCrons,
    // Тот же вопрос «запускался ли вообще» — остальным семи восьмым реестра.
    // До 19.09 его задавали только безопасности, и мониторинг здоровья,
    // вставший на три часа, не заметил никто (шапка проверки).
    checkDeadNonSafetyCrons,
    checkUndeliveredSafetyPush,
    checkIdleCrons,
    checkFailingCrons,
    checkFruitlessCrons,
    checkUnappliedMigrations,
    checkFailedMigrations,
    // Рост, не безопасность: молчание MCP-канала в окне после публикации в
    // каталогах (18.09). Один сигнал, панель /hub/admin/mcp — полный срез.
    checkMcpSilent,
    // Недоставленные оператору заявки (MAX/TG) — только тревога админу.
    checkFailedLeadDeliveries,
    // Ответ партнёра не дошёл до человека и не передан менеджеру (2б, 2б-2).
    checkStuckAnswerNotices,
    checkUndeliveredTouristMail,
  ];

  const results = await Promise.all(CHECKS.map(run => run()));

  // Три исхода разбираются здесь, а не схлопываются в «непустое» (§4.0).
  const alerts: WatchdogAlert[] = [];
  const failed: Array<{ check: string; reason: string }> = [];
  for (const r of results) {
    if (r === null) continue;                                    // проверено, чисто
    if (isCheckFailure(r)) failed.push({ check: r.check, reason: r.reason });
    else alerts.push(r);
  }
  const checks: WatchdogChecks = { total: CHECKS.length, failed };

  let delivery: WatchdogDelivery = { status: 'nothing_to_send' };

  // Дебаунс ПЕРЕД сборкой текста: `alerts` в результате остаётся полным и
  // честным (панель и cron-fruitless видят все нарушения без изменений) —
  // сокращается только то, что уходит в Telegram этим прогоном.
  const { due, suppressed } = await splitByDebounce(alerts);

  // Непроверенное — само по себе повод написать владельцу. Иначе всё
  // сегодняшнее упражнение осталось бы в поле результата, которое читают
  // так же редко, как лог: при недоступной БД alerts пуст, и без этой ветки
  // Telegram молчал бы ровно как раньше.
  if (due.length > 0 || failed.length > 0) {
    // push_undelivered и safety_cron_dead критичны не по типу, а по причине и
    // длительности: уровень ставит сама проверка (`isDisplayedCritical`).
    //
    // Текст собирает `buildWatchdogMessage`: чужие строки (ошибка базы,
    // error_msg крона, название тревоги) экранируются, длина укладывается в
    // предел Telegram. До 23.11 один знак «<» в тексте давал 400 на всё
    // сообщение, вместе с SOS, и так каждый прогон.
    const message = buildWatchdogMessage({
      due: due.map((a) => ({ critical: isDisplayedCritical(a), details: a.details })),
      suppressedCount: suppressed.length,
      debounceHours: WATCHDOG_ALERT_DEBOUNCE_HOURS,
      failed,
      checksTotal: checks.total,
      adminUrl: getPublicBaseUrl(),
    });
    let sent = await tgSend(message.html);
    let note: string | undefined;
    if (!sent.ok && rejectedAsBadMessage(sent.reason)) {
      // Telegram отверг само сообщение — шлём тот же текст без разметки.
      // Тревога без жирного шрифта лучше тревоги, которая не дошла.
      const rejected = sent.reason;
      const plain = await tgSendShared('watchdog', message.plain, undefined, 'plain');
      if (plain.ok) {
        sent = plain;
        note = `Telegram отверг разметку (${rejected.slice(0, 120)}) — ушло простым текстом`;
        console.error('[watchdog] тревога ушла простым текстом:', rejected.slice(0, 200));
      }
    }
    delivery = sent.ok
      ? { status: 'delivered', ...(note ? { note } : {}) }
      : { status: 'failed', reason: sent.reason };
    // Отмечаем ТОЛЬКО при удачной отправке: если Telegram не принял, владелец
    // ничего не увидел, и следующий прогон обязан повторить попытку, а не
    // молчать «уже писали».
    if (sent.ok) await markDebounced(due);
  } else if (alerts.length > 0) {
    // Нарушения есть, но каждое уже отправлено недавно — это НЕ «всё чисто»
    // (nothing_to_send) и НЕ «доставлено» (в этом прогоне ничего не ушло).
    delivery = { status: 'debounced', suppressed: alerts.length };
  }

  return {
    alerts,
    checked_at: new Date().toISOString(),
    duration_ms: Date.now() - start,
    delivery,
    checks,
  };
}
