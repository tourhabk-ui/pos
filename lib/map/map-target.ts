/**
 * Куда открыть карту обстановки по ссылке.
 *
 * Задача владельца 27.11 «Карта обстановки Ведара: точки с координатами и вход
 * из MAX»: ссылка из поста канала, от Кузьмича или из мини-приложения MAX
 * открывает ту же `/map` — на месте или со сводкой обстановки, — а не вторую
 * карту.
 *
 * Три входа, одно правило:
 *  - сайт: `/map?place=<id|slug>` и `/map?show=safety`;
 *  - мини-приложение MAX: `https://max.ru/<бот>?startapp=<payload>` — MAX
 *    кладёт payload в адрес страницы параметром `WebAppStartParam`
 *    (dev.max.ru/help/deeplinks, прочитано 27.11) и в `initData`. Здесь читается
 *    только адрес: моста MAX для этого не нужно;
 *  - мини-приложение Telegram: `https://t.me/<бот>?startapp=<payload>` — Telegram
 *    передаёт payload параметром адреса `tgWebAppStartParam` (core.telegram.org/bots/webapps,
 *    прочитано 03.12) и в `initData`; тот же формат, то же чтение адреса;
 *  - payload: `map`, `map-safety`, `place-<ref>`, `volcano-<ref>`, `map-route-<id>` — до 512 знаков
 *    `[A-Za-z0-9_-]`, как требует MAX (у Telegram то же ограничение).
 *
 * Параметр — подсказка навигации, не доступ: место ищется в базе по ссылке, и
 * его опасности приходят оттуда же (docs/CHAT_MINIAPPS_PLAN.md §6.3). Чужое и
 * битое — обзор края, не ошибка. Модуль чистый и без сети: его зовут и сервер,
 * и браузер.
 */

/** Место, на котором открыть карту (заполняет сервер, lib/map/map-focus.ts). */
export interface MapFocusPlace {
  /** Id в пространстве `/api/places/[id]`: ark_id, без него — id места. */
  id: string;
  title: string;
  locationType: string | null;
  lat: number;
  lng: number;
}

/** Маршрут, у точки которого открыть карту. Листа места у него нет. */
export interface MapFocusRoute {
  id: string;
  title: string;
  lat: number;
  lng: number;
}

/** Три исхода (§4.0): найдено; не найдено; не загрузилось. `of` — что искали, без него место. */
export type MapFocus =
  | { state: 'place'; place: MapFocusPlace }
  | { state: 'route'; route: MapFocusRoute }
  | { state: 'not_found'; of?: 'route' }
  | { state: 'failed'; of?: 'route' };

export type MapTarget =
  | { kind: 'overview' }
  | { kind: 'safety' }
  | { kind: 'place'; ref: string }
  | { kind: 'route'; id: string };

/** Payload мини-приложения MAX: до 512 знаков, латиница, цифры, `_` и `-`. */
export const START_PARAM_RE = /^[A-Za-z0-9_-]{1,512}$/;
/** Ссылка на место: id, ark_id или slug — те же знаки, длина с запасом. */
const PLACE_REF_RE = /^[A-Za-z0-9_-]{1,120}$/;

/** Параметр адреса, которым MAX передаёт `startapp` мини-приложению. */
export const MAX_START_PARAM = 'WebAppStartParam';

/** Параметр адреса, которым Telegram передаёт `startapp` мини-приложению. */
export const TG_START_PARAM = 'tgWebAppStartParam';

/** Payload'ы мини-приложения — короткий список для постов и Кузьмича. */
export const MAP_START_PAYLOADS = {
  overview: 'map',
  safety: 'map-safety',
  place: (ref: string) => `place-${ref}`,
  volcano: (ref: string) => `volcano-${ref}`,
  route: (id: string) => `map-route-${id}`,
} as const;

/** Ссылка на место: id, ark_id или slug — те же знаки, что читает `?place=`. */
export function isMapPlaceRef(raw: string): boolean {
  return PLACE_REF_RE.test(raw);
}

