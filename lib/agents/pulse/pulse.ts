/**
 * «Пульс Ведара» — один список «что сломано / чего нет» на странице
 * «AI и автоматизации» (решение владельца «чтоб Ведар жил сам и развивался»).
 *
 * Это первый шаг петли самоулучшения, её «глаза»: Ведар сам собирает уже
 * существующие сигналы в одну таблицу из семи строк. Ничего не меняет на сайте,
 * не зовёт модель и никому ничего не отправляет. Чтение блока в базу не пишет.
 *
 * Этап 2.1 — память и приговор: раз в камчатские сутки отдельный роут
 * (`/api/cron/vedar-pulse-snapshot`) пишет одну строку журнала прогонов
 * с числами строк (`pulse-memory.ts`, `pulse-write.ts`). Блок сравнивает живое
 * число со снимком за семь дней до сегодня и выносит приговор одного из
 * четырёх исходов (`verdict.ts`). Какие строки судятся и по какому правилу —
 * `PULSE_JUDGE` ниже.
 *
 * Этап 2.3 — живость петли и очередь владельца: три строки, которые не
 * судятся (это тормоз петли, а не мерило). Две читаются из GitHub
 * (`pulse-github.ts`, кэш 30 минут), одна — правки туров на проверке.
 *
 * Этап 2.2 — судьба заявки: четыре строки о туристе и продавце. Заявки без
 * ответа дольше 48 часов (судится как перепись, пара — все заявки окна),
 * запросы мест, не отвеченные за 2 часа (судится как события, пара — все
 * запросы), отказы по причинам и «после отказа заявку взяла другая компания»
 * (не судятся). Правила «без ответа» — сторожа Watchdog, не свои.
 *
 * Только числа. Ни текстов туристов, ни сообщений ошибок, ни адресов, ни
 * названий туров и компаний, ни имён и хэшей посетителей — ни в ответе, ни в
 * логах, ни в кэше. Ключи агентов реестра (`scout-digest` и т. п.) — не ПД.
 *
 * «Нет данных» и 0 — разные исходы (§4.0): источник не прочитан — `value: null`
 * и запись в `unavailable`, нулём он не показывается. Перепись с нулевым входом
 * (вариантов маршрутов парков нет, туров на витрине нет, истории прогонов нет)
 * — тоже «нет данных», а не «всё хорошо».
 *
 * Модуль чистый (без пула БД): его типы и форматтеры импортирует клиент
 * панели. Чтение с таймаутом и точками сохранения — в `pulse-read.ts`.
 * Сторож: tests/unit/vedar-pulse.test.ts.
 */

import { CRON_REGISTRY } from '@/lib/agents/cron-registry';
import { findFruitlessCrons, FRUITLESS_RUNS_THRESHOLD, type CronOutcomeRow } from '@/lib/agents/cron-fruitless';
import { findFailingCrons } from '@/lib/agents/cron-failing';
import type { AbsentWhy, VerdictOutcome, VerdictReason, VerdictRule } from '@/lib/agents/pulse/verdict';
import { SKIP_REASON_LABELS } from '@/lib/agents/scout-skip-reasons';
import { PARK_STATUS_FRESH_HOURS } from '@/lib/parks/park-route-status';
import { DECLINE_REASONS, DECLINE_REASON_LABEL, isDeclineReason } from '@/lib/requests/decline-reasons';
import { UNATTENDED_LEAD_STATUSES } from '@/lib/types/statuses';
import { WIDGET_CHAT_PSEUDO_LEAD_SQL } from '@/lib/leads/widget-chat-pseudo';
import { LIVE_TOURIST, SUSPECTED_MIN_REPEATS, SUSPECTED_ROWS, suspectedCte } from '@/lib/analytics/suspected-bot';

/** Потолок одного запроса пульса: пул общий с SOS и оплатой. */
export const PULSE_STATEMENT_TIMEOUT_MS = 3_000;

/** Сколько последних прогонов каждого агента читает источник 7 — как сторож бесплодных кронов. */
export const FRUITLESS_HISTORY_PER_AGENT = FRUITLESS_RUNS_THRESHOLD * 8;

export type PulseKey =
  | 'kuzmich'
  | 'client_errors'
  | 'partner_sites'
  | 'park_status'
  | 'tour_seasons'
  | 'traffic'
  | 'fruitless_agents'
  | 'hands'
  | 'owner_github'
  | 'owner_tour_edits'
  | 'requests_unanswered'
  | 'seat_requests'
  | 'refusals'
  | 'refusal_replaced';

export interface PulseValue {
  /** Главное число строки; у traffic — просмотры людей за 7 дней. */
  primary: number;
  /** Справочные части, порядок как в задании. */
  parts: Array<{ label: string; value: number }>;
  /** Только kuzmich и traffic: то же число за прошлые 7 дней; pct null при prev = 0. */
  change?: { prev: number; pct: number | null };
  /** Только fruitless_agents: ключ реестра и причина подписью. */
  keys?: Array<{ key: string; reason: string }>;
  /**
   * Парное число-сторож для приговора (`PULSE_JUDGE`): у kuzmich — исходов,
   * у client_errors — просмотров людей (из строки traffic), у park_status —
   * вариантов всего, у tour_seasons — туров на витрине, у fruitless_agents —
   * агентов с серией отказов. Нет поля — строка не судится; null — пара не
   * прочитана (это не ноль).
   */
  guard?: number | null;
}

