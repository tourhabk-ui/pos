/**
 * Словарь именованных шагов воронки (стратегия 14.08, «активированные поездки»).
 *
 * ЕДИНСТВЕННЫЙ источник имён: клиентский маяк (lib/funnel/beacon.ts) и приёмник
 * (app/api/funnel/route.ts) читают шаги отсюда — расходиться им нечем. Просмотры
 * страниц сюда НЕ входят: их пишет собственная метрика (PageViewTracker →
 * page_views), маяк шлёт только ВЗАИМОДЕЙСТВИЯ, которых в page_views нет по
 * построению (владелец 08.08: «у нас была настроена своя метрика»).
 *
 * Смысл шагов:
 *   booking_start            — первое касание формы брони (entityId = id тура)
 *   planner_started          — первое осмысленное действие в анкете планировщика
 *   planner_result_viewed    — планировщик отдал план (дни получены и показаны)
 *   plan_saved               — план сохранён в поездки
 *   plan_sent_to_telegram    — план отправлен в Telegram (кнопка отправки)
 *   partner_contact          — нажат контакт исполнителя (entityId = id тура на
 *                              карточке тура, id компании на её странице и в
 *                              планере; source = вид канала,
 *                              lib/funnel/contact-channel) — #4951
 *   mchs_registration_start  — переход к регистрации маршрута в МЧС из плана
 *   offline_bundle_download  — скачан офлайн-пакет плана (GPX)
 *   stay_search              — поиск жилья с условиями (entityId = канал и
 *                              исход, lib/stay/demand.ts: web:found, agent:empty…)
 *   stay_booking_start       — первое касание формы брони жилья (entityId = id объекта)
 *   stay_external_booking    — переход на бронь на сайте самого объекта
 *                              (entityId = id объекта, миграция 1109)
 *   stay_phone_call          — нажата «Позвонить» на карточке объекта без своего
 *                              сайта брони (entityId = id объекта, миграция 1179)
 *   stay_message_click      — нажата ссылка на чат в мессенджере на карточке
 *                              объекта (entityId = id объекта, миграция 1181)
 *   lead_start              — первое касание заявки на подбор: форма /request
 *                              (entityId = 'request') или «Запросить подробное
 *                              предложение» в планировщике (entityId = 'planner')
 *                              — #3951
 *   stay_request_start      — первое касание заявки хозяину жилья без номеров
 *                              (entityId = id объекта) — #3951
 *
 * Шаги `tool_*` — полезные действия инструмента (TOOL_STEPS ниже, #4946).
 *
 * Пять шагов жилья — счётчик спроса на жильё (решение владельца 29.09): платить
 * TravelLine за подключение (100 000 ₽ + минимум 200 000 ₽ в год) имеет смысл,
 * только когда видно, что жильё ищут. В NSM они НЕ входят: «активированная
 * поездка» определена стратегией 14.08, и расширять её молча нельзя.
 *
 * NSM «активированные поездки» = уникальные посетители за неделю с
 * planner_result_viewed И хотя бы одним действием исполнения (plan_saved,
 * plan_sent_to_telegram, partner_contact, booking_start,
 * mchs_registration_start, offline_bundle_download).
 */

/**
 * Полезные действия инструмента (#4946): человек не открыл страницу, а
 * воспользовался ей. Одно касание, entityId — только код:
 *
 *   tool_weather      — выбрано место в погоде (адрес места)
 *   tool_flights      — рейс найден поиском (`search`), без текста; закрепление
 *                       рейса не шлётся: его кнопка обещает не ходить в сеть
 *   tool_map_place    — на карте открыта карточка места (id места)
 *   tool_route_start  — маршрут выбран для навигатора (id маршрута)
 *   tool_sos_open     — экран SOS открыт человеком, а не показан без сети
 *                       вместо другой страницы
 *   tool_sos_call     — нажат звонок (`call_112`) или SMS (`sms_112`);
 *                       отправка координат уже пишется в sos_events
 *   tool_offline_open — страница открыта без сети (уходит, когда сеть вернулась)
 *   tool_kuzmich_ask  — вопрос Кузьмичу на сайте (где спрошено), без текста
 *   tool_favorite     — добавлено в избранное (вид: место, тур…)
 *
 * В «активированные поездки» они не входят: определение дал владелец 14.08.
 */
