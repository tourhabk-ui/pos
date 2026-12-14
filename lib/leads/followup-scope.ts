/**
 * lib/leads/followup-scope.ts — какие лиды крон добивки
 * (`/api/cron/leads-followup`) вправе передать другому партнёру.
 *
 * Только лиды БЕЗ адресата (`operator_id IS NULL`): подбор через Кузьмича,
 * бота, `create_lead`. Человек просил найти ему тур, и «следующий свободный
 * оператор» — ровно то, о чём он просил. Решение владельца 13.10: «да, только
 * без адресата» (#2447).
 *
 * Заявка, адресованная партнёру, остаётся у адресата: заявка на его тур
 * (`create_booking_request`), на машину перевозчика (`request_charter`, форма
 * `/transfers/[slug]`), письмо со страницы оператора. Человек давал согласие
 * на передачу ЕМУ. До 13.10 отбор брал все `new` старше 2 часов, и через
 * 2 часа без ответа заявка на тур уходила оператору с той же активностью, то
 * есть конкуренту, а заявка на машину — туроператору «по интересам» или любому
 * с привязанным мессенджером. Без ответа адресованную заявку видят сторож лидов
 * (watchdog, «лиды >2ч» — все лиды, с адресатом и без) и кабинет адресата.
 *
 * Заявку на машину (`source_data.kind = 'charter'`, согласие на «передачу
 * перевозчику», версия `PD_CONSENT_CARRIER_VERSION`) отбор исключает ещё и по
 * роду: у `leads.operator_id` внешний ключ `ON DELETE SET NULL` (миграция 083),
 * и заявка удалённого перевозчика без этого замка стала бы «без адресата».
 * Машину туроператор не даст, а согласие человека его не покрывает.
 *
 * Тем же замком закрыта заявка на прокат автомобиля (23.10, витрина
 * /car-rental, схема 1317): `source_data.kind = 'car_rental'`, согласие на
 * «передачу прокату автомобилей», версия `PD_CONSENT_RENTAL_VERSION`. Машину
 * без водителя туроператор не сдаст, а согласие человека называло прокат, а не
 * его.
 *
 * Часть поездки, которую ведёт менеджер (`source_data.kind = 'trip_manager'`,
 * разбор 06.11): `create_trip_request` отдаёт менеджеру одной заявкой машину
 * без выбранного перевозчика и жильё на подбор. Адресата у такой заявки нет,
 * но это не подбор тура: туроператор не даст ни машины, ни комнаты, а
 * согласие человека называло туроператора лишь потому, что общей версии
 * «партнёрам поездки» нет. До этой правки через 2 часа без ответа крон
 * отдавал имя и телефон первому попавшемуся туроператору (проба на
 * PostgreSQL). Без ответа такую заявку видит сторож лидов, как и любую.
 *
 * Исключение второе — адресат молчит сутки рабочего времени (24 часа без
 * тихих 21:00–09:00 по Камчатке): правило 2 владельца 11.12 («если лид,
 * адресованный одной компании, без ответа 24 часа — передавать другим
 * компаниям автоматически»), «да» 14.12. Заявка уходит другим компаниям той же
 * очередью и жребием дня (`ADDRESSEE_SILENT_LEAD_SQL`, `HAND_OFF_SILENT_ADDRESSEE_SQL`).
 * Роды «только одному партнёру» (машина, прокат, часть поездки менеджера) не
 * уходят и по этой ветке.
 *
 * Псевдолиды чата виджета (первое сообщение посетителя без телефона и
 * согласия, записанные до 15.10) — не заявки вовсе: отбор их не берёт
 * (`lib/leads/widget-chat-pseudo`, аудит 15.10, WID-safety).
 *
 * Сторожа: tests/integration/leads-followup.pg.test.ts и
 * tests/integration/car-rental.pg.test.ts (отбор и крон целиком на настоящем
 * PostgreSQL), tests/unit/leads-followup-charter.test.ts (цикл крона
 * пропускает заявку на машину и на прокат, даже если отбор её отдал).
 */
