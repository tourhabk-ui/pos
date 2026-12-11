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
 *      `ai_qualified` за секунды, это не ответ), старше 2 часов и моложе
 *      потолка возраста (14 дней, `?maxAgeDays=N`, П1 11.12), и только БЕЗ адресата
 *      (lib/leads/followup-scope, #2447, решение владельца 13.10 «да, только
 *      без адресата»). Заявка, адресованная партнёру (на его тур, на машину
 *      перевозчика, письмо со страницы оператора), остаётся у адресата и
 *      другому партнёру не уходит; без ответа её видят Watchdog и кабинет.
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
 *   5. Операторов больше нет — эскалация менеджеру Ведара: в `source_data`
 *      ложится метка `escalated_to_admin` + `escalated_at`, а СТАТУС НЕ
 *      МЕНЯЕТСЯ. Прежний код ставил `contacted` — «связались», хотя с человеком
 *      никто не говорил, и заявка пропадала у сторожа лидов и из «ждёт ответа»
 *      (П1 11.12). Метка ставится, только когда сообщение менеджеру ушло;
 *      не ушло никуда — заявка вернётся следующим прогоном.
 *   6. Заявка без записанного согласия на передачу данных (присланный контакт
 *      в MAX) компаниям не предлагается вовсе — сразу менеджеру Ведара.
 *   7. С 22:00 до 08:00 по Камчатке (lib/crm/reminder-schedule — те же тихие
 *      часы, что у напоминаний кабинета) очередь никому не пишет: ночные
 *      заявки уходят первым утренним прогоном.
 *
 * `?dryRun=1` (или `?dry_run=1`) — только список кандидатов (номера и число):
 * ничего не отправляется, база не меняется, аренду и отметку прогона не берёт.
 * Нужен перед выкладкой и для проверки потолка возраста.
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
import { FOLLOWUP_LEADS_SQL, followupLeadsParams, followupMaxAgeDays, addressedToPartnerOnly } from '@/lib/leads/followup-scope';
import { sqlState } from '@/lib/guides/db-failure';
import { pickNextOperator } from '@/lib/leads/next-operator';
import { offerOrderDay } from '@/lib/tours/offer-order';
import { LEAD_CLIENT_CANCELLED } from '@/lib/types/statuses';
import { claimCronWindow, shouldRun, leaseSkipBody } from '@/lib/agents/cron-lease';
import { recordCronRun } from '@/lib/agents/cron-heartbeat';
import { publicPartnerSql } from '@/lib/partners/test-profile';
import { sendPartnerNotice } from '@/lib/partners/notice';
import { isQuietHour } from '@/lib/crm/reminders';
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

interface LeadSourceData {
  source?: string;
  /** 'charter' — заявка на машину перевозчику (lib/transfers/charter-request). */
  kind?: string;
  interests?: string[];
  date_from?: string;
  date_to?: string;
  arrival?: string;    // TripPlanner alias for date_from
  departure?: string;  // TripPlanner alias for date_to
  trip_days?: number;
  chat_id?: string;
  /** Компании, чей чат принял сообщение о заявке. */
  notified_operators?: string[];
  /** Компании, чей чат сообщение не принял: второй раз им не шлём, «получившими» не считаем. */
  undelivered_operators?: string[];
  followup_count?: number;
  last_followup?: string;
  escalated_to_admin?: boolean;
  /** Заявка на группу сверх мест (lib/mcp/booking-capacity, 08.11). */
  group_over_seats?: boolean;
  participants?: number;
  date?: string;
}

