/**
 * lib/bookings/season-readiness-census.ts — еженедельная перепись готовности
 * сезона (пункт 0.6 плана броней, docs/BOOKING_SYSTEM_PLAN.md). Только
 * чтение; итог раз в неделю уходит владельцу в Telegram (роут
 * /api/cron/season-readiness-census). Модель не зовётся.
 *
 * Компании — те, у кого есть тур на витрине (`publicTourSql`): то же
 * определение, что у переписи каналов `operator-reach`. По каждой:
 *  - летние даты и кто их открыл (`DateOrigin`);
 *  - туры «в любой день сезона», которые можно начать летом: последний день
 *    начала — конец сезона минус (длина тура − 1) день, чтобы тур кончился в
 *    последний день сезона, как на витрине (`anyDayOpenSql`);
 *  - чат: MAX (кнопки ответа на бронь прямо в уведомлении), только Telegram
 *    (в уведомлении кнопок ответа нет, только ссылка «Открыть бронь»; ответ
 *    кнопками во «Входящих» чата) или нет чата;
 *  - автоподтверждение;
 *  - брони: `new` дольше 24 часов, `new` на сегодня, завтра и послезавтра, гостевые
 *    `new` с одного телефона на одну дату, «оплачено» без времени оплаты,
 *    созданные прямым вызовом API;
 *  - медиана первого ответа на бронь по ленте CRM за 7 дней — тем же
 *    правилом и порогом, что во «Входящих» кабинета.
 *
 * Кто открыл летнюю дату — по порядку:
 *  1. `operator_chat` — компания открыла или подтвердила её в чате: строка
 *     `operator_chat_date_proposals` со статусом `done`, где эта дата в итоге
 *     открыта, переписана или подтверждена;
 *  2. `operator_door` — компания открыла или подтвердила её сама в кабинете,
 *     у помощника кабинета, кнопками чата или в мини-приложении: колонка
 *     `tour_availability.company_opened_via` (1608, с 28.12);
 *  3. `admin_words` — администратор открыл или подтвердил её в MAX со слов компании
 *     (`admin_chat_actions`, `open_dates`) — тот же итог;
 *  4. миграция из `MIGRATION_DATE_SOURCES`: строка тура из её списка,
 *     созданная в минуты применения этой миграции (`_migrations`). У 1338
 *     даты названы самим гидом — `migration_words`; у 1420 и 1106 Ведар
 *     открыл даты сам, компания их не открывала — `vedar_estimate`, но
 *     только пока строку не правили (`NOT_EDITED_SINCE_CREATED`);
 *  5. `unknown` — записи нет или дату Ведара потом правили. Так выглядят
 *     даты, открытые в кабинете до 28.12 (тогда он этого не записывал), и
 *     даты 1106, на которых 1376 подняла места.
 * В цель «к 1 февраля» (ответ владельца 06.12 на вопрос 19) идут источники
 * из `ORIGINS_FROM_COMPANY`: `operator_chat`, `operator_door`, `admin_words`
 * и `migration_words`. Даты Ведара (`vedar_estimate`) и даты без записи
 * (`unknown`) не засчитываются.
 *
 * Пробные брони (имя туриста начинается со слова «тест» или «test»,
 * `isTestTouristName`) в замеры не входят и считаются отдельно.
 *
 * Персональных данных туристов в итоге нет: только числа и названия компаний.
 * Телефон для «гостевых с одного телефона» сравнивается внутри SQL и наружу
 * не выходит.
 *
 * Отказ замера называется отказом: не прочитался замер — у компании стоит
 * null, а в итоге — «не прочитано», а не ноль. Не прочитался список компаний
 * — перепись не собрана вовсе, роут отвечает 502.
 */
import { pool } from '@/lib/db-pool';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { tourDaysSql } from '@/lib/tours/schedule-kind';
import { reachFrom } from '@/lib/partners/reach';
import { BOOKING_ANSWER_DEADLINE_HOURS } from '@/lib/bookings/answer-ladder';
import { BOOKING_DIRECT_CALL_SOURCE } from '@/lib/legal/pd-consent';
import { testTouristNameSql } from '@/lib/bookings/test-booking';
import { firstResponse } from '@/lib/crm/inbox-sql';
import { responseStats } from '@/lib/crm/inbox';
import { RESPONSE_MIN_SAMPLE, RESPONSE_WINDOW_DAYS } from '@/lib/crm/inbox-kinds';
import { KAMCHATKA_UTC_OFFSET_HOURS, kamchatkaDate } from '@/lib/analytics/kamchatka-day';
import { WATCHDOG_MESSAGE_LIMIT } from '@/lib/agents/watchdog-message';
import { escapeLine } from '@/lib/text/escape-html';

export const SEASON_READINESS_AGENT_ID = 'season-readiness-census';

/** Окно отправки по Камчатке: понедельник, с 10:00 включительно до 13:00. */
const WINDOW_WEEKDAY = 1;
const WINDOW_FROM_MIN = 10 * 60;
const WINDOW_TO_MIN = 13 * 60;
const OFFSET_MS = KAMCHATKA_UTC_OFFSET_HOURS * 3_600_000;

/** Идёт ли окно отправки: понедельник 10:00–13:00 по Камчатке. */
export function isSeasonReadinessWindow(now: Date): boolean {
  const k = new Date(now.getTime() + OFFSET_MS);
  const minutes = k.getUTCHours() * 60 + k.getUTCMinutes();
  return k.getUTCDay() === WINDOW_WEEKDAY && minutes >= WINDOW_FROM_MIN && minutes < WINDOW_TO_MIN;
}

