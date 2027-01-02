// Kamchatour Hub Service Worker -- cache-first для офлайн-доступа
// Кэш: статика + карточки мест /places/[id], туров /catalog/tours/[id] и
// маршрутов /routes/[id] + API /api/places/[id]
// + тайлы OpenStreetMap — ТОЛЬКО те, что реально просмотрены онлайн
// (массовая предзакачка региона/зумов отключена 28.08 — политика OSM
// запрещает bulk download, см. комментарий у TILE_HOST ниже).
// ВАЖНО: Камчатка = плохое покрытие сети. Каждая открытая карточка кэшируется.

// bumped v30: разовая уборка того, что накопилось с прошлой (02.09). Смена
// имени — единственное, что чистило кэш целиком, и делается она рукой: 22 раза
// за всю историю. Деплой идёт на каждый пуш в main, с 02.09 их прошло 1301 —
// столько наборов чанков успело осесть. Впредь копиться не даст эвикция статики
// (evictOldStaticAssets ниже), а этот бамп разбирает уже накопленное.
const CACHE_NAME = 'kamchatour-v36';
const MAX_PLACE_PAGES = 30; // последние 30 карточек мест — туристы просматривают маршрут заранее
const MAX_TOUR_PAGES = 30;  // столько же карточек туров — иначе evictOldTourPages сравнивал с undefined и не чистил ничего
const MAX_TRIP_PAGES = 10;  // планы поездок /trip/[token] — свой план + пара чужих по ссылкам
const MAX_ROUTE_PAGES = 30; // карточки маршрутов — их смотрят дома и открывают на тропе
const MAX_PUBLIC_PAGES = 40; // разделы и статьи, открытые при связи (28.12)
const API_CACHE_NAME = 'kh-api-v1'; // отдельный кэш для API-ответов

// ─── Tile cache constants ──────────────────────────────────────────────────
const TILE_CACHE_PREFIX = 'kh-tiles-';
const TILE_CACHE_VERSION = 6; // bumped: .cz → OSM, старый кеш kh-tiles-5 будет удалён
const TILE_HOST = 'tile.openstreetmap.org';

// Свои пакеты карты (24.09): страница кладёт файлы в этот кэш по кнопке
// «Сохранить карту» (lib/offline/pack-download.ts), отсюда они отдаются карте
// без связи. Имя — то же, что PACK_CACHE_NAME в lib/offline/pack-files.ts
// (сторож держит равенство). Хранилище пакетов — s3.twcstorage.ru, путь
// /map-packs/: и рельеф, и горизонтали, и места, и глифы подписей.
const PACK_CACHE_NAME = 'kh-packs-v1';

// Планы, сохранённые человеком для поля (#2225): страница /trip/[token], её
// GPX и файлы страницы кладёт сюда кнопка «Сохранить для офлайна»
// (lib/offline/trip-save.ts, то же имя — сторож держит равенство). Общий кэш
// держит планы с LRU на MAX_TRIP_PAGES — открыл ещё десять, и свой вытеснился
// молча; этот кэш не трогают ни LRU, ни активация новой версии воркера.
// Отдаётся он глобальным caches.match в ветках плана ниже.
const SAVED_TRIPS_CACHE_NAME = 'kh-trips-saved-v1';
function isPackRequest(url) {
  if (url.hostname.endsWith('twcstorage.ru') && url.pathname.includes('/map-packs/')) return true;
  // Свой домен как посредник (20.12): /map-packs/<файл> — тот же пакет.
  return url.origin === self.location.origin && url.pathname.startsWith('/map-packs/');
}

/**
 * Найти сохранённый файл пакета. До 20.12 страница сохраняла файлы по адресу
 * хранилища (s3.twcstorage.ru/…/map-packs/<файл>?e=…), теперь просит их у
 * своего домена (/map-packs/<файл>?e=…). Карта, сохранённая раньше,
 * обязана открыться офлайн и после смены адреса — поэтому при промахе по
 * точному адресу ищем в кэше запись с тем же путём /map-packs/<файл> и тем
 * же запросом.
 */
async function matchPack(cache, requestUrl) {
  const hit = await cache.match(requestUrl);
  if (hit) return hit;
  const url = new URL(requestUrl);
  const at = url.pathname.indexOf('/map-packs/');
  if (at < 0) return undefined;
  const tail = url.pathname.slice(at);
  const keys = await cache.keys();
  for (const k of keys) {
    try {
      const ku = new URL(k.url);
      const kat = ku.pathname.indexOf('/map-packs/');
      if (kat >= 0 && ku.pathname.slice(kat) === tail && ku.search === url.search) {
        return await cache.match(k);
      }
    } catch (err) {
      // Битый ключ кэша — пропускаем, ищем дальше.
      continue;
    }
  }
  return undefined;
}

// Массовая закачка тайлов с tile.openstreetmap.org — УБРАНА (владелец 28.08,
// M0-безопасность по итогам аудита).
//
// Публичная политика OSM прямо запрещает bulk download/prefetch/«скачать
// область офлайн» с tile.openstreetmap.org — сервис работает без SLA именно
// для обычного просмотра, не для построения собственного офлайн-архива.
// Здесь стояли ДВЕ такие закачки разом:
//   1. этот файл — ~525 тайлов (зум 7-9) при установке SW, БЕЗ спроса;
//   2. CACHE_ZOOM10 (было ниже) — ~1600 тайлов при первом заходе на /map.
// Обе — не просто нарушение политики, а нарушение с неверными координатами:
// диапазоны x/y здесь были для Ямала/Карского моря (69.7-74.0°N, 16.9-30.9°E),
// не для Камчатки (51-61°N, 158-165°E) — «офлайн-карта Камчатки» на деле
// качала Арктику за тысячи километров от неё.
//
// Обычное кэширование тайлов ПРИ ПРОСМОТРЕ (handleTileRequest ниже, по
// событию fetch) — не bulk-скачивание и остаётся: это ровно то использование,
// для которого сервис существует.

// КРИТИЧНЫЕ ресурсы — без них теряется смысл safety-приложения офлайн.
// Кэшируются с ретраем; их успех определяет, поднялся ли offline вообще.
// /emergency, /sos, /safety/offline — не должны зависеть от сети НИКОГДА.
const CRITICAL_URLS = [
  '/emergency',        // нулевые зависимости: GPS + звонок 112 + протоколы
  '/sos',              // экстренная помощь
  '/sos/relay',        // приём QR-эстафеты: попутчик открывает офлайн, SOS ложится в его очередь
  '/safety/offline',   // инструкции выживания
  '/safety/geo-degradation.js', // общая семантика деградации GPS — от неё офлайн зависят оба экрана (#897)
  '/safety/qrcode.js', // офлайн-QR с координатами на SOS-экранах — показать спасателю с рабочим телефоном
  '/safety/jsqr.js',   // офлайн-ДЕКОДЕР: попутчик сканирует чужой SOS там, где нет BarcodeDetector (весь iOS)
  '/leaflet/leaflet.min.js',   // Leaflet для офлайн-карты на /emergency
  '/leaflet/leaflet.min.css',
  '/icons/kamchatka-silhouette.jpg',
];

// ОПЦИОНАЛЬНЫЕ — полезно иметь офлайн, но их отсутствие не ломает СОС.
// Часть из них dynamic/может редиректить — поэтому строго best-effort.
const OPTIONAL_URLS = [
  // `/` переехал в FIELD_URLS (01.10): он снова стартовый экран.
  '/map',
  // `/offline` переехал в FIELD_URLS (10.11): это запасной экран для ЛЮБОЙ
  // страницы без копии, его промах — пустой ответ вместо 112 и номеров МЧС.
  '/offline/manage',
  // Вкладки нижней навигации «Туры» и «Кузьмич» и раздел безопасности (28.12,
  // слово владельца «pwa должно работать без сети»): из пяти вкладок две без
  // сети показывали «Связи нет».
  '/catalog',
  // Запасная страница сравнения без сети (02.01.2027): без неё сравнение без копии не открыть.
  '/compare-offline.html',
  '/kuzmich',
  // Сюда система приносит пост из «Поделиться» (#5023): дальше — чат выше.
  '/share',
  '/safety',
  // `/planning` переехал в FIELD_URLS выше (13.09): он стал стартовым экраном
  // приложения, а здесь лежал без повторов — сеть моргнула при установке, и
  // вход в приложение офлайн не поднимался вовсе.
  '/ai-assistant',
];

// ПОЛЕВЫЕ — не СОС, но их открывают именно там, где связи нет, и один
// промах прекэша стоит всего выхода.
//
// `/field-check` лежал среди опциональных, то есть клался в кэш ОДНОЙ
// попыткой без повтора: сеть моргнула в момент установки — и на перевале
// человек получает страницу «нет соединения» вместо формы, узнав об этом
// там, где переспросить не у кого. Здесь у них те же повторы, что у СОС.
const FIELD_URLS = [
  '/field-check',
  // Границы заповедников и парков на карте (#5038): где нужен пропуск,
  // человек проверяет уже на тропе, без связи.
  '/map-data/protected-areas.json',
  // Стартовый экран установленного приложения (`start_url` в manifest.json,
  // 13.09). До этого дня приложение открывалось главной витриной, хотя ставят
  // его ради маршрута; теперь система при запуске просит ИМЕННО этот адрес —
  // значит промах прекэша здесь стоит не карточки, а всего входа: человек в
  // поле нажимает иконку и получает «нет соединения» вместо кокпита.
  //
  // Оба вида адреса нужны РАЗНЫМ входам, и подменить один другим нельзя:
  // `caches.match` без `ignoreSearch` считает `?mode=trail` другим ресурсом,
  // поэтому запуск с иконки не нашёл бы голый `/planning`, а переход из
  // таб-бара — адрес с параметром. Дубля данных тут нет: режим экрана
  // читается на клиенте, сервер отдаёт обоим один и тот же HTML.
  '/planning',
  '/planning?mode=trail',
  // Воркер MapLibre и его соседний модуль (аудит PWA 20.12): в Chromium
  // модуль-воркер из blob: при первой загрузке может не попасть под fetch SW,
  // и без прекэша карта офлайн падала с Worker failed to load.
  '/vendor/maplibre-gl/6.23.1/maplibre-gl-worker.mjs',
  '/vendor/maplibre-gl/6.23.1/maplibre-gl-shared.mjs',
  // Главная — стартовый экран приложения с 01.10 (решение владельца: ставят
  // из города, чтобы проверить «что сегодня»; пустой полевой экран без
  // маршрута выглядел сломанным). С повторами, как и полевой вход: промах
  // здесь стоит всего входа офлайн. Полевые адреса выше остаются — у кого
  // приложение стоит с прежним start_url, иконка просит их.
  '/',
  // Запасной экран «Связи нет» (10.11): его отдают офлайн вместо любой
  // страницы без копии. Без повторов он однажды не лёг — и вместо 112 и
  // номеров МЧС человек получал пустой ответ браузера.
  '/offline',
  // Сеть на устройстве есть, а страница не пришла (28.12): «Связи нет» при
  // живом 4G — неправда, и человек принимал этот экран за страницу SOS.
  '/offline/not-loaded',
  // Значки нижней навигации (28.12), 25 КБ вместе: она стоит на каждом экране.
  '/images/brand/bear-64.webp',
  '/images/brand/bear-128.webp',
  '/images/brand/bear-192.webp',
  '/images/nav/route-48.webp',
  '/images/nav/route-96.webp',
];