interface FollowupLead {
  id: string;
  name: string;
  phone: string;
  source_data: LeadSourceData;
  pd_consent_version: string | null;
  /** Адресат заявки на большую группу, отказавшийся от неё (followup-scope). */
  addressee_slug?: string | null;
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
  slug: string;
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
 */
async function nextOperatorFor(interests: string[], excluded: string[], lotDay: string): Promise<OperatorMatch | null> {
  if (interests.length > 0) {
    const opRes = await pool.query<OperatorMatch>(
      `SELECT p.id::text AS id, p.name, p.slug, p.telegram_chat_id, u_reach.telegram_id AS user_telegram_id,
              p.max_chat_id::text AS max_chat_id
       FROM partners p
       LEFT JOIN users u_reach ON u_reach.id = p.user_id
       WHERE p.category = 'operator'
         AND ${publicPartnerSql('p')}
         AND (p.max_chat_id IS NOT NULL OR p.telegram_chat_id IS NOT NULL OR u_reach.telegram_id IS NOT NULL)
         AND NOT (p.slug = ANY($2))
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
    `SELECT p.id::text AS id, p.name, p.slug, p.telegram_chat_id, u_reach.telegram_id AS user_telegram_id,
            p.max_chat_id::text AS max_chat_id
     FROM partners p
     LEFT JOIN users u_reach ON u_reach.id = p.user_id
     WHERE p.category = 'operator'
       AND ${publicPartnerSql('p')}
       AND (p.max_chat_id IS NOT NULL OR p.telegram_chat_id IS NOT NULL OR u_reach.telegram_id IS NOT NULL)
       AND NOT (p.slug = ANY($1))`,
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

  // Пробный прогон идёт до аренды: окно он не занимает, отметки в журнал не пишет.
  if (!dryRun) {
    const lease = await claimCronWindow(AGENT_ID, WINDOW_MIN, 'external');
    if (!shouldRun(lease)) return NextResponse.json(leaseSkipBody(AGENT_ID, WINDOW_MIN));
  }
  const t0 = Date.now();

  // Тихие часы (те же 22:00–08:00 по Камчатке, что у напоминаний кабинета):
  // ни компаниям, ни менеджеру ночью не пишем. Заявки никуда не деваются —
  // их возьмёт первый прогон после 08:00. Отметка прогона остаётся: по ней
  // панель видит, что очередь жива.
  if (quiet && !dryRun) {
    recordCronRun(AGENT_ID, t0, 'success', { items: 0, metadata: { quiet_hours: true } });
    return NextResponse.json({ ok: true, processed: 0, quiet_hours: true, message: 'Тихие часы: очередь никому не пишет до 08:00 по Камчатке' });
  }

  try {
    // ── Выбираем лиды, требующие followup ───────────────────────────────────
    // Условия — в lib/leads/followup-scope: без ответа человека (new,
    // ai_processing, ai_qualified) старше 2 часов и моложе потолка возраста,
    // без адресата, без свежей добивки, не отданные админу и не заявки на
    // машину. Прежний комментарий здесь обещал фильтр по источнику
    // 'telegram_bot', которого в SQL не было.
    const leadsRes = await pool.query<FollowupLead>(FOLLOWUP_LEADS_SQL, followupLeadsParams(maxAgeDays));

    if (dryRun) {
      // Только номера и число: имя и телефон в ответ не идут — его печатает лог планировщика.
      return NextResponse.json({
        ok: true,
        dryRun: true,
        max_age_days: maxAgeDays,
        candidates: leadsRes.rows.length,
        // Сколько из них компаниям не пойдёт: согласия на передачу не записано.
        without_consent: leadsRes.rows.filter((r) => !r.pd_consent_version).length,
        // Боевой прогон в эту минуту ничего бы не отправил.
        quiet_hours_now: quiet,
        lead_ids: leadsRes.rows.map((r) => r.id),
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
    // День жребия — календарная дата Камчатки, одна на весь прогон.
    const lotDay = offerOrderDay();
    const cabinetUrl = (leadId: string): string => `${getPublicBaseUrl()}/hub/operator/leads/${leadId}`;

    /**
     * Заявка — менеджеру Ведара. Метка `escalated_to_admin` ставится, только
     * когда сообщение ушло (в MAX или заглушкой в Telegram): недоставленная
     * эскалация оставляет заявку в очереди, и следующий прогон попробует снова.
     * СТАТУС НЕ ТРОГАЕМ (П1, 11.12): раньше здесь ставилось `contacted` —
     * «связались», хотя с человеком не говорил никто, и заявка выпадала из
     * сторожа лидов и из «ждёт ответа». Отмену клиента не затираем (1427):
     * условие на статус; событие в ленту — только когда метка легла.
     */
    const escalate = async (
      lead: FollowupLead, reason: EscalationReason, notifiedCount: number, undeliveredSlugs: string[],
    ): Promise<void> => {
      const res = await sendPdAlert(adminEscalationAlert(
        lead, reason, { notified: notifiedCount, undelivered: undeliveredSlugs.length }, cabinetUrl(lead.id),
      ));
      if (followupDeliveryOutcome(res) === 'failed') {
        undelivered++;
        console.error(`[cron/leads-followup] эскалация ${lead.id}: не ушла никуда (${res.channel}) — ${res.reason}`);
        return;
      }
      escalated++;
      if (reason === 'no_consent') noConsent++; else noOperators++;
      const now = new Date().toISOString();
      const marked = await pool.query(
        `UPDATE leads
         SET source_data = source_data || $1::jsonb,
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
          payload: { escalated_to_admin: true, escalated_reason: reason, notified_operators: notifiedCount },
        });
      }
    };

    for (const lead of leadsRes.rows) {
      const sd: LeadSourceData = lead.source_data ?? {};
      // Заявку на машину перевозчика и на прокат автомобиля другому партнёру
      // не отдаём ни по одной ветке (#2447, 23.10): выборка их уже не берёт, а
      // здесь — на случай, если выборку поправят.
      if (addressedToPartnerOnly(sd, lead.pd_consent_version)) continue;
      const interests = sd.interests ?? [];
      const notifiedBefore = sd.notified_operators ?? [];
      const undeliveredBefore = sd.undelivered_operators ?? [];
      // Скольким компаниям сообщение о заявке дошло: счётчик растёт только по
      // принятому чатом сообщению. Отказавшийся адресат группы стоит в
      // `notified_operators`, но сообщения очереди он не получал.
      const followupCount = sd.followup_count ?? 0;
      // Клиент мог отменить заявку, пока прогон шёл по списку (1427): выборка
      // отменённых не берёт, но между ней и этой строкой — отправки по прежним
      // заявкам. Отменённую не предлагаем никому. И заявку без адресата за это
      // время могла взять компания в кабинете: «её пока никто не взял» другой
      // компании тогда было бы неправдой. Заявка на группу после отказа
      // адресата (`addressee_slug`) адресата ещё несёт — его снимает запись ниже.
      const { rows: [alive] } = await pool.query<{ ok: boolean }>(
        `SELECT TRUE AS ok FROM leads WHERE id = $1 AND status <> $2 AND ($3::boolean OR operator_id IS NULL)`,
        [lead.id, LEAD_CLIENT_CANCELLED, Boolean(lead.addressee_slug)],
      );
      if (!alive) continue;

      // Согласия на передачу данных нет (присланный контакт в MAX пишет заявку
      // без него): компаниям такую заявку не предлагаем — в кабинете взявшая
      // получила бы имя и телефон, на передачу которых человек не соглашался.
      // Отвечает менеджер Ведара.
      if (!lead.pd_consent_version) {
        await escalate(lead, 'no_consent', followupCount, undeliveredBefore);
        processed++;
        continue;
      }

      // Адресат, отказавшийся от заявки на большую группу, её второй раз не получает.
      const declinedAddressee = lead.addressee_slug ? [lead.addressee_slug] : [];
      const alreadyNotified = [...notifiedBefore, ...declinedAddressee];
      if (lead.addressee_slug) {
        // Заявка становится ничейной (слово владельца 08.11): кабинет оператора
        // видит свои и ничейные лиды (lib/leads/ownership), и следующий оператор
        // по кнопке «Открыть заявку» иначе получил бы «не найден». Первое действие
        // над ничейной делает её своей. Отказавшийся адресат — в notified_operators.
        // Условие на статус — чтобы отмену клиента этот UPDATE не затёр статусом `new`.
        const freed = await pool.query(
          `UPDATE leads SET operator_id = NULL, status = 'new',
                  source_data = source_data || jsonb_build_object('declined_by', $2::text, 'notified_operators', $3::jsonb),
                  updated_at = NOW()
            WHERE id = $1 AND status <> $4`,
          [lead.id, lead.addressee_slug, JSON.stringify(alreadyNotified), LEAD_CLIENT_CANCELLED],
        );
        if (freed.rowCount === 0) continue;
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
      for (let attempt = 0; attempt < OPERATOR_TRIES_PER_RUN; attempt++) {
        const candidate = await nextOperatorFor(interests, [...alreadyNotified, ...undeliveredBefore, ...failedNow], lotDay);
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
      const undeliveredAll = [...undeliveredBefore, ...failedNow];

      if (reached) {
        await pool.query(
          `UPDATE leads
           SET source_data = source_data || $1::jsonb,
               updated_at  = NOW()
           WHERE id = $2`,
          [
            JSON.stringify({
              notified_operators: [...alreadyNotified, reached.slug],
              ...undeliveredPatch(undeliveredAll),
              followup_count: followupCount + 1,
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
           SET source_data = source_data || $1::jsonb,
               updated_at  = NOW()
           WHERE id = $2`,
          [JSON.stringify({ undelivered_operators: undeliveredAll }), lead.id]
        );
      } else {
        // ── Операторы кончились — менеджеру Ведара ─────────────────────────
        await escalate(lead, 'no_operators', followupCount, undeliveredAll);
      }

      processed++;
    }

    recordCronRun(AGENT_ID, t0, undelivered > 0 ? 'partial' : 'success', {
      items: processed,
      error: undelivered > 0 ? `не доставлено ${undelivered} сообщений` : undefined,
      metadata: { escalated_to_admin: escalated, no_operator_found: noOperators, no_consent: noConsent, undelivered, max_age_days: maxAgeDays },
    });

    return NextResponse.json({
      ok: true,
      processed,
      undelivered,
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
    // §4.0: отказ не глушится — имя проверки и SQLSTATE в лог, без строк лида.
    console.error(`[leads-followup] не выполнился: sqlstate=${sqlState(err)}`, err instanceof Error ? err.message : err);
    recordCronRun(AGENT_ID, t0, 'failed', { error: `sqlstate=${sqlState(err)}` });
    return NextResponse.json({ ok: false, error: 'Internal error' }, { status: 500 });
  }
}