/** Число строки семь дней назад и приговор переходу. */
export interface PulsePast {
  /** День снимка, YYYY-MM-DD по Камчатке (сегодня минус 7). */
  date: string;
  /** Числа из снимка; null — записи нет (`missing` называет почему). */
  value: { primary: number; guard: number | null } | null;
  missing: AbsentWhy | null;
  /** Код отказа источника в тот раз (SQLSTATE, `no_rows`, `compute_error`). */
  code: string | null;
  /** null — строка не судится (`PULSE_JUDGE`), причина — там же. */
  verdict: { outcome: VerdictOutcome; reason: VerdictReason; events: number | null } | null;
}

/** Состояние памяти «Пульса» под таблицей. */
export type PulseMemoryInfo =
  | { state: 'read'; past_date: string; first_date: string | null; last_snapshot_at: string | null }
  | { state: 'failed'; past_date: string; code: string };

export interface PulseSignal {
  key: PulseKey;
  label: string;
  /** Подпись окна. У разных источников она разная. */
  window: string;
  source_table: string;
  writer_agent: string | null;
  /** null — «нет данных»: источник не прочитан или перепись без входа. */
  value: PulseValue | null;
  /** Колонка «7 дней назад»; нет поля — память ещё не приложена. */
  past?: PulsePast;
}

/** Отказ источника: SQLSTATE, `no_rows` или `compute_error`. Текста ошибки нет. */
export interface PulseFailure {
  source: PulseKey;
  code: string;
}

export interface PulseSourceSpec {
  key: PulseKey;
  label: string;
  window: string;
  source_table: string;
  writer_agent: string | null;
  /**
   * `season` — перепись сезонов туров: запрос и разбор живут в pulse-read.
   * `github` — строка из GitHub (`pulse-github.ts`), не из базы.
   */
  kind: 'sql' | 'season' | 'github';
  sql: string | null;
  /** Значения запроса — вторым аргументом, текст запроса из кода. */
  params: () => unknown[];
}

const W7 = `NOW() - INTERVAL '7 days'`;
const W14 = `NOW() - INTERVAL '14 days'`;

/**
 * 1. Кузьмич: отказы модели и ответы без опоры в данных. Отбор как в BASE
 * переписи качества Кузьмича (`type = 'outcome' AND agent_id = 'kuzmich'`),
 * без CTE. Балл живёт в заголовке записи («Оценка ответа: 7/10») — он читается
 * только внутри FILTER, сам заголовок не выбирается.
 */
export const KUZMICH_SQL = `
SELECT COUNT(*) FILTER (WHERE created_at > ${W7})::int AS outcomes_7,
       COUNT(*) FILTER (WHERE created_at > ${W7} AND metadata->>'outcome_kind' = 'refusal')::int AS refusals_7,
       COUNT(*) FILTER (WHERE created_at > ${W7} AND metadata->>'grounding' = 'ungrounded')::int AS ungrounded_7,
       COUNT(*) FILTER (WHERE created_at > ${W7}
                          AND substring(title from 'Оценка ответа: ([0-9]+)/10')::int < 6)::int AS low_7,
       COUNT(*) FILTER (WHERE created_at <= ${W7} AND metadata->>'outcome_kind' = 'refusal')::int AS refusals_prev,
       COUNT(*) FILTER (WHERE created_at <= ${W7} AND metadata->>'grounding' = 'ungrounded')::int AS ungrounded_prev
  FROM agent_knowledge
 WHERE type = 'outcome' AND agent_id = 'kuzmich'
   AND created_at > ${W14}`;

/**
 * 2. Ошибки в браузере: отпечатки, встреченные за 7 дней и не встреченные в
 * предыдущие 23 (хранение — 30 дней). Фильтр людей общий для обоих окон:
 * отпечаток, раньше встреченный только у себя или у бота, считается новым.
 * Фильтр написан без псевдонима: внутри NOT EXISTS он относится к `prev`,
 * снаружи — к `ce` (ближайший FROM), а сторож своих посещений
 * (tests/unit/self-visits-separated.test.ts) узнаёт пару флагов по тексту.
 */
export const CLIENT_ERRORS_SQL = `
SELECT COUNT(*)::int AS events_7,
       COUNT(DISTINCT ce.fingerprint)::int AS fingerprints_7,
       COUNT(DISTINCT ce.fingerprint) FILTER (WHERE NOT EXISTS (
         SELECT 1
           FROM client_errors prev
          WHERE prev.fingerprint = ce.fingerprint
            AND is_bot = FALSE AND is_self = FALSE
            AND prev.created_at > NOW() - INTERVAL '30 days'
            AND prev.created_at <= ${W7}
       ))::int AS new_fingerprints_7
  FROM client_errors ce
 WHERE is_bot = FALSE AND is_self = FALSE
   AND ce.created_at > ${W7}`;

/**
 * 3. Сайты партнёров: события перехода за 7 дней, а не текущее состояние.
 * `gone` пишется один раз (повтор уже `quiet`), `failing` — второй отказ
 * подряд. Сами адреса, тексты и разницы не выбираются.
 */
export const PARTNER_SITES_SQL = `
SELECT COUNT(DISTINCT url) FILTER (WHERE event = 'changed')::int AS changed,
       COUNT(DISTINCT url) FILTER (WHERE event = 'gone')::int AS gone,
       COUNT(DISTINCT url) FILTER (WHERE event = 'failing')::int AS failing
  FROM partner_page_snapshots
 WHERE checked_at > ${W7}
   AND event IN ('changed', 'gone', 'failing')`;

/**
 * 4. Статусы маршрутов парков: «не проверено» — статуса нет, время чтения не
 * записано или старше порога свежести. «Закрыт среди свежих» — только справка:
 * летние варианты зимой закрыты законно. Порог — параметром $1.
 */
