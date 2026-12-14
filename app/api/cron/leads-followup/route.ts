/**
 * GET /api/cron/leads-followup
 *
 * Очередь заявок без адресата: заявку, которую никто не взял, по очереди
 * предлагают компаниям на витрине, а когда предлагать больше некому —
 * передают менеджеру Ведара.
 *
 * Логика:
 *   1. Находим лиды без ответа человека (UNATTENDED_LEAD_STATUSES: `new`,
 *      `ai_processing`, `ai_qualified` — конвейер ИИ переводит лид в
 *      `ai_qualified` за секунды, это не ответ), старше 2 часов и только БЕЗ
 *      адресата (lib/leads/followup-scope, #2447, решение владельца 13.10 «да,
 *      только без адресата»). Заявку старше потолка возраста (14 дней,
 *      `?maxAgeDays=N`, П1 11.12) очередь не начинает; ту, которую уже ведёт
 *      (касалась её в пределах потолка) или от которой в пределах потолка
 *      отказался адресат, — доводит до конца. Заявка, адресованная партнёру
 *      (на его тур, на машину перевозчика, письмо со страницы оператора),
 *      остаётся у адресата и другому партнёру не уходит; без ответа её видят
 *      Watchdog и кабинет.
 *   2. Для каждого лида ищем следующего оператора с подходящими активностями,
 *      которому эту заявку ещё не предлагали. Если интересы не указаны —
 *      берём любого оператора. Кого именно из подходящих — решает жребий дня
 *      компании (lib/leads/next-operator, слово владельца 12.11).
 *   3. Оператору уходит сообщение БЕЗ имени и телефона (11.12; слово владельца
 *      14.11 «скрывать до взятия»): что просят и ссылка в кабинет, где заявку
 *      берут. Контакты открываются взявшей компании (lib/leads/followup-notice).
 *   4. «Получил» пишется только по принятому чатом сообщению. Не дошло —
 *      в том же прогоне пробуем следующего (до OPERATOR_TRIES_PER_RUN), а
 *      оператор ложится в `undelivered_operators`, не в `notified_operators`.
 *      Попытки кончились на последней подходящей компании — менеджеру в том же
 *      прогоне, а не следующим.
 *   5. Операторов больше нет — эскалация менеджеру Ведара: в `source_data`
 *      ложится метка `escalated_to_admin` + `escalated_at`, а СТАТУС НЕ
 *      МЕНЯЕТСЯ. Прежний код ставил `contacted` — «связались», хотя с человеком
 *      никто не говорил, и заявка пропадала у сторожа лидов и из «ждёт ответа»
 *      (П1 11.12). Метка ставится, только когда сообщение менеджеру ушло;
 *      не ушло никуда — в заявку ложится отметка попытки, и очередь вернётся
 *      к ней через два часа (иначе такие заявки занимали бы весь отбор).
 *   6. Заявка без записанного согласия на передачу данных (присланный контакт
 *      в MAX) компаниям не предлагается вовсе — сразу менеджеру Ведара.
 *   7. С 21:00 до 09:00 по Камчатке (lib/crm/reminder-schedule — те же тихие
 *      часы, что у напоминаний кабинета) очередь никому не пишет: ночные
 *      заявки уходят первым утренним прогоном.
 *   8. Своя проба владельца (`leads.is_self`, 1145) в очередь не входит:
 *      настоящим компаниям её не предлагают, менеджеру о ней не пишут.
 *   9. Перед отправкой прогон берёт заявку в работу отметкой в самой заявке
 *      (`TAKE_LEAD_INTO_WORK_SQL`): два прогона на стыке получасовых окон
 *      одну заявку вдвоём не ведут. Аренда окна разводит планировщики только
 *      внутри одного окна. Тем же запросом заявка перепроверяется: отменённую,
 *      взятую компанией и ту, с чьим автором за время прогона уже связались,
 *      очередь не предлагает.
 *
 * Состояние очереди лежит в `source_data` заявки рядом со свободным вводом
 * публичной формы. Как его читать и писать, чтобы одна заявка не останавливала
 * очередь для остальных, — lib/leads/followup-state. Заявка, на которой
 * обработка всё же споткнулась, считается в `failed`, прогон идёт дальше и
 * записывается `partial`.
 *
 * Пока выключатель `LEADS_FOLLOWUP_SENDS` (lib/leads/followup-switch) стоит в
 * `false`, прогон по расписанию никому не пишет и базу не меняет — только
 * отметка пропуска `paused`. Работает лишь пробный прогон.
 *
 * `?dryRun=1` (или `?dry_run=1`) — только числа и номера: сколько заявок
 * подходит под отбор всего (`candidates`) и какие из них возьмёт ближайший
 * прогон (`lead_ids`, не больше `per_run`). Ничего не отправляется, база не
 * меняется, аренду и отметку прогона не берёт. Нужен для проверки потолка
 * возраста и чтобы видеть, сколько заявок в очереди.
 *
 * Защита: заголовок Authorization: Bearer <CRON_SECRET>
 *          или query-параметр ?secret=<CRON_SECRET>
 *
 * Запуск: cron-job.org каждые 30 минут и супервизор start.js (вторая нога)
 *   URL:  https://vedarai.ru/api/cron/leads-followup?secret=<CRON_SECRET>
 */

