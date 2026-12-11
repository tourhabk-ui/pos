/**
 * Автобусы от аэропорта Елизово — только рейсы, у которых заезд в аэропорт
 * подтверждён официальным источником. Владелец 06.12.2026: «делать и постоянно
 * сверять»; ежедневная сверка сравнивает ЭТОТ файл с источниками из `source`.
 *
 * Правила файла:
 *  - Время попадает сюда только если оно прочитано в источнике без сомнений.
 *    Нечитаемое или двусмысленное — не пишется (никаких догадок).
 *  - У маршрута без найденного официального расписания времён нет вообще;
 *    страница говорит «расписание уточняйте в Минтрансе».
 *  - Время в таблицах — отправление от начальной точки направления, а не время
 *    захода в аэропорт: в расписании Минтранса его нет, и мы его не вычисляем.
 *  - Данные статичные, с датой проверки (`checked_at`). Это не наличие мест и
 *    не живой кэш.
 *
 * Правка расписания = правка этого файла + `checked_at` + `valid_from`.
 */

export type BusDayType = 'weekday' | 'weekend';

export type BusSourceKind =
  /** Официальная новость Минтранса Камчатского края на kam-kray.ru (таблица картинкой). */
  | 'mintrans_news_image'
  /** Пересказ сообщения Минтранса в СМИ — официальной копии на kam-kray.ru не найдено. */
  | 'media_citing_mintrans'
  /** Страница аэропорта (по её словам, информация предоставлена Минтрансом). */
  | 'airport_page';

export interface BusSource {
  kind: BusSourceKind;
  /** Подпись ссылки на странице. */
  label: string;
  url: string;
}

export interface BusDirection {
  id: string;
  from: string;
  to: string;
  /** Отправление в формате ЧЧ:ММ, по возрастанию. Пустой список не допускается. */
  times: Record<BusDayType, readonly string[]>;
  /** Что именно показывают времена и чего в расписании нет. */
  note?: string;
}

export interface BusTravel {
  to: string;
  /** Время в пути от аэропорта по данным страницы аэропорта — как написано. */
  duration: string;
}

export interface AirportBusRoute {
  id: string;
  /** Как номер пишет Минтранс. */
  number: string;
  title: string;
  /** timetable — есть официальные времена; travel_only — только время в пути. */
  kind: 'timetable' | 'travel_only';
  /** ISO-дата начала действия расписания; null — источник её не называет. */
  valid_from: string | null;
  /** ISO-дата, когда расписание в источнике сверено с этим файлом. */
  checked_at: string;
  source: BusSource;
  /** Дополнительные источники для сверки (не для показа времён). */
  also_seen_in?: readonly BusSource[];
  /** Оговорка про заезд в аэропорт и выходные. */
  airport_note: string;
  directions: readonly BusDirection[];
  travel?: readonly BusTravel[];
  /** Откуда взято время в пути и как назван маршрут там (если не совпадает с номером выше). */
  travel_note?: string;
}

export const AIRPORT_BUSES_CHECKED_AT = '2026-12-06';

export const MINTRANS_PHONE_DISPLAY = '8 (4152) 42-61-27, доб. 3351 или 3353';
export const MINTRANS_PHONE_TEL = '+74152426127,3351';
export const MINTRANS_URL = 'https://www.kam-kray.ru/news/43820-avtobus-104k-na-kamchatke-perehodit-na-novoe-raspisanie.html';

const AIRPORT_PAGE_RU: BusSource = {
  kind: 'airport_page',
  label: 'Страница аэропорта «Общественный транспорт»',
  url: 'https://pkc.aero/how-to-get/from/bus/?all=from-intercity-buses',
};

