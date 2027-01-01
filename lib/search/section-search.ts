import { QUERY_STOP_WORDS } from '@/lib/search/query-words';

/**
 * Разделы сайта в поиске шапки (01.01). `/api/search` ищет туры, места и
 * маршруты, и «трансфер из аэропорта», «где жить», «погода» отвечали «Ничего
 * не найдено» — при живых разделах. Список на устройстве: раздел виден сразу,
 * до ответа сервера и при его сбое.
 *
 * `words` — о чём раздел: начала слов; со знаком «=» — слово целиком («авто»,
 * но не «автобус»); с пробелом — оборот целиком. `general` — общие слова
 * («стоит», «когда», «аэропорт»): наверх они поднимают раздел, только когда в
 * запросе нет другого предмета. «Сколько стоит поездка» — бюджет первым;
 * «сколько стоит тур на вулкан» — сперва туры, бюджет под ними. Незнакомое
 * слово поэтому не прячет раздел, а лишь опускает его ниже найденного.
 * `also` — слова, которые для этого раздела не чужие. Разделов не больше двух:
 * человек ищет и туры тоже.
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
    words: ['трансфер', 'transfer', 'такси', 'taxi', 'автобус', 'вахтов', 'довез', 'подвез', '=водитель', '=водителем', '=водителя', 'из аэропорта', 'до аэропорта'],
    general: ['аэропорт', 'airport'], also: ['встре'] },
  { href: '/flights', title: 'Табло аэропорта Елизово', subtitle: 'Прилёты, вылеты, задержки',
    words: ['рейс', 'табло', 'вылет', 'прилет', 'самолет', 'авиабилет', 'flight'],
    general: ['аэропорт', 'airport'], also: ['расписан', 'задерж', 'отмен'] },
  { href: '/accommodations', title: 'Жильё', subtitle: 'Гостиницы, базы, дома и квартиры',
    words: ['жиль', '=жить', '=жилье', 'гостиниц', 'отел', 'hotel', 'хостел', 'hostel', 'ночлег', 'ночева', 'переночев', 'остановит', 'квартир', 'апартамент'] },
  { href: '/car-rental', title: 'Аренда автомобилей', subtitle: 'Машина без водителя',
    words: ['автомобил', '=авто', 'машин', '=car'], general: ['прокат', 'аренд', 'rent'] },
  { href: '/gear', title: 'Аренда снаряжения', subtitle: 'Палатки, спальники, одежда',
    words: ['снаряж', 'палатк', 'палаток', 'спальник', 'рюкзак', 'gear'], general: ['прокат', 'аренд', 'rent'], also: ['одежд', 'куртк', 'курток', 'ботин'] },
  { href: '/weather', title: 'Погода на Камчатке', subtitle: 'Прогноз по часам и на неделю',
    words: ['погод', 'прогноз', 'температур', 'weather', 'forecast'] },
  { href: '/svodka', title: 'Сводка обстановки', subtitle: 'Предупреждения МЧС, вулканы, дороги',
    words: ['сводк', 'обстановк', 'предупрежден', 'мчс'] },
  { href: '/register', title: 'Регистрация в МЧС', subtitle: 'Данные группы и контроль возвращения',
    words: ['мчс'], general: ['регистрац', 'зарегистр'], also: ['групп', 'маршрут', 'турист', 'поход', 'выход'] },
  { href: '/auth/login', title: 'Вход в личный кабинет', subtitle: 'Войти или завести аккаунт',
    words: ['аккаунт', 'логин', 'кабинет', '=login'], general: ['=вход', '=войти', 'регистрац', 'зарегистр'] },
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
    words: [], general: ['=когда', 'сезон'],
    also: ['январ', 'феврал', 'март', 'апрел', '=май', '=мая', '=мае', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр', 'зим', '=лето', '=летом', 'весн', 'осен'] },
];

const MAX_SECTIONS = 2;

/** Слова, которые предмета не называют: рядом с ними общее слово остаётся главным. */
const FILLER: readonly string[] = [
  'сколько', 'лучше', 'нужно', 'надо', 'можно', '=мне', '=нам', '=себя', 'соб', 'есть', 'ехать', 'поехать', 'поед', 'приех', 'приед', 'приезж', 'съезд', 'лететь', 'летать', 'прилет', 'прилеч',
  'добра', 'доеха', 'поездк', 'путешеств', 'отпуск', 'отдых', 'камчатк', 'kamchatka', 'елизов', 'петропавловск', '=город', '=города', '=городе', '=году',
  'сутк', 'недел', '=день', '=дня', '=дней', 'месяц',
];

const matches = (word: string, pattern: string) =>
  (pattern.startsWith('=') ? word === pattern.slice(1) : word.startsWith(pattern));
const anyOf = (word: string, patterns: readonly string[]) => patterns.some((p) => matches(word, p));

export interface SectionMatch {
  /** Запрос — об этом разделе: выше найденных туров и мест. */
  first: SiteSection[];
  /** В запросе есть и другой предмет: под найденным. */
  after: SiteSection[];
}

export function sectionsForQuery(query: string): SectionMatch {
  const text = query.toLowerCase().replace(/ё/g, 'е').split(/[^a-zа-я0-9-]+/).filter(Boolean).join(' ')
    // «Без водителя» — прокат, а слово «водитель» само ведёт в трансфер.
    .replace(/(^| )без водителя?(?= |$)/g, '')
    // «Машина под заказ» — это и есть трансфер.
    .replace(/(машин|авто|транспорт)[а-я]*( [^ ]+)* под заказ/g, '$& трансфер').trim();
  const words = text.split(' ').filter(Boolean);

  const scored = SITE_SECTIONS.map((section, i) => {
    const general = section.general ?? [];
    const own = words.filter((w) => anyOf(w, section.words)).length
      + section.words.filter((p) => p.includes(' ') && ` ${text} `.includes(` ${p} `)).length;
    const generalHits = words.filter((w) => anyOf(w, general)).length;
    const foreign = words.some((w) => !QUERY_STOP_WORDS.has(w) && !/^\d+$/.test(w)
      && !anyOf(w, section.words) && !anyOf(w, general) && !anyOf(w, section.also ?? []) && !anyOf(w, FILLER));
    return { section, i, first: own + (foreign ? 0 : generalHits), any: own + generalHits };
  });

  const first = scored.filter((x) => x.first > 0)
    .sort((a, b) => b.first - a.first || a.i - b.i)
    .slice(0, MAX_SECTIONS);
  const after = scored.filter((x) => x.first === 0 && x.any > 0)
    .sort((a, b) => b.any - a.any || a.i - b.i)
    .slice(0, MAX_SECTIONS - first.length);
  return { first: first.map((x) => x.section), after: after.map((x) => x.section) };
}