/** Ключ недели «уже отправлено» — камчатская дата понедельника этой недели. */
export function seasonReadinessWeek(now: Date): string {
  const k = new Date(now.getTime() + OFFSET_MS);
  const back = (k.getUTCDay() + 6) % 7;
  return kamchatkaDate(new Date(now.getTime() - back * 86_400_000));
}

export interface SummerWindow {
  year: number;
  /** Первый день счёта: 1 июня или сегодня, если лето уже идёт. */
  from: string;
  /** 30 сентября. */
  to: string;
}

/**
 * Лето, к которому готовимся: июнь — сентябрь (docs/SEASON_2027.md). С октября
 * — лето следующего года. Прошедшие дни лета в счёт не идут.
 */
export function summerWindow(today: string): SummerWindow {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const y = month >= 10 ? year + 1 : year;
  const june = `${y}-06-01`;
  return { year: y, from: today > june ? today : june, to: `${y}-09-30` };
}

// ── Кто открыл дату ─────────────────────────────────────────────────

export type DateOrigin = 'operator_chat' | 'operator_door' | 'admin_words' | 'migration_words' | 'vedar_estimate' | 'unknown';
export const DATE_ORIGINS: readonly DateOrigin[] = ['operator_chat', 'operator_door', 'admin_words', 'migration_words', 'vedar_estimate', 'unknown'];

/** Засчитываются в цель «даты открыла или подтвердила компания, или они записаны с её слов». */
export const ORIGINS_FROM_COMPANY: ReadonlySet<DateOrigin> = new Set<DateOrigin>(['operator_chat', 'operator_door', 'admin_words', 'migration_words']);

/**
 * Миграции, которые вставляли летние даты в `tour_availability`. Остальные
 * миграции, вставлявшие даты, — в `MIGRATIONS_WITH_PAST_DATES` с причиной;
 * миграции после 1106, которые даты только правили, — в
 * `DATE_EDITS_AFTER_VEDAR_ESTIMATES`. Новая миграция с датами пишется в свой
 * список; сторож — tests/unit/season-readiness-census.test.ts.
 */
export interface MigrationDateSource {
  /** Имя файла — как его записывает `_migrations`. */
  file: string;
  origin: Extract<DateOrigin, 'migration_words' | 'vedar_estimate'>;
  /** Туры, которым миграция вставляла даты, по адресу. */
  tourSlugs: readonly string[];
  /** Туры, которые миграция называла номером, — только у этой компании. */
  tourIds?: { partnerId: string; ids: readonly number[] };
  why: string;
}

export const MIGRATION_DATE_SOURCES: readonly MigrationDateSource[] = [
  {
    file: '1338_guide_zaporozhets_tours.sql',
    origin: 'migration_words',
    tourSlugs: ['zaporozhets-tolbachik-4-dnya', 'zaporozhets-kurilskoe-ozero-3-dnya', 'zaporozhets-kurilskoe-ozero-4-dnya'],
    why: 'даты выездов назвал сам гид в сообщении 26.10, владелец его переслал',
  },
  {
    file: '1420_laguna_expedition_open_dates.sql',
    origin: 'vedar_estimate',
    tourSlugs: [
      'lagexp-vulkany-kamchatki-4-dnya', 'lagexp-vulkany-kamchatki-5-dnej',
      'lagexp-kamchatka-na-maksimum-letnij-marshrut', 'lagexp-kamchatka-letnij-ekspress',
      'lagexp-kamchatka-na-maksimum-zimnij-marshrut', 'lagexp-vulkany-kamchatki-4-dnya-novogodnie-prazdniki',
      'lagexp-mys-mayachnyj', 'lagexp-dva-vulkana-avachinskij-pereval',
      'lagexp-k-domashnim-vulkanam-na-vezdekhode-sever-truck', 'lagexp-novyj-god-na-kamchatke',
      'lagexp-novogodnie-vulkany-kamchatki-laguna-4',
      'lagexp-novogodnie-vulkany-kamchatki-sanatorij-zhemchuzhina-kamchatki',
      'lagexp-malkinskie-dikie-goryachie-mineralnye-istochniki', 'lagexp-na-kraj-sveta-mys-mayachnyj',
      'lagexp-mys-mayachnyj-khalaktyrskij-plyazh', 'lagexp-k-gamulam-na-vilyuchinskij-pereval',
      'lagexp-siti-tur-tuda-gde-vstaet-solntse', 'lagexp-konnaya-progulka',
      'lagexp-karymshinskie-termalnye-istochniki', 'lagexp-pervyj-rassvet', 'lagexp-chasovaya-progulka',
      'lagexp-kanon-opasnyj',
      'lagexp-obljot-vulkanov-vilyuchinskij-mutnovskij-i-gorelyj-vertoljotnaya-ekskursiya',
      'lagexp-pitomnik-ezdovykh-sobak-snezhnye-psy', 'lagexp-dukh-kamchatki', 'lagexp-zelenovskie-ozerki',
      'lagexp-pogruzhenie-v-kulturu-severa',
      'lagexp-obljot-avachinskoj-bukhty-i-avachinskogo-vulkana-timonovskie-istochniki',
      'lagexp-okhotskoe-more', 'lagexp-kamchatka-termalnyj-marshrut',
    ],
    why: 'по слову владельца 11.11 «Лагуне открой все даты» Ведар открыл каждый день в сезоне тура с местами по вместимости: '
      + 'окно — выезды из календаря на сайте компании (у туров без своих дат — выезды её такого же маршрута), '
      + 'а у тура, где сезон не назван, — круглый год на 12 месяцев вперёд. '
      + 'Компания этих дат не открывала, мест при открытии не подтверждала',
  },
  {
    file: '1106_fishingkam_profile_tours_by_partner_site.sql',
    origin: 'vedar_estimate',
    tourSlugs: ['zimnyaya-rybalka-noyabr-yanvar', 'zimnyaya-rybalka-yanvar-mart', 'zimnyaya-rybalka-fevral-aprel'],
    tourIds: { partnerId: '0aaa4f05-b479-418b-9d54-2b909783dfd7', ids: [4, 5, 6, 9, 11] },
    why: 'Ведар открыл каждый день сезона с местами по вместимости; сезоны карточек по шапке миграции поставила сессия Ведара 29.09, дат с местами компания не называла',
  },
];

