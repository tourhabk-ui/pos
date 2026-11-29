/**
 * Заголовок и описание отдельных подборок под запросы Google.
 * Без « | Ведар»: его добавляет brandedTitle; вместе title ≤ 60,
 * description ≤ 160. Только meta: H1 и текст подборки не меняются.
 */
export interface CollectionSearchMeta {
  title: string;
  description: string;
}

export const COLLECTION_SEARCH_META: Readonly<Record<string, CollectionSearchMeta>> = {
  // GSC 18–26.11: /collections/ozera-kamchatki — 23 показа @ 6,35, 0 кликов.
  // Автозаголовок «Озёра Камчатки — подборка» не называл озёра запроса.
  // Кроноцкое (~245 км², крупнейшее пресное) и Курильское (второе, нерест
  // лосося) — факты карточек этой подборки и страницы /places/ozero-kronotskoe.
  'ozera-kamchatki': {
    title: 'Озёра Камчатки: Кроноцкое и Курильское',
    description:
      'Кроноцкое — крупнейшее пресное озеро Камчатки, около 245 км²; Курильское — второе, с нерестом лосося. Координаты и подходы к озёрам подборки.',
  },
};

export function collectionSearchMeta(slug: string | null | undefined): CollectionSearchMeta | null {
  return slug ? COLLECTION_SEARCH_META[slug] ?? null : null;
}
