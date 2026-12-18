/**
 * Планер Ведара 2.0, этап 1 (слово владельца «го», 18.12): фраза о поездке
 * разбирается правилами, без модели.
 *
 * Поле «Расскажите Кузьмичу о поездке» над анкетой должно собирать план
 * быстро и одинаково, даже когда модель /api/planner/chat не ответила.
 * Здесь — только то, что сказано словами: длительность, месяц или
 * «выходные», состав, местный житель, интересы, бюджет, спокойный темп.
 * Чего в тексте нет — null: даты без длительности и месяца не выдумываются.
 *
 * Без серверных зависимостей: модуль читает и экран, и тесты.
 */
import { parseInterestWords } from '@/lib/planner/interest-words';
import { parseTravelPreferences } from '@/lib/planner/travel-style-words';

export type BudgetTierName = 'economy' | 'comfort' | 'premium';

export interface TripRequest {
  /** Календарных дней поездки, считая первый и последний. */
  days: number | null;
  /** Месяц 1–12. */
  month: number | null;
  /** Явный год рядом с месяцем. */
  year: number | null;
  weekend: boolean;
  adults: number | null;
  /** Возрасты детей; null внутри — ребёнок назван без возраста. */
  childAges: Array<number | null>;
  local: boolean;
  /** Ключи плиток экрана: volcano, hot_spring, sea, boat_trip… */
  interests: string[];
  budgetRub: number | null;
  budgetTier: BudgetTierName | null;
  relaxed: boolean;
  restDays: number | null;
  travelStyle: 'self' | 'operator' | 'mixed' | null;
  wantsOcean: boolean;
}

const NUM_WORDS: Record<string, number> = {
  один: 1, одну: 1, два: 2, две: 2, три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7,
  восемь: 8, девять: 9, десять: 10, одиннадцать: 11, двенадцать: 12, тринадцать: 13, четырнадцать: 14,
};
const NUM = '(\\d{1,2}|' + Object.keys(NUM_WORDS).join('|') + ')';

function toNum(raw: string | undefined): number | null {
  if (!raw) return null;
  if (/^\d{1,2}$/.test(raw)) return Number(raw);
  return NUM_WORDS[raw] ?? null;
}

const MONTHS: Array<[RegExp, number]> = [
  [/январ/, 1], [/феврал/, 2], [/март/, 3], [/апрел/, 4], [/ма[йяе]\b/, 5], [/июн/, 6],
  [/июл/, 7], [/август/, 8], [/сентябр/, 9], [/октябр/, 10], [/ноябр/, 11], [/декабр/, 12],
];

function parseDays(t: string): number | null {
  // «2 дня отдыха» — дни отдыха, а не длина поездки.
  t = t.replace(/(\d{1,2}|[а-яё]+)\s+(?:дн(?:я|ей|ь)|день)\s+(?:на\s+)?отдых\S*/g, ' ').replace(/отдых[а-яё]*\s+(\d{1,2}|[а-яё]+)\s+(?:дн(?:я|ей|ь)|день)/g, ' ');
  const m = t.match(new RegExp(`(?:^|[^а-яё\\d])${NUM}\\s*(?:дн(?:я|ей|ь)|сут(?:ок|ки))(?![а-яё])`))
    ?? t.match(new RegExp(`(?:^|[^а-яё])на\\s+${NUM}\\s*(?:дн|сут)`));
  const n = toNum(m?.[1]);
  if (n != null && n >= 1 && n <= 30) return n;
  if (/(^|[^а-яё])(?:на\s+)?недел[юяи](?![а-яё])/.test(t)) return 7;
  if (/(^|[^а-яё])(?:на\s+)?две\s+недели/.test(t)) return 14;
  return null;
}