export const TOOL_STEPS = [
  'tool_weather',
  'tool_flights',
  'tool_map_place',
  'tool_route_start',
  'tool_sos_open',
  'tool_sos_call',
  'tool_offline_open',
  'tool_kuzmich_ask',
  'tool_favorite',
] as const;
export type ToolStep = (typeof TOOL_STEPS)[number];

/** Шаг словами — для воронки админки. */
export const TOOL_STEP_RU: Record<ToolStep, string> = {
  tool_weather: 'выбрали место в погоде',
  tool_flights: 'искали рейс на табло',
  tool_map_place: 'открыли место на карте',
  tool_route_start: 'начали маршрут',
  tool_sos_open: 'открыли экран SOS',
  tool_sos_call: 'нажали 112',
  tool_offline_open: 'открыли без сети',
  tool_kuzmich_ask: 'спросили Кузьмича',
  tool_favorite: 'добавили в избранное',
};

export const FUNNEL_STEPS = [
  'booking_start',
  'planner_started',
  'planner_result_viewed',
  'plan_saved',
  'plan_sent_to_telegram',
  'partner_contact',
  'mchs_registration_start',
  'offline_bundle_download',
  'stay_search',
  'stay_booking_start',
  'stay_external_booking',
  'stay_phone_call',
  'stay_message_click',
  'lead_start',
  'stay_request_start',
  ...TOOL_STEPS,
] as const;

export type FunnelStep = (typeof FUNNEL_STEPS)[number];

/**
 * Шаги, которые пишет СЕРВЕР, а не маяк (#2882, 30.10). Маяк их не принимает
 * (`z.enum(FUNNEL_STEPS)` в приёмнике): «заявка отправлена» и «отказ» — факты
 * сервера, и браузер их не вправе сообщать за него.
 *
 *   booking_submitted — бронь тура заведена (lib/bookings/reserve, любая
 *                       дверь: форма сайта, Кузьмич, агент, запрос мест);
 *                       entity_id = id тура, source = created_via
 *   booking_rejected  — попытка брони отклонена; reason — код из
 *                       BOOKING_REJECT_REASONS, entity_id = id тура (если
 *                       назван), source = канал
 *
 *   request_submitted — заявка любого другого вида записана (#3951): подбор,
 *                       часть поездки у менеджера, машина, прокат, жильё,
 *                       запрос мест. source = «вид:дверь» (requestSource),
 *                       entity_id = id тура или объекта, если он есть. Бронь
 *                       тура сюда не входит — её считает booking_submitted.
 *   agent_draft_created  — ИИ-агент собрал черновик заявки, ссылка на /confirm
 *                          выдана (entity_id = инструмент, source = mcp|a2a)
 *   agent_draft_opened   — человек впервые открыл ссылку черновика
 *   agent_draft_sent     — человек нажал «Отправить», заявка записана
 *   agent_draft_expired  — черновик удалён неотправленным по сроку ссылки
 *
 * Ни в одном шаге нет имени, телефона, почты, текста заявки и токена ссылки.
 * Просмотр карточки тура сюда по-прежнему не входит: его пишет собственная
 * метрика (page_views), владелец 08.08.
 */
export const SERVER_FUNNEL_STEPS = [
  'booking_submitted',
  'booking_rejected',
  'request_submitted',
  'agent_draft_created',
  'agent_draft_opened',
  'agent_draft_sent',
  'agent_draft_expired',
] as const;
export type ServerFunnelStep = (typeof SERVER_FUNNEL_STEPS)[number];

/** Все шаги воронки — для срезов и отчётов; маяк знает только FUNNEL_STEPS. */
export const ALL_FUNNEL_STEPS = [...FUNNEL_STEPS, ...SERVER_FUNNEL_STEPS] as const;
export type AnyFunnelStep = (typeof ALL_FUNNEL_STEPS)[number];

/**
 * Причины отказа в брони — коды, не текст. Восемь первых — коды
 * `ReserveError` (lib/bookings/reserve): новый код отказа там не соберётся,
 * пока не назван здесь (reason у booking_rejected типизирован этим словарём).
 * Остальные — отказы двери сайта до общего модуля и сбой сервера.
 */