/**
 * Миграции после 1106 — первой миграции, чьи даты перепись считает оценкой
 * Ведара (более ранние оценки, 060 и 812, летних дат 2027 не создавали), —
 * которые правят строки
 * `tour_availability`, и что их правка значит для переписи. Правка даты
 * Ведара — даже его же миграцией — переводит её в «не записано»: правка
 * ставит время правки заново и стирает след более ранних правок, а до 1608
 * кабинет их не записывал. Новая миграция, правящая даты, пишется сюда с причиной;
 * сторож — tests/unit/season-readiness-census.test.ts.
 */
export const DATE_EDITS_AFTER_VEDAR_ESTIMATES: Readonly<Record<string, string>> = {
  '1183_tour_season_windows.sql': 'закрывала даты 2026 года двух туров вне сезона; летние даты 2027 не трогала',
  '1376_fishingkam_slots_14.sql': 'Ведар поднял места до 14 на всех будущих датах «Камчатской рыбалки» из 1106 по слову владельца 03.11 '
    + '(группа до 14, 1375), не глядя, правила ли их компания раньше. Правка компании между 30.09 и 03.11 после этого '
    + 'не видна, поэтому такие даты — «не записано», а не «открыл Ведар»',
  '1342_guide_answers_2026_10_29.sql': 'подняла места с 4 до 12 на шести датах Курильского озера гида из 1338 — это его слова, правка их не снимает',
  '1410_zaporozhets_group_unlimited.sql': 'подняла места с 4 до 12 на всех незанятых датах туров гида Андрея Запорожца; оценок Ведара у гида нет, '
    + 'а даты 1338 — его слова, правка их не снимает',
  '1421_laguna_expedition_winter_closed.sql': 'закрывала зимние даты Лагуны 01.12.2026–30.04.2027; закрытая дата в перепись не входит, летние не трогала',
  '1435_availability_closed_by.sql': 'ставила отметку «закрыл Ведар» только закрытым датам — в перепись они не входят',
  '1543_availability_slots_origin.sql': 'ставила метку «число мест назвал Ведар» будущим открытым датам 1420 «Лагуны», '
    + 'не сдвигая время правки (триггер времени на эту запись выключен); мест и закрытия не меняла — перепись видит '
    + 'эти даты как прежде',
  '1626_laguna_expedition_dates_by_site_2912.sql': 'по календарю на сайте компании открыла зимние даты пяти туров Лагуны '
    + '(по 30.04.2027), добавила 11–30.04.2027 двум снегоходным и закрыла 01.01.2027 четырём; даты с мая не трогала',
};

/**
 * Миграции, вставлявшие даты, которые в лето 2027 и позже не попадают. Перепись
 * их не ищет; список держит сторож, чтобы новая миграция с датами не прошла
 * мимо обоих списков.
 */
export const MIGRATIONS_WITH_PAST_DATES: Readonly<Record<string, string>> = {
  '060_rafting_tour_kamchatka.sql': 'даты 01.07–31.10.2026; вставка к тому же падала вместе с туром (шапка 812)',
  '124_open_tour_slots.sql': 'даты апреля — августа 2026',
  '788_bystraya_tour_honest_dates.sql': 'даты июля — августа 2026',
  '812_tour_availability_from_season.sql': 'окно сезона на год применения миграции, 2026',
  '1626_laguna_expedition_dates_by_site_2912.sql': 'добавила двум снегоходным турам Лагуны только 11–30.04.2027 — зимний сезон, в лето не попадает',
};

/** Строка, созданная миграцией: не раньше этого до отметки `_migrations` и не позже неё. */
const MIGRATION_ROW_WINDOW = `interval '10 minutes'`;

/**
 * Дата, открытая Ведаром по оценке, остаётся его оценкой, только пока строку
 * никто не правил: время правки не позже создания больше чем на минуту
 * (правило миграции 1421: триггер trigger_tour_availability_timestamp ставит
 * его при каждой правке; неизвестное время — тоже правка). До 1608 (28.12)
 * кабинет на сайте, «Календарь» в чате и кнопка «Даты» у тура гида правили
 * строку без записи, и правка могла быть подтверждением компании, поэтому
 * такая дата — «не записано», а не «Ведар». Правка самого Ведара (миграция 1376) — тоже: она
 * стирает след правок до неё. Бронь двигает время правки, когда пишет места
 * в календарь: отмена брони с отметкой «оплачено» (releaseSlotsForCancelledBooking;
 * отметку и при выключенном приёме оплаты ставит владелец кабинета) и
 * уведомление банка об оплате в приёмниках CloudPayments оператора и СБП
 * Точки: выключатель оплаты их не останавливает, и платёж, начатый до
 * выключения, запишет места и сейчас. Такая дата Ведара уходит в «не
 * записано»: это неточно, но не ложно. Даты миграции со слов компании правка
 * не меняет: компания их назвала.
 */
const NOT_EDITED_SINCE_CREATED = `ta.updated_at IS NOT NULL AND ta.updated_at <= ta.created_at + interval '1 minute'`;