// ─── Фоновые закачки — не больше трёх разом (19.11) ──────────────────────────
//
// Жалоба владельца 19.11: «на планшете не догружает главную и открывает только
// SOS без связи». Перепись ошибок браузера за трое суток — восемь «Loading
// chunk … failed (timeout)», все не с телефона и в одну минуту: файлы самой
// страницы не дождались сети.
//
// Причина — прекэш. После каждой выкатки, через 4 с после загрузки, воркер
// перекладывал ~15 страниц вместе с их файлами, и всё это — разом: страницы
// через Promise.all, файлы каждой — тоже, и общий чанк качался столько раз,
// сколько страниц на него ссылаются (проверка «уже лежит» шла до того, как
// хоть одна закачка кончалась). Сотни запросов занимали соединения, а чанки
// открытой страницы стояли за ними в очереди до таймаута webpack.
//
// Теперь фоновая закачка берёт место в очереди (не больше трёх разом), идёт с
// низким приоритетом, а один адрес качается один раз — второй желающий ждёт
// первого и берёт копию из памяти. Запросы самой страницы через эту очередь
// не идут никогда.
const BACKGROUND_FETCH_LIMIT = 3;
let backgroundActive = 0;
const backgroundWaiting = [];

function backgroundAcquire() {
  if (backgroundActive < BACKGROUND_FETCH_LIMIT) {
    backgroundActive += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => backgroundWaiting.push(resolve));
}

function backgroundRelease() {
  const next = backgroundWaiting.shift();
  // Место передаётся следующему из рук в руки: счётчик не опускается, и
  // новый желающий не проскочит мимо очереди.
  if (next) next(); else backgroundActive -= 1;
}

/** Фоновая работа с сетью в очереди; место освобождается и при отказе. */
async function inBackgroundSlot(work) {
  await backgroundAcquire();
  try {
    return await work();
  } finally {
    backgroundRelease();
  }
}

/** Фоновый запрос: свежая копия, не из HTTP-кэша, и уступает странице. */
function backgroundFetch(url) {
  return fetch(url, { cache: 'reload', priority: 'low' });
}

// Кэширует один URL, не бросая наверх. Для критичных — с повторами.
// Причина переписывания (07.2026, фидбэк с Халактырского пляжа): раньше был
// один cache.addAll(PRECACHE_URLS) — АТОМАРНЫЙ: один упавший URL (редирект,
// медленный dynamic-роут, 404) ронял ВЕСЬ precache, и offline не поднимался
// целиком, включая /emergency. Теперь каждый URL независим.
async function cacheOne(cache, url, retries) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      // Запрос и запись тела — в одном месте очереди: тело качается, пока
      // идёт cache.put, и освобождать место до него — снова лавина.
      const ok = await inBackgroundSlot(async () => {
        const res = await backgroundFetch(url);
        if (!res || !res.ok) return false;
        await cache.put(url, res.clone());
        return true;
      });
      if (ok) return true;
    } catch { /* сеть моргнула — повторим */ }
    if (attempt < retries) await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
  }
  return false;
}

/**
 * Один файл — одна закачка. Файл, который уже качается для другой страницы,
 * не запрашивается второй раз: дождавшись первой закачки, его копируют из
 * памяти. Проверка и запись «качается» идут без единого await между ними —
 * иначе два желающих успели бы разойтись по сети, как было.
 */
const assetsInFlight = new Map();

function cacheAsset(cache, u, retries) {
  const pending = assetsInFlight.get(u);
  if (pending) {
    return pending.then(async () => {
      if (await cache.match(u)) return true;
      const landed = await caches.match(u);
      if (landed) { await cache.put(u, landed); return true; }
      return false;
    });
  }
  const job = (async () => {
    if (await cache.match(u)) return true;
    const elsewhere = await caches.match(u);
    if (elsewhere) { await cache.put(u, elsewhere); return true; }
    return cacheOne(cache, u, retries);
  })().finally(() => assetsInFlight.delete(u));
  assetsInFlight.set(u, job);
  return job;
}

// Установка: критичные страницы (с ретраем) + опциональные (best-effort) +
// тайлы (фоном). Установка НЕ падает целиком из-за одного ресурса.
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    // Страницы — вместе с их файлами (10.11, «ломается без сети»): см.
    // cacheShellPage ниже. Прежде здесь клался один HTML.
    //
    // Кроме первого захода в мини-приложение /m (вариант «б», 11.12): там
    // прекэш — ~18 страниц сайта и ~75 файлов статики поверх экрана, который
    // сам весит немного, — это сотни запросов на чужой мобильной связи ради
    // страниц сайта, которых человек в мессенджере не открывал. Воркер
    // встаёт без прекэша; /m и его экран «Нет связи» ложатся в кэш на ходу
    // (см. miniNavigate). Прекэш сайта он получит, как только человек
    // откроет любую страницу вне /m: страница попросит его сообщением
    // REFRESH_SHELL, метки сборки ещё нет — значит, положит всё.
    if (!(await openedOnlyInMiniapp())) await precacheShell();
    await self.skipWaiting();
  })());
});

// ─── Мини-приложение /m: без прекэша, /m — в кэше на ходу (11.12, вариант «б») ─
//
// Мини-приложение туриста (MAX и Telegram) — своя лёгкая поверхность: данные
// (брони, ваучер) приходят API и в кэш не кладутся, а сами экраны — статичная
// оболочка без личных данных. Поэтому их HTML держим в кэше «на ходу», сеть
// первой, как и страницы сайта; прекэша под /m нет.
function isMiniappPath(pathname) {
  return pathname === '/m' || pathname.startsWith('/m/');
}

/** Все открытые вкладки воркера — страницы /m (и хотя бы одна есть). Нет ответа от clients — считаем «нет». */
async function openedOnlyInMiniapp() {
  try {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    return wins.length > 0 && wins.every((c) => isMiniappPath(new URL(c.url).pathname));
  } catch {
    return false;
  }
}

/** Экраны-оболочки /m, которые кладутся в кэш: без личных данных (данные — API, no-store). Ваучер и кабинеты — нет. */
const MINI_CACHED_PAGES = ['/m', '/m/solo', '/m/trip', '/m/sos', '/m/offline'];
/**
 * Что докладывается после первого удачного захода и сразу после регистрации
 * воркера на /m (WARM_MINI_SHELL): экран «Нет связи», SOS /m и простой экран
 * SOS сайта /emergency (разбор Эскиза 11.12: пришедший только через /m без
 * прекэша сайта получал на /emergency без сети 503). /emergency — статичный
 * HTML без личных данных. Всё прочее — только открытое самим человеком.
 */
const MINI_WARM_PAGES = ['/m/offline', '/m/sos', '/emergency'];

const miniKey = (url) => url.origin + url.pathname;

/**
 * Одна страница /m и её файлы — в очереди фоновых закачек; файлы, что уже лежат, не качаются.
 *
 * Ограничения (разбор Эскиза 11.12), записаны честно:
 * — если копия страницы уже лежит, cacheMiniPage её не перезаписывает: свежий
 *   HTML кладёт только сам удачный заход (miniNavigate). Прогрев лишь
 *   докладывает недостающее, поэтому копия может остаться от прошлой сборки,
 *   пока человек снова не откроет страницу онлайн;
 * — страницы /m лежат в общем CACHE_NAME, где файлы /_next/static/ чистятся
 *   по лимиту MAX_STATIC_ASSETS (1500): при переполнении могут уйти и файлы
 *   страниц /m, и тогда офлайн-копия HTML останется без своих стилей и скриптов.
 */
async function cacheMiniPage(path) {
  const key = self.location.origin + path;
  const cache = await caches.open(CACHE_NAME);
  if (await cache.match(key)) return true;
  const got = await inBackgroundSlot(async () => {
    const r = await backgroundFetch(key);
    if (!r || !r.ok || !isHtml(r)) return null;
    return { res: r, html: await r.clone().text() };
  });
  if (!got) return false;
  await cachePageAssets(cache, got.html, 0);
  await cache.put(key, got.res.clone());
  return true;
}

let miniWarming = null;
function warmMiniShell() {
  if (!miniWarming) {
    miniWarming = (async () => {
      for (const path of MINI_WARM_PAGES) {
        try { await cacheMiniPage(path); } catch { /* сеть моргнула — в следующий заход */ }
      }
    })().finally(() => { miniWarming = null; });
  }
  return miniWarming;
}

/**
 * Первая сессия на /m (разбор Эскиза 11.12): воркер ставится после load, поэтому
 * первый заход он не перехватывает, и miniNavigate не кладёт ни текущую
 * страницу, ни /m/offline и /m/sos. Человек, открывший /m один раз и потерявший
 * связь, не получил бы ничего. Страница после register() шлёт WARM_MINI_SHELL
 * с путём текущей страницы; путь берётся, только если это экран-оболочка из
 * MINI_CACHED_PAGES (ваучер, кабинеты, /m/route и прочее с личным — нет).
 * Прогрев последовательный, в фоне: экран уже загружен и за сеть не спорит.
 */
function warmMiniFirstSession(path) {
  const current = typeof path === 'string' && MINI_CACHED_PAGES.includes(path) ? [path] : [];
  const paths = [...new Set([...current, ...MINI_WARM_PAGES])];
  return (async () => {
    for (const p of paths) {
      try { await cacheMiniPage(p); } catch { /* сеть моргнула — в следующий заход */ }
    }
  })();
}

/** Нет сети: своя копия страницы /m → экран «Нет связи» /m → «Связи нет» сайта. Всегда Response. */
function miniFallback(key) {
  return caches.match(key)
    .then((hit) => hit || caches.match(self.location.origin + '/m/offline'))
    .then((hit) => hit || offlineDocument(), () => offlineDocument());
}

/**
 * Документ /m: сеть первой; сеть отказала — копия или экран «Нет связи»;
 * сеть висит дольше NAV_TIMEOUT_MS — копия, если она есть (иначе ждём сеть).
 * Удачный HTML оболочки ложится в кэш; после него докладываются /m/offline и
 * /m/sos. Остальной сайт этой веткой не обслуживается.
 */
function miniNavigate(event) {
  const { request } = event;
  const url = new URL(request.url);
  const key = miniKey(url);
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => { if (!settled) { settled = true; resolve(value); } };
    fetch(request).then((response) => {
      if (response && response.ok && !response.redirected && isHtml(response) && MINI_CACHED_PAGES.includes(url.pathname)) {
        const copy = response.clone();
        const work = caches.open(CACHE_NAME)
          .then((cache) => cache.put(key, copy))
          .then(() => warmMiniShell())
          .catch(() => {});
        if (typeof event.waitUntil === 'function') event.waitUntil(work);
      }
      done(response);
    }).catch(() => done(miniFallback(key)));
    setTimeout(() => {
      if (settled) return;
      caches.match(key).then((hit) => { if (hit) done(hit); }).catch(() => {});
    }, NAV_TIMEOUT_MS);
  });
}

