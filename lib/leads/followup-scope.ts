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

/** Условия отбора — одни на список прогона (`FOLLOWUP_LEADS_SQL`) и на счёт всех подходящих (`FOLLOWUP_LEADS_COUNT_SQL`). */
const FOLLOWUP_LEADS_WHERE = `((status = ANY($4::text[]) AND operator_id IS NULL AND ${LEAD_STILL_IN_QUEUE_AGE_SQL})
          OR (status IN (${GROUP_HANDOFF_STATUSES.map((s) => `'${s}'`).join(', ')}) AND ${GROUP_DECLINED_LEAD_SQL}))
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
     AND NOT ${WIDGET_CHAT_PSEUDO_LEAD_SQL}`;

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
         (SELECT ${partnerQueueKeySql('p')} FROM partners p WHERE p.id = leads.operator_id) AS addressee_slug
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
 * (`LEAD_IN_WORK_MIN`; числом в параметре, а не подстановкой в текст запроса).
 * Параметры собирает `takeLeadParams`.
 */
export const TAKE_LEAD_INTO_WORK_SQL = `
  UPDATE leads
     SET ${mergeSourceDataSql(`jsonb_build_object('followup_started_at', ${isoStampSql('NOW()')})`)}
   WHERE id = $1 AND status = ANY($2::text[]) AND ($3::boolean OR operator_id IS NULL)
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
export function takeLeadParams(leadId: string, afterAddresseeDecline: boolean): [string, string[], boolean, number] {
  return [
    leadId,
    afterAddresseeDecline ? [...GROUP_HANDOFF_STATUSES] : [...UNATTENDED_LEAD_STATUSES],
    afterAddresseeDecline,
    LEAD_IN_WORK_MIN,
  ];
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
