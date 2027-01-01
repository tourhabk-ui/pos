/**
 * ПОИСК · туры по свободной строке — для поиска в шапке (`/api/search`) и
 * блока «Туры по запросу» на `/routes` (аудит П7, находки #1/#97/#106/#111).
 *
 * Это НЕ новый движок подбора (§4, «три движка»): здесь нет своего SQL и
 * своего ранжирования. Строка разбирается на два фильтра, которые уже умеет
 * `queryMarketplaceTours` (`lib/search/tour-search`), и выдача двух вызовов
 * склеивается без повторов:
 *
 *   1. `search`        — ILIKE по названию и описанию, как в каталоге;
 *   2. `activity_type` — если слово запроса называет вид активности
 *                        единого словаря `lib/tours/labels` («рыбалка» →
 *                        `fishing`, «сплав» → `rafting`).
 *
 * Зачем второй фильтр. Замер 24.09 на живых турах: «рыбалка» по названию и
 * описанию находит три тура из семи рыболовных — у остальных в тексте
 * «рыболовный тур», «рыбалки», «семейный отдых». Турист, набравший вид
 * отдыха, ищет вид отдыха, а не подстроку.
 *
 * Сопоставление с подписью — по основе слова, а не по равенству: «рыбалку»,
 * «рыбалкой», «сплавы» — один и тот же запрос. Основа — слово без двух
 * последних букв, не короче четырёх; слова короче четырёх букв не
 * сопоставляются вовсе («тур», «на» подошли бы к половине словаря).
 */

import { ACTIVITY_LABELS, ACTIVITY_SHORT } from '@/lib/tours/labels';
// Основа — общая с фильтром get_tours и search коннектора (29.10).
import { normRu } from './fuzzy';
import { searchTerms, sopkaTerms, stemRu } from './query-words';
import { tourFitsPlan, tourQueryPlan } from './tour-query-plan';
import {
  MarketplaceToursQuerySchema,
  queryMarketplaceTours,
  type MarketplaceTourRow,
} from './tour-search';

const MIN_WORD = 4;

function words(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .split(/[^a-zа-я0-9]+/i)
    .filter(w => w.length >= MIN_WORD);
}


/**
 * Какие `activity_type` называет строка запроса. Пустой массив — ни одного;
 * это не отказ, а «вид активности в запросе не назван».
 */
export function activityTypesForQuery(q: string): string[] {
  const stems = words(q).map(stemRu);
  if (stems.length === 0) return [];
  const out: string[] = [];
  const dicts = [ACTIVITY_LABELS, ACTIVITY_SHORT];
  const keys = new Set<string>([...Object.keys(ACTIVITY_LABELS), ...Object.keys(ACTIVITY_SHORT)]);
  for (const key of keys) {
    const labelWords = dicts.flatMap(d => (d[key] ? words(d[key]) : []));
    if (labelWords.some(lw => stems.some(s => lw.startsWith(s)))) out.push(key);
  }
  return out;
}

/**
 * Живые туры витрины по строке запроса: сначала названные запросом (название
 * или главное место), затем упомянувшие его в описании, затем совпавшие видом
 * активности. Отказ БД не глушится — бросает вызывающему,
 * и тот обязан назвать его (§4.0), а не показать «туров нет».
 */
export async function findToursForQuery(q: string, limit: number): Promise<MarketplaceTourRow[]> {
  return (await findToursForQueryCounted(q, limit)).tours;
}

/**
 * Запрос нашёлся только в описании: ни название тура, ни его главное место его
 * не называют (#4937). По «авач» первым стоял тур на Мыс Маячный — Авачинская
 * бухта у него в тексте. Опечатку в описании не ищут, поэтому тур, найденный
 * похожим словом в названии, сюда не попадает.
 */
function onlyMentioned(t: MarketplaceTourRow, text: string): boolean {
  const named = normRu(`${t.title} ${t.main_place_name ?? ''}`);
  const terms = searchTerms(text);
  const sopka = sopkaTerms(terms);
  const inName = (w: string, i: number) => named.includes(normRu(w)) || (sopka[i] && (named.includes('вулкан') || t.location_type === 'volcano'));
  if (named.includes(normRu(text)) || terms.every(inName)) return false;
  return (t.description ?? '').toLowerCase().includes(text.toLowerCase());
}