// ─── Страница офлайн — это HTML И его файлы ─────────────────────────────────
//
// Жалоба владельца 10.11: «PWA ломается без сети». Прекэш клал в память только
// HTML страниц (`/`, `/sos`, `/offline`, `/safety/offline`…), а их стили и
// скрипты (`/_next/static/css|chunks/<хеш>`) — нет. Файлы попадали в кэш лишь
// тогда, когда человек сам открывал страницу онлайн, и только той сборки,
// которая была в тот момент. Сборка меняется на каждом пуше в main, а прекэш
// обновлялся только при смене sw.js. Итог без сети: HTML есть, его файлов нет —
// страница без стилей, кнопки не работают, роутер Next падает на ChunkLoadError
// в «Application error» на белом фоне. Ровно на SOS и на экране «Связи нет».
//
// Поэтому:
//   1. документ кладётся вместе с файлами, на которые он ссылается
//      (pageAssetUrls) — в отдельный кэш SHELL_CACHE_NAME, который не трогает
//      LRU статики: без него SOS зависел бы от того, сколько чанков человек
//      успел пролистать;
//   2. страница, открытая онлайн, дотягивает свои ленивые файлы (карта,
//      просмотр фото), которые браузер ещё не просил (cacheIfOk);
//   3. после выкатки новой сборки открытая страница просит воркер обновить
//      прекэш (сообщение REFRESH_SHELL, components/PWA/ServiceWorkerRegistrar):
//      свежий HTML и его файлы, старые файлы прекэша убираются.
const SHELL_CACHE_NAME = 'kh-shell-v1';

/** Документы прекэша: всё из трёх списков, что не файл с расширением. */
function shellPagePaths() {
  return [...CRITICAL_URLS, ...FIELD_URLS, ...OPTIONAL_URLS]
    .filter((u) => !/\.[a-z0-9]+$/i.test(new URL(u, self.location.origin).pathname));
}

function isShellPage(url) {
  const u = new URL(url);
  const pathAndQuery = u.pathname + u.search;
  return shellPagePaths().includes(pathAndQuery);
}

/**
 * Файлы сборки, на которые ссылается HTML страницы: теги <script>/<link> и
 * пути чанков в данных RSC (`static/chunks/...js` без префикса — их грузит
 * роутер при гидратации клиентских компонентов). Потолок — страховка от
 * мусорной разметки, а не норма: страница Next ссылается на 20–50 файлов.
 *
 * Скобки в имени — папка-группа Next: `app/catalog/(list)/page-….js`. До 28.12
 * их здесь не было, и файл самой страницы не сохранялся: каталог, маршруты,
 * погода без сети поднимались в «Страница не догрузилась».
 */
const PAGE_ASSET_RE = /(?:\/_next\/)?static\/(?:chunks|css|media)\/[A-Za-z0-9_\-.~%\[\]()@/]+?\.(?:js|css|woff2?)(?![A-Za-z0-9])/g;
const MAX_PAGE_ASSETS = 120;

function pageAssetUrls(html) {
  const found = new Set();
  for (const m of String(html).matchAll(PAGE_ASSET_RE)) {
    const path = m[0].startsWith('/_next/') ? m[0] : `/_next/${m[0]}`;
    found.add(path);
    if (found.size >= MAX_PAGE_ASSETS) break;
  }
  return [...found];
}

function isHtml(response) {
  return (response.headers.get('Content-Type') || '').includes('text/html');
}

/**
 * Кладёт файлы страницы в `cache`. Уже лежащие где угодно не качаются заново.
 * Возвращает число файлов, которые не легли: страница без них офлайн не
 * поднимется, и вызывающий решает, считать ли это провалом.
 */
async function cachePageAssets(cache, html, retries) {
  const urls = pageAssetUrls(html);
  const results = await Promise.allSettled(urls.map((u) => cacheAsset(cache, u, retries)));
  return results.filter((r) => r.status !== 'fulfilled' || r.value !== true).length;
}

/**
 * Документ прекэша вместе с файлами. HTML ложится в CACHE_NAME (там его ищут
 * ветки навигации), файлы — в SHELL_CACHE_NAME. Документ кладётся ПОСЛЕ
 * файлов: иначе обрыв посередине оставил бы новый HTML со старыми файлами —
 * ту самую поломку, которую мы чиним. true — легло всё.
 */
async function cacheShellPage(url, retries) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      // Документ — в очереди фоновых закачек; его файлы ниже встают в неё
      // каждый сам, уже после того, как место документа освободилось.
      const got = await inBackgroundSlot(async () => {
        const r = await backgroundFetch(url);
        if (!r || !r.ok) return null;
        return { res: r, html: isHtml(r) ? await r.clone().text() : null };
      });
      if (got) {
        const { res, html } = got;
        const [main, shell] = await Promise.all([caches.open(CACHE_NAME), caches.open(SHELL_CACHE_NAME)]);
        if (html === null) {
          await main.put(url, res.clone());
          return true;
        }
        const missed = await cachePageAssets(shell, html, retries);
        if (missed > 0) {
          // Есть прежняя копия — оставляем её: она хотя бы целая.
          if (await main.match(url)) return false;
        }
        await main.put(url, res.clone());
        return missed === 0;
      }
    } catch { /* сеть моргнула — повторим */ }
    if (attempt < retries) await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
  }
  return false;
}

/**
 * Ленивые файлы карты (28.12). В HTML их нет: next/dynamic просит их, когда
 * карта уже рисуется. Список по сборке пишет scripts/write-offline-assets.js.
 * Он лежит рядом с файлами — по нему уборка знает, что их не трогать.
 */
const LAZY_ASSETS_URL = '/offline-assets.json';
const MAX_LAZY_ASSETS = 60;

async function lazyAssetUrls(response) {
  const body = await response.json();
  return (Array.isArray(body && body.files) ? body.files : [])
    .filter((f) => typeof f === 'string' && f.startsWith('/_next/static/')).slice(0, MAX_LAZY_ASSETS);
}

/**
 * true — легло всё. Нет списка (404) — не легло: без него сборка не проходит,
 * значит ответила прежняя копия сайта посреди выката, и следующий заход повторит.
 */
async function cacheLazyAssets() {
  try {
    const response = await inBackgroundSlot(() => backgroundFetch(LAZY_ASSETS_URL));
    if (!response.ok) {
      console.error('[SW] список файлов карты не получен', response.status);
      return false;
    }
    const list = response.clone();
    const shell = await caches.open(SHELL_CACHE_NAME);
    const urls = await lazyAssetUrls(response);
    const results = await Promise.all(urls.map((u) => cacheAsset(shell, u, 1)));
    if (!results.every((ok) => ok === true)) return false;
    await shell.put(LAZY_ASSETS_URL, list);
    return true;
  } catch (err) {
    console.error('[SW] файлы карты не сохранены', err);
    return false;
  }
}

/**
 * Весь прекэш: критичные и полевые — с повторами, опциональные — одной
 * попыткой. Возвращает, сколько адресов не легло целиком.
 */
async function precacheShell() {
  const results = await Promise.all([
    ...CRITICAL_URLS.map((u) => cacheShellPage(u, 2)),
    ...FIELD_URLS.map((u) => cacheShellPage(u, 2)),
    ...OPTIONAL_URLS.map((u) => cacheShellPage(u, 0)),
    cacheLazyAssets(),
  ]);
  return results.filter((ok) => !ok).length;
}

/**
 * Убирает из SHELL_CACHE_NAME файлы прошлых сборок: держим только то, на что
 * ссылаются документы прекэша, лежащие сейчас в CACHE_NAME.
 */
async function pruneShellAssets() {
  const [main, shell] = await Promise.all([caches.open(CACHE_NAME), caches.open(SHELL_CACHE_NAME)]);
  const keep = new Set();
  const lazy = await shell.match(LAZY_ASSETS_URL);
  if (lazy) for (const u of [LAZY_ASSETS_URL, ...await lazyAssetUrls(lazy.clone())]) keep.add(new URL(u, self.location.origin).href);
  for (const path of shellPagePaths()) {
    const doc = await main.match(path);
    if (!doc || !isHtml(doc)) continue;
    for (const u of pageAssetUrls(await doc.text())) keep.add(new URL(u, self.location.origin).href);
  }
  const keys = await shell.keys();
  await Promise.all(keys
    .filter((req) => !keep.has(new URL(req.url, self.location.origin).href))
    .map((req) => shell.delete(req)));
}

/**
 * Обновление прекэша после выкатки. Метка сборки приходит от страницы (адрес
 * её webpack-рантайма: хеш меняется с каждой сборкой). Та же метка —
 * ничего не делаем; новая — перекладываем прекэш и запоминаем метку только
 * если легло всё, иначе следующий заход попробует снова.
 */
const SHELL_MARK_KEY = '/__kh-shell-build';
let shellRefresh = null;

function refreshShell(mark) {
  if (!mark || typeof mark !== 'string') return Promise.resolve('no-mark');
  if (shellRefresh) return shellRefresh;
  shellRefresh = (async () => {
    const shell = await caches.open(SHELL_CACHE_NAME);
    const prev = await shell.match(SHELL_MARK_KEY);
    if (prev && (await prev.text()) === mark) return 'same';
    const missed = await precacheShell();
    if (missed > 0) return 'partial';
    await pruneShellAssets();
    await shell.put(SHELL_MARK_KEY, new Response(mark, { headers: { 'Content-Type': 'text/plain' } }));
    return 'refreshed';
  })().finally(() => { shellRefresh = null; });
  return shellRefresh;
}

// Активация: удаляем старые кэши кроме тайлового и API кэшей
// ─── Снимки открытых карточек ────────────────────────────────────────────────
//
// Аудит 10.11: карточка места офлайн открывалась без единого снимка. Ветка
// «остальные API — не кэшируем» отпускала /api/images/* в сеть, а снимки
// приходят ровно оттуда (байтами или переадресацией на хранилище). Теперь
// снимок, который браузер уже показал онлайн, кладётся в отдельный кэш.
//
// Лимиты — числом и сроком: телефону не нужна вся галерея края, нужны снимки
// того, что человек смотрел перед выходом. Переадресация на хранилище даёт
// непрозрачный ответ (type 'opaque'): его тело не читается, но картинкой
// показывается, поэтому он тоже кладётся. Chrome считает такой ответ в квоте
// с запасом, отсюда и потолок числом, а не только сроком.
const PHOTO_CACHE_NAME = 'kh-photos-v1';
const MAX_PHOTOS = 80;
const MAX_PHOTO_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const PHOTO_META_KEY = '/__kh-photo-meta';

function isPhotoRequest(request, url) {
  if (url.origin !== self.location.origin) return false;
  if (!url.pathname.startsWith('/api/images/')) return false;
  return request.destination === 'image' || /\.(?:jpe?g|png|webp)$/i.test(url.pathname);
}

// Снимки из папки сайта, /images/* (28.12): без них сохранённый каталог
// открывался с пустыми рамками. Свой кэш и свой потолок: в общем они вытеснили
// бы снимки мест, ради которых тот заведён. Сеть первой — файл под тем же
// именем могли заменить; без сети — копия или значок из прекэша.
const SITE_IMAGE_CACHE_NAME = 'kh-site-images-v1';
const MAX_SITE_IMAGES = 80;

function isSiteImageRequest(request, url) {
  return url.origin === self.location.origin && url.pathname.startsWith('/images/') && request.destination === 'image';
}

