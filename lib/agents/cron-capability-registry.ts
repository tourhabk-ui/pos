/**
 * lib/agents/cron-capability-registry.ts — ЗАМОРОЖЕННЫЙ перечень возможностей.
 *
 * Что здесь лежит: для каждого эндпоинта под `/api/cron/` — что он умеет,
 * снятое переписью `scripts/cron-capability-census.ts` (обход собственных
 * импортов на глубину 2). Не оценка «безопасен ли», а ответ на вопрос «что он
 * может сделать»: пишет ли в базу, ходит ли наружу, шлёт ли людям сообщения,
 * зовёт ли модель, касается ли денег и персональных данных.
 *
 * ── Зачем морозить ─────────────────────────────────────────────────────────
 *
 * Возможность появляется тихо. Роут-перепись, объявленная read-only, получает
 * одну строку `UPDATE` — и в диффе это выглядит как обычная правка в файле,
 * который «и так про базу». Роут диагностики обзаводится вызовом модели и
 * начинает жечь токены по расписанию. Замороженный перечень делает такое
 * появление ВИДИМЫМ: сторож `tests/unit/cron-capability-frozen.test.ts`
 * краснеет, пока новая возможность не внесена сюда осознанно.
 *
 * Тот же приём, что у `UNDECLARED_TABLES` и у реестра LLM-хостов (§8, D2), и по
 * той же причине: запретить рост беды дешевле, чем разом убрать накопленное.
 *
 * ── Как обновлять ──────────────────────────────────────────────────────────
 *
 *   npx tsx scripts/cron-capability-census.ts --freeze
 *
 * Обновлять — ТЕМ ЖЕ коммитом, которым добавлена возможность, и с причиной в
 * сообщении. Обновление отдельным «привёл реестр в порядок» коммитом лишает
 * заморозку смысла: именно момент появления и надо было увидеть.
 *
 * ЧЕГО ЗДЕСЬ НЕТ. Перечень собран статикой и знает границы: динамический
 * `await import()` и всё за пределом глубины обхода в него не попадают.
 * Перепись честно возвращает такие модули полем `unexplored` — «не знаю» не
 * складывается с «не умеет» (§4.0). Судить по этому файлу, что роут чего-то НЕ
 * умеет, нельзя; можно судить, что перечень его умений ИЗМЕНИЛСЯ.
 */
import type { Capability } from '@/lib/agents/cron-capabilities';

/**
 * Кроны, у которых работа с ПД лежит в собственном модуле роута, а не в файле
 * роута. Перепись берёт `pd_direct` только у самого роута, и без этой записи
 * такой крон не мог бы объявить признак. Запись засчитывается, только если
 * роут импортирует модуль сам и признак ПД в модуле виден (`pdViaModule`);
 * сторож — `tests/unit/cron-capability-frozen.test.ts`.
 */
export const PD_VIA_MODULE: Readonly<Record<string, string>> = {
  'season-readiness-census': 'lib/bookings/season-readiness-census',
};