import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db-pool';
import { getCronSecret, diagnoseCronAuth } from '@/lib/auth/cron';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { sendPdAlert } from '@/lib/notifications/pd-alert';
import { getPublicBaseUrl } from '@/lib/config';
import { recordSourceEventQuietly } from '@/lib/crm/events';
import { reachFrom, type PartnerReachRow } from '@/lib/partners/reach';
import {
  FOLLOWUP_LEADS_SQL, FOLLOWUP_LEADS_COUNT_SQL, FOLLOWUP_LEADS_PER_RUN, TAKE_LEAD_INTO_WORK_SQL, takeLeadParams,
  followupLeadsParams, followupMaxAgeDays, addressedToPartnerOnly,
  HAND_OFF_SILENT_ADDRESSEE_SQL, handOffSilentParams, ADDRESSEE_REPLY_WORKING_HOURS, ADDRESSEE_SILENT_REASON,
} from '@/lib/leads/followup-scope';
import { queueStateOf, mergeSourceDataSql, partnerInQueueListSql, partnerQueueKeySql } from '@/lib/leads/followup-state';
import { sqlState } from '@/lib/guides/db-failure';
import { pickNextOperator } from '@/lib/leads/next-operator';
import { offerOrderDay } from '@/lib/tours/offer-order';
import { LEAD_CLIENT_CANCELLED } from '@/lib/types/statuses';
import { claimCronWindow, shouldRun, leaseSkipBody } from '@/lib/agents/cron-lease';
import { recordCronRun } from '@/lib/agents/cron-heartbeat';
import { PAUSED_SKIP_REASON, QUIET_HOURS_SKIP_REASON } from '@/lib/agents/run-skip-reasons';
import { LEADS_FOLLOWUP_SENDS } from '@/lib/leads/followup-switch';
import { publicPartnerSql } from '@/lib/partners/test-profile';
import { sendPartnerNotice } from '@/lib/partners/notice';
import { isQuietHour } from '@/lib/crm/reminders';
import { QUIET_TO_HOUR, quietClock } from '@/lib/crm/reminder-schedule';
import { followupDeliveryOutcome } from '@/lib/leads/followup-delivery';
import {
  adminEscalationAlert, operatorQueueNotice, ESCALATION_EVENT_TITLE, OPERATOR_QUEUE_LINK_TEXT,
  type EscalationReason,
} from '@/lib/leads/followup-notice';

export const dynamic = 'force-dynamic';

/** Ключ в agent_run_history и в аренде окна. */
const AGENT_ID = 'leads-followup';
/** Окно аренды = период расписания (cron-job.org и супервизор start.js, каждые 30 минут). */
const WINDOW_MIN = 30;

/**
 * Скольким компаниям подряд очередь пробует отдать одну заявку за прогон, если
 * чат очередной сообщение не принял. Без предела один прогон при лежащем
 * мессенджере перебрал бы всех операторов по каждой заявке.
 */
const OPERATOR_TRIES_PER_RUN = 3;

// ── Типы данных ───────────────────────────────────────────────────────────────

interface FollowupLead {
  id: string;
  name: string;
  phone: string;
  /**
   * Свободный ввод публичной формы и состояние очереди в одном объекте; у
   * заявки с главной — NULL. Ключи очереди читает только `queueStateOf`
   * (lib/leads/followup-state): не та форма значит «не записано».
   */
  source_data: Record<string, unknown> | null;
  pd_consent_version: string | null;
  /**
   * Адресат заявки ключом очереди (followup-scope): отказавшийся от большой
   * группы или молчащий сутки рабочего времени.
   */
  addressee_slug?: string | null;
  /** true — адресат молчит сутки рабочего времени (правило 2 владельца, 11.12), а не отказался от группы. */
  addressee_silent?: boolean | null;
}

