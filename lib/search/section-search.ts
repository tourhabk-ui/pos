/**
 * Разделы сайта в поиске шапки (01.01). `/api/search` ищет туры, места и
 * маршруты, и «трансфер из аэропорта», «где жить», «погода» отвечали «Ничего
 * не найдено» — при живых разделах. Список на устройстве: раздел виден сразу,
 * до ответа сервера и при его сбое.
 *
 * `words` — начала слов; со знаком «=» — слово целиком («авто», но не
 * «автобус»). Раздел, о котором запрос говорит больше, — выше; показываются
 * не больше двух: человек ищет и туры тоже.
 */
export interface SiteSection {
  href: string;
  title: string;
  subtitle: string;
  words: readonly string[];
}

/** Порядок решает при равном счёте: беда — раньше всего. */
export const SITE_SECTIONS: readonly SiteSection[] = [
  { href: '/sos', title: 'SOS и звонок 112', subtitle: 'Экстренная помощь, работает без интернета',
    words: ['=sos', '=сос', '=112', 'заблуди', 'потеря', 'спасат', 'спасит', 'помогит', 'экстрен', 'скорая'] },
  { href: '/transfers', title: 'Трансфер', subtitle: 'Машина с водителем под заказ',
    words: ['трансфер', 'transfer', 'такси', 'taxi', 'автобус', 'вахтов', 'довез', 'подвез', 'аэропорт', 'airport'] },
  { href: '/flights', title: 'Табло аэропорта Елизово', subtitle: 'Прилёты, вылеты, задержки',
    words: ['рейс', 'табло', 'вылет', 'прилет', 'самолет', 'авиабилет', 'аэропорт', 'airport', 'flight'] },
  { href: '/accommodations', title: 'Жильё', subtitle: 'Гостиницы, базы, дома и квартиры',
    words: ['жиль', '=жить', '=жилье', 'гостиниц', 'отел', 'hotel', 'хостел', 'hostel', 'ночлег', 'ночева', 'переночев', 'остановит', 'квартир', 'апартамент'] },
  { href: '/car-rental', title: 'Аренда автомобилей', subtitle: 'Машина без водителя',
    words: ['прокат', 'аренд', 'rent', 'автомобил', '=авто', '=машину', '=машина', '=car'] },
  { href: '/gear', title: 'Аренда снаряжения', subtitle: 'Палатки, спальники, одежда',
    words: ['снаряж', 'палатк', 'спальник', 'рюкзак', 'прокат', 'аренд', 'gear'] },
  { href: '/weather', title: 'Погода на Камчатке', subtitle: 'Прогноз по часам и на неделю',
    words: ['погод', 'прогноз', 'температур', 'weather', 'forecast'] },
  { href: '/svodka', title: 'Сводка обстановки', subtitle: 'Предупреждения МЧС, вулканы, дороги',
    words: ['сводк', 'обстановк', 'предупрежден', 'мчс'] },
  { href: '/register', title: 'Регистрация в МЧС', subtitle: 'Данные группы и контроль возвращения',
    words: ['регистрац', 'зарегистр', 'мчс'] },
  { href: '/razreshenie-na-poseshchenie', title: 'Нужно ли разрешение', subtitle: 'Пропуска в парки и заказники',
    words: ['разрешен', 'пропуск', 'permit'] },
  { href: '/guides', title: 'Гиды Камчатки', subtitle: 'Аттестованные гиды',
    words: ['=гид', '=гиды', '=гида', '=гидом', '=гидов', 'проводник', 'guide'] },
  { href: '/events', title: 'События', subtitle: 'Гонки, фестивали, праздники',
    words: ['событи', 'мероприят', 'фестивал', 'гонк', 'event'] },
  { href: '/map', title: 'Карта Камчатки', subtitle: 'Места и маршруты, работает без связи',
    words: ['=карта', '=карту', '=карте', '=карты', '=map', 'офлайн', 'offline'] },
  { href: '/prepare', title: 'Подготовка к поездке', subtitle: 'Что взять и что проверить до выезда',
    words: ['подготов', 'одежд', 'одеват', '=взять', 'чек-лист', 'чеклист'] },
  { href: '/skolko-stoit-poezdka-na-kamchatku', title: 'Сколько стоит поездка', subtitle: 'Из чего складывается бюджет',
    words: ['=стоит', 'стоимост', 'бюджет'] },
  { href: '/kogda-ehat-na-kamchatku', title: 'Когда ехать на Камчатку', subtitle: 'Сезоны по месяцам',
    words: ['=когда', 'сезон'] },
];

const MAX_SECTIONS = 2;

export function sectionsForQuery(query: string): SiteSection[] {
  const words = query.toLowerCase().replace(/ё/g, 'е').split(/[^a-zа-я0-9-]+/).filter(Boolean);
  const matches = (w: string, p: string) => (p.startsWith('=') ? w === p.slice(1) : w.startsWith(p));
  return SITE_SECTIONS
    .map((s, i) => ({ s, i, score: words.filter((w) => s.words.some((p) => matches(w, p))).length }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, MAX_SECTIONS)
    .map(({ s }) => s);
}