/** Исходы даты в итоге открытия (чат и MAX администратора), при которых дата названа открытой. */
const OPEN_RESULTS_SQL = `('opened', 'reopened', 'updated', 'already_open')`;

/** Дата открыта по журналу с итогом `outcome.perDate` (общая форма чата и MAX администратора). */
function journalHasDate(outcome: string): string {
  return `EXISTS (SELECT 1 FROM jsonb_array_elements(
             CASE WHEN jsonb_typeof(${outcome}->'perDate') = 'array' THEN ${outcome}->'perDate' ELSE '[]'::jsonb END) r
           WHERE r->>'date' = to_char(ta.date, 'YYYY-MM-DD') AND r->>'result' IN ${OPEN_RESULTS_SQL})`;
}

/** Параметров на миграцию реестра: файл, адреса туров, компания, номера туров. */
export const PARAMS_PER_MIGRATION = 4;

/** Ветви CASE для миграций реестра: $3–$6 — первая, $7–$10 — вторая и т. д. */
function migrationBranches(): string {
  return MIGRATION_DATE_SOURCES.map((m, i) => {
    const at = (k: number) => `$${3 + i * PARAMS_PER_MIGRATION + k}`;
    const [file, slugs, partner, ids] = [at(0), at(1), at(2), at(3)];
    // Условие собрано отдельно, а не вложенным шаблоном: сторож схемы читает
    // шаблоны SQL и принял бы выражение JS внутри вложенного за колонку.
    const editRule = m.origin === 'vedar_estimate' ? NOT_EDITED_SINCE_CREATED : 'TRUE';
    return `WHEN (t.slug = ANY(${slugs}::text[])
                  OR (t.operator_id::text = ${partner}::text AND t.id = ANY(${ids}::bigint[])))
              AND EXISTS (
              SELECT 1 FROM _migrations m
               WHERE m.name = ${file}::text
                 AND ta.created_at BETWEEN m.applied_at - ${MIGRATION_ROW_WINDOW} AND m.applied_at)
              AND ${editRule}
            THEN '${m.origin}'`;
  }).join('\n        ');
}

export function migrationParams(): Array<string | readonly string[] | readonly number[]> {
  return MIGRATION_DATE_SOURCES.flatMap((m) => [m.file, m.tourSlugs, m.tourIds?.partnerId ?? '', m.tourIds?.ids ?? []]);
}

// ── Запросы ─────────────────────────────────────────────────────────

/** $1, $2 — начало и конец лета. */
export const COMPANIES_SQL = `
  SELECT p.id::text AS partner_id, p.name,
         COUNT(t.id)::int AS live_tours,
         COUNT(t.id) FILTER (
           WHERE t.schedule_kind = 'any_day'
             AND t.season_start IS NOT NULL AND t.season_end IS NOT NULL
             AND GREATEST(t.season_start, $1::date) <= LEAST(t.season_end - (${tourDaysSql('t')} - 1), $2::date))::int AS any_day_summer,
         COUNT(t.id) FILTER (
           WHERE t.schedule_kind = 'any_day'
             AND (t.season_start IS NULL OR t.season_end IS NULL))::int AS any_day_no_season,
         p.telegram_chat_id, u_reach.telegram_id AS user_telegram_id, p.max_chat_id,
         (p.user_id IS NOT NULL) AS has_account,
         (os.user_id IS NOT NULL) AS settings_recorded,
         os.auto_confirm_bookings AS auto_confirm
    FROM partners p
    JOIN operator_tours t ON t.operator_id = p.id AND ${publicTourSql('t')}
    LEFT JOIN users u_reach ON u_reach.id = p.user_id
    LEFT JOIN operator_settings os ON os.user_id = p.user_id
   GROUP BY p.id, p.name, p.telegram_chat_id, u_reach.telegram_id, p.max_chat_id, p.user_id,
            os.user_id, os.auto_confirm_bookings`;

/** $1, $2 — начало и конец лета; дальше — файл и туры каждой миграции реестра. */
export const SUMMER_DATES_SQL = `
  SELECT s.partner_id, s.origin, COUNT(*)::int AS dates, COUNT(DISTINCT s.tour_id)::int AS tours
    FROM (
      SELECT t.operator_id::text AS partner_id, t.id AS tour_id,
        CASE
          WHEN EXISTS (SELECT 1 FROM operator_chat_date_proposals pr
                        WHERE pr.tour_id = t.id AND pr.partner_id = t.operator_id AND pr.status = 'done'
                          AND ${journalHasDate('pr.outcome')})
            THEN 'operator_chat'
          WHEN ta.company_opened_via IS NOT NULL THEN 'operator_door'
          WHEN EXISTS (SELECT 1 FROM admin_chat_actions a
                        WHERE a.subject_kind = 'tour' AND a.action = 'open_dates' AND a.status = 'done'
                          AND a.subject_id = t.id::text
                          AND ${journalHasDate('a.outcome')})
            THEN 'admin_words'
          ${migrationBranches()}
          ELSE 'unknown'
        END AS origin
        FROM tour_availability ta
        JOIN operator_tours t ON t.id = ta.operator_tour_id AND ${publicTourSql('t')}
       WHERE ta.date BETWEEN $1::date AND $2::date
         AND COALESCE(ta.is_cancelled, false) = false
         AND ta.deleted_at IS NULL
    ) s
   GROUP BY s.partner_id, s.origin`;

const IS_TEST = testTouristNameSql('b.tourist_name');

/**
 * $1 — часы срока ответа, $2 — сегодня по Камчатке, $3 — источник согласия
 * «прямой вызов API», $4 — id компаний.
 */
