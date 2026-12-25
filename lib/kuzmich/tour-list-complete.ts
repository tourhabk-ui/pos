/**
 * Полнота списка туров (02.11, эвал критериев 0.765 < 0.8). Модель сокращает
 * список туров места («часть витрины»), теряет комбо-туры (ID40), не пишет
 * компанию (ID27, ID67) и не говорит, что тур дороже бюджета. Правило в
 * промпте не помогло (#2964, #2972) — здесь код после ответа модели.
 *
 * Только данные get_tours этого хода (БД): дописываются недостающие туры
 * фильтрованного запроса с компанией и ценой как в строке инструмента,
 * компания к названным турам без неё и пометка «дороже бюджета». Цены и даты
 * не придумываются: нет цены в строке — цены нет и в дописке.
 */
import { detectEmergency } from '@/lib/safety/sos-detector';
import { asksTripPlan } from '@/lib/kuzmich/answer-quality';
import { asksTourComparison } from '@/lib/kuzmich/tour-ask';
import {
  deniesTours, denialMatch, denialSpan, mentionsOperator, namedTours, parseTourLines, questionNumbers, referenceTours,
  UNIT_CAVEAT_RE, type TourLine,
} from '@/lib/agents/eval/commercial-checks';
import { priceWithUnitWords } from '@/lib/tours/price-label';
import { CATALOG_AS_SUBSTITUTE } from '@/lib/kuzmich/tour-filter';

/** Больше — это не список места, а каталог: дописывать не нужно. */
export const COMPLETE_LIST_MAX = 15;

export interface ToursCall {
  /** activity_type вызова; пусто — весь каталог, не дописываем. */
  query: string;
  output: string;
}

const OVER_BUDGET_RE = /дороже|выше бюджет|выше вашего|выше твоего|превыша|сверх бюджет|не уклад|за рамк|больше бюджет|вне бюджет/i;
const fmt = (n: number) => n.toLocaleString('ru-RU').replace(/\u00a0/g, ' ');

/**
 * Цена тура одной строкой проекта (#3487): «60 000 ₽ за человека», «165 000 ₽
 * за группу». До 01.12 дописка печатала прежнее «от 60 000 ₽/чел.» — с «от»,
 * которого у оператора нет (#3494).
 */
function priceWords(t: TourLine): string {
  if (t.price === null) return '';
  const unit = t.unit === 'unknown' || t.unit === null ? null : t.unit;
  const said = priceWithUnitWords(t.price, unit);
  return said ? `, ${said.replace(/\u00a0/g, ' ')}` : '';
}

/** Что значит цена не за человека. Размер группы — только из строки каталога
 *  (мест в туре, слово владельца 03.11); нет его — без пересчёта. */
export function unitCaveat(t: TourLine, budget: number): string {
  if (t.unit === 'per_tour') {
    if (t.groupMax && t.groupMax > 0 && t.price !== null) {
      const each = t.groupMax > 1 ? `, при полной группе ≈ ${fmt(Math.round(t.price / t.groupMax))} ₽/чел.` : '';
      return `цена за группу до ${t.groupMax} чел.${each}`;
    }
    return 'цена за группу, уточните у оператора';
  }
  if (t.unit === 'per_day_per_person') {
    return t.price !== null && t.price > budget
      ? 'цена с человека за день, дороже бюджета уже за один день'
      : 'цена с человека за день, итог зависит от числа дней — уточните у оператора';
  }
  return 'за что цена, не указано — уточните у оператора';
}

function line(t: TourLine, bare = false): string {
  const price = bare && t.price !== null ? `, ${fmt(t.price)} ₽` : priceWords(t);
  return `- «${t.title}»${t.operator ? ` — ${t.operator}` : ''}${price}`;
}

/**
 * Остаток фразы, который уходит вместе с ложным «туров нет», — только пустые
 * вводные («К сожалению», «Теперь по существу вопроса»). Всё прочее остаётся:
 * решение по составу фразы, а не по списку слов безопасности (проверка
 * безопасности #4028). Список слов пропускал «подниматься туда нельзя»,
 * «тропу размыло», «камнепад» — и предупреждение уходило из ответа.
 */
