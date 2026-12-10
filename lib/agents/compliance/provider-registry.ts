/**
 * Замороженный реестр LLM-эндпоинтов, куда уходит трафик из `lib/ai/providers.ts`.
 *
 * Зачем: 152-ФЗ различает передачу ПД внутри РФ и трансграничную. Все сильные
 * модели, достижимые из РФ напрямую, — ЗАРУБЕЖНЫЕ (Китай/США/ЕС). Появление
 * нового провайдера должно быть СОЗНАТЕЛЬНЫМ: guard-тест сверяет хосты в
 * `providers.ts` с этим реестром и падает на незнакомом хосте. Разработчик обязан
 * прописать сюда юрисдикцию — тем самым признав «да, ещё один зарубежный приёмник
 * ПД, и я знаю про 152-ФЗ». Это не мешает добавлять провайдеры — заставляет думать.
 *
 * `domestic: true` — хост в РФ (ПД можно слать без чистки: YandexGPT/GigaChat).
 * Пока таких нет: весь ИИ-трафик зарубежный, поэтому промпты чистит `redactPII`.
 */

export interface LLMEndpoint {
  /** Хост как встречается в URL (без схемы/пути). */
  host: string;
  /** Юрисдикция приёмника: страна/регион. */
  jurisdiction: string;
  /** true = сервер в РФ (трансграничной передачи нет). */
  domestic: boolean;
  /** Провайдер/назначение — для читаемости реестра. */
  provider: string;
}