export const PARK_STATUS_SQL = `
SELECT COUNT(*)::int AS variants_total,
       COUNT(*) FILTER (WHERE status IS NULL
                           OR status_read_at IS NULL
                           OR status_read_at < NOW() - make_interval(hours => $1::int))::int AS unchecked,
       COUNT(*) FILTER (WHERE status = 'closed'
                          AND status_read_at >= NOW() - make_interval(hours => $1::int))::int AS closed_fresh
  FROM park_approved_routes`;

/**
 * 6. Просмотры людей по правилу «живой турист» (#4944) — тому же, что у сводки
 * суток, дайджеста и журнала: без ботов, своих и подозрения на автоматику.
 * До 01.01 здесь были только is_bot и is_self, и строка Пульса расходилась с
 * дайджестом на серии повторов. $1 — порог повтора.
 */
/**
 * Единственный CTE в SQL Пульса — общий признак автоматики из
 * lib/analytics/suspected-bot. Он читает строки просмотров внутри, наружу Пульс
 * берёт только два счёта; сторож пульса разбирает запрос уже без этого CTE.
 */
export const TRAFFIC_LIVE_CTE = suspectedCte(W14, '$1');

export const TRAFFIC_SQL = `${TRAFFIC_LIVE_CTE}
SELECT COUNT(*) FILTER (WHERE created_at > ${W7})::int AS views_7,
       COUNT(*) FILTER (WHERE created_at <= ${W7})::int AS views_prev
  FROM ${SUSPECTED_ROWS}
 WHERE ${LIVE_TOURIST}
   AND created_at > ${W14}`;

/**
 * 7. История прогонов агентов реестра — той же формы, что у сторожа бесплодных
 * кронов в watchdog. Только четыре колонки: подробность прогона и причины
 * пустоты (`detail`, `empty_reasons`) не выбираются — там имена лент.
 * $1 — ключи agent_id из реестра, $2 — сколько последних прогонов на агента.
 */
export const FRUITLESS_SQL = `
SELECT h.agent_id, h.status, h.ended_at::text AS ended_at, h.skip_reason
  FROM (
    SELECT agent_id, status, ended_at,
           COALESCE(metadata->>'skip_reason', metadata->>'digest_skip_reason') AS skip_reason,
           ROW_NUMBER() OVER (PARTITION BY agent_id ORDER BY ended_at DESC) AS rn
      FROM agent_run_history
     WHERE agent_id = ANY($1::text[]) AND ended_at IS NOT NULL
  ) h
 WHERE h.rn <= $2::int`;

/**
 * 10. Правки туров на проверке у администратора. Условие то же, что у очереди
 * в админке (`tourEdits` в lib/admin/partner-queues.ts): согласие двух чисел
 * держит проверка на настоящем PostgreSQL. Возраст — от `created_at`:
 * дополнение черновика меняет только `updated_at`.
 */
export const OWNER_TOUR_EDITS_SQL = `
SELECT COUNT(*)::int AS pending,
       COUNT(*) FILTER (WHERE e.wants_publish AND ot.is_published IS NOT TRUE)::int AS new_tours,
       FLOOR(EXTRACT(EPOCH FROM (NOW() - MIN(e.created_at))) / 86400)::int AS oldest_days
  FROM operator_tour_edits e
  JOIN operator_tours ot ON ot.id = e.tour_id
 WHERE e.moderation_status = 'pending' AND ot.deleted_at IS NULL`;

// ── Этап 2.2: судьба заявки ──────────────────────────────────────────────
// Данные пишутся с ноября, ни один агент их не читал. Только числа: ни имён,
// ни телефонов, ни названий туров и компаний.

/** Окно строки «без ответа»: заявки моложе 30 дней — старее уже не мерило правок. */
export const REQUEST_FATE_DAYS = 30;
/** «Без ответа дольше 48 часов» — порог сторожа Watchdog для броней. */
export const UNANSWERED_HOURS = 48;

/**
 * 11. Заявки без ответа дольше 48 часов, созданные за 30 дней. Правила «без
 * ответа» — те же, что у сторожа Watchdog, а не свои:
 *  - бронь тура — `operator_bookings` в `new` (watchdog, «брони без ответа >48ч»);
 *  - заявка — `leads` в UNATTENDED_LEAD_STATUSES без ответа хозяина в
 *    переписке и без псевдолидов чата виджета (watchdog, «лиды без реакции»);
 *  - заявка на жильё — `stay_requests` без ответа хозяина кнопкой (миграция
 *    1359) и без его сообщения в переписке — как напоминания «Входящих»
 *    (lib/crm/inbox-reminders).
 * Пара — все заявки тех же трёх видов за то же окно.
 */
/** Окно строки «без ответа»: создана за 30 дней ($2) и раньше, чем 48 часов назад ($3). */
const FATE_WINDOW = (alias: string): string =>
  `AND ${alias}.created_at >= NOW() - make_interval(days => $2::int) AND ${alias}.created_at < NOW() - make_interval(hours => $3::int)`;

