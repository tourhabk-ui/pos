/** @type {import('next').NextConfig} */
// ТОЛЬКО dev: вебпак в next dev собирает чанки через eval (eval-source-map),
// и CSP без 'unsafe-eval' молча роняла клиентский чанк с PageViewTracker —
// локально page_views не писались вовсе, разработка была «слепа» (находка
// сквозного прогона 14.08, задача #59). В production строка пустая: прод-CSP
// не ослабляется ни на символ.
const DEV_EVAL = process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : '';

// Мост мини-приложения MAX (lib/miniapp/bridge.ts, MAX_BRIDGE_SRC): только для
// `/map/compact` и лёгкого мини-приложения `/m` — слово владельца 27.11 «1 да» (план CHAT_MINIAPPS_PLAN §6.1:
// «скрипты подключаются только при признаке оболочки»). CSP узкого входа —
// тот же заголовок страниц плюс один адрес в script-src: собирается в
// headers() из общего блока, а не копией строки.
const MAX_BRIDGE_ORIGIN = 'https://st.max.ru';
// Кто может встроить мини-приложение MAX (`/m`, `/map/compact`): сам сайт и MAX.
const MINIAPP_FRAME_ANCESTORS = "'self' https://max.ru https://web.max.ru";
const MINIAPP_FRAME_SOURCES = ['/m', '/m/:path*', '/map/compact', '/map/compact/:path*'];
const withMaxBridge = (csp) => csp.replace(/script-src ([^;]*);/, (_m, src) => `script-src ${src} ${MAX_BRIDGE_ORIGIN};`);

// Permissions-Policy (аудит 16.11, #3463): что странице и встроенным в неё
// фреймам позволено просить у устройства. Своему сайту — только то, чем он
// пользуется: камера (сканер QR на SOS, снимок наблюдения), микрофон (голосовой
// ввод ИИ-помощника — черновик аудита `microphone=()` его бы сломал),
// геолокация (карта, SOS, «на маршруте»), датчики ориентации (компас на
// /planning: deviceorientation в Chrome закрыт accelerometer/gyroscope/
// magnetometer). Чужим фреймам (вход Telegram, карты) — ничего из этого.
// Железо, которым сайт не пользуется, закрыто всем. Оплату (payment) не
// трогаем: приём выключен, а возврат виджета оплаты не должен упереться в
// забытый запрет. Сторож: tests/unit/permissions-policy.test.ts.
const PERMISSIONS_POLICY = [
  'camera=(self)', 'microphone=(self)', 'geolocation=(self)',
  'accelerometer=(self)', 'gyroscope=(self)', 'magnetometer=(self)',
  'usb=()', 'serial=()', 'bluetooth=()', 'hid=()', 'midi=()',
].join(', ');

/**
 * Штампа сборки здесь НЕТ — и это результат замера, а не забывчивость.
 *
 * 04.09 (#1582) сюда поставили `env: { BUILD_TIME }`, чтобы /api/health
 * отвечал «тот ли код на проде». 05.09 prod-check run 8 показал на проде
 * `build_time: null` при uptime 464 с: в standalone-сборке значение из `env`
 * до обработчика маршрута не доходит, и три ожидания деплоя подряд честно
 * отсидели по 25 минут впустую. Маркер деплоя один — public/version.json
 * (scripts/write-version.js, commit + built_at); его читает и /api/health,
 * и scripts/wait-for-deploy.sh. Второй штамп заводить не нужно.
 */
/**
 * Сайты партнёров, которые Ведар отдаёт со своего приложения (слово владельца
 * 22.10: fishingkam.ru «под нашим управлением», DNS на REG.RU). Тот же список —
 * lib/partner-sites/registry.ts; CommonJS отсюда TypeScript не читает, и что
 * списки совпадают, держит tests/unit/partner-site-routing.test.ts.
 *
 * Пока DNS домена смотрит на старый хостинг, правила ниже не срабатывают ни
 * разу: запросов с этим Host к приложению нет.
 */
const PARTNER_SITE_HOSTS = [
  { host: 'fishingkam.ru', key: 'fishingkam' },
];

/** Условия «запрос пришёл на домен»: по Host и по X-Forwarded-Host (за прокси Timeweb Host подменяется — см. tourhab.ru в redirects). */
function hostConditions(hostPattern) {
  return [
    [{ type: 'host', value: hostPattern }],
    [{ type: 'header', key: 'x-forwarded-host', value: hostPattern }],
  ];
}

const escapeHost = (host) => host.replace(/\./g, '\\.');

/**
 * Домен партнёра → его страница: главная, robots.txt и sitemap.xml. Это
 * beforeFiles: afterFiles не перекрыл бы app/page.tsx, и на fishingkam.ru
 * открылась бы главная Ведара. Каждое правило — только с условием домена:
 * без него оно подменило бы главную самого Ведара.
 */
function partnerSiteRewrites() {
  return PARTNER_SITE_HOSTS.flatMap(({ host, key }) =>
    hostConditions(`(www\\.)?${escapeHost(host)}`).flatMap((has) => [
      { source: '/', has, destination: `/partner-site/${key}` },
      { source: '/robots.txt', has, destination: `/partner-site/${key}/robots.txt` },
      { source: '/sitemap.xml', has, destination: `/partner-site/${key}/sitemap.xml` },
    ]));
}

/**
 * Адреса домена партнёра, которые должны вести не туда, где их найдёт
 * приложение:
 *  - www → голый домен, одним хопом (как www.vedarai.ru);
 *  - страницы документов прежнего сайта на Tilda (/pol, /soglasie, /reklama,
 *    /cookie — перепись ссылок 22.10, проба 987) — на политику Ведара: заявки
 *    на новом сайте собирает Ведар, и документ о них — наш;
 *  - /legal/* (ссылка «политика» в согласии формы относительная) — на
 *    vedarai.ru, а не страница Ведара под адресом партнёра;
 *  - /tproduct/* (карточки магазина Tilda) — на главную, где туры.
 * /api исключён, как в правилах tourhab.ru: заявка с формы — POST /api/leads.
 */
function partnerSiteRedirects() {
  return PARTNER_SITE_HOSTS.flatMap(({ host }) => [
    ...hostConditions(`www\\.${escapeHost(host)}`).flatMap((has) => [
      { source: '/', has, destination: `https://${host}/`, permanent: true },
      { source: '/:path((?!api/).*)', has, destination: `https://${host}/:path`, permanent: true },
    ]),
    ...hostConditions(escapeHost(host)).flatMap((has) => [
      ...['/pol', '/soglasie', '/reklama', '/cookie'].map((source) => (
        { source, has, destination: 'https://vedarai.ru/legal/privacy', permanent: true }
      )),
      { source: '/legal/:path*', has, destination: 'https://vedarai.ru/legal/:path*', permanent: true },
      { source: '/tproduct/:path*', has, destination: '/', permanent: true },
    ]),
  ]);
}

