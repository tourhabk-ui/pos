/**
 * lib/agents/cron-registry.ts
 *
 * Единый реестр запланированных cron-агентов платформы — источник правды для
 * liveness-панели «AI и автоматизации». Расписания сверены с
 * .github/workflows/cron-*.yml; agentId — по фактическим писателям в
 * agent_run_history (grep logAgentRun / INSERT INTO agent_run_history).
 *
 * Принцип «не врать»: agentId === null означает, что cron НЕ пишет телеметрию в
 * agent_run_history. Такой агент показывается со статусом «нет телеметрии», а НЕ
 * зелёным. Врать зелёным про непроверяемую джобу запрещено.
 *
 * Меняешь cron в workflow — обнови cron/everyMin здесь. Реестр — данные, не код.
 */

export type CronTier = 'safety' | 'ops' | 'growth' | 'content' | 'quality';

export interface CronEntry {
  /** Стабильный ключ строки */
  key: string;
  /** Человеческое имя */
  label: string;
  /** Что делает — одна строка */
  description: string;
  /** Файл workflow (для ссылки на GitHub Actions) */
  workflow: string;
  /** cron-выражение как в workflow */
  cron: string;
  /** Человеческое расписание */
  schedule: string;
  /** Ожидаемый максимальный интервал между запусками, мин (для liveness) */
  everyMin: number;
  /** Разряд критичности — определяет порог тревоги и порядок */
  tier: CronTier;
  /** agent_id в agent_run_history или null, если джоба не инструментирована */
  agentId: string | null;
  /** Можно ли запустить вручную через /api/admin/agents/trigger */
  triggerable: boolean;
  /**
   * Собственный /api/cron/<endpoint> записи. Нужен, когда `workflow` общий
   * на несколько записей (20.09, сведение семи safety/ops-кронов в
   * cron-safety-heartbeat.yml): без него честность agentId нельзя сверить —
   * «чей это /api/cron/*» решается чтением всего файла, а в общем файле
   * ответ неоднозначен. Для записей с собственным файлом не нужен — сторож
   * `cron-registry-honesty.test.ts` выводит эндпоинт из workflow сам.
   */
  endpoint?: string;
  /**
   * Единственный запуск — расписание GitHub, второй ноги нет.
   * Порог «молчит» тогда считается от фактической доставки Actions
   * (lib/agents/cron-liveness.ts, GITHUB_CRON_FLOOR_MIN), а не от строки cron.
   */
  githubOnly?: boolean;
}

const DAY = 1440;
const WEEK = 10080;
const MONTH = 44640; // 31 сутки — верхняя граница для ежемесячных джоб

// Порядок разрядов: сначала безопасность
export const TIER_ORDER: CronTier[] = ['safety', 'ops', 'quality', 'growth', 'content'];

export const TIER_LABELS: Record<CronTier, string> = {
  safety: 'Безопасность',
  ops: 'Операции',
  quality: 'Качество',
  growth: 'Рост',
  content: 'Контент',
};

