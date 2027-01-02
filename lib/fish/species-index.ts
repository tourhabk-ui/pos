/**
 * Лёгкая часть справочника рыб: имя, цвет, сезон и шаблоны слов (30.12).
 *
 * Карточке тура и маршрута нужно только это: подсветить вид в описании и
 * нарисовать сезонную сетку. Пока всё лежало в lib/fish-species.ts, на каждую
 * такую страницу ехали и полные разборы видов — 109 КБ текста, которого на ней
 * нет. Разборы остались там и нужны страницам /fish. Клиентские файлы берут
 * справочник отсюда — сторож tests/unit/client-weight.test.tsx.
 */
export interface FishCore {
  id: string;
  name: string;
  nameLatin: string;
  color: string;
  season: string;
  seasonMonths: number[]; // 1-12
  patterns: RegExp[];
}

// Цвета видов — текстом на кремовом и белом (сезонная сетка тура, карточки
// /fish): каждый держит ≥ 4,5:1 (аудит 02.10 — бирюза #16A085 давала 2,9).
export const FISH_CORE: FishCore[] = [
  {
    id: 'chavycha',
    name: 'Чавыча',
    nameLatin: 'Oncorhynchus tshawytscha',
    color: '#C1350A',
    season: '1 июня — 15 июля',
    seasonMonths: [6, 7],
    patterns: [/чавыч[аыуией]/gi],
  },
  {
    id: 'nerka',
    name: 'Нерка',
    nameLatin: 'Oncorhynchus nerka',
    color: '#C0392B',
    season: 'Июль — август',
    seasonMonths: [7, 8],
    patterns: [/нерк[аыуией]/gi, /нерку/gi],
  },
  {
    id: 'kizuch',
    name: 'Кижуч',
    nameLatin: 'Oncorhynchus kisutch',
    color: '#236FA0',
    season: 'Август — октябрь',
    seasonMonths: [8, 9, 10],
    patterns: [/кижуч[аыуией]?/gi],
  },
  {
    id: 'gorbuscha',
    name: 'Горбуша',
    nameLatin: 'Oncorhynchus gorbuscha',
    color: '#925D07',
    season: 'Июль — август',
    seasonMonths: [7, 8],
    patterns: [/горбуш[аыуией]/gi],
  },
  {
    id: 'keta',
    name: 'Кета',
    nameLatin: 'Oncorhynchus keta',
    color: '#1B7842',
    season: 'Июль — октябрь',
    seasonMonths: [7, 8, 9, 10],
    patterns: [/кет[аыуией]/gi],
  },
  {
    id: 'mikizha',
    name: 'Микижа',
    nameLatin: 'Oncorhynchus mykiss',
    color: '#8E44AD',
    season: 'Круглогодично (пик — май–июнь)',
    seasonMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    patterns: [/микиж[аыуией]/gi],
  },
  {
    id: 'kharius',
    name: 'Хариус',
    nameLatin: 'Thymallus arcticus',
    color: '#107360',
    season: 'Июнь — сентябрь',
    seasonMonths: [6, 7, 8, 9],
    patterns: [/хариус[аыуией]?/gi, /хариус(?![а-яё])/gi],
  },
  {
    id: 'kundzha',
    name: 'Кунджа',
    nameLatin: 'Salvelinus leucomaenis',
    color: '#107461',
    season: 'Июль — сентябрь',
    seasonMonths: [7, 8, 9],
    patterns: [/кундж[аыуией]/gi, /кунж[аыуией]/gi],
  },
  {
    id: 'golets',
    name: 'Голец',
    nameLatin: 'Salvelinus malma',
    color: '#1B7943',
    season: 'Круглогодично',
    seasonMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    patterns: [/голец(?![а-яё])/gi, /гольц[аыуией]?/gi, /гольца(?![а-яё])/gi, /гольц(?![а-яё])/gi],
  },
  {
    id: 'forel',
    name: 'Форель',
    nameLatin: 'Parasalmo mykiss · Parasalmo cf. clarkii',
    color: '#1D6FA5',
    season: 'Круглый год, зимой — подлёдная рыбалка',
    seasonMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    patterns: [/форел[ьяей]/gi, /форель(?![а-яё])/gi],
  },
  {
    id: 'losos',
    name: 'Лосось',
    nameLatin: 'Oncorhynchus spp.',
    color: '#9F5412',
    season: 'Май — октябрь (по видам)',
    seasonMonths: [5, 6, 7, 8, 9, 10],
    patterns: [/лосос[ьяей](?![а-яё])/gi, /лосос[ьея]/gi, /лососе(?![а-яё])/gi],
  },
  {
    id: 'krab',
    name: 'Краб',
    nameLatin: 'Paralithodes camtschaticus',
    color: '#C82919',
    season: 'Июнь — октябрь',
    seasonMonths: [6, 7, 8, 9, 10],
    patterns: [/краб[аыуией]?/gi, /краба(?![а-яё])/gi],
  },
  {
    id: 'paltus',
    name: 'Палтус',
    nameLatin: 'Hippoglossus stenolepis',
    color: '#5F6A6B',
    season: 'Июнь — сентябрь',
    seasonMonths: [6, 7, 8, 9],
    patterns: [/палтус[аыуией]?/gi, /палтуса(?![а-яё])/gi],
  },
  {
    id: 'treska',
    name: 'Треска',
    nameLatin: 'Gadus macrocephalus',
    color: '#5D6D6E',
    season: 'Круглогодично (пик — зима)',
    seasonMonths: [1, 2, 3, 11, 12],
    patterns: [/треск[аыуией]/gi],
  },
  {
    id: 'navaga',
    name: 'Навага',
    nameLatin: 'Eleginus gracilis',
    color: '#606A71',
    season: 'Ноябрь — март (подлёдная)',
    seasonMonths: [11, 12, 1, 2, 3],
    patterns: [/навага/gi, /навагу/gi, /наваги/gi],
  },
];

