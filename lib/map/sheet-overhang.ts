/**
 * Зазор между низом контейнера карты и низом карточки места на низком экране.
 *
 * Карта не ниже 520px, карточка — fixed над нижней навигацией. На 390×667
 * контейнер кончается ниже карточки, и кнопки, привязанные к низу контейнера,
 * оказываются под ней. На 390×844 формула даёт 0: рабочий зазор не меняется.
 *
 * Числа — те же, что у высоты full-bleed карты в app/map/_MapPageClient.tsx.
 */

/** Шапка /map: py-3 (12+12) плюс кнопка 44px. */
export const MAP_V2_HEADER_PX = 68;
/** Полоса безопасности под шапкой. */
export const MAP_SAFETY_STRIP_PX = 48;
/** Верх области карты от верха экрана. */
export const MAP_CHROME_ABOVE_PX = MAP_V2_HEADER_PX + MAP_SAFETY_STRIP_PX;
/** Карта не сжимается ниже этого. */
export const MAP_MIN_HEIGHT_PX = 520;

/**
 * На сколько пикселей низ контейнера карты ниже низа карточки.
 * 0 — контейнер не упирается в минимум, кнопки и так над карточкой.
 */
export function sheetOverhangPx(
  viewportH: number,
  bottomNavH: number,
  mapMinPx = MAP_MIN_HEIGHT_PX,
  chromeAbovePx = MAP_CHROME_ABOVE_PX,
): number {
  if (!Number.isFinite(viewportH) || !Number.isFinite(bottomNavH)) return 0;
  if (!Number.isFinite(mapMinPx) || !Number.isFinite(chromeAbovePx)) return 0;
  return Math.max(0, mapMinPx - (viewportH - chromeAbovePx - bottomNavH));
}

/** То же, что sheetOverhangPx, для CSS-переменной --sheet-overhang. */
export const SHEET_OVERHANG_CSS =
  `max(0px, ${MAP_MIN_HEIGHT_PX}px - (100dvh - ${MAP_CHROME_ABOVE_PX}px - var(--bottom-nav-h, 0px)))`;

/** Кнопки + − компас «Слои» над карточкой: 8px зазора плюс выступ контейнера. */
export const THUMB_ABOVE_SHEET_BOTTOM =
  'max-lg:!bottom-[calc(55dvh+8px+var(--sheet-overhang,0px))] [@media(max-height:740px)]:max-lg:!bottom-[calc(46dvh+8px+var(--sheet-overhang,0px))]';

/** Подпись источника — над рядом кнопок (44px) и над карточкой. */
export const ATTRIBUTION_ABOVE_SHEET_BOTTOM =
  'max-lg:!bottom-[calc(55dvh+60px+var(--sheet-overhang,0px))] [@media(max-height:740px)]:max-lg:!bottom-[calc(46dvh+60px+var(--sheet-overhang,0px))]';

/** Низ слота меню «Слои» — выше верха карточки, не под ней. */
export const LAYERS_SLOT_ABOVE_SHEET_CLASS =
  'max-lg:bottom-[calc(var(--bottom-nav-h,0px)+55dvh+8px)] [@media(max-height:740px)]:max-lg:bottom-[calc(var(--bottom-nav-h,0px)+46dvh+8px)]';

/**
 * Высота меню, когда карточка открыта: всё, что между верхом слота (190px)
 * и верхом карточки. Без карточки эти классы не ставятся — «Топ-16 МЧС»
 * остаётся целиком на 390×667.
 */
export const LAYERS_ABOVE_SHEET_CLASS =
  'max-lg:!max-h-[calc(100dvh-190px-var(--bottom-nav-h,0px)-55dvh-16px)] [@media(max-height:740px)]:max-lg:!max-h-[calc(100dvh-190px-var(--bottom-nav-h,0px)-46dvh-16px)]';