export const REQUESTS_UNANSWERED_SQL = `
SELECT (SELECT COUNT(*) FROM operator_bookings ob
         WHERE ob.deleted_at IS NULL ${FATE_WINDOW('ob')})::int AS bookings_total,
       (SELECT COUNT(*) FROM operator_bookings ob
         WHERE ob.deleted_at IS NULL ${FATE_WINDOW('ob')}
           AND ob.booking_status = 'new')::int AS bookings_unanswered,
       (SELECT COUNT(*) FROM leads
         WHERE NOT ${WIDGET_CHAT_PSEUDO_LEAD_SQL} ${FATE_WINDOW('leads')})::int AS leads_total,
       (SELECT COUNT(*) FROM leads
         WHERE NOT ${WIDGET_CHAT_PSEUDO_LEAD_SQL} ${FATE_WINDOW('leads')}
           AND leads.status = ANY($1::text[])
           AND NOT EXISTS (SELECT 1 FROM request_messages m WHERE m.lead_id = leads.id AND m.author = 'owner'))::int AS leads_unanswered,
       (SELECT COUNT(*) FROM stay_requests s
         WHERE TRUE ${FATE_WINDOW('s')})::int AS stays_total,
       (SELECT COUNT(*) FROM stay_requests s
         WHERE s.owner_answer IS NULL ${FATE_WINDOW('s')}
           AND NOT EXISTS (SELECT 1 FROM request_messages m WHERE m.stay_request_id = s.id AND m.author = 'owner'))::int AS stays_unanswered`;

/**
 * 12. Запросы мест в туре: срок ответа 2 часа (lib/seat-requests). Не успели —
 * `expired` или «ждёт» после срока без ответа: тем же правилом, что
 * `effectiveStatus`, — по времени, а не по крону, который переводит строку в
 * `expired` позже.
 */
export const SEAT_REQUESTS_SQL = `
SELECT COUNT(*)::int AS total,
       COUNT(*) FILTER (WHERE status = 'expired'
                          OR (status = 'pending' AND answered_at IS NULL AND deadline_at <= NOW()))::int AS overdue,
       COUNT(*) FILTER (WHERE status IN ('confirmed', 'declined', 'other_date'))::int AS answered
  FROM tour_seat_requests
 WHERE created_at > ${W7}`;

/**
 * 13. Отказы продавцов по причинам: ответ кнопкой «мест нет» или «отказ» на
 * заявку (answer_notices, миграция 1424). Кнопка «мест нет» без записанной
 * причины — это и есть причина «нет мест». Отказ хозяина жилья и отказ по
 * запросу места причины не пишут и сюда не входят.
 */
export const REFUSALS_SQL = `
SELECT COALESCE(decline_reason, CASE WHEN answer = 'no_seats' THEN 'seats' END) AS reason,
       COUNT(*)::int AS n
  FROM answer_notices
 WHERE answer IN ('no_seats', 'decline') AND created_at > ${W7}
 GROUP BY 1`;

/**
 * 14. После отказа другая компания взяла заявку: вопрос Ведара другим
 * компаниям (other_offer_asks, миграция 1433), ответ «Беру». Сколько отказов
 * кончилось списком других компаний на странице заявки, база не пишет — эта
 * строка его не считает.
 */
export const REFUSAL_REPLACED_SQL = `
SELECT COUNT(DISTINCT lead_id)::int AS asked,
       COUNT(DISTINCT lead_id) FILTER (WHERE answer = 'take')::int AS taken,
       COUNT(DISTINCT lead_id) FILTER (WHERE answer = 'take' AND told_at IS NOT NULL)::int AS told
  FROM other_offer_asks
 WHERE asked_at > ${W7}`;

/** Ключи agent_id реестра — без записей, которые не пишут в журнал. */
export function registryAgentIds(): string[] {
  return CRON_REGISTRY.map((e) => e.agentId).filter((id): id is string => id !== null);
}

