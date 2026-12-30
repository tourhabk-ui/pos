/**
 * Адреса и подписи короткого гида подвала — без текстов посадочных (30.12).
 *
 * Подвал стоит и в клиентском дереве (карточка тура, каркас сайта). Пока он брал
 * подписи из lib/landings/landings, за двадцатью двумя ссылками в браузер ехали
 * тексты ВСЕХ посадочных: 933 КБ кода на каждой странице тура. Поэтому здесь
 * только данные, и импортов в файле быть не должно.
 *
 * Подпись — та же, что даёт guideAnchor() по H1 страницы: расхождение краснит
 * tests/unit/client-weight.test.tsx.
 */
export interface GuideLink { path: string; label: string }

export const FEATURED_GUIDE_LINKS: readonly GuideLink[] = [
  { path: '/kogda-ehat-na-kamchatku', label: 'Когда ехать на Камчатку' },
  { path: '/kak-dobratsya-na-kamchatku', label: 'Как добраться на Камчатку' },
  { path: '/kamchatka-samostoyatelno', label: 'Камчатка самостоятельно' },
  { path: '/kamchatka-s-detmi', label: 'Камчатка с детьми' },
  { path: '/novyj-god-na-kamchatke', label: 'Новый год на Камчатке 2026/27' },
  { path: '/gornolyzhnye-bazy-kamchatki', label: 'Горнолыжные базы Камчатки' },
  { path: '/stoit-li-ekhat-na-kamchatku', label: 'Стоит ли ехать на Камчатку' },
  { path: '/skolko-dnej-nuzhno-na-kamchatku', label: 'Сколько дней нужно на Камчатку' },
  { path: '/chto-posmotret-na-kamchatke', label: 'Что посмотреть на Камчатке' },
  { path: '/chto-vzyat-s-soboj-na-kamchatku', label: 'Что взять с собой на Камчатку' },
  { path: '/gde-ostanovitsya-na-kamchatke', label: 'Где остановиться на Камчатке' },
  { path: '/medvedi-kamchatki', label: 'Медведи Камчатки' },
  { path: '/voshozhdeniya-na-vulkany-kamchatki', label: 'Восхождения на вулканы Камчатки' },
  { path: '/dolina-gejzerov-ekskursiya', label: 'Долина гейзеров' },
  { path: '/rybalka-na-kamchatke-tury', label: 'Рыбалка на Камчатке' },
  { path: '/places/paratunskaya-zona-otdyha', label: 'Паратунка' },
  { path: '/morskie-progulki-kamchatka', label: 'Морские прогулки на Камчатке' },
  { path: '/pogoda-na-kamchatke-po-mesyacam', label: 'Погода на Камчатке по месяцам' },
  { path: '/serfing-na-kamchatke', label: 'Серфинг на Камчатке' },
  { path: '/petropavlovsk-za-den', label: 'Петропавловск-Камчатский за один день' },
  { path: '/svyaz-i-internet-na-kamchatke', label: 'Связь и интернет на Камчатке' },
  { path: '/splav-na-kamchatke', label: 'Сплав на Камчатке' },
];