export const BOOKING_COUNTS_SQL = `
  SELECT t.operator_id::text AS partner_id,
         COUNT(*) FILTER (WHERE NOT x.test AND b.booking_status = 'new'
                            AND b.created_at < NOW() - make_interval(hours => $1::int))::int AS new_over_24h,
         COUNT(*) FILTER (WHERE NOT x.test AND b.booking_status = 'new'
                            AND b.booking_date BETWEEN $2::date AND $2::date + 2)::int AS new_next_days,
         COUNT(*) FILTER (WHERE NOT x.test AND b.payment_status = 'paid' AND b.paid_at IS NULL)::int AS paid_without_paid_at,
         COUNT(*) FILTER (WHERE NOT x.test AND b.pd_consent_source = $3::text)::int AS consent_api,
         COUNT(*) FILTER (WHERE x.test)::int AS test_bookings
    FROM operator_bookings b
    JOIN operator_tours t ON t.id = b.operator_tour_id
    CROSS JOIN LATERAL (SELECT ${IS_TEST} AS test) x
   WHERE b.deleted_at IS NULL AND t.operator_id = ANY($4::uuid[])
   GROUP BY t.operator_id`;

const PHONE_DIGITS = `regexp_replace(COALESCE(b.tourist_phone, ''), '\\D', '', 'g')`;

/**
 * Ключ телефона — SQL-двойник `normalizePhone` (lib/mcp/normalize-phone) без
 * ведущего плюса: российский 8XXXXXXXXXX и десять цифр без плюса приводятся к
 * 7XXXXXXXXXX. Бот Кузьмича хранит номер как набран («8 914 …»), форма сайта —
 * уже приведённым («+7914…»): без ключа один человек читался бы двумя.
 * Сверку с `normalizePhone` держит сцена на настоящем PostgreSQL.
 */
export function phoneKeySql(column: string): string {
  if (!/^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/.test(column)) throw new Error(`phoneKeySql: недопустимое имя столбца ${column}`);
  const digits = `regexp_replace(COALESCE(${column}, ''), '\\D', '', 'g')`;
  const plus = `regexp_replace(COALESCE(${column}, ''), '[^0-9+]', '', 'g') LIKE '+%'`;
  return `(CASE WHEN ${digits} ~ '^8[0-9]{10}$' THEN '7' || substr(${digits}, 2)`
    + ` WHEN NOT (${plus}) AND ${digits} ~ '^[0-9]{10}$' THEN '7' || ${digits}`
    + ` ELSE ${digits} END)`;
}

const PHONE_KEY = phoneKeySql('b.tourist_phone');

/** Гостевые брони `new` одной компании на одну дату с одного телефона. $1 — id компаний. */
export const GUEST_SAME_PHONE_SQL = `
  SELECT g.partner_id, SUM(g.n)::int AS bookings
    FROM (
      SELECT t.operator_id::text AS partner_id, COUNT(*) AS n
        FROM operator_bookings b
        JOIN operator_tours t ON t.id = b.operator_tour_id
       WHERE b.deleted_at IS NULL AND b.booking_status = 'new' AND b.user_id IS NULL
         AND t.operator_id = ANY($1::uuid[])
         AND NOT ${IS_TEST}
         AND ${PHONE_DIGITS} <> ''
       GROUP BY t.operator_id, b.booking_date, ${PHONE_KEY}
      HAVING COUNT(*) >= 2
    ) g
   GROUP BY g.partner_id`;

/**
 * Брони окна медианы и первый ответ на каждую — тем же правилом ленты, что
 * во «Входящих» (`firstResponse`). $1 — начало окна, $2 — id компаний. Окно
 * в запросе шире на сутки: точную границу держит `responseStats`.
 */
export const RESPONSE_ROWS_SQL = `
  SELECT t.operator_id::text AS partner_id, b.created_at,
         ${firstResponse('operator_booking', 'b.id::text', 't.operator_id')} AS responded_at
    FROM operator_bookings b
    JOIN operator_tours t ON t.id = b.operator_tour_id
   WHERE b.deleted_at IS NULL
     AND b.created_at >= $1::timestamptz - interval '1 day'
     AND t.operator_id = ANY($2::uuid[])
     AND NOT ${IS_TEST}`;

// ── Чтение ──────────────────────────────────────────────────────────

export type Channel = 'max' | 'telegram_only' | 'none';
export type AutoConfirm = 'on' | 'off' | 'not_set' | 'no_account';

export interface DatesCount { dates: number; tours: number }

export interface BookingCounts {
  new_over_24h: number;
  new_next_days: number;
  guest_same_phone: number;
  paid_without_paid_at: number;
  consent_api: number;
}

export interface ResponseSummary {
  median_minutes: number | null;
  responded: number;
  enough: boolean;
}

export interface CompanyReadiness {
  partner_id: string;
  name: string;
  live_tours: number;
  /** null — замер дат не прочитался. */
  dates: Record<DateOrigin, DatesCount> | null;
  any_day_summer: number;
  any_day_no_season: number;
  channel: Channel;
  auto_confirm: AutoConfirm;
  /** null — брони не прочитались. */
  bookings: BookingCounts | null;
  /** null — лента ответов не прочиталась. */
  response: ResponseSummary | null;
  /**
   * Цель к 1 февраля: даты от компании или тур «в любой день», который можно
   * начать летом. null — «не знаем», причина в `goal_unknown`.
   */
  meets_goal: boolean | null;
  /**
   * Почему цель «не знаем»: даты не прочитались, или даты есть, но кто их
   * открыл или правил, не записано (кабинет на сайте, «Календарь» в чате и
   * кнопка «Даты» у тура гида записывают это только с 1608) — такие даты могут быть и
   * от компании, поэтому «нет» сказать нельзя. null — цель известна.
   */
  goal_unknown: GoalUnknown | null;
}