/** Потолок одного запроса витрины (MarketplaceToursQuerySchema.limit). */
const COUNT_PAGE = 100;

/**
 * То же, плюс сколько туров совпало всего (ревью 29.10): блок на /routes
 * режет выдачу до нескольких строк, и турист должен видеть «показано N из
 * M», а не догадываться. Совпадения текстом и видом складываются без
 * повторов. Если хоть одна выдача упёрлась в потолок страницы, точного
 * числа нет — `total: null` («не знаем»), а не заниженная цифра (§4.0).
 */
export async function findToursForQueryCounted(
  q: string,
  limit: number,
): Promise<{ tours: MarketplaceTourRow[]; total: number | null }> {
  const text = q.trim();
  if (!text) return { tours: [], total: 0 };
  const base = { limit: COUNT_PAGE, sort: 'recommended' as const };
  const find = (filter: { search?: string; activity_type?: string; offset?: number }) =>
    queryMarketplaceTours(MarketplaceToursQuerySchema.parse({ ...base, ...filter }));
  // «Зимние туры», «рыбалка в феврале»: предмет ищется без слов о времени, а
  // время и длина сверяются с полями тура (lib/search/tour-query-plan).
  const plan = tourQueryPlan(text);
  const subject = plan.rest;
  // Время отсеивает уже прочитанное, поэтому читаются все страницы: иначе тур
  // за первой сотней не был бы ни показан, ни посчитан.
  const findAll = async (filter: { search?: string; activity_type?: string }) => {
    const first = await find(filter);
    const tours = [...first.tours];
    while (plan.narrowed && tours.length < first.total) {
      const next = await find({ ...filter, offset: tours.length });
      if (next.tours.length === 0) break;
      tours.push(...next.tours);
    }
    return { tours, total: first.total };
  };
  const [byText, bySubject, ...byKind] = await Promise.all([
    findAll({ search: text }),
    plan.narrowed ? findAll(subject ? { search: subject } : {}) : null,
    ...activityTypesForQuery(subject).map((activity_type) => findAll({ activity_type })),
  ]);
  // Внутри каждой группы порядок витрины прежний: он пришёл из запроса.
  const namedFirst = (tours: readonly MarketplaceTourRow[], words: string) => {
    const mentioned = tours.filter((t) => onlyMentioned(t, words));
    return [...tours.filter((t) => !mentioned.includes(t)), ...mentioned];
  };
  const fits = (tours: readonly MarketplaceTourRow[]) => tours.filter((t) => tourFitsPlan(t, plan) === true);
  const results = [
    { total: byText.total, read: byText.tours.length, tours: namedFirst(byText.tours.filter((t) => tourFitsPlan(t, plan) !== false), text) },
    ...(bySubject ? [{ total: bySubject.total, read: bySubject.tours.length, tours: fits(subject ? namedFirst(bySubject.tours, subject) : bySubject.tours) }] : []),
    ...byKind.map((r) => ({ total: r.total, read: r.tours.length, tours: fits(r.tours) })),
  ];
  const seen = new Set<string>();
  const out: MarketplaceTourRow[] = [];
  let capped = false;
  for (const r of results) {
    if (r.total > r.read) capped = true;
    for (const t of r.tours) {
      const id = String(t.id);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(t);
    }
  }
  return { tours: out.slice(0, limit), total: capped ? null : out.length };
}

/**
 * «от 25 000 ₽» — только из настоящей цены. Нет цены или она не число —
 * null, и подпись цены не рисуется (§4.0: не «от 0 ₽»).
 */
export function tourPriceFrom(price: unknown): string | null {
  const n = typeof price === 'number' ? price : typeof price === 'string' ? Number(price) : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  return `от ${Math.round(n).toLocaleString('ru-RU')} ₽`;
}