/** Семь источников по порядку задания. */
export const PULSE_SOURCES: readonly PulseSourceSpec[] = Object.freeze([
  {
    key: 'kuzmich',
    label: 'Кузьмич: отказы и ответы без опоры',
    window: '7 дней против прошлых 7',
    source_table: 'agent_knowledge',
    writer_agent: null,
    kind: 'sql',
    sql: KUZMICH_SQL,
    params: () => [],
  },
  {
    key: 'client_errors',
    label: 'Ошибки в браузере: новые',
    window: 'новые за 7 дней (против прошлых 23)',
    source_table: 'client_errors',
    writer_agent: null,
    kind: 'sql',
    sql: CLIENT_ERRORS_SQL,
    params: () => [],
  },
  {
    key: 'partner_sites',
    label: 'Сайты партнёров: стало за 7 дней',
    window: 'стало за 7 дней',
    source_table: 'partner_page_snapshots',
    writer_agent: 'partner-site-watch',
    kind: 'sql',
    sql: PARTNER_SITES_SQL,
    params: () => [],
  },
  {
    key: 'park_status',
    label: 'Статусы маршрутов парков: не проверено',
    window: `сейчас (свежесть ${PARK_STATUS_FRESH_HOURS} ч)`,
    source_table: 'park_approved_routes',
    writer_agent: 'park-route-status',
    kind: 'sql',
    sql: PARK_STATUS_SQL,
    params: () => [PARK_STATUS_FRESH_HOURS],
  },
  {
    key: 'tour_seasons',
    label: 'Туры: заявка на любую дату',
    window: 'сейчас (на сегодня по Камчатке)',
    source_table: 'operator_tours',
    writer_agent: null,
    kind: 'season',
    sql: null,
    params: () => [],
  },
  {
    key: 'traffic',
    label: 'Просмотры людей',
    window: '7 дней против прошлых 7',
    source_table: 'page_views',
    writer_agent: null,
    kind: 'sql',
    sql: TRAFFIC_SQL,
    params: () => [SUSPECTED_MIN_REPEATS],
  },
  {
    key: 'fruitless_agents',
    label: 'Агенты идут, но не доводят дело',
    window: `последние ${FRUITLESS_HISTORY_PER_AGENT} прогона каждого агента`,
    source_table: 'agent_run_history',
    writer_agent: null,
    kind: 'sql',
    sql: FRUITLESS_SQL,
    params: () => [registryAgentIds(), FRUITLESS_HISTORY_PER_AGENT],
  },
  {
    key: 'hands',
    label: 'Рука и ночной разбор: дней без успешного запуска',
    window: 'сейчас; отказы — за 7 дней; запуски по push и запуски, где рука не начинала, не в счёт',
    source_table: 'GitHub Actions: claude.yml, issue-triage.yml',
    writer_agent: null,
    kind: 'github',
    sql: null,
    params: () => [],
  },
  {
    key: 'owner_github',
    label: 'Ждёт владельца: PR и задачи',
    window: 'сейчас (открытые в GitHub)',
    source_table: 'GitHub: pulls, issues',
    writer_agent: null,
    kind: 'github',
    sql: null,
    params: () => [],
  },
  {
    key: 'owner_tour_edits',
    label: 'Ждёт владельца: правки туров на проверке',
    window: 'сейчас',
    source_table: 'operator_tour_edits',
    writer_agent: null,
    kind: 'sql',
    sql: OWNER_TOUR_EDITS_SQL,
    params: () => [],
  },
  {
    key: 'requests_unanswered',
    label: 'Заявки без ответа дольше 48 часов',
    window: `созданные за ${REQUEST_FATE_DAYS} дней, без ответа сейчас`,
    source_table: 'operator_bookings, leads, stay_requests',
    writer_agent: null,
    kind: 'sql',
    sql: REQUESTS_UNANSWERED_SQL,
    params: () => [[...UNATTENDED_LEAD_STATUSES], REQUEST_FATE_DAYS, UNANSWERED_HOURS],
  },
  {
    key: 'seat_requests',
    label: 'Запросы мест: не ответили за 2 часа',
    window: '7 дней',
    source_table: 'tour_seat_requests',
    writer_agent: null,
    kind: 'sql',
    sql: SEAT_REQUESTS_SQL,
    params: () => [],
  },
  {
    key: 'refusals',
    label: 'Отказы продавцов по причинам',
    window: '7 дней, ответ кнопкой на заявку',
    source_table: 'answer_notices',
    writer_agent: null,
    kind: 'sql',
    sql: REFUSALS_SQL,
    params: () => [],
  },
  {
    key: 'refusal_replaced',
    label: 'После отказа заявку взяла другая компания',
    window: '7 дней, вопрос Ведара другим компаниям',
    source_table: 'other_offer_asks',
    writer_agent: null,
    kind: 'sql',
    sql: REFUSAL_REPLACED_SQL,
    params: () => [],
  },
]);

/** Ключи сигналов-проблем: у traffic «проблемы» нет, порог не придумывается. */
const PROBLEM_KEYS: ReadonlySet<PulseKey> = new Set<PulseKey>([
  'kuzmich', 'client_errors', 'partner_sites', 'park_status', 'tour_seasons', 'fruitless_agents',
  'requests_unanswered', 'seat_requests',
]);

// ── Разбор строк ───────────────────────────────────────────────────────────

/** Поле агрегата → целое. Не число — исключение: у источника будет compute_error. */
function count(row: Record<string, unknown>, field: string): number {
  const raw = row[field];
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) {
    throw new Error(`поле ${field}: не целое неотрицательное число`);
  }
  return n;
}

/** Агрегат без GROUP BY отдаёт ровно одну строку; иначе разбирать нечего. */
function onlyRow(rows: readonly unknown[]): Record<string, unknown> {
  const row = rows[0];
  if (rows.length !== 1 || typeof row !== 'object' || row === null) {
    throw new Error(`агрегат вернул ${rows.length} строк вместо одной`);
  }
  return row as Record<string, unknown>;
}

/** Изменение против прошлого окна: целый процент; при prev = 0 сравнивать не с чем. */
export function changeOf(cur: number, prev: number): { prev: number; pct: number | null } {
  return { prev, pct: prev === 0 ? null : Math.round(((cur - prev) / prev) * 100) };
}

/**
 * Разбор строк источника в значение. null — перепись без входа («нет данных»,
 * в `unavailable` — `no_rows`). Исключение — `compute_error` только у этого
 * источника.
 */
export type PulseParser = (rows: readonly unknown[], nowMs: number) => PulseValue | null;