export type GoalUnknown = 'dates_unread' | 'origin_not_recorded';

export interface SeasonReadiness {
  today: string;
  summer: SummerWindow;
  companies: CompanyReadiness[];
  /** Пробных броней, не вошедших в счёт; null — брони не прочитались. */
  test_bookings: number | null;
  /** Замеры, которые не прочитались. */
  failures: string[];
}

type Db = { query: typeof pool.query };

export interface CompanyRow {
  partner_id: string;
  name: string;
  live_tours: number;
  any_day_summer: number;
  any_day_no_season: number;
  telegram_chat_id: string | number | null;
  user_telegram_id: string | number | null;
  max_chat_id: string | number | null;
  has_account: boolean;
  settings_recorded: boolean;
  auto_confirm: boolean | null;
}

export function channelOf(row: Pick<CompanyRow, 'telegram_chat_id' | 'user_telegram_id' | 'max_chat_id'>): Channel {
  const r = reachFrom(row);
  if (r.maxChatId != null) return 'max';
  return r.telegramChatId != null ? 'telegram_only' : 'none';
}

export function autoConfirmOf(row: Pick<CompanyRow, 'has_account' | 'settings_recorded' | 'auto_confirm'>): AutoConfirm {
  if (!row.has_account) return 'no_account';
  if (!row.settings_recorded) return 'not_set';
  return row.auto_confirm === true ? 'on' : 'off';
}

/** Целое из строки ответа: не число — отказ чтения, а не ноль. */
function int(v: unknown, what: string): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < 0) throw new Error(`${what}: не целое неотрицательное (${String(v)})`);
  return n;
}

/** Один замер: отказ назван в логе и в `failures`, наружу — null. */
async function part<T>(name: string, failures: string[], read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (err) {
    const code = (err as { code?: string })?.code ?? 'нет SQLSTATE';
    console.error(`[season-readiness] замер «${name}» не прочитался: sqlstate=${code}`, err instanceof Error ? err.message : String(err));
    failures.push(name);
    return null;
  }
}

const emptyDates = (): Record<DateOrigin, DatesCount> =>
  Object.fromEntries(DATE_ORIGINS.map((o) => [o, { dates: 0, tours: 0 }])) as Record<DateOrigin, DatesCount>;

/** Имена замеров — те же слова идут в итог владельцу. */
export const MEASURE_NAMES = {
  dates: 'летние даты',
  bookings: 'брони',
  response: 'первый ответ',
} as const;

/**
 * Перепись целиком. Не прочитался список компаний — исключение: без него
 * переписи нет. Остальные замеры при отказе дают null и имя в `failures`.
 */
export async function readSeasonReadiness(now: Date, db: Db = pool): Promise<SeasonReadiness> {
  const today = kamchatkaDate(now);
  const summer = summerWindow(today);
  const companyRows = (await db.query<CompanyRow>(COMPANIES_SQL, [summer.from, summer.to])).rows;
  const ids = companyRows.map((r) => r.partner_id);
  const failures: string[] = [];

  const dates = await part(MEASURE_NAMES.dates, failures, async () => {
    const { rows } = await db.query<{ partner_id: string; origin: string; dates: unknown; tours: unknown }>(
      SUMMER_DATES_SQL, [summer.from, summer.to, ...migrationParams()],
    );
    const by = new Map<string, Record<DateOrigin, DatesCount>>();
    for (const r of rows) {
      if (!(DATE_ORIGINS as readonly string[]).includes(r.origin)) throw new Error(`неизвестный источник даты ${r.origin}`);
      const m = by.get(r.partner_id) ?? emptyDates();
      m[r.origin as DateOrigin] = { dates: int(r.dates, 'даты'), tours: int(r.tours, 'туры') };
      by.set(r.partner_id, m);
    }
    return by;
  });

  const bookings = await part(MEASURE_NAMES.bookings, failures, async () => {
    const counts = (await db.query<Record<string, unknown> & { partner_id: string }>(
      BOOKING_COUNTS_SQL, [BOOKING_ANSWER_DEADLINE_HOURS, today, BOOKING_DIRECT_CALL_SOURCE, ids],
    )).rows;
    const guests = (await db.query<{ partner_id: string; bookings: unknown }>(GUEST_SAME_PHONE_SQL, [ids])).rows;
    const guestBy = new Map(guests.map((g) => [g.partner_id, int(g.bookings, 'гостевые брони')]));
    const by = new Map<string, BookingCounts>();
    let test = 0;
    for (const r of counts) {
      by.set(r.partner_id, {
        new_over_24h: int(r.new_over_24h, 'new дольше суток'),
        new_next_days: int(r.new_next_days, 'new на ближайшие дни'),
        guest_same_phone: 0,
        paid_without_paid_at: int(r.paid_without_paid_at, 'оплачено без времени'),
        consent_api: int(r.consent_api, 'согласие api'),
      });
      test += int(r.test_bookings, 'пробные брони');
    }
    for (const [id, n] of guestBy) {
      const b = by.get(id);
      if (!b) throw new Error('гостевые брони у компании без броней');
      b.guest_same_phone = n;
    }
    return { by, test };
  });

  const windowStartMs = now.getTime() - RESPONSE_WINDOW_DAYS * 86_400_000;
  const responses = await part(MEASURE_NAMES.response, failures, async () => {
    const { rows } = await db.query<{ partner_id: string; created_at: Date | string; responded_at: Date | string | null }>(
      RESPONSE_ROWS_SQL, [new Date(windowStartMs).toISOString(), ids],
    );
    const by = new Map<string, Array<{ created_at: Date | string; responded_at: Date | string | null }>>();
    for (const r of rows) by.set(r.partner_id, [...(by.get(r.partner_id) ?? []), r]);
    return by;
  });

  const companies = companyRows.map((r): CompanyReadiness => {
    const d = dates === null ? null : (dates.get(r.partner_id) ?? emptyDates());
    const anyDaySummer = int(r.any_day_summer, 'любой день с сезоном');
    const fromCompany = d === null ? 0 : DATE_ORIGINS.filter((o) => ORIGINS_FROM_COMPANY.has(o)).reduce((s, o) => s + d[o].dates, 0);
    let meets: boolean | null;
    let goalUnknown: GoalUnknown | null = null;
    if (anyDaySummer > 0 || fromCompany > 0) meets = true;
    else if (d === null) { meets = null; goalUnknown = 'dates_unread'; }
    else if (d.unknown.dates > 0) { meets = null; goalUnknown = 'origin_not_recorded'; }
    else meets = false;
    let response: ResponseSummary | null = null;
    if (responses !== null) {
      const stats = responseStats(
        (responses.get(r.partner_id) ?? []).map((x) => ({ kind: 'operator_booking' as const, ...x })),
        windowStartMs, true,
      );
      response = { median_minutes: stats.median_minutes, responded: stats.responded, enough: stats.enough };
    }
    return {
      partner_id: r.partner_id,
      name: r.name,
      live_tours: int(r.live_tours, 'живые туры'),
      dates: d,
      any_day_summer: anyDaySummer,
      any_day_no_season: int(r.any_day_no_season, 'любой день без сезона'),
      channel: channelOf(r),
      auto_confirm: autoConfirmOf(r),
      bookings: bookings === null ? null : (bookings.by.get(r.partner_id) ?? {
        new_over_24h: 0, new_next_days: 0, guest_same_phone: 0, paid_without_paid_at: 0, consent_api: 0,
      }),
      response,
      meets_goal: meets,
      goal_unknown: goalUnknown,
    };
  }).sort((a, b) => a.name.localeCompare(b.name, 'ru'));

  return { today, summer, companies, test_bookings: bookings === null ? null : bookings.test, failures };
}

