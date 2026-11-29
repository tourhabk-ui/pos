/**
 * Официальная страница условий или цены для вопроса «сколько стоит»
 * на карточке места. Цифр в ответе нет — только ссылка.
 *
 * Список закрытый: только страницы, уже проверенные в плане 30.11.2026.
 * Нового URL карточки это не создаёт.
 */
export interface PlaceOfficialTerms {
  url: string;
  label: string;
}

const BY_SLUG: Readonly<Record<string, PlaceOfficialTerms>> = {
  'ozero-kronotskoe': {
    url: 'https://kronoki.ru/ru/visit/information-for-all/excursions/150.html',
    label: 'Кроноцкий заповедник, «Озеро у Высокой горы»',
  },
  'razdolie-kamchatki': {
    url: 'https://razdoliekamchatki.ru/',
    label: 'официальный сайт базы «Раздолье Камчатки»',
  },
};

export function officialTermsForPlace(slug: string | null | undefined): PlaceOfficialTerms | null {
  const key = (slug ?? '').trim();
  return BY_SLUG[key] ?? null;
}