export const PULSE_PARSERS: Readonly<Record<Exclude<PulseKey, 'tour_seasons' | 'hands' | 'owner_github'>, PulseParser>> = Object.freeze({
  kuzmich: (rows) => {
    const r = onlyRow(rows);
    const primary = count(r, 'refusals_7') + count(r, 'ungrounded_7');
    const prev = count(r, 'refusals_prev') + count(r, 'ungrounded_prev');
    return {
      primary,
      parts: [
        { label: 'исходов', value: count(r, 'outcomes_7') },
        { label: 'отказов', value: count(r, 'refusals_7') },
        { label: 'без опоры', value: count(r, 'ungrounded_7') },
        { label: 'оценка ниже 6', value: count(r, 'low_7') },
      ],
      change: changeOf(primary, prev),
      guard: count(r, 'outcomes_7'),
    };
  },
  client_errors: (rows) => {
    const r = onlyRow(rows);
    // Пара — просмотры людей из строки traffic: её подставляет чтение после
    // всех источников (`withTrafficGuard`). Здесь — «пока не прочитана».
    return {
      primary: count(r, 'new_fingerprints_7'),
      parts: [
        { label: 'событий', value: count(r, 'events_7') },
        { label: 'разных отпечатков', value: count(r, 'fingerprints_7') },
      ],
      guard: null,
    };
  },
  partner_sites: (rows) => {
    const r = onlyRow(rows);
    const changed = count(r, 'changed');
    const gone = count(r, 'gone');
    const failing = count(r, 'failing');
    return {
      primary: changed + gone + failing,
      parts: [
        { label: 'изменились', value: changed },
        { label: 'пропали', value: gone },
        { label: 'не открываются второй раз подряд', value: failing },
      ],
    };
  },
  park_status: (rows) => {
    const r = onlyRow(rows);
    const total = count(r, 'variants_total');
    // Вариантов нет — это не «не проверено: 0», а перепись без входа.
    if (total === 0) return null;
    return {
      primary: count(r, 'unchecked'),
      parts: [
        { label: 'вариантов всего', value: total },
        { label: 'закрыт среди свежих', value: count(r, 'closed_fresh') },
      ],
      guard: total,
    };
  },
  traffic: (rows) => {
    const r = onlyRow(rows);
    const views = count(r, 'views_7');
    return { primary: views, parts: [], change: changeOf(views, count(r, 'views_prev')) };
  },
  fruitless_agents: (rows, nowMs) => {
    // История пуста — не «все доводят дело», а судить не о чем.
    if (rows.length === 0) return null;
    const history: CronOutcomeRow[] = rows.map((raw) => {
      if (typeof raw !== 'object' || raw === null) throw new Error('строка истории не объект');
      const r = raw as Record<string, unknown>;
      if (typeof r.agent_id !== 'string' || typeof r.status !== 'string' || typeof r.ended_at !== 'string') {
        throw new Error('строка истории без agent_id, status или ended_at');
      }
      if (!Number.isFinite(Date.parse(r.ended_at))) throw new Error('ended_at не читается как время');
      const skip = r.skip_reason;
      if (skip !== null && skip !== undefined && typeof skip !== 'string') throw new Error('skip_reason не строка');
      return { agent_id: r.agent_id, status: r.status, ended_at: r.ended_at, skip_reason: skip ?? null };
    });
    const found = findFruitlessCrons(CRON_REGISTRY, history, nowMs);
    // Пара: агенты, у которых все последние прогоны — отказ. Сторож бесплодных
    // серии из одних отказов пропускает (cron-fruitless), и без пары агент,
    // перешедший из «без дела» в «падает», выглядел бы улучшением.
    const failing = findFailingCrons(CRON_REGISTRY, history).length;
    return {
      primary: found.length,
      parts: [{ label: 'падают подряд', value: failing }],
      keys: found.map((c) => ({ key: c.key, reason: skipReasonLabel(c.dominantReason) })),
      guard: failing,
    };
  },
  owner_tour_edits: (rows) => {
    const r = onlyRow(rows);
    const pending = count(r, 'pending');
    const parts = [{ label: 'новых туров', value: count(r, 'new_tours') }];
    // Пустая очередь — 0 и без возраста; правки есть, а возраста нет — не разобралось.
    if (pending > 0) {
      if (r.oldest_days === null || r.oldest_days === undefined) throw new Error('возраст старшей правки не посчитан');
      parts.push({ label: 'старшей, дней', value: count(r, 'oldest_days') });
    }
    return { primary: pending, parts };
  },
  requests_unanswered: (rows) => {
    const r = onlyRow(rows);
    const kinds = [
      { label: 'брони туров', total: count(r, 'bookings_total'), open: count(r, 'bookings_unanswered') },
      { label: 'заявки', total: count(r, 'leads_total'), open: count(r, 'leads_unanswered') },
      { label: 'жильё', total: count(r, 'stays_total'), open: count(r, 'stays_unanswered') },
    ];
    const total = kinds.reduce((a, k) => a + k.total, 0);
    // Заявок за окно нет — «нет данных», а не «все отвечены».
    if (total === 0) return null;
    return {
      primary: kinds.reduce((a, k) => a + k.open, 0),
      parts: [...kinds.map((k) => ({ label: k.label, value: k.open })), { label: 'заявок за окно', value: total }],
      guard: total,
    };
  },
  seat_requests: (rows) => {
    const r = onlyRow(rows);
    const total = count(r, 'total');
    return {
      primary: count(r, 'overdue'),
      parts: [{ label: 'запросов', value: total }, { label: 'ответили', value: count(r, 'answered') }],
      guard: total,
    };
  },
  refusals: (rows) => {
    const by = new Map<string, number>();
    for (const raw of rows) {
      if (typeof raw !== 'object' || raw === null) throw new Error('строка отказов не объект');
      const r = raw as Record<string, unknown>;
      const reason = r.reason === null || r.reason === undefined ? 'none' : String(r.reason);
      by.set(reason, (by.get(reason) ?? 0) + count(r, 'n'));
    }
    const total = [...by.values()].reduce((a, n) => a + n, 0);
    // Подписи — из одного словаря причин; незнакомый код показывается как записан.
    const known = DECLINE_REASONS.map((code) => ({ label: DECLINE_REASON_LABEL[code], value: by.get(code) ?? 0 }));
    const unknown = [...by.keys()].filter((k) => k !== 'none' && !isDeclineReason(k))
      .map((k) => ({ label: k, value: by.get(k) ?? 0 }));
    return { primary: total, parts: [...known, ...unknown, { label: 'причина не записана', value: by.get('none') ?? 0 }] };
  },
  refusal_replaced: (rows) => {
    const r = onlyRow(rows);
    return {
      primary: count(r, 'taken'),
      parts: [{ label: 'заявок спросили', value: count(r, 'asked') }, { label: 'человеку сообщили', value: count(r, 'told') }],
    };
  },
});