function placeRef(raw: string): string | null {
  return isMapPlaceRef(raw) ? raw : null;
}

/** Цель по payload мини-приложения. Незнакомое или битое — null. */
export function mapTargetFromStartParam(payload: string | null | undefined): MapTarget | null {
  if (typeof payload !== 'string' || !START_PARAM_RE.test(payload)) return null;
  if (payload === MAP_START_PAYLOADS.overview) return { kind: 'overview' };
  if (payload === MAP_START_PAYLOADS.safety) return { kind: 'safety' };
  // Маршрут — только по id: слаги маршрутов несут пробелы, «|» и кириллицу.
  // Не `route-<id>`: такая ссылка открывает карточку маршрута в `/m`
  // (lib/miniapp/start-param), и карта её бы перехватила.
  const route = /^map-route-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(payload);
  if (route) return { kind: 'route', id: route[1]!.toLowerCase() };
  const m = /^(?:place|volcano)-(.+)$/.exec(payload);
  const ref = m ? placeRef(m[1]) : null;
  return ref ? { kind: 'place', ref } : null;
}

type Search = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined): string | null =>
  (Array.isArray(v) ? v[0] : v) ?? null;

/**
 * Цель по параметрам адреса `/map`. Порядок: `place`, затем payload MAX, затем
 * payload Telegram, затем `show=safety`; ничего из этого — обзор края.
 * Битый payload одного мессенджера не закрывает дорогу другому.
 */
export function mapTargetFromSearch(params: Search): MapTarget {
  const place = first(params.place);
  const ref = place ? placeRef(place) : null;
  if (ref) return { kind: 'place', ref };
  const fromMax = mapTargetFromStartParam(first(params[MAX_START_PARAM]));
  if (fromMax) return fromMax;
  // `startapp` — тот же payload: его кладёт в адрес переход из `/m`
  // (lib/miniapp/start-param), если мини-приложение открыли ссылкой карты.
  const fromStartApp = mapTargetFromStartParam(first(params.startapp));
  if (fromStartApp) return fromStartApp;
  const fromTelegram = mapTargetFromStartParam(first(params[TG_START_PARAM]));
  if (fromTelegram) return fromTelegram;
  if (first(params.show) === 'safety') return { kind: 'safety' };
  return { kind: 'overview' };
}

/**
 * Обычный запуск мини-приложения MAX открывает `/map/compact` без payload
 * (адрес в кабинете MAX не меняем). Если `WebAppStartParam` нет, он пустой
 * или не из списка карты (`map`, `map-safety`, `place-<ref>`, `volcano-<ref>`, `map-route-<id>`),
 * узкий вход отправляет на главную. Параметры `place` и `show` сами карту
 * не держат: это подсказки страницы `/map`, не payload startapp.
 */
export function compactMapOpensHome(params: Search): boolean {
  return mapTargetFromStartParam(first(params[MAX_START_PARAM])) === null
    && mapTargetFromStartParam(first(params.startapp)) === null;
}

/** Ссылка сайта на карту с местом. Битая ссылка на место — обзор карты. */
export function mapPlaceHref(ref: string): string {
  return placeRef(ref) ? `/map?place=${ref}` : '/map';
}

export const MAP_SAFETY_HREF = '/map?show=safety';

/** Ссылка, открывающая мини-приложение бота MAX с payload. Битое — null. */
export function maxStartAppLink(bot: string, payload: string): string | null {
  if (!/^[A-Za-z0-9_]{1,64}$/.test(bot) || !START_PARAM_RE.test(payload)) return null;
  return `https://max.ru/${bot}?startapp=${payload}`;
}

/** Ссылка, открывающая мини-приложение бота Telegram с payload. Битое — null. */
export function tgStartAppLink(bot: string, payload: string): string | null {
  if (!/^[A-Za-z0-9_]{5,32}$/.test(bot) || !START_PARAM_RE.test(payload)) return null;
  return `https://t.me/${bot}?startapp=${payload}`;
}