async function handleSiteImage(request, event) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const copy = response.clone();
      const store = caches.open(SITE_IMAGE_CACHE_NAME).then(async (cache) => {
        await cache.put(request, copy);
        const keys = await cache.keys();
        await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_SITE_IMAGES)).map((key) => cache.delete(key)));
      }).catch((err) => console.error('[SW] снимок сайта не сохранён', err));
      if (event && typeof event.waitUntil === 'function') event.waitUntil(store);
    }
    return response;
  } catch (err) {
    const copy = await caches.match(request);
    if (copy) return copy;
    throw err;
  }
}

let photoMeta = null;
let photoMetaWrite = Promise.resolve();

async function readPhotoMeta(cache) {
  if (photoMeta) return photoMeta;
  try {
    const res = await cache.match(PHOTO_META_KEY);
    const parsed = res ? await res.json() : {};
    photoMeta = parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    console.error('[SW] список снимков не прочитан, начинаю заново', err);
    photoMeta = {};
  }
  return photoMeta;
}

/** Убирает просроченные и лишние снимки (старейшие первыми) и пишет список. */
function prunePhotos(cache) {
  photoMetaWrite = photoMetaWrite.then(async () => {
    const meta = await readPhotoMeta(cache);
    const now = Date.now();
    const order = Object.entries(meta).sort((a, b) => a[1] - b[1]);
    const drop = order.filter(([, t]) => now - t > MAX_PHOTO_AGE_MS).map(([u]) => u);
    const alive = order.filter(([u]) => !drop.includes(u));
    if (alive.length > MAX_PHOTOS) drop.push(...alive.slice(0, alive.length - MAX_PHOTOS).map(([u]) => u));
    for (const u of drop) { delete meta[u]; await cache.delete(u); }
    await cache.put(PHOTO_META_KEY, new Response(JSON.stringify(meta), {
      headers: { 'Content-Type': 'application/json' },
    }));
  }).catch((err) => console.error('[SW] уборка снимков не удалась', err));
  return photoMetaWrite;
}

/**
 * Свежая копия (моложе срока) — сразу из кэша; иначе сеть, а при отказе —
 * последняя копия, какой бы старой она ни была: без сети старый снимок лучше
 * пустой рамки.
 */
async function handlePhoto(request, event) {
  const cache = await caches.open(PHOTO_CACHE_NAME);
  const meta = await readPhotoMeta(cache);
  const cached = await cache.match(request);
  const savedAt = meta[request.url];
  if (cached && typeof savedAt === 'number' && Date.now() - savedAt < MAX_PHOTO_AGE_MS) return cached;
  try {
    const response = await fetch(request);
    if (response.ok || response.type === 'opaque') {
      const store = cache.put(request, response.clone()).then(() => {
        meta[request.url] = Date.now();
        return prunePhotos(cache);
      }).catch((err) => console.error('[SW] снимок не сохранён', err));
      if (event && typeof event.waitUntil === 'function') event.waitUntil(store);
    }
    return response;
  } catch (err) {
    if (cached) return cached;
    throw err;
  }
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME
            && key !== `${TILE_CACHE_PREFIX}${TILE_CACHE_VERSION}`
            && key !== API_CACHE_NAME
            // Сохранённая карта переживает обновление service worker'а:
            // без этой строки первая же выкатка стирала бы её молча.
            && key !== PACK_CACHE_NAME
            // То же для планов, сохранённых человеком для поля (#2225).
            && key !== SAVED_TRIPS_CACHE_NAME
            // Файлы прекэша: SOS и «Связи нет» без них не поднимаются.
            && key !== SHELL_CACHE_NAME
            // Снимки открытых карточек: у них свой лимит, выкатка их не стирает.
            && key !== PHOTO_CACHE_NAME
            && key !== SITE_IMAGE_CACHE_NAME)
          .map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

// ─── Какие страницы сохраняются для поля ─────────────────────────────────────
//
// Жалоба владельца 08.11: «PWA не работает при плохой связи». Причина была не в
// таймаутах, а в адресах. Шаблоны ниже писались, когда карточки жили по uuid
// (`/places/<hex>`, `/tours/<hex>`), а сайт с тех пор перешёл на слаги:
// `/places/kurilskoe-ozero`, `/catalog/tours/lagexp-…`. Перепись sitemap
// 08.11: из 385 карточек мест шаблон узнавал 3, из 75 карточек туров — ни
// одной, карточки маршрутов (373) своей ветки не имели вовсе. Неузнанная
// страница уходила в общую ветку, а та сохраняет только главную. Итог:
// открытая дома карточка в память телефона не попадала, и на слабой связи
// показать было нечего — ждали сеть, которой нет.
//
// Поэтому шаблон — ФОРМА адреса (один сегмент после раздела), а не алфавит
// идентификатора: слаг, номер и uuid узнаются одинаково. Вложенные адреса
// (`/places/<id>/review`, `/catalog/tours/<id>/request`) — формы и
// служебные экраны, их не сохраняем.

/** Карточка тура: /catalog/tours/<id|слаг>; короткая /tours/<слаг> — редирект туда же. */
function isTourPage(url) {
  return /^\/(catalog\/)?tours\/[^/]+$/.test(new URL(url).pathname);
}

/** Карточка места: /places/<слаг|id>. */
function isPlacePage(url) {
  return /^\/places\/[^/]+$/.test(new URL(url).pathname);
}

/** Карточка маршрута: /routes/<слаг|id> и её зона /routes/<слаг>/<зона>. */
function isRoutePage(url) {
  return /^\/routes\/[^/]+(\/[^/]+)?$/.test(new URL(url).pathname);
}

/** Данные карточки места, которые клиент дозапрашивает: /api/places/<слаг|id>. */
function isPlaceApiRequest(url) {
  return /^\/api\/places\/[^/]+$/.test(new URL(url).pathname);
}

// План поездки /trip/[token] и его данные (C-6): план смотрят дома по Wi-Fi,
// а идут по нему там, где связи нет. Токен — uuid, 36 символов.
function isTripPage(url) {
  return /^\/trip\/[a-f0-9-]{36}$/i.test(new URL(url).pathname);
}

function isTripApiRequest(url) {
  return /^\/api\/trips\/share\/[a-f0-9-]{36}(\/gpx)?$/i.test(new URL(url).pathname);
}

// ─── Разделы и статьи, открытые при связи (28.12) ────────────────────────────
//
// Слово владельца: «pwa должно работать без сети». Перепись того дня: каталог,
// места, маршруты, сводка, погода, рыба, статьи без сети показывали «Связи
// нет», даже если человек открывал их час назад, — сохранялись одни карточки.
//
// Список, а не «всё подряд»: личные страницы (/profile, /hub, /planner) и
// страницы с ключом в адресе (/request-status, /partner-consent) в память
// телефона не кладутся никогда. Новая страница верхнего уровня обязана
// попасть сюда или в список отказов с причиной —
// tests/unit/sw-public-pages.test.ts.

/** Разделы: сама страница и её карточки на один уровень ниже. */
const PUBLIC_SECTIONS = [
  '/accommodations', '/articles', '/car-rental', '/collections', '/fish',
  '/guides', '/help', '/letopis', '/operators', '/park', '/plans', '/transfers',
  '/weather',
];
/** Вложенное, что карточкой не является: формы. */
const PUBLIC_SECTION_FORMS = ['join'];

/** Отдельные страницы: только этот адрес. */
const PUBLIC_PAGES = [
  '/about', '/calendar', '/catalog', '/contact', '/eco', '/events', '/faq',
  '/flights', '/for-operators', '/gear', '/kuzmich', '/legal/offer',
  '/legal/privacy', '/legal/terms', '/o-kuzmiche', '/partners', '/places',
  '/prepare', '/prilozheniya', '/register', '/routes', '/safety',
  '/safety/communication', '/safety/incidents', '/svodka', '/trending',
  // Статьи и посадочные на верхнем уровне.
  '/avachinskij-pereval-i-verblyud', '/bronirovanie-turov-kamchatka',
  '/chto-posmotret-na-kamchatke', '/chto-privezti-s-kamchatki',
  '/chto-vzyat-s-soboj-na-kamchatku', '/dolina-gejzerov-ekskursiya',
  '/gde-ostanovitsya-na-kamchatke', '/gonka-beringiya',
  '/gornolyzhnye-bazy-kamchatki', '/halaktyrskij-plyazh-ekskursiya',
  '/heli-ski-kamchatka', '/kak-dobratsya-na-kamchatku', '/kamchatka-s-detmi',
  '/kamchatka-samostoyatelno', '/kamchatka-v-aprele', '/kamchatka-v-avguste',
  '/kamchatka-v-dekabre', '/kamchatka-v-fevrale', '/kamchatka-v-iyule',
  '/kamchatka-v-mae', '/kamchatka-v-marte', '/kamchatka-v-noyabre',
  '/kamchatka-v-oktyabre', '/kamchatka-v-yanvare', '/kamchatka-za-3-dnya-zimoy',
  '/kamchatskaya-kukhnya-gde-poest', '/klyuchevskaya-sopka-izverzhenie',
  '/kogda-ehat-na-kamchatku', '/komandorskie-ostrova-kak-popast',
  '/kurilskoe-ozero-tury', '/malkinskie-istochniki-kak-dobratsya',
  '/medvedi-kamchatki', '/morskie-progulki-kamchatka',
  '/mozhno-li-kupatsya-na-kamchatke', '/nalychevo-kak-dobratsya',
  '/nepogoda-otmenili-vertolet', '/novyj-god-na-kamchatke',
  '/petropavlovsk-za-den', '/pogoda-na-kamchatke-po-mesyacam',
  '/propusk-ustoj-m-vilyuchinskij-pereval', '/putevka-na-rybalku-gosuslugi41',
  '/raznica-vo-vremeni-kamchatka-moskva', '/razreshenie-na-poseshchenie',
  '/rybalka-na-kamchatke-tury', '/serfing-na-kamchatke',
  '/severnoe-siyanie-na-kamchatke', '/skolko-dnej-nuzhno-na-kamchatku',
  '/skolko-stoit-poezdka-na-kamchatku', '/snegohodnye-tury-kamchatka',
  '/sobachi-upryazhki-kamchatka', '/splav-na-kamchatke',
  '/stoit-li-ekhat-na-kamchatku', '/svyaz-i-internet-na-kamchatke',
  '/tolbachik-samostoyatelno', '/tolbachik-tur', '/transfer-aeroport-elizovo',
  '/tury-medvedi-kamchatka', '/vachkazhets-kak-dobratsya',
  '/vertoletnye-ekskursii-kamchatka', '/vilyuchinskij-vodopad',
  '/voshozhdenie-na-avachinskij-vulkan', '/voshozhdenie-na-vulkan-gorelyj',
  '/voshozhdeniya-na-vulkany-kamchatki', '/vulkan-mutnovskij-tury',
  '/vulkany-kamchatki-yunesko', '/zelenovskie-ozerki',
];

/**
 * Адрес с параметрами не сохраняется: каждый выбор фильтра занял бы место в
 * MAX_PUBLIC_PAGES и вытеснил открытые человеком разделы.
 */
function isPublicPage(url) {
  const { pathname: path, search } = new URL(url);
  if (search) return false;
  if (PUBLIC_PAGES.includes(path)) return true;
  return PUBLIC_SECTIONS.some((section) => {
    if (path === section) return true;
    if (!path.startsWith(section + '/')) return false;
    const rest = path.slice(section.length + 1);
    return rest.length > 0 && !rest.includes('/') && !PUBLIC_SECTION_FORMS.includes(rest);
  });
}