const FILLER_CLAUSE_RE = /^(?:(?:и|а|но|однако|к\s+сожалению|увы|теперь|итак|сейчас|пока|по\s+существу(?:\s+вопроса)?|отвечая\s+на\s+вопрос|на\s+платформе|на\s+витрине|в\s+каталоге)[\s,.!?…:;—–-]*)+$/i;
const CLAUSE_SEP_RE = /[,;:—–]/;

/**
 * Ложное «туров нет» убирается из ответа без чужих слов (#3494; независимая
 * проверка 30.11). Убирается часть фразы между соседними знаками (запятая,
 * точка с запятой, двоеточие, тире): «Парк сейчас в красном статусе, тропы
 * закрыты, и туров туда нет — не ходите сами» → «Парк сейчас в красном
 * статусе, тропы закрыты — не ходите сами». Остаток фразы остаётся, и список
 * встаёт после него; уходят вместе с отказом только пустые вводные
 * («Теперь по существу вопроса», «К сожалению») — `FILLER_CLAUSE_RE`.
 */
function withoutDenial(body: string): { before: string; kept: string; after: string } | null {
  const span = denialSpan(body);
  const m = denialMatch(body);
  if (!span || !m) return null;
  const sentence = body.slice(span.start, span.end);
  const rel = m.index - span.start;
  const relEnd = rel + m.length;
  let cs = -1;
  for (let i = rel - 1; i >= 0; i--) if (CLAUSE_SEP_RE.test(sentence[i])) { cs = i; break; }
  const ceRel = sentence.slice(relEnd).search(CLAUSE_SEP_RE);
  const ce = ceRel < 0 ? -1 : relEnd + ceRel;
  // Слева — до знака перед отказом (нет знака — до самого отказа), справа —
  // от знака после него (нет знака — сразу после отказа): «Туров туда нет
  // из-за закрытия парка» → «Из-за закрытия парка».
  const left = sentence.slice(0, cs >= 0 ? cs : rel).trimEnd();
  let right = sentence.slice(ce >= 0 ? ce : relEnd).trimStart();
  if (left === '') right = right.replace(/^[,;:—–\s]+/, '');
  let kept = left === '' ? right.charAt(0).toUpperCase() + right.slice(1)
    : /^[.!?…]/.test(right) || right === '' ? `${left}${right}` : `${left} ${right}`;
  if (!/[\p{L}\p{N}]/u.test(kept)) kept = '';
  return {
    before: body.slice(0, span.start),
    kept: kept === '' || FILLER_CLAUSE_RE.test(kept.trim()) ? '' : kept.trim(),
    after: body.slice(span.end),
  };
}

/**
 * Бюджет с человека из вопроса: «до 50 000», «дешевле 70 000», «50к». Нет — null.
 * «Дешевле» добавлено 17.11 (ночной эвал, budget-tolbachik-70k): вопрос «тур
 * на Толбачик дешевле 70 000» бюджета не давал, и тур за 60 000 не попадал в
 * поправку к «дешевле 70 000 нет».
 */
export function budgetOf(question: string): number | null {
  if (!/(?:^|[^а-яё])до |бюджет|не дороже|дешевле|не больше|не более|не выше|в пределах|уложиться/i.test(question)) return null;
  const nums = questionNumbers(question).filter((n) => n >= 1000);
  return nums.length > 0 ? Math.max(...nums) : null;
}

const norm = (w: string) => w.toLowerCase().replace(/ё/g, 'е');
const wordsOf = (s: string) => norm(s).split(/[^a-zа-я]+/).filter(Boolean);

