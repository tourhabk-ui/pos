/**
 * «Показать места здесь» (#5020): какие места сейчас на экране карты.
 *
 * Место проверяется точкой на экране, а не прямоугольником широт: карту можно
 * повернуть, а низ её закрывает список — место под ним человек не видит.
 */
export interface ViewPlace { id: string; lat: number; lng: number }

export interface ScreenRect { left: number; top: number; right: number; bottom: number }

/** То, что умеют обе карты, своя и запасная. */
export interface MapAreaSource {
  /** Конец сдвига или приближения, сделанного человеком; программный показ места не считается. */
  onHandMove?(cb: () => void): () => void;
  /** Номера мест на видимой части карты; `cover` — чем её закрывает открытый список. */
  placesInView?(places: readonly ViewPlace[], cover: ScreenRect | null): ReadonlySet<string>;
}

/** Часть карты, которая помещается на экран, в координатах самой карты; null — от карты на экране ничего нет. */
export function visiblePart(map: ScreenRect, screen: { width: number; height: number }): ScreenRect | null {
  const left = Math.max(map.left, 0);
  const top = Math.max(map.top, 0);
  const right = Math.min(map.right, screen.width);
  const bottom = Math.min(map.bottom, screen.height);
  if (right <= left || bottom <= top) return null;
  return { left: left - map.left, top: top - map.top, right: right - map.left, bottom: bottom - map.top };
}

export function placesInPart(
  places: readonly ViewPlace[],
  project: (lat: number, lng: number) => { x: number; y: number },
  part: ScreenRect | null,
  cover: ScreenRect | null = null,
): ReadonlySet<string> {
  if (!part) return new Set();
  const inside = (r: ScreenRect, x: number, y: number) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  return new Set(places.filter((p) => {
    const { x, y } = project(p.lat, p.lng);
    return inside(part, x, y) && !(cover && inside(cover, x, y));
  }).map((p) => p.id));
}

/** Обе карты считают одинаково: контейнер меряется в момент вопроса. */
export function placesOnScreen(
  places: readonly ViewPlace[],
  project: (lat: number, lng: number) => { x: number; y: number },
  container: HTMLElement,
  cover: ScreenRect | null,
): ReadonlySet<string> {
  const map = container.getBoundingClientRect();
  return placesInPart(
    places, project, visiblePart(map, { width: window.innerWidth, height: window.innerHeight }),
    // Список — прямоугольник: на широком экране над низкой колонкой карта видна.
    cover && { left: cover.left - map.left, top: cover.top - map.top, right: cover.right - map.left, bottom: cover.bottom - map.top },
  );
}

/**
 * Жесты, о которых карта в `moveend` не говорит: своя молчит о колесе (проверено
 * в браузере 01.01), запасная — обо всех. Возвращает снятие слушателей.
 */
export function onHandGesture(container: HTMLElement, mark: () => void): () => void {
  const pinch = (e: TouchEvent) => { if (e.touches.length > 1) mark(); };
  const button = (e: MouseEvent) => { if (e.target instanceof Element && e.target.closest('.leaflet-control-zoom, .kh-cluster')) mark(); };
  container.addEventListener('wheel', mark, { passive: true });
  container.addEventListener('dblclick', mark, true);
  container.addEventListener('touchmove', pinch, { passive: true });
  container.addEventListener('click', button, true);
  return () => {
    container.removeEventListener('wheel', mark);
    container.removeEventListener('dblclick', mark, true);
    container.removeEventListener('touchmove', pinch);
    container.removeEventListener('click', button, true);
  };
}

/** Сколько карта собирается с духом после жеста: у запасной колесо копится до 40 мс. */
const GESTURE_TO_MOVE_MS = 400;

/**
 * Чей это сдвиг. Жест, который карту не сдвинул (колесо на пределе масштаба),
 * не должен отметить следующий, программный: сдвиг считается сделанным рукой,
 * только если жест был перед самым его началом или уже во время него.
 */
export function handMark(now: () => number = () => performance.now()): { mark: () => void; drop: () => void; started: () => void; ended: () => boolean } {
  let gestureAt = -Infinity;
  let startedAt = -Infinity;
  return {
    mark: () => { gestureAt = now(); },
    drop: () => { gestureAt = -Infinity; },
    started: () => { startedAt = now(); },
    // Отметка не гасится: приближение колесом может кончиться в два приёма. Старую отсекает срок.
    ended: () => gestureAt > -Infinity && gestureAt >= startedAt - GESTURE_TO_MOVE_MS,
  };
}