/**
 * Уборщик рода страницы — он же ответ «эту страницу сохраняем»: null — не
 * сохраняем. Один на переход документом и на переход внутри приложения.
 */
function savedPageEviction(url) {
  if (isPlacePage(url)) return evictOldPlacePages;
  if (isTourPage(url)) return evictOldTourPages;
  if (isRoutePage(url)) return evictOldRoutePages;
  if (isTripPage(url)) return evictOldTripPages;
  if (isPublicPage(url)) return evictOldPublicPages;
  return null;
}

// Проверка: статический ассет Next.js
function isStaticAsset(url) {
  const pathname = new URL(url).pathname;
  return pathname.startsWith('/_next/static/') ||
         pathname.startsWith('/icons/') ||
         pathname.endsWith('.css') ||
         pathname.endsWith('.js') ||
         // Воркер MapLibre и его общий модуль лежат в /vendor/ как .mjs
         // (02.09). Без этой строки они шли в общую ветку network-first и в
         // офлайне карта поднималась без воркера — то есть не поднималась.
         pathname.endsWith('.mjs') ||
         pathname.endsWith('.woff2') ||
         pathname.endsWith('.woff');
}

/**
 * LRU-эвикция СТАТИКИ — единственная ветка кэша, которая росла без потолка.
 *
 * У карточек мест, туров и планов потолок есть с самого начала. У
 * `/_next/static/**` его не было вовсе, и вот почему это копится: имя чанка
 * содержит хеш сборки, после каждого деплоя страница тянет НОВЫЕ файлы, а
 * старые остаются в кэше навсегда. Единственная уборка — смена `CACHE_NAME`,
 * а она делается рукой: 22 раза за всю историю, последняя 02.09. Деплой идёт
 * на каждый пуш в `main` — с той уборки их прошло 1301 (замер 13.09).
 *
 * Потолок взят ЗАМЕРОМ, а не на глаз: `npm run build` на 13.09 даёт 1179
 * файлов `.js`/`.css` — это ВСЯ сборка целиком, включая страницы, которые
 * полевой телефон не открывает никогда. Значит кэш, где файлов больше, чем в
 * полной сборке, заведомо держит чанки прошлых деплоев. Полторы тысячи —
 * тот же замер с запасом на рост репозитория.
 *
 * Что удаляется первым: `cache.keys()` отдаёт записи в порядке ВСТАВКИ, а
 * вставлялись они по мере запроса — то есть первыми уходят чанки самых старых
 * сборок. Ровно те, что уже никому не нужны.
 *
 * Чего эвикция НЕ делает: не трогает критичный прекэш (`/safety/*.js`,
 * Leaflet, иконка — они не под `/_next/static/`), офлайн-страницы и тайлы.
 * СОС от уборки не зависит.
 */
const MAX_STATIC_ASSETS = 1500;

async function evictOldStaticAssets(cache) {
  const keys = await cache.keys();
  const staticKeys = keys.filter((req) => req.url.includes('/_next/static/'));
  if (staticKeys.length > MAX_STATIC_ASSETS) {
    const toDelete = staticKeys.slice(0, staticKeys.length - MAX_STATIC_ASSETS);
    await Promise.all(toDelete.map((key) => cache.delete(key)));
  }
}

// LRU-эвикция: удаляем старые карточки мест, оставляем MAX_PLACE_PAGES
async function evictOldPlacePages(cache) {
  const keys = await cache.keys();
  const placeKeys = keys.filter((req) => isPlacePage(req.url));
  if (placeKeys.length > MAX_PLACE_PAGES) {
    const toDelete = placeKeys.slice(0, placeKeys.length - MAX_PLACE_PAGES);
    await Promise.all(toDelete.map((key) => cache.delete(key)));
  }
}

// LRU-эвикция: удаляем старые туры, оставляем MAX_TOUR_PAGES
async function evictOldTourPages(cache) {
  const keys = await cache.keys();
  const tourKeys = keys.filter((req) => isTourPage(req.url));
  if (tourKeys.length > MAX_TOUR_PAGES) {
    const toDelete = tourKeys.slice(0, tourKeys.length - MAX_TOUR_PAGES);
    await Promise.all(toDelete.map((key) => cache.delete(key)));
  }
}

// LRU-эвикция: старые карточки маршрутов, оставляем MAX_ROUTE_PAGES
async function evictOldRoutePages(cache) {
  const keys = await cache.keys();
  const routeKeys = keys.filter((req) => isRoutePage(req.url));
  if (routeKeys.length > MAX_ROUTE_PAGES) {
    const toDelete = routeKeys.slice(0, routeKeys.length - MAX_ROUTE_PAGES);
    await Promise.all(toDelete.map((key) => cache.delete(key)));
  }
}

// LRU-эвикция: разделы и статьи. Страницы прекэша (вкладки) не трогаем.
async function evictOldPublicPages(cache) {
  const keys = await cache.keys();
  const publicKeys = keys.filter((req) => isPublicPage(req.url) && !isShellPage(req.url));
  if (publicKeys.length > MAX_PUBLIC_PAGES) {
    const toDelete = publicKeys.slice(0, publicKeys.length - MAX_PUBLIC_PAGES);
    await Promise.all(toDelete.map((key) => cache.delete(key)));
  }
}

// LRU-эвикция: старые планы поездок, оставляем MAX_TRIP_PAGES
async function evictOldTripPages(cache) {
  const keys = await cache.keys();
  const tripKeys = keys.filter((req) => isTripPage(req.url));
  if (tripKeys.length > MAX_TRIP_PAGES) {
    const toDelete = tripKeys.slice(0, tripKeys.length - MAX_TRIP_PAGES);
    await Promise.all(toDelete.map((key) => cache.delete(key)));
  }
}

// ─── Tile cache handler ────────────────────────────────────────────────────

async function handleTileRequest(request) {
  const cacheName = `${TILE_CACHE_PREFIX}${TILE_CACHE_VERSION}`;
  const cache = await caches.open(cacheName);

  // Cache-first: сначала кэш
  const cached = await cache.match(request);
  if (cached) return cached;

  // Онлайн — загружаем и сохраняем в кэш ДЛЯ ТЕКУЩЕГО ПРОСМОТРА (не bulk-
  // закачка — обычное использование, которое политика OSM разрешает).
  try {
    const response = await fetch(request);
    if (response.ok) {
      const clone = response.clone();
      // Сохраняем в кэш (неблокирующая запись)
      cache.put(request, clone);
    }
    return response;
  } catch {
    // Тайла нет — так и отвечаем, ошибкой (01.01.2027). До этого дня здесь
    // отдавался прозрачный PNG: карта считала тайл пришедшим и на пустом
    // месте молчала, что подложки нет (§4.0).
    return Response.error();
  }
}

// ─── Свои пакеты карты ─────────────────────────────────────────────────────

/**
 * Отдать файл пакета: из кэша, если он сохранён, иначе из сети.
 *
 * Читатель PMTiles просит куски файла заголовком Range, а в кэше лежит файл
 * целиком (Cache Storage не хранит частичные ответы). Кусок режется из
 * сохранённого Blob — нарезка ленивая, файл в память целиком не читается.
 * ETag сохранённого файла едет в каждый кусок: читатель сверяет его между
 * запросами и на расхождении бросает архив.
 *
 * Не сохранено и сети нет — отказ сети, как и без service worker'а. Разметку
 * /offline сюда не подсовываем никогда: читатель ждёт байты, а не HTML.
 */
async function servePack(request) {
  let hit;
  try {
    const cache = await caches.open(PACK_CACHE_NAME);
    hit = await matchPack(cache, request.url);
  } catch (err) {
    hit = undefined;
  }
  if (!hit) return fetch(request);

  const range = request.headers.get('Range');
  if (!range) return hit;
  const m = /^bytes=(\d+)-(\d*)$/.exec(range.trim());
  const blob = await hit.blob();
  const size = blob.size;
  if (!m) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  const start = Number(m[1]);
  const end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  if (start >= size || end < start) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  }
  const headers = new Headers({
    'Content-Type': hit.headers.get('Content-Type') || 'application/octet-stream',
    'Content-Length': String(end - start + 1),
    'Content-Range': `bytes ${start}-${end}/${size}`,
    'Accept-Ranges': 'bytes',
  });
  const etag = hit.headers.get('ETag');
  if (etag) headers.set('ETag', etag);
  return new Response(blob.slice(start, end + 1), { status: 206, statusText: 'Partial Content', headers });
}

// ─── postMessage: управление tile cache ───────────────────────────────────

self.addEventListener('message', (event) => {
  if (!event.data) return;

  // Отправитель должен быть нашей же страницей.
  //
  // js/missing-origin-check, 23.08.2026. По спецификации service worker
  // управляет только клиентами своего origin, так что проверка здесь —
  // не столько заслон, сколько ЗАПИСАННЫЙ инвариант: обработчик пишет в
  // кэш тайлов и удаляет из него, и молчаливое допущение «сюда чужой не
  // достучится» лучше держать проверяемым. `event.origin` бывает пустым
  // (не все браузеры его заполняют для Client.postMessage) — пустое не
  // считаем чужим, иначе сломаем офлайн-карту там, где всё в порядке.
  if (event.origin && event.origin !== self.location.origin) return;

  // Массовая закачка региона/коридора маршрута по списку адресов — ОТКЛЮЧЕНА
  // (владелец 28.08, M0-безопасность). Публичная политика OSM запрещает
  // bulk download с tile.openstreetmap.org — а именно им был каждый вызов
  // этого типа (regionId — «сохранить регион офлайн», «скачать для похода»,
  // «сохранить полевой пакет»). Честный отказ, а не тихая пустота или
  // отчёт «готово» без единого скачанного тайла: клиент (useOfflineRegion,
  // route/[id] и planning) слушает TILES_UNAVAILABLE и показывает причину
  // словами. Вернётся, когда появится собственный источник (PMTiles).
  if (event.data.type === 'CACHE_TILES') {
    const { regionId } = event.data;
    if (event.source) {
      event.source.postMessage({
        type: 'TILES_UNAVAILABLE',
        regionId,
        reason: 'Массовая закачка карты временно недоступна — источник тайлов меняется.',
      });
    }
    return;
  }

  // Удаление тайлов ПО СПИСКУ АДРЕСОВ.
  //
  // Раньше здесь стоял обработчик CLEAR_REGION_TILES, который не удалял
  // ничего: он отвечал «готово», и человек видел подтверждение, а 6-22 МБ
  // тайлов оставались навсегда. Оправдание было в комментарии — «удалить
  // конкретный регион нельзя без маппинга». Маппинг не нужен: адреса тайлов
  // вычислимы из bbox региона и из трека полевого пакета, обе функции
  // детерминированы. Считает их клиент (lib/offline/tile-ownership.ts) —
  // он же знает, какие адреса держит кто-то ещё, — а сюда приходит готовый
  // список к удалению.
  // Обновить прекэш под новую сборку (10.11): страница шлёт адрес своего
  // webpack-рантайма как метку сборки. Ответ — чтобы страница могла сказать
  // словами, готов ли офлайн.
  if (event.data.type === 'REFRESH_SHELL') {
    const work = refreshShell(event.data.build).then((status) => {
      if (event.source) event.source.postMessage({ type: 'SHELL_REFRESHED', status });
    }, (err) => {
      if (event.source) event.source.postMessage({ type: 'SHELL_REFRESHED', status: 'failed', error: String(err) });
    });
    if (typeof event.waitUntil === 'function') event.waitUntil(work);
    return;
  }

  // Страница спрашивает, из памяти ли её отдали и когда сохранили (28.12).
  if (event.data.type === 'PAGE_COPY_ASK') {
    const id = event.source && event.source.id;
    const copy = id ? servedCopies.get(id) : undefined;
    if (event.ports && event.ports[0]) {
      event.ports[0].postMessage(copy ? { copy: true, savedAt: copy.savedAt } : { copy: false });
    }
    return;
  }

  // Первый визит на сайт: страницы, открытые до воркера, — в память.
  if (event.data.type === 'WARM_PAGES') {
    const work = warmOpenedPages(event.data.pages, event.data.assets);
    if (typeof event.waitUntil === 'function') event.waitUntil(work);
    return;
  }

  // Первая сессия /m: положить текущий экран-оболочку, /m/offline, /m/sos и /emergency.
  if (event.data.type === 'WARM_MINI_SHELL') {
    const work = warmMiniFirstSession(event.data.path);
    if (typeof event.waitUntil === 'function') event.waitUntil(work);
    return;
  }

  if (event.data.type === 'CLEAR_TILES') {
    const urls = Array.isArray(event.data.urls) ? event.data.urls : [];
    deleteTiles(urls, event.data.reason, event.source);
    return;
  }
});