/**
 * Оператор-кандидат и его адрес — тремя колонками правила достижимости
 * (lib/partners/reach), а не зеркалом contacts JSONB: до 09.10 крон читал
 * зеркало и не видел Telegram, привязанный входом.
 */
interface OperatorMatch extends PartnerReachRow {
  /** id партнёра — по нему тянется билет жребия дня. */
  id: string;
  name: string;
  /** Ключ компании в списках очереди: slug, а у карточки без него — id (`partnerQueueKeySql`). */
  slug: string;
}

/** Что очередь отправляла по заявке до этого прогона (`queueStateOf`). */
interface SentBefore {
  /** Скольким компаниям сообщение дошло: чат его принял. */
  delivered: number;
  /** Скольким его отправляли без записи об исходе (так писала очередь до 11.12). */
  sentUnconfirmed: number;
}

/**
 * Что случилось, без текста ошибки. Сообщение базы цитирует значение, на
 * котором она споткнулась («malformed array literal: "…"»), а значение — слова
 * человека из формы: в лог идут SQLSTATE, вид ошибки и место в коде.
 */
function failureTag(err: unknown): string {
  if (!(err instanceof Error)) return `sqlstate=${sqlState(err)} ${typeof err}`;
  const routine = (err as { routine?: unknown }).routine;
  const where = (err.stack ?? '').split('\n').find((line) => /^\s+at /.test(line))?.trim();
  return [
    `sqlstate=${sqlState(err)}`,
    err.name,
    typeof routine === 'string' ? `routine=${routine}` : null,
    where ?? null,
  ].filter(Boolean).join(' ');
}

// ── Следующий оператор ────────────────────────────────────────────────────────

/**
 * Следующий оператор для заявки: сначала с турами по интересам человека, иначе
 * любой ОПЕРАТОР на витрине с подключённым чатом — кроме `excluded`. Запросы
 * отдают ВСЕХ подходящих, без LIMIT и без ORDER BY: кто из них следующий,
 * решает жребий дня компании (lib/leads/next-operator). До 12.11 стоял LIMIT 1
 * без порядка — первая строка базы, то есть один и тот же оператор изо дня в
 * день. До 09.10 во второй ветке не было условия на категорию, и заявка могла
 * уйти владельцу жилья, прокату или гиду — с кнопкой в кабинет оператора,
 * которую они не откроют.
 *
 * Компания исключается и по slug, и по id (`partnerInQueueListSql`), а не по
 * голому `slug`: колонка допускает NULL, и компания без него попадала в список
 * исключений как `null` — после этого `NOT (slug = ANY(...))` не пропускал
 * никого, и заявка уходила менеджеру со словами «компаний не осталось». По
 * одному ключу `partnerQueueKeySql` — тоже нет: карточке без slug его дают
 * позже, и записанный id переставал её узнавать.
 */
async function nextOperatorFor(interests: string[], excluded: string[], lotDay: string): Promise<OperatorMatch | null> {
  const key = partnerQueueKeySql('p');
  if (interests.length > 0) {
    const opRes = await pool.query<OperatorMatch>(
      `SELECT p.id::text AS id, p.name, ${key} AS slug, p.telegram_chat_id, u_reach.telegram_id AS user_telegram_id,
              p.max_chat_id::text AS max_chat_id
       FROM partners p
       LEFT JOIN users u_reach ON u_reach.id = p.user_id
       WHERE p.category = 'operator'
         AND ${publicPartnerSql('p')}
         AND (p.max_chat_id IS NOT NULL OR p.telegram_chat_id IS NOT NULL OR u_reach.telegram_id IS NOT NULL)
         AND NOT ${partnerInQueueListSql('p', '$2')}
         AND EXISTS (
           SELECT 1 FROM operator_tours ot
            WHERE ot.operator_id = p.id AND ot.is_active = TRUE AND ot.activity_type = ANY($1)
         )`,
      [interests, excluded]
    );
    const byInterest = pickNextOperator(opRes.rows, lotDay);
    if (byInterest) return byInterest;
  }

  const fallbackRes = await pool.query<OperatorMatch>(
    `SELECT p.id::text AS id, p.name, ${key} AS slug, p.telegram_chat_id, u_reach.telegram_id AS user_telegram_id,
            p.max_chat_id::text AS max_chat_id
     FROM partners p
     LEFT JOIN users u_reach ON u_reach.id = p.user_id
     WHERE p.category = 'operator'
       AND ${publicPartnerSql('p')}
       AND (p.max_chat_id IS NOT NULL OR p.telegram_chat_id IS NOT NULL OR u_reach.telegram_id IS NOT NULL)
       AND NOT ${partnerInQueueListSql('p', '$1')}`,
    [excluded]
  );
  return pickNextOperator(fallbackRes.rows, lotDay);
}