export const CRON_REGISTRY: CronEntry[] = [
  // ── Безопасность ─────────────────────────────────────────────────────────
  {
    key: 'safety-ingest', label: 'Safety Ingest',
    description: 'КБГС РАН / МЧС фиды → тревоги (цунами от 185 км ≈ 15 мин).',
    // Адрес явно (10.10): тот же workflow второй ходкой зовёт
    // /api/cron/road-basis — снимки приказов к дорожным закрытиям.
    endpoint: 'safety-ingest',
    workflow: 'cron-safety-ingest.yml', cron: '*/5 * * * *', schedule: 'каждые 5 мин',
    everyMin: 5, tier: 'safety', agentId: 'safety-ingest', triggerable: false,
  },
  {
    key: 'watchdog', label: 'Watchdog',
    description: 'Единственный сторож: SOS-таймаут, брони без подтверждения, лиды, мёртвый сейсмо-крон.',
    workflow: 'cron-watchdog.yml', cron: '27 * * * *', schedule: 'каждые 30 мин (прод); GitHub — запасной раз в час',
    everyMin: 30, tier: 'safety', agentId: 'watchdog', triggerable: true,
    // Свой эндпоинт назван явно. Заведено 21.09, когда `cron-watchdog.yml`
    // звал ТРИ адреса (ещё проверку вебхука Telegram и бюджета AI) и «чей это
    // /api/cron/*» из файла было неоднозначно — сторож `cron-second-leg` на
    // неоднозначности отказался гадать. С 15.10 (аудит, P2-18) те два шага
    // убраны как дубли своих расписаний, и адрес в файле один; поле оставлено
    // явным, чтобы новый шаг в файле не сделал вывод снова неоднозначным.
    endpoint: 'watchdog',
  },
  {
    key: 'sos-bridge', label: 'SOS Events Bridge',
    description: 'Мост SOS-событий в шину агентов.',
    workflow: 'cron-safety-heartbeat.yml', cron: '12,42 * * * *', schedule: 'каждые 30 мин',
    everyMin: 30, tier: 'safety', agentId: 'sos-bridge', triggerable: false,
    endpoint: 'sos-events-bridge',
  },
  {
    key: 'danger-analysis', label: 'Danger Analysis',
    description: 'Оценка риска по зонам Камчатки.',
    workflow: 'cron-safety-heartbeat.yml', cron: '12,42 * * * *', schedule: 'каждые 30 мин',
    everyMin: 30, tier: 'safety', agentId: 'danger-analysis', triggerable: false,
    endpoint: 'danger-analysis',
  },
  {
    key: 'checkin-watchdog', label: 'Check-in Watchdog',
    description: 'Эскалация просроченных регистраций туристов (МЧС).',
    workflow: 'cron-checkin-watchdog.yml', cron: '0 * * * *', schedule: 'каждый час',
    everyMin: 60, tier: 'safety', agentId: 'checkin-watchdog', triggerable: false,
  },
  {
    key: 'kvert-acc', label: 'KVERT ACC',
    description: 'Авиационные цветовые коды вулканов (KVERT).',
    workflow: 'cron-kvert-acc.yml', cron: '17 */6 * * *', schedule: 'каждые 6 ч',
    everyMin: 360, tier: 'safety', agentId: 'kvert-acc', triggerable: false,
  },
  {
    key: 'safety-check', label: 'Safety Self-Check',
    description: 'Синтетическая проверка safety-флоу.',
    workflow: 'cron-safety-check.yml', cron: '15 */6 * * *', schedule: 'каждые 6 ч',
    everyMin: 360, tier: 'safety', agentId: 'safety-check', triggerable: false,
  },
  {
    // Второй свидетель цунами (29.10): PTWC видит угрозу точкам края, а в
    // ленте официальной тревоги нет — дежурный разбужен. tsunami_warning
    // этот крон не пишет и не снимает; туристу PTWC не показывается.
    key: 'ptwc-check', label: 'PTWC — сверка цунами',
    description: 'Последний бюллетень PTWC (tsunami.gov): угроза точкам края без официальной тревоги в ленте → дежурному. Только чтение.',
    workflow: 'cron-safety-heartbeat.yml', cron: '12,42 * * * *', schedule: 'каждые 30 мин',
    everyMin: 30, tier: 'safety', agentId: 'ptwc-check', triggerable: false,
    endpoint: 'ptwc-check',
  },
  {
    key: 'rescue', label: 'Rescue',
    description: 'Погодные угрозы ближайшим турам + отток операторов. SOS/брони — у Watchdog.',
    workflow: 'cron-safety-heartbeat.yml', cron: '12,42 * * * *', schedule: 'каждые 30 мин',
    everyMin: 30, tier: 'safety', agentId: 'rescue', triggerable: true,
    endpoint: 'rescue',
  },

  // ── Операции ─────────────────────────────────────────────────────────────
  {
    // Суточная сводка КФ ФИЦ ЕГС РАН о вулканах — вторая шкала для радара
    // рядом с авиационным кодом KVERT (решение владельца 24.09).
    key: 'emsd-vmon-sync', label: 'Сводка вулканов КФ ЕГС',
    description: 'Суточная сводка КФ ФИЦ ЕГС РАН (emsd.ru/vmon) → volcano_bulletin_kfegs; радар показывает её рядом с KVERT.',
    workflow: 'cron-safety-heartbeat.yml', cron: '12,42 * * * *', schedule: 'каждый час (аренда окна)',
    everyMin: 60, tier: 'safety', agentId: 'emsd-vmon-sync', triggerable: false,
    endpoint: 'emsd-vmon-sync',
  },
  {
    // Суточный прогноз Камчатского УГМС по районам (29.10, владелец: «есть же
    // камчатский гидромет») — дословно на /weather и у Кузьмича рядом с моделью.
    key: 'ugms-forecast', label: 'Прогноз Камчатского УГМС',
    description: 'kammeteo.ru: прогноз на сутки и на 2–3 суток по районам → ugms_forecasts; /weather и Кузьмич показывают его дословно.',
    workflow: 'cron-safety-heartbeat.yml', cron: '12,42 * * * *', schedule: 'каждый час (аренда окна)',
    everyMin: 60, tier: 'ops', agentId: 'ugms-forecast', triggerable: false,
    endpoint: 'ugms-forecast',
  },
  {
    key: 'volcano-merge-gate', label: 'Volcano OS Merge Gate',
    description: 'Единственный human gate: readiness agent-PR, карточка решения, label needs-owner-merge, Telegram владельцу.',
    workflow: 'volcano-merge-gate.yml', cron: '23 */2 * * *', schedule: 'раз в 2 часа + события PR',
    everyMin: 120, tier: 'ops', agentId: 'merge_gate', triggerable: false,
    githubOnly: true,
  },
  {
    key: 'kernel-worker', label: 'Volcano OS Worker',
    description: 'Worker очереди ядра: одобренные инициативы → policy allow/deny → эффект с pre_commit-проверкой.',
    workflow: 'cron-safety-heartbeat.yml', cron: '12,42 * * * *', schedule: 'каждые 30 мин',
    everyMin: 30, tier: 'ops', agentId: 'kernel_worker', triggerable: false,
    endpoint: 'kernel-worker',
  },
  // Три записи ниже до 15.10 стояли с agentId: null — «нет телеметрии», и
  // вопрос «запускался ли вообще» им не задавал никто (находка аудита P4-07:
  // 21 запись реестра из 55 без отметки прогона). leads и max-webhook теперь
  // пишут recordCronRun под своим ключом; tg-watchdog писал строку и раньше —
  // по ней следующая проверка узнаёт повтор ошибки доставки, — но реестр её
  // не читал. Имя агента у него прежнее, второй строки на прогон нет.
  {
    key: 'leads', label: 'Lead Processing',
    description: 'AI-обработка лидов + follow-up напоминания.',
    workflow: 'cron-safety-heartbeat.yml', cron: '12,42 * * * *', schedule: 'каждые 30 мин',
    everyMin: 30, tier: 'ops', agentId: 'leads', triggerable: false,
    endpoint: 'leads-process',
  },
  {
    key: 'tg-watchdog', label: 'Telegram Webhook Watchdog',
    description: 'Проверка и починка вебхука бота.',
    workflow: 'cron-safety-heartbeat.yml', cron: '12,42 * * * *', schedule: 'каждые 30 мин',
    everyMin: 30, tier: 'ops', agentId: 'telegram-webhook-watchdog', triggerable: false,
    endpoint: 'telegram-webhook-watchdog',
  },
  {
    key: 'max-webhook', label: 'MAX Webhook Keepalive',
    description: 'Держит webhook-подписку Кузьмича в MAX, регистрирует заново при потере.',
    workflow: 'cron-max-webhook.yml', cron: '17 */6 * * *', schedule: 'каждые 6 часов',
    everyMin: 360, tier: 'ops', agentId: 'max-webhook', triggerable: false,
  },
  {
    key: 'health', label: 'System Health Check',
    description: 'AI-провайдеры, БД, платежи.',
    workflow: 'cron-health.yml', cron: '20 * * * *', schedule: 'каждый час',
    everyMin: 60, tier: 'ops', agentId: 'health', triggerable: false,
  },
  {
    key: 'llm-budget', label: 'LLM Budget Check',
    description: 'Контроль дневного бюджета AI.',
    workflow: 'cron-llm-budget.yml', cron: '30 * * * *', schedule: 'каждый час',
    everyMin: 60, tier: 'ops', agentId: 'llm-budget', triggerable: false,
  },
  {
    key: 'client-errors-census', label: 'Ошибки в браузере',
    description: 'Суточная перепись ловушки ошибок браузера: группы по отпечатку, чистка старше 30 дней, дайджест в Telegram. Вторым шагом — дайджест серверных ошибок (prod-errors).',
    // Адрес явно (15.10, аудит P4-17): тот же workflow вторым шагом зовёт
    // /api/cron/prod-errors — дайджест серверных ошибок владельцу.
    endpoint: 'client-errors-census',
    workflow: 'cron-client-errors.yml', cron: '17 19 * * *', schedule: 'раз в сутки, 19:17 UTC (07:17 по Камчатке)',
    everyMin: DAY, tier: 'ops', agentId: 'client-errors-census', triggerable: false,
  },
  {
    key: 'vedar-pulse-snapshot', label: 'Пульс: память чисел',
    description: 'Раз в камчатские сутки — одна строка журнала прогонов с числами блока «Пульс Ведара»; колонка «7 дней назад» сравнивает с ней живые числа (этап 2.1 плана самоулучшения). Без модели.',
    // Две ноги: супервизор start.js раз в час и четвёртый шаг суточного
    // cron-client-errors.yml. Адрес явно: workflow общий.
    endpoint: 'vedar-pulse-snapshot',
    workflow: 'cron-client-errors.yml', cron: '17 19 * * *', schedule: 'раз в сутки (супервизор — каждый час, пишет первый за сутки)',
    everyMin: DAY, tier: 'quality', agentId: 'vedar-pulse', triggerable: false,
  },
  {
    key: 'payments', label: 'Abandoned Booking Recovery',
    description: 'Поиск брошенных бронирований.',
    workflow: 'cron-payments.yml', cron: '0 * * * *', schedule: 'каждый час',
    everyMin: 60, tier: 'ops', agentId: 'payments', triggerable: false,
  },
  {
    key: 'channel-sync', label: 'Channel Sync',
    description: 'Заказы из Tripster/Авито/Sputnik8.',
    workflow: 'cron-safety-heartbeat.yml', cron: '12,42 * * * *', schedule: 'каждые 30 мин',
    everyMin: 30, tier: 'ops', agentId: 'channel-sync', triggerable: false,
    endpoint: 'channel-sync',
  },
  {
    key: 'seat-requests-expire', label: 'Seat Requests Expire',
    description: 'Запросы мест без ответа оператора за 2 часа → «оператор не ответил», сообщение туристу.',
    workflow: 'cron-safety-heartbeat.yml', cron: '12,42 * * * *', schedule: 'каждые 30 мин',
    everyMin: 30, tier: 'ops', agentId: 'seat-requests-expire', triggerable: false,
    githubOnly: true,
    endpoint: 'seat-requests-expire',
  },
  {
    key: 'answer-notices', label: 'Answer Notices',
    description: 'Сообщение человеку после ответа туроператора кнопкой: обрыв отправки, письмо менеджеру о недоставленном, «звонить не нужно».',
    workflow: 'cron-safety-heartbeat.yml', cron: '12,42 * * * *', schedule: 'каждые 30 мин',
    everyMin: 30, tier: 'ops', agentId: 'answer-notices', triggerable: false,
    endpoint: 'answer-notices',
  },
  {
    key: 'tour-edit-signal', label: 'Tour Edit Signal',
    description: 'Раз в час на оператора — одно сообщение администратору о новых правках туров на проверку (#3959). Без модели.',
    // Две ноги: супервизор start.js раз в час и шаг общего получасового
    // файла; аренда окна 60 мин держит «раз в час».
    workflow: 'cron-safety-heartbeat.yml', cron: '12,42 * * * *', schedule: 'раз в час (шаг каждые 30 мин, аренда окна 60 мин)',
    everyMin: 60, tier: 'ops', agentId: 'tour-edit-signal', triggerable: false,
    endpoint: 'tour-edit-signal',
  },
  {
    key: 'agent-request-notify', label: 'Agent Request Notify',
    description: 'Подписки агентов на изменения заявок (notify_url, 1348): сверка вида заявки и подписанный POST с разницей.',
    workflow: 'cron-safety-heartbeat.yml', cron: '12,42 * * * *', schedule: 'каждые 30 мин',
    everyMin: 30, tier: 'ops', agentId: 'agent-request-notify', triggerable: false,
    githubOnly: true,
    endpoint: 'agent-request-notify',
  },
  {
    key: 'kernel-digest', label: 'Volcano OS Digest',
    description: 'Утренняя сводка владельцу в Telegram: первой строкой заявки туристов (за сутки и 7 дней, без ответа дольше 48 часов, отказы и замена), затем прогоны агентов, запреты ядра, поломки, траты LLM из лимита и стоп, разрыв петли самоулучшения («разорвана на шаге N»); раз в сутки 08:30–12:00 КМЧ, без модели.',
    workflow: 'cron-safety-heartbeat.yml', cron: '12,42 * * * *', schedule: 'каждые 30 мин; сводка раз в сутки 08:30–12:00 КМЧ',
    everyMin: 30, tier: 'ops', agentId: 'kernel-digest', triggerable: false,
    endpoint: 'kernel-digest',
  },
  {
    // Пункт 0.6 плана броней (docs/BOOKING_SYSTEM_PLAN.md). Своего файла с
    // расписанием нет — общий получасовой шаг и нога супервизора, как у
    // утренней сводки ядра; неделю считает роут.
    key: 'season-readiness-census', label: 'Season Readiness Census',
    description: 'Еженедельная перепись готовности сезона владельцу в Telegram: по каждой компании с турами на витрине — кто открыл летние даты, тур «в любой день сезона» с сезоном, чат MAX или только Telegram, автоподтверждение, брони без ответа и первый ответ; раз в неделю, пн 10:00–13:00 КМЧ, только чтение, без модели.',
    workflow: 'cron-safety-heartbeat.yml', cron: '12,42 * * * *', schedule: 'каждые 30 мин; перепись раз в неделю, пн 10:00–13:00 КМЧ',
    everyMin: 30, tier: 'ops', agentId: 'season-readiness-census', triggerable: false,
    endpoint: 'season-readiness-census',
  },
  {
    key: 'crm-reminders', label: 'CRM Task Reminders',
    description: 'Подошёл срок задачи CRM → одно напоминание партнёру в MAX (заглушка в Telegram); тихие часы 21–09 по Камчатке.',
    workflow: 'cron-safety-heartbeat.yml', cron: '12,42 * * * *', schedule: 'каждые 30 мин',
    everyMin: 30, tier: 'ops', agentId: 'crm-reminders', triggerable: false,
    endpoint: 'crm-reminders',
  },
  {
    // Вторая нога у этого крона не завелась: в супервизоре start.js его нет,
    // в cronjob-jobs.json тоже. GitHub доставляет «каждые 2 ч» раз в 5,5–12 ч,
    // и от порога everyMin 120 (мёртв через 495 мин) панель показывала живой
    // крон мёртвым (29.11.2026: 11 из 19 разрывов длиннее 495 мин, все
    // прогоны HTTP 200). Порог — от доставки GitHub, как у трёх соседей.
    key: 'support-escalate', label: 'Support Escalate',
    description: 'Эскалация зависших тикетов поддержки (>24ч).',
    workflow: 'cron-support-escalate.yml', cron: '0 */2 * * *', schedule: 'каждые 2 ч',
    everyMin: 120, tier: 'ops', agentId: 'support-escalate', triggerable: false,
    githubOnly: true,
  },
  {
    key: 'document-expiry', label: 'Document Expiry',
    description: 'Истекающие документы туриста (30 дней) → одно напоминание в TG.',
    workflow: 'cron-document-expiry.yml', cron: '30 5 * * *', schedule: 'ежедневно · 05:30 UTC',
    everyMin: DAY, tier: 'ops', agentId: 'document-expiry', triggerable: true,
  },
  {
    key: 'tour-reminder', label: 'Tour Reminder',
    description: 'Напоминание о туре за 24ч.',
    workflow: 'cron-tour-reminder.yml', cron: '0 6 * * *', schedule: 'ежедневно · 06:00 UTC',
    // agentId с 15.10 (аудит P4-07): роут пишет recordCronRun под этим ключом.
    everyMin: DAY, tier: 'ops', agentId: 'tour-reminder', triggerable: false,
  },
  {
    key: 'booking-auto-complete', label: 'Booking Auto-Complete',
    description: 'Подтверждённая бронь завершается сама на следующий день после тура (решение владельца 13.10).',
    // Общий workflow с просьбой об отзыве: первым шагом завершает, вторым — просит.
    endpoint: 'booking-auto-complete',
    workflow: 'cron-tour-review-request.yml', cron: '0 8 * * *', schedule: 'ежедневно · 08:00 UTC',
    everyMin: DAY, tier: 'ops', agentId: 'booking-auto-complete', triggerable: false,
  },
  {
    key: 'tour-review-request', label: 'Tour Review Request',
    description: 'Просьба оставить отзыв по завершённым (completed) броням.',
    endpoint: 'tour-review-request',
    workflow: 'cron-tour-review-request.yml', cron: '0 8 * * *', schedule: 'ежедневно · 08:00 UTC',
    everyMin: DAY, tier: 'ops', agentId: 'tour-review-request', triggerable: false,
  },
  {
    key: 'trip-reminders', label: 'Trip Situation',
    description: 'Обстановка на день выезда (завтра и послезавтра): запись для «Сегодня» оператора, туристу и оператору — только при риске (#2969).',
    endpoint: 'trip-reminders',
    workflow: 'cron-trip-reminders.yml', cron: '0 5 * * *', schedule: 'ежедневно · 05:00 UTC',
    // agentId с 03.11 (#2969): роут пишет recordCronRun под этим ключом.
    everyMin: DAY, tier: 'ops', agentId: 'trip-reminders', triggerable: false,
  },
  {
    key: 'wishlist-departures', label: 'Wishlist Departures',
    description: 'У сохранённого тура появился выезд на дни поездки — одно сообщение туристу, который об этом просил (#5034).',
    endpoint: 'wishlist-departures',
    workflow: 'cron-trip-reminders.yml', cron: '0 5 * * *', schedule: 'ежедневно · 05:00 UTC',
    everyMin: DAY, tier: 'ops', agentId: 'wishlist-departures', triggerable: false,
  },
  {
    key: 'booking-stall', label: 'Booking Stall Alert',
    description: '0 броней за 7 дней → алерт.',
    workflow: 'cron-booking-stall.yml', cron: '0 8 * * *', schedule: 'ежедневно · 08:00 UTC',
    everyMin: DAY, tier: 'ops', agentId: 'booking-stall', triggerable: false,
  },
  {
    key: 'eco-expire', label: 'Сгорание эко',
    description: 'Истёкшие эко сжигаются проводкой; после прогона сверяется инвариант реестра.',
    workflow: 'cron-eco-expire.yml', cron: '7 2 * * *', schedule: 'ежедневно · 02:00 UTC',
    everyMin: DAY, tier: 'ops', agentId: 'eco-expire', triggerable: false,
  },
  {
    key: 'ssr-sentinel', label: 'SSR-сторож листингов',
    description: 'Проверка SSR листингов /routes, /operators (SEO).',
    workflow: 'cron-ssr-sentinel.yml', cron: '0 5 * * 1', schedule: 'пн · 05:00 UTC',
    everyMin: WEEK, tier: 'ops', agentId: 'ssr-sentinel', triggerable: false,
  },

  {
    // Правило владельца 18.09: снимок места живёт в хранилище, а не в базе.
    // Заведено расписанием, а не абзацем: переезд был НАПИСАН 08.09 и десять
    // дней не запускался — звать его было нечем. Уборщик закрывает класс:
    // что бы в базу ни легло, к следующему прогону оно уедет.
    key: 'images-to-s3', label: 'Снимки мест в хранилище',
    description: 'Перенос снимков мест из байтов в базе в S3: заливка, чтение обратно, сверка размера, и только потом обнуление байтов. Тем же прогоном — копии 480 px под карточку каталога (с 22.11).',
    workflow: 'cron-images-to-s3.yml', cron: '41 18 * * *', schedule: 'ежедневно · 18:41 UTC',
    everyMin: DAY, tier: 'ops', agentId: 'images-to-s3', triggerable: true,
  },
  {
    // Решение владельца 04.10: снимки туристов модерирует агент — повтор по
    // dHash, зрение (водяной знак, род места, лица, недопустимое), решение по
    // lib/images/user-photo-moderation.ts; «не уверен» остаётся человеку.
    key: 'user-photo-moderate', label: 'Модерация фото туристов',
    description: 'Агент модерации снимков, загруженных туристами на карточки мест: одобряет чистые, отклоняет повторы и фотосток, сомнительные оставляет человеку.',
    workflow: 'cron-user-photo-moderate.yml', cron: '23 0,5,11,14,17,20,23 * * *', schedule: '7 раз в сутки · вне пика',
    everyMin: 6 * 60, tier: 'ops', agentId: 'user-photo-moderate', triggerable: true,
  },
  // ── Качество ─────────────────────────────────────────────────────────────
  {
    key: 'partner-gaps', label: 'Дыры каталога',
    description: 'Каких туров, районов и услуг на витрине нет или где компания одна; таблица в «Поиске операторов». Только чтение, без модели.',
    workflow: 'cron-partner-gaps.yml', cron: '23 11 * * 1', schedule: 'пн · 11:23 UTC',
    everyMin: WEEK, tier: 'quality', agentId: 'partner-gaps', triggerable: false,
  },
  {
    // Еженедельная перепись маршрутов (Ф6 плана порядка). Не печатает цифры в
    // лог, а судит их по порогам из репозитория и краснеет с названным
    // действием — lib/routes/census-verdict.ts.
    key: 'routes-census', label: 'Routes Census',
    description: 'Перепись маршрутов: распределение доказательств против порогов.',
    workflow: 'routes-audit.yml', cron: '10 4 * * 1', schedule: 'пн · 04:10 UTC',
    everyMin: WEEK, tier: 'quality', agentId: 'routes-census', triggerable: false,
  },
  {
    // Сайт оператора — часть ручательства платформы за него (решение владельца
    // 19.08, issue #1275). Проверка внешняя и невторгающаяся: сертификат,
    // заголовки, раскрытие версий, открытые служебные файлы. Границы — в
    // lib/security/site-audit.ts.
    key: 'operator-site-audit', label: 'Operator Site Audit',
    description: 'Внешняя поверхность сайтов операторов: сертификат, заголовки, раскрытие.',
    workflow: 'cron-operator-site-audit.yml', endpoint: 'operator-site-audit', cron: '30 3 * * *', schedule: 'ежедневно · 03:30 UTC',
    everyMin: DAY, tier: 'quality', agentId: 'operator-site-audit', triggerable: false,
  },
  {
    // Слово владельца 22.10: «нам нужно проверять сайты партнеров на
    // изменение». Вторым шагом того же суточного workflow: своё расписание
    // добавило бы очереди GitHub ещё одно (§8, 20.09). Правила —
    // lib/partners/site-watch.ts.
    key: 'partner-site-watch', label: 'Partner Site Watch',
    description: 'Сайты партнёров: главная и страницы-источники наших туров против прошлого раза; изменения — владельцу.',
    workflow: 'cron-operator-site-audit.yml', endpoint: 'partner-site-watch', cron: '30 3 * * *', schedule: 'ежедневно · 03:30 UTC',
    everyMin: DAY, tier: 'quality', agentId: 'partner-site-watch', triggerable: false,
  },
  {
    // Слово владельца 25.12: «дать задание кто у нас отслеживает партнеров»
    // (#4580). Третьим шагом того же суточного workflow, своим запросом: в
    // 300 секунд сверки сайтов чтение каналов не помещается. Правила —
    // lib/partners/channel-watch.ts.
    key: 'partner-channel-watch', label: 'Partner Channel Watch',
    description: 'Telegram-каналы партнёров: новые и исправленные посты с ценой, датой или названием тура — владельцу и в задачу.',
    workflow: 'cron-operator-site-audit.yml', endpoint: 'partner-channel-watch', cron: '30 3 * * *', schedule: 'ежедневно · 03:30 UTC',
    everyMin: DAY, tier: 'quality', agentId: 'partner-channel-watch', triggerable: false,
  },
  {
    // Сверено с кодом 24.07: cron-kuzmich-eval.yml дёргает /api/cron/kuzmich-eval,
    // который пишет agent_id 'kuzmich-eval' (и 'kuzmich-eval-live' при source=live,
    // 'kuzmich-eval-commercial' при set=commercial — вопросы о турах, 29.10).
    // До этого здесь стоял agentId 'kuzmich-redteam' — телеметрия ДРУГОЙ джобы
    // (ежемесячный red-team), из-за чего панель могла показывать недельный eval
    // зелёным по чужим прогонам. Реестр сам запрещает врать зелёным — исправлено.
    key: 'kuzmich-eval', label: 'Kuzmich Faithfulness Eval',
    description: 'Faithfulness-регрессия ответов Кузьмича + живые вопросы.',
    workflow: 'cron-kuzmich-eval.yml', cron: '0 5 * * 1', schedule: 'пн · 05:00 UTC',
    everyMin: WEEK, tier: 'quality', agentId: 'kuzmich-eval', triggerable: false,
  },
  {
    // Аудит агентов 02.11, пробел #5: плохие оценки грейдера — в одно Issue
    // раз в неделю. Эндпоинт только читает и пишет строку прогона.
    key: 'kuzmich-bad-outcomes', label: 'Кузьмич: плохие оценки (свод)',
    description: 'Еженедельный свод плохих оценок Кузьмича по типам в Issue, без ПД.',
    workflow: 'kuzmich-bad-outcomes-digest.yml', cron: '0 6 * * 1', schedule: 'пн · 06:00 UTC',
    everyMin: WEEK, tier: 'quality', agentId: 'kuzmich-bad-outcomes', triggerable: false,
    endpoint: 'kuzmich-bad-outcomes',
  },
  {
    // Отдельная джоба: redteam-kuzmich.yml → /api/cron/kuzmich-redteam
    // (пишет agent_id 'kuzmich-redteam'). В реестр не попадала, потому что имя
    // файла не по шаблону cron-*.yml — значит в liveness-панели её не было вовсе.
    key: 'kuzmich-redteam', label: 'Kuzmich Red-Team',
    description: 'Состязательный (adversarial) прогон Кузьмича на устойчивость.',
    workflow: 'redteam-kuzmich.yml', cron: '0 4 1 * *', schedule: '1-е число · 04:00 UTC',
    everyMin: MONTH, tier: 'quality', agentId: 'kuzmich-redteam', triggerable: false,
  },
  {
    // Разбор находок эволюции идёт НА РАННЕРЕ: api.anthropic.com закрыт по
    // гео из России, где стоит прод, а раннер вне РФ — релей не нужен.
    // Прод только отдаёт список находок. Строка журнала на этой выдаче
    // считалась бы прогоном судьи, хотя модель в неё не входит. Расход
    // виден в книгах по ключу реестра. agentId нет намеренно.
    key: 'evo-judge', label: 'Evo Judge',
    description: 'Разбор находок эволюции сильной моделью на раннере.',
    workflow: 'evo-judge.yml', cron: '20 10 * * *', schedule: 'ежедневно · 10:20 UTC',
    endpoint: 'evo-issues',
    everyMin: DAY, tier: 'quality', agentId: null, triggerable: false,
  },
  {
    // AI-ревью кода Growth Scan идёт НА РАННЕРЕ той же причиной, что у
    // evo-judge: гео-блок Cloudflare касается только прода в РФ. Прод отдаёт
    // список файлов и принимает готовые находки — сам модель не зовёт.
    // Журнал выдачи списка выглядел бы прогоном ревью. Расход — в книгах
    // по ключу реестра. agentId нет намеренно.
    key: 'evo-review', label: 'Evo Review',
    description: 'AI-ревью кода Growth Scan на раннере (без гео-блока) + запись находок.',
    workflow: 'evo-review.yml', cron: '11 19 * * 1,4', schedule: 'пн и чт · 19:11 UTC (07:11 по Камчатке)',
    endpoint: 'evo-review-job',
    everyMin: 4 * DAY, tier: 'growth', agentId: null, triggerable: false,
  },
  // kb-gap снят с расписания 2026-11-29 (аудит пользы агентов): auto_gap
  // Кузьмич не читает — cron-kb-gap.yml только ручной.

  // ── Рост ─────────────────────────────────────────────────────────────────
  {
    key: 'evo', label: 'Evo System',
    description: 'Growth Scan + Evolution Loop + intel-bridge + model-watcher → GitHub Issues.',
    workflow: 'cron-evo.yml', cron: '13 17 * * *', schedule: 'раз в сутки · 17 UTC (off-peak)',
    everyMin: DAY, tier: 'growth', agentId: 'evo', triggerable: true,
  },
  {
    key: 'intelligence', label: 'Intelligence Monitor',
    description: 'Сигналы AI/тревел/конкуренты из RSS и поиска → Brain.',
    workflow: 'cron-intelligence.yml', cron: '3 4,10,16,22 * * *', schedule: 'каждые 6 ч · 4/10/16/22 UTC',
    everyMin: 360, tier: 'growth', agentId: 'intelligence', triggerable: true,
  },
  // Scout-Innovator снят отсюда как отдельный cron 29.08 (решение владельца):
  // стадия runScoutInnovator() живёт внутри runEvoOrchestrator (ключ 'evo'
  // выше, cron-evo.yml, раз в сутки с 04.12). У cron-scout.yml по-прежнему нет
  // schedule: — это только ручной повтор той же стадии. Отдельный cron
  // Innovator снова не заводим: он задвоил бы evo. Своих записей
  // agent_run_history у стадии нет, телеметрия — под agentId 'evo'.
  // «0 прогонов за 14 дней» по списку workflow cron-scout.yml — ложная
  // тревога: смотреть scoutInnovator в отчёте evo, а не отдельные runs.
  //
  // Scout Digest тем же решением уехал туда же, а 05.09 вернулся в свой крон:
  // замер прогона 389 — дайджест 321 с при бюджете evo.run в 300 с, три
  // прогона эволюции подряд умерли без ответа. Журнал у него свой с 04.09
  // (runScoutDigestJournaled → agent_id 'scout-digest'), так что liveness
  // здесь честный, а не вечно стареющий.
  {
    key: 'scout-digest', label: 'Scout Digest',
    description: 'RSS/Telegram из RSS_SOURCES, лента X и safety-слой → AI-синтез → дайджест и пост в ИИ-канал.',
    workflow: 'cron-scout-digest.yml', cron: '3 5,17 * * *', schedule: '2× в сутки · 05/17 UTC',
    everyMin: 720, tier: 'growth', agentId: 'scout-digest', triggerable: true,
  },
  {
    key: 'engagement', label: 'Engagement',
    description: 'Реэнгейджмент туристов Кузьмичом.',
    workflow: 'cron-engagement.yml', cron: '0 10 * * *', schedule: 'ежедневно · 10:00 UTC',
    everyMin: DAY, tier: 'growth', agentId: 'engagement', triggerable: false,
  },
  {
    key: 'smart-notify', label: 'Smart Notify',
    description: 'Матч туров под предпочтения пользователя.',
    workflow: 'cron-smart-notify.yml', cron: '0 11 * * *', schedule: 'ежедневно · 11:00 UTC',
    everyMin: DAY, tier: 'growth', agentId: 'smart-notify', triggerable: false,
  },
  {
    key: 'osm-traces-scout', label: 'OSM Traces Scout',
    description: 'GPS-записи туристов из OSM.',
    workflow: 'cron-osm-traces.yml', cron: '30 5 * * *', schedule: 'ежедневно · 05:30 UTC',
    everyMin: DAY, tier: 'growth', agentId: 'osm-traces-scout', triggerable: false,
  },
  {
    key: 'sutochno-lodging', label: 'Sutochno Lodging Import',
    description: 'Жильё Суточно.ру по Камчатке из открытых фидов — только хранение, на сайте не показывается.',
    workflow: 'cron-sutochno-lodging.yml', cron: '0 8 * * *', schedule: 'ежедневно · 08:00 UTC (20:00 КМТ)',
    everyMin: DAY, tier: 'content', agentId: 'sutochno-lodging', triggerable: false,
  },
  {
    // Владелец 14.10 «включай»: проба знания раз в месяц, чтобы увидеть
    // момент, когда модели узнают о нас. Итог — в админский чат Telegram
    // (?notify=1); прогон, где спросить не удалось никого, пишется 'failed'.
    key: 'model-knowledge-probe', label: 'Знают ли модели о нас',
    description: 'DeepSeek, Qwen с поиском и без, Kimi, GLM, YandexGPT: знает / не знает / спросить не удалось → Telegram.',
    workflow: 'model-knowledge-probe.yml', cron: '43 19 3 * *', schedule: '3-е число · 19:43 UTC (07:43 по Камчатке 4-го)',
    everyMin: MONTH, tier: 'growth', agentId: 'model-knowledge-probe', triggerable: false,
  },

  // ── Контент ──────────────────────────────────────────────────────────────
  {
    key: 'editor', label: 'Editor',
    // Места не пишет с 22.10 — слово владельца (lib/places/model-place-text.ts).
    description: 'Описания маршрутов короче 300 знаков → AI дописывает. Места — нет (слово владельца 22.10).',
    workflow: 'cron-editor.yml', cron: '0 22 * * *', schedule: 'ежедневно · 22:00 UTC (off-peak)',
    everyMin: DAY, tier: 'content', agentId: 'editor', triggerable: true,
  },
  {
    key: 'editor-runner', label: 'Editor (раннер)',
    // Тот же Editor, но модель зовёт раннер GitHub: с прода OpenRouter отвечает
    // 403 и напрямую, и через релей (замер 07.09 — ответы совпали дословно,
    // значит режет край сети по нашему адресу). Прод-крон остаётся запасным на
    // DeepSeek, поэтому в реестре обе записи: молчание любой из них должно быть
    // видно отдельно.
    description: 'Описания флагманом с раннера GitHub (OpenRouter напрямую); прод отдаёт очередь и принимает текст.',
    workflow: 'editor-runner.yml', cron: '40 21 * * *', schedule: 'ежедневно · 21:40 UTC (перед прод-кроном)',
    // agentId СВОЙ (было 'editor', как у прод-крона — находка аудита 08.09).
    // При общем идентификаторе живость раннера читалась по прогонам прода, и
    // объявленная строкой выше цель — «молчание любой из них видно отдельно»
    // — была недостижима по построению. Строку под этим именем пишет
    // POST /api/cron/editor-result: единственная отметка раннера в проде.
    // triggerable: false — руками его не запускают, а значит он ещё и годится
    // в свидетели CRON_SECRET (см. lib/agents/cron-blame.ts).
    everyMin: DAY, tier: 'content', agentId: 'editor-runner', triggerable: false,
  },
  // enrich-routes (на паузе с 22.10) и routes-cache (кэш, который не показывает
  // ни одна страница) сняты с расписания 2026-11-29 — аудит пользы агентов.
  // Оба запускаются только руками; шаг статуса парков в cron-routes-cache.yml
  // идёт по расписанию дальше (запись park-route-status ниже).
  {
    // 20.11, слово владельца «Статус открыт/закрыт»: колонка «Статус» страницы
    // парка → park_approved_routes.status (1469) → оценка дня маршрута.
    key: 'park-route-status', label: 'Park Route Status',
    description: 'Статус «открыт / закрыт» утверждённых маршрутов природных парков со страницы парка.',
    workflow: 'cron-routes-cache.yml', endpoint: 'park-route-status', cron: '0 13 * * *', schedule: 'ежедневно · 13:00 UTC',
    everyMin: DAY, tier: 'quality', agentId: 'park-route-status', triggerable: false,
  },
  {
    key: 'kuzmich-places', label: 'Kuzmich Place Reviews',
    // Новых заметок нет с 22.10 — слово владельца (lib/places/model-place-text.ts);
    // перепроверка стоящих идёт дальше и снимает сказанное сверх данных места.
    description: 'Перепроверка заметок Кузьмича о местах. Новых не пишет (слово владельца 22.10).',
    workflow: 'cron-kuzmich-places.yml', cron: '33 0 * * *', schedule: 'ежедневно · 00:33 UTC',
    everyMin: DAY, tier: 'content', agentId: 'kuzmich-places', triggerable: false,
  },
  // import-routes снят с расписания 2026-11-29 (слово владельца: без новых
  // скрейпов visitkamchatka.ru) — cron-import-routes.yml только ручной.
  {
    key: 'kuzmich-route', label: 'Kuzmich Route Post',
    description: 'Пост о маршруте в канал (TG + MAX).',
    workflow: 'cron-kuzmich-route.yml', cron: '0 9 * * *', schedule: 'ежедневно · 09:00 UTC',
    everyMin: DAY, tier: 'content', agentId: 'kuzmich-route', triggerable: false,
  },
  {
    key: 'kuzmich-tip', label: 'Kuzmich Tip Post',
    description: 'Совет туристу в канал.',
    workflow: 'cron-kuzmich-tip.yml', cron: '0 14 * * 1,3,5', schedule: 'пн/ср/пт · 14:00 UTC',
    everyMin: 4320, tier: 'content', agentId: 'kuzmich-tip', triggerable: false,
  },
  {
    // 05.09: был kuzmich-sezon (вт/сб). Решение владельца — вместо сезонных
    // постов публиковать живые туры; текст из карточки, снимки оператора.
    key: 'kuzmich-tour', label: 'Kuzmich Tour Post',
    description: 'Живой тур оператора в канал — текст из карточки, фото оператора.',
    workflow: 'cron-kuzmich-tour.yml', cron: '23 7 * * *', schedule: 'ежедневно · 07:23 UTC',
    everyMin: DAY, tier: 'content', agentId: 'kuzmich-tour', triggerable: false,
  },
  // place-images удалён из реестра 29.07: генерация AI-обложек остановлена
  // решением владельца (issue #878). Запись нельзя было просто оставить с
  // прежним расписанием — Watchdog проверяет liveness по этому реестру и
  // вечно докладывал бы о мёртвом кроне. Ложная тревога на safety-платформе
  // обесценивает настоящие: сторож, который всегда красный, перестают читать.
  // Вернут генерацию — вернуть и запись, вместе с блоком schedule в workflow.
];