/**
 * Удаляет перечисленные тайлы и докладывает, сколько РЕАЛЬНО удалено.
 *
 * Число берётся из ответов Cache Storage, а не из длины списка: адрес мог
 * никогда не кэшироваться, и выдавать намерение за результат нельзя — на
 * этом обработчик и погорел в прошлый раз.
 */
async function deleteTiles(urls, reason, client) {
  const cacheName = `${TILE_CACHE_PREFIX}${TILE_CACHE_VERSION}`;
  let deleted = 0;
  let failed = 0;
  try {
    const cache = await caches.open(cacheName);
    for (const url of urls) {
      try {
        if (await cache.delete(url)) deleted++;
      } catch (err) {
        failed++;
      }
    }
  } catch (err) {
    // Кэш не открылся — сказать об этом честно, а не отчитаться нулём удалений
    // как об успехе.
    if (client) {
      client.postMessage({ type: 'TILES_CLEARED', reason, ok: false, deleted: 0, requested: urls.length, error: String(err) });
    }
    return;
  }
  if (client) {
    client.postMessage({ type: 'TILES_CLEARED', reason, ok: true, deleted, failed, requested: urls.length });
  }
}

// cacheTilesForRegion (массовая закачка списка тайлов) удалена вместе с
// CACHE_TILES-обработчиком выше — не вызывается больше ниоткуда.

// ─── Whitelist: страницы которые умеют работать офлайн (IndexedDB / клиентское состояние) ───
// Пути, которым офлайн отдаётся КЭШ, а не страница «нет соединения».
//
// Список решает две вещи разом: как отвечать без сети и обновлять ли кэш при
// удачном онлайн-заходе. `/field-check` в нём не значился — форма открывалась
// без сети только тем, что общая ветка тоже смотрит в кэш, а свежую копию не
// получала НИКОГДА: в кэше навсегда оставалась версия с момента установки
// service worker. Для экрана, который правят каждый день, это значит, что в
// поле уходит вчерашняя форма.
const OFFLINE_CAPABLE_ROUTES = [
  '/', '/map', '/offline', '/offline/manage', '/planning', '/ai-assistant',
  '/field-check',
];

function isOfflineCapable(pathname) {
  return OFFLINE_CAPABLE_ROUTES.some(route =>
    pathname === route || pathname.startsWith(route + '/')
  );
}

// ─── Плохая связь ≠ офлайна ───────────────────────────────────────────────────
//
// Полевой прогон 04.08 (EDGE, «одна палка»): работала только главная, любой
// переход выглядел как «ничего не происходит». Причина не в офлайн-логике —
// она как раз в порядке. При обрыве сети fetch ОТКЛОНЯЕТСЯ, и весь код ниже
// ловит это в .catch и отдаёт кэш. При живой, но издыхающей сети fetch не
// отклоняется — он ВИСИТ десятки секунд, .catch не срабатывает никогда, и
// туристу нечего показать. Худший из двух миров: офлайн отработан честно, а
// «почти офлайн» — нет, хотя в горах это и есть обычное состояние связи.
//
// Лечение: гонка с таймером. Кэш есть — отдаём его, не дожидаясь сети. Кэша
// нет — ПРОДОЛЖАЕМ ждать: обрывать медленную, но живую загрузку нечем заменить,
// и белый экран вместо страницы через 4 секунды был бы враньём наоборот.

/** Документ: кэш побеждает висящую сеть. */
const NAV_TIMEOUT_MS = 4000;
/** RSC-пейлоад клиентского перехода: даём сети больше, но не бесконечность. */
const RSC_TIMEOUT_MS = 8000;
/**
 * Экран SOS ждёт сеть меньше всех (28.12): он готовый, без данных дня, и копия
 * обновляется с каждой сборкой. Четыре секунды пустого экрана здесь — цена, за
 * которую ничего не купишь.
 */
const SOS_TIMEOUT_MS = 1500;
const SOS_PATHS = ['/sos', '/emergency', '/sos/relay'];

function copyTimeout(pathname) {
  return SOS_PATHS.includes(pathname) ? SOS_TIMEOUT_MS : NAV_TIMEOUT_MS;
}

/** Пауза перед повтором оборвавшегося перехода. */
const RETRY_DELAY_MS = 600;

/**
 * Устройство говорит, что сеть есть. Это не «интернет работает»: true бывает и
 * при мёртвом VPN. Не сказало ничего — не «есть»: повторять тогда нечего.
 */
function deviceOnline() {
  return Boolean(self.navigator && self.navigator.onLine === true);
}

// ─── Страница из памяти называет своё время (28.12) ───────────────────────────
//
// Копия каталога, сводки или погоды без даты выдаёт вчерашнее за сегодняшнее —
// особенно когда сеть есть, но не ответила: полосы «Офлайн» тогда нет вовсе.
// Воркер помнит, какому окну отдал копию и когда она сохранена, а страница
// спрашивает его об этом (components/PWA/OfflineBanner).
const MAX_SERVED_COPIES = 50;
const servedCopies = new Map();

function rememberCopy(event, response) {
  const id = event && event.resultingClientId;
  if (!id) return;
  servedCopies.set(id, { savedAt: response.headers.get('Date') });
  if (servedCopies.size > MAX_SERVED_COPIES) servedCopies.delete(servedCopies.keys().next().value);
}

function cacheIfOk(request, response, afterCache) {
  if (!response || !response.ok) return;
  const clone = response.clone();
  const forAssets = isHtml(response) ? response.clone() : null;
  caches.open(CACHE_NAME).then(async (cache) => {
    // Сначала файлы, потом документ (10.11): сохранённая страница должна
    // подниматься офлайн целиком. Браузер уже тянет большую часть файлов сам,
    // здесь дотягиваются ленивые — карта, просмотр фото, — которые он
    // попросит только по нажатию, когда сети уже не будет.
    if (forAssets) {
      const target = isShellPage(request.url) ? await caches.open(SHELL_CACHE_NAME) : cache;
      await cachePageAssets(target, await forAssets.text(), 0);
      if (target === cache) await evictOldStaticAssets(cache);
    }
    await cache.put(request, clone);
    if (afterCache) await afterCache(cache);
  }).catch(() => {});
}

/**
 * Навигация с таймаутом. По таймауту отдаём кэш, если он есть; иначе ждём сеть
 * дальше. `shouldCache` — сохранять ли удачный ответ (у разных веток свои
 * правила: whitelist кэширует всё, общая ветка — только главную и /tours).
 * Отказ без копии страницы — sosInstead (сети нет) или notLoadedDocument (сеть есть), всегда Response.
 */
/**
 * Адреса, чей RSC-переход только что сдался по таймауту, а копия документа
 * есть (08.11). Роутер Next следом просит тот же адрес документом — и ждать
 * сеть второй раз незачем: она висела секунду назад. Такой документ отдаётся
 * из копии сразу, сеть идёт следом и обновляет копию. Память живёт, пока жив
 * воркер; забыл — переход просто подождёт NAV_TIMEOUT_MS, как обычно.
 */
const STALLED_TTL_MS = 20000;
const stalledPaths = new Map();

function markStalled(pathname) {
  stalledPaths.set(pathname, Date.now());
}

function recentlyStalled(pathname) {
  const at = stalledPaths.get(pathname);
  if (at === undefined) return false;
  stalledPaths.delete(pathname);
  return Date.now() - at < STALLED_TTL_MS;
}

function navigateWithTimeout(event, shouldCache, afterCache) {
  const { request } = event;
  const { pathname, search } = new URL(request.url);
  const isDocument = request.mode === 'navigate' || request.destination === 'document';
  // Каждый сдвиг карты — новый адрес: отдельная копия на каждый забила бы память.
  const keep = shouldCache && !(pathname === '/map' && search);
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => { if (!settled) { settled = true; resolve(value); } };
    const giveCopy = (cached) => {
      if (!cached || settled) return;
      if (isDocument) rememberCopy(event, cached);
      done(cached);
    };
    const fromNetwork = (response) => {
      if (keep) cacheIfOk(request, response, afterCache);
      done(response);
    };

    if (recentlyStalled(pathname)) {
      cachedCopy(request).then(giveCopy).catch(() => {});
    }

    fetch(request).then(fromNetwork).catch(async () => {
      const cached = await cachedCopy(request).catch(() => undefined);
      if (cached) { giveCopy(cached); return; }
      if (!isDocument || !deviceOnline()) { done(await (isDocument ? sosInstead(request) : offlineDocument())); return; }
      // Сеть на устройстве есть, а запрос оборвался (28.12, снимок владельца:
      // «Связи нет» при 4G). Один повтор; не вышел и он — «Страница не
      // загрузилась», а не «Связи нет».
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
      try {
        fromNetwork(await fetch(request));
      } catch {
        done(await (deviceOnline() ? notLoadedDocument() : sosInstead(request)));
      }
    });

    setTimeout(() => {
      if (settled) return;
      cachedCopy(request).then(giveCopy).catch(() => {});
    }, copyTimeout(pathname));
  });
}

/**
 * Копия страницы, открытой переходом ВНУТРИ приложения (28.12). Роутер Next
 * просит не документ, а данные для него (RSC), и до этого дня такая страница в
 * память не попадала: открыл тур из каталога при связи — без сети его нет.
 * Документ докладывается в фоновой очереди, после ответа роутеру; свежую копию
 * (моложе WARM_FRESH_MS) не перекачиваем, в режиме экономии трафика — тоже.
 */
const WARM_FRESH_MS = 60 * 60 * 1000;
const warming = new Set();

