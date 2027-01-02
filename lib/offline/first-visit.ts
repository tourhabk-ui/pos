/**
 * Страницы первого визита — в память телефона (02.01.2027, #5121).
 *
 * Service worker ставится 15–30 секунд и всё это время страницей не управляет:
 * открытое до него мимо памяти. Человек открывал маршрут один раз в городе, а
 * в поле вместо него видел экран SOS. Теперь страница сама называет воркеру,
 * что открывали до него, а он докладывает копии (WARM_PAGES в public/sw.js).
 *
 * Что из названного сохранять, решает воркер своим списком: личные страницы
 * в память не попадают, даже если названы здесь.
 */

/** Не больше стольких страниц и снимков за раз: это первый визит, а не перекачка сайта. */
export const MAX_WARM_PAGES = 10;
export const MAX_WARM_ASSETS = 40;

/** Снимки и данные карточек, которые страница уже показала: без них копия открылась бы с пустыми рамками. */
const ASSET_RE = /^\/(?:api\/images|images|api\/places|api\/trips\/share)\//;

const opened = new Set<string>();
let sending: Promise<boolean> | null = null;

export function shownAssets(urls: readonly string[], origin: string): string[] {
  const found = new Set<string>();
  for (const raw of urls) {
    const url = new URL(raw, origin);
    if (url.origin === origin && ASSET_RE.test(url.pathname)) found.add(url.href);
  }
  return [...found].slice(0, MAX_WARM_ASSETS);
}

/**
 * Назвать воркеру открытую страницу. Пока он ставится, адреса копятся и уходят
 * одним сообщением. false — говорить некому: воркер уже управляет страницей и
 * сохраняет её сам, или его нет.
 */
export function rememberOpenedPage(
  href: string = window.location.href,
  sw: ServiceWorkerContainer | undefined = globalThis.navigator?.serviceWorker,
): Promise<boolean> {
  if (!sw || sw.controller) return Promise.resolve(false);
  opened.add(href.split('#')[0]!);
  sending ??= sw.ready.then((registration) => {
    const worker = registration.active;
    const pages = [...opened].slice(-MAX_WARM_PAGES);
    opened.clear();
    if (!worker) return false;
    const seen = performance.getEntriesByType('resource').map((entry) => entry.name);
    worker.postMessage({ type: 'WARM_PAGES', pages, assets: shownAssets(seen, window.location.origin) });
    return true;
  }).finally(() => { sending = null; });
  return sending;
}