export const LLM_ENDPOINTS: readonly LLMEndpoint[] = [
  // Единственный ДОМАШНИЙ сток: сервер в РФ, трансграничной передачи нет.
  { host: 'llm.api.cloud.yandex.net', jurisdiction: 'Russia', domestic: true, provider: 'YandexGPT' },
  // Yandex AI Studio, Responses API: агент на YandexGPT с нашим MCP как
  // инструментом (13.10, «остались российские ИИ»). Тот же контур Яндекса, РФ.
  { host: 'ai.api.cloud.yandex.net', jurisdiction: 'Russia', domestic: true, provider: 'Yandex AI Studio (Responses API, агент с внешним MCP)' },
  { host: 'api.deepseek.com', jurisdiction: 'China', domestic: false, provider: 'DeepSeek' },
  { host: 'openrouter.ai', jurisdiction: 'USA', domestic: false, provider: 'OpenRouter (реле флагманов)' },
  { host: 'generativelanguage.googleapis.com', jurisdiction: 'USA', domestic: false, provider: 'Google Gemini' },
  { host: 'api.groq.com', jurisdiction: 'USA', domestic: false, provider: 'Groq' },
  { host: 'api.cerebras.ai', jurisdiction: 'USA', domestic: false, provider: 'Cerebras' },
  { host: 'api.mistral.ai', jurisdiction: 'EU (France)', domestic: false, provider: 'Mistral' },
  // Anthropic. Хост был в providers.ts с самого начала, но сканер его не видел
  // (см. extractLLMHosts) — то есть зарубежный приёмник ПД проходил мимо D2.
  // Прямой адрес из РФ — 403; через воркер Cloudflare и через AI Gateway с
  // прода достижим (замер 03.09, anthropic-path-probe run 2).
  { host: 'api.anthropic.com', jurisdiction: 'USA', domestic: false, provider: 'Anthropic (Claude, прямой; из РФ гео-блок, через релей достижим)' },
  // Alibaba DashScope: текстовый Qwen (providers.ts) + image-модель обложек
  // (cover-image.ts). Как и Anthropic, хост давно жил в providers.ts, но
  // доменный фильтр сканера его не знал — егресс шёл мимо D2. Внесён явно.
  { host: 'dashscope-intl.aliyuncs.com', jurisdiction: 'China', domestic: false, provider: 'Alibaba DashScope (Qwen текст + Qwen-Image обложки)' },
  // Второй, НЕЗАВИСИМЫЙ шлюз DashScope — материковый Китай (консоль aliyun.com /
  // Bailian). Внесён 04.08 вместе с probeQwenRegions: ключ, выпущенный в одном
  // регионе, отвечает в другом «401 Incorrect API key», и различить «ключ мёртв»
  // от «ключ не отсюда» можно, только постучавшись в оба.
  //
  // Сейчас сюда уходит лишь диагностический «ping» без ПД. Но реестр
  // перечисляет хосты, КУДА трафик в принципе может уйти, а не куда он уходит
  // сегодня: если завтра QWEN_BASE_URL переставят на этот шлюз, сюда поедут
  // те же промпты. Юрисдикция при этом другая, чем у intl-шлюза (Сингапур), —
  // для 152-ФЗ это отдельная трансграничная передача, а не та же самая.
  { host: 'dashscope.aliyuncs.com', jurisdiction: 'China', domestic: false, provider: 'Alibaba DashScope (материковый шлюз; резерв/диагностика региона ключа)' },
  // Pollinations — картинка модели по тексту в адресе (10.12, пометка «Иллюстрация
  // создана ИИ»): обложки новостей каналов, когда DashScope выключен, и картинка
  // поста о безопасности. Промпт — из текста новости или вшитый, ПД в нём нет;
  // по адресу картинку забирают наш сервер, Telegram и MAX. Юрисдикция сервиса
  // не проверена — так и записано, а не угадано.
  { host: 'image.pollinations.ai', jurisdiction: 'не установлена (зарубежный сервис)', domestic: false, provider: 'Pollinations (картинки по промпту: обложки постов каналов)' },
  // Moonshot (Kimi) — третий китайский решатель/судья, достижим из РФ. Внесён
  // 01.08 вместе с проводкой callKimi; трансграничная передача (Китай), как
  // DeepSeek/Qwen, поэтому domestic:false — ПД в промпт по-прежнему только
  // через redactPII.
  { host: 'api.moonshot.ai', jurisdiction: 'China', domestic: false, provider: 'Moonshot (Kimi)' },
  // Китайский контур Moonshot (15.10): ключ, выписанный на platform.kimi.com,
  // международный api.moonshot.ai отвергает (проба знания 8: 401 «Invalid
  // Authentication»), и владелец поставил на Timeweb
  // MOONSHOT_BASE_URL=https://api.moonshot.cn/v1. Адрес приходит из env, в
  // исходнике его нет — сканер D2 его не увидел бы, поэтому запись ставится
  // руками. Тот же получатель ПД, та же юрисдикция.
  { host: 'api.moonshot.cn', jurisdiction: 'China', domestic: false, provider: 'Moonshot (Kimi), китайский контур (MOONSHOT_BASE_URL)' },
  // Шлюз Timeweb к флагманам (CLAUDE.md §8, замер 23.08) — хост российский,
  // но трафик уходит ДАЛЬШЕ, в Anthropic/OpenAI/etc за границей: юрисдикция
  // хоста и юрисдикция получателя ПД — РАЗНЫЕ вопросы, и второй не решается
  // первым. domestic:false намеренно: это по-прежнему трансграничная
  // передача, просто без гео-блока Cloudflare на сетевом пути к ней.
  { host: 'agent.timeweb.cloud', jurisdiction: 'Russia (host) → зависит от модели агента (получатель)', domestic: false, provider: 'Timeweb AI Agents (шлюз к Claude/GPT/…)' },
  // Тот же Timeweb, другой вход (06.11, владелец: «ок 2 варик»): AI Gateway —
  // OpenAI-совместимый адрес с ключом на весь каталог, модель — поле запроса.
  // Вторая нога цикла инструментов Кузьмича: сюда уходит текст туриста, и
  // получатель — производитель модели (Anthropic, OpenAI, …) за границей.
  { host: 'api.timeweb.ai', jurisdiction: 'Russia (host) → зависит от модели запроса (получатель)', domestic: false, provider: 'Timeweb AI Gateway (шлюз к Claude/GPT/…)' },
  // Cloudflare AI Gateway — прокси Cloudflare к Anthropic (03.09, проба
  // /api/cron/anthropic-path-probe). Пока сюда уходит только замер без ПД;
  // но если ANTHROPIC_BASE_URL переставят на шлюз, сюда поедут те же промпты,
  // что и в api.anthropic.com. Хост и получатель — США, трансграничная.
  { host: 'gateway.ai.cloudflare.com', jurisdiction: 'USA', domestic: false, provider: 'Cloudflare AI Gateway (прокси к Anthropic и Gemini; тела запросов Gemini шлюз не хранит — cf-aig-collect-log-payload: false)' },
  // ── Внесены 04.09: их не видел ДОМЕННЫЙ ФИЛЬТР сканера ───────────────────
  //
  // Все шесть хостов ниже жили в providers.ts месяцами и получали текст
  // промпта, а D2 их не показывал: фильтр искал приёмники по перечню знакомых
  // брендов, и провайдер, чьё имя в перечень не внесли, был для сторожа
  // невидим. Это тот же дефект, на котором уже ловили сам сканер (см. ниже про
  // слеш): гвард пропускал ровно тот случай, ради которого заведён. Правило
  // инвертировано — теперь всякий https-хост в точках егресса считается
  // приёмником, пока обратное не записано явно в NON_RECEIVER_HOSTS.
  { host: 'api.x.ai', jurisdiction: 'USA', domestic: false, provider: 'xAI (Grok)' },
  { host: 'api.minimaxi.chat', jurisdiction: 'China', domestic: false, provider: 'MiniMax (международный шлюз)' },
  { host: 'api.minimax.chat', jurisdiction: 'China', domestic: false, provider: 'MiniMax (материковый шлюз)' },
  { host: 'open.bigmodel.cn', jurisdiction: 'China', domestic: false, provider: 'Zhipu GLM' },
  { host: 'integrate.api.nvidia.com', jurisdiction: 'USA', domestic: false, provider: 'NVIDIA NIM' },
  { host: 'api.sakana.ai', jurisdiction: 'Japan', domestic: false, provider: 'Sakana (Fugu)' },
  // Ключа нет, вызов ждёт открытия API Meta. Реестр перечисляет, куда трафик
  // МОЖЕТ уйти: появится ключ — промпты поедут туда без единой правки кода.
  { host: 'api.meta.ai', jurisdiction: 'USA', domestic: false, provider: 'Meta (Muse Spark; ждёт открытия API)' },
] as const;