async function warmDocument(url) {
  const evict = savedPageEviction(url);
  if (!evict || warming.has(url)) return;
  const connection = self.navigator && self.navigator.connection;
  if (connection && connection.saveData) return;
  warming.add(url);
  try {
    const cache = await caches.open(CACHE_NAME);
    const prev = await cache.match(url);
    const savedAt = prev ? Date.parse(prev.headers.get('Date') || '') : NaN;
    if (Date.now() - savedAt < WARM_FRESH_MS) return;
    const got = await inBackgroundSlot(async () => {
      const res = await backgroundFetch(url);
      // Ответ с переадресацией браузер не примет на переход — не кладём.
      if (!res || !res.ok || res.redirected || !isHtml(res)) return null;
      return { res, html: await res.clone().text() };
    });
    if (!got) return;
    const target = isShellPage(url) ? await caches.open(SHELL_CACHE_NAME) : cache;
    await cachePageAssets(target, got.html, 0);
    if (target === cache) await evictOldStaticAssets(cache);
    await cache.put(url, got.res);
    await evict(cache);
  } finally {
    warming.delete(url);
  }
}

/**
 * Страницы первого визита (#5121). Пока воркер ставится (15–30 с), открытое
 * человеком идёт мимо памяти; страница называет его сама
 * (lib/offline/first-visit.ts). Делается сообщением, а не в activate: пока
 * activate не кончился, переходы стоят в очереди, и закачка на слабой связи
 * держала бы экран. Что сохранять, решает savedPageEviction, а не сообщение.
 */
const MAX_WARM_PAGES = 10;
const MAX_WARM_ASSETS = 40;

/** Адрес без рекламных меток: из поиска приходят с ними, а ищут страницу без них. */
const AD_TAG_RE = /^(?:utm_.+|ysclid|yclid|gclid|fbclid|_openstat)$/;

function withoutAdTags(href) {
  const url = new URL(href, self.location.origin);
  url.hash = '';
  const tags = [...url.searchParams.keys()].filter((name) => AD_TAG_RE.test(name));
  if (tags.length === 0) return url.href;
  for (const name of tags) url.searchParams.delete(name);
  return url.href;
}

/** Свои адреса из сообщения; битый или чужой пропускается (URL.canParse нет в старых Chrome). */
function ownUrls(list, limit) {
  const own = [];
  for (const raw of Array.isArray(list) ? list : []) {
    try {
      const url = new URL(raw, self.location.origin);
      if (url.origin === self.location.origin) own.push(url);
    } catch { /* не адрес — сохранять нечего */ }
  }
  return own.slice(0, limit);
}

async function warmOpenedPages(pages, assets) {
  const connection = self.navigator && self.navigator.connection;
  if (connection && connection.saveData) return;
  const saved = [...new Set(ownUrls(pages, MAX_WARM_PAGES).map((u) => withoutAdTags(u.href)))].filter((u) => savedPageEviction(u));
  if (saved.length === 0) return;
  // Сбой одной страницы не отменяет остальные.
  const report = (err) => console.error('[SW] страница первого визита не сохранена', err);
  for (const page of saved) await warmDocument(page).catch(report);
  await Promise.all(ownUrls(assets, MAX_WARM_ASSETS).map((url) => inBackgroundSlot(() => warmAsset(url)).catch(report)));
}

/** Снимок или данные карточки: браузер их уже показал, и чаще всего они придут из его же памяти. */
async function warmAsset(url) {
  // no-cors: снимок переадресуется на хранилище, как у обычного <img>.
  const request = new Request(url.href, { mode: 'no-cors' });
  const writes = [];
  const event = { waitUntil: (work) => writes.push(work) };
  if (url.pathname.startsWith('/api/images/')) await handlePhoto(request, event);
  else if (url.pathname.startsWith('/images/')) await handleSiteImage(request, event);
  else if (isPlaceApiRequest(url.href) || isTripApiRequest(url.href)) {
    const response = await fetch(url.href);
    if (response.ok) writes.push(caches.open(API_CACHE_NAME).then((cache) => cache.put(url.href, response)));
  }
  await Promise.all(writes);
}

/**
 * Данные карточки (API) — тот же контракт, что у документа: сеть первой,
 * копия — при отказе сети и по таймауту, без копии сеть ждут дальше. До 08.11
 * здесь был голый fetch: при висящей сети копия, ради которой ветка и
 * заведена, не отдавалась никогда. Копия ищется во всех кэшах — GPX плана,
 * сохранённого для поля, лежит в SAVED_TRIPS_CACHE_NAME (#2225).
 */
function apiWithTimeout(request, offlineError) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => { if (!settled) { settled = true; resolve(value); } };
    const copy = () => caches.match(request).catch(() => undefined);

    fetch(request).then((response) => {
      if (response && response.ok) {
        const clone = response.clone();
        caches.open(API_CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
      }
      done(response);
    }).catch(() => {
      copy().then((cached) => done(cached || new Response(
        JSON.stringify({ success: false, error: offlineError }),
        { status: 503, headers: { 'Content-Type': 'application/json' } },
      )));
    });

    setTimeout(() => {
      if (settled) return;
      copy().then((cached) => { if (cached) done(cached); });
    }, NAV_TIMEOUT_MS);
  });
}

// ─── Fetch: cache-first для статики и туров, network-first для остального ──

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Пропускаем не-GET запросы
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Чужие хосты не перехватываем — кроме тайлов OSM, у которых своя ветка
  // ниже. Иначе они проваливались в общую ветку navigateWithTimeout, а та
  // на отказ сети отдаёт РАЗМЕТКУ страницы /offline. Читатель PMTiles
  // (Range-GET к s3.twcstorage.ru) получал бы HTML вместо 206, MapLibre для
  // горизонталей — HTML вместо GeoJSON. Cache API к тому же не хранит
  // частичные ответы (cache.put на 206 отказывает), так что кэшировать
  // здесь всё равно нечего. Офлайн-пакет карты — отдельный слой, не этот.
  // Файл своего пакета карты: сохранённый — из кэша (с нарезкой Range для
  // читателя PMTiles), несохранённый — из сети как есть. Закачка и замер веса
  // идут с cache: 'no-store' — им нужна сеть, а не прежняя копия.
  if (isPackRequest(url)) {
    if (request.cache === 'no-store') return;
    event.respondWith(servePack(request));
    return;
  }

  if (url.origin !== self.location.origin && url.hostname !== TILE_HOST) return;

  // Сравнение туров /catalog/compare (02.01.2027): без сети не уводить на SOS.
  // Сеть первая. Без сети — запасная /compare-offline.html: таблицу она
  // собирает из снимков, сохранённых на устройстве при связи.
  if ((request.mode === 'navigate' || request.destination === 'document') && url.pathname === '/catalog/compare') {
    event.respondWith(compareNavigate(request));
    return;
  }

  // RSC-запрос Next (клиентский переход по <Link>): просят ПЕЙЛОАД, не документ.
  // У него mode !== 'navigate', поэтому ветка навигации ниже его не ловит, и
  // офлайн он доходил до общей ветки, где в ответ отдавалась РАЗМЕТКА страницы
  // /offline. Роутер ждёт пейлоад, получает HTML и виснет навсегда: полевой
  // тест в авиарежиме 30.07 показал бесконечный скелетон сразу на всех трёх
  // офлайн-ссылках, включая /safety/offline из критичного precache.
  //
  // Здесь отказ становится честным и быстрым — HTML вместо пейлоада не
  // подсовываем никогда. Основное лечение не тут, а в разметке: офлайн-пути
  // ходят жёсткой <a> (app/offline/page.tsx, EmergencyAction), и тогда переход
  // идёт документом и отдаётся из кэша. Эта ветка — страховка для остальных
  // страниц, где <Link> законен.
  //
  // Таймаут здесь — половина лечения полевого прогона 04.08. Висящий (не
  // отклонённый) запрос пейлоада — это ровно «нажал и ничего не происходит»:
  // роутер ждёт ответ молча, старый экран остаётся на месте. Отдав 503, мы
  // заставляем роутер деградировать в обычный переход документом, а документ
  // ниже уже умеет отдаться из кэша.
  //
  // Срок отказа зависит от того, есть ли у страницы копия документа (08.11).
  // Есть — сдаёмся за NAV_TIMEOUT_MS: переход документом тут же отдаст копию,
  // и турист на слабой связи видит сохранённую карточку через секунды, а не
  // после восьми секунд немого экрана. Копии нет — ждём сеть дольше: переход
  // документом всё равно упрётся в ту же сеть.
  if (url.searchParams.has('_rsc') || request.headers.get('RSC') === '1') {
    event.respondWith(
      new Promise((resolve) => {
        let settled = false;
        const offline = () => new Response('', { status: 503, statusText: 'Offline' });
        const done = (value) => { if (!settled) { settled = true; resolve(value); } };
        const doc = new URL(url.href);
        doc.searchParams.delete('_rsc');
        // Предзагрузка ссылок на экране — не переход: её страниц не копим.
        const isPrefetch = Boolean(request.headers.get('next-router-prefetch') || request.headers.get('next-router-segment-prefetch'));
        const answered = fetch(request).then((response) => { done(response); return response.ok; }, () => { done(offline()); return false; });
        if (!isPrefetch && typeof event.waitUntil === 'function') {
          event.waitUntil(answered.then((ok) => (ok ? warmDocument(doc.href) : undefined)).catch(() => {}));
        }
        caches.match(doc.href).then((copy) => Boolean(copy), () => false).then((hasCopy) => {
          setTimeout(() => {
            if (settled) return;
            if (hasCopy) markStalled(url.pathname);
            done(offline());
          }, hasCopy ? copyTimeout(url.pathname) : RSC_TIMEOUT_MS);
        });
      })
    );
    return;
  }

  // /api/places/[id] — кэшируем отдельно: это критичные данные для офлайна
  if (isPlaceApiRequest(url.href)) {
    event.respondWith(apiWithTimeout(request, 'Нет подключения. Откройте карточку онлайн заранее.'));
    return;
  }

  // /api/trips/share/[token] (+ /gpx) — данные и GPX плана поездки (C-6):
  // network-first, офлайн — из кэша. Тот же контракт, что у /api/places.
  if (isTripApiRequest(url.href)) {
    event.respondWith(apiWithTimeout(request, 'Нет подключения. Откройте план онлайн заранее.'));
    return;
  }

  // Снимки (/api/images/*) — в свой кэш с лимитом, см. handlePhoto.
  if (isPhotoRequest(request, url)) {
    event.respondWith(handlePhoto(request, event));
    return;
  }

  // Снимки из папки сайта — в свой кэш, см. handleSiteImage.
  if (isSiteImageRequest(request, url)) {
    event.respondWith(handleSiteImage(request, event));
    return;
  }

  // Остальные API — не кэшируем
  if (url.pathname.startsWith('/api/')) return;

  // Тайлы OpenStreetMap — cache-first; нет тайла — ошибка, а не пустая картинка
  if (url.hostname === TILE_HOST) {
    event.respondWith(handleTileRequest(request));
    return;
  }

  // Статические ассеты: cache-first
  if (isStaticAsset(request.url)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then(async (cache) => {
              await cache.put(request, clone);
              await evictOldStaticAssets(cache);
            });
          }
          return response;
        });
      })
    );
    return;
  }

  // Карточки мест /places/[id]: network-first + кэш офлайн + LRU 30 страниц.
  // Критично для Камчатки: турист смотрит карточки дома, идёт без связи. С
  // таймаутом (08.11): на слабой связи копия отдаётся через NAV_TIMEOUT_MS,
  // а не после того, как сеть сдастся сама — она не сдаётся, она висит.
  if (isPlacePage(request.url)) {
    event.respondWith(navigateWithTimeout(event, true, evictOldPlacePages));
    return;
  }

  // Страницы туров: network-first + кэш офлайн + LRU (как /places).
  //
  // Было cache-first (`return cached || fetch`): один раз закэшированная
  // страница тура отдавалась из кэша ВСЕГДА, сеть дёргалась лишь в фоне. После
  // деплоя старый HTML ссылался на чанки старой сборки `/_next/static/<hash>`,
  // Next их удалял → 404 → белый экран и павшая гидратация. Именно это читалось
  // как «PWA плохо работает» и «иконки пропали, нужен хард-рефреш» (07.08).
  // Network-first отдаёт свежее сразу, а офлайн по-прежнему берётся из кэша —
  // тот же контракт, что у карточек мест, и тот же таймаут (08.11).
  if (isTourPage(request.url)) {
    event.respondWith(navigateWithTimeout(event, true, evictOldTourPages));
    return;
  }

  // Карточки маршрутов /routes/[id] (08.11): своей ветки не было, и они шли в
  // общую, которая сохраняет только главную. Маршрут — то, по чему идут без
  // связи (§ offline-first: карта, SOS, маршруты), — в память не попадал.
  if (isRoutePage(request.url)) {
    event.respondWith(navigateWithTimeout(event, true, evictOldRoutePages));
    return;
  }

  // Планы поездок /trip/[token]: network-first + кэш офлайн + LRU (как туры).
  // План смотрят дома, идут по нему без связи — та же полевая логика, что
  // у карточек мест: открыл онлайн один раз — офлайн страница живёт.
  // С таймаутом (#2225): в поле связь чаще висит, чем пропадает, и без него
  // сохранённый план ждал бы сеть минутами. Копия ищется во всех кэшах — и в
  // общем с LRU, и в сохранённых человеком (SAVED_TRIPS_CACHE_NAME).
  if (isTripPage(request.url)) {
    event.respondWith(navigateWithTimeout(event, true, evictOldTripPages));
    return;
  }

  // Разделы и статьи (28.12): открыл при связи — без сети откроется копия.
  if ((request.mode === 'navigate' || request.destination === 'document') && isPublicPage(request.url)) {
    event.respondWith(navigateWithTimeout(event, true, evictOldPublicPages));
    return;
  }

  // Мини-приложение /m (11.12): документ — сеть первой, копия на ходу, экран
  // «Нет связи» /m; без прекэша. Остальной сайт этой ветки не видит.
  if ((request.mode === 'navigate' || request.destination === 'document') && isMiniappPath(url.pathname)) {
    event.respondWith(miniNavigate(event));
    return;
  }

  // Навигация: whitelist страниц которые работают офлайн через IndexedDB
  if (request.mode === 'navigate' || request.destination === 'document') {
    if (isOfflineCapable(url.pathname)) {
      event.respondWith(navigateWithTimeout(event, true));
      return;
    }
    // Не whitelisted — профиль, кабинеты и т.д. → экран SOS (sosInstead)
  }

  // Остальные страницы: network-first с fallback на кэш и таймаутом.
  // Кэшируем только успешные ответы главной и /tours (скобки — фикс
  // приоритета: раньше && / || без скобок кэшировал даже не-ok /tours)
  event.respondWith(
    navigateWithTimeout(event, url.pathname === '/' || url.pathname === '/tours')
  );
});


