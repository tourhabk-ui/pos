/**
 * Из памяти ли телефона показана страница и когда она сохранена (28.12).
 *
 * Знает это только service worker: он отдал копию вместо сети (`servedCopies`
 * в public/sw.js). Три исхода (§4.0): копия с датой, копия без записанной даты,
 * «не копия или не узнали» — null. Молчание воркера за копию не выдаётся.
 */
export interface PageCopy {
  /** Момент сохранения; null — у копии он не записан. */
  savedAt: Date | null;
}

const ASK_TIMEOUT_MS = 3000;

export function askPageCopy(sw: ServiceWorkerContainer | undefined = globalThis.navigator?.serviceWorker): Promise<PageCopy | null> {
  const worker = sw?.controller;
  if (!worker || typeof MessageChannel === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const finish = (value: PageCopy | null) => { clearTimeout(timer); channel.port1.close(); resolve(value); };
    const timer = setTimeout(() => finish(null), ASK_TIMEOUT_MS);
    channel.port1.onmessage = (event: MessageEvent<unknown>) => finish(readPageCopy(event.data));
    worker.postMessage({ type: 'PAGE_COPY_ASK' }, [channel.port2]);
  });
}

export function readPageCopy(data: unknown): PageCopy | null {
  if (typeof data !== 'object' || data === null || !('copy' in data) || data.copy !== true) return null;
  const raw = 'savedAt' in data ? data.savedAt : null;
  const at = typeof raw === 'string' ? new Date(raw) : null;
  return { savedAt: at && !Number.isNaN(at.getTime()) ? at : null };
}

/** Экраны, где данных дня нет: о копии там говорить нечего, а SOS полоса мешает. */
const SILENT_PATHS = ['/sos', '/emergency', '/safety/offline', '/offline'];

/**
 * Экран SOS — без полосы вовсе (слово владельца 28.12): появляясь и исчезая
 * вместе с сетью, она сдвигала кнопку «Позвонить 112» под пальцем. О том, что
 * интернета нет и что работает без него, экран говорит сам.
 */
const NO_BAR_PATH = '/sos';

/** Данных дня нет. «Офлайн-карты» под /offline — исключение: списки карт там меняются, дата копии нужна (#5121). */
function isSilent(pathname: string): boolean {
  if (pathname === '/offline/manage') return false;
  return SILENT_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** Слова полосы; null — полосы нет. */
export function pageCopyText(offline: boolean, copy: PageCopy | null, pathname: string): string | null {
  if (pathname === NO_BAR_PATH) return null;
  const known = isSilent(pathname) ? null : copy;
  const when = known?.savedAt
    ? known.savedAt.toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
    : null;
  if (offline) {
    return when ? `Офлайн. Страница сохранена ${when} — данные могли устареть.` : 'Офлайн — данные могут устареть.';
  }
  if (!known) return null;
  return when
    ? `Свежая страница не загрузилась. Показана сохранённая ${when}.`
    : 'Свежая страница не загрузилась. Показана сохранённая, её дата не записана.';
}