/**
 * Внешние ПОИСКОВЫЕ API, куда уходит текст от туриста (аудит 15.10, Д4-2).
 *
 * Это не модели, и в LLM_ENDPOINTS им не место: сканер D2 их не видит
 * (веб-поиск живёт в lib/kuzmich/core.ts и в кроне kb-gap, а не в точках
 * егресса LLM). Но для 152-ФЗ разницы нет: веб-поиск Кузьмича получал
 * сообщение туриста как есть, с телефоном, если турист его вписал, — ещё два
 * зарубежных получателя рядом с моделями водопада. Реестр называет их и
 * юрисдикцию; держит его сторож поведением
 * (tests/unit/kuzmich-web-search-pii.test.ts): каждый хост, в который
 * реально стучится веб-поиск Кузьмича, обязан быть здесь, и текст к нему
 * уходит после redactPII.
 */
export const SEARCH_ENDPOINTS: readonly LLMEndpoint[] = [
  { host: 'api.tavily.com', jurisdiction: 'USA', domestic: false, provider: 'Tavily (веб-поиск Кузьмича и крона kb-gap)' },
  { host: 'api.search.brave.com', jurisdiction: 'USA', domestic: false, provider: 'Brave Search (запасной веб-поиск Кузьмича и крона kb-gap)' },
] as const;

