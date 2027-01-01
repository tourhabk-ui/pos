/**
 * ПОИСК · слова запроса: русская основа и английский словарь поисков туров.
 *
 * До 29.10 правило основы жило копиями: `stemRu` в lib/mcp/search-terms
 * (поиск `search` коннектора), `wordStem` в lib/kuzmich/tour-filter (фильтр
 * get_tours), `stem` в lib/search/tour-query-match («Туры по запросу» и
 * /api/search) и `stemOf` в lib/kuzmich/tour-availability-tool (резолвер
 * имени тура). Правило одно — усечение до max(4, len−2) у слов от пяти букв,
 * — и копии расходились бы молча. Английский словарь был только у `search`,
 * и get_tours по-английски («whales», «fishing») не находил ничего, кроме
 * слага вида отдыха, а отвечал «нет ни в описаниях» (ловушка MCP 29.10,
 * filter-coverage). Теперь все четыре читают `stemRu` отсюда.
 *
 * Своё правило осталось у судьи коммерческого эвала
 * (lib/agents/eval/commercial-checks, mentionsOperator): там у
 * четырёхбуквенного слова основа — три буквы. Это сличение имени компании в
 * ответе модели («Край» — «Края»), а не поиск туров, и сюда оно не сведено.
 * Фильтр get_tours поверх `stemRu` сверяет короткие слова по своему правилу
 * (lib/search/tour-match): четырёхбуквенное — ещё и как слово с окончанием.
 *
 * Словарь закрытый и намеренно узкий: топонимы Камчатки и слова туриста.
 * Чего в нём нет — остаётся латиницей и в русском тексте не найдётся; это
 * «не искал», а не «нет» (§4.0).
 *
 * Нарезка строки запроса на слова (`searchTerms`) — общая у `search`
 * коннектора и поиска в шапке сайта (/api/search, 05.11): до этого шапка
 * искала всю строку одним ILIKE, и «озеро Курильское», «Kurile Lake» и любой
 * запрос из двух слов не в том порядке не находили ничего.
 *
 * Сторожа: tests/unit/mcp-search-terms.test.ts, tests/unit/tour-filter.test.ts,
 * tests/unit/search-geo-words.test.ts.
 */

/** Слова, которые ничего не ищут: предлоги, союзы, артикли. */
export const QUERY_STOP_WORDS: ReadonlySet<string> = new Set([
  'и', 'в', 'во', 'на', 'с', 'со', 'к', 'ко', 'по', 'о', 'об', 'у', 'из', 'за', 'от', 'до', 'для', 'не', 'ни',
  'что', 'как', 'или', 'а', 'но', 'же', 'то', 'это', 'где', 'когда', 'там', 'тут', 'ли', 'бы', 'да', 'нет',
  'the', 'a', 'an', 'of', 'to', 'in', 'on', 'at', 'for', 'and', 'or', 'with', 'is', 'are', 'near', 'from',
  'by', 'about', 'what', 'where', 'how', 'best', 'top',
]);

/**
 * Английское слово → основы русских слов, которые ищутся вместо него.
 * Основа, не слово: она ловит все формы. Несколько основ — когда по-русски
 * это говорится по-разному.
 */