/**
 * Ключ `undelivered_operators` для записи в `source_data`: только когда есть
 * что писать. Пустой список в заявке, которой всё дошло, был бы шумом, а
 * прежние значения `||` не стирает — список в заявке только растёт.
 */
function undeliveredPatch(slugs: string[]): { undelivered_operators?: string[] } {
  return slugs.length > 0 ? { undelivered_operators: slugs } : {};
}

// ── Основной обработчик ───────────────────────────────────────────────────────

export async function GET(request: NextRequest) {
  // ── Проверка секрета ─────────────────────────────────────────────────────
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    // Наружу — общий отказ: чужому знать состав переменных окружения незачем.
    // Внутрь — причина: ненастроенный секрет означает, что followup лидов не
    // работает вовсе, и молчаливый 500 оставил бы это без объяснения.
    console.error('[leads-followup] CRON_SECRET не настроен: крон не выполнится');
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Посимвольное сравнение отвечает тем быстрее, чем раньше расходятся строки,
  // и по времени ответа секрет подбирается. В соседних крон-роутах уже
  // timingSafeCompare — здесь оставалось обычное `!==`.
  if (!timingSafeCompare(getCronSecret(request) ?? '', cronSecret)) {
    return NextResponse.json({ error: 'Unauthorized', ...diagnoseCronAuth(request) }, { status: 401 });
  }


  const params = new URL(request.url).searchParams;
  const dryRun = ['1', 'true'].includes(params.get('dryRun') ?? params.get('dry_run') ?? '');
  const maxAgeDays = followupMaxAgeDays(params.get('maxAgeDays'));
  const quiet = isQuietHour(new Date());

  // Рассылка выключена до подсчёта накопленных заявок (lib/leads/followup-switch):
  // прогон по расписанию только отмечается пропуском, база не меняется.
  // Считает пробный прогон — он идёт дальше.
  if (!LEADS_FOLLOWUP_SENDS && !dryRun) {
    recordCronRun(AGENT_ID, Date.now(), 'success', { items: 0, metadata: { skip_reason: PAUSED_SKIP_REASON } });
    return NextResponse.json({
      ok: true, processed: 0, paused: true,
      message: 'Очередь выключена до подсчёта накопленных заявок: никому не пишет. Счёт — ?dryRun=1',
    });
  }

  // Пробный прогон идёт до аренды: окно он не занимает, отметки в журнал не пишет.
  if (!dryRun) {
    const lease = await claimCronWindow(AGENT_ID, WINDOW_MIN, 'external');
    if (!shouldRun(lease)) return NextResponse.json(leaseSkipBody(AGENT_ID, WINDOW_MIN));
  }
  const t0 = Date.now();

  // Тихие часы (те же 21:00–09:00 по Камчатке, что у напоминаний кабинета):
  // ни компаниям, ни менеджеру ночью не пишем. Заявки никуда не деваются —
  // их возьмёт первый прогон после 09:00. Отметка прогона остаётся: по ней
  // панель видит, что очередь жива. Это пропуск (`skip_reason`): последним
  // прогоном с работой панель его не показывает, иначе ночной «успех»
  // прятал бы сбой прогона перед ним (ревью 11.12).
  if (quiet && !dryRun) {
    recordCronRun(AGENT_ID, t0, 'success', { items: 0, metadata: { quiet_hours: true, skip_reason: QUIET_HOURS_SKIP_REASON } });
    return NextResponse.json({ ok: true, processed: 0, quiet_hours: true, message: `Тихие часы: очередь никому не пишет до ${quietClock(QUIET_TO_HOUR)} по Камчатке` });
  }

  try {
    // ── Выбираем лиды, требующие followup ───────────────────────────────────
    // Условия — в lib/leads/followup-scope: без ответа человека (new,
    // ai_processing, ai_qualified) старше 2 часов, не устаревшие для очереди,
    // без адресата, без свежей добивки, не отданные админу и не заявки на
    // машину. Прежний комментарий здесь обещал фильтр по источнику
    // 'telegram_bot', которого в SQL не было.
    const leadsRes = await pool.query<FollowupLead>(FOLLOWUP_LEADS_SQL, followupLeadsParams(maxAgeDays));

    if (dryRun) {
      // Прогон берёт не больше FOLLOWUP_LEADS_PER_RUN заявок. Число всех
      // подходящих считается отдельно: до 11.12 пробный прогон называл длину
      // списка, и двадцать номеров читались как «в очереди двадцать заявок».
      const { rows: [all] } = await pool.query<{ total: number; without_consent: number }>(
        FOLLOWUP_LEADS_COUNT_SQL, followupLeadsParams(maxAgeDays),
      );
      // Только номера и числа: имя и телефон в ответ не идут — его печатает лог планировщика.
      return NextResponse.json({
        ok: true,
        dryRun: true,
        max_age_days: maxAgeDays,
        // Сколько заявок подходит под отбор всего.
        candidates: all.total,
        // Сколько из них компаниям не пойдёт: согласия на передачу не записано.
        without_consent: all.without_consent,
        // Сколько заявок берёт один прогон и какие возьмёт ближайший.
        per_run: FOLLOWUP_LEADS_PER_RUN,
        next_run: leadsRes.rows.length,
        lead_ids: leadsRes.rows.map((r) => r.id),
        // Боевой прогон в эту минуту ничего бы не отправил.
        quiet_hours_now: quiet,
      });
    }

    if (leadsRes.rows.length === 0) {
      recordCronRun(AGENT_ID, t0, 'success', { items: 0 });
      return NextResponse.json({ ok: true, processed: 0, message: 'Нет лидов для обработки' });
    }

    // Диагностика: у скольких операторов есть чат в MAX и у скольких — в Telegram.
    const diagRes = await pool.query<{ total: string; with_telegram: string; with_max: string }>(
      `SELECT COUNT(*) AS total,
              COUNT(*) FILTER (WHERE p.telegram_chat_id IS NOT NULL OR u_reach.telegram_id IS NOT NULL) AS with_telegram,
              COUNT(*) FILTER (WHERE p.max_chat_id IS NOT NULL) AS with_max
       FROM partners p
       LEFT JOIN users u_reach ON u_reach.id = p.user_id
       WHERE ${publicPartnerSql('p')} AND p.category = 'operator'`
    );
    const diag = diagRes.rows[0];

    let processed = 0;
    let escalated = 0;
    let noOperators = 0;
    let noConsent = 0;
    // Сообщения, которые не принял ни MAX, ни Telegram. Заявка при этом
    // «отданной» не помечается, но прогон — `partial`, а не «успех».
    let undelivered = 0;
    // Заявки, на которых обработка споткнулась (база, непредвиденная форма
    // данных). Одна такая не останавливает прогон для остальных.
    let failed = 0;
    // День жребия — календарная дата Камчатки, одна на весь прогон.
    const lotDay = offerOrderDay();
    const cabinetUrl = (leadId: string): string => `${getPublicBaseUrl()}/hub/operator/leads/${leadId}`;

    /**
     * Заявка — менеджеру Ведара. Метка `escalated_to_admin` ставится, только
     * когда сообщение ушло (в MAX или заглушкой в Telegram). Не ушло никуда —
     * метки нет, а в заявку ложится отметка попытки (`last_followup`): очередь
     * вернётся к ней через два часа, как к любой заявке, которую уже трогала.
     * Без отметки заявка оставалась первой в отборе, и двадцать таких (отбор
     * берёт двадцать самых давних) занимали каждый прогон целиком — до заявок
     * новее, которые можно предложить компаниям, очередь не доходила, пока
     * канал менеджера лежит (проверка 11.12 на настоящем PostgreSQL).
     * СТАТУС НЕ ТРОГАЕМ (П1, 11.12): раньше здесь ставилось `contacted` —
     * «связались», хотя с человеком не говорил никто, и заявка выпадала из
     * сторожа лидов и из «ждёт ответа». Отмену клиента не затираем (1427):
     * условие на статус; событие в ленту — только когда метка легла.
     */
    const escalate = async (
      lead: FollowupLead, reason: EscalationReason, sent: SentBefore, undeliveredSlugs: string[],
    ): Promise<void> => {
      const res = await sendPdAlert(adminEscalationAlert(
        lead, reason,
        { notified: sent.delivered, sentUnconfirmed: sent.sentUnconfirmed, undelivered: undeliveredSlugs.length },
        cabinetUrl(lead.id),
      ));
      const now = new Date().toISOString();
      if (followupDeliveryOutcome(res) === 'failed') {
        undelivered++;
        console.error(`[cron/leads-followup] эскалация ${lead.id}: не ушла никуда (${res.channel}) — ${res.reason}`);
        await pool.query(
          `UPDATE leads
           SET ${mergeSourceDataSql('$1::jsonb')},
               updated_at  = NOW()
           WHERE id = $2 AND status <> $3`,
          [JSON.stringify({ ...undeliveredPatch(undeliveredSlugs), last_followup: now }), lead.id, LEAD_CLIENT_CANCELLED],
        );
        return;
      }
      escalated++;
      if (reason === 'no_consent') noConsent++; else noOperators++;
      const marked = await pool.query(
        `UPDATE leads
         SET ${mergeSourceDataSql('$1::jsonb')},
             updated_at  = NOW()
         WHERE id = $2 AND status <> $3`,
        [
          JSON.stringify({
            ...undeliveredPatch(undeliveredSlugs),
            last_followup: now,
            escalated_to_admin: true,
            escalated_at: now,
            escalated_reason: reason,
          }),
          lead.id,
          LEAD_CLIENT_CANCELLED,
        ]
      );
      if ((marked.rowCount ?? 0) > 0) {
        await recordSourceEventQuietly({
          kind: 'change', sourceKind: 'lead', sourceId: lead.id, actorKind: 'system',
          title: ESCALATION_EVENT_TITLE[reason],
          payload: {
            escalated_to_admin: true, escalated_reason: reason,
            // Скольким компаниям сообщение дошло и скольким его отправляли без записи об исходе.
            notified_operators: sent.delivered, sent_unconfirmed: sent.sentUnconfirmed,
          },
        });
      }
    };

    /**
     * Одна заявка очереди. `true` — обработана (предложена компании, передана
     * менеджеру или оставлена до следующего прогона с записью о недошедшем);
     * `false` — пропущена: её взяли, отменили или она не для других партнёров.
     */
    const offerLead = async (selectedLead: FollowupLead): Promise<boolean> => {
      // Заявку на машину перевозчика и на прокат автомобиля другому партнёру
      // не отдаём ни по одной ветке (#2447, 23.10): выборка их уже не берёт, а
      // здесь — на случай, если выборку поправят.
      if (addressedToPartnerOnly(selectedLead.source_data, selectedLead.pd_consent_version)) return false;
      // Берём заявку в работу — отметкой в ней самой, до любой отправки. Строки
      // нет в четырёх случаях, и во всех заявку не трогаем:
      //   - её ведёт другой прогон: на стыке получасовых окон аренда пускает
      //     двоих, и одна компания получала одну заявку дважды;
      //   - клиент отменил её, пока прогон шёл по списку (1427): выборка
      //     отменённых не берёт, но между ней и этой строкой — отправки по
      //     прежним заявкам;
      //   - заявку без адресата за это время взяла компания в кабинете: «её
      //     пока никто не взял» другой компании было бы неправдой. Заявка на
      //     группу после отказа адресата (`addressee_slug`) адресата ещё несёт —
      //     его снимает запись ниже;
      //   - статус за это время сменили: менеджер отметил «связались» или
      //     «отказ», конвейер отправил человеку предложение. Такую заявку
      //     отбор уже не взял бы;
      //   - другой прогон за это время предложил её компании или передал
      //     менеджеру: снимок отбора этого уже не знает.
      // Адресат молчит сутки рабочего времени (правило 2 владельца, 11.12):
      // взятие ещё раз проверяет, что он так и не ответил.
      const silentAddressee = Boolean(selectedLead.addressee_slug) && selectedLead.addressee_silent === true;
      const { rows: [taken] } = await pool.query<{ source_data: FollowupLead['source_data'] }>(
        TAKE_LEAD_INTO_WORK_SQL,
        takeLeadParams(selectedLead.id, Boolean(selectedLead.addressee_slug) && !silentAddressee, silentAddressee),
      );
      if (!taken) return false;
      // Дальше — заявка такой, какой её оставило взятие: кому её уже
      // предлагали, знает строка базы, а не снимок отбора начала прогона.
      const lead: FollowupLead = { ...selectedLead, source_data: taken.source_data };
      // Состояние очереди — сквозь проверку формы (lib/leads/followup-state):
      // `source_data` публичной формы — свободный ввод, и `interests: "вулканы"`
      // или `notified_operators: 5` раньше роняли прогон на этой заявке.
      const state = queueStateOf(lead.source_data);
      const interests = state.interests;
      const notifiedBefore = state.notified;
      const undeliveredBefore = state.undelivered;
      // Скольким компаниям заявку отправляли и скольким из них сообщение
      // дошло: оба счёта растут только по принятому чатом сообщению. До 11.12
      // первый рос на каждую отправку, поэтому «дошло» считается отдельно
      // (lib/leads/followup-state). Отказавшийся адресат группы стоит в
      // `notified_operators`, но сообщения очереди он не получал.
      const sentBefore: SentBefore = { delivered: state.delivered, sentUnconfirmed: state.sentUnconfirmed };

      // Согласия на передачу данных нет (присланный контакт в MAX пишет заявку
      // без него): компаниям такую заявку не предлагаем — в кабинете взявшая
      // получила бы имя и телефон, на передачу которых человек не соглашался.
      // Отвечает менеджер Ведара.
      if (!lead.pd_consent_version) {
        await escalate(lead, 'no_consent', sentBefore, undeliveredBefore);
        return true;
      }

      // Адресат, отказавшийся от заявки на большую группу, её второй раз не
      // получает. Список — без повторов: после второго круга группы тот же
      // ключ иначе стоял бы в нём дважды.
      const declinedAddressee = lead.addressee_slug ? [lead.addressee_slug] : [];
      const alreadyNotified = [...new Set([...notifiedBefore, ...declinedAddressee])];
      if (lead.addressee_slug && silentAddressee) {
        // Адресат молчит сутки рабочего времени (правило 2 владельца 11.12, «да»
        // 14.12): заявка становится ничейной и идёт другим компаниям той же
        // очередью. Молча адресат её не теряет — запись в журнале заявки и в
        // ленте событий; молчание перепроверяется в той же команде: ответил
        // за время прогона — строки нет, заявка остаётся у него.
        const handed = await pool.query(
          HAND_OFF_SILENT_ADDRESSEE_SQL, handOffSilentParams(lead.id, lead.addressee_slug, alreadyNotified),
        );
        if ((handed.rowCount ?? 0) === 0) return false;
        console.info(`[cron/leads-followup] заявка ${lead.id}: адресат ${lead.addressee_slug} не ответил за ${ADDRESSEE_REPLY_WORKING_HOURS} рабочих часов — передана другим компаниям`);
        await recordSourceEventQuietly({
          kind: 'change', sourceKind: 'lead', sourceId: lead.id, actorKind: 'system',
          title: `Адресат не ответил за ${ADDRESSEE_REPLY_WORKING_HOURS} рабочих часов — заявка передана другим компаниям`,
          payload: { handed_off_from: lead.addressee_slug, handed_off_reason: ADDRESSEE_SILENT_REASON },
        });
      } else if (lead.addressee_slug) {
        // Заявка становится ничейной (слово владельца 08.11): кабинет оператора
        // видит свои и ничейные лиды (lib/leads/ownership), и следующий оператор
        // по кнопке «Открыть заявку» иначе получил бы «не найден». Первое действие
        // над ничейной делает её своей. Отказавшийся адресат — в notified_operators.
        // Условие на статус — чтобы отмену клиента этот UPDATE не затёр статусом `new`.
        const freed = await pool.query(
          `UPDATE leads SET operator_id = NULL, status = 'new',
                  ${mergeSourceDataSql(`jsonb_build_object('declined_by', $2::text, 'notified_operators', $3::jsonb)`)},
                  updated_at = NOW()
            WHERE id = $1 AND status <> $4`,
          [lead.id, lead.addressee_slug, JSON.stringify(alreadyNotified), LEAD_CLIENT_CANCELLED],
        );
        if (freed.rowCount === 0) return false;
      }

      // ── Предлагаем заявку следующему оператору ────────────────────────────
      // Не дошло (чат не принял) — сразу пробуем следующего: человек ждёт, а
      // до следующего прогона полчаса. «Получившим» считается только тот, чей
      // чат сообщение принял.
      const body = operatorQueueNotice(lead);
      const link = { text: OPERATOR_QUEUE_LINK_TEXT, url: cabinetUrl(lead.id) };
      const failedNow: string[] = [];
      let reached: OperatorMatch | null = null;
      let candidatesLeft = true;
      const nextCandidate = (): Promise<OperatorMatch | null> =>
        nextOperatorFor(interests, [...alreadyNotified, ...undeliveredBefore, ...failedNow], lotDay);
      for (let attempt = 0; attempt < OPERATOR_TRIES_PER_RUN; attempt++) {
        const candidate = await nextCandidate();
        if (!candidate) { candidatesLeft = false; break; }
        const reach = reachFrom(candidate);
        const channel = await sendPartnerNotice(
          { maxChatId: reach.maxChatId, telegramChatId: reach.telegramChatId },
          body, link, `оператору ${candidate.slug} о заявке ${lead.id}`,
        );
        if (channel) { reached = candidate; break; }
        undelivered++;
        failedNow.push(candidate.slug);
        console.error(`[cron/leads-followup] ${candidate.slug}: сообщение о заявке ${lead.id} не принял ни один чат`);
      }
      // Попытки прогона кончились. Осталось ли кому предложить? Если последняя
      // попытка пришлась на последнюю подходящую компанию, ждать следующего
      // прогона незачем: до 11.12 менеджер узнавал о такой заявке через
      // полчаса, а вечером — утром, после тихих часов.
      if (!reached && candidatesLeft) candidatesLeft = (await nextCandidate()) !== null;
      const undeliveredAll = [...undeliveredBefore, ...failedNow];

      if (reached) {
        await pool.query(
          `UPDATE leads
           SET ${mergeSourceDataSql('$1::jsonb')},
               updated_at  = NOW()
           WHERE id = $2`,
          [
            JSON.stringify({
              notified_operators: [...new Set([...alreadyNotified, reached.slug])],
              ...undeliveredPatch(undeliveredAll),
              followup_count: state.offered + 1,
              delivered_count: state.delivered + 1,
              last_followup: new Date().toISOString(),
            }),
            lead.id,
          ]
        );
      } else if (candidatesLeft) {
        // Предел попыток прогона исчерпан, а подходящие компании ещё есть:
        // запоминаем только тех, чей чат не принял сообщение. `last_followup`
        // не трогаем — заявка вернётся следующим прогоном, а не через 2 часа.
        await pool.query(
          `UPDATE leads
           SET ${mergeSourceDataSql('$1::jsonb')},
               updated_at  = NOW()
           WHERE id = $2`,
          [JSON.stringify({ undelivered_operators: undeliveredAll }), lead.id]
        );
      } else {
        // ── Операторы кончились — менеджеру Ведара ─────────────────────────
        await escalate(lead, 'no_operators', sentBefore, undeliveredAll);
      }

      return true;
    };

    // Заявка, на которой обработка споткнулась, не останавливает прогон: до
    // 11.12 исключение на одной (свободный ввод формы не той формы, отказ базы)
    // обрывало список, и заявки новее ждали, пока «кривая» не устареет.
    for (const lead of leadsRes.rows) {
      try {
        if (await offerLead(lead)) processed++;
      } catch (err) {
        failed++;
        console.error(`[cron/leads-followup] заявка ${lead.id}: не обработана — ${failureTag(err)}`);
      }
    }

    const problems = [
      undelivered > 0 ? `не доставлено ${undelivered} сообщений` : null,
      failed > 0 ? `не обработано заявок: ${failed}` : null,
    ].filter(Boolean).join('; ');
    // Ни одна заявка не обработана, а отказы были — прогон не состоялся: это не
    // «частично», и планировщику отвечаем отказом, как при падении отбора.
    const nothingDone = failed > 0 && processed === 0;
    recordCronRun(AGENT_ID, t0, nothingDone ? 'failed' : problems ? 'partial' : 'success', {
      items: processed,
      error: problems || undefined,
      metadata: {
        escalated_to_admin: escalated, no_operator_found: noOperators, no_consent: noConsent,
        undelivered, failed, max_age_days: maxAgeDays,
      },
    });
    if (nothingDone) {
      return NextResponse.json({ ok: false, error: 'Internal error', failed, leads_found: leadsRes.rows.length }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      processed,
      undelivered,
      failed,
      max_age_days: maxAgeDays,
      escalated_to_admin: escalated,
      no_operator_found: noOperators,
      no_consent: noConsent,
      leads_found: leadsRes.rows.length,
      operators_total: Number(diag.total),
      operators_with_telegram: Number(diag.with_telegram),
      operators_with_max: Number(diag.with_max),
      warning: Number(diag.with_max) + Number(diag.with_telegram) === 0
        ? 'Ни один оператор не достижим ни в MAX, ни в Telegram — все заявки уходят менеджеру Ведара.'
        : null,
    });

  } catch (err) {
    // §4.0: отказ не глушится — SQLSTATE, вид ошибки и место в лог. Текста
    // ошибки там нет: сообщение базы цитирует значение строки (`failureTag`).
    console.error(`[leads-followup] не выполнился: ${failureTag(err)}`);
    // Пробный прогон отметки в журнал не пишет ни при каком исходе: шапка
    // обещает «аренду и отметку прогона не берёт», а до 11.12 упавший отбор
    // записывал в журнал `failed` и за пробный вызов.
    if (!dryRun) recordCronRun(AGENT_ID, t0, 'failed', { error: `sqlstate=${sqlState(err)}` });
    return NextResponse.json({ ok: false, error: 'Internal error' }, { status: 500 });
  }
}