const COMPARE_FALLBACK_URL = '/compare-offline.html';

async function compareNavigate(request) {
  // Слабая связь чаще висит, чем рвётся: если сеть не ответила за срок и
  // запасная страница уже в памяти, отдаём её, а не ждём обрыва.
  const network = fetch(request);
  const hung = Symbol('hung');
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(hung), NAV_TIMEOUT_MS); });
  try {
    const first = await Promise.race([network, timeout]);
    clearTimeout(timer);
    if (first !== hung) return first;
    const fallback = await caches.match(COMPARE_FALLBACK_URL).catch(() => undefined);
    if (fallback) {
      network.catch(() => undefined);
      return fallback;
    }
    return await network;
  } catch {
    // Запасная страница самодостаточна (свой CSS и скрипт): копия Next без сети
    // зависела бы от чанков своей сборки, а после деплоя их уже нет.
    const fallback = await caches.match(COMPARE_FALLBACK_URL).catch(() => undefined);
    if (fallback) return fallback;
    try {
      const fresh = await fetch(COMPARE_FALLBACK_URL);
      if (fresh && fresh.ok) return fresh;
    } catch { /* запасной страницы нет — ниже честный ответ без SOS */ }
    return new Response('<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Сравнение туров</title><body><p>Нет сети · сравнение откроется, когда появится связь.</p><p><a href="/sos">SOS · 112</a></p></body></html>', {
      status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }
}

/** Пустой кэш — всё равно Response: иначе respondWith падает TypeError. */
function emptyOffline() {
  return new Response('', {
    status: 503,
    statusText: 'Offline',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

function offlineDocument() {
  return caches.match('/offline').then((page) => page || emptyOffline(), () => emptyOffline());
}

/**
 * Сети нет, копии страницы нет — экран SOS (слово владельца 28.12: «без связи
 * должен быть другой экран сос который в pwa», выбран светлый /sos).
 *
 * Переадресация, а не HTML /sos под чужим адресом: Next поднимает страницу по
 * адресу, и под чужим экран сломался бы. Куда человек шёл — во фрагменте,
 * читает его lib/offline/page-behind-sos. Нет копии /sos или шли на сам SOS —
 * прежний экран «Связи нет»: переадресация на себя закрутилась бы.
 */
async function sosInstead(request) {
  const { pathname, search } = new URL(request.url);
  const wholeWindow = request.destination !== 'iframe' && request.destination !== 'frame';
  if (!wholeWindow || SOS_PATHS.includes(pathname)) return offlineDocument();
  const ready = await caches.match('/sos').catch(() => undefined);
  if (!ready) return offlineDocument();
  return Response.redirect(`${self.location.origin}/sos#from=${encodeURIComponent(pathname + search)}`, 302);
}

/** Сеть на устройстве есть, а страница не пришла; экрана нет — «Связи нет». */
function notLoadedDocument() {
  return caches.match('/offline/not-loaded').then((page) => page || offlineDocument(), () => offlineDocument());
}

/**
 * Экран SOS без своей копии — простой экран SOS, а не «Связи нет» (экран в
 * машине, 21.11: «и сос не та страница»). /emergency — HTML без React и без
 * сети, лежит в CRITICAL_URLS; «Связи нет» звонок 112 даёт, но координат и
 * протоколов на нём нет. Прочие страницы, кроме каталога с фильтром, ищут
 * только свою копию.
 */
const SOS_FALLBACK = { '/sos': '/emergency' };

const ADDRESS_READ_BY_PAGE = ['/catalog', '/share', '/map'];

function cachedCopy(request) {
  const { pathname, search } = new URL(request.url);
  // Каталог с фильтром в адресе (28.12): фильтр читает и считает сам телефон,
  // поэтому копия голого /catalog покажет ровно то, что просили. Так же
  // /share: присланный текст читает из адреса сам телефон. И /map (02.01.2027):
  // карта держит в адресе запрос, фильтр и место на карте (#5064).
  const plain = withoutAdTags(request.url);
  const alt = SOS_FALLBACK[pathname] || (search && ADDRESS_READ_BY_PAGE.includes(pathname) ? pathname : undefined)
    // Пришли из поиска с меткой в адресе: страница та же, копия лежит без метки.
    || (plain !== request.url ? plain : undefined);
  return caches.match(request).then((hit) => {
    if (hit || !alt) return hit;
    return caches.match(alt);
  });
}

// ── Web Push ──────────────────────────────────────────────────────────────────

self.addEventListener('push', function(event) {
  if (!event.data) return;
  var payload;
  try { payload = event.data.json(); } catch(e) { payload = { title: 'Ведар', body: event.data.text() }; }

  var title = payload.title || 'Ведар';
  var options = {
    body:     payload.body  || '',
    icon:     payload.icon  || '/icons/icon-192.png',
    badge:    '/icons/icon-192.png',
    data:     { url: payload.url || '/' },
    vibrate:  [200, 100, 200],
    tag:      payload.tag || undefined,
    renotify: !!payload.tag,
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', function(event) {
  event.notification.close();
  var url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(list) {
      var found = list.find(function(c) { return c.url === url; });
      if (found && 'focus' in found) return found.focus();
      return clients.openWindow(url);
    })
  );
});

// ── Background Sync ───────────────────────────────────────────────────────────

function openPendingDB() {
  return new Promise(function(resolve, reject) {
    var req = indexedDB.open('kh-pending-v1', 1);
    req.onupgradeneeded = function(e) {
      var db = e.target.result;
      if (!db.objectStoreNames.contains('pending_sos')) {
        db.createObjectStore('pending_sos', { keyPath: 'id' });
      }
    };
    req.onsuccess = function(e) { resolve(e.target.result); };
    req.onerror = function() { reject(req.error); };
  });
}

async function sendPendingSOS() {
  var db = await openPendingDB();
  var items = await new Promise(function(resolve, reject) {
    var tx = db.transaction('pending_sos', 'readonly');
    var req = tx.objectStore('pending_sos').getAll();
    req.onsuccess = function() { resolve(req.result); };
    req.onerror = function() { reject(req.error); };
  });

  for (var i = 0; i < items.length; i++) {
    var item = items[i];
    try {
      // Чужой SOS (QR-эстафета / офлайн-ретранслятор меша) идёт через
      // /api/mesh/sos-relay: там дедуп по sos_id — несколько попутчиков
      // могли отсканировать один и тот же QR. Свой — в канонический роут.
      // Зеркало requestFor() из lib/offline/pending-queue.ts.
      var url = item.relay ? '/api/mesh/sos-relay' : '/api/safety/sos';
      var body = item.relay
        ? JSON.stringify({
            sos_id: item.relay.sos_id,
            relayed_by: item.relay.relayed_by,
            origin_device: item.relay.origin_device,
            sos: {
              lat: item.lat,
              lng: item.lng,
              accuracy: item.accuracy,
              message: item.message || null,
              tourist_name: item.tourist_name,
              tourist_phone: item.tourist_phone,
            },
          })
        : JSON.stringify({
            lat: item.lat,
            lng: item.lng,
            accuracy: item.accuracy,
            message: item.message || undefined,
            tourist_name: item.tourist_name,
            tourist_phone: item.tourist_phone,
          });
      var res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body,
      });
      if (res.ok || res.status === 429) {
        // 429 = rate-limited = already received, delete anyway
        await new Promise(function(resolve, reject) {
          var tx2 = db.transaction('pending_sos', 'readwrite');
          var del = tx2.objectStore('pending_sos').delete(item.id);
          tx2.oncomplete = resolve;
          del.onerror = reject;
        });
      }
    } catch { /* network still down, will retry on next sync */ }
  }
}

self.addEventListener('sync', function(event) {
  if (event.tag === 'sos-sync') {
    event.waitUntil(sendPendingSOS());
  }
});