export const EN_TO_RU: Readonly<Record<string, readonly string[]>> = {
  // что ищет турист
  lake: ['озер'], volcano: ['вулкан'], volcanic: ['вулкан'], bear: ['медве'], geyser: ['гейзер'],
  valley: ['долин'], rafting: ['сплав'], raft: ['сплав'], fishing: ['рыб'], fish: ['рыб'], salmon: ['лосос', 'нерк', 'кижуч', 'чавыч'],
  helicopter: ['вертол'], heli: ['вертол'], hot: ['горяч'], spring: ['источник'], thermal: ['терм', 'источник'],
  trek: ['трекинг', 'поход'], trekking: ['трекинг', 'поход'], hike: ['поход', 'пеш'], hiking: ['поход', 'пеш'],
  climb: ['восхожд'], climbing: ['восхожд'], ascent: ['восхожд'], summit: ['восхожд', 'вершин'],
  ski: ['лыж'], skiing: ['лыж'], heliski: ['хели', 'лыж'], snowmobile: ['снегоход'], beach: ['пляж'],
  ocean: ['океан'], pacific: ['океан', 'тихи'], river: ['рек'], sea: ['морск', 'море'], marine: ['морск'],
  boat: ['катер', 'морск'], cruise: ['круиз'], whale: ['кит'], orca: ['косат'], island: ['остров'],
  waterfall: ['водопад'], cave: ['пещер'], pass: ['перевал'], glacier: ['ледник'], bay: ['бухт'], cape: ['мыс'],
  winter: ['зим'], snow: ['снег'], summer: ['летн'], camp: ['лагер', 'палатк'], camping: ['лагер', 'палатк'],
  jeep: ['джип'], offroad: ['вездеход', 'джип'], tour: ['тур'], excursion: ['экскурс'], day: ['дн', 'однодневн'],
  stay: ['гостев', 'отел', 'гостиниц', 'жиль'], hotel: ['отел', 'гостиниц'], guesthouse: ['гостев'], hostel: ['хостел'],
  accommodation: ['гостев', 'отел', 'гостиниц', 'жиль'], lodging: ['гостев', 'отел', 'жиль'],
  gear: ['снаряж', 'прокат'], equipment: ['снаряж', 'прокат'], rental: ['прокат', 'аренд'],
  transfer: ['трансфер'], bus: ['автобус', 'вахтов'], shuttle: ['трансфер', 'вахтов'], safety: ['безопасн'],
  eruption: ['изверж'], route: ['маршрут'], trail: ['троп', 'маршрут'], park: ['парк'], reserve: ['заповедн'],
  // топонимы
  kamchatka: ['камчатк'], kuril: ['курильск'], kurile: ['курильск'], kurilskoe: ['курильск'], kurilskoye: ['курильск'], kurilsky: ['курильск'],
  tolbachik: ['толбач'], mutnovsky: ['мутновск'], mutnovskiy: ['мутновск'], avacha: ['авач'], avachinsky: ['авачинск'], avachinskiy: ['авачинск'],
  klyuchevskaya: ['ключевск'], klyuchevskoy: ['ключевск'], kluchevskaya: ['ключевск'], gorely: ['горел'], goreliy: ['горел'],
  vilyuchinsky: ['вилючинск'], vilyuchik: ['вилючинск'], koryaksky: ['корякск'], koryakskiy: ['корякск'], uzon: ['узон'], esso: ['эссо'],
  nalychevo: ['налычев'], nalychevsky: ['налычев'], komandorsky: ['командорск'], komandorskie: ['командорск'], commander: ['командорск'],
  bystraya: ['быстр'], paratunka: ['паратунк'], petropavlovsk: ['петропавловск'], khalaktyrsky: ['халактырск'], khalaktyrskiy: ['халактырск'],
  vachkazhets: ['вачкаж'], dachnye: ['дачн'], russkaya: ['русск'], starichkov: ['старичк'], kronotsky: ['кроноцк'], shiveluch: ['шивелуч'],
  karymsky: ['карымск'], semyachik: ['семячик'], ksudach: ['ксудач'], khodutka: ['ходутк'], zhupanova: ['жупанов'], opala: ['опал'],
  tolmachevo: ['толмач'], mayachny: ['маячн'], mayachniy: ['маячн'], krasheninnikov: ['крашенинник'], nikolskaya: ['никольск'],
  malki: ['малк'], milkovo: ['мильков'], ust: ['усть'], kozelsky: ['козельск'], zhirovaya: ['жиров'], olga: ['ольг'],
};

/**
 * Короткие основы словаря (меньше четырёх букв) и как их сверять с текстом
 * туров в get_tours (lib/search/tour-match). Там основа совпадает с НАЧАЛОМ
 * слова, и короткая основа ловит чужие слова — ревью 29.10: «river» → «рек»
 * находил «Рекомендуем», «day» → «дн» — «3 дня», «tour» → «тур» — «Туристы».
 *   prefix    — с начала слова, как длинная основа: «рыб» — «рыбалка»,
 *               «пеш» — «пешком», «лыж» — «лыжный», «зим» — «зимний»;
 *   inflected — слово целиком, основа с падежным окончанием: «кит» —
 *               «китами», но не «китайский»; «рек» — «реке», но не
 *               «рекомендуем»; «мыс» — «мыса», но не «мысль».
 * Короткая основа без записи здесь в get_tours не ищется; почему — в
 * SHORT_STEMS_NOT_SEARCHED. Поиск `search` коннектора этим не пользуется:
 * у него ILIKE с рангом по числу слов.
 */
export const SHORT_STEMS: Readonly<Record<string, 'prefix' | 'inflected'>> = {
  'рыб': 'prefix', 'пеш': 'prefix', 'лыж': 'prefix', 'зим': 'prefix',
  'кит': 'inflected', 'рек': 'inflected', 'мыс': 'inflected',
};

/** Короткие основы словаря, по которым get_tours не ищет, — с причиной. */
export const SHORT_STEMS_NOT_SEARCHED: Readonly<Record<string, string>> = {
  'дн': '«дня», «дней» — длительность любого тура, а не «однодневный»',
  'тур': 'каталог целиком состоит из туров: слово ничего не сужает',
};