import { PD_CONSENT_CARRIER_VERSION, PD_CONSENT_RENTAL_VERSION } from '@/lib/legal/pd-consent';
import { LEAD_ANSWER_DATE_SQL } from '@/lib/requests/answer-date';
import { WIDGET_CHAT_PSEUDO_LEAD_SQL } from '@/lib/leads/widget-chat-pseudo';
import { UNATTENDED_LEAD_STATUSES } from '@/lib/types/statuses';
import { mergeSourceDataSql, partnerQueueKeySql } from '@/lib/leads/followup-state';
import { QUIET_FROM_HOUR, QUIET_TO_HOUR } from '@/lib/crm/reminder-schedule';
import { LEAD_RELEASED_SQL } from '@/lib/leads/contact-verify';

/**
 * Роды заявок, адресованных одному партнёру по роду товара: другим партнёрам
 * они не передаются ни при каком адресате.
 */
export const PARTNER_ONLY_LEAD_KINDS = ['charter', 'car_rental'] as const;

/** Род лида — часть поездки, которую ведёт менеджер (create_trip_request). */
export const TRIP_MANAGER_LEAD_KIND = 'trip_manager';

/** Роды, которые крон добивки не передаёт другим партнёрам ни при каком адресате. */
export const NOT_FOR_OTHER_PARTNERS_KINDS: readonly string[] = [...PARTNER_ONLY_LEAD_KINDS, TRIP_MANAGER_LEAD_KIND];

/**
 * Исключение из «только без адресата» — одно (слово владельца 08.11): заявка
 * на группу больше, чем тур берёт на выезд (`source_data.group_over_seats`,
 * lib/mcp/booking-capacity), от которой адресат отказался — кнопкой «Нет мест»
 * или отказом с причиной (`partner_incoming_answers`, 1334). Владелец на
 * вопрос «отдавать ли её другим операторам»: «Да, после „Не могу“». Без ответа
 * адресата она остаётся у него, как любая адресованная. Согласие человека —
 * «передачу туроператору для связи по заявке» (PD_CONSENT_TEXT): получатель
 * не назван поимённо, и добивка заявок без адресата стоит на том же тексте.
 *
 * Ответ — на ТЕКУЩУЮ дату заявки (1422): «Нет мест» на прежнюю дату, после
 * которой человек сам выбрал другую, о новой ничего не говорит, и заявка на
 * новую дату ждёт ответа адресата. Отказ по погоде или безопасности группу
 * дальше не передаёт (слово владельца 11.11, план, вопрос 3): на ту же дату
 * другой оператор того же вида туров поехал бы в ту же погоду — человеку
 * предлагаются только проверенно безопасные варианты, а не передача.
 */
export const GROUP_DECLINED_LEAD_SQL = `(
       COALESCE(source_data->>'group_over_seats', '') = 'true'
       AND operator_id IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM partner_incoming_answers a
          WHERE a.subject_kind = 'lead' AND a.subject_id = leads.id::text
            AND a.partner_id = leads.operator_id AND a.answer IN ('no_seats', 'decline')
            AND a.decline_reason IS DISTINCT FROM 'weather'
            AND a.subject_date IS NOT DISTINCT FROM ${LEAD_ANSWER_DATE_SQL('leads')}
       )
     )`;

/**
 * Статусы, в которых заявку на группу после отказа адресата берёт добивка.
 * Те же, в которых вид заявки обещает человеку «заявку увидят другие
 * операторы» (lib/mcp/request-status: после «Нет мест» — любой, кроме
 * взятого человеком, после «Отказать» — `lost`), и об этом ему уходит
 * сообщение (answer-notice). До ревью 2б добивка брала только `new`, а
 * конвейер разбора (leads-process) за полчаса переводит заявку в
 * `ai_qualified` — и обещание не исполнялось никогда, пока работает ИИ.
 *
 * `ai_processing` не берётся намеренно: его держит конвейер секунды, и
 * сброс адресата посреди разбора он затёр бы своим `ai_qualified`; заявку в
 * этом статусе добивка возьмёт следующим прогоном.
 */
export const GROUP_HANDOFF_STATUSES = ['new', 'ai_qualified', 'lost'] as const;

/**
 * Возраст, старше которого добивка заявку НЕ НАЧИНАЕТ (П1, разбор 11.12). После
 * выкладки П1 в базе лежат заявки недель и месяцев давности, до которых никто
 * не дошёл: без потолка первый же прогон разослал бы их операторам разом, и
 * человеку, оставившему заявку в октябре, позвонили бы «по горячему лиду».
 * Давние заявки смотрит человек (сторож лидов, кабинет), а не рассылка.
 * Заявку, которую очередь уже ведёт, потолок не обрывает — см.
 * `LEAD_STILL_IN_QUEUE_AGE_SQL`. Крон принимает `?maxAgeDays=N` (1–60), по
 * умолчанию — это число.
 */
