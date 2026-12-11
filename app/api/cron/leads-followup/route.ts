/**
 * GET /api/cron/leads-followup
 *
 * Кроn: повторные уведомления по лидам из всех источников.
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
 *      ещё не получавшего уведомление об этом лиде.
 *      Если интересы не указаны — берём любого оператора.
 *      Кого именно из подходящих — решает жребий дня компании
 *      (lib/leads/next-operator, слово владельца 12.11), а не первая строка базы.
 *   3. Если оператор найден — отправляем повторное уведомление.
 *   4. Если операторов больше нет — эскалация к admin: в `source_data` ложится
 *      метка `escalated_to_admin` + `escalated_at`, а СТАТУС НЕ МЕНЯЕТСЯ. Прежний
 *      код ставил `contacted` — «связались», хотя с человеком никто не говорил,
 *      и заявка пропадала у сторожа лидов и из «ждёт ответа» (П1 11.12).
 *
 * `?dryRun=1` (или `?dry_run=1`) — только список кандидатов (номера и число):
 * ничего не отправляется, база не меняется, аренду и отметку прогона не берёт.
 * Нужен перед выкладкой и для проверки потолка возраста.
 *
 * Защита: заголовок Authorization: Bearer <CRON_SECRET>
 *          или query-параметр ?secret=<CRON_SECRET>
 *
 * Запуск: cron-job.org каждые 30 минут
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
import { tripFactsOf, tripRequestLines } from '@/lib/planner/trip-request-lines';
import { redactPII } from '@/lib/security/pii-redact';
import { pickNextOperator } from '@/lib/leads/next-operator';
import { offerOrderDay } from '@/lib/tours/offer-order';
import { LEAD_CLIENT_CANCELLED } from '@/lib/types/statuses';
import { claimCronWindow, shouldRun, leaseSkipBody } from '@/lib/agents/cron-lease';
import { recordCronRun } from '@/lib/agents/cron-heartbeat';
import { publicPartnerSql } from '@/lib/partners/test-profile';

export const dynamic = 'force-dynamic';

/** Ключ в agent_run_history и в аренде окна. */
const AGENT_ID = 'leads-followup';
/** Окно аренды = период расписания (cron-job.org и супервизор start.js, каждые 30 минут). */
const WINDOW_MIN = 30;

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
  notified_operators?: string[];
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

