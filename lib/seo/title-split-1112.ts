/**
 * Разводка заголовков Ключевской сопки и Вачкажца (одобрено владельцем
 * «добро» 11.12.2026; поправка владельца: высоту Ключевской брать из той же
 * карточки места, не вписывать руками — «пусть заголовок и текст на странице
 * показывают одно число»).
 *
 * Меняется только <title> (metadata.title). H1, описание и видимый текст
 * страниц не трогаются.
 *
 *  - /places/vulkan-klyuchevskaya-sopka: место про высоту, где находится и
 *    статус — отдельно от маршрута восхождения и статьи об извержении.
 *  - /routes/vulkan-klyuchevskaya-sopka-413a7499: маршрут восхождения.
 *  - /routes/gornyy-massiv-vachkazhets-e9ed7989: пеший маршрут с длиной и
 *    набором из записи маршрута.
 *
 * Числа — только из записи. Нет числа — заголовок без числа, ничего не
 * подставляется.
 */

export const KLYUCHEVSKAYA_PLACE_SLUG = 'vulkan-klyuchevskaya-sopka';
export const KLYUCHEVSKAYA_ROUTE_SLUG = 'vulkan-klyuchevskaya-sopka-413a7499';
export const VACHKAZHETS_ROUTE_SLUG = 'gornyy-massiv-vachkazhets-e9ed7989';

/**
 * Высота, названная в тексте самой карточки: «около N метров», «N м»,
 * «высота N м». Берётся, только если число стоит у слова «высота» или
 * «около» (или вплотную перед «метров»/«м») — расстояния («30 км»), наборы
 * высоты и прочие числа не подходят. Несколько разных высот в тексте —
 * неоднозначно, возвращается null.
 */
const HEIGHT_PATTERNS: readonly RegExp[] = [
  /высот[а-яё]*[^\d.;]{0,30}?(\d(?:[\s\u00a0]?\d){2,4})\s*(?:метр[а-яё]*|м)(?![а-яё])/giu,
  /около\s+(\d(?:[\s\u00a0]?\d){2,4})\s*(?:метр[а-яё]*|м)(?![а-яё])/giu,
];

export function heightFromCardText(text: string | null | undefined): number | null {
  if (!text) return null;
  const found = new Set<number>();
  for (const re of HEIGHT_PATTERNS) {
    for (const m of text.matchAll(re)) {
      const n = Number(m[1].replace(/[\s\u00a0]/g, ''));
      if (Number.isFinite(n) && n > 0) found.add(Math.round(n));
    }
  }
  return found.size === 1 ? [...found][0] : null;
}

/**
 * Высота Ключевской для заголовка места: сначала числовое поле карточки
 * (location_safety_profile.altitude_m — то же, что строка «Высота» в фактах),
 * если оно пустое — высота, названная в тексте карточки, который страница
 * показывает. Нет ни того, ни другого — null.
 */
export function klyuchevskayaHeightM(src: {
  altitudeM: number | null | undefined;
  cardTexts: ReadonlyArray<string | null | undefined>;
}): number | null {
  if (src.altitudeM != null && Number.isFinite(src.altitudeM) && src.altitudeM > 0) {
    return Math.round(src.altitudeM);
  }
  for (const t of src.cardTexts) {
    const h = heightFromCardText(t);
    if (h != null) return h;
  }
  return null;
}

/** Заголовок места Ключевской; null — не эта карточка, прежнее поведение. */
export function klyuchevskayaPlaceTitle(
  slug: string | null | undefined,
  src: { altitudeM: number | null | undefined; cardTexts: ReadonlyArray<string | null | undefined> },
): string | null {
  if (slug !== KLYUCHEVSKAYA_PLACE_SLUG) return null;
  const h = klyuchevskayaHeightM(src);
  return h != null
    ? `Ключевская сопка: высота ${h} м, где находится, статус`
    : 'Ключевская сопка: высота, где находится, статус';
}

function fmtKm(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ',');
}

/** Заголовок маршрута; null — не один из двух маршрутов, прежнее поведение. */
export function routeSplitTitle(
  slug: string | null | undefined,
  f: { distanceKm: number | null | undefined; elevationGainM: number | null | undefined },
): string | null {
  if (slug === KLYUCHEVSKAYA_ROUTE_SLUG) {
    return 'Восхождение на Ключевскую сопку: экстремальный маршрут';
  }
  if (slug === VACHKAZHETS_ROUTE_SLUG) {
    const facts: string[] = [];
    if (f.distanceKm != null && f.distanceKm > 0) facts.push(`${fmtKm(f.distanceKm)} км`);
    if (f.elevationGainM != null && f.elevationGainM > 0) facts.push(`набор ${Math.round(f.elevationGainM)} м`);
    return facts.length > 0 ? `Вачкажец: пеший маршрут ${facts.join(', ')}` : 'Вачкажец: пеший маршрут';
  }
  return null;
}