/**
 * Что означает прогон, отработавший вхолостую (items_processed = 0).
 *
 * Liveness отвечает на вопрос «крон запускался», и не отвечает на «крон что-то
 * сделал». В этой щели жили все поломки, которые за июль находил владелец, а не
 * платформа: KVERT отдавал `fetched: 0` в день, когда Шивелуч дважды выбросил
 * пепел, и прогон был зелёным; прочёс эволюции считал репозиторий из десяти
 * файлов; kamgov неделями возвращал ошибку внутри успешного ответа. Каждый раз
 * ноль выглядел как здоровье, потому что смотреть было не на что.
 *
 * Судить по нулю можно только там, где ноль ненормален. Ноль просроченных
 * регистраций — хорошая новость, ноль вулканов от KVERT — мёртвый слой. Разницу
 * знает только человек, поэтому она объявляется здесь явно, а не выводится:
 *
 *  - `broken` — источник публикует постоянно, ноль означает обрыв канала;
 *  - `normal` — ноль штатен и часто желателен (очередь пуста, проблем нет);
 *  - `unknown` — крон не пишет счётчик работы либо ноль неинтерпретируем.
 *
 * `unknown` — честная позиция, а не заглушка: врать тревогой по счётчику,
 * которого нет, хуже, чем молчать. Тест `cron-idle-coverage` требует, чтобы у
 * каждого крона реестра значение было проставлено осознанно.
 */