// ── Утилиты ───────────────────────────────────────────────────────────────────

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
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

  // Пробный прогон идёт до аренды: окно он не занимает, отметки в журнал не пишет.
  if (!dryRun) {
    const lease = await claimCronWindow(AGENT_ID, WINDOW_MIN, 'external');
    if (!shouldRun(lease)) return NextResponse.json(leaseSkipBody(AGENT_ID, WINDOW_MIN));
  }
  const t0 = Date.now();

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
        lead_ids: leadsRes.rows.map((r) => r.id),
      });
    }

    if (leadsRes.rows.length === 0) {
      recordCronRun(AGENT_ID, t0, 'success', { items: 0 });
      return NextResponse.json({ ok: true, processed: 0, message: 'Нет лидов для обработки' });
    }

    // Диагностика: у скольких операторов есть адрес в MAX (ПД идут туда) и у
    // скольких — только Telegram (тогда придёт заглушка без имени и телефона).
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
    // Сообщения, которые не дошли ни в MAX, ни в Telegram: заявка при этом уже
    // помечена как отданная (прежнее поведение), поэтому прогон — `partial`, а не «успех».
    let undelivered = 0;
    // День жребия — календарная дата Камчатки, одна на весь прогон.
    const lotDay = offerOrderDay();

    for (const lead of leadsRes.rows) {
      const sd: LeadSourceData = lead.source_data ?? {};
      // Заявку на машину перевозчика и на прокат автомобиля другому партнёру
      // не отдаём ни по одной ветке (#2447, 23.10): выборка их уже не берёт, а
      // здесь — на случай, если выборку поправят.
      if (addressedToPartnerOnly(sd, lead.pd_consent_version)) continue;
      const interests = sd.interests ?? [];
      // Адресат, отказавшийся от заявки на большую группу, её второй раз не получает.
      const alreadyNotified = [...(sd.notified_operators ?? []), ...(lead.addressee_slug ? [lead.addressee_slug] : [])];
      // Клиент мог отменить заявку, пока прогон шёл по списку (1427): выборка
      // отменённых не берёт, но между ней и этой строкой — отправки по прежним
      // заявкам. Отменённую не передаём никому: её имя и телефон другим
      // операторам уже не нужны.
      const { rows: [alive] } = await pool.query<{ ok: boolean }>(
        `SELECT TRUE AS ok FROM leads WHERE id = $1 AND status <> $2`, [lead.id, LEAD_CLIENT_CANCELLED],
      );
      if (!alive) continue;
      if (lead.addressee_slug) {
        // Заявка становится ничейной (слово владельца 08.11): кабинет оператора
        // видит свои и ничейные лиды (lib/leads/ownership), и следующий оператор
        // по кнопке «Открыть в CRM» иначе получил бы «не найден». Первое действие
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
      const followupCount = sd.followup_count ?? 0;

      // ── Ищем следующего операторa с подходящими активностями ──────────────
      // Запросы отдают ВСЕХ подходящих, без LIMIT и без ORDER BY: кто из них
      // следующий, решает жребий дня компании (lib/leads/next-operator). До
      // 12.11 стоял LIMIT 1 без порядка — первая строка базы, то есть один и
      // тот же оператор изо дня в день.
      let nextOperator: OperatorMatch | null = null;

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
          [interests, alreadyNotified]
        );
        nextOperator = pickNextOperator(opRes.rows, lotDay);
      }

      // Fallback: если нет интересов или не нашли по интересам — любой ОПЕРАТОР
      // не из списка. До 09.10 условия на категорию не было, и имя с телефоном
      // туриста могли уйти владельцу жилья, прокату или гиду — с кнопкой в
      // кабинет оператора, которую они не откроют.
      if (!nextOperator) {
        const fallbackRes = await pool.query<OperatorMatch>(
          `SELECT p.id::text AS id, p.name, p.slug, p.telegram_chat_id, u_reach.telegram_id AS user_telegram_id,
                  p.max_chat_id::text AS max_chat_id
           FROM partners p
           LEFT JOIN users u_reach ON u_reach.id = p.user_id
           WHERE p.category = 'operator'
             AND ${publicPartnerSql('p')}
             AND (p.max_chat_id IS NOT NULL OR p.telegram_chat_id IS NOT NULL OR u_reach.telegram_id IS NOT NULL)
             AND NOT (p.slug = ANY($1))`,
          [alreadyNotified]
        );
        nextOperator = pickNextOperator(fallbackRes.rows, lotDay);
      }

      if (nextOperator) {
        // ── Уведомляем следующего оператора ───────────────────────────────
        const attempt = followupCount + 1;
        const head = attempt === 1
          ? '<b>Напоминание: горячий лид</b>'
          : `<b>Повторное уведомление (попытка ${attempt})</b>`;
        // Даты, состав, пожелания из анкеты и план — те же строки, что видел
        // турист в сводке формы (проверка сценариев 07.11): прежде оператор
        // получал имя, телефон, интересы и даты — без группы, плана и «без
        // катеров». Персональных данных в строках нет: они идут и в заглушку.
        const facts = [
          interests.length > 0 ? `<b>Интересы:</b> ${esc(interests.join(', '))}` : '',
          // Заявка на большую группу после отказа исполнителя тура (08.11):
          // чей тур и чей отказ — не называется, только группа и дата.
          sd.group_over_seats === true
            ? `<b>Группа:</b> ${esc(String(sd.participants ?? '?'))} чел.${typeof sd.date === 'string' ? `, ${esc(sd.date)}` : ''} — исполнитель выбранного тура не смог взять всю группу`
            : '',
          ...tripRequestLines(tripFactsOf(sd)).slice(0, 12).map((line) => esc(line)),
        ].filter(Boolean);

        const msgLines = [
          head,
          '',
          `<b>Имя:</b> ${esc(lead.name)}`,
          `<b>Телефон:</b> ${esc(lead.phone)}`,
          ...facts,
          '',
          'Турист ещё не получил ответа — свяжитесь с ним.',
        ].join('\n');

        const stubLines = [
          head,
          '',
          `Заявка <code>${esc(lead.id)}</code> ждёт ответа.`,
          // Поля анкеты и плана — свободный ввод публичной формы: в Telegram
          // только сквозь чистку, телефон и почта оттуда не уходят.
          ...facts.map((line) => redactPII(line)),
          '',
          'Имя и телефон — в MAX и в кабинете: в Telegram они не передаются.',
        ].join('\n');

        const reach = reachFrom(nextOperator);
        const opRes2 = await sendPdAlert({
          text: msgLines,
          stub: stubLines,
          buttons: [{ text: 'Открыть в CRM', url: `${getPublicBaseUrl()}/hub/operator/leads/${lead.id}` }],
          to: { maxChatId: reach.maxChatId, telegramChatId: reach.telegramChatId },
        });
        if (!opRes2.delivered) {
          undelivered++;
          console.error(`[cron/leads-followup] ${nextOperator.slug}: ПД не доставлены (${opRes2.channel}) — ${opRes2.reason}`);
        }

        // ── Обновляем source_data ──────────────────────────────────────────
        const newNotified = [...alreadyNotified, nextOperator.slug];
        await pool.query(
          `UPDATE leads
           SET source_data = source_data || $1::jsonb,
               updated_at  = NOW()
           WHERE id = $2`,
          [
            JSON.stringify({
              notified_operators: newNotified,
              followup_count: attempt,
              last_followup: new Date().toISOString(),
            }),
            lead.id,
          ]
        );

      } else {
        // ── Операторы кончились — эскалация к admin ────────────────────────
        noOperators++;
        escalated++;
        const admFacts = [
          interests.length > 0 ? `<b>Интересы:</b> ${esc(interests.join(', '))}` : '',
          ...tripRequestLines(tripFactsOf(sd)).slice(0, 12).map((line) => esc(line)),
          `<b>Уведомлений отправлено:</b> ${followupCount}`,
        ].filter(Boolean);

        const admRes = await sendPdAlert({
          text: [
            '<b>Лид без ответа — нужна ручная обработка</b>',
            '',
            `<b>Имя:</b> ${esc(lead.name)}`,
            `<b>Телефон:</b> ${esc(lead.phone)}`,
            ...admFacts,
            '',
            'Свободных операторов не осталось.',
            `<code>${esc(lead.id)}</code>`,
          ].join('\n'),
          stub: [
            '<b>Лид без ответа — нужна ручная обработка</b>',
            '',
            `Заявка <code>${esc(lead.id)}</code>.`,
            ...admFacts.map((line) => redactPII(line)),
            '',
            'Свободных операторов не осталось. Имя и телефон — в MAX и в кабинете.',
          ].join('\n'),
          buttons: [{ text: 'CRM лиды', url: `${getPublicBaseUrl()}/hub/operator/leads/${lead.id}` }],
        });
        if (!admRes.delivered) {
          undelivered++;
          console.error(`[cron/leads-followup] эскалация ${lead.id}: ПД не доставлены (${admRes.channel}) — ${admRes.reason}`);
        }

        // Эскалация — только метка, СТАТУС НЕ ТРОГАЕМ (П1, 11.12). Раньше здесь
        // ставилось `contacted`: «связались», хотя с человеком не говорил никто,
        // и заявка выпадала из сторожа лидов и из «ждёт ответа». Метка
        // `escalated_to_admin` держит заявку вне добивки (followup-scope), а
        // `escalated_at` — когда это случилось. Отмену клиента не затираем
        // (1427): условие на статус; событие в ленту — только когда метка легла.
        const marked = await pool.query(
          `UPDATE leads
           SET source_data = source_data || $1::jsonb,
               updated_at  = NOW()
           WHERE id = $2 AND status <> $3`,
          [
            JSON.stringify({
              followup_count: followupCount + 1,
              last_followup: new Date().toISOString(),
              escalated_to_admin: true,
              escalated_at: new Date().toISOString(),
            }),
            lead.id,
            LEAD_CLIENT_CANCELLED,
          ]
        );
        if ((marked.rowCount ?? 0) > 0) {
          await recordSourceEventQuietly({
            kind: 'change', sourceKind: 'lead', sourceId: lead.id, actorKind: 'system',
            title: 'Заявка передана менеджеру Ведара: свободных операторов не осталось',
            payload: { escalated_to_admin: true, followup_count: followupCount + 1 },
          });
        }
      }

      processed++;
    }

    recordCronRun(AGENT_ID, t0, undelivered > 0 ? 'partial' : 'success', {
      items: processed,
      error: undelivered > 0 ? `не доставлено ${undelivered} сообщений` : undefined,
      metadata: { escalated_to_admin: escalated, no_operator_found: noOperators, undelivered, max_age_days: maxAgeDays },
    });

    return NextResponse.json({
      ok: true,
      processed,
      undelivered,
      max_age_days: maxAgeDays,
      escalated_to_admin: escalated,
      no_operator_found: noOperators,
      leads_found: leadsRes.rows.length,
      operators_total: Number(diag.total),
      operators_with_telegram: Number(diag.with_telegram),
      operators_with_max: Number(diag.with_max),
      warning: Number(diag.with_max) === 0
        ? 'Ни у одного оператора нет max_chat_id — имя и телефон туриста им не уходят, приходит только заглушка. Привяжите оператора к MAX.'
        : Number(diag.with_max) + Number(diag.with_telegram) === 0
          ? 'Ни один оператор не достижим ни в MAX, ни в Telegram — все лиды эскалируются к admin.'
          : null,
    });

  } catch (err) {
    // §4.0: отказ не глушится — имя проверки и SQLSTATE в лог, без строк лида.
    console.error(`[leads-followup] не выполнился: sqlstate=${sqlState(err)}`, err instanceof Error ? err.message : err);
    recordCronRun(AGENT_ID, t0, 'failed', { error: `sqlstate=${sqlState(err)}` });
    return NextResponse.json({ ok: false, error: 'Internal error' }, { status: 500 });
  }
}