// ── Текст владельцу ─────────────────────────────────────────────────

const ddmm = (iso: string): string => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
const ddmmyyyy = (iso: string): string => `${ddmm(iso)}.${iso.slice(0, 4)}`;

const ORIGIN_WORDS: Record<DateOrigin, string> = {
  operator_chat: 'открыла или подтвердила компания в чате',
  operator_door: 'открыла или подтвердила компания в кабинете, кнопками чата или в мини-приложении',
  admin_words: 'открыл или подтвердил администратор в MAX с её слов',
  migration_words: 'записаны миграцией с её слов',
  vedar_estimate: 'открыл Ведар сам — это не слово компании, в цель не идут',
  unknown: 'кто открыл или правил, не записано',
};

const CHANNEL_WORDS: Record<Channel, string> = {
  max: 'MAX, кнопки ответа на бронь прямо в уведомлении',
  telegram_only: 'только Telegram: в уведомлении о брони кнопок ответа нет, только ссылка «Открыть бронь»; ответ кнопками во «Входящих» чата',
  none: 'чата нет',
};

const AUTO_WORDS: Record<AutoConfirm, string> = {
  on: 'включено',
  off: 'выключено',
  not_set: 'не настраивалось, по умолчанию выключено',
  no_account: 'кабинета нет',
};

function datesLine(d: Record<DateOrigin, DatesCount> | null): string {
  if (d === null) return 'Летние даты: не прочитано.';
  const parts = DATE_ORIGINS.filter((o) => d[o].dates > 0).map((o) => `${ORIGIN_WORDS[o]} — ${d[o].dates} (туров ${d[o].tours})`);
  return parts.length === 0 ? 'Летних дат нет.' : `Летние даты: ${parts.join('; ')}.`;
}

function bookingsLine(b: BookingCounts | null): string {
  if (b === null) return 'Брони: не прочитано.';
  const parts = [
    b.new_over_24h > 0 ? `без ответа дольше ${BOOKING_ANSWER_DEADLINE_HOURS} часов — ${b.new_over_24h}` : null,
    b.new_next_days > 0 ? `без ответа на сегодня, завтра и послезавтра — ${b.new_next_days}` : null,
    b.guest_same_phone > 0 ? `гостевые с одного телефона на одну дату — ${b.guest_same_phone}` : null,
    b.paid_without_paid_at > 0 ? `«оплачено» без времени оплаты — ${b.paid_without_paid_at}` : null,
    b.consent_api > 0 ? `созданы прямым вызовом API — ${b.consent_api}` : null,
  ].filter((x): x is string => x !== null);
  return parts.length === 0 ? 'Брони: тревог нет.' : `Брони: ${parts.join('; ')}.`;
}

function responseLine(r: ResponseSummary | null): string {
  if (r === null) return `Первый ответ за ${RESPONSE_WINDOW_DAYS} дней: не прочитано.`;
  if (!r.enough || r.median_minutes === null) {
    return `Первый ответ за ${RESPONSE_WINDOW_DAYS} дней: мало данных (ответов ${r.responded}, нужно ${RESPONSE_MIN_SAMPLE}).`;
  }
  return `Первый ответ за ${RESPONSE_WINDOW_DAYS} дней: медиана ${r.median_minutes} мин (ответов ${r.responded}).`;
}

const GOAL_WORDS = (c: CompanyReadiness): string => {
  if (c.meets_goal === true) return 'Цель: есть.';
  if (c.meets_goal === false) return 'Цель: нет.';
  return c.goal_unknown === 'origin_not_recorded'
    ? 'Цель: не знаем — даты есть, но кто их открыл или правил, не записано.'
    : 'Цель: не знаем — даты не прочитаны.';
};