export const AIRPORT_BUS_ROUTES: readonly AirportBusRoute[] = [
  {
    id: '104k',
    number: '104к',
    title: 'Петропавловск-Камчатский — Елизово',
    kind: 'timetable',
    valid_from: '2026-07-06',
    checked_at: AIRPORT_BUSES_CHECKED_AT,
    source: {
      kind: 'mintrans_news_image',
      label: 'Минтранс Камчатского края: расписание №104к с 06.07.2026',
      url: MINTRANS_URL,
    },
    also_seen_in: [AIRPORT_PAGE_RU],
    airport_note:
      'Заезжают в аэропорт не все рейсы — только те, что отмечены в расписании звёздочкой (на автобусе — табличка «Аэропорт»). Ниже только они.',
    directions: [
      {
        id: 'from-petropavlovsk',
        from: 'Петропавловска-Камчатского',
        to: 'Елизово, с заездом в аэропорт',
        times: {
          weekday: [
            '07:30', '07:45', '08:15', '09:00', '10:00', '11:00', '12:00', '13:00',
            '14:00', '15:00', '15:50', '16:45', '17:30', '18:20', '19:20', '20:35',
          ],
          weekend: [
            '07:20', '08:20', '09:20', '10:40', '11:40', '12:40', '14:00', '15:00',
            '16:00', '17:20', '18:20', '19:20', '20:30',
          ],
        },
        note: 'Время — отправление из Петропавловска-Камчатского; время захода в аэропорт в расписании не указано.',
      },
      {
        id: 'from-elizovo',
        from: 'Елизово',
        to: 'Петропавловск-Камчатский, с заездом в аэропорт',
        times: {
          weekday: [
            '06:40', '07:35', '08:20', '09:05', '10:00', '11:00', '12:00', '13:00',
            '14:00', '15:00', '16:00', '16:45', '17:35', '18:25', '19:15', '20:00',
          ],
          weekend: [
            '06:50', '07:50', '09:55', '11:00', '12:25', '13:20', '14:20', '15:40',
            '16:40', '17:40', '19:00', '20:00', '21:10',
          ],
        },
        note: 'Время — отправление из Елизово; время захода в аэропорт в расписании не указано.',
      },
    ],
    travel: [
      { to: 'Елизово', duration: '5–10 минут' },
      { to: '10 км (автостанция)', duration: '25–30 минут' },
      { to: 'Центральный рынок, Петропавловск-Камчатский', duration: '35–55 минут' },
    ],
    travel_note: 'Время в пути — со страницы аэропорта, где маршрут назван №104.',
  },
  {
    id: '105',
    number: '105',
    title: '10 км (Петропавловск-Камчатский) — Елизово',
    kind: 'timetable',
    valid_from: '2026-12-07',
    checked_at: AIRPORT_BUSES_CHECKED_AT,
    source: {
      kind: 'media_citing_mintrans',
      label: 'ИА «Кам 24» со ссылкой на Минтранс: расписание №105 с 07.12.2026',
      url: 'https://kam24.ru/news/main/20261204/134846.html',
    },
    also_seen_in: [
      {
        kind: 'media_citing_mintrans',
        label: 'KamchatkaMedia со ссылкой на Минтранс',
        url: 'https://kamchatkamedia.ru/news/2704138/',
      },
    ],
    airport_note:
      'Через аэропорт идут только первые утренние рейсы в будни: 6:30 от 10 км и 7:30 из Елизово. Остальные рейсы и выходные в сообщении Минтранса с заездом в аэропорт не названы. Официальной копии на kam-kray.ru пока нет.',
    directions: [
      {
        id: 'from-10km',
        from: '10 км (Петропавловск-Камчатский)',
        to: 'Елизово, через аэропорт',
        times: { weekday: ['06:30'], weekend: [] },
        note: 'Только рейс будней; в выходные рейс через аэропорт не назван.',
      },
      {
        id: 'from-elizovo',
        from: 'Елизово',
        to: '10 км (Петропавловск-Камчатский), через аэропорт',
        times: { weekday: ['07:30'], weekend: [] },
        note: 'Только рейс будней; в выходные рейс через аэропорт не назван.',
      },
    ],
  },
  {
    id: '102',
    number: '102',
    title: '10 км (Петропавловск-Камчатский) — Елизово',
    kind: 'travel_only',
    valid_from: null,
    checked_at: AIRPORT_BUSES_CHECKED_AT,
    source: AIRPORT_PAGE_RU,
    airport_note:
      'Официального расписания с отметкой о заезде в аэропорт на kam-kray.ru не найдено: показываем только время в пути со страницы аэропорта.',
    directions: [],
    travel: [
      { to: 'Елизово', duration: '5–10 минут' },
      { to: '10 км (Петропавловск-Камчатский)', duration: '35–45 минут' },
    ],
    travel_note: 'Время в пути — со страницы аэропорта.',
  },
  {
    id: '120',
    number: '120',
    title: 'Аэропорт — Елизово — Вилючинск',
    kind: 'timetable',
    valid_from: null,
    checked_at: AIRPORT_BUSES_CHECKED_AT,
    source: {
      kind: 'airport_page',
      label: 'Страница аэропорта «Общественный транспорт» (по данным Минтранса)',
      url: 'https://pkc.aero/en/how-to-get/from/bus/?all=from-intercity-buses',
    },
    airport_note: 'Время в пути от аэропорта: до Елизово 10–20 минут, до Вилючинска 1 час 30–35 минут.',
    directions: [
      {
        id: 'from-airport',
        from: 'аэропорта Елизово',
        to: 'Вилючинск (через Елизово)',
        times: {
          weekday: ['08:50', '10:00', '14:20', '17:20', '18:10'],
          weekend: ['09:30', '12:40', '16:20'],
        },
        note: 'Время — отправление от аэропорта. Рейсы из Вилючинска и Елизово на странице аэропорта не приведены.',
      },
    ],
    travel: [
      { to: 'Елизово', duration: '10–20 минут' },
      { to: 'Вилючинск', duration: '1 час 30–35 минут' },
    ],
    travel_note: 'Русская версия страницы аэропорта пишет 1 час 35 минут, английская — 1 час 30 минут.',
  },
];

/** Маршруты, показанные в одной строке под табло /flights. */
export function airportBusNumbersLabel(): string {
  return [...AIRPORT_BUS_ROUTES]
    .sort((a, b) => parseInt(a.number, 10) - parseInt(b.number, 10))
    .map((r) => r.number)
    .join(', ');
}

/** «06.12.2026» из ISO-даты. */
export function formatRuDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) throw new Error(`Некорректная дата: ${iso}`);
  return `${m[3]}.${m[2]}.${m[1]}`;
}
