import { QUERY_STOP_WORDS } from '@/lib/search/query-words';

/**
 * Разделы сайта в поиске шапки (01.01). `/api/search` ищет туры, места и
 * маршруты, и «трансфер из аэропорта», «где жить», «погода» отвечали «Ничего
 * не найдено» — при живых разделах. Список на устройстве: раздел виден сразу,
 * до ответа сервера и при его сбое.
 *
 * `words` — о чём раздел: начала слов; со знаком «=» — слово целиком («авто»,
 * но не «автобус»); с пробелом — оборот целиком. `general` — общие слова
 * («стоит», «когда», «аэропорт»): они называют раздел, только когда в запросе
 * нет другого предмета. «Сколько стоит поездка» — бюджет, «сколько стоит тур
 * на вулкан» — туры. `also` — слова, которые для этого раздела не чужие.
 * Раздел, о котором запрос говорит больше, — выше; показываются не больше
 * двух: человек ищет и туры тоже.
 */
export interface SiteSection {
  href: string;
  title: string;
  subtitle: string;
  words: readonly string[];
  general?: readonly string[];
  also?: readonly string[];
}

/** Порядок решает при равном счёте: беда — раньше всего. */
export const SITE_SECTIONS: readonly SiteSection[] = [
  { href: '/sos', title: 'SOS и звонок 112', subtitle: 'Экстренная помощь, работает без интернета',
    words: ['=sos', '=сос', '=112', 'заблуди', 'потеря', 'спасат', 'спасит', 'помогит', 'экстрен', 'скорая'] },
  { href: '/transfers', title: 'Трансфер', subtitle: 'Машина с водителем под заказ',
    words: ['трансфер', 'transfer', 'такси', 'taxi', 'автобус', 'вахтов', 'довез', 'подвез', 'водител', 'машина под заказ', 'машину под заказ'],
    general: ['аэропорт', 'airport'] },
  { href: '/flights', title: 'Табло аэропорта Елизово', subtitle: 'Прилёты, вылеты, задержки',
    words: ['рейс', 'табло', 'вылет', 'прилет', 'самолет', 'авиабилет', 'flight'],
    general: ['аэропорт', 'airport'] },
  { href: '/accommodations', title: 'Жильё', subtitle: 'Гостиницы, базы, дома и квартиры',
    words: ['жиль', '=жить', '=жилье', 'гостиниц', 'отел', 'hotel', 'хостел', 'hostel', 'ночлег', 'ночева', 'переночев', 'остановит', 'квартир', 'апартамент'] },
  { href: '/car-rental', title: 'Аренда автомобилей', subtitle: 'Машина без водителя',
    words: ['автомобил', '=авто', '=машину', '=машина', '=машины', '=car'], general: ['прокат', 'аренд', 'rent'] },
  { href: '/gear', title: 'Аренда снаряжения', subtitle: 'Палатки, спальники, одежда',
    words: ['снаряж', 'палатк', 'спальник', 'рюкзак', 'gear'], general: ['прокат', 'аренд', 'rent'] },
  { href: '/weather', title: 'Погода на Камчатке', subtitle: 'Прогноз по часам и на неделю',
    words: ['погод', 'прогноз', 'температур', 'weather', 'forecast'] },
  { href: '/svodka', title: 'Сводка обстановки', subtitle: 'Предупреждения МЧС, вулканы, дороги',
    words: ['сводк', 'обстановк', 'предупрежден', 'мчс'] },
  { href: '/register', title: 'Регистрация в МЧС', subtitle: 'Данные группы и контроль возвращения',
    words: ['мчс'], general: ['регистрац', 'зарегистр'], also: ['групп', 'маршрут', 'турист', 'поход', 'выход'] },
  { href: '/auth/login', title: 'Вход в личный кабинет', subtitle: 'Войти или завести аккаунт',
    words: ['аккаунт', 'логин', 'личный кабинет', '=login'], general: ['=вход', '=войти', 'регистрац', 'зарегистр'] },
  { href: '/razreshenie-na-poseshchenie', title: 'Нужно ли разрешение', subtitle: 'Пропуска в парки и заказники',
    words: ['разрешен', 'пропуск', 'permit'] },
  { href: '/guides', title: 'Гиды Камчатки', subtitle: 'Аттестованные гиды',
    words: ['=гид', '=гиды', '=гида', '=гидом', '=гидов', 'проводник', 'guide'] },
  { href: '/events', title: 'События', subtitle: 'Гонки, фестивали, праздники',
    words: ['событи', 'мероприят', 'фестивал', 'гонк', 'event'] },
  { href: '/map', title: 'Карта Камчатки', subtitle: 'Места и маршруты, работает без связи',
    words: ['=карта', '=карту', '=карте', '=карты', '=map', 'офлайн', 'offline'] },
  { href: '/prepare', title: 'Подготовка к поездке', subtitle: 'Что взять и что проверить до выезда',
    words: ['подготов', 'одежд', 'одеват', 'чек-лист', 'чеклист'], general: ['=взять'] },
  { href: '/skolko-stoit-poezdka-na-kamchatku', title: 'Сколько стоит поездка', subtitle: 'Из чего складывается бюджет',
    words: ['бюджет'], general: ['=стоит', 'стоимост'] },
  { href: '/kogda-ehat-na-kamchatku', title: 'Когда ехать на Камчатку', subtitle: 'Сезоны по месяцам',
    words: [], general: ['=когда', 'сезон'] },
];

const MAX_SECTIONS = 2;

/** Слова, которые предмета не называют: рядом с ними общее слово остаётся главным. */
const FILLER: readonly string[] = [
  'сколько', 'лучше', 'нужно', 'надо', 'можно', '=мне', '=нам', '=себя', 'соб', 'есть', 'ехать', 'поехать', 'лететь', 'летать',
  'добра', 'доеха', 'поездк', 'путешеств', 'отпуск', 'отдых', 'камчатк', 'kamchatka', 'елизов', 'петропавловск', '=город', '=города', '=году',
];

const matches = (word: string, pattern: string) =>
  (pattern.startsWith('=') ? word === pattern.slice(1) : word.startsWith(pattern));
const anyOf = (word: string, patterns: readonly string[]) => patterns.some((p) => matches(word, p));

export function sectionsForQuery(query: string): SiteSection[] {
  const text = query.toLowerCase().replace(/ё/g, 'е').split(/[^a-zа-я0-9-]+/).filter(Boolean).join(' ')
    // «Без водителя» — прокат, а слово «водитель» само ведёт в трансфер.
    .replace(/(^| )без водител[а-я]*/g, '').trim();
  const words = text.split(' ').filter(Boolean);

  const score = (s: SiteSection): number => {
    const general = s.general ?? [];
    const own = words.filter((w) => anyOf(w, s.words)).length + s.words.filter((p) => p.includes(' ') && text.includes(p)).length;
    const generalHits = words.filter((w) => anyOf(w, general)).length;
    const foreign = words.some((w) => !QUERY_STOP_WORDS.has(w) && !/^\d+$/.test(w)
      && !anyOf(w, s.words) && !anyOf(w, general) && !anyOf(w, s.also ?? []) && !anyOf(w, FILLER));
    return own + (foreign ? 0 : generalHits);
  };

  return SITE_SECTIONS
    .map((s, i) => ({ s, i, score: score(s) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, MAX_SECTIONS)
    .map((x) => x.s);
}
