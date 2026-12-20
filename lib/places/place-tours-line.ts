/**
 * Строка о турах на плитке места в каталоге (слово владельца 20.11: «на
 * карточки мест нужно добавить туры, если они есть»).
 *
 * Плитка места по-прежнему без цен (§9: место — не тур): она называет только
 * факт — сколько туров витрины идут к месту, — и ведёт к блоку «Туры к этому
 * месту» на странице места (`#tours`). Число считается тем же отбором, что
 * этот блок (`loadPlaceTourCounts`, lib/places/place-tours).
 *
 * Модуль без базы: его читает клиентская плитка.
 */

/** «1 тур», «3 тура», «11 туров». */
export function toursWord(n: number): string {
  const d = n % 10;
  const h = n % 100;
  if (d === 1 && h !== 11) return 'тур';
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return 'тура';
  return 'туров';
}

/**
 * «3 тура к месту». Туров нет, число не прочиталось или не число — `null`:
 * плитка строку не рисует и «туров нет» не утверждает.
 */
export function placeToursLine(n: number | null | undefined): string | null {
  if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0) return null;
  return `${n} ${toursWord(n)} к месту`;
}

/**
 * «3 тура» — короткая строка плитки каталога /places (13.12, Эскиз): на
 * телефоне хвост «к месту» повисал на второй строке одним словом. Плитка и
 * есть карточка места, так что «к месту» ничего не добавляет; отбор тот же,
 * что у `placeToursLine`, — меняется только запись. Туров нет или число
 * не прочиталось — `null`, «туров нет» плитка не утверждает.
 */
export function placeToursShort(n: number | null | undefined): string | null {
  const full = placeToursLine(n);
  return full === null ? null : full.replace(/ к месту$/, '');
}

/** Адрес блока туров на странице места. */
export function placeToursHref(placeHref: string): string {
  return `${placeHref.split('#')[0]}#tours`;
}

function validTourPrice(price: number | null | undefined): number | null {
  return typeof price === 'number' && Number.isFinite(price) && price > 0 ? price : null;
}

/**
 * Короткая плашка туров для широкой 1-колоночной карточки (/places):
 * «3 тура · от 12 000 ₽» или «3 тура», если цена не указана.
 * При count <= 0 возвращает null (никогда «0 туров»).
 */
export function formatWideToursBadge(
  tourCount: number | null | undefined,
  minTourPrice?: number | null,
): string | null {
  const countText = placeToursShort(tourCount);
  if (!countText) return null;
  const price = validTourPrice(minTourPrice);
  if (price == null) return countText;
  return `${countText} · от ${price.toLocaleString('ru-RU')} ₽`;
}

/**
 * Компактная плашка туров для узкой 2-колоночной карточки (/routes):
 * «Туры от 12 000 ₽» (в 1 строку без переноса) или «3 тура», если цены нет.
 * При count <= 0 возвращает null (никогда «0 туров»).
 */
export function formatCompactToursBadge(
  tourCount: number | null | undefined,
  minTourPrice?: number | null,
): string | null {
  const countText = placeToursShort(tourCount);
  if (!countText) return null;
  const price = validTourPrice(minTourPrice);
  if (price == null) return countText;
  return `Туры от ${price.toLocaleString('ru-RU')} ₽`;
}

/**
 * Белая пилюля цены поверх фото карточки (/places и /routes, слово владельца 20.12
 * «на фото просто ценна от»): «от 12 000 ₽» (реальный минимум активных operator_tours
 * без округления) или «Туры · N», если у активных туров нет цены.
 * При tourCount <= 0 возвращает null (никогда «0 туров»).
 */
export function formatPhotoPricePill(
  tourCount: number | null | undefined,
  minTourPrice?: number | null,
): string | null {
  if (typeof tourCount !== 'number' || !Number.isInteger(tourCount) || tourCount <= 0) return null;
  const price = validTourPrice(minTourPrice);
  if (price != null) return `от ${price.toLocaleString('ru-RU')} ₽`;
  return `Туры · ${tourCount}`;
}
