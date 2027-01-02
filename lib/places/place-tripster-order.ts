/**
 * Куда ставить «Экскурсии на Tripster» на карточке места (#4991).
 * Туры Ведара в тексте места есть — Tripster сразу после них.
 * Туров нет — блок остаётся в колонке, после маршрутов и до «Рядом».
 */
export function tripsterFollowsArticleTours(articleTourCount: number | null | undefined): boolean {
  return typeof articleTourCount === 'number' && Number.isFinite(articleTourCount) && articleTourCount > 0;
}