/**
 * Внешние облака, которым уходит АДРЕС страницы, чтобы получить её текст
 * (решение владельца 06.12, через Фло, вариант 1).
 *
 * Это не модели и не поиск: туда уходит не текст человека, а адрес открытой
 * страницы новости или закона. Адрес с параметрами запроса, адрес сайта Ведара
 * и адрес, похожий на кабинет или заявку, обёртка в облако не отправляет
 * (`urlRefusal`, `lib/services/ingest/firecrawl.ts`). Получатель всё равно
 * зарубежный — реестр называет его и юрисдикцию. Держит связку сторож
 * поведением (`tests/unit/firecrawl-guard.test.ts`): каждый хост, в который
 * стучится обёртка, обязан быть здесь, и других мест обращения к облаку нет.
 */
export const PAGE_FETCH_ENDPOINTS: readonly LLMEndpoint[] = [
  { host: 'api.firecrawl.dev', jurisdiction: 'USA', domestic: false, provider: 'Firecrawl (текст страницы для проверки фактов Scout и импорта законов)' },
] as const;

/**
 * Хосты в точках егресса, которые НЕ являются приёмниками ПД. Список
 * исключений, а не список знакомых: незнакомое ловится, знакомо-безобидное
 * вносится сюда с причиной.
 */
export const NON_RECEIVER_HOSTS: ReadonlyArray<{ host: string; why: string }> = [
  { host: 'vedarai.ru', why: 'наш собственный домен: уходит в заголовках HTTP-Referer/X-Title, не приёмник' },
];

const REGISTERED = new Set(LLM_ENDPOINTS.map((e) => e.host));
const NON_RECEIVERS = new Set(NON_RECEIVER_HOSTS.map((e) => e.host));

/**
 * Файлы, из которых уходит трафик в LLM. Сканировать только `providers.ts`
 * недостаточно: `image-tagger.ts` ходит в Anthropic напрямую, минуя waterfall
 * (нужно зрение, а waterfall текстовый), и за ним живой роут
 * `/api/operator/tours/[id]/generate-tags`.
 *
 * Список — часть гварда: новый файл с прямым вызовом провайдера надо внести
 * сюда, иначе его егресс останется вне проверки на 152-ФЗ.
 */
export const LLM_EGRESS_FILES: readonly string[] = [
  'lib/ai/providers.ts',
  'lib/ai/image-tagger.ts',
  // Обложки постов: сочиняет визуальный промпт через текстовый водопад и шлёт
  // его в image-модель DashScope. ПД в промпте нет (только текст новости), но
  // егресс зарубежный — под надзором D2.
  'lib/notifications/cover-image.ts',
  // Остаток счёта DeepSeek (`GET /user/balance`): не LLM-вызов, ПД в запросе
  // нет, но егресс на тот же зарубежный хост — под надзором D2.
  'lib/ai/balances.ts',
  // Посты X через xAI Responses API (`x_search`, 29.09): в промпте только
  // имена аккаунтов и окно часов, но егресс зарубежный — под надзором D2.
  'lib/ai/xai-x-search.ts',
  // Проба своей модели (22.10, docs/LOCAL_BRAIN.md): адрес модели — из env, но
  // только этот компьютер или домашняя сеть (`isOwnHardwareUrl`), и в промпте
  // лишь эталонные вопросы эвала. Удалённый хост пробой не принимается — он
  // заводится в providers.ts и в этот реестр.
  'lib/ai/local-model-probe.ts',
  // Проба голоса (15.11, «deepseek добавили голос»): синтез речи DeepSeek по
  // литеральному адресу. В запросе только вшитые фразы без ПД, но егресс
  // зарубежный — под надзором D2 (находка ревью безопасности на #3410).
  'app/api/cron/voice-probe/route.ts',
  // Адрес Gemini (20.11): Google напрямую или шлюз Cloudflare по
  // GEMINI_BASE_URL. Литералы хостов переехали сюда из providers.ts, и без
  // этой строки D2 перестал бы их видеть (находка ревью безопасности на #3553).
  'lib/ai/gemini-endpoint.ts',
  // Проба пути прод → Gemini: адрес из того же модуля, в запросе только
  // «ok» в один токен без ПД, но егресс зарубежный — под надзором D2.
  'app/api/cron/gemini-path-probe/route.ts',
  // Адрес Pollinations (10.12): промпт картинки едет в самом адресе. Строитель
  // сам не шлёт, но адрес забирают наш сервер, Telegram и MAX — поэтому он
  // дверь стража ПД (EGRESS_DOORS) и под надзором D2. Литерал адреса в посте о
  // безопасности заменён этим строителем: другого файла с хостом нет.
  'lib/services/ingest/pollinations-url.ts',
] as const;