export const CRON_CAPABILITIES: Record<string, readonly Capability[]> = {
  // 15.10 (аудит, CN-quick): перепись агентов A2A — только чтение a2a_requests;
  // род агента берёт из lib/a2a/agent-kind без базы, чтобы INSERT журнала
  // сюда не приезжал транзитивно.
  'a2a-census': ['db_read'],
  'abandoned-bookings': ['db_read', 'db_write', 'net_out', 'telegram', 'pd_direct'],
  // 23.10: у кого роль администратора — только чтение users и audit_log.
  'admin-owners-census': ['db_read'],
  // 12.10: перепись входов для агентов по семействам ботов — только чтение
  // agent_entry_hits; список путей берёт из модуля без базы, чтобы db_write
  // счётчика сюда не приезжал транзитивно.
  'agent-entry-census': ['db_read'],
  // 29.10: уведомления агентам об изменении заявок (1348) — читает заявки и
  // подписки, пишет исход доставки, ходит наружу node:https на адрес агента
  // (защита адреса — lib/security/public-address, lib/mcp/notify-send). ПД
  // наружу не уходят: тело собирается поимённо без них.
  'agent-request-notify': ['db_read', 'db_write', 'net_out'],
  // 05.11: перепись пользы агентов — только чтение журнала прогонов
  // (agent_run_history) за окно; ничего не пишет, наружу не ходит.
  'agents-value-census': ['db_read'],
  'ai-channel-check': ['net_out', 'telegram', 'pd_direct'],
  'ai-models': ['db_read', 'db_write', 'net_out', 'ai'],
  'alert-scope-census': ['db_read'],
  'alerts-census': ['db_read', 'db_write', 'net_out'],
  'anthropic-path-probe': ['net_out'],
  'backfill-partner-profile': ['db_read', 'db_write'],
  'backfill-place-images': ['db_read', 'db_write', 'net_out', 'ai'],
  'beacon-check': ['db_read', 'db_write'],
  'booking-attempts': ['db_read'],
  'bookings-origin-census': ['db_read'],
  // 15.10 (аудит, A11): перепись статусов броней перед CHECK — только чтение.
  'booking-integrity-census': ['db_read'],
  'booking-status-census': ['db_read'],
  'duplicate-indexes-census': ['db_read'],
  // 02.11: отмена НАШЕЙ тестовой брони (имя «ТЕСТ…»), без уведомлений.
  'test-booking-cancel': ['db_read', 'db_write', 'pd_direct'],
  'booking-stall-alert': ['db_read', 'db_write', 'net_out', 'telegram', 'pd_direct'],
  // net_out — удаление в хранилище и проверка HEAD по публичному адресу.
  's3-object-delete': ['db_read', 'net_out'],
  // 29.10: прогноз Камчатского УГМС — чтение двух страниц kammeteo.ru,
  // запись в ugms_forecasts, аренда окна, здоровье источника.
  'ugms-forecast': ['db_read', 'db_write', 'net_out'],
  'user-photo-hero': ['db_read', 'db_write', 'pd_direct'],
  'user-photo-moderate': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  // 01.12: память «Пульса Ведара» (этап 2.1) — чтение блока, одна строка
  // журнала прогонов в сутки и аренда окна; без сети, модели и сообщений.
  'vedar-pulse-snapshot': ['db_read', 'db_write'],
  'build-sha-probe': [],
  // 15.10, P3-02: проба заголовков адреса клиента — без БД и без сети.
  'client-ip-headers-probe': [],
  'catalog-census': ['db_read'],
  'pricing-rules-census': ['db_read'],
  // 29.10: сверка с PTWC. db_write — аренда окна, здоровье источника и
  // журнал решений; в external_alerts только SELECT (tsunami_warning не
  // пишет и не снимает). telegram — дежурному при расхождении с лентой.
  'ptwc-check': ['db_read', 'db_write', 'net_out', 'telegram'],
  'catalog-diag': ['db_read'],
  'channel-photo-check': ['db_read'],
  'channel-post': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  'channel-post-tour': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  'channel-readiness': ['db_read', 'pd_direct'],
  // Кабинет в чате (1354, слово владельца 30.10 «счёт: пользуются ли»): числа
  // нажатий и сводок. pd_direct — идентификаторы чатов (max_chat_id,
  // telegram_chat_id): перепись сравнивает их в SQL, чтобы посчитать, у кого чат
  // — кабинет, и наружу не отдаёт; имя в ответе — витринное имя карточки
  // партнёра, оно и так на сайте. Объявлено, чтобы это было видно.
  'chat-cabinet-census': ['db_read', 'pd_direct'],
  // Статическая перепись видит всё, что достижимо через executeKuzmichTool
  // (весь реестр инструментов Кузьмича: запись, сеть, Telegram, модели). Проба
  // зовёт ровно четыре читающих инструмента (get_tours, get_tour_availability,
  // safety_status, get_volcano_status) и сама не пишет — это держит
  // tests/unit/channel-parity.test.ts, — но перепись судит по достижимости, а
  // не по намерению, поэтому объявлено то, что она видит.
  'channel-parity': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  // pd_direct здесь — слово, не данные: перепись читает mcp_clients.client_name,
  // а это имя ПРОГРАММЫ-клиента MCP из её рукопожатия (lib/mcp/client-id), не
  // человека. D1 судит по имени поля и иначе не может; объявляем, чтобы это
  // было видно, а не спрятано переименованием колонки в запросе.
  'mcp-census': ['db_read', 'pd_direct'],
  // Ловушка ошибок браузера (13.10): группы по client_errors, prune старше
  // 30 дней (db_write), дайджест в Telegram; visitor_hash — суточный hash, как у mcp-census.
  'client-errors-census': ['db_read', 'db_write', 'net_out', 'telegram', 'pd_direct'],
  // 12.10: проба «знает ли модель о нас». net_out и ai — НАСТОЯЩИЕ: четыре
  // провайдера спрашиваются без поиска; db_read и db_write — ТРАНЗИТИВНЫЕ из
  // графа импортов providers.ts (журнал расхода). С 14.10 db_write и свой —
  // пульс в agent_run_history, а telegram — итог ежемесячного прогона в
  // админский чат (?notify=1, владелец: «включай»): без него момент «модель
  // нас узнала» остался бы в сводке GitHub Actions, которую никто не читает.
  'model-knowledge-probe': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  // Агент Яндекса с нашим MCP (13.10, «остались российские ИИ»): модель —
  // через providers.ts (транзитивно журнал расхода), свой db_read — журнал
  // mcp_tool_calls/mcp_clients за окно пробы, чтобы увидеть имя шлюза
  // (pd_direct — как у mcp-census: суточный hash вызывающего, не человек).
  'yandex-mcp-probe': ['db_read', 'db_write', 'net_out', 'ai', 'pd_direct'],
  'seismic-latency-census': ['db_read'],
  'channel-sync': ['db_read', 'db_write'],
  'checkin-watchdog': ['db_read', 'db_write', 'net_out', 'telegram', 'pd_direct'],
  'commission-dry-run': ['db_read', 'db_write', 'money'],
  // pd_direct — имя, телефон и почта клиента читаются из источника и пишутся
  // в crm_contacts; наружу роут отдаёт только числа (CRM #2325).
  'crm-contacts-sync': ['db_read', 'db_write', 'pd_direct'],
  'crm-reminders': ['db_read', 'db_write', 'net_out', 'telegram'],
  'danger-analysis': ['db_read', 'db_write', 'net_out', 'ai'],
  'data-inventory': ['db_read', 'db_write'],
  'data-repair': ['db_read', 'db_write', 'net_out'],
  'db-size-census': ['db_read'],
  'deepseek-model-probe': ['db_read', 'db_write', 'net_out', 'ai'],
  'dem-elevations': ['db_read', 'db_write'],
  'digest': ['db_read', 'db_write', 'net_out', 'telegram', 'ai', 'money', 'pd_direct'],
  'document-expiry': ['db_read', 'db_write', 'net_out', 'telegram'],
  'duplicate-routes-audit': ['db_read', 'db_write'],
  'eco-expire': ['db_read', 'db_write'],
  'editor': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  'editor-eval': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  'editor-job': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  'editor-result': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  'elevation-backfill': ['db_read'],
  // Перепись, а не производитель: читает суточную сводку вулканов КФ ФИЦ ЕГС
  // РАН (net_out) и наш volcano_status для сверки (db_read). Отсутствие
  // db_write здесь — не забывчивость, а свойство: писать в поле, которое уже
  // ведёт KVERT, без решения владельца нельзя (сторож emsd-vmon-probe-route).
  'emsd-vmon-probe': ['db_read', 'net_out'],
  // Суточная сводка вулканов КФ ЕГС → volcano_bulletin_kfegs (24.09, «обе шкалы
  // на радаре»). db_write — СВОЯ таблица; volcano_status (KVERT) не трогается —
  // это держит сторож volcano-scales.test.ts.
  'emsd-vmon-sync': ['db_read', 'db_write', 'net_out'],
  'engagement': ['db_read', 'db_write', 'net_out', 'telegram'],
  'enrich-passports': ['db_read', 'db_write', 'net_out', 'ai'],
  'enrich-routes': ['db_read', 'db_write', 'net_out', 'ai'],
  'evo': ['db_read', 'db_write', 'net_out', 'telegram', 'ai', 'pd_direct'],
  'evo-apply': ['db_read', 'db_write'],
  'evo-findings': ['db_read', 'db_write', 'net_out'],
  'evo-issues': ['db_read'],
  'evo-log-cleanup': ['db_read', 'db_write'],
  'evo-report': ['db_read', 'db_write', 'net_out'],
  'evo-review-job': ['db_read', 'db_write', 'net_out'],
  'explain-availability': ['db_read'],
  'field-check-photo': ['db_read'],
  'field-check-queue': ['db_read'],
  'firms-persistence-census': ['db_read', 'net_out'],
  'followups': ['db_read', 'db_write', 'net_out', 'telegram', 'pd_direct'],
  // 29.09: подсчёт переехал в lib/analytics/funnel-window (перепись и страница
  // /hub/admin/traffic считают одним модулем). Роут теперь зовёт модуль, а
  // судью воронки (growth-agent, откуда виден выход в сеть) — модуль: это на
  // одну ступень дальше глубины обхода, и `net_out` из перечня ушёл не потому,
  // что возможность пропала, а потому, что статика её больше не достаёт.
  // Перепись по-прежнему только читает и в сеть сама не ходит.
  'funnel-census': ['db_read', 'db_write'],
  // 20.11: проба пути прод → Gemini (по шлюзу Cloudflare и напрямую): список
  // моделей и одна генерация в один токен. Ходит наружу, базу не трогает.
  'gemini-path-probe': ['net_out'],
  // 27.11: проверка ключа GigaChat и один вопрос модели с прода. Ходит
  // наружу на шлюзы Сбера (OAuth и chat/completions), базу не трогает.
  'gigachat-check': ['net_out'],
  'guide-readiness': ['db_read', 'pd_direct'],
  // 15.10 (аудит, P4-01): pd_direct снят — его давал не ПД, а адрес
  // `api.telegram.org` в своём fetch (признак ловит «.telegram»). Отправка ушла
  // в общий tgSend, адреса в роуте больше нет; telegram остаётся по вызову tgSend.
  'health': ['db_read', 'db_write', 'net_out', 'telegram', 'ai', 'money'],
  'hidden-tracks-census': ['db_read'],
  // #4780: хроника извержений ГВП — запрос к WFS ГВП (net_out), выписки в очередь проверки (db_write).
  'history-gvp-eruptions': ['db_read', 'db_write', 'net_out'],
  'images-generated': ['db_read', 'db_write'],
  // Перепись перевезённого: только чтение базы. Ни записи, ни сети — снимки
  // она не трогает и в хранилище не ходит, ключи берёт из таблицы (19.09).
  'place-description-geo': ['db_read'],
  'place-photo-coverage': ['db_read'],
  // net_out добавлен 19.09: проба умеет спросить объект в хранилище HEAD-ом
  // («открывается ли он для браузера туриста»), а не только прочитать, что
  // о нём записано в базе. Ходит ТОЛЬКО по адресам, начинающимся с нашей
  // публичной базы S3, и только когда просили: без `?check=` сети нет.
  'images-in-s3': ['db_read', 'net_out'],
  'images-oversize': ['db_read'],
  'images-recompress': ['db_read', 'db_write'],
  // ai — зрение (callVisionDetailed), net_out — байты снимков из хранилища.
  'photo-audit': ['db_read', 'db_write', 'net_out', 'ai'],
  'images-to-s3': ['db_read', 'db_write', 'net_out'],
  // 01.10: веб-копия героев из снимков туристов — качает оригинал из
  // хранилища, заливает копию и читает её обратно (net_out), переписывает
  // s3_url героя (db_write).
  'hero-web-variant': ['db_read', 'db_write', 'net_out'],
  'import-route-passports': ['db_read', 'db_write', 'net_out', 'ai', 'pd_direct'],
  'import-routes': ['db_read', 'db_write', 'net_out'],
  // Сыщик 21.11: пинг IndexNow (Яндекс и Bing) по текстам выката — карта сайта (db_read), журнал пинга (db_write), POST в IndexNow (net_out).
  'indexnow-content': ['db_read', 'db_write', 'net_out'],
  // 18.09: пинг IndexNow по /plans после деплоя правок текстов; db_write — журнал отказов пинга (ai_actions_log) внутри lib/seo/indexnow.
  'indexnow-plans': ['db_read', 'db_write', 'net_out'],
  // 19.11: вся карта сайта в IndexNow после выката (задача индексации); db_read — сборка карты, db_write — журнал пинга.
  'indexnow-sitemap': ['db_read', 'db_write', 'net_out'],
  'inspect-tour-card': ['db_read', 'pd_direct'],
  'intel-feeds-census': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  'intel-note': ['db_read', 'db_write'],
  'intelligence': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  // pd_direct с 29.09: крон читает вопросы туристов из chat_sessions и
  // чистит их redactPII до дедупа в модели, веб-поиска и записи (проверка
  // MCP). С ПД он работал и раньше — признак стал видимым вместе с чисткой.
  'kb-gap': ['db_read', 'db_write', 'net_out', 'ai', 'pd_direct'],
  // 30.11: утренняя сводка ядра владельцу (шаг 5 серии «ядро») — читает журнал
  // прогонов, события ядра и книги расхода, пишет отметку прогона, шлёт одно
  // сообщение в Telegram. Модель не зовёт: `ai` здесь быть не должно.
  'kernel-digest': ['db_read', 'db_write', 'net_out', 'telegram'],
  // 05.12: еженедельная перепись готовности сезона владельцу (пункт 0.6 плана
  // броней) — читает компании, даты, брони и первый ответ, пишет отметку
  // прогона, шлёт одно сообщение в Telegram. Модель не зовёт. pd_direct — SQL
  // модуля переписи читает имя туриста (признак пробной брони), телефон
  // (гостевые брони с одного номера) и id чатов партнёра (канал); наружу ни
  // одно не выходит: в сообщении и в ответе пробного вызова — числа и названия
  // компаний, в ответе обычного вызова — только числа. Признак виден в
  // модуле, а не в роуте, поэтому модуль назван в PD_VIA_MODULE.
  'season-readiness-census': ['db_read', 'db_write', 'net_out', 'telegram', 'pd_direct'],
  'kernel-worker': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  'kml-inbox': ['db_read', 'db_write'],
  'kuzmich': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  'kuzmich-eval': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  'kuzmich-load-census': ['db_read'],
  'kuzmich-quality-census': ['db_read'],
  // 19.11: диалоги веб-чата и A2A для оценки вместо судьи (слово владельца «у судьи баланса нет»);
  // pd_direct — маска redactChatPD до шифра, тексты наружу только шифром ключом проверяющего.
  'kuzmich-review-batch': ['db_read', 'pd_direct'],
  'kuzmich-bad-outcomes': ['db_read'],
  'kuzmich-places': ['db_read', 'db_write', 'net_out', 'ai'],
  // 14.10: что заметки Кузьмича о местах утверждают сверх данных места — только чтение
  'kuzmich-review-census': ['db_read'],
  'kuzmich-redteam': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  'kvert-acc': ['db_read', 'db_write', 'net_out'],
  'sutochno-lodging': ['db_read', 'db_write'],
  'leads-followup': ['db_read', 'db_write', 'net_out', 'telegram', 'pd_direct'],
  // 12.11 (1427): имя туриста крон больше не читает и в ответе не отдаёт — ответ печатает
  // workflow в лог публичного репозитория. Работа с ПД ушла из самого роута.
  'leads-process': ['db_read', 'db_write', 'net_out', 'ai'],
  'legacy-tours-census': ['db_read'],
  'legacy-tours-cleanup': ['db_write'],
  'legislation-sync': ['db_read', 'db_write', 'net_out', 'ai'],
  'link-kind-name-census': ['db_read'],
  'llm-budget-check': ['db_read', 'db_write', 'net_out', 'telegram'],
  'locked-out-partners': ['db_read'],
  // Проба канала КБГС в MAX (24.09): читает страницу (net_out) и гоняет
  // классификатор вхолостую. db_read/db_write здесь ТРАНЗИТИВНЫЕ: классификатор
  // КБГС живёт в seismic-parser рядом с saveEvent, и граф импортов их
  // приносит. Сама проба ничего не пишет — это держит сторож
  // max-channel-probe.test.ts (ни saveEvent, ни ingest*, ни SQL записи).
  'max-channel-probe': ['db_read', 'db_write', 'net_out'],
  'max-webhook': ['net_out'],
  'memory-contradiction': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  'memory-reflect': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  'model-catalog': ['db_write'],
  'ocr-passports': ['db_read', 'db_write', 'net_out'],
  'ocr-passports-pending': ['db_read', 'net_out'],
  'ocr-passports-write': ['db_read', 'db_write'],
  // 13.10, CRM 2г-2: перепись кабинетов операторов перед переводом календаря —
  // только чтение, в ответе счёт и uuid, без почты и имён.
  'operator-cabinet-census': ['db_read'],
  'operator-reach': ['db_read', 'pd_direct'],
  // money — потому что среди разбираемых запросов есть выручка оператора
  // (tour_payments). Разбором дело и ограничивается: PREPARE не выполняет
  // запрос, ни одной строки не читается и не пишется.
  'operator-screens-check': ['db_read', 'money'],
  'operator-site-audit': ['db_read', 'db_write', 'net_out'],
  'osm-import': ['db_read', 'db_write', 'net_out'],
  'osm-traces': ['db_read', 'db_write', 'net_out', 'telegram'],
  'partner-candidates-census': ['db_read', 'pd_direct'],
  'partner-cleanup': ['db_read', 'db_write'],
  'partner-gaps': ['db_read'],
  'partner-junk-census': ['db_read', 'db_write', 'net_out'],
  'place-slug-census': ['db_read'],
  'partner-site-audit': ['db_read', 'net_out'],
  // 22.10: сайты партнёров против прошлого раза (1311) — читает страницы, пишет
  // снимки, изменения владельцу в Telegram.
  'partner-site-watch': ['db_read', 'db_write', 'net_out', 'telegram'],
  'partner-channel-watch': ['db_read', 'db_write', 'net_out', 'telegram'],
  // 20.11: читает страницу парка «Туристические маршруты», пишет статусы (1469).
  // pd_direct — хэши адреса и посетителя только в подсчёте, наружу одни счётчики (21.11).
  'page-visits-census': ['db_read', 'pd_direct'],
  'park-route-status': ['db_read', 'db_write', 'net_out'],
  'park-scope-census': ['db_read'],
  'passport-flag-census': ['db_read', 'pd_direct'],
  'passport-length-census': ['db_read'],
  'payment-config': [],
  'payment-test-setup': ['db_read', 'db_write', 'money'],
  // 15.10: pd_direct снят — см. запись 'health' (адрес Telegram ушёл в tgSend).
  'payouts': ['db_read', 'db_write', 'net_out', 'telegram', 'money'],
  'place-activity-census': ['db_read'],
  'place-audit': ['db_read'],
  'place-coords': ['db_read', 'db_write'],
  'place-description-drafts': ['db_read', 'db_write', 'net_out', 'ai'],
  'place-description-drafts-review': ['db_read', 'db_write'],
  'place-link': ['db_read', 'db_write'],
  'place-link-suggest': ['db_read'],
  'place-name-dups': ['db_read'],
  'place-unlink': ['db_read', 'db_write'],
  'places-audit': ['db_read'],
  'places-by-type': ['db_read'],
  'places-candidates': ['db_read'],
  'places-dedup': ['db_read', 'db_write', 'pd_direct'],
  'places-export': ['db_read'],
  'places-geocode': ['db_read', 'db_write', 'net_out'],
  'places-gvp-crosscheck': ['db_read', 'net_out'],
  'places-no-track-census': ['db_read'],
  'places-osm-crosscheck': ['db_read', 'net_out'],
  'place-photos-commons': ['db_read', 'db_write', 'net_out'],
  'places-routes-census': ['db_read'],
  'places-unmerge': ['db_read', 'db_write'],
  'planner-material-census': ['db_read'],
  // 15.10, аудит P4-17: ?notify=1 — суточный дайджест серверных ошибок
  // владельцу через tgSend. База по-прежнему только читается.
  'prod-errors': ['db_read', 'net_out', 'telegram'],
  'prospect-scan': ['net_out', 'pd_direct'],
  'pwa-installs-census': ['db_read'],
  'relief-coverage': ['db_read'],
  'relief-sanity': ['db_read'],
  'repo-scan': ['db_read', 'db_write', 'net_out'],
  'referral-census': ['db_read'],
  'rescue': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  // Перепись сроков хранения (16.11, #3388 п.2): только счёт строк по сроку.
  'retention-census': ['db_read'],
  // Уборка журналов старше срока хранения (16.11, #3388 п.2): сухой прогон
  // читает, ?apply=1 удаляет или обезличивает строки и пишет журнал уборки.
  'retention-purge': ['db_read', 'db_write'],
  'retrieval-probe': ['db_read', 'db_write', 'net_out', 'ai'],
  // Снимки приказов к дорожным закрытиям (10.10): зрение читает фото документа.
  'road-basis': ['db_read', 'db_write', 'net_out', 'ai'],
  'route-core': ['db_read'],
  'route-core-ocr-peek': ['db_read'],
  'route-core-sources': ['db_read', 'pd_direct'],
  'route-corpus': ['db_read'],
  // db_write с 03.10: строка прогона в agent_run_history (телеметрия переписи
  // 'routes-census' для панели живости). Данных маршрутов роут не пишет.
  'route-data-audit': ['db_read', 'db_write'],
  'route-desc-census': ['db_read', 'db_write', 'net_out', 'ai'],
  'route-desc-read': ['db_read'],
  'route-endpoints': ['db_read', 'db_write', 'net_out', 'ai'],
  'route-family-merge': ['db_read', 'db_write'],
  'route-fields-backfill': ['db_read'],
  'route-geometry-census': ['db_read'],
  'route-kind-classify': ['db_read'],
  'route-lay': ['db_read', 'db_write', 'pd_direct'],
  'route-lay-census': ['db_read'],
  'route-link-suggest': ['db_read'],
  'route-links-repair': ['db_read', 'db_write'],
  // Условия посещения территорий по маршрутам — только счёт (#3302, срез 4).
  'route-permit-census': ['db_read'],
  'route-place-twins': ['db_read'],
  'route-popularity': ['db_read'],
  'route-sanity-census': ['db_read'],
  'route-slug-census': ['db_read'],
  'route-text-source-census': ['db_read'],
  'route-title-census': ['db_read'],
  // Маршруты, названные по вулкану, и путь запрета к ним — только счёт (#4087).
  'route-volcano-census': ['db_read'],
  'route-translit-census': ['db_read', 'db_write'],
  'route-twins-enrich': ['db_read', 'db_write'],
  'route-twins-hide': ['db_read', 'db_write'],
  'route-web-null': ['db_read', 'db_write'],
  'routes-audit': ['db_read'],
  'routes-cache-refresh': ['db_read', 'db_write', 'net_out', 'ai'],
  'routes-dedup': ['db_read', 'db_write', 'pd_direct'],
  'routes-unmerge': ['db_read', 'db_write'],
  'safety-alert': ['db_read', 'db_write'],
  // 14.10: о сломанном ядре безопасности сообщает сама, в Telegram — её зовёт и
  // супервизор start.js, а красный прогон GitHub в окне супервизора не наступает.
  'safety-check': ['db_read', 'db_write', 'net_out', 'telegram'],
  // 15.10: pd_direct снят — см. запись 'health' (адрес Telegram ушёл в tgSend).
  'safety-ingest': ['db_read', 'db_write', 'net_out', 'telegram'],
  'safety-ledger-check': ['db_read', 'db_write'],
  'safety-profile-census': ['db_read'],
  'place-eco-census': ['db_read'],
  // 15.10: перепись охвата тревогами — только чтение; списки зон берёт из
  // чистого lib/safety/alert-zones.ts, а не из приёмников с их сетью и записью.
  'place-zone-census': ['db_read'],
  'description-writers-census': ['db_read'],
  'schema-audit': ['db_read'],
  'schema-drift': ['db_read', 'db_write'],
  'schema-registry-census': ['db_read'],
  'schema-snapshot': ['db_read', 'db_write'],
  'scout': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  'scout-diagnose': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  'scout-digest': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  'scout-relay-check': ['db_read', 'db_write', 'net_out', 'telegram', 'ai'],
  'scout-study': ['db_read', 'db_write', 'net_out', 'ai'],
  // Запрос мест (29.09): закрывает просроченные и пишет туристу в его мессенджер
  // (Telegram или MAX) — без ПД, только исход запроса.
  'seat-requests-expire': ['db_read', 'db_write', 'net_out', 'telegram'],
  // Сообщение после ответа оператора (2б): человеку — без ПД; менеджеру о
  // недоставленном — имя и телефон через sendPdAlert (только MAX).
  'answer-notices': ['db_read', 'db_write', 'net_out', 'telegram'],
  'smart-notify': ['db_read', 'db_write', 'net_out', 'telegram', 'pd_direct'],
  'sos-census': ['db_read', 'pd_direct'],
  'sos-events-bridge': ['db_read', 'db_write'],
  'source-probe': ['net_out'],
  'sql-shape-check': ['db_read', 'db_write'],
  'stay-demand-census': ['db_read'],
  'ssr-sentinel': ['net_out', 'telegram', 'pd_direct'],
  'support-escalate': ['db_read', 'db_write', 'net_out', 'telegram'],
  // 'ai' снят 19.09 вместе с MTProto: возможность была ТРАНЗИТИВНОЙ — watchdog
  // тянул operator-availability, а тот звал callAIFast в экстракторе сигналов
  // из TG-групп. Экстрактор удалён, вебхуку модель не нужна.
  'telegram-webhook-watchdog': ['db_read', 'db_write', 'net_out', 'telegram'],
  'tochka-check': ['net_out'],
  // 'db_write' снят 23.11: своей записи в тур у роута больше нет — текст уходит
  // дверью автомата (lib/tours/describe-door → lib/tours/tour-change), а её
  // запись лежит глубже обхода переписи. Писать крон не перестал: у тура на
  // сайте он кладёт правку на проверку (`writes: true` в cron-schedulers).
  'tour-describe': ['db_read'],
  // Сигнал администратору о новых правках туров (#3959): пишет только отметку
  // «сообщено» у правки, сообщение — в личку владельца в Telegram.
  'tour-edit-signal': ['db_read', 'db_write', 'telegram'],
  // 'db_write' снят 23.11 у обоих кронов ниже по той же причине, что у
  // tour-describe: снимки и точка сбора уходят дверью автомата
  // (lib/tours/photos-door → lib/tours/tour-change), своей записи в тур у
  // роутов нет. Писать они не перестали (`writes: true` в cron-schedulers).
  'tour-photos': ['db_read'],
  'tour-photos-census': ['db_read', 'net_out'],
  'tour-pickup': ['db_read'],
  'tour-reminder': ['db_read', 'db_write', 'net_out', 'telegram', 'ai', 'pd_direct'],
  'tour-review-request': ['db_read', 'db_write', 'net_out', 'telegram', 'pd_direct'],
  // 13.10: завершает подтверждённые брони после даты тура и начисляет баллы — только база.
  'booking-auto-complete': ['db_read', 'db_write'],
  'tour-tracks-census': ['db_read'],
  'track-attachment-audit': ['db_read', 'db_write'],
  'track-import-queue': ['db_read', 'db_write', 'net_out'],
  // 13.11: живая проба машинного перевода — зовёт модель на постоянных
  // придуманных текстах (один вызов на случай), в базу не пишет, людям не шлёт.
  'translation-probe': ['ai'],
  'trip-reminders': ['db_read', 'db_write', 'net_out', 'telegram'],
  // 14.11: живые туры без календаря, принимающие заявку на любую дату (#3347) — один SELECT.
  'tour-season-census': ['db_read'],
  // Двойники контроля выхода с формы /register — только счёт (docs/safety/MCHS_PLAN.md, волна 0).
  'trip-watch-twins-census': ['db_read'],
  // 14.11: кто проходил к заявкам без адресата до правки — три SELECT со счётом, без имён и id.
  'unowned-leads-access-census': ['db_read'],
  'verdict-census': ['db_read'],
  'volcano-merge-gate': ['db_read', 'db_write', 'net_out', 'telegram'],
  'watchdog': ['db_read', 'db_write', 'net_out', 'telegram', 'money'],
  'waypoint-proposals': ['db_read'],
  // Первая редакция объявляла только net_out, и сторож поправил: проба
  // тянет весь lib/ai/providers, а с ним в перечень приходят db_read,
  // db_write и ai. Различие важно для читающего, поэтому названо вслух:
  //   net_out и ai — НАСТОЯЩИЕ: проба по очереди зовёт четыре внешних
  //     провайдера зрения, то есть ходит наружу и тратит токены;
  //   db_read и db_write — ТРАНЗИТИВНЫЕ, из графа импортов providers.ts.
  //     Сам роут в базу не ходит ни за чем.
  // Занижать объявление нельзя: сторож морозит ИЗМЕНЕНИЕ перечня, и
  // заниженная запись сделала бы следующую настоящую правку невидимой.
  // Снимок вшит в код и синтетический: ни чужого фото, ни строки ПД.
  'vision-probe': ['net_out', 'ai', 'db_read', 'db_write'],
  'voice-probe': ['net_out', 'ai', 'db_read', 'db_write'],
  'weathernext-probe': ['net_out', 'db_read', 'db_write'], // db: запас прогноза Open-Meteo (weather_forecast_last_good, 21.10)
  'web-routes-census': ['db_read'],
  'webmaster-census': ['net_out'], // только чтение API Яндекс Вебмастера для vedarai.ru (08.11, пункт 1 плана SEO)
  // Перепись виджетов партнёров (аудит 15.10, WID-measure): чтение базы и,
  // только с ?probe_sites=1, запрос главной каждого домена партнёра — есть ли
  // там наш скрипт. Записи нет.
  'widget-census': ['db_read', 'net_out'],
  // 02.01 (#5034): сообщение туристу, который просил сказать о выезде, — MAX,
  // Telegram или почта; в базу пишет только отметки просьбы (tourist_wishlist).
  // Сама отправка — в lib/wishlist/notice-delivery, сеть там за пределом обхода.
  'wishlist-departures': ['db_read', 'db_write', 'telegram'],
  // Китайские конспекты (аудит 15.10, CN-pages): читает живые туры и места,
  // зовёт модель через обёртки водопада (ai, net_out) и пишет перевод в
  // content_translations (db_write). Тексты — публичные, после redactPII;
  // ПД туристов роут не трогает.
  'zh-translate': ['db_read', 'db_write', 'net_out', 'ai'],
};
