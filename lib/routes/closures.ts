/**
 * Закрытые маршруты (Сыщик 21.11, сверено по первоисточникам): плашка на
 * карточке маршрута и на посадочной туров. Источник и дата — рядом с текстом:
 * человек видит, на что опирается запрет, и может проверить сам.
 *
 * Слово владельца 27.12: «ну это же кринж со старыми датами». Здесь — только
 * то, что уже случилось, каждое событие со своей датой. Что действует СЕГОДНЯ,
 * говорит живая сводка строкой `now` (lib/safety/access-now); писать «советуют
 * не приближаться» или «маршруты закрыты» с датой руками сюда нельзя.
 */
export interface RouteClosure {
  title: string;
  text: string;
  /** Slug места, чья живая сводка отвечает «что сейчас». */
  placeSlug: string;
  /** Живая строка на сегодня; ставит closureWithNow (сервер) или карточка места. */
  now?: string;
  sources: ReadonlyArray<{ label: string; url: string }>;
  /**
   * Настоящее закрытие (маршрут не открыт, спуск запрещён), а не статус или
   * совет. Только с этим флагом карточка места рисует красный блок закрытия
   * (макет Эскиза v2, слово владельца 12.12); без флага — спокойная плашка статуса.
   */
  closed?: boolean;
}

export const MUTNOVSKY_CLOSURE: RouteClosure = {
  title: 'Маршрут на Мутновский закрыт',
  text:
    'Спускаться в кратер Мутновского запрещено: знаки о запрете стоят на маршруте с 2022 года. ' +
    '11.08.2026 сеть природных парков открыла летние маршруты Южно-Камчатского парка — все, ' +
    'кроме вулкана Мутновский.',
  placeSlug: 'vulkan-mutnovskij',
  closed: true,
  sources: [
    { label: 'Кам 24, 28.07.2022', url: 'https://kam24.ru/news/main/20220728/90732.html' },
    {
      label: 'Природный парк «Вулканы Камчатки», 11.08.2026',
      url: 'https://www.vulcanikamchatki.ru/novosti/otkrytie_letnih_marshrutov_v_prirodnyh_parkah_vilyuchinskij_i_yuzhnokamchatskij/',
    },
  ],
};

/**
 * Ключевская Сопка (Сыщик 21.11): маршрут не закрыт приказом, но вулкан
 * извергался этим летом. Плашка — о статусе вулкана, а не о запрете:
 * сегодняшнее — живой строкой, ниже — факты KVERT и порядок допуска в парк.
 */
export const KLYUCHEVSKOY_NOTICE: RouteClosure = {
  title: 'Ключевская Сопка: статус вулкана',
  text:
    'По данным KVERT, последнее извержение Ключевского вулкана шло с 15 по 30 августа 2026 года. ' +
    'По сообщению Кроноцкого заповедника от 17.12.2026, разрешения на посещение национального парка ' +
    '«Вулканы Камчатки», куда вошёл парк «Ключевской», начнут выдавать туристам после того, как ' +
    'Минприроды России утвердит паспорта маршрутов.',
  placeSlug: 'vulkan-klyuchevskaya-sopka',
  sources: [
    { label: 'KVERT, ИВиС ДВО РАН: Ключевской', url: 'http://kvert.febras.net/volc?lang=ru&name=Klyuchevskoy' },
    { label: 'Кроноцкий заповедник, 17.12.2026', url: 'https://kronoki.ru/ru/news/newswire/3991.html' },
  ],
};

const BY_ROUTE: Readonly<Record<string, RouteClosure>> = {
  'vulkan-mutnovskiy-874283be': MUTNOVSKY_CLOSURE,
  'vulkan-klyuchevskaya-sopka-413a7499': KLYUCHEVSKOY_NOTICE,
};

const BY_PLACE: Readonly<Record<string, RouteClosure>> = {
  // Карточка места Мутновского (макет Эскиза v2): то же проверенное закрытие,
  // что у маршрута, — с датой сверки и первоисточниками.
  'vulkan-mutnovskij': MUTNOVSKY_CLOSURE,
  'vulkan-klyuchevskaya-sopka': KLYUCHEVSKOY_NOTICE,
};

const BY_TOUR: Readonly<Record<string, RouteClosure>> = {
  'volcanoesland-voskhozhdenie-klyuchevskaya-sopka': KLYUCHEVSKOY_NOTICE,
  'volcanoesland-treking-podnozhie-klyuchevskoy': KLYUCHEVSKOY_NOTICE,
};

/** По ключу посадочной lib/seo/query-landings. */
const BY_LANDING: Readonly<Record<string, RouteClosure>> = {
  'ru-mutnovsky': MUTNOVSKY_CLOSURE,
};

export function routeClosure(slug: string | null | undefined): RouteClosure | null {
  return slug ? BY_ROUTE[slug] ?? null : null;
}

export function placeClosure(slug: string | null | undefined): RouteClosure | null {
  return slug ? BY_PLACE[slug] ?? null : null;
}

export function tourClosure(slug: string | null | undefined): RouteClosure | null {
  return slug ? BY_TOUR[slug] ?? null : null;
}

export function landingClosure(key: string): RouteClosure | null {
  return BY_LANDING[key] ?? null;
}