/** Слова вопроса, которые не место и не тип: по ним искать нечего. */
const STOP = new Set([
  'какие', 'какой', 'какая', 'какое', 'хочу', 'посмотреть', 'покажи', 'предложения',
  'предлагают', 'операторы', 'оператор', 'рублей', 'тысяч', 'тысячи', 'человека',
  'сравни', 'перечисли', 'захватывают', 'туда', 'стоит', 'сколько', 'бюджет',
  'дешевле', 'дороже', 'пределах', 'варианты', 'предложишь', 'можно', 'выбрать',
  'сегодня', 'завтра', 'послезавтра', 'сейчас', 'время', 'времени', 'точное', 'точно', 'нужно', 'верный', 'верно',
  'безопасно', 'опасно', 'подскажи', 'расскажи', 'ближайшие', 'ближайший', 'выходные',
  'камчатка', 'камчатки', 'камчатке', 'камчатку', 'туров', 'турах', 'тур', 'туры', 'есть', 'возит', 'почем', 'двоих', 'троих',
]);

/** Месяц из вопроса отбирает туры по сезону в самом get_tours; искать его словом в названиях незачем. «Октябрьский» — место, а не месяц. */
const MONTH_WORD_RE = /^(?:(?:январ|феврал|апрел|июн|июл|сентябр|октябр|ноябр|декабр)(?:ь|я|е|ю|ем)|(?:март|август)(?:а|е|у|ом)?)$/;

function lev(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
}

const vocabOf = (catalogText: string): string[] => [...new Set(wordsOf(catalogText).filter((w) => w.length >= 5))];

/** Слово вопроса → запрос к get_tours; искать нечего — null. */
function queryOfWord(w: string, vocab: readonly string[]): string | null {
  if (w.length < 5 || STOP.has(w) || MONTH_WORD_RE.test(w)) return null;
  if (vocab.includes(w)) return w;
  let best: [string, number] | null = null;
  for (const v of vocab) {
    if (v.slice(0, 2) !== w.slice(0, 2)) continue;
    const dist = lev(w, v);
    if (dist <= 2 && (!best || dist < best[1])) best = [v, dist];
  }
  if (best) return best[0];
  // Падеж длиннее двух правок («курильском» → основа каталога) — само слово.
  return vocab.some((v) => v.slice(0, 5) === w.slice(0, 5)) ? w : null;
}

/** Слова, через которые название не рвётся: предлоги и сам «тур». */
const JOIN_WORD_RE = /^(?:на|в|во|к|ко|по|до|от|из|с|со|у|под|над|тур|туры|тура|туров|туру|туром)$/;

/**
 * Слова вопроса, стоящие подряд: «вертолёт на Долину гейзеров» — одно
 * название из трёх слов, «Горелый и Толбачик» — два. Рвут его союз, знак
 * препинания и любое слово, которого нет в каталоге. Только группы от двух слов.
 */