function parseAdults(t: string): number | null {
  if (/(^|[^а-яё])(вдвоём|вдвоем|в\s+двоём|в\s+двоем|пара\b|парой|с\s+(женой|мужем|девушкой|парнем))/.test(t)) return 2;
  if (/(^|[^а-яё])(один|одна|в\s+одиночку|соло)(?![а-яё])/.test(t) && !/один\s+день|одна\s+ночь/.test(t)) return 1;
  if (/(^|[^а-яё])(втроём|втроем|трое)(?![а-яё])/.test(t)) return 3;
  if (/(^|[^а-яё])(вчетвером|четверо)(?![а-яё])/.test(t)) return 4;
  const m = t.match(new RegExp(`(?:^|[^а-яё\\d])${NUM}\\s*(?:взросл\\S*|человек[а]?|чел\\b|турист\\S*)`))
    ?? t.match(new RegExp(`нас\\s+${NUM}(?![а-яё\\d])`));
  const n = toNum(m?.[1]);
  if (n != null && n >= 1 && n <= 30) return n;
  if (/(^|[^а-яё])(семьёй|семьей|с\s+семьёй|с\s+семьей)(?![а-яё])/.test(t)) return 2;
  return null;
}

function parseChildren(t: string): Array<number | null> {
  if (!/(^|[^а-яё])(реб[её]н|дет(и|ей|ьми|ям|ьми)|малыш|сын|доч)/.test(t)) return [];
  const countM = t.match(new RegExp(`(?:^|[^а-яё\\d])${NUM}\\s*(?:дет(?:ей|ьми|и)|реб[её]нк\\S*)`));
  let count = toNum(countM?.[1]) ?? 1;
  if (count < 1 || count > 5) count = 1;
  const ageM = t.match(/реб[её]н\S*\s+(\d{1,2})\s*(?:лет|год|года)/)
    ?? t.match(/(\d{1,2})\s*[- ]?\s*(?:летн|года|лет)\S*\s+(?:реб|сын|доч)/)
    ?? t.match(/(?:сын|доч)\S*\s+(\d{1,2})\s*(?:лет|год|года)/);
  const age = ageM ? Number(ageM[1]) : null;
  const ages: Array<number | null> = Array.from({ length: count }, () => null);
  if (age != null && age >= 0 && age <= 17) ages[0] = age;
  return ages;
}

function parseBudget(t: string): number | null {
  const k = t.match(/(\d+(?:[.,]\d+)?)\s*(?:к|тыс\S*)(?![а-яё])/);
  if (k) return Math.round(Number(k[1].replace(',', '.')) * 1000);
  const full = t.match(/(\d{1,3}(?:[\s\u00a0]\d{3})+|\d{4,7})\s*(?:₽|руб\S*|р\b)?/);
  if (full && (/бюджет|₽|руб/.test(t) || /\d[\s\u00a0]\d{3}/.test(full[1]))) {
    const n = Number(full[1].replace(/[\s\u00a0]/g, ''));
    if (n >= 1000) return n;
  }
  return null;
}

function parseTier(t: string, budget: number | null, people: number): BudgetTierName | null {
  if (/эконом|дёшев|дешев|подешевле|бюджетн|недорог/.test(t)) return 'economy';
  if (/премиум|люкс|дорог\S*\s+отел/.test(t)) return 'premium';
  if (/комфорт/.test(t)) return 'comfort';
  if (budget != null && people > 0) {
    // Грубое правило только для уровня жилья-пожелания: до 40 тыс. на
    // человека — эконом, от 150 тыс. — премиум. Цену это не меняет.
    const per = budget / people;
    if (per <= 40000) return 'economy';
    if (per >= 150000) return 'premium';
    return 'comfort';
  }
  return null;
}

const TILE_OF: Record<string, string> = { thermal: 'hot_spring' };
const KNOWN_TILES = new Set(['volcano', 'hot_spring', 'geyser', 'sea', 'mountain', 'river', 'trekking', 'fishing', 'helicopter', 'bears', 'snowmobile', 'boat_trip']);