export const BOOKING_REJECT_REASONS = [
  'NOT_FOUND',            // тура нет, снят с публикации или удалён
  'DATE_BLOCKED',         // оператор закрыл дату в календаре
  'DATE_CLOSED_BY_PLATFORM', // дату закрыл Ведар по оценке, оператор её не закрывал
  'MAX_EXCEEDED',         // запрошено больше, чем вмещает тур или дата
  'NO_SLOTS',             // мест на дату не осталось
  'OUT_OF_SEASON',        // даты нет в календаре, и она вне сезона тура
  'PRICE_UNKNOWN',        // суммы нет: группа вне ступеней цены или у тура цены нет
  'DUPLICATE',            // у аккаунта уже есть живая бронь на этот тур и дату
  'DATE_PAST',           // дата в прошлом (проверка формы сайта)
  'GUEST_EMAIL_REQUIRED', // гость без e-mail — только в истории: с 14.12 гостевой брони нет
  'INVALID_FORM',         // форма не прошла проверку схемы
  'SERVER_ERROR',         // сбой сервера при заведении брони
] as const;
export type BookingRejectReason = (typeof BOOKING_REJECT_REASONS)[number];

/** Причина словами — для строк сводки и дайджеста. */
export const BOOKING_REJECT_REASON_RU: Record<BookingRejectReason, string> = {
  NOT_FOUND: 'тур не найден или снят с витрины',
  DATE_BLOCKED: 'дата закрыта оператором',
  DATE_CLOSED_BY_PLATFORM: 'дата закрыта Ведаром по оценке',
  MAX_EXCEEDED: 'группа больше вместимости',
  NO_SLOTS: 'мест на дату нет',
  OUT_OF_SEASON: 'дата вне сезона',
  PRICE_UNKNOWN: 'цена не названа (у тура или для группы)',
  DUPLICATE: 'повторная бронь того же аккаунта на тот же день',
  DATE_PAST: 'дата в прошлом',
  GUEST_EMAIL_REQUIRED: 'гость без e-mail',
  INVALID_FORM: 'форма не прошла проверку',
  SERVER_ERROR: 'сбой сервера',
};

/**
 * Вид записанной заявки (#3951) — первая половина `source` у request_submitted.
 * `tour` — заявка на конкретный тур, ушедшая лидом (MCP create_booking_request,
 * вопрос о дате со страницы тура). Бронь тура в системе — не вид здесь: её
 * пишет booking_submitted, и сводка считает её тем же видом «тур».
 */
export const FUNNEL_REQUEST_KINDS = ['tour', 'lead', 'trip', 'charter', 'rental', 'stay', 'seat'] as const;
export type FunnelRequestKind = (typeof FUNNEL_REQUEST_KINDS)[number];

/** Вид словами — для карточки сводки дня и воронки. */
export const FUNNEL_REQUEST_KIND_RU: Record<FunnelRequestKind, string> = {
  tour: 'тур',
  seat: 'запрос мест',
  lead: 'подбор',
  trip: 'поездка у менеджера',
  charter: 'машина',
  rental: 'прокат',
  stay: 'жильё',
};

/** Колонка source — VARCHAR(40), миграция 1358. */
export const FUNNEL_SOURCE_MAX = 40;

/**
 * Источник брони, заведённой ответом оператора на запрос мест
 * (lib/seat-requests): сам запрос уже записан как `seat:…`, и счёт заявок
 * эту бронь второй раз не берёт.
 */
export const SEAT_ANSWER_BOOKING_SOURCE = 'seat_request';

/** `source` заявки: «вид:дверь», дверь — канал входа (site_planner, mcp, a2a …). */
export function requestSource(kind: FunnelRequestKind, door: string): string {
  const d = door.trim() || 'other';
  return `${kind}:${d}`.slice(0, FUNNEL_SOURCE_MAX);
}

/** Действия исполнения — вторая половина «активированной поездки». */
export const EXECUTION_STEPS: readonly FunnelStep[] = [
  'plan_saved',
  'plan_sent_to_telegram',
  'partner_contact',
  'booking_start',
  'mchs_registration_start',
  'offline_bundle_download',
];

/** Полезные действия за окно — ответ отчёта. Лежит здесь, а не у запроса: экран не тянет серверный модуль. */
export interface ToolActions {
  /** Человеко-дней, в которые сделано хотя бы одно полезное действие. */
  visitor_days: number;
  /** Все шаги словаря, и с нулями: пропавшая строка читалась бы как «шага нет». */
  by_step: Array<{ step: ToolStep; visitor_days: number; events: number }>;
}