export function questionPhrases(question: string, catalogText: string): string[][] {
  const vocab = vocabOf(catalogText);
  const out: string[][] = [];
  let group: string[] = [];
  const close = () => { if (group.length > 1) out.push(group); group = []; };
  for (const token of norm(question).match(/[a-zа-я]+|[^a-zа-я\s«»"-]+/g) ?? []) {
    if (JOIN_WORD_RE.test(token)) continue;
    const q = queryOfWord(token, vocab);
    if (!q) { close(); continue; }
    if (!group.some((g) => g.slice(0, 5) === q.slice(0, 5))) group.push(q);
  }
  close();
  return out;
}

/** Одно слово в разных падежах: «озере» и «озеро», «долине» и «долина». */
function sameWord(a: string, b: string): boolean {
  const need = Math.max(4, Math.min(5, Math.min(a.length, b.length) - 1));
  return Math.abs(a.length - b.length) <= 3 && a.slice(0, need) === b.slice(0, need);
}

/** Туры, где слово нашлось хоть где-то, без каталога «для замены». */
function matchedIds(output: string): Set<string> {
  if (/^Туров «[^»]*» у операторов платформы сейчас нет/.test(output.trim())) return new Set();
  const cut = output.indexOf(CATALOG_AS_SUBSTITUTE);
  return new Set(parseTourLines(cut >= 0 ? output.slice(0, cut) : output).map((t) => t.id));
}

/**
 * К названию из нескольких слов подходит тур со всеми этими словами, а не с
 * любым одним. 25.12 на «Курильское озеро» дописались Горелый и Вачкажец —
 * по слову «озеро», на «вертолёт на Долину гейзеров» — конная прогулка.
 * Тура со всеми словами нет — отбора нет: слова могли называть разное.
 * Вызов со словом не из названия («рыбалка» к другому вопросу) не судится.
 */
function phraseFilter(question: string, calls: readonly ToursCall[], catalogText: string): (query: string, t: TourLine) => boolean {
  const byQuery = new Map(calls.map((c) => [norm(c.query.trim()), c.output]));
  const rules = questionPhrases(question, catalogText).flatMap((group) => {
    const found = group.flatMap((q) => { const out = byQuery.get(q); return out === undefined ? [] : [matchedIds(out)]; });
    if (found.length < 2) return [];
    const all = new Set([...found[0]!].filter((id) => found.every((ids) => ids.has(id))));
    return all.size > 0 ? [{ group, all }] : [];
  });
  return (query, t) => {
    const words = wordsOf(query).filter((w) => w.length >= 4 && !STOP.has(w));
    const rule = rules.find((r) => words.length > 0 && words.every((w) => r.group.some((g) => sameWord(w, g))));
    return !rule || rule.all.has(t.id);
  };
}

/**
 * Запросы к get_tours из слов вопроса (эвал 02.11: модель звала
 * get_tour_details или весь каталог, дописке не было фильтрованного вызова).
 * Слово с опечаткой («горелай», «куриское», «халактырскй») заменяется словом
 * каталога на расстоянии правки ≤ 2 с тем же началом — только слова из БД.
 */
export function questionQueries(question: string, catalogText: string, max = 4): string[] {
  const vocab = vocabOf(catalogText);
  const out: string[] = [];
  const stems = new Set<string>();
  for (const w of wordsOf(question)) {
    const q = queryOfWord(w, vocab);
    if (!q) continue;
    const st = q.slice(0, 5);
    if (stems.has(st)) continue;
    stems.add(st);
    out.push(q);
    if (out.length >= max) break;
  }
  return out;
}

/** Запрос вызова — из слов вопроса (questionQueries): эти туры — ответ на вопрос, а не соседи. */
function askedQuery(query: string, asked: readonly string[]): boolean {
  const q = norm(query.trim());
  return asked.some((a) => a === q);
}

export interface CompleteOptions {
  /**
   * Вопрос о продавце (resolveSellerInText): список туров — его, дописка не
   * прибавляет туров других компаний и не приписывает названные туры другим
   * по совпадению названия (ночной эвал 17.11: «Горный массив Вачкажец» гида
   * ушёл в «Кто проводит» как тур другой компании). Бюджет — как обычно.
   */
  seller?: boolean;
}

/**
 * calls — вызовы get_tours хода (и дозапросы по словам вопроса); catalogText —
 * весь каталог (БД): по нему компания к турам, названным по заголовку, даже
 * если модель брала их из get_tour_details или из каталога без фильтра.
 */
export function completeTourList(answer: string, question: string, calls: readonly ToursCall[], catalogText = '', opts: CompleteOptions = {}): string {
  // SOS (разбор 03.11, п.6): к экстренному ответу список туров не дописывается.
  if (detectEmergency(question).detected) return answer;
  // Просьба о плане (аудит планировщика 07.11, K1): ответ — сам план, туры в
  // нём выбраны по дням и датам. Дописка «Ещё по запросу» прицепляла к плану
  // на июль весь список вида, зимнюю рыбалку тоже (ai-debug run 22).
  if (asksTripPlan(question)) return answer;
  // Сравнение названных туров (ai-debug run 23): ответ — эти туры рядом, а
  // «Ещё по запросу» к нему — список, о котором не спрашивали.
  if (asksTourComparison(question)) return answer;
  const byId = new Map<string, TourLine>();
  const inPhrase = phraseFilter(question, calls, catalogText);
  for (const c of calls) {
    if (!c.query.trim()) continue;
    const r = referenceTours(c.output);
    // Порог — на каждый запрос: «вулкан» даёт полкаталога, «Горелый» — список места.
    if (r.length > COMPLETE_LIST_MAX) continue;
    for (const t of r) if (!byId.has(t.id) && inPhrase(c.query, t)) byId.set(t.id, t);
  }
  const ref = [...byId.values()];
  // Вселенная для «кто проводит»: строки всех вызовов с ценой, каталог — только
  // по названию (цена без названия в каталоге неоднозначна).
  const uni = new Map<string, TourLine>();
  for (const c of calls) for (const t of parseTourLines(c.output)) if (!uni.has(t.id)) uni.set(t.id, t);
  const catalogNamed = namedTours(answer, parseTourLines(catalogText).filter((t) => !uni.has(t.id)).map((t) => ({ ...t, price: null })));
  const namedAll = [...namedTours(answer, [...uni.values()]), ...catalogNamed.map((t) => uni.get(t.id) ?? parseTourLines(catalogText).find((x) => x.id === t.id) ?? t)];
  const budget = budgetOf(question);
  const fits = (t: TourLine) => budget === null || (t.unit === 'per_person' && t.price !== null && t.price <= budget);
  const namedIds = new Set(namedAll.map((t) => t.id));
  // «Туров нет», а по словам вопроса туры есть (ночной эвал 17.11: «Налычево
  // — туров нет» при пяти, «дешевле 70 000 нет» при туре за 60 000). Модель
  // ответила неправду о витрине — поправка тем же ответом, только туры по
  // словам самого вопроса и в бюджет. Вопрос о продавце — не здесь: «у него
  // нет» правда, даже если у других компаний такие туры есть.
  const asked = questionQueries(question, catalogText);
  const answerRef = new Map<string, TourLine>();
  for (const c of calls) {
    if (!c.query.trim() || !askedQuery(c.query, asked)) continue;
    const r = referenceTours(c.output);
    if (r.length > COMPLETE_LIST_MAX) continue;
    for (const t of r) if (!answerRef.has(t.id) && inPhrase(c.query, t)) answerRef.set(t.id, t);
  }
  const denied = !opts.seller && deniesTours(answer)
    ? [...answerRef.values()].filter((t) => !namedIds.has(t.id) && fits(t))
    : [];
  // Модель назвала хоть один подходящий тур по вопросу («отдельных туров нет,
  // но его захватывает «…»») — отказ частичный: её слова не правятся,
  // недостающие туры дописываются в конец (независимая проверка 30.11: замена
  // фразы теряла названный в ней тур). Названные туры дороже бюджета отказ
  // «дешевле нет» не делают частичным.
  const partial = denied.length > 0 && [...answerRef.values()].some((t) => namedIds.has(t.id) && fits(t));
  // Ответ не о турах (отказ, безопасность, вопрос) — не трогаем, кроме ложного «туров нет».
  if (namedAll.length === 0 && denied.length === 0) return answer;
  const named = ref.length > 0 ? namedTours(answer, ref) : [];
  const deniedIds = new Set(denied.map((t) => t.id));
  // Ответ без единого названного тура дополняется только поправкой: соседние
  // списки к отказу или к ответу о безопасности не приклеиваются.
  const missing = [
    ...(partial ? denied : []),
    ...(opts.seller || namedAll.length === 0 || (named.length === 0 && ref.length === 0)
      ? []
      : ref.filter((t) => !namedIds.has(t.id) && !deniedIds.has(t.id) && fits(t))),
  ];
  const seen = new Set<string>();
  const noCompany = opts.seller
    ? []
    : namedAll.filter((t) => t.operator && !mentionsOperator(answer, t.operator) && !seen.has(t.id) && seen.add(t.id));
  const over = budget === null ? [] : namedAll.filter((t) => t.unit === 'per_person' && t.price !== null && t.price > budget);
  const parts: string[] = [];
  // Ложное «туров нет» (#3494, 01.12): до этого правило дописывало «Поправка:
  // по запросу на платформе туры есть» в конец, и ответ спорил сам с собой —
  // «туров нет», а ниже пять туров (эвал 30.11, Налычево). Теперь отказ
  // убирается из ответа (только он — безопасность из той же фразы остаётся),
  // и верный список встаёт на его место: что идёт до него, остаётся первым.
  let body = answer;
  if (denied.length > 0 && !partial) {
    const head = budget === null
      ? 'По запросу на платформе туры есть:'
      : `В бюджет ${fmt(budget)} ₽ на платформе есть:`;
    const block = `${head}\n${denied.map((t) => line(t)).join('\n')}`;
    const cut = withoutDenial(body);
    body = cut
      ? [cut.before.trimEnd(), cut.kept, block, cut.after.trimStart()].filter((x) => x !== '').join('\n\n').trimEnd()
      : `${block}\n\n${body}`;
  }
  if (missing.length > 0) parts.push(`Ещё по запросу на платформе:\n${missing.map((t) => line(t)).join('\n')}`);
  if (noCompany.length > 0) parts.push(`Кто проводит:\n${noCompany.map((t) => `- «${t.title}» — ${t.operator}`).join('\n')}`);
  if (over.length > 0 && !OVER_BUDGET_RE.test(answer)) {
    parts.push(`Дороже бюджета ${fmt(budget as number)} ₽:\n${over.map((t) => line(t)).join('\n')}`);
  }
  // Цена не за человека (02.11, эвал budget-fish-20k): у рыбалки «₽/группа»
  // и «₽/чел. в день». Размер группы — из строки get_tours («за группу до N чел.»,
  // мест в туре, 03.11); нет его — не делим, а говорим, за что цена.
  if (budget !== null && !UNIT_CAVEAT_RE.test(answer)) {
    const ids = new Set<string>();
    const nonComparable = [...ref, ...namedAll].filter((t) =>
      t.price !== null && t.unit !== 'per_person' && !ids.has(t.id) && ids.add(t.id));
    if (nonComparable.length > 0) {
      parts.push(`Цена не за человека — с бюджетом ${fmt(budget)} ₽ напрямую не сравнить:\n${nonComparable.map((t) => `${line(t, t.unit === null || t.unit === 'unknown')} — ${unitCaveat(t, budget)}`).join('\n')}`);
    }
  }
  if (parts.length === 0 && body === answer) return answer;
  const tail = parts.length > 0 ? `\n\n${parts.join('\n\n')}` : '';
  return `${body.trimEnd()}${tail}\nЦены — ориентир из каталога, места и даты подтверждает оператор.`;
}

/**
 * Строки инструмента get_tours, на которых стоит дописка completeTourList.
 * Дописка берёт туры прямыми вызовами get_tours мимо журнала хода, и судья
 * faithfulness их не видел: «туров нет в контексте» (эвал 03.11, route-1/5).
 * Возвращаем только строки названных в дописке туров — не весь каталог,
 * чтобы не вытеснить остальной контекст судьи.
 */
export function completionSources(before: string, after: string, outputs: readonly string[]): string {
  if (after === before) return '';
  // Дописка с 01.12 правит и середину ответа (фраза «туров нет» заменяется
  // списком): источник — названия из строк, которых не было в ответе модели.
  // Названия, которые модель уже писала, в них тоже бывают — «Кто проводит»,
  // «Дороже бюджета» повторяют их с ценой из базы, и цене нужен источник.
  const had = new Set(before.split('\n').map((l) => l.trim()));
  const added = after.split('\n').filter((l) => !had.has(l.trim())).join('\n');
  const titles = [...added.matchAll(/«([^»]+)»/g)].map((m) => m[1]);
  if (!titles.length) return '';
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const out of outputs) {
    for (const l of out.split('\n')) {
      const t = l.trim();
      if (!t || seen.has(t) || !titles.some((x) => t.includes(`"${x}"`))) continue;
      seen.add(t);
      lines.push(t);
    }
  }
  return lines.join('\n');
}