export function parseTripRequest(raw: string): TripRequest {
  const t = (raw || '').toLowerCase().replace(/ё/g, 'ё').trim();
  const weekend = /(^|[^а-яё])выходн/.test(t);
  let days = parseDays(t);
  if (days == null && weekend) days = 2;

  let month: number | null = null;
  for (const [re, m] of MONTHS) if (re.test(t)) { month = m; break; }
  const yearM = t.match(/(?:^|\D)(20\d{2})(?:\D|$)/);
  const year = yearM ? Number(yearM[1]) : null;

  const adults = parseAdults(t);
  const childAges = parseChildren(t);
  const local = /(^|[^а-яё])(живу|живём|живем|местн\S*|я\s+из\s+петропавловск\S*|мы\s+из\s+петропавловск\S*)/.test(t);

  const interests = [...new Set(parseInterestWords(t).map((k) => TILE_OF[k] ?? k))].filter((k) => KNOWN_TILES.has(k));
  if (/(^|[^а-яё])(побережь|пляж|халактыр|бухт)/.test(t) && !interests.includes('sea')) interests.push('sea');
  const wantsOcean = interests.includes('boat_trip') || interests.includes('sea');

  const budgetRub = parseBudget(t);
  const people = (adults ?? 2) + childAges.length;
  const budgetTier = parseTier(t, budgetRub, people);
  const relaxed = /(спокойн|неспешн|без\s+жести|без\s+сложн\S*\s+восхожд|размеренн|расслаб|без\s+нагруз|лёгк\S*\s+темп|легк\S*\s+темп)/.test(t);
  const prefs = parseTravelPreferences(t);

  return {
    days, month, year, weekend, adults, childAges, local, interests,
    budgetRub, budgetTier, relaxed, restDays: prefs.restDays, travelStyle: prefs.travelStyle, wantsOcean,
  };
}

function iso(y: number, m: number, d: number): string {
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
}
function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * Даты поездки из разбора. `today` — сегодня по Камчатке.
 *  • месяц назван — с 1-го числа ближайшего такого месяца, который ещё не
 *    начался (или сегодня, если сегодня 1-е);
 *  • «выходные» — ближайшая суббота (сегодня, если сегодня суббота);
 *  • только длительность — со дня через 30 дней, как у ссылки `?days=`.
 * Длительность не названа — null: даты не выдумываем.
 */
export function requestDates(r: Pick<TripRequest, 'days' | 'month' | 'year' | 'weekend' | 'local'>, today: string): { arrival: string; departure: string } | null {
  const days = r.days;
  if (days == null || days < 1) return null;
  let arrival: string;
  if (r.month != null) {
    const ty = Number(today.slice(0, 4));
    let y = r.year ?? ty;
    const first = iso(y, r.month, 1);
    if (r.year == null && first < today) {
      const tm = Number(today.slice(5, 7));
      if (tm === r.month) y = ty; else y = ty + 1;
    }
    arrival = iso(y, r.month, 1);
    if (arrival < today) arrival = today;
    const len = Math.min(days, daysInMonth(y, r.month) - Number(arrival.slice(8, 10)) + 1);
    return { arrival, departure: addDays(arrival, Math.max(r.local ? 0 : 1, len - 1)) };
  }
  if (r.weekend) {
    const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 вс … 6 сб
    const toSat = (6 - dow + 7) % 7;
    arrival = addDays(today, toSat);
    return { arrival, departure: addDays(arrival, Math.max(1, days - 1)) };
  }
  arrival = addDays(today, 30);
  return { arrival, departure: addDays(arrival, Math.max(r.local ? 0 : 1, days - 1)) };
}

export interface PlannerPreset {
  id: 'aug7' | 'kid5' | 'local';
  label: string;
  phrase: string;
}

/** Три быстрых запроса из согласованного макета 18.12. */
export const PLANNER_PRESETS: readonly PlannerPreset[] = [
  { id: 'aug7', label: '7 дней · август · вдвоём · 150к', phrase: '7 дней в августе вдвоём, вулканы и океан, без жести, бюджет 150к' },
  { id: 'kid5', label: '5 дней · с ребёнком · спокойно', phrase: '5 дней с ребёнком 7 лет, спокойно, без сложных восхождений' },
  { id: 'local', label: 'Живу на Камчатке · выходные', phrase: 'Живу на Камчатке, хочу выбраться на выходные' },
];
