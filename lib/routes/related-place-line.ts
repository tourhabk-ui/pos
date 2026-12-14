/**
 * Строка-ссылка с карточки маршрута на карточку места (Сыщик · SEO, 14.12.2026).
 *
 * По запросу «долина смерти» в выдаче лидирует не /places/dolina-smerti.
 * Для одного маршрута — /routes/tropa-medvedya-dolina-smerti-2 — под
 * описанием ставится одна видимая строка-ссылка на карточку места.
 * Список поимённый: остальные карточки /routes/[id] не меняются.
 */
export interface RelatedPlaceLine {
  href: string;
  text: string;
}

const RELATED_PLACE_LINES: Readonly<Record<string, RelatedPlaceLine>> = {
  'tropa-medvedya-dolina-smerti-2': {
    href: '/places/dolina-smerti',
    text: 'Долина Смерти — место, безопасность и как не попасть в газ →',
  },
};

/** Ссылка для этого маршрута или null — тогда на карточке ничего не добавляется. */
export function relatedPlaceLineForRoute(
  ...slugs: Array<string | null | undefined>
): RelatedPlaceLine | null {
  for (const slug of slugs) {
    const key = (slug ?? '').trim();
    if (key && RELATED_PLACE_LINES[key]) return RELATED_PLACE_LINES[key];
  }
  return null;
}