export const LEAD_FOLLOWUP_MAX_AGE_DAYS = 14;
const LEAD_FOLLOWUP_MAX_AGE_LIMIT_DAYS = 60;

/** Потолок возраста из query-параметра: не число и выход за 1–60 — по умолчанию/по краю. */
export function followupMaxAgeDays(raw: string | null | undefined): number {
  if (raw === null || raw === undefined || raw.trim() === '') return LEAD_FOLLOWUP_MAX_AGE_DAYS;
  const n = Number(raw);
  if (!Number.isFinite(n)) return LEAD_FOLLOWUP_MAX_AGE_DAYS;
  return Math.min(LEAD_FOLLOWUP_MAX_AGE_LIMIT_DAYS, Math.max(1, Math.floor(n)));
}

/**
 * Отметка очереди «когда заявку трогали в последний раз» — в том виде, в каком
 * очередь её пишет: `new Date().toISOString()`, 24 знака, UTC, миллисекунды.
 */
const LAST_FOLLOWUP_WRITTEN = `'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'`;

/** Момент базы в виде отметки очереди — для сравнения с ней текстом. */
const isoStampSql = (moment: string): string =>
  `to_char((${moment}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/**
 * «Очередь не трогала заявку последние два часа» — без приведения типов.
 *
 * `source_data` публичной формы — свободный ввод, а прежнее условие приводило
 * ключи к `timestamptz` и `boolean`. Одна строка с `last_followup: "вчера"`
 * роняла ВЕСЬ отбор (22007), причём не обязательно своя: приведение считается
 * и у заявки, которую давно взяла компания. Очередь вставала для всех на срок
 * до потолка возраста (проверка 11.12 на настоящем PostgreSQL). Тот же приём,
 * что у даты заявки (`lib/requests/answer-date`): значение не того вида —
 * «не записано», а не ошибка на весь запрос.
 *
 * Отметки одной ширины и в UTC сравниваются как текст, побайтно
 * (`COLLATE "C"`): порядок строк совпадает с порядком времён. Отметку другого
 * вида отбор читает как «не трогали»: очередь обработает заявку и перезапишет
 * отметку своей.
 */
export const NOT_FOLLOWED_UP_LATELY_SQL = `(
       COALESCE(source_data->>'last_followup', '') !~ ${LAST_FOLLOWUP_WRITTEN}
       OR (source_data->>'last_followup') COLLATE "C" < ${isoStampSql(`NOW() - INTERVAL '2 hours'`)}
     )`;

/**
 * «Заявка для очереди ещё не устарела» — потолок возраста ($3, дней).
 *
 * Потолок отсекает заявку, которой очередь не занималась: её создали давно, и
 * предлагать её компаниям поздно. Заявку, которую очередь ведёт, он не
 * отсекает: её путь кончается у менеджера, а не молчанием. «Ведёт» — одно из
 * трёх:
 *   - очередь касалась её за последние $3 дней (`last_followup`): предложила
 *     компании или пробовала отдать менеджеру. Без этого заявка, которую не
 *     удалось доставить менеджеру, на пятнадцатый день выпадала из очереди
 *     молча;
 *   - очередь брала её в работу за последние $3 дней (`followup_started_at`).
 *     Прогон, у которого три чата подряд не приняли сообщение, а компании ещё
 *     остались, `last_followup` не пишет — заявка должна вернуться следующим
 *     прогоном, а не через два часа. Взятая на тринадцатом дне и не принятая
 *     тремя чатами, без этого условия она выпадала из очереди без следа; так
 *     же — заявка, на которой прогон упал сразу после взятия (ревью 11.12);
 *   - от неё за последние $3 дней отказался адресат (`partner_incoming_answers`).
 *     Заявку на большую группу отказ освобождает, и дальше она идёт без
 *     адресата. С потолком от создания заявка старше потолка после отказа не
 *     уходила никому — ни компаниям, ни менеджеру, — а человеку уже сказано
 *     «заявку на группу увидят другие операторы» (проверка 11.12; до П1 потолка
 *     не было, и передача работала).
 *
 * Отметка читается текстом и только своего вида, как в
 * `NOT_FOLLOWED_UP_LATELY_SQL`: значение другого вида — «очередь не касалась».
 */
export const LEAD_STILL_IN_QUEUE_AGE_SQL = `(
       created_at > NOW() - make_interval(days => $3::int)
       OR (COALESCE(source_data->>'last_followup', '') ~ ${LAST_FOLLOWUP_WRITTEN}
           AND (source_data->>'last_followup') COLLATE "C" > ${isoStampSql(`NOW() - make_interval(days => $3::int)`)})
       OR (COALESCE(source_data->>'followup_started_at', '') ~ ${LAST_FOLLOWUP_WRITTEN}
           AND (source_data->>'followup_started_at') COLLATE "C" > ${isoStampSql(`NOW() - make_interval(days => $3::int)`)})
       OR EXISTS (
         SELECT 1 FROM partner_incoming_answers r
          WHERE r.subject_kind = 'lead' AND r.subject_id = leads.id::text
            AND r.answer IN ('no_seats', 'decline')
            AND r.created_at > NOW() - make_interval(days => $3::int)
       )
     )`;

/**
 * Сколько рабочих часов адресат держит заявку без ответа (слово владельца
 * 11.12, правило 2: «если лид, адресованный одной компании, без ответа 24 часа —
 * передавать другим компаниям автоматически»; «да» 14.12). Часы — рабочие:
 * тихие часы 21:00–09:00 по Камчатке (lib/crm/reminder-schedule, #4335) не
 * считаются, как и у напоминаний: заявка, пришедшая в 20:00, не уходит
 * конкуренту в 20:00 следующего дня — у адресата из этих суток была ночь.
 */
export const ADDRESSEE_REPLY_WORKING_HOURS = 24;

/** Причина передачи от молчащего адресата — в `source_data.handed_off_reason` и в журнал заявки. */
export const ADDRESSEE_SILENT_REASON = 'no_reply_24h';

/**
 * Рабочее время по Камчатке между двумя моментами базы — интервалом SQL.
 *
 * Сумма по календарным суткам Камчатки пересечения [from, to] с дневным
 * окном QUIET_TO_HOUR..QUIET_FROM_HOUR (09:00–21:00). Пояс берётся у базы по
 * имени, а не числом. `from` позже `to` — ноль. Выражение без параметров: его
 * можно поставить и в отбор, и в условие записи, где номера параметров свои.
 */
export function kamchatkaWorkingTimeSql(from: string, to: string): string {
  const f = `((${from}) AT TIME ZONE 'Asia/Kamchatka')`;
  const t = `((${to}) AT TIME ZONE 'Asia/Kamchatka')`;
  return `(SELECT COALESCE(SUM(GREATEST(
              LEAST(${t}, wd.d + make_interval(hours => ${QUIET_FROM_HOUR}))
              - GREATEST(${f}, wd.d + make_interval(hours => ${QUIET_TO_HOUR})),
              INTERVAL '0')), INTERVAL '0')
     FROM generate_series(date_trunc('day', ${f}), date_trunc('day', ${t}), INTERVAL '1 day') AS wd(d))`;
}

/**
 * Адресат молчит сутки рабочего времени (правило 2 владельца, 11.12; «да»
 * 14.12). Заявка адресована компании (`operator_id`), с её создания прошло
 * `ADDRESSEE_REPLY_WORKING_HOURS` рабочих часов, а адресат ничего не сделал:
 *   - статус заявки — без ответа человека (проверяет ветка отбора и взятие в
 *     работу): «связались», «отказ», бронь меняют статус;
 *   - брони по заявке нет;
 *   - кнопкой в чате адресат не отвечал — ЛЮБЫМ ответом, и «Нет мест» тоже: это
 *     ответ, а не молчание (большую группу после «Нет мест» передаёт своя ветка,
 *     `GROUP_DECLINED_LEAD_SQL`);
 *   - в переписке по заявке адресат не писал (`request_messages.author =
 *     'owner'` — то же, что «ответил» у смены даты, lib/requests/my-trip-date);
 *   - адресатом его сделала сама заявка: дверь создания (lib/leads/create)
 *     ставит `addressed_at_creation`, когда адресат назначен при записи. Отметки
 *     нет у взятой в кабинете ничейной и у заявок до этого правила — по ветке
 *     они не уходят: «Взять заявку» уже действие, и счёт от `created_at` снимал
 *     бы заявку с только что взявшей компании (ревью Bugbot #4338). Заявка,
 *     однажды освобождённая (`handed_off_from`, `declined_by`) и затем взятая
 *     (`claimed_at`, lib/leads/owner-lead-status), отметку создания несёт, но
 *     у нового хозяина её тоже не снимают.
 * Согласие на передачу записано: без него заявка остаётся у адресата и у
 * сторожа лидов.
 *
 * Выражение без параметров и читает строку `leads` без псевдонима.
 */
export const ADDRESSEE_SILENT_LEAD_SQL = `(
       operator_id IS NOT NULL
       AND COALESCE(pd_consent_version, '') <> ''
       AND NOT EXISTS (SELECT 1 FROM operator_bookings ob_s WHERE ob_s.lead_id = leads.id AND ob_s.deleted_at IS NULL)
       AND NOT EXISTS (
         SELECT 1 FROM partner_incoming_answers pa_s
          WHERE pa_s.subject_kind = 'lead' AND pa_s.subject_id = leads.id::text AND pa_s.partner_id = leads.operator_id
       )
       AND NOT EXISTS (SELECT 1 FROM request_messages rm_s WHERE rm_s.lead_id = leads.id AND rm_s.author = 'owner')
       AND COALESCE(source_data->>'addressed_at_creation', '') = 'true'
       AND COALESCE(source_data->>'claimed_at', '') = ''
       AND COALESCE(source_data->>'declined_by', '') = ''
       AND COALESCE(source_data->>'handed_off_from', '') = ''
       AND ${LEAD_RELEASED_SQL}
       AND ${kamchatkaWorkingTimeSql('COALESCE(leads.contact_verified_at, leads.created_at)', 'NOW()')} >= make_interval(hours => ${ADDRESSEE_REPLY_WORKING_HOURS})
     )`;

/** Заявка на группу после отказа адресата — её ветка отбора (статусы и отказ). */
const GROUP_HANDOFF_BRANCH_SQL = `(status IN (${GROUP_HANDOFF_STATUSES.map((s) => `'${s}'`).join(', ')}) AND ${GROUP_DECLINED_LEAD_SQL})`;

/** Условия отбора — одни на список прогона (`FOLLOWUP_LEADS_SQL`) и на счёт всех подходящих (`FOLLOWUP_LEADS_COUNT_SQL`). */
const FOLLOWUP_LEADS_WHERE = `((status = ANY($4::text[]) AND operator_id IS NULL AND ${LEAD_STILL_IN_QUEUE_AGE_SQL})
          OR ${GROUP_HANDOFF_BRANCH_SQL}
          OR (status = ANY($4::text[]) AND created_at > NOW() - make_interval(days => $3::int) AND ${ADDRESSEE_SILENT_LEAD_SQL}))
     AND (status <> 'ai_processing' OR updated_at < NOW() - INTERVAL '30 minutes')
     AND created_at < NOW() - INTERVAL '2 hours'
     AND ${NOT_FOLLOWED_UP_LATELY_SQL}
     AND COALESCE(source_data->>'escalated_to_admin', '') <> 'true'
     AND is_self = FALSE
     AND COALESCE(source_data->>'kind', '') <> 'charter'
     AND COALESCE(source_data->>'kind', '') <> 'car_rental'
     AND COALESCE(source_data->>'kind', '') <> '${TRIP_MANAGER_LEAD_KIND}'
     AND COALESCE(pd_consent_version, '') <> $1
     AND COALESCE(pd_consent_version, '') <> $2
     AND NOT ${WIDGET_CHAT_PSEUDO_LEAD_SQL}
     AND ${LEAD_RELEASED_SQL}`;

/**
 * Заявку передала менеджеру ПРЕЖНЯЯ очередь и сама поставила ей «связались»
 * (до П1, 11.12): адресата нет, метка передачи есть, причины передачи
 * (`escalated_reason`, пишется с П1) нет. С человеком никто не говорил, и вид
 * заявки обещает «менеджер свяжется» (`atManager`, lib/mcp/request-status) —
 * значит, и напоминание менеджеру по ней уходит, а не закрывается как по
 * заявке, где связались (ревью 11.12). `alias` — таблица `leads`.
 */
export const legacyAtManagerSql = (alias: string): string => `(${alias}.status = 'contacted'
       AND ${alias}.operator_id IS NULL
       AND COALESCE(${alias}.source_data->>'escalated_to_admin', '') = 'true'
       AND COALESCE(${alias}.source_data->>'escalated_reason', '') = '')`;

/** Сколько заявок берёт один прогон очереди — самых давних из подходящих. */
export const FOLLOWUP_LEADS_PER_RUN = 20;

/**
 * Лиды для добивки: без ответа человека (`UNATTENDED_LEAD_STATUSES` — `new`,
 * `ai_processing`, `ai_qualified`) старше 2 часов, не устаревшие для очереди
 * (`LEAD_STILL_IN_QUEUE_AGE_SQL`), без адресата, без свежей добивки, не
 * отданные админу — и не заявки на машину или прокат, не псевдолиды чата
 * виджета и не своя проба владельца (`is_self`, 1145: «follow-up по нему не
 * шлётся» — настоящим компаниям её не предлагают). Плюс заявка на большую
 * группу после отказа адресата (выше) — без потолка возраста, как до П1:
 * обещание «увидят другие операторы» дано человеку в день отказа, а не в день
 * создания заявки.
 *
 * Ключи `source_data` читаются текстом, без приведения типов (см.
 * `NOT_FOLLOWED_UP_LATELY_SQL`): `escalated_to_admin` и `group_over_seats` —
 * сравнением с `'true'`, так же, как их читает вид заявки (lib/mcp/request-status).
 *
 * До П1 стоял один `status = 'new'`, а конвейер за секунды переводит лид в
 * `ai_qualified` — добивка не видела почти ни одной заявки (тот же урок, что у
 * сторожа лидов). `ai_processing` берётся, только если лид не трогали 30
 * минут: живой разбор конвейера (секунды) добивка не перебивает, а повисший —
 * подхватывает. «Не трогали» читается по `updated_at`, а его сдвигает любая
 * запись в строку — и самой очереди тоже (триггер `trg_leads_updated_at`).
 * Оговорка отсюда одна: повисшую заявку, о которой прогон не смог сообщить ни
 * одной компании (чаты не приняли, компании ещё есть), очередь берёт снова
 * следующим прогоном или через один, а не строго следующим.
 *
 * $1 — версия согласия «перевозчику», $2 — «прокату автомобилей», $3 — потолок
 * возраста, дней, $4 — статусы без ответа человека (`followupLeadsParams`).
 * `addressee_slug` — адресат такой заявки ключом очереди (`partnerQueueKeySql`:
 * slug, а у карточки без него — id): ему её второй раз не отдают. По голому
 * `slug` заявка адресата без него выбиралась каждым прогоном и молча
 * пропускалась — навсегда занимая место в окне отбора.
 */
export const FOLLOWUP_LEADS_SQL = `
  SELECT id::text, name, phone, source_data, pd_consent_version,
         (SELECT ${partnerQueueKeySql('p')} FROM partners p WHERE p.id = leads.operator_id) AS addressee_slug,
         (operator_id IS NOT NULL AND NOT ${GROUP_HANDOFF_BRANCH_SQL}) AS addressee_silent
    FROM leads
   WHERE ${FOLLOWUP_LEADS_WHERE}
   ORDER BY created_at ASC
   LIMIT ${FOLLOWUP_LEADS_PER_RUN}`;

/**
 * Сколько заявок подходит под отбор всего — без предела одного прогона. Для
 * пробного прогона (`?dryRun=1`): список номеров он отдаёт только тех, кого
 * возьмёт ближайший прогон, и без этого числа двадцать номеров читались как
 * «в очереди двадцать заявок», сколько бы их ни было (проверка 11.12).
 * Параметры те же, что у `FOLLOWUP_LEADS_SQL`.
 */
export const FOLLOWUP_LEADS_COUNT_SQL = `
  SELECT COUNT(*)::int AS total,
         (COUNT(*) FILTER (WHERE COALESCE(pd_consent_version, '') = ''))::int AS without_consent
    FROM leads
   WHERE ${FOLLOWUP_LEADS_WHERE}`;

/** Параметры `FOLLOWUP_LEADS_SQL`: $1–$2 согласия, $3 потолок возраста (дней), $4 статусы без ответа человека. */
export function followupLeadsParams(maxAgeDays: number = LEAD_FOLLOWUP_MAX_AGE_DAYS): [string, string, number, string[]] {
  return [PD_CONSENT_CARRIER_VERSION, PD_CONSENT_RENTAL_VERSION, maxAgeDays, [...UNATTENDED_LEAD_STATUSES]];
}

export const FOLLOWUP_LEADS_PARAMS: readonly [string, string, number, string[]] = followupLeadsParams();

/**
 * Сколько минут заявка, взятая прогоном в работу, закрыта для другого прогона.
 * Меньше периода расписания (30 минут): следующий плановый прогон её берёт.
 */
export const LEAD_IN_WORK_MIN = 15;

/**
 * Взять заявку в работу — одним запросом, перед любой отправкой.
 *
 * Аренда окна (`lib/agents/cron-lease`) разводит два планировщика только
 * внутри одного получаса: окна выровнены по :00 и :30. Вызов в 12:29:58 и
 * вызов в 12:30:01 занимают два разных окна и идут разом; при отказе базы
 * аренда пускает к работе обоих. Оба читали один список, и одна компания
 * получала одну заявку дважды (проба проверки 11.12 на настоящем PostgreSQL).
 *
 * Отметка `followup_started_at` ложится, только если её за последние
 * `LEAD_IN_WORK_MIN` минут не поставил другой прогон: второй UPDATE той же
 * строки ждёт первого и перечитывает условие, поэтому заявку берёт ровно один.
 *
 * Тем же запросом перепроверяется то, что за время прогона меняют люди и
 * конвейер разбора: между отбором и этой строкой — отправки по прежним
 * заявкам списка. Заявка должна оставаться в статусах, по которым её взял
 * отбор ($2), и без адресата — кроме заявки на группу после отказа адресата
 * ($3). Строки нет — заявку не трогаем: её ведёт другой прогон, её отменил
 * клиент, взяла компания, либо с человеком уже связались (менеджер отметил
 * «связались», конвейер отправил предложение).
 *
 * Тем же запросом перепроверяется и состояние очереди: заявку не трогали
 * последние два часа (`NOT_FOLLOWED_UP_LATELY_SQL`) и её не передали
 * менеджеру. Отбор читал их в начале прогона, а прогон, дошедший до заявки
 * позже чем через `LEAD_IN_WORK_MIN` минут после другого, работал по старому
 * снимку: слал заявку той же компании второй раз и второй раз отдавал её
 * менеджеру (ревью 11.12, проба на настоящем PostgreSQL). Запрос возвращает
 * `source_data` после взятия — по нему, а не по снимку отбора, прогон и
 * считает, кому заявку уже предлагали.
 *
 * Отметка — момент базы в виде отметок очереди, сравнение текстом и только
 * своего вида (как `NOT_FOLLOWED_UP_LATELY_SQL`).
 *
 * Время правки заявки (`updated_at`) взятие сдвигает, как любая запись в
 * строку: его ставит триггер базы `trg_leads_updated_at` на каждый UPDATE.
 * Отбор читает `updated_at` у одного статуса — `ai_processing` («разбор не
 * трогали 30 минут»), и после записи очереди такая заявка полчаса выглядит
 * свежей: см. оговорку у `FOLLOWUP_LEADS_SQL`.
 *
 * $1 — id заявки, $2 — статусы, в которых её ещё предлагают, $3 — true у
 * заявки на группу после отказа адресата: адресата она ещё несёт, его снимает
 * очередь, $4 — на сколько минут отметка закрывает заявку для другого прогона
 * (`LEAD_IN_WORK_MIN`; числом в параметре, а не подстановкой в текст запроса),
 * $5 — true у заявки молчащего адресата (правило 2 владельца, 11.12): взятие
 * ещё раз проверяет, что адресат так и не ответил (`ADDRESSEE_SILENT_LEAD_SQL`).
 * Параметры собирает `takeLeadParams`.
 */
export const TAKE_LEAD_INTO_WORK_SQL = `
  UPDATE leads
     SET ${mergeSourceDataSql(`jsonb_build_object('followup_started_at', ${isoStampSql('NOW()')})`)}
   WHERE id = $1 AND status = ANY($2::text[]) AND ($3::boolean OR operator_id IS NULL)
     AND ($5::boolean IS NOT TRUE OR ${ADDRESSEE_SILENT_LEAD_SQL})
     AND (COALESCE(source_data->>'followup_started_at', '') !~ ${LAST_FOLLOWUP_WRITTEN}
          OR (source_data->>'followup_started_at') COLLATE "C" < ${isoStampSql('NOW() - make_interval(mins => $4::int)')})
     AND ${NOT_FOLLOWED_UP_LATELY_SQL}
     AND COALESCE(source_data->>'escalated_to_admin', '') <> 'true'
  RETURNING source_data`;

/**
 * Параметры `TAKE_LEAD_INTO_WORK_SQL`. `afterAddresseeDecline` — заявка на
 * большую группу, от которой отказался адресат: в отборе у неё есть
 * `addressee_slug`, и статусы у неё свои (`GROUP_HANDOFF_STATUSES`).
 */
export function takeLeadParams(
  leadId: string, afterAddresseeDecline: boolean, addresseeSilent: boolean = false,
): [string, string[], boolean, number, boolean] {
  return [
    leadId,
    afterAddresseeDecline && !addresseeSilent ? [...GROUP_HANDOFF_STATUSES] : [...UNATTENDED_LEAD_STATUSES],
    afterAddresseeDecline || addresseeSilent,
    LEAD_IN_WORK_MIN,
    addresseeSilent,
  ];
}

/**
 * Снять заявку с молчащего адресата и записать это в журнал заявки — одной
 * командой (правило 2 владельца, 11.12; «да» 14.12). Адресат заявку не теряет
 * молча: в `lead_activity_log` ложится `handed_off_no_reply` — у кого она была
 * (id и ключ очереди) и через сколько рабочих часов; в `source_data` —
 * `handed_off_from`, `handed_off_at`, `handed_off_reason`. Заявка становится
 * ничейной, как после отказа адресата большой группы: следующий оператор по
 * кнопке «Открыть заявку» её откроет, а первое действие в кабинете делает её
 * своей — заявка у одной компании за раз (lib/leads/ownership, #4334).
 *
 * Молчание перепроверяется в самой записи (`ADDRESSEE_SILENT_LEAD_SQL`):
 * ответил адресат между взятием в работу и этой строкой — строки нет, заявка
 * остаётся у него. Статус не меняется.
 *
 * $1 — id заявки, $2 — ключ очереди адресата (`addressee_slug`), $3 —
 * `notified_operators` вместе с адресатом (jsonb), $4 — статусы без ответа человека.
 */
export const HAND_OFF_SILENT_ADDRESSEE_SQL = `
  WITH prev AS (
    SELECT id AS prev_id, operator_id AS prev_operator FROM leads WHERE id = $1 FOR UPDATE
  ), freed AS (
    UPDATE leads
       SET operator_id = NULL,
           ${mergeSourceDataSql(`jsonb_build_object(
             'handed_off_from', $2::text,
             'handed_off_at', ${isoStampSql('NOW()')},
             'handed_off_reason', '${ADDRESSEE_SILENT_REASON}',
             'notified_operators', $3::jsonb)`)},
           updated_at = NOW()
      FROM prev
     WHERE leads.id = prev.prev_id AND leads.status = ANY($4::text[]) AND ${ADDRESSEE_SILENT_LEAD_SQL}
    RETURNING leads.id, prev.prev_operator
  )
  INSERT INTO lead_activity_log (lead_id, actor, action, details)
  SELECT freed.id, 'system', 'handed_off_no_reply',
         jsonb_build_object('from_operator_id', freed.prev_operator::text, 'from', $2::text,
                            'reason', '${ADDRESSEE_SILENT_REASON}', 'working_hours', ${ADDRESSEE_REPLY_WORKING_HOURS})
    FROM freed
  RETURNING lead_id::text AS lead_id`;

/** Параметры `HAND_OFF_SILENT_ADDRESSEE_SQL`. */
export function handOffSilentParams(leadId: string, addresseeKey: string, notified: string[]): [string, string, string, string[]] {
  return [leadId, addresseeKey, JSON.stringify(notified), [...UNATTENDED_LEAD_STATUSES]];
}

/**
 * true — заявку другим партнёрам не передают: она адресована одному партнёру
 * по роду товара (машина перевозчика, прокат автомобиля) либо это часть
 * поездки, которую ведёт менеджер (`trip_manager`).
 */
export function addressedToPartnerOnly(
  sourceData: { kind?: unknown } | null | undefined,
  consentVersion: string | null | undefined,
): boolean {
  const kind = sourceData?.kind;
  if (typeof kind === 'string' && NOT_FOR_OTHER_PARTNERS_KINDS.includes(kind)) return true;
  return consentVersion === PD_CONSENT_CARRIER_VERSION || consentVersion === PD_CONSENT_RENTAL_VERSION;
}