function companyBlock(c: CompanyReadiness): string {
  const anyDay = c.any_day_summer > 0 || c.any_day_no_season > 0
    ? `«В любой день сезона»: можно начать летом — ${c.any_day_summer}`
      + (c.any_day_no_season > 0 ? `, без записанного сезона — ${c.any_day_no_season}` : '') + '.'
    : null;
  return [
    `<b>${escapeLine(c.name)}</b> — туров на витрине ${c.live_tours}`,
    datesLine(c.dates),
    ...(anyDay ? [anyDay] : []),
    GOAL_WORDS(c),
    `Чат: ${CHANNEL_WORDS[c.channel]}. Автоподтверждение: ${AUTO_WORDS[c.auto_confirm]}.`,
    bookingsLine(c.bookings),
    responseLine(c.response),
  ].join('\n');
}

/**
 * Итог владельцу. Блоки компаний идут, пока сообщение укладывается в предел
 * Telegram; не уместившиеся названы числом, а не отброшены молча.
 */
export function buildSeasonReadinessText(r: SeasonReadiness, limit = WATCHDOG_MESSAGE_LIMIT): string {
  const meets = r.companies.filter((c) => c.meets_goal === true).length;
  const notRecorded = r.companies.filter((c) => c.goal_unknown === 'origin_not_recorded').length;
  const unread = r.companies.filter((c) => c.goal_unknown === 'dates_unread').length;
  const head = [
    `<b>Готовность к лету ${r.summer.year}</b> — перепись на ${ddmm(r.today)}`,
    `Компаний с турами на витрине: ${r.companies.length}. Лето — ${ddmm(r.summer.from)}–${ddmmyyyy(r.summer.to)}, прошедшие дни не считаются.`,
    `Цель к 1 февраля: у каждой компании летние даты, открытые ею или с её слов, или тур «в любой день сезона», который можно начать летом. Сейчас: ${meets} из ${r.companies.length}`
      + (notRecorded > 0 ? `; не знаем у ${notRecorded}: даты есть, но кто их открыл или правил, не записано` : '')
      + (unread > 0 ? `; не знаем у ${unread}: даты не прочитаны` : '') + '.',
  ].join('\n');

  const tail: string[] = [];
  if (r.test_bookings !== null && r.test_bookings > 0) tail.push(`Пробные брони (имя начинается со слова «тест» или «test») в счёт не вошли: ${r.test_bookings}.`);
  if (r.failures.length > 0) tail.push(`Не прочитано: ${r.failures.join(', ')}. Это отказ замера, а не ноль.`);
  tail.push('Первый ответ — по ленте CRM: ответ мимо ленты сюда не попадает, лента пишется не всеми дверями.');
  tail.push('Кабинет на сайте, кнопки чата и мини-приложение записывают, что дату открыла компания, с 28.12.2026. '
    + 'Даты, открытые там раньше, и даты Ведара, которые потом правили, — «кто открыл или правил, не записано»: '
    + 'компания снимет вопрос, если ещё раз сохранит дату. '
    + 'Если других дат от компании и тура «в любой день сезона» у неё нет, цель — «не знаем», а не «нет».');
  const footer = tail.join('\n');

  const blocks: string[] = [];
  let used = head.length + footer.length + 4;
  let omitted = 0;
  for (const c of r.companies) {
    const b = companyBlock(c);
    if (omitted === 0 && used + b.length + 2 <= limit - 80) {
      blocks.push(b);
      used += b.length + 2;
    } else {
      omitted++;
    }
  }
  if (omitted > 0) blocks.push(`Ещё компаний: ${omitted} — не уместились в сообщение; полный список — в ответе переписи с ?dry=1.`);
  return [head, ...blocks, footer].join('\n\n');
}

// ── Отметка «отправлено» ────────────────────────────────────────────

const ALREADY_SENT_SQL = `
  SELECT 1
    FROM agent_run_history
   WHERE agent_id = $2
     AND metadata->>'week' = $1
     AND metadata->>'delivered' = 'true'
   LIMIT 1`;

/** Ушла ли перепись этой недели. Отказ чтения — исключение: «не знаю» не равно «нет». */
export async function seasonReadinessAlreadySent(week: string, db: Db = pool): Promise<boolean> {
  const { rows } = await db.query(ALREADY_SENT_SQL, [week, SEASON_READINESS_AGENT_ID]);
  return rows.length > 0;
}

/**
 * Числа для журнала прогонов — без названий компаний. Число из замера,
 * который не прочитался, — null, а не ноль: «не знаю» не равно «нет».
 */
export function seasonReadinessCounts(r: SeasonReadiness): Record<string, number | null> {
  const count = (f: (c: CompanyReadiness) => boolean) => r.companies.filter(f).length;
  const datesRead = !r.failures.includes(MEASURE_NAMES.dates);
  const bookingsRead = !r.failures.includes(MEASURE_NAMES.bookings);
  return {
    companies: r.companies.length,
    meets_goal: datesRead ? count((c) => c.meets_goal === true) : null,
    goal_origin_not_recorded: datesRead ? count((c) => c.goal_unknown === 'origin_not_recorded') : null,
    channel_max: count((c) => c.channel === 'max'),
    channel_telegram_only: count((c) => c.channel === 'telegram_only'),
    auto_confirm_on: count((c) => c.auto_confirm === 'on'),
    new_over_24h: bookingsRead ? r.companies.reduce((s, c) => s + (c.bookings?.new_over_24h ?? 0), 0) : null,
    failed_measures: r.failures.length,
  };
}