/** Русская основа: усечение до max(4, len−2) у слов от пяти букв. */
export function stemRu(word: string): string {
  const w = word.toLowerCase().replace(/ё/g, 'е');
  if (w.length < 5) return w;
  return w.slice(0, Math.max(4, w.length - 2));
}

/** Английское слово → русские основы; множественное число снимается по -s/-es/-ies. */
export function translateEn(word: string): readonly string[] | null {
  const w = word.toLowerCase();
  const candidates = [w];
  if (w.endsWith('ies')) candidates.push(`${w.slice(0, -3)}y`);
  if (w.endsWith('es')) candidates.push(w.slice(0, -2));
  if (w.endsWith('s')) candidates.push(w.slice(0, -1));
  for (const c of candidates) {
    const hit = EN_TO_RU[c];
    if (hit) return hit;
  }
  return null;
}

/** Больше слов в SQL не уходит: каждое — свой параметр и своё слагаемое ранга. */
export const MAX_TERMS = 6;

const CYRILLIC = /^[а-яё]+$/i;
const LATIN = /^[a-z]+$/i;

/**
 * Слова запроса → основы для ILIKE, каждая своим параметром. Русское слово —
 * основа (`stemRu`), английское — русские основы словаря (`translateEn`),
 * незнакомое английское остаётся как есть. Служебные слова отбрасываются.
 * Пустой итог невозможен: если значимых слов не осталось, ищется вся строка.
 */
export function searchTerms(query: string): string[] {
  const raw = query.toLowerCase().replace(/ё/g, 'е').split(/[^a-zа-яё0-9-]+/i).filter((w) => w.length >= 2);
  const out: string[] = [];
  const push = (t: string) => { if (t.length >= 2 && !out.includes(t)) out.push(t); };
  for (const w of raw) {
    if (QUERY_STOP_WORDS.has(w)) continue;
    if (CYRILLIC.test(w)) { push(stemRu(w)); continue; }
    if (LATIN.test(w)) {
      const ru = translateEn(w);
      if (ru) ru.forEach(push); else push(w);
      continue;
    }
    push(w);
  }
  if (out.length === 0) return [query.trim().replace(/\s+/g, ' ')];
  return out.slice(0, MAX_TERMS);
}

/** Слова, которыми называют РОД объекта, во всех падежах: «сопка», «озеро», «бухта». */
const withEndings = (root: string, endings: string) => endings.split(' ').map((e) => root + (e === '-' ? '' : e));
const MASC = '- а у ом е ы ов ам ами ах';
const FEM = 'а ы е у ой ою - ам ами ах';
const SOPKA_FORMS = [...withEndings('сопк', 'а и е у ой ою ам ами ах'), 'сопок'];
const KIND_FORMS = [
  ...SOPKA_FORMS,
  ...['вулкан', 'мыс', 'перевал', 'водопад', 'залив'].flatMap((w) => withEndings(w, MASC)),
  ...['гор', 'бухт', 'долин'].flatMap((w) => withEndings(w, FEM)),
  ...withEndings('рек', 'а и е у ой ою - ам ами ах'),
  ...withEndings('озер', 'о а у ом е - ам ами ах'),
  ...withEndings('источник', '- а у ом е и ов ам ами ах'),
  ...withEndings('пляж', '- а у ем е и ей ам ами ах'),
];
/** Сравнивается основа, которую даёт `searchTerms`, и целиком: «Озерновская», «Горелый» — не род. */
const KIND_TERMS: ReadonlySet<string> = new Set(KIND_FORMS.flatMap((w) => [w, stemRu(w)]));
const SOPKA_TERMS: ReadonlySet<string> = new Set(SOPKA_FORMS.map(stemRu));

/** Слово запроса (основа из `searchTerms`) называет род объекта, а не сам объект. */
export function isKindTerm(term: string): boolean {
  return KIND_TERMS.has(term);
}

/**
 * Какие слова запроса — «сопка» при имени собственном. На Камчатке так зовут
 * вулканы: «Авачинская сопка» — это Вулкан Авачинский, «Козельская сопка» —
 * вулкан Козельский. Одна «сопка» без имени остаётся сопкой: иначе по ней
 * пришли бы все вулканы (01.01.2027).
 */
export function sopkaTerms(terms: readonly string[]): boolean[] {
  const named = terms.some((t) => !isKindTerm(t));
  return terms.map((t) => named && SOPKA_TERMS.has(t));
}