/**
 * Перепись сезонов → значение. В сигнал идут только два числа; массивы туров
 * отбрасываются вызывающим сразу после разбора. Туров на витрине нет — «нет
 * данных», а не «всё хорошо» (как в самой переписи).
 */
export function seasonValue(census: { tours_total: number; accepts_any_date_total: number }): PulseValue | null {
  const total = census.tours_total;
  const anyDate = census.accepts_any_date_total;
  if (!Number.isInteger(total) || total < 0 || !Number.isInteger(anyDate) || anyDate < 0) {
    throw new Error('перепись сезонов вернула не числа');
  }
  if (total === 0) return null;
  return { primary: anyDate, parts: [{ label: 'туров на витрине', value: total }], guard: total };
}

/** Как судится строка. Тип `Record` не даст завести новый ключ без решения о приговоре. */
export type PulseJudgeSpec =
  | { judged: true; rule: VerdictRule; kLabel: string; guardLabel: string }
  | { judged: false; reason: string };

export const PULSE_JUDGE: Readonly<Record<PulseKey, PulseJudgeSpec>> = Object.freeze({
  kuzmich: { judged: true, rule: { measure: 'events' }, kLabel: 'отказов и без опоры', guardLabel: 'исходов' },
  client_errors: { judged: true, rule: { measure: 'events' }, kLabel: 'новых ошибок', guardLabel: 'просмотров людей' },
  partner_sites: { judged: false, reason: '«изменился» — не беда и не успех' },
  park_status: {
    judged: true, rule: { measure: 'census', guard: 'not_less' }, kLabel: 'не проверено', guardLabel: 'вариантов всего',
  },
  tour_seasons: {
    judged: true, rule: { measure: 'census', guard: 'not_less' }, kLabel: 'на любую дату', guardLabel: 'туров на витрине',
  },
  traffic: { judged: false, reason: 'служит парой; рост в сезон — не польза правки' },
  fruitless_agents: {
    judged: true, rule: { measure: 'census', guard: 'not_more' }, kLabel: 'без дела', guardLabel: 'падают подряд',
  },
  hands: { judged: false, reason: 'живость петли — тормоз, а не мерило' },
  owner_github: { judged: false, reason: 'очередь владельца — тормоз петли, а не мерило' },
  owner_tour_edits: { judged: false, reason: 'очередь владельца — тормоз петли, а не мерило' },
  requests_unanswered: {
    judged: true, rule: { measure: 'census', guard: 'not_less' }, kLabel: 'без ответа', guardLabel: 'заявок за окно',
  },
  seat_requests: { judged: true, rule: { measure: 'events' }, kLabel: 'не ответили за 2 часа', guardLabel: 'запросов' },
  refusals: { judged: false, reason: 'число отказов зависит от спроса и мест, а не от правки' },
  refusal_replaced: { judged: false, reason: 'здесь «больше» — лучше; приговор пока судит только убывание беды' },
});

/**
 * Пара строки client_errors — просмотры людей из строки traffic. Строка traffic
 * не прочитана — пара null («не прочитана»), а не ноль.
 */
export function withTrafficGuard(signals: readonly PulseSignal[]): PulseSignal[] {
  const views = signals.find((s) => s.key === 'traffic')?.value?.primary ?? null;
  return signals.map((s) =>
    s.key === 'client_errors' && s.value ? { ...s, value: { ...s.value, guard: views } } : s);
}

/** Причина пропуска подписью; нет подписи — сам код; null — не записана. */
export function skipReasonLabel(code: string | null): string {
  if (code === null) return 'причина не записана';
  return SKIP_REASON_LABELS[code] ?? code;
}

/** Строка сигнала: метаданные источника и значение (или «нет данных»). */
export function signalOf(spec: PulseSourceSpec, value: PulseValue | null): PulseSignal {
  return {
    key: spec.key,
    label: spec.label,
    window: spec.window,
    source_table: spec.source_table,
    writer_agent: spec.writer_agent,
    value,
  };
}

/**
 * Порядок строк: проблемы с главным числом больше нуля — по убыванию; затем
 * проблемы с нулём; затем просмотры людей; в конце «нет данных». При равенстве
 * — порядок задания. Других порогов «плохо / хорошо» нет.
 */
export function sortPulseSignals(signals: readonly PulseSignal[]): PulseSignal[] {
  const order = new Map(PULSE_SOURCES.map((s, i) => [s.key, i]));
  const group = (s: PulseSignal): number => {
    if (s.value === null) return 3;
    if (!PROBLEM_KEYS.has(s.key)) return 2;
    return s.value.primary > 0 ? 0 : 1;
  };
  return [...signals].sort((a, b) => {
    const ga = group(a);
    const gb = group(b);
    if (ga !== gb) return ga - gb;
    if (ga === 0 && a.value && b.value && a.value.primary !== b.value.primary) {
      return b.value.primary - a.value.primary;
    }
    return (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0);
  });
}

// ── Форматтеры (клиент) ────────────────────────────────────────────────────

export const NO_DATA = 'нет данных';

/** Числа за тот день нет в памяти — отдельное слово: это не «источник не прочитан». */
export const NO_RECORD = 'записи нет';

/** Почему у прошлой стороны нет числа — словами. */
export function pastMissingWords(why: AbsentWhy, code: string | null): string {
  if (why === 'memory_young') return 'памяти меньше недели';
  if (why === 'row_new') return 'строки тогда ещё не было';
  if (why === 'no_snapshot') return 'снимка за тот день нет';
  if (why === 'memory_unread') return 'память не прочитана';
  return code ? `тогда ${failureWords(code)}` : 'тогда не прочитан';
}