export type IdleMeaning = 'broken' | 'normal' | 'unknown';

export const CRON_IDLE_MEANING: Record<string, IdleMeaning> = {
  // ── Операции ────────────────────────────────────────────────────────────
  // Ноль перевезённых снимков — ЦЕЛЬ, а не поломка: значит в базе байтов уже
  // не осталось и правило «фото всегда на S3» соблюдается само. Уборщик
  // затем и заведён, чтобы однажды перестать находить работу. Настоящая его
  // поломка выглядит иначе — не пустой прогон, а ненулевой `failed_count`
  // или HTTP не 200, и оба валят прогон на месте, не дожидаясь серии.
  'images-to-s3': 'normal',
  // Ноль решений — норма: туристы загружают снимки не каждый день.
  'user-photo-moderate': 'normal',

  // ── Безопасность ────────────────────────────────────────────────────────
  // Ноль событий за пять минут — тишина, а не поломка; у ingest свой пофидовый
  // сторож (SAFETY_SOURCE_EXPECTATIONS), дублировать его нечем.
  'safety-ingest': 'normal',
  // Ноль найденных проблем — то, ради чего сторож и работает.
  'watchdog': 'normal',
  'sos-bridge': 'normal',
  'checkin-watchdog': 'normal',
  'rescue': 'normal',
  // Оценивает зоны Камчатки на каждом прогоне: ноль оценок = не считал.
  'danger-analysis': 'broken',
  // KVERT публикует коды по действующим вулканам постоянно.
  // Жильё Суточно по Камчатке есть всегда: ноль записанных — фид не разобран или не принят.
  'sutochno-lodging': 'broken',
  'kvert-acc': 'broken',
  // Суточная сводка КФ ЕГС перечисляет все пятнадцать вулканов всегда:
  // ноль записанных — не «спокойно», а «не прочитали». Отказ похода и так
  // пишется 'failed'; сюда попадает пройденный прогон, не записавший ничего.
  'emsd-vmon-sync': 'broken',
  // Страницы прогноза УГМС непусты всегда: ноль записанных — разметка
  // изменилась или сайт не дошёл, а не «прогноза нет».
  'ugms-forecast': 'broken',
  'safety-check': 'unknown',
  // Счётчик — точки края в таблице прихода волны: ноль значит «угрозы краю
  // нет», и так почти всегда. Непрочитанный PTWC краснеет сам (502, failed).
  'ptwc-check': 'normal',

  // ── Операции ────────────────────────────────────────────────────────────
  // Пустая очередь ядра — норма: инициативы появляются нерегулярно.
  'kernel-worker': 'normal',
  // Нет открытых agent-PR — норма: merge-gate работает по мере появления.
  'volcano-merge-gate': 'normal',
  // Ноль проблем со здоровьем системы и ноль сгоревших эко — норма.
  'health': 'normal',
  // Ноль ошибок в браузере за сутки — норма (или ловушка молчит; это
  // различимо в ответе переписи: marks.rows_total и since говорят, пишет ли
  // приёмник вообще). Отказ самой переписи — HTTP не 200 или ok=false, и он
  // красит прогон на месте.
  'client-errors-census': 'normal',
  // Успех без чисел не пишется: ноль значений — прогон `failed` с кодом. Успех
  // с нулём созданного значит, что запись пропала, — это поломка.
  'vedar-pulse-snapshot': 'broken',
  'eco-expire': 'normal',
  // Ноль напоминаний = ни у кого из туристов документ не кончается в ближайшие
  // 30 дней. При нынешнем числе загруженных документов это обычное дело, а не
  // поломка: прогон, нашедший кого предупредить и не предупредивший, отдаёт
  // 500 и краснеет сам.
  'document-expiry': 'normal',
  // Ноль необработанных лидов — норма: заявку обычно разбирает уже приём
  // формы, а крон подбирает упавшие. Счётчик пишется с 15.10.
  'leads': 'normal',
  // Ниже — кроны, которые счётчик работы не пишут вовсе: судить не по чему.
  'tg-watchdog': 'unknown',
  'max-webhook': 'unknown',
  'llm-budget': 'unknown',
  'payments': 'unknown',
  'channel-sync': 'unknown',
  // Ноль просроченных запросов мест — норма: операторы ответили вовремя или
  // запросов не было. Поломка видна иначе — HTTP не 200 валит шаг сразу.
  'seat-requests-expire': 'normal',
  // Ноль строк — норма: нажатие довело все сообщения само. Поломка видна иначе:
  // отказ базы отдаёт 500, а недоставленное без менеджера называет Watchdog.
  'answer-notices': 'normal',
  // Ноль сообщений — норма: новых правок туров за час не было. Поломка видна
  // иначе — отказ базы отдаёт 500, недоставленное сообщение — 502.
  'tour-edit-signal': 'normal',
  // Ноль напоминаний — норма: сроки не подошли или тихие часы. Поломка видна
  // иначе — отказ базы отдаёт 500, ни одной доставки при должниках — 502.
  'crm-reminders': 'normal',
  // Ноль отправок — норма: сводка уходит раз в сутки, а вне окна 08:30–12:00
  // по Камчатке и после отправки каждый получасовой прогон пуст. Поломка видна
  // иначе — недоставка и отказ журнала отправок отдают 502 и пишут 'failed'.
  'kernel-digest': 'normal',
  // Ноль отправок — норма: перепись уходит раз в неделю, а вне окна
  // пн 10:00–13:00 по Камчатке и после отправки каждый получасовой прогон пуст.
  // Поломка видна иначе — недоставка и отказ чтения списка компаний или журнала
  // отправок отдают 502 и пишут 'failed'; не прочитался замер — перепись уходит
  // с названным отказом, прогон 'partial'.
  'season-readiness-census': 'normal',
  // Ноль доставок — норма: подписок нет или ни одна заявка не изменилась.
  // Поломка видна иначе — отказ базы отдаёт 500, нет ENCRYPTION_KEY при живых
  // подписках — 502; отказы приёмников — числами в ответе, не провалом.
  'agent-request-notify': 'normal',
  'support-escalate': 'unknown',
  // Ноль напоминаний — норма: туров на завтра нет или у туристов нет канала.
  // Отказ при непустой выборке пишется 'failed', а не нулём.
  'tour-reminder': 'normal',
  'tour-review-request': 'unknown',
  // Ноль подходящих броней — норма: туров с прошедшей датой может не быть.
  'booking-auto-complete': 'unknown',
  // Ноль выездов на завтра и послезавтра — норма; отказ чтения отдаёт 500 и 'failed'.
  'trip-reminders': 'normal',
  // Ноль сообщений — норма: выезд на чьи-то дни появляется не каждый день.
  'wishlist-departures': 'normal',
  'booking-stall': 'unknown',
  'ssr-sentinel': 'unknown',

  // ── Качество ────────────────────────────────────────────────────────────
  // Реестр операторов с сайтами не пустеет сам по себе: ноль проверенных
  // означает, что очередь не набралась — то есть запрос к базе не отработал
  // или колонка website опустела. Оба случая — обрыв, а не тишина.
  // Перепись считает 294 маршрута каждую неделю. Ноль означает, что считать
  // было нечем: прод не отдал данных или упал запрос. Это обрыв, не тишина —
  // и то же самое отдельно проверяет judgeCensus.
  'routes-census': 'broken',
  // Мера — туры витрины: ноль значит, что считать было нечем.
  'partner-gaps': 'broken',
  'operator-site-audit': 'broken',
  // Партнёры с сайтом и живыми турами есть: ноль прочитанных страниц значит,
  // что очередь не набралась (запрос, колонка сайта) — обрыв, не тишина.
  'partner-site-watch': 'broken',
  // Каналов в карточках партнёров может не быть вовсе или быть одни закрытые:
  // ноль прочитанных не отличить от обрыва — «не знаю», а не поломка.
  'partner-channel-watch': 'unknown',
  'kuzmich-eval': 'unknown',
  'kuzmich-bad-outcomes': 'unknown',
  'kuzmich-redteam': 'unknown',
  // Ноль разобранных находок означает, что сканеру нечего было предъявить —
  // это штатно и желательно. Отказ самого разбора нулём не выглядит: скрипт
  // падает без ключа и помечает неотвеченное «не разобрано», а не «шум».
  'evo-judge': 'normal',
  // Та же логика: ноль находок AI-ревью — чистый код в этом окне, а не
  // отказ. Отказ решателя (нет ключа/никто не ответил) виден отдельно —
  // workflow сам краснеет на пустом model (см. evo-review.yml).
  'evo-review': 'normal',

  // ── Рост ────────────────────────────────────────────────────────────────
  // items = сырые сигналы из RSS: ноль означает, что фиды не достались.
  'intelligence': 'broken',
  // У Growth Scan ноль находок — желаемый исход, тревожить по нему нельзя.
  // Тот же ключ 'evo' покрывает и бывший scout (Innovator) — он переехал
  // внутрь оркестратора 29.08 (см. комментарий у CRON_REGISTRY).
  'evo': 'normal',
  // Дайджест без выпуска — законная осторожность ворот, а не обрыв; молчание
  // ПОДРЯД судит scout-silence (silent_runs), а не этот счётчик.
  'scout-digest': 'unknown',
  'engagement': 'unknown',
  'smart-notify': 'unknown',
  // OSM с Timeweb недоступен — ноль здесь известен и объяснён внешней
  // причиной; тревога была бы шумом поверх уже понятого.
  'osm-traces-scout': 'unknown',
  // items = сколько моделей удалось спросить. Ноль — замера нет: такой прогон
  // пишется 'failed' и краснеет сам, а ноль в успешном был бы поломкой.
  'model-knowledge-probe': 'broken',

  // ── Контент ─────────────────────────────────────────────────────────────
  // items = туры с коротким описанием: ноль означает, что переписывать нечего.
  'editor': 'normal',
  // У раннера ноль значит другое, чем у прод-крона, и потому объявлен отдельно:
  // прогон с непустой очередью и нулём описаний КРАСНЕЕТ в самом workflow
  // (скрипт выходит с отказом). Значит ноль, доехавший сюда, — это пустая
  // очередь, то есть законное «писать нечего».
  'editor-runner': 'normal',
  // Ноль записанных вариантов — поломка: роут тогда отвечает 502 (страница не
  // прочиталась или разметка изменилась), и успешный ноль сюда не доезжает.
  'park-route-status': 'broken',
  'kuzmich-places': 'unknown',
  'kuzmich-route': 'unknown',
  'kuzmich-tip': 'unknown',
  // Как route/tip: счётчика работы роут не пишет, судить по нулю нечем.
  // Отказ (нет живых туров с фото) приходит кодом 500 и виден liveness.
  'kuzmich-tour': 'unknown',
};

export function idleMeaning(key: string): IdleMeaning {
  return CRON_IDLE_MEANING[key] ?? 'unknown';
}

export function entriesByTier(): Array<{ tier: CronTier; label: string; entries: CronEntry[] }> {
  return TIER_ORDER.map(tier => ({
    tier,
    label: TIER_LABELS[tier],
    entries: CRON_REGISTRY.filter(e => e.tier === tier),
  })).filter(g => g.entries.length > 0);
}
