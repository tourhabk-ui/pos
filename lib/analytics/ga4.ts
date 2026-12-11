/**
 * lib/analytics/ga4.ts — Google Analytics 4: один источник Measurement ID,
 * инициализации и просмотров страниц.
 *
 * ── Откуда номер ──────────────────────────────────────────────────────────
 *
 * Ресурс «Vedar Kamchatka» (Account 420152755, Property 569278606, поток
 * 16528922167, https://vedarai.ru) заведён 2026-12-11 после слова владельца
 * «делай». Measurement ID публичен по определению (стоит в HTML каждой
 * страницы), поэтому, как и номер Метрики, — константа, а не переменная
 * окружения: второй источник номера — расхождение, с которого начинались
 * правки Метрики (lib/analytics/metrika.ts).
 *
 * ── Что здесь решается ────────────────────────────────────────────────────
 *
 *  - грузить или нет — решает тот же шлюз, что и для Метрики: реестр
 *    `lib/legal/third-party-registry` (категория `analytics`, только после
 *    согласия) и `shouldTrackPath` (кабинеты, адреса с токенами, SOS и
 *    офлайн-контур счётчик не видят). Здесь решения нет: файл отдаёт только
 *    текст скрипта и функции;
 *  - свой `dataLayer` (`gaDataLayer`): электронная коммерция Метрики читает
 *    `window.dataLayer`, и объекты `arguments` от gtag.js ей не нужны;
 *  - автоматический просмотр отключён (`send_page_view: false`), а переходы
 *    внутри приложения отправляются руками (`ga4PageView`) — так же, как у
 *    Метрики. Иначе «улучшенная статистика» GA4 (события по истории
 *    браузера) отправила бы просмотр и с экрана, который счётчик видеть
 *    не должен, куда посетитель перешёл без перезагрузки;
 *  - рекламные функции выключены: сигналы Google и персонализация рекламы
 *    нужны для рекламы, а согласие здесь — на аналитику.
 *
 * Google Analytics — получатель за пределами РФ (США): запись в реестре
 * названа в политике автоматически, а согласие баннера уже говорит о
 * трансграничной передаче. Условие слияния — в описании PR.
 *
 * Файл без пула и без сервера: его читают клиентские компоненты.
 */

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
    gaDataLayer?: unknown[];
  }
}

/** Measurement ID потока https://vedarai.ru (создан 2026-12-11). */
export const GA4_MEASUREMENT_ID = 'G-B4F2T667N9';

/** Имя массива событий — не `dataLayer`, он у Метрики. */
export const GA4_DATA_LAYER = 'gaDataLayer';

/** Загрузчик gtag.js; `l` — имя своего массива событий. */
export const GA4_TAG_URL = `https://www.googletagmanager.com/gtag/js?id=${GA4_MEASUREMENT_ID}&l=${GA4_DATA_LAYER}`;

/** Опции `config` — см. шапку: без автопросмотра и без рекламных сигналов. */
export const GA4_CONFIG_OPTIONS = {
  send_page_view: false,
  allow_google_signals: false,
  allow_ad_personalization_signals: false,
} as const;

/**
 * Инлайн-скрипт инициализации: заводит `gtag`, ставит `config` и отправляет
 * первый просмотр с адресом и referrer страницы на момент запуска. Сам
 * gtag.js грузится отдельным `<Script src>`: очередь команд он разбирает при
 * загрузке, порядок не важен.
 */
export function ga4InitScript(): string {
  const opts = JSON.stringify({ ...GA4_CONFIG_OPTIONS });
  return (
    `window.${GA4_DATA_LAYER}=window.${GA4_DATA_LAYER}||[];` +
    `window.gtag=window.gtag||function(){window.${GA4_DATA_LAYER}.push(arguments)};` +
    `gtag("js",new Date());` +
    `gtag("config","${GA4_MEASUREMENT_ID}",${opts});` +
    `gtag("event","page_view",{page_location:location.href,page_referrer:document.referrer,page_title:document.title});`
  );
}

/** Просмотр страницы при переходе внутри приложения. Нет `gtag` — нет и хита. */
export function ga4PageView(url: string, referer: string | null): void {
  if (typeof window === 'undefined' || typeof window.gtag !== 'function') return;
  window.gtag('event', 'page_view', {
    page_location: url,
    page_referrer: referer ?? undefined,
    page_title: typeof document !== 'undefined' ? document.title : undefined,
  });
}
