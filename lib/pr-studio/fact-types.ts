/**
 * PR-студия: что отдаёт сборщик фактов. Отдельно от сборщика, потому что эти
 * типы читает экран, а сборщик тянет за собой базу и серверные модули.
 */
export type Block<T> = { ok: true; data: T } | { ok: false };

export type PhotoConsent =
  /** Свой снимок Ведара или снимок с автором из каталога мест — согласие партнёра не нужно. */
  | { state: 'not_needed' }
  /** Согласие записано, и его текст называет эту площадку. */
  | { state: 'covers'; grantedOn: string }
  /** Согласие записано, но эту площадку его текст не называет. */
  | { state: 'platform_not_named'; grantedOn: string };

export interface PhotoFact {
  url: string;
  /** Автор снимка; null — в базе не записан. */
  credit: string | null;
  consent: PhotoConsent;
}

export interface TourFact {
  id: number;
  title: string;
  operator: string;
  url: string;
  /** Ссылка несёт три метки UTM выбранной площадки. */
  urlHasUtm: boolean;
  /** «15 000 ₽ за человека»; null — цена не записана. */
  price: string | null;
  /** «19 июл — 29 сен 2027»; null — сезон датами не записан. */
  season: string | null;
  seasonEnded: boolean;
  duration: string | null;
  photos: PhotoFact[];
  /** Почему снимков нет или их меньше, чем в карточке. */
  photosNote: string | null;
}

export interface PlaceFact {
  id: string;
  name: string;
  url: string;
  urlHasUtm: boolean;
  photos: PhotoFact[];
  photosNote: string | null;
}

export type SafetyFact =
  | { state: 'not_requested' }
  | { state: 'unavailable' }
  | { state: 'ok'; checkedAt: string; activeCount: number; feedCount: number | null; titles: string[] | null; url: string };

export interface PrFacts {
  builtAt: string;
  tours: Block<TourFact[]>;
  places: Block<PlaceFact[]>;
  safety: SafetyFact;
  /** Карточки, которых на витрине нет: сняты, скрыты или номер неверный. */
  notFound: { tours: number[]; places: string[] };
  /** Туры из списка запрещённых к упоминанию (линтер, §2.6). */
  forbidden: number[];
  /** Те же факты одним текстом — для редактора и помощника. */
  text: string;
}

export interface CardHit { kind: 'tour' | 'place'; id: string; title: string; note: string | null }