/** «ДД.ММ» из YYYY-MM-DD; не дата — как есть. */
export function shortDate(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return m ? `${m[3]}.${m[2]}` : date;
}

/** Главное число или честное «нет данных» — ноль не подменяет отсутствие источника. */
export function formatPulseValue(value: PulseValue | null): string {
  return value === null ? NO_DATA : String(value.primary);
}

/** Процент со знаком: «+12 %», «−50 %», «0 %»; без прошлого окна — «не с чем сравнить». */
export function formatPct(pct: number | null): string {
  if (pct === null) return 'не с чем сравнить';
  if (pct > 0) return `+${pct} %`;
  if (pct < 0) return `−${Math.abs(pct)} %`;
  return '0 %';
}

/** «было 10 · +20 %»: то же число за прошлое окно и изменение. */
export function formatChange(change: { prev: number; pct: number | null }): string {
  return `было ${change.prev} · ${formatPct(change.pct)}`;
}

/**
 * Части строкой: «исходов: 12 · отказов: 3». Двоеточие — потому что подпись
 * может кончаться числом («оценка ниже 6: 2»), и без него число сливалось бы
 * с подписью.
 */
export function formatParts(parts: ReadonlyArray<{ label: string; value: number }>): string {
  return parts.map((p) => `${p.label}: ${p.value}`).join(' · ');
}

/** Источник строкой: таблица и, если есть, ключ агента реестра, который её пишет. */
export function formatSource(signal: Pick<PulseSignal, 'source_table' | 'writer_agent'>): string {
  return signal.writer_agent ? `${signal.source_table} · пишет ${signal.writer_agent}` : signal.source_table;
}

/** Почему источник без значения — словами; код SQLSTATE остаётся рядом для разбора. */
export function failureWords(code: string): string {
  if (code === '42P01' || code === '42703') return 'таблица или колонка не найдена';
  if (code === '57014') return `не ответил за ${PULSE_STATEMENT_TIMEOUT_MS / 1000} с`;
  if (code === 'no_rows') return 'перепись без входа — судить не о чем';
  if (code === 'compute_error') return 'строки не разобрались';
  if (code === 'github_timeout') return 'GitHub не ответил за 5 с';
  if (code === 'github_network') return 'GitHub недоступен по сети';
  if (code === 'github_bad_json') return 'ответ GitHub не разобрался';
  if (code === 'page_full') return 'не уместилось в одну страницу ответа — число было бы ниже правды';
  if (code === 'no_success_in_history') return 'успешных запусков в истории GitHub нет';
  if (code === 'hand_runs_empty') return 'в последних успешных запусках руки агент не начинал работу; был ли успех раньше — не проверено';
  if (code === 'switched_off') return 'выключено (VEDAR_PULSE_GITHUB=off)';
  const http = /^github_http_(\d{3})$/.exec(code);
  if (http) return `GitHub отказал (${http[1]})`;
  return `не прочитан (${code})`;
}

/** Адрес запроса блока: при монтировании — без fresh, по кнопке «Обновить» — с fresh. */
export function pulseUrl(refreshToken: number): string {
  return refreshToken > 0 ? '/api/admin/agents/pulse?fresh=1' : '/api/admin/agents/pulse';
}

export interface PulseResponseBody {
  success?: boolean;
  measured_at?: string;
  cached?: boolean;
  code?: string;
  unavailable?: PulseFailure[];
  signals?: PulseSignal[];
  memory?: unknown;
}

/** Что рисует блок по ответу роута. */
export type PulseView =
  | { kind: 'loading' }
  | {
      kind: 'down'; code: string | null; signals: PulseSignal[]; unavailable: PulseFailure[];
      measured_at: string | null; memory: PulseMemoryInfo | null;
    }
  | {
      kind: 'ok'; signals: PulseSignal[]; unavailable: PulseFailure[];
      measured_at: string | null; memory: PulseMemoryInfo | null;
    };

const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Память из ответа роута — проверками типов; не разобралась — null (подписи нет). */
export function memoryOf(raw: unknown): PulseMemoryInfo | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const m = raw as Record<string, unknown>;
  if (!isDate(m.past_date)) return null;
  if (m.state === 'failed' && typeof m.code === 'string') {
    return { state: 'failed', past_date: m.past_date, code: m.code };
  }
  if (m.state !== 'read') return null;
  const first = m.first_date === null || isDate(m.first_date) ? m.first_date : undefined;
  const last = m.last_snapshot_at === null || typeof m.last_snapshot_at === 'string' ? m.last_snapshot_at : undefined;
  if (first === undefined || last === undefined) return null;
  return { state: 'read', past_date: m.past_date, first_date: first, last_snapshot_at: last };
}

/**
 * «Пульс недоступен» — и при ответе не-200 (нет соединения, транзакции), и при
 * 200, когда все семь источников без значения. Иначе — таблица.
 */
export function pulseViewOf(status: number, body: PulseResponseBody | null): PulseView {
  const signals = Array.isArray(body?.signals) ? body!.signals : [];
  const unavailable = Array.isArray(body?.unavailable) ? body!.unavailable : [];
  const measured_at = typeof body?.measured_at === 'string' ? body!.measured_at : null;
  const memory = memoryOf(body?.memory);
  if (status !== 200 || body?.success !== true || signals.length === 0) {
    return {
      kind: 'down', code: typeof body?.code === 'string' ? body!.code : `HTTP ${status}`,
      signals, unavailable, measured_at, memory,
    };
  }
  if (signals.every((s) => s.value === null)) {
    return { kind: 'down', code: null, signals, unavailable, measured_at, memory };
  }
  return { kind: 'ok', signals, unavailable, measured_at, memory };
}