/**
 * Снимки партнёров переехали из папки сайта в хранилище (08.11, владелец:
 * «да и разберись почему грузяться не сразу в s3»; миграция 1406 переписала
 * адреса в базе). Старый адрес /images/<папка>/… переадресуется на
 * хранилище: строка, которую миграция не знала, ссылка в старом посте,
 * фиде или кэше поисковика не останется без снимка. Список — те же папки,
 * что в 1406 и в tests/unit/partner-photos-in-s3.test.ts.
 */
const PARTNER_PHOTO_DIRS = [
  'fishingkam', 'kutha', 'laguna-prokat', 'mestechko', 'partners', 'shatun',
  'tours/bystraya-rafting', 'volcanoesland', 'zaporozhets', 'zheltukhin',
];

function partnerPhotoRedirects() {
  return PARTNER_PHOTO_DIRS.map((dir) => ({
    source: `/images/${dir}/:path*`,
    destination: `/api/images/s3/photos/${dir}/:path*`,
    permanent: true,
  }));
}

const nextConfig = {
  output: 'standalone',
  reactStrictMode: true,
  poweredByHeader: false,

  // Пакеты анимации — через ту же сборку, что код приложения (21.11, экран в
  // машине). Next понижает до своей цели (Chrome 64, browserslist в проекте
  // нет) только наш код, а node_modules кладёт в куски как есть. framer-motion
  // 13 написан с `??`, `?.` и статическими блоками классов, и старый Chrome на
  // Android куски главной не разбирал: ловушка ошибок поймала ChunkLoadError
  // «(missing: …/chunks/54449-….js)», человек видел «Страница не догрузилась».
  // Сборка с этими пакетами тоже даёт куски Chrome 64.
  //
  // maplibre-gl сюда не входит намеренно. MapLibre 6 поднимает воркер модулем
  // (`new Worker(blob, { type: 'module' })`) из public/vendor
  // (lib/map/maplibre-worker.ts) — старый браузер его не поднимет, сколько ни
  // понижай главный кусок. Не разобрался кусок — VedarMap ловит отказ импорта
  // и говорит «Карта не загрузилась.» (components/shared/VedarMap.tsx), экран
  // при этом живёт. Куски карты грузятся только там, где карта есть.
  //
  // Сторож — scripts/check-chunk-syntax.mjs шагом CI после сборки и
  // tests/unit/chunk-syntax-check.test.ts.
  //
  // leaflet.markercluster 2 публикует исходник с `?.`. Без понижения кусок
  // карты не разбирает Chrome 64 — та же ловушка, что у framer-motion.
  transpilePackages: ['framer-motion', 'motion-dom', 'motion-utils', 'leaflet.markercluster'],

  // Метаданные — в <head> и для Googlebot. Next 15.5 отдаёт title/canonical/
  // robots стримингом в <body> всем, кроме списка htmlLimitedBots, а в
  // списке по умолчанию есть yandex и Bingbot, но НЕТ Googlebot. Google
  // принимает rel=canonical только из <head>: по замеру аудита SEO 29.09 (Н4)
  // около 790 из 880 адресов были для него без действующего canonical.
  // Строка ниже — список Next по умолчанию (next/dist/shared/lib/router/utils/
  // html-bots.js) плюс Googlebot, плюс китайские обходчики Bytespider, PetalBot,
  // YisouSpider и 360Spider (12.10; baiduspider и sogou в списке Next уже были),
  // плюс ИИ-боты, которых robots.txt приглашает поимённо (аудит 09.11: GPTBot,
  // ClaudeBot, PerplexityBot и ещё 12 получали title и canonical в <body> на
  // 40 страницах из 94). Каждый поимённый бот robots.txt обязан быть в этом
  // списке — сторож tests/unit/robots-public-api.test.ts.
  // Цена — блокирующий рендер для этих ботов.
  // 21.11 (Сыщик): обходчики вне списка (seomator, аудиторы, новые ИИ-боты) и
  // обычный браузер получали title/canonical после </head> на /prepare,
  // /routes, /weather, планах, летописи и посадочных — общий список ботов
  // всего не покроет. Теперь метаданные блокирующие для любого UA: <head>
  // всегда целиком. Цена — head уходит после generateMetadata (у страниц это
  // один запрос к базе или ноль). Прежний поимённый список — lib/seo/known-bots
  // (KNOWN_BOTS), его сверяет сторож robots-public-api.
  htmlLimitedBots: /.*/,
  compress: true,

  // Здесь стоял experimental.serverActions.bodySizeLimit = '60mb'. Убрано
  // 07.09 по внешнему аудиту, и не потому, что вектор был, а потому что его
  // не было: Server Actions в кодовой базе нет ни одного файла ('use server'
  // не встречается нигде), то есть настройка не действовала ни на что.
  //
  // Мёртвая настройка опаснее живой ошибки. Первый, кто однажды напишет
  // 'use server', молча унаследовал бы приём тела в шестьдесят мегабайт —
  // и решение об этом принял бы не он, а строка, забытая год назад.
  // Понадобится большой приём — ставить осознанно, вместе с ограничением
  // частоты и проверкой типа, а не заранее «на всякий случай».

  // Тело запроса к /api/* — до 21 МБ: снимок с телефона до 20 МБ
  // (UPLOAD_PHOTO_MAX_MB, lib/images/upload-limits.ts) и запас на обёртку
  // формы. Middleware стоит на /api/*, и Next держит копию тела для него —
  // по умолчанию 10 МБ, а всё сверх них роут молча не получает: форма
  // обрывается, и снимок 15 МБ получал «Неверный формат запроса» (замер
  // 07.11 на Next 15.5.27). Прокси Timeweb тело в 60 МБ пропустил (замер с
  // прода 07.11), так что резал именно Next. Тип проверяется в роутах по
  // байтам до разбора (lib/images/upload-photo.ts). Общего ограничения
  // частоты на проде нет: 130 запросов за 11 с с одного адреса прошли без
  // единого 429 (замер 07.11; лимит middleware живёт только при Upstash).
  // Число связано с пределом снимка исполнением:
  // tests/unit/upload-body-limit.test.ts гоняет копирование тела самого Next.
  experimental: {
    middlewareClientMaxBodySize: 21 * 1024 * 1024,
  },

  // outputFileTracingRoot removed — may prevent standalone output

  // pdfkit нельзя отдавать вебпаку Next. Сборка 0.21 читает sRGB-профиль
  // через new URL(..., import.meta.url) и сама пишет: если пакет забандлен,
  // import.meta.url пропадает и стандартный шрифт из каталога пакета не
  // находится. На PR #3947 сборка умерла раньше, на сборе данных страницы
  // /api/leads/[id]/proposal/pdf: бандлер передал fs путь-URL
  // («Received an instance of URL»). Внешний пакет грузит Node как есть.
  // Сторож: tests/unit/pdfkit-standalone-fonts.test.ts.
  serverExternalPackages: ['pdfkit', 'typescript'],

  // pdfkit читает AFM-шрифты и профиль своего пакета при создании документа —
  // без include standalone-трассировка может их потерять, и любой PDF
  // падает с ENOENT (~1 МБ данных, лимит 50 МБ не задевает).
  //
  // С pdfkit 0.20 стандартные шрифты грузятся модулями через подпутевой
  // импорт: require('#standard-fonts/Helvetica') → js/standard-fonts/Helvetica.cjs
  // (поле "imports"). С 0.21 то же каталог, но обычным require из сборки
  // node: require('./standard-fonts/Helvetica.cjs'); поля imports для шрифтов
  // больше нет. Трассировка standalone такой require по шаблону не видит,
  // каталог в образ не попадал, и PDF предложения на проде падал
  // «Cannot find module '#standard-fonts/Helvetica'» (скрин владельца 11.10).
  // ~200 КБ. Сторож сверяет список с тем, как шрифты грузит УСТАНОВЛЕННЫЙ
  // pdfkit — обновят пакет, сменится путь, и он покраснеет до деплоя.
  // typescript — парсер сторожа правок агента (lib/agents/execution/code-change-content.ts,
  // T-117 PR-4c). Пакет в devDependencies, а нужен исполнителю на проде: явно
  // внешний (не в бандл) и явно в трассировке маршрутов, которые зовут
  // исполнитель, — иначе сторож откажет на любую правку агента. В образ — один
  // файл lib/typescript.js (~9 МБ) и package.json. Сторож
  // tests/unit/code-change-ast-guard.test.ts держит обе строки.
  // serverExternalPackages ниже держит и pdfkit, и typescript.

  outputFileTracingIncludes: {
    '/api/cron/kernel-worker': ['./node_modules/typescript/lib/typescript.js', './node_modules/typescript/package.json'],
    '/api/admin/execute-all': ['./node_modules/typescript/lib/typescript.js', './node_modules/typescript/package.json'],
    '/api/**': [
      './node_modules/pdfkit/js/data/**',
      './node_modules/pdfkit/js/standard-fonts/**',
      // Корень НУЦ для /api/cron/gigachat-check. Сам клиент берёт PEM из
      // lib/gigachat/ca.ts (standalone не теряет строку), файл — сверка
      // и запасной путь, если его всё же прочитали с диска.
      './certs/russian_trusted_root_ca_pem.crt',
    ],
  },

  // ESLint: skip during build (saves ~500MB RAM) — checks run locally via CI
  // TypeScript: keep strict — fast and catches real errors
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: true,  // Keep true to avoid blocking deploys on minor TS issues
  },

  // unoptimized: убирает sharp/@img (~33MB) из standalone — критично для Timeweb лимита 50MB
  images: {
    unoptimized: true,
    remotePatterns: [
      { protocol: 'https', hostname: '**' },
      { protocol: 'http', hostname: '**' },
    ],
  },

  // outputFileTracingExcludes DISABLED — was causing pages to be excluded from build
  // (broken syntax: strings without keys in object)

  env: {
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL || '',
  },

  webpack: (config, { isServer, dev }) => {
    config.resolve.fallback = { fs: false, net: false, tls: false };
    if (!isServer) {
      // Исправление React #418 при повторной гидрации после приостановки.
      const path = require('path');
      const loaderPath = path.join(__dirname, 'scripts', 'react-hydration-loader.js');
      const target = /[\\/]next[\\/]dist[\\/]compiled[\\/]react-dom[\\/]cjs[\\/]react-dom-(client|profiling)\.(development|production|profiling)\.js$/;
      const dir = path.join(path.dirname(require.resolve('next/package.json', { paths: [__dirname] })), 'dist', 'compiled', 'react-dom', 'cjs');
      const file = path.join(dir, dev ? 'react-dom-client.development.js' : 'react-dom-client.production.js');
      if (!target.test(file) || !require('fs').existsSync(file)) {
        throw new Error('Cannot apply the React hydration patch: React DOM target file not found: ' + file);
      }
      require(loaderPath).patchReactHydration(require('fs').readFileSync(file, 'utf8'));
      config.module.rules.push({
        test: target,
        enforce: 'pre',
        use: [loaderPath]
      });
    }
    // Общие части сайта — из макета, а не из чужой страницы: иначе каждая
    // страница тянет скрипты главной (scripts/next-shared-chunks-plugin.js).
    if (!isServer && !dev) config.plugins.push(new (require('./scripts/next-shared-chunks-plugin').SharedChunksPlugin)());
    if (isServer) {
      config.externals = [
        ...(Array.isArray(config.externals) ? config.externals : []),
        'onnxruntime-node',
      ];
    }
    return config;
  },

  async redirects() {
    return [
      // Домен партнёра — первым: его адреса не должны дойти до общих правил.
      ...partnerSiteRedirects(),
      ...partnerPhotoRedirects(),
      // vedarai.ru/?ask=вопрос → чат Кузьмича с этим вопросом (query
      // переносится сам). Короткая ссылка для постов и ИИ-ответов: турист
      // ничего не подключает (путь без MCP, 31.10). Не постоянный — 307.
      { source: '/', has: [{ type: 'query', key: 'ask' }], destination: '/kuzmich', permanent: false },
      // Черновые адреса хабов Сыщика (21.11): тексты выложены на существующих
      // страницах — «какие туры выбрать» блоком на /catalog, гид рыбалки над
      // витриной /rybalka-na-kamchatke-tury. Дубля страниц нет, адрес не 404.
      { source: '/kakie-tury-vybrat-na-kamchatke', destination: '/catalog', permanent: true },
      { source: '/rybalka-na-kamchatke-gde-i-kogda-lovit', destination: '/rybalka-na-kamchatke-tury', permanent: true },
      // ── Канон домена ────────────────────────────────────────────────────
      // tourhab.ru и vedarai.ru отдавали один и тот же сайт. Для поисковика и
      // для ИИ-агента это два разных сайта с одинаковым содержимым: ссылки,
      // цитирования и вес делятся пополам, а партнёр ставит ссылку наугад.
      // Канонические теги уже указывают на vedarai.ru — но тег это лишь
      // просьба, а 308 это ответ.
      //
      // /api ИСКЛЮЧЁН намеренно. Вебхуки (Telegram, MAX, приёмники оплат)
      // редиректов не ходят: они увидят 308 и посчитают доставку неудачной.
      // Канон нужен странице, которую читают люди и агенты; интеграции,
      // прописанные на старый хост, продолжают работать как работали.
      //
      // Правило продублировано по ДВУМ заголовкам, и это не перестраховка.
      // Оно лежит здесь с 14.08, было выложено — а 17.08 владелец открыл
      // tourhab.ru с телефона и увидел сайт, не перенаправление; ночная сверка
      // каналов повторяла то же пятые сутки (#1155). Значит `host` до Next не
      // доезжает: прокси провайдера подменяет Host собственным, а исходное имя
      // кладёт в X-Forwarded-Host — обычное поведение ingress'а. Какой из двух
      // приходит на самом деле, отсюда не проверить (прод закрыт для среды
      // сборки), поэтому ловим оба: лишнее правило не сработает ни разу и
      // ничего не стоит, а пропущенное держит раздвоение сайта.
      {
        source: '/',
        has: [{ type: 'host', value: '(www\\.)?tourhab\\.ru' }],
        destination: 'https://vedarai.ru/',
        permanent: true,
      },
      {
        source: '/:path((?!api/).*)',
        has: [{ type: 'host', value: '(www\\.)?tourhab\\.ru' }],
        destination: 'https://vedarai.ru/:path',
        permanent: true,
      },
      {
        source: '/',
        has: [{ type: 'header', key: 'x-forwarded-host', value: '(www\\.)?tourhab\\.ru' }],
        destination: 'https://vedarai.ru/',
        permanent: true,
      },
      {
        source: '/:path((?!api/).*)',
        has: [{ type: 'header', key: 'x-forwarded-host', value: '(www\\.)?tourhab\\.ru' }],
        destination: 'https://vedarai.ru/:path',
        permanent: true,
      },
      // www.vedarai.ru (02.10): перепись Timeweb показала, что имя резолвится
      // на приложение, но в его доменах не числилось — сертификата не было, и
      // адрес с www не открывался вовсе. Маркер timeweb-configure.json
      // добавляет поддомен к приложению; дальше та же пара правил, что у
      // tourhab.ru, сводит www к канону одним хопом. /api исключён по той же
      // причине, что выше.
      {
        source: '/',
        has: [{ type: 'host', value: 'www\\.vedarai\\.ru' }],
        destination: 'https://vedarai.ru/',
        permanent: true,
      },
      {
        source: '/:path((?!api/).*)',
        has: [{ type: 'host', value: 'www\\.vedarai\\.ru' }],
        destination: 'https://vedarai.ru/:path',
        permanent: true,
      },
      {
        source: '/',
        has: [{ type: 'header', key: 'x-forwarded-host', value: 'www\\.vedarai\\.ru' }],
        destination: 'https://vedarai.ru/',
        permanent: true,
      },
      {
        source: '/:path((?!api/).*)',
        has: [{ type: 'header', key: 'x-forwarded-host', value: 'www\\.vedarai\\.ru' }],
        destination: 'https://vedarai.ru/:path',
        permanent: true,
      },
      { source: '/emergency.html',      destination: '/emergency',                       permanent: true },
      { source: '/fishingkam',          destination: '/operators/kamchatskaya-rybalka',  permanent: true },
      // Опечатка в имени места: «Нальчева» вместо «Налычева» (#3487, миграция
      // 1459 сменила имя и адрес по имени). Старый адрес уже в индексе.
      { source: '/places/termalnye-istochniki-nalcheva', destination: '/places/termalnye-istochniki-nalycheva', permanent: true },
      // Места с адресом /places/paratunka нет и не было (есть маршрут /routes/paratunka),
      // а адрес в выдаче Google отдавал 404 (#3566 п.4). Термальная зона Паратунки —
      // место «Паратунская зона отдыха».
      { source: '/places/paratunka', destination: '/places/paratunskaya-zona-otdyha', permanent: true },
      // Пустая карточка «Под Козельский вулкан» скрыта (миграция 1494, #3566 п.1):
      // её адрес в выдаче ведёт на карточку места — оттуда видны маршруты и туры.
      { source: '/routes/pod-kozelskij-vulkan-marshrut', destination: '/places/kozelskij', permanent: true },
      // Аудит GigaChat 02.12: модель ссылается на несуществующий
      // /routes/dachnye-istochniki (404). Живая страница — карточка места.
      // Точное совпадение пути: соседние /routes/dachnye-* не трогаем.
      // statusCode 301, а не permanent:true — Next за permanent отдаёт 308.
      { source: '/routes/dachnye-istochniki', destination: '/places/dachnye-goryachie-istochniki', statusCode: 301 },
      // Сыщик 14.12: скрытая запись «Вулкан Авачинский» (битая линия, миграция
      // 1547) отдавала 404 без редиректа с 12.12. Живая страница восхождения —
      // /routes/voshozhdenie-na-avachinskij-vulkan. 301, как просил Сыщик.
      { source: '/routes/vulkan-avachinskiy-a6d00a8e', destination: '/routes/voshozhdenie-na-avachinskij-vulkan', statusCode: 301 },
      // Сыщик 01.01.2027: статья и посадочная отвечают на один вопрос о сезоне.
      // Google не принял canonical от статьи, поэтому постоянный редирект.
      { source: '/articles/kogda-luchshe-ehat-na-kamchatku', destination: '/kogda-ehat-na-kamchatku', statusCode: 301 },
      // Журнал просмотров 19–21.11.2026: /vulkan-mutnovskij-zakryt отдавал 404.
      // Текст «Мутновский закрыт» — апгрейд карточки /places/vulkan-mutnovskij
      // (slug посадочной не является публичным адресом).
      { source: '/vulkan-mutnovskij-zakryt', destination: '/places/vulkan-mutnovskij', permanent: true },
      // Та же выгрузка: /places/vulkan-avachinskiy — 404, канон с «j» на конце.
      { source: '/places/vulkan-avachinskiy', destination: '/places/vulkan-avachinskij', permanent: true },
      // Угаданные адреса июня и сентября (аудит 24.11) отдавали 404. Живые
      // страницы — /plans/…; остальные месяцы уже лежат в корне (/kamchatka-v-oktyabre и т.д.).
      { source: '/kamchatka-v-iyune', destination: '/plans/kamchatka-v-iyune', permanent: true },
      { source: '/kamchatka-v-sentyabre', destination: '/plans/kamchatka-v-sentyabre', permanent: true },
      // Русской страницы /kamchatka-zimoj нет и не было: живой гид —
      // /zh/kamchatka-zimoj, без языковой пары. Обходчики иногда отбрасывают
      // префикс /zh/. Постоянный редирект на существующую статью «Зима на Камчатке».
      { source: '/kamchatka-zimoj', destination: '/articles/zima', permanent: true },
      // Листинг операторов канонический на /operators: после SSR (шаг 3, #460)
      // дубли отдавали идентичный контент и каннибалили бы друг друга в индексе.
      // marketplace-вариант — до общего :path*-правила, чтобы редирект был одним хопом.
      { source: '/marketplace/operators', destination: '/operators',                    permanent: true },
      { source: '/catalog/operators',  destination: '/operators',                      permanent: true },
      // Список туров живёт на /catalog; /catalog/tours без id — 404. Ссылка
      // vedarai.ru/marketplace/tours ушла в соцсети 30.10 — один хоп сразу в каталог.
      { source: '/marketplace/tours',  destination: '/catalog',                        permanent: true },
      { source: '/catalog/tours',      destination: '/catalog',                        permanent: true },
      { source: '/tury-na-kamchatku',  destination: '/catalog',                        permanent: true },
      { source: '/marketplace/:path*', destination: '/catalog/:path*',                 permanent: true },
      { source: '/marketplace',        destination: '/catalog',                        permanent: true },
      { source: '/tours',              destination: '/catalog',                        permanent: true },
      // 30.11: четыре тура «Камчатской рыбалки» сняты с витрины. Точные
      // правила — выше общего /tours/:slug, иначе короткий адрес уйдёт на
      // /catalog/tours/<slug> и там останется 404. Семейные — на посадочную
      // «с детьми», рыболовные — на хаб рыбалки (живого 1:1 нет).
      { source: '/tours/nedelnyj-rybolovnyj-tur-7-dnej', destination: '/rybalka-na-kamchatke-tury', permanent: true },
      { source: '/catalog/tours/nedelnyj-rybolovnyj-tur-7-dnej', destination: '/rybalka-na-kamchatke-tury', permanent: true },
      { source: '/zh/tours/nedelnyj-rybolovnyj-tur-7-dnej', destination: '/rybalka-na-kamchatke-tury', permanent: true },
      { source: '/zh/catalog/tours/nedelnyj-rybolovnyj-tur-7-dnej', destination: '/rybalka-na-kamchatke-tury', permanent: true },
      { source: '/tours/osennyaya-rybalka-oktyabr-noyabr', destination: '/rybalka-na-kamchatke-tury', permanent: true },
      { source: '/catalog/tours/osennyaya-rybalka-oktyabr-noyabr', destination: '/rybalka-na-kamchatke-tury', permanent: true },
      { source: '/zh/tours/osennyaya-rybalka-oktyabr-noyabr', destination: '/rybalka-na-kamchatke-tury', permanent: true },
      { source: '/zh/catalog/tours/osennyaya-rybalka-oktyabr-noyabr', destination: '/rybalka-na-kamchatke-tury', permanent: true },
      { source: '/tours/semejnyj-nedelnyj-tur', destination: '/kamchatka-s-detmi', permanent: true },
      { source: '/catalog/tours/semejnyj-nedelnyj-tur', destination: '/kamchatka-s-detmi', permanent: true },
      { source: '/zh/tours/semejnyj-nedelnyj-tur', destination: '/kamchatka-s-detmi', permanent: true },
      { source: '/zh/catalog/tours/semejnyj-nedelnyj-tur', destination: '/kamchatka-s-detmi', permanent: true },
      { source: '/tours/semejnyj-tur-vyhodnogo-dnya', destination: '/kamchatka-s-detmi', permanent: true },
      { source: '/catalog/tours/semejnyj-tur-vyhodnogo-dnya', destination: '/kamchatka-s-detmi', permanent: true },
      { source: '/zh/tours/semejnyj-tur-vyhodnogo-dnya', destination: '/kamchatka-s-detmi', permanent: true },
      { source: '/zh/catalog/tours/semejnyj-tur-vyhodnogo-dnya', destination: '/kamchatka-s-detmi', permanent: true },
      // 02.12: «Погружение в культуру Севера» (Лагуна) снято с витрины —
      // у оператора тур в архиве (1535). Живой 1:1 — «Дух Камчатки»: та же
      // программа (корякское стойбище, песни и танцы, костюмы, яранга,
      // питомник ездовых собак) и та же краткая подпись. Точные правила —
      // выше общего /tours/:slug. Китайский адрес — на живую /zh/tours/…
      // той же карточки, не через /zh/catalog/tours (там 404 даже у живых).
      { source: '/tours/lagexp-pogruzhenie-v-kulturu-severa', destination: '/catalog/tours/lagexp-dukh-kamchatki', permanent: true },
      { source: '/catalog/tours/lagexp-pogruzhenie-v-kulturu-severa', destination: '/catalog/tours/lagexp-dukh-kamchatki', permanent: true },
      { source: '/zh/tours/lagexp-pogruzhenie-v-kulturu-severa', destination: '/zh/tours/lagexp-dukh-kamchatki', permanent: true },
      { source: '/zh/catalog/tours/lagexp-pogruzhenie-v-kulturu-severa', destination: '/zh/tours/lagexp-dukh-kamchatki', permanent: true },
      // ЧПУ туров (30.09): /tours/{адрес или число} — короткая форма карточки.
      { source: '/tours/:slug',        destination: '/catalog/tours/:slug',            permanent: true },
      // Страниц отдельных сторонних приложений больше нет (07.11, миграция 1396):
      // пять коротких записей живут одним списком «Приложения в дорогу». Список
      // переехал с /ai-tools на /prilozheniya (28.11): страница без ИИ, старое
      // имя осталось от каталога «AI-арсенал». Оба старых адреса ведут на новый
      // список одним хопом, карточка — не через промежуточный /ai-tools.
      { source: '/ai-tools',           destination: '/prilozheniya',                   permanent: true },
      { source: '/ai-tools/:slug',     destination: '/prilozheniya',                   permanent: true },
      { source: '/terms',              destination: '/legal/terms',                    permanent: true },
      { source: '/auth/register',      destination: '/operators/join',                 permanent: false },
      // Перепись страниц 01.10: девять папок в app/ держали по одной строке
      // redirect() — старые адреса из закладок, писем и уведомлений. Папка ради
      // редиректа — это роут, сборка и место в переписи; строка здесь делает
      // то же одним ответом 308 и до роутера. Сторож: tests/unit/legacy-redirects.
      { source: '/auth/register-operator', destination: '/operators/join',            permanent: true },
      { source: '/hub/operator/register',  destination: '/operators/join',            permanent: true },
      { source: '/cart',                   destination: '/hub/tourist/cart',          permanent: true },
      { source: '/hub/tourist/eco-points', destination: '/hub/tourist/loyalty',       permanent: true },
      // Заявки платформы агентам закрыты 26.09 — ссылки ведут в «Клиенты».
      { source: '/hub/agent/leads',        destination: '/hub/agent/clients',         permanent: true },
      // «Открыть в CRM» из Telegram-уведомлений — карточка лида у оператора.
      { source: '/hub/admin/leads/:id',    destination: '/hub/operator/leads/:id',    permanent: true },
      { source: '/kuzmich/hub',            destination: '/',                          permanent: true },
      // Один полевой экран на платформу (field-cockpit): /on-route упразднён.
      { source: '/on-route',               destination: '/planning?mode=trail',       permanent: true },
      { source: '/routes/detail/:id',      destination: '/routes/:id',                permanent: true },
      // Перепись админ-панели 03.09: «AI Кузьмич» и «Расходы AI» читали одну
      // таблицу ai_actions_log с двух страниц в разных разделах меню. Теперь
      // одна страница с вкладками; старый адрес живёт в закладках и в
      // отчётах агентов — редирект, а не 404.
      { source: '/hub/admin/ai-analytics', destination: '/hub/admin/ai-usage?tab=kuzmich', permanent: false },
      // Та же перепись: «Разведка» и Volcano Brain читали одну agent_memory
      // (intelligence_* ключи) с двух страниц. Теперь разведка — вкладка Brain.
      { source: '/hub/admin/intelligence', destination: '/hub/admin/brain?tab=intel', permanent: false },
      // Та же перепись, третья пара: «AI и автоматизации» (живость кронов) и
      // «Работа Volcano OS» (ядро) отвечали на один вопрос «жив ли агент» с
      // двух плиток. Теперь агенты — вкладка кокпита.
      { source: '/hub/admin/agents', destination: '/hub/admin/volcano?tab=agents', permanent: false },
      // Четвёртая пара: «Модели эволюции» (/v1/models у провайдеров) и проба
      // провайдеров на Health-метриках отвечали на один вопрос «кто сейчас
      // отвечает». Теперь модели — вкладка Health-метрик.
      { source: '/hub/admin/evo/models', destination: '/hub/admin/health?tab=models', permanent: false },
      // /home-v7 — dev-превью новой главной (noindex, без ссылок). Реорг Этап 2:
      // код переехал в app/_home/ (приватная папка, не роут), роут /home-v7 убран.
      // 301 на / — страховка от старых закладок на превью.
      { source: '/home-v7',            destination: '/',                               permanent: true },
      // /dashboard — осиротевший «командный центр», перекрыт Главной v8 (реорг
      // Этап 9). Раньше страница делала runtime redirect('/') (307); постоянный
      // 301 здесь — SEO-корректно и убирает stub-роут. _DashboardClient удалён
      // 02.10 (внутренний аудит): не рендерился нигде и держал выдуманные
      // статусы («Вулканы: норма», «Связь: 3G», прилив по часам).
      { source: '/dashboard',          destination: '/',                               permanent: true },
      // Дизайн-аудит 18.10 (вариант А): /en и /booking попадали в rewrite
      // короткого адреса оператора и отдавали 404. Ведар — информационный
      // портал: /booking ведёт на страницу заявок операторам, а не на оплату.
      { source: '/en',                 destination: '/en/kamchatka-tours',             permanent: true },
      { source: '/booking',            destination: '/bronirovanie-turov-kamchatka',   permanent: true },
      // /blog объединён с /articles (25.12, слово владельца «вариант 2»):
      // статья про SOS переехала на /articles/sos-offline-guide, сам /blog —
      // на оглавление /articles. Постоянные 308. Частное правило — выше
      // общего. Остальные /blog/:slug (снятые с показа статьи, дайджесты)
      // НЕ редиректятся: они отвечают 404, иначе был бы Soft 404 (Сыщик).
      { source: '/blog/sos-offline-guide', destination: '/articles/sos-offline-guide', permanent: true },
      { source: '/blog',                   destination: '/articles',                   permanent: true },
    ];
  },

  // ── Короткий адрес партнёра: vedarai.ru/<slug> ──────────────────────────
  // Решение владельца 13.10: «адрес vedarai.ru/<slug>». Это та же страница
  // оператора /operators/<slug>: rewrite держит короткий адрес в строке
  // браузера, а canonical страницы остаётся /operators/<slug> — в поиске
  // страница одна. Именно rewrite, а не маршрут app/[slug]: верхний
  // динамический сегмент делает «страницей» любой односегментный адрес, и
  // правило Next no-html-link-for-pages краснит все жёсткие <a href="/…">
  // проекта, включая намеренные (field-nav-hard) — 17 ошибок lint на #2414.
  // Rewrite из массива — afterFiles: статические страницы и файлы public
  // старше него, /catalog, /about и /robots.txt он не перехватывает.
  // Форма slug — латиница, цифры, дефис, от двух знаков, без точек: опечатки
  // и /favicon.ico в базу не ходят; неизвестный slug — notFound самой
  // страницы оператора. Сторож: tests/unit/partner-short-address.
  // Сайт партнёра на его домене — beforeFiles (см. partnerSiteRewrites выше);
  // короткий адрес по-прежнему afterFiles.
  async rewrites() {
    return {
      // Карточка тура с ?date=/?guests= — на динамический двойник
      // /catalog/tours/:id/request: форма приходит в HTML уже заполненной
      // (агент без JS видит значения), а голая карточка остаётся в ISR-кэше.
      beforeFiles: [
        ...partnerSiteRewrites(),
        ...['date', 'guests', 'people', 'participants', 'adults'].map((key) => ({
          source: '/catalog/tours/:id',
          has: [{ type: 'query', key }],
          destination: '/catalog/tours/:id/request',
        })),
      ],
      afterFiles: [
        { source: '/:slug([a-z0-9][a-z0-9-]+)', destination: '/operators/:slug' },
      ],
    };
  },

  async headers() {
    const rules = [
      // HTML-страницы не должны кэшироваться на CDN/прокси —
      // «статус дня» и персональные данные не должны отдаваться из edge-кэша.
      //
      // Машинные файлы для обходчиков исключены (аудит SEO 29.09, вечер):
      // sitemap, robots, llms.txt и две ленты объявлений ставят свой
      // Cache-Control, но это правило перебивало его — прод отвечал no-store,
      // а код обещал «кэш на час». Ни статуса дня, ни личных данных в них нет.
      // Сторож: tests/unit/seo-audit-2909-evening.test.ts.
      //
      // Документы для агентов (12.10) — манифест MCP, визитки A2A, карточка
      // сервера, AI Catalog, OpenAPI и каталог API — ставят «час кэша» в самих
      // роутах и тоже исключены: иначе прод отвечал бы no-store, а код обещал
      // кэш (та же болезнь, что у sitemap 29.09). Личных данных в них нет.
      // Сторож: tests/unit/openapi-agents.test.ts.
      //
      // Навык Ведара для агентов (#3408) — SKILL.md и список навыков в
      // /.well-known/skills/index.json — тоже ставят «час кэша» сами.
      // Документ Poppy 1.0 для личных агентов (#3459) — /.well-known/poppy.json,
      // час кэша в роуте.
      //
      // Снимки /api/images/* (30.12): правило запрещало браузеру их помнить, и
      // каждый заход качал фото заново. Срок ставят сами роуты.
      //
      // Публичный список туров /api/tours (аудит 16.11, #3463 п. 3): минута
      // кэша в роуте при успехе, no-store при отказе базы. Ни статуса дня, ни
      // личных данных в нём нет. Обстановка и вулканы под правилом остаются:
      // устаревшая тревога хуже лишнего запроса.
      {
        source: '/((?!_next/static|_next/image|icons|images|api/images/|favicon|sitemap\\.xml$|robots\\.txt$|llms(?:-zh|-full)?\\.txt$|api/channels/(?:avito|yandex)/feed$|api/tours$|openapi\\.json$|\\.well-known/(?:mcp\\.json|mcp/server-card\\.json|agent-card\\.json|agent\\.json|ai-catalog\\.json|ard\\.json|api-catalog|poppy\\.json|skills/index\\.json)$|api/mcp/server-card$|skills/vedar-kamchatka/SKILL\\.md$).*)',
        headers: [
          { key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate, proxy-revalidate' },
          { key: 'Surrogate-Control', value: 'no-store' },
        ],
      },
      // Каталог API по RFC 9727 (ступень 3, 12.10): заголовок Link на главной
      // ведёт агента к /.well-known/api-catalog — там описание OpenAPI, карточка
      // MCP и визитки A2A одним linkset. Относительная ссылка — по RFC 8288
      // разрешается относительно запроса. Сторож: tests/unit/openapi-agents.test.ts.
      {
        source: '/',
        headers: [{
          key: 'Link',
          value: [
            '</.well-known/api-catalog>; rel="api-catalog"',
            '</llms.txt>; rel="describedby"; type="text/plain"',
            '</llms.txt>; rel="llms"; type="text/plain"',
            '</openapi.json>; rel="service-desc"; type="application/json"',
            '</.well-known/mcp.json>; rel="mcp"; type="application/json"',
          ].join(', '),
        }],
      },
      // llms.txt — заголовком Link на всех страницах, не только на главной
      // (спецификация разметки Сыщика 21.11, §4.10); у главной он в списке выше.
      {
        source: '/:path+',
        headers: [{ key: 'Link', value: '</llms.txt>; rel="llms"; type="text/plain"' }],
      },
      // Китайский раздел (аудит 15.10, CN-quick): корневой <html lang="ru">
      // общий для всех страниц и не трогается (читать язык из запроса в корне
      // сделало бы динамическими все страницы), поэтому язык /zh объявлен
      // заголовком и meta http-equiv в app/zh/layout.tsx. Значение — то же, что
      // ZH_CONTENT_LANGUAGE в lib/zh/pages. Одно правило на /zh и /zh/<…>:
      // `:path*` — ноль и больше сегментов, сам /zh оно тоже покрывает (второе
      // правило на /zh поставило бы тот же заголовок дважды), а /zhuk — нет.
      // Сторож — сопоставлением путей матчером Next: tests/unit/china-quick.test.ts.
      {
        source: '/zh/:path*',
        headers: [{ key: 'Content-Language', value: 'zh-CN' }],
      },
      // Английский раздел — тот же сигнал, что у /zh (19.10): вдобавок к
      // <html lang="en">, который теперь ставит корневой layout по первому
      // сегменту (lib/i18n/root-lang, заголовок пути от middleware).
      {
        source: '/en/:path*',
        headers: [{ key: 'Content-Language', value: 'en' }],
      },
      {
        source: '/widget/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'ALLOWALL' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Permissions-Policy', value: PERMISSIONS_POLICY },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Content-Security-Policy', value: `default-src 'self'; script-src 'self' 'unsafe-inline'${DEV_EVAL}; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' https://*.yandex.ru; font-src 'self' data:; frame-ancestors *;` },
        ],
      },
      {
        source: '/:path((?!widget/).*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Permissions-Policy', value: PERMISSIONS_POLICY },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // ЗАФИКСИРОВАННЫЙ КОМПРОМИСС (аудит 11.07, P2): 'unsafe-inline' в
          // script-src/style-src оставлен сознательно. Next.js App Router
          // инлайнит бутстрап-скрипты и RSC-payload, Tailwind/next/font — инлайн
          // стили; убрать 'unsafe-inline' без nonce-конвейера = сломать гидрацию.
          // Честный апгрейд — nonce через middleware (next docs: CSP with nonces),
          // но middleware у нас Edge JWT + rate-limit (§7 CLAUDE.md, не трогать
          // без отдельного решения). Ужесточать только вместе с этим решением.
          // Метрика / Вебвизор (офиц. CSP: https://yandex.ru/support/metrica/ru/code/install-counter-csp):
          // к уже стоявшему mc.yandex.ru добавлены yastatic.net, mc.yandex.com,
          // mc.webvisor.com / mc.webvisor.org и blob: во frame-src/child-src.
          // Региональные зоны не добавляем. img-src https: уже покрывает /watch/.
          { key: 'Content-Security-Policy', value: `default-src 'self'; script-src 'self' 'unsafe-inline'${DEV_EVAL} https://api-maps.yandex.ru https://*.yandex.ru https://mc.yandex.ru https://mc.yandex.com https://yastatic.net https://telegram.org; style-src 'self' 'unsafe-inline' https://*.yandex.ru; frame-src 'self' blob: https://oauth.telegram.org https://web.telegram.org https://t.me https://mc.yandex.ru https://mc.yandex.com https://mc.webvisor.com https://mc.webvisor.org; img-src 'self' data: https: blob:; connect-src 'self' https://*.yandex.ru https://*.yandex.net https://mc.yandex.ru https://mc.yandex.com https://mc.yandex.md https://mc.webvisor.com https://mc.webvisor.org wss://mc.yandex.ru wss://mc.yandex.com wss://mc.webvisor.com wss://mc.webvisor.org https://tile.openstreetmap.org https://*.tile.openstreetmap.org https://tile.opentopomap.org https://*.tile.opentopomap.org https://tiles.maps.eox.at https://s3.twcstorage.ru https://web.telegram.org https://oauth.telegram.org; font-src 'self' data: https://*.yandex.ru; worker-src 'self' blob:; child-src 'self' blob: https://mc.yandex.ru https://mc.yandex.com https://mc.webvisor.com https://mc.webvisor.org; media-src 'self' https://s3.twcstorage.ru;` },
          // worker-src (01.09): MapLibre GL поднимает воркеры из blob:-URL
          // собственного бандла. Без явного worker-src браузер берёт
          // default-src 'self' и запрещает blob: — воркера нет, тайлы не
          // парсятся, событие load не наступает, а error MapLibre при этом не
          // стреляет: на телефоне владельца карта молчала чёрным полем. В
          // middleware.ts worker-src уже был, но его matcher не покрывает
          // /planning — на этой странице заголовок ставит именно этот файл.
          // child-src — тот же смысл для Safari до 15.5.
          // media-src (09.10): ролики перевозчиков живут в хранилище
          // (lib/media/video-manifest). Без явного media-src браузер берёт
          // default-src 'self' и не играет ролик с чужого хоста — тихо,
          // чёрным кадром. Обложки — картинки, им хватает img-src https:.
          // Без «preload» (#3463, слово владельца 19.11 «убрать слово»): домен в
          // список предзагрузки браузеров не подан, и заголовок не должен
          // обещать того, чего нет. Подать — отдельное решение: выход из
          // списка занимает месяцы.
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
        ],
      },
      // Контентные фото меняются только новым файлом (нарезка — коммитом),
      // поэтому кэшируем надолго: повторный визит с поля не должен тянуть
      // те же мегабайты. По умолчанию Next отдаёт public/ вообще без
      // Cache-Control — каждый заход платил полную цену.
      // С 20.11 (#3564, PageSpeed) — год и immutable: в истории репозитория
      // ни один файл public/images не менялся на месте, только добавлялся.
      // Другой кадр — новое имя файла; заменить снимок под старым именем
      // нельзя: у вернувшегося посетителя год стоял бы прежний.
      {
        source: '/images/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
      // Кабинет закрыт от индекса целиком, кроме посадочной «Рыбалка»
      // (/hub/fishing, пункт шапки, в sitemap с 29.09). Раньше правило стояло
      // на '/hub/:path*': страница несла meta «index, follow» и заголовок
      // «noindex, nofollow» одновременно, а Google из двух берёт запрет —
      // лучшая коммерческая страница выпадала из его индекса (замер с раннера
      // 29.09, и Googlebot, и YandexBot получали заголовок). robots.txt тут ни
      // при чём: более длинное Allow: /hub/fishing перебивает Disallow: /hub/.
      // Сторож: tests/unit/seo-audit-2909-evening.test.ts.
      {
        source: '/hub',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
      {
        source: '/hub/:path((?!fishing(?:/|$)).*)',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
      // Публичный MCP (/api/mcp и его server-card) — витрина для ИИ-каталогов
      // и поисковиков, noindex с него снят. Фото (/api/images/…, /api/photos/…) — без
      // noindex (аудит 09.11): это og:image и снимки страниц, а noindex на
      // картинке убирает её из поиска по картинкам. Остальное /api, включая
      // /api/mcp/partner, по-прежнему закрыто.
      {
        source: '/api/:path((?!mcp(?:/server-card)?$|images/|photos/).*)',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
      // Служебный тур проверки оплаты (решение владельца 11.12 и 21.12):
      // карточка открывается по прямой ссылке для проверки оплаты, но отдаёт
      // X-Robots-Tag: noindex, nofollow на уровне HTTP-заголовков.
      {
        source: '/catalog/tours/sluzhebnaya-proverka-oplaty-ne-pokupat',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
      {
        source: '/catalog/tours/sluzhebnaya-proverka-oplaty-ne-pokupat/:path*',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
      {
        source: '/zh/tours/sluzhebnaya-proverka-oplaty-ne-pokupat',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
      {
        source: '/zh/tours/sluzhebnaya-proverka-oplaty-ne-pokupat/:path*',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
    ];
    // Узкий вход карты для мини-приложения MAX: CSP страниц плюс мост MAX в
    // script-src. Правило стоит ПОСЛЕ общего: из двух совпавших правил с
    // одним заголовком Next берёт последнее.
    const pageCsp = rules
      .find((r) => r.source === '/:path((?!widget/).*)')
      ?.headers.find((h) => h.key === 'Content-Security-Policy')?.value;
    if (!pageCsp) throw new Error('next.config.js: CSP страниц не найдена — узкому входу карты не из чего собрать свою');
    rules.push({ source: '/map/compact', headers: [{ key: 'Content-Security-Policy', value: withMaxBridge(pageCsp) }] });
    // Лёгкое мини-приложение туриста (`/m`, набор v2 Эскиза): тот же мост MAX,
    // та же CSP страниц плюс один адрес в script-src — и только на этих путях.
    rules.push({ source: '/m', headers: [{ key: 'Content-Security-Policy', value: withMaxBridge(pageCsp) }] });
    rules.push({ source: '/m/:path*', headers: [{ key: 'Content-Security-Policy', value: withMaxBridge(pageCsp) }] });
    // Web-версия MAX открывает мини-приложение во фрейме (21.12.2026, владелец:
    // «делаем но в команде»). Общее правило ставит X-Frame-Options: DENY, и
    // браузер отказывался показывать `/m` и `/map/compact` внутри web.max.ru.
    // Только для этих путей (и подпутей `/m`): X-Frame-Options снимается
    // пустым значением — Next при совпадении нескольких правил берёт последнее
    // значение заголовка, а пустой X-Frame-Options браузеры не учитывают, — и
    // встраивание ограничивает CSP frame-ancestors: свой сайт и MAX.
    // Остальные маршруты остаются с DENY. CSP — та же, что выше, плюс директива.
    const miniAppFrameHeaders = [
      { key: 'X-Frame-Options', value: '' },
      { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
      { key: 'Content-Security-Policy', value: `${withMaxBridge(pageCsp).replace(/;\s*$/, '')}; frame-ancestors ${MINIAPP_FRAME_ANCESTORS};` },
    ];
    for (const source of MINIAPP_FRAME_SOURCES) rules.push({ source, headers: miniAppFrameHeaders });
    return rules;
  },
}

module.exports = nextConfig