/** Слова, которые в поиске маршрута называют сам род записи, а не место. */
const ROUTE_NOISE: ReadonlySet<string> = new Set([
  'маршрут', 'маршрута', 'маршруты', 'маршруту', 'маршрутов', 'трек', 'трека', 'треки',
  'route', 'routes', 'trail', 'trails', 'track',
]);

/**
 * Падежные окончания коротких слов — один список на запрос и на имя: «гора»
 * сводится к «гор» и находит «Горы», но не «Город».
 */
const ENDINGS = [
  // существительные, в том числе с мягким знаком: «ручье», «ручьями»
  'ами|ями|ьями|ьях|ьям|ьем|ьев|ья|ье|ью|ьи|ой|ей|ою|ею|ом|ем|ам|ям|ах|ях|ов|ев|[аяуюыиеоьй]',
  // прилагательные: «дикий», «дикого», «дикими»
  'ыми|ими|ого|его|ому|ему|ый|ий|ая|яя|ое|ее|ые|ие|ую|юю|ым|им|ых|их',
].join('|');
/** Короткое слово: корень из трёх букв и, может быть, окончание. */
const SHORT_WORD = new RegExp(`^([а-я]{3})(?:${ENDINGS})?$`);

/**
 * Основа для поиска, где совпасть обязано каждое слово. Отличия от `stemRu`:
 * короткое слово («гора», «горе», «рекой») сводится к корню из трёх букв, а у
 * трёхбуквенных окончаний («Вилючинского», «озёрами») снимаются все три.
 */
function requiredStem(word: string): string {
  const short = SHORT_WORD.exec(word);
  if (short) return short[1];
  return word.length >= 6 && /(?:ого|его|ому|ему|ыми|ими|ами|ями)$/.test(word) ? word.slice(0, -3) : stemRu(word);
}

/** Граница слова в имени: регулярка PostgreSQL, имя — в нижнем регистре и с «е» вместо «ё». */
const EDGE = '[^а-яa-z0-9]';

/**
 * Основа → регулярка PostgreSQL. Совпадает только с НАЧАЛА слова; основа
 * короче четырёх букв — ещё и целым словом с падежным окончанием, иначе «рек»
 * нашёл бы «Рекомендуемый». Короткие основы рода `prefix` (SHORT_STEMS) —
 * «рыб», «зим» — остаются началом слова. В основе только буквы и цифры
 * (`requiredTermGroups`), спецсимволов регулярки в ней быть не может.
 */
function stemPattern(stem: string): string {
  const start = `(^|${EDGE})${stem}`;
  if (stem.length > 3 || SHORT_STEMS[stem] === 'prefix' || !CYRILLIC.test(stem)) return start;
  return `${start}(${ENDINGS})?($|${EDGE})`;
}

/**
 * Слова запроса ГРУППАМИ регулярок PostgreSQL: внутри группы — варианты одного
 * слова (английское даёт несколько русских основ), между группами — разные
 * слова. Нужны там,
 * где совпасть обязано КАЖДОЕ слово: `searchTerms` варианты перевода и разные
 * слова не различает. Служебные слова и «маршрут» отбрасываются; значимых не
 * осталось — пусто, ищется только вся строка. Слов больше MAX_TERMS — тоже
 * пусто: отброшенный хвост выдал бы неполное совпадение за полное.
 * Последнее слово ищется и началом слова как набрано: поля ищут по мере
 * набора, и «массив Вач» обязан находить «массив Вачкажец».
 */
export function requiredTermGroups(query: string): string[][] {
  const raw = query.toLowerCase().replace(/ё/g, 'е').split(/[^a-zа-я0-9]+/).filter((w) => w.length >= 2);
  const groups: string[][] = [];
  for (const [i, w] of raw.entries()) {
    if (QUERY_STOP_WORDS.has(w) || ROUTE_NOISE.has(w)) continue;
    let group: readonly string[] = [w];
    if (CYRILLIC.test(w)) group = [requiredStem(w)];
    else if (LATIN.test(w)) group = translateEn(w) ?? [w];
    const patterns = group.map(stemPattern);
    // «Вадим», «Конев» лишь похожи на корень с окончанием: у короткого слова
    // корнем считается и оно само, целиком.
    if (SHORT_WORD.test(w)) patterns.push(`(^|${EDGE})${w}(${ENDINGS})?($|${EDGE})`);
    if (i === raw.length - 1 && CYRILLIC.test(w)) patterns.push(`(^|${EDGE})${w}`);
    if (!groups.some((g) => g.join() === patterns.join())) groups.push(patterns);
  }
  return groups.length > MAX_TERMS ? [] : groups;
}