export const MONTH_SHORT = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

/**
 * Какие виды рыб упомянуты в тексте (заголовок + описание + программа тура).
 *
 * Та же связка «тур → рыба», что у ссылок в описании
 * (DescriptionWithFishLinks): паттерны единого справочника, никакого второго
 * списка видов. «Лосось» — зонтичное имя пяти видов: когда назван конкретный
 * вид, зонтик отбрасывается — он не добавляет информации, только раздувает
 * сезонную сетку.
 */
/**
 * Граница слова в шаблонах — `(?![а-яё])`, а не `\b`. В JavaScript `\b`
 * знает только латиницу: после кириллической буквы границы для него нет, и
 * `/голец\b/` не срабатывал НИКОГДА. Именительный «голец» не находился, и
 * блок «Когда какая рыба клюёт?» терял гольца на 8 турах из 10, где он
 * упомянут (замер на проде 29.09). Косвенные формы («гольца») ловил другой
 * шаблон — поэтому поломка выглядела как «у части туров гольца нет».
 */
/**
 * Имя места после слова места — «озеро Микижа», «р. Кижуч»: это топоним, а не
 * рыба. Тур ID104 (новогодний, без рыбалки) получал на карточке календарь
 * клёва и строку «в описании тура названы микижа» из-за «озера Микижа» в
 * программе дня 1 (#3487, 20.11). Снимается только слово с заглавной буквы
 * сразу после слова места: «рыбалка на микижу на озере» остаётся рыбой.
 */
const FISH_TOPONYM = /((?:[Оо]зер[оаеуы]?|[Оо]з\.|[Рр]ек[аиеуой]|[Рр]\.|[Рр]учей|[Рр]учья|[Бб]ухт[аыеуой]|[Зз]алив[аеу]?)\s+[«"]?)[А-ЯЁ][а-яё]+/g;

export function detectFishSpecies(text: string): FishCore[] {
  const bare = text.replace(FISH_TOPONYM, '$1');
  const found = FISH_CORE.filter(sp =>
    // Флаг g у паттернов делает test() статфульным (lastIndex) — сбрасываем.
    sp.patterns.some(p => new RegExp(p.source, p.flags.replace('g', '')).test(bare)),
  );
  const specific = found.filter(sp => sp.id !== 'losos');
  return specific.length > 0 ? specific : found;
}

/**
 * Месяцы сезона тура (1-12) по его датам начала и конца — для сверки с
 * календарём клёва (#3467). Сезон через Новый год («ноябрь — январь»)
 * переходит через декабрь; сезон в год и дольше — все двенадцать месяцев.
 * Дата не записана или не читается — null: сезона мы не знаем, и сверять
 * не с чем (§4.0), а не «сезон пуст».
 */
export function seasonMonthsBetween(
  start: string | Date | null | undefined,
  end: string | Date | null | undefined,
): number[] | null {
  const ym = (d: string | Date | null | undefined): { y: number; m: number } | null => {
    if (d instanceof Date) return Number.isNaN(d.getTime()) ? null : { y: d.getFullYear(), m: d.getMonth() + 1 };
    if (typeof d !== 'string') return null;
    const hit = /^(\d{4})-(\d{2})/.exec(d.trim());
    if (!hit) return null;
    const m = Number(hit[2]);
    return m >= 1 && m <= 12 ? { y: Number(hit[1]), m } : null;
  };
  const s = ym(start);
  const e = ym(end);
  if (!s || !e) return null;
  const span = (e.y - s.y) * 12 + (e.m - s.m);
  if (span < 0) return null;
  if (span >= 11) return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  return Array.from({ length: span + 1 }, (_, i) => ((s.m - 1 + i) % 12) + 1);
}

/**
 * Виды из текста тура, которых календарь справочника не показывает ни в один
 * месяц сезона тура. Случай #3467: зимняя подлёдная рыбалка называет хариуса
 * и кунжу, а календарь даёт им июнь–сентябрь и июль–сентябрь. Кто прав, Ведар
 * не знает: календарь — общий справочник клёва, а что ловится в туре, говорит
 * оператор. Поэтому расхождение не прячется, а называется словами.
 */
export function speciesOutsideMonths<T extends { seasonMonths: number[] }>(species: T[], months: number[] | null): T[] {
  if (!months || months.length === 0) return [];
  return species.filter(sp => !sp.seasonMonths.some(m => months.includes(m)));
}