/**
 * Убрать комментарии: реестр — о том, КУДА РЕАЛЬНО УХОДИТ трафик, а ссылка в
 * пояснении никому ничего не отправляет. Без этого в выборку попадают адреса
 * панелей и документации (console.groq.com — «где взять ключ»), и разработчик
 * вынужден вносить в реестр ПД то, что приёмником ПД не является: реестр
 * перестаёт означать «зарубежный сток ПД» и обесценивается.
 *
 * Закомментированный вызов тоже не шлёт трафика — прятать им хост бессмысленно:
 * чтобы он заработал, код придётся раскомментировать, и гвард тут же увидит.
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    // `//` считается началом комментария, только если перед ним НЕ двоеточие:
    // иначе вырезается сам `https://...`, и сканер перестаёт видеть вообще всё.
    .replace(/(^|[^:])\/\/[^\n]*/gm, '$1');
}

/** Захардкоженные LLM-хосты, извлечённые из исходника провайдеров. */
export function extractLLMHosts(providersSource: string): string[] {
  const hosts = new Set<string>();
  providersSource = stripComments(providersSource);
  // https://<host> — слеш после хоста НЕ обязателен.
  //
  // Раньше здесь стоял `\/` в конце, и база вида `'https://api.anthropic.com'`
  // (без пути, как её и пишут для релея) не попадала в выборку: сканер молча
  // не видел зарубежный приёмник ПД, а тест при этом был зелёный. Гвард,
  // который пропускает ровно тот случай, ради которого заведён, хуже
  // отсутствующего — на него полагаются.
  const re = /https:\/\/([a-z0-9.-]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(providersSource))) {
    // Хвостовые точки/дефисы — из прозы в комментариях, а не часть хоста.
    const host = m[1].toLowerCase().replace(/[.-]+$/, '');
    // Приёмником считается ВСЯКИЙ хост, кроме записанных как не-приёмники.
    //
    // Здесь стоял перечень знакомых брендов (deepseek|openrouter|…), и это
    // был не фильтр, а слепота: провайдер, чьё имя в перечень не внесли,
    // проходил мимо D2 целиком. Замер 04.09: так проходили шесть зарубежных
    // приёмников — api.x.ai, оба шлюза MiniMax, GLM, NVIDIA, Sakana. Тест при
    // этом был зелёный, то есть сторож 152-ФЗ отвечал «нарушений нет» там, где
    // он попросту не смотрел (CLAUDE.md §4.0).
    //
    // Инверсия делает исход честным: незнакомый хост КРАСИТ сборку и требует
    // решения человека — внести в реестр как приёмника ПД либо в
    // NON_RECEIVER_HOSTS с причиной. Ссылки на документацию и панели сюда не
    // попадают: комментарии уже вырезаны выше.
    if (!NON_RECEIVERS.has(host)) hosts.add(host);
  }
  return [...hosts];
}

/** Хосты из исходника, которых нет в замороженном реестре. Непусто = нужно ревью. */
export function unregisteredHosts(providersSource: string): string[] {
  return extractLLMHosts(providersSource).filter((h) => !REGISTERED.has(h));
}
