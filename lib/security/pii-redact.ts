/**
 * Детерминированная чистка персональных данных из свободного текста ПЕРЕД
 * отправкой в зарубежные LLM (152-ФЗ: минимизируем трансграничную передачу ПД).
 *
 * Режет телефоны и email — структурно-детектируемые ПД. Имя туриста стоит
 * убирать отдельно (псевдонимизацией на уровне вызова), т.к. по тексту его
 * не отличить от обычных слов. Свободный текст (комментарий лида, сообщения
 * чата) может содержать телефон/почту, которые турист вписал сам, — их и чистим.
 *
 * Чистая функция — под тестом. НЕ трогает короткие числа (цены, даты, группы).
 */

/*
 * Телефон отличается от прочих чисел формой, а не одним счётом цифр.
 *
 * С аудита 15.10 (W2-5, ревью A20) через redactPII проходит каждая реплика
 * туриста перед моделью Кузьмича. Прежнее правило «10–15 цифр с разделителями,
 * точка тоже разделитель» превращало в [телефон] то, что модель обязана
 * видеть: даты поездки «10-15.08.2026», координаты «53.2551 158.8432»
 * (инструмент погоды берёт их из вопроса), бюджет «150 000 - 200 000». Отсюда
 * три различения:
 *  1. Число с точкой внутри (дата, дробь, координата) — целиком не телефон и
 *     не склеивается с соседями. Цена: телефон, записанный через точки
 *     («914.123.45.67»), не распознаётся — так его почти не пишут.
 *  2. Дефис с пробелом хотя бы с одной стороны — граница диапазона, а не
 *     разделитель внутри номера: каждую сторону судим отдельно.
 *  3. Два числа ОДНОЙ длины по возрастанию через один дефис без «+» —
 *     диапазон («150000-200000», «30000-50000»), а не номер. Длину сверяем
 *     нарочно: номер с одним дефисом делится на части разной длины
 *     («8914-1234567», «4152-412318»), и такой номер вырезается, как раньше.
 *     Цена — диапазон с частями разной длины («50000-150000») уйдёт модели
 *     как [телефон]: для чистки ПД лишнее вырезанное лучше пропущенного.
 *
 * 10.11 (ревью безопасности #3204): верхней границы «не больше 15 цифр» у
 * цепочки больше нет. Она судила всю цепочку цифр разом, и номер рядом с датой
 * или бюджетом — «+7… 10-14 2 дня», «8914… 10000 рублей» — давал 16 цифр и
 * уходил модели дословно. Теперь:
 *  4. Номер одним словом (10–15 цифр без пробелов внутри) вырезается сам, а
 *     соседние числа судятся отдельно: даты и бюджет рядом с ним остаются.
 *  5. Слова короче десяти цифр, стоящие подряд, — цепочка: номер, записанный
 *     с пробелами. От десяти цифр она вырезается целиком, сколько бы цифр в
 *     ней ни было. Цена: такой номер уносит с собой соседние числа («8 914
 *     123 45 67 10000»), и длинный ряд чисел без номера («150 000 200 000
 *     250 000») модель не увидит.
 *  6. Слово длиннее 15 цифр — не номер, а идентификатор (хвост UUID, номер
 *     записи): остаётся как есть, как и раньше, и в цепочку не входит.
 * Номер через косую черту («8/914/1234567») не распознаётся, как и через точки:
 * так пишут даты.
 *
 * 10.11, вторая правка (задача «утечка телефонов из планировщика»): проба на
 * main нашла две дыры и одну потерю.
 *  - Номер с дефисами через пробел («8 914 123 - 45 - 67») уходил модели
 *    дословно: правило 2 резало его на части короче десяти цифр.
 *  - Номер с длинным тире («123–45–67» — так его вставляют из заметок и с
 *    сайтов) не попадал в кандидаты вовсе: тире не было в списке знаков.
 *  - Правило 5 уносило с номером даты и бюджет рядом («+7 914 123-45-67 10-14
 *    августа» → «[телефон] августа»), и планировщик терял даты поездки.
 * Отсюда:
 *  7. Тире всех видов (‐ ‑ ‒ – — −) — то же, что дефис.
 *  8. Внутри цепочки номер вырезается по ФОРМЕ, а не по счёту: 11 цифр с
 *     7 или 8 впереди и кодом на 3, 4, 8, 9; 10 цифр с 3, 4, 8, 9 впереди; с
 *     «+» и другим кодом страны — самый длинный кусок в 11–15 цифр. Сначала
 *     номера, начатые как номер («+7», «8», «(914)», «914»); прочие — только
 *     если в куске цепочки такой номер один (иначе где он — не узнать).
 *     Остаток цепочки судится правилом 5: от десяти цифр вырезается целиком.
 *  9. Дефис с пробелом внутри номера: номер, начатый как номер, переходит его
 *     любыми группами («8 900 - 123 - 45 - 67»), прочий — только группами по
 *     две цифры («4152 - 41 - 23 - 18»). Так «30 000 - 50 000» остаётся
 *     диапазоном.
 *
 * 01.01 (#5000): замер цитирования — ответ ИИ, не реплика туриста. Длинный
 * идентификатор в адресе и цена с разрядами через тире без пробелов
 * («15 000–25 000 ₽») давали десять и больше цифр и уходили как [телефон].
 * Число внутри адреса и цена, к которой сразу примыкает «₽», «руб» или «тыс»,
 * телефоном не считаются. Настоящий номер рядом с ценой скрывается. Граница
 * адреса учитывается и там, где невидимый знак стал пробелом. Ссылки профилей
 * и wa.me в реплике и переписке закрываются целиком до этой маски.
 */
/** Тире всех видов — как дефис (правило 7). */
const DASHES = '\\-\\u2010\\u2011\\u2012\\u2013\\u2014\\u2212';
const DOTTED_NUMBER = /(\d+(?:\.\d+)+)/;
const PHONE_CANDIDATE = new RegExp(`\\+?\\d[\\d\\s()${DASHES}]{8,}\\d`, 'g');
const RANGE_DASH = new RegExp(`(\\s+[${DASHES}]\\s*|\\s*[${DASHES}]\\s+)`);
const BARE_PAIR = new RegExp(`^(\\d{4,})[${DASHES}](\\d{4,})$`);
/**
 * Слово, с которого номер начинают: «+7», «+86», «(914)», «(4152)», «8»,
 * «8(914)», «8-914», «914», «914-123». Открытая скобка без закрытой («(30 000 - 50 000)»)
 * — не начало номера.
 */
const PHONE_START = new RegExp(`^(?:\\+|\\(\\d{3,5}\\)|[78](?:$|\\(|[${DASHES}]\\d)|\\(?9\\d\\d(?:\\)|$|[${DASHES}]))`);

/**
 * Шов второго чтения: здесь стоял знак, которого не видно. Он мог быть ничем
 * («Ив|ан») и мог быть пробелом («Иван|Петров») — читается и так и так. Знак —
 * редкий пробел (огамический): в обычном тексте его нет.
 */
const SEAM = '\u1680';
const digitsOf = (s: string): string => s.replace(/\D/g, '');
const digitCount = (s: string): number => digitsOf(s).length;

/** «150000-200000»: два числа одной длины по возрастанию — диапазон, а не номер. */
function isBareRange(part: string): boolean {
  const pair = BARE_PAIR.exec(part);
  return pair !== null && pair[1].length === pair[2].length && Number(pair[1]) < Number(pair[2]);
}

/** Номер одним словом: «+79001234567», «8(900)123-45-67». */
function isPhoneWord(word: string): boolean {
  const digits = digitCount(word);
  return digits >= 10 && digits <= 15 && !isBareRange(word);
}

/**
 * Цифры D, набранные словами подряд, — номер по форме (правило 8)?
 * `exact` — номер ровно здесь кончается; `open` — номер с «+» и кодом не 7:
 * длина его 11–15 цифр, и берётся самый длинный такой кусок, чтобы хвост
 * номера не остался открытым; `no` — не номер.
 */
function phoneShape(d: string, plus: boolean): 'exact' | 'open' | 'no' {
  if (plus && !d.startsWith('7')) return d.length >= 11 && d.length <= 15 ? 'open' : 'no';
  if (/^[78][3489]/.test(d)) return d.length === 11 ? 'exact' : 'no';
  return d.length === 10 && /^[3489]/.test(d) ? 'exact' : 'no';
}

interface Token {
  text: string;
  digits: string;
  word: boolean;
  /** Разделитель — дефис или тире с пробелом (правило 2). */
  range: boolean;
}

function tokenize(candidate: string): Token[] {
  const tokens: Token[] = [];
  candidate.split(RANGE_DASH).forEach((part, i) => {
    if (i % 2 !== 0) {
      tokens.push({ text: part, digits: '', word: false, range: true });
      return;
    }
    part.split(/(\s+)/).forEach((piece, j) => {
      if (piece === '') return;
      const word = j % 2 === 0;
      tokens.push({ text: piece, digits: word ? digitsOf(piece) : '', word, range: false });
    });
  });
  return tokens;
}

/**
 * Номер с пробелами внутри цепочки коротких слов (`run` — индексы слов в
 * `tokens`). Возвращает пары [первое, последнее] слово каждого вырезаемого
 * куска: сперва номера по форме (правило 8), потом остаток от десяти цифр
 * (правило 5). Дефис с пробелом разрывает остаток (правило 2), а номер по
 * форме переходит его только группами по две цифры (правило 9).
 */
function carveRun(tokens: Token[], run: number[]): Array<[number, number]> {
  const n = run.length;
  const carved = new Array<boolean>(n).fill(false);
  const spans: Array<[number, number]> = [];
  const rangeBefore = (k: number): boolean => {
    for (let t = run[k - 1] + 1; t < run[k]; t++) if (tokens[t].range) return true;
    return false;
  };
  const started = (k: number): boolean => PHONE_START.test(tokens[run[k]].text);

  /** Последнее слово номера, начатого словом i, или -1. */
  const matchAt = (i: number): number => {
    const anchored = started(i);
    const plus = tokens[run[i]].text.startsWith('+');
    let d = '';
    let crossed = false;
    let open = -1;
    for (let k = i; k < n; k++) {
      if (carved[k]) break;
      if (k > i && rangeBefore(k)) crossed = true;
      // Через дефис с пробелом: начатый как номер — любыми группами; прочий —
      // только группами по две цифры (правило 9).
      if (crossed && !anchored && tokens[run[k]].digits.length !== 2) break;
      d += tokens[run[k]].digits;
      if (d.length > 15) break;
      const shape = phoneShape(d, plus);
      if (shape === 'exact') return k;
      if (shape === 'open') open = k;
    }
    return open;
  };
  const carve = (i: number, j: number): void => {
    for (let k = i; k <= j; k++) carved[k] = true;
    spans.push([run[i], run[j]]);
  };

  // Сперва номера, начатые как номер, слева направо.
  for (let i = 0; i < n; i++) {
    if (carved[i] || !started(i)) continue;
    const j = matchAt(i);
    if (j >= 0) {
      carve(i, j);
      i = j;
    }
  }
  // Потом прочие — только если в куске между вырезанными номер по форме ОДИН.
  // Два кандидата («300 000 4152 41 23 18»: и «300 000 4152», и «4152 41 23
  // 18») значат, что где номер — не узнать, и вырезать префикс значило бы
  // оставить хвост номера открытым (ревью безопасности #3226).
  for (let a = 0; a < n; a++) {
    if (carved[a]) continue;
    let b = a;
    while (b + 1 < n && !carved[b + 1]) b++;
    const found: Array<[number, number]> = [];
    for (let i = a; i <= b; i++) {
      const j = matchAt(i);
      if (j >= 0) found.push([i, j]);
    }
    if (found.length === 1) carve(found[0][0], found[0][1]);
    a = b;
  }

  // Остаток: куски подряд, не вырезанные по форме, разорванные дефисом с
  // пробелом; от десяти цифр — вырезается целиком (правило 5).
  let from = -1;
  let count = 0;
  const flush = (to: number): void => {
    if (from >= 0 && count >= 10) spans.push([run[from], run[to]]);
    from = -1;
    count = 0;
  };
  for (let k = 0; k < n; k++) {
    if (carved[k]) {
      flush(k - 1);
      continue;
    }
    if (from >= 0 && rangeBefore(k)) flush(k - 1);
    if (from < 0) from = k;
    count += tokens[run[k]].digits.length;
  }
  flush(n - 1);
  return spans;
}

function redactCandidate(candidate: string, label: (phone: string) => string): string {
  const tokens = tokenize(candidate);
  const spans: Array<[number, number]> = [];
  let run: number[] = [];
  const closeRun = (): void => {
    if (run.length > 0) spans.push(...carveRun(tokens, run));
    run = [];
  };
  tokens.forEach((tok, t) => {
    if (!tok.word) return;
    if (tok.digits.length >= 10) {
      // Слово от десяти цифр судится само (правила 4 и 6) и рвёт цепочку.
      // Код страны или «8» отдельным словом перед номером из десяти цифр —
      // часть номера: «+7 9141234567», «8 914-123-45-67».
      const last = run.length > 0 ? run[run.length - 1] : -1;
      const prefix = last >= 0 && tok.digits.length === 10 && isPhoneWord(tok.text)
        && /^(?:\+\d{1,3}|[78])$/.test(tokens[last].text) && !tokens.slice(last + 1, t).some((x) => x.range);
      if (prefix) run.pop();
      closeRun();
      if (isPhoneWord(tok.text)) spans.push([prefix ? last : t, t]);
    } else {
      run.push(t);
    }
  });
  closeRun();

  const startAt = new Map<number, number>(spans.map(([a, b]) => [a, b]));
  let out = '';
  for (let t = 0; t < tokens.length; t++) {
    const end = startAt.get(t);
    if (end === undefined) {
      out += tokens[t].text;
      continue;
    }
    out += label(tokens.slice(t, end + 1).map((x) => x.text).join(''));
    t = end;
  }
  return out;
}

function redactPhones(segment: string, keepTail: boolean): string {
  const label = (phone: string): string =>
    keepTail ? `[телефон …${digitsOf(phone).slice(-4)}]` : '[телефон]';
  return segment.replace(PHONE_CANDIDATE, (m) => redactCandidate(m, label));
}

/**
 * Знаки, которых на экране нет или которые стоят поверх других, — по свойствам
 * Unicode, а не нашим перечнем. Поимённо — только пустые знаки, которые Unicode
 * невидимыми не называет: пустая клетка Брайля и пустая нота.
 */
const UNSEEN = /[\p{Cf}\p{Default_Ignorable_Code_Point}\p{M}\p{Co}\p{Cn}\u2800\u{1D159}]+/gu;
/**
 * Знаки-цифры, которые `normalize` цифрами не делает: ⓵, ⓿, ❶, ➀, ➊, эфиопские
 * и других древних писем. Ряд — [первый знак, его цифра, сколько подряд]; все
 * знаки с Numeric_Type=Digit из Unicode 14 и два нуля в кружке.
 */
const SIGN_DIGITS = [
  [0x24F5, 1, 9], [0x24FF, 0, 1], [0x2776, 1, 9], [0x2780, 1, 9], [0x278A, 1, 9], [0x1F10B, 0, 1], [0x1F10C, 0, 1],
  [0x1369, 1, 9], [0x19DA, 1, 1], [0x10A40, 1, 4], [0x10E60, 1, 9], [0x11052, 1, 9],
] as const;

/** Цифра письма, у которого свои цифры: «٩», «९» → «9». Они идут подряд, от нуля. */
function asciiDigit(ch: string): string {
  const code = ch.codePointAt(0)!;
  let zero = code;
  while (code - zero < 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero -= 1;
  return String(code - zero);
}

/** Цифры знака: «²» → 2, «⑴» и «🄂» → 1 без скобок и точек. Не цифра и дробь — как есть. */
function plainDigits(ch: string): string {
  if (/\p{Nd}/u.test(ch)) {
    const same = ch.normalize('NFKC');
    return /^\d$/.test(same) ? same : asciiDigit(ch);
  }
  const at = ch.codePointAt(0)!;
  const row = SIGN_DIGITS.find(([from, , n]) => at >= from && at < from + n);
  if (row) return String(row[1] + at - row[0]);
  const same = ch.normalize('NFKC');
  return /^\D*\d+\D*$/.test(same) ? same.replace(/\D/g, '') : same;
}

/** Один знак с надстрочными — самыми обычными знаками; управляющий на экране — пробел. */
function plainSign(sign: string): string {
  const first = String.fromCodePoint(sign.codePointAt(0)!);
  if (/[\p{Cc}\u1680]/u.test(first)) return /[\t\n\r\v\f]/.test(first) ? first : ' ';
  if (/[^\P{Nd}0-9]|\p{No}/u.test(first)) return plainDigits(first);
  // Надстрочное снимается и с самой буквы: ударение над «к» склеилось бы в другую
  // букву, «ќ». Остаются «й» и «ё» — это буквы, на них держатся правила имён.
  const same = sign.normalize('NFKD')
    .replace(/[Ии]\p{M}*?\u0306|[Ее]\p{M}*?\u0308/gu, (m) => (m[0] + m[m.length - 1]).normalize('NFC'));
  // «´» разложился бы на пробел и ударение и разрезал бы ссылку пополам.
  return (/\s/.test(sign) ? same : same.replace(/\s/g, '')).replace(UNSEEN, SEAM);
}

/** «Голый» текст, и у каждого его знака — место в исходном. */
interface Bare { text: string; from: number[]; to: number[] }

/**
 * Текст, где каждая цифра, буква и тире — самые обычные, а на месте невидимого
 * — шов. Шов стоит и там, где сменилось письмо цифр: «7９».
 */
function bareOf(text: string): Bare {
  const chars: string[] = [];
  const from: number[] = [];
  const to: number[] = [];
  const add = (unit: string, a: number, b: number): void => { chars.push(unit); from.push(a); to.push(b); };
  const isDigit = (unit: string | undefined): boolean => unit !== undefined && /^\d$/.test(unit);
  // Обычные знаки — рядом, как есть; прочие — по одному, вместе с надстрочными.
  const sign = /[\t\n\r -~\u0401\u0410-\u044F\u0451]+(?!\p{M})|\P{M}\p{M}*|\p{M}+/gu;
  let zero = 0;
  for (let m = sign.exec(text); m; m = sign.exec(text)) {
    const usual = /^[\t\n\r -~\u0401\u0410-\u044F\u0451]+$/.test(m[0]);
    const plain = usual ? m[0] : plainSign(m[0]);
    for (let i = 0; i < plain.length; i++) {
      const a = usual ? m.index + i : m.index;
      const last = chars[chars.length - 1];
      if (plain[i] === SEAM && last === SEAM) continue;
      if (isDigit(plain[i])) {
        // Где у этого письма ноль: у соседних цифр одного письма он один.
        const own = text.codePointAt(a)! - Number(plain[i]);
        if (own !== zero && isDigit(last)) add(SEAM, a, a);
        zero = own;
      }
      add(plain[i], a, usual ? a + 1 : m.index + m[0].length);
    }
  }
  // Точка-двойник («․») между цифрами — тоже шов: иначе номер за ней сошёл бы за дробь.
  for (let i = 1; i + 1 < chars.length; i++) {
    if (chars[i] === '.' && text[from[i]] !== '.' && isDigit(chars[i - 1]) && isDigit(chars[i + 1])) chars[i] = SEAM;
  }
  return { text: chars.join(''), from, to };
}

/** Шов — пробел. */
const spaceSeams = (bare: Bare): Bare => ({ ...bare, text: bare.text.split(SEAM).join(' ') });

/** Шва нет. */
function joinSeams(bare: Bare): Bare {
  const keep = (_: unknown, i: number): boolean => bare.text[i] !== SEAM;
  return { text: bare.text.split(SEAM).join(''), from: bare.from.filter(keep), to: bare.to.filter(keep) };
}

/** Закрытое место текста и метка на нём. */
interface Hidden { from: number; to: number; label: string }

const LABEL = /\[+(?:ссылка|email|ник|имя|телефон(?: …\d*)?)\]+/g;

/**
 * Что закрыла маска: места в тексте — по тому, что она вернула. Оставленные
 * куски ищутся слева и ещё раз справа; закрытое — от самого левого конца
 * одного до самого правого начала следующего, то есть с запасом, но не меньше
 * настоящего. Куски не сошлись с текстом — закрыт он весь.
 */
function hiddenBy(mask: (t: string) => string, text: string): Hidden[] {
  const shown = mask(text);
  const labels = shown.match(LABEL) ?? [];
  const kept = shown.split(LABEL);
  const all: Hidden[] = [{ from: 0, to: text.length, label: '[скрыто]' }];
  const ends: number[] = [];
  let at = 0;
  for (const piece of kept) {
    const i = text.indexOf(piece, at);
    if (i < 0) return all;
    at = i + piece.length;
    ends.push(at);
  }
  const out: Hidden[] = [];
  at = text.length;
  for (let k = kept.length - 1; k > 0; k--) {
    if (at < kept[k].length) return all;
    at = text.lastIndexOf(kept[k], at - kept[k].length);
    if (at < ends[k - 1]) return all;
    // Метка стояла в тексте и до маски — это не находка.
    if (text.slice(ends[k - 1], at) !== labels[k - 1]) out.push({ from: ends[k - 1], to: at, label: labels[k - 1] });
  }
  return out;
}

/**
 * Почта буквами любого письма: «иван@почта.рф» и адрес с ударением над буквой.
 * Длина ограничена: без предела строка в сто тысяч букв без «@» вешала бы маску.
 */
const BARE_EMAIL = /[\p{L}\d._%+-]{1,200}@[\p{L}\d.-]{1,300}\.\p{L}{2,30}/gu;
/**
 * Цепочка цифр со швом внутри. Цифры там прятали или писали необычно: где в
 * ней номер, гадать незачем — от десяти цифр закрывается вся.
 */
const isSeamedChain = (found: string): boolean => /\d\u1680+\d/.test(found) && digitCount(found) >= 10;

function hiddenAll(re: RegExp, text: string, label: string, fits: (found: string) => boolean = () => true): Hidden[] {
  const out: Hidden[] = [];
  text.replace(re, (found: string, at: number) => {
    if (fits(found)) out.push({ from: at, to: at + found.length, label });
    return found;
  });
  return out;
}

/**
 * Адрес в тексте. Число внутри него — идентификатор страницы, не телефон.
 * Схема или «www.» обязательны: голый «wa.me/79…» этой границей не закрыт,
 * его по-прежнему режет маска номера, а реплика и переписка закрывают такую
 * ссылку целиком ещё до маски.
 */
const URL_IN_TEXT = /\b(?:https?:\/\/|www\.)[^\s<>"']+/giu;
/**
 * Цена с разрядами («15 000», «95 000–140 000») или «от X до Y», к которой
 * сразу примыкает знак валюты. Сплошное число без пробела сюда не входит:
 * «4152-412318» — номер, даже если следом написано «руб».
 */
const PRICE_GROUP = String.raw`\d{1,3}(?:[ \u00A0]\d{3})+`;
const PRICE_SHORT = String.raw`\d{1,7}`;
const PRICE_GROUPED = String.raw`(?:от[ \u00A0]+)?${PRICE_GROUP}(?:[ \u00A0]*(?:[${DASHES}]|до)[ \u00A0]*${PRICE_GROUP})?`;
const PRICE_OT_DO = String.raw`от[ \u00A0]+${PRICE_SHORT}[ \u00A0]+до[ \u00A0]+${PRICE_SHORT}`;
const PRICE_CURRENCY = String.raw`₽|(?:руб(?:\.|лей|ля|ль)?|тыс(?:\.|яч(?:а|и)?)?)(?!\p{L})`;
const PRICE_SPAN = new RegExp(
  String.raw`(?:₽[ \u00A0]*)?(?:${PRICE_GROUPED}|${PRICE_OT_DO})[ \u00A0]*(?:${PRICE_CURRENCY})|₽[ \u00A0]*(?:${PRICE_GROUPED}|${PRICE_OT_DO})`,
  'giu',
);

function spansOf(re: RegExp, text: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const m of text.matchAll(re)) {
    if (m.index === undefined || m[0].length === 0) continue;
    out.push([m.index, m.index + m[0].length]);
  }
  return out;
}

function urlSpans(text: string): Array<[number, number]> {
  return spansOf(URL_IN_TEXT, text);
}

function priceSpans(text: string): Array<[number, number]> {
  return spansOf(PRICE_SPAN, text);
}

function mergeSpans(spans: Array<[number, number]>): Array<[number, number]> {
  const sorted = spans.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0] || y[1] - x[1]);
  const out: Array<[number, number]> = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** Места адреса и цены в исходном тексте: шов внутри адреса границу не сдвигает. */
function protectedInOriginal(bare: Bare): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const [a, b] of [...urlSpans(bare.text), ...priceSpans(bare.text)]) {
    if (b <= a || a >= bare.from.length) continue;
    const end = Math.min(b, bare.from.length) - 1;
    out.push([bare.from[a], bare.to[end]]);
  }
  return mergeSpans(out);
}

function insideSpan(from: number, to: number, spans: Array<[number, number]>): boolean {
  return spans.some(([a, b]) => from >= a && to <= b);
}

/**
 * Маска номера — только вне адресов и цен. Кусок между ними судится как раньше:
 * номер, стоящий рядом с ценой, остаётся в незакрытом куске и скрывается.
 */
function redactPhonesOutside(text: string, keepTail: boolean): string {
  const protect = mergeSpans([...urlSpans(text), ...priceSpans(text)]);
  const phones = (part: string): string => part
    .split(DOTTED_NUMBER)
    .map((seg, i) => (i % 2 === 0 ? redactPhones(seg, keepTail) : seg))
    .join('');
  if (protect.length === 0) return phones(text);
  let out = '';
  let at = 0;
  for (const [a, b] of protect) {
    if (a > at) out += phones(text.slice(at, a));
    out += text.slice(Math.max(a, at), b);
    at = Math.max(at, b);
  }
  if (at < text.length) out += phones(text.slice(at));
  return out;
}

/**
 * Маска по тексту как есть и по нему же «голому» (ревью безопасности #4495).
 * «+7 914» и «123-45-67» с невидимым знаком между ними, номер арабскими
 * цифрами, верхними индексами или цифрами в кружках человек и модель прочтут
 * как номер, а маска — нет. Уберёт знак тот, кто печатает текст после маски, —
 * и номер склеится у всех на виду.
 *
 * Каждое чтение только называет места, а закрывается всё, что назвало хотя бы
 * одно: найденное первым второе не откроет, что бы ни сделало с соседними
 * знаками «голое» чтение. Остальной текст остаётся до знака: эмодзи-семья,
 * «м²», персидское слово.
 *
 * Чтения стоят по точности: шов — пробел («Иван|Петров», номер рядом с чужим
 * числом), шва нет («Ив|ан», ссылка целиком), текст как есть, почта и цепочка
 * цифр целиком.
 * Метку места даёт первое, что в нём что-то нашло.
 *
 * Предел назван: номер словами, иероглифами («一三») или через буквы и точки и
 * имя с подменёнными буквами (латинская «a» среди русских) маска не узнаёт;
 * имя и ссылку — если невидимый знак стоит и внутри них, и вместо пробела рядом.
 */
function masked(text: string, mask: (t: string) => string): string {
  const seamed = bareOf(text);
  // Обычный текст читается один раз; исключение — почта русскими буквами.
  if (seamed.text === text && hiddenAll(BARE_EMAIL, text, '', (found) => /[^ -~]/.test(found)).length === 0) return mask(text);
  const spaced = spaceSeams(seamed);
  const joined = joinSeams(seamed);
  const inText = (bare: Bare, found: Hidden[]): Hidden[] => found.filter((h) => h.to > h.from)
    .map((h) => ({ from: bare.from[h.from], to: bare.to[h.to - 1], label: h.label }));
  const readings = [
    inText(spaced, hiddenBy(mask, spaced.text)),
    inText(joined, hiddenBy(mask, joined.text)),
    hiddenBy(mask, text),
    // Почта — там, где швов уже нет: знак мог стоять и в самой зоне, «р|ф».
    inText(joined, hiddenAll(BARE_EMAIL, joined.text, '[email]')),
    inText(seamed, hiddenAll(PHONE_CANDIDATE, seamed.text, '[телефон]', isSeamedChain)),
  ];
  // Адрес и цена — по тексту без швов: чтение, где шов стал пробелом, не должно
  // закрыть идентификатор или цену, которые в целом адресе телефоном не были.
  const kept = protectedInOriginal(joined);
  const found = readings.flatMap((list, reading) => list.map((h) => ({ ...h, reading })))
    .filter((h) => !h.label.startsWith('[телефон') || !insideSpan(h.from, h.to, kept))
    .sort((a, b) => a.from - b.from || a.to - b.to);

  let out = '';
  let shownTo = 0;
  for (let i = 0; i < found.length;) {
    const { from } = found[i];
    let { to } = found[i];
    const labels: string[][] = readings.map(() => []);
    for (; i < found.length && (found[i].from < to || found[i].from === from); i++) {
      to = Math.max(to, found[i].to);
      labels[found[i].reading].push(found[i].label);
    }
    out += text.slice(shownTo, from) + (labels.find((l) => l.length > 0) ?? []).join(' ');
    shownTo = to;
  }
  return out + text.slice(shownTo);
}

export interface RedactOptions {
  /**
   * Оставить четыре последние цифры номера: «[телефон …4567]». Для помощника
   * кабинета партнёра — инструмент CRM ищет клиента по 4+ цифрам, а без хвоста
   * «найди клиента +7 914 …» молча не находил бы никого. По четырём цифрам
   * человека не узнать.
   */
  keepPhoneTail?: boolean;
}

/** Заменяет email и телефоны на нейтральные плейсхолдеры. */
export function redactPII(text: string | null | undefined, opts: RedactOptions = {}): string {
  return text ? masked(text, (t) => maskPII(t, opts)) : '';
}

function maskPII(text: string, opts: RedactOptions = {}): string {
  // Почта — раньше номеров, как и раньше. Адрес и цена из этой строки номером не считаются.
  const out = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]');
  return redactPhonesOutside(out, opts.keepPhoneTail === true);
}

/**
 * Реплики человека в разговоре — через redactPII; остальные роли как есть.
 *
 * Граница ПД перед зарубежной моделью для чата Кузьмича (аудит 15.10, W2-5):
 * до неё текст туриста уходил в модель как есть, а redactPII стоял только
 * перед веб-поиском. Чистится то, что написал человек (роль `user`):
 * системный промпт и выводы инструментов несут данные платформы — телефон
 * оператора, МЧС, 112, — и турист получает их от Кузьмича намеренно. Свой
 * телефон и почту в разговор вписывает только человек.
 *
 * Детерминированные шаги (бронь, контроль выхода) читают сырой текст ДО этой
 * границы: им телефон нужен, и модели они его не передают.
 */
export function redactUserTurns<T extends { role: string; content: string }>(turns: readonly T[]): T[] {
  return turns.map((m) => (m.role === 'user' ? { ...m, content: redactTurnPD(m.content) } : m));
}

/**
 * Имя после явного представления (ревью безопасности PR #3840): «меня зовут
 * иван петров», «МЕНЯ ЗОВУТ ИВАН», «Меня зовут: Иван», «My name is: john»,
 * два пробела между именем и фамилией. До ревью имя ловилось только с большой
 * буквы, после пробела или тире и при обороте с маленькой «меня».
 *
 * Оборот ищется без учёта регистра, имя — по форме слова. Первое слово — в
 * любом регистре. Следующие (до двух) — с большой буквы, капсом или
 * строчными, но с окончанием фамилии или отчества: иначе «меня зовут иван и
 * я хочу на Мутновский» потеряло бы полфразы вместе с вулканом.
 *
 * Без просмотра назад (lookbehind): модуль идёт в клиентский бандл
 * (Safari < 16.4).
 */
const NAME_FIRST = '(?:\\p{Lu}{2,}|\\p{L}\\p{Ll}+)';
const NAME_NEXT = '(?:\\p{Lu}{2,}|\\p{Lu}\\p{Ll}+|\\p{Ll}+(?:ов|ова|ев|ева|ёв|ёва|ин|ина|ын|ына|ский|ская|цкий|цкая|енко|ук|юк|вич|вна|ична))';
const SPOKEN_NAME = `${NAME_FIRST}(?:(?:[ \\t]+|[ \\t]*-[ \\t]*)${NAME_NEXT}(?![\\p{L}])){0,2}`;
const INTRO_TRIGGER = '(?:^|[^\\p{L}])(?:зовут|мо[её]\\s+имя|my\\s+name\\s+is|имя\\s*:|name\\s*:)[ \\t]*[—–:-]?[ \\t]*';

/** Заменяет на «[имя]» имя за каждым оборотом представления. */
function maskIntroducedNames(text: string): string {
  const trigger = new RegExp(INTRO_TRIGGER, 'giu');
  const name = new RegExp(SPOKEN_NAME, 'uy');
  let out = '';
  let last = 0;
  for (let m = trigger.exec(text); m; m = trigger.exec(text)) {
    const at = m.index + m[0].length;
    name.lastIndex = at;
    const n = name.exec(text);
    if (n) {
      out += `${text.slice(last, at)}[имя]`;
      last = at + n[0].length;
      trigger.lastIndex = last;
    } else if (m[0].length === 0) {
      trigger.lastIndex += 1;
    }
  }
  return out + text.slice(last);
}

/**
 * Реплика человека перед зарубежной моделью: телефон и почта (redactPII), а
 * ещё имя, которым человек представился явно, ссылки на профили соцсетей и
 * @ники (проверка безопасности ИИ-части 26.11, слово владельца «чини Карт
 * бланш»). До этого дня из реплики уходили только телефон и почта, а заявка
 * в чате — «Меня зовут Иван Петров, +7…, согласен» — оставалась в истории и
 * на следующих ходах несла имя в модель.
 *
 * Строже redactChatPD нарочно не сделано. Правила «Это X.» и «Я X.» здесь нет:
 * в разговоре о поле «Мы на вулкане. Это Горелый.» — место, а не имя, и
 * Кузьмич, потерявший место, хуже, чем Кузьмич, узнавший имя. Ссылки на свой
 * сайт и на любые страницы, кроме профилей соцсетей, остаются: в них нет
 * человека, а модели они нужны.
 */
export function redactTurnPD(text: string | null | undefined): string {
  return text ? masked(text, maskTurnPD) : '';
}

function maskTurnPD(text: string): string {
  let out = text.replace(/\b(?:https?:\/\/)?(?:www\.|m\.)?(?:vk\.com|vk\.ru|t\.me|telegram\.me|instagram\.com|ok\.ru|wa\.me|max\.ru)\/\S+/gi, '[ссылка]');
  // Почта — раньше ников: «a@b.ru» не должен стать «a[ник]».
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]');
  out = out.replace(/(^|[^\w@])@[A-Za-z0-9_]{3,32}\b/g, '$1[ник]');
  const NAME = '[А-ЯЁA-Z][а-яёa-z]+(?:[ -][А-ЯЁA-Z][а-яёa-z]+){0,2}';
  out = maskIntroducedNames(out);
  // «I'm John.» — только имя с большой буквы и конец фразы за ним: «I'm at
  // the crater» остаётся. Русского «Я Иван» и «Это Иван» здесь нет нарочно
  // (см. выше: «Это Горелый» — место).
  out = out.replace(new RegExp(`((?:^|[\\s,.!])(?:I'm|I’m|I\\s+am))(\\s+)(${NAME})(?=\\s*(?:[.,!;\\n)]|$))`, 'gu'), '$1$2[имя]');
  out = out.replace(new RegExp(`(с\\s+уважением,?\\s*)(${NAME})\\s*$`, 'iu'), '$1[имя]');
  return maskPII(out);
}

/** Есть ли в тексте детектируемые ПД (телефон/email). */
export function hasPII(text: string | null | undefined): boolean {
  return Boolean(text) && redactPII(text) !== text;
}

/**
 * Обрезать текст ДО маски, не оставив маске обрубка.
 *
 * Маска узнаёт телефон, почту и имя только целиком. Срез по длине может
 * разрезать их пополам: от «+7 914 123-45-67» остаётся «+7 914 123-45-», от
 * почты — «ivan.petrov@example.c», и такой обрубок маска пропускает. Поэтому у
 * обрезанного текста отрезается последнее слово и следом хвост из цифр и
 * знаков телефона. Короче `max` — текст не меняется, `cut: false`.
 *
 * Зачем срезать до маски вообще: маска на длинной строке дорога, а значение
 * свободного ввода длины не имеет (ревью очереди заявок 11.12).
 */
export function cutBeforeRedact(text: string, max: number): { text: string; cut: boolean } {
  if (text.length <= max) return { text, cut: false };
  return { text: text.slice(0, max).replace(/\S*$/, '').replace(/[\d+()\s.-]+$/, ''), cut: true };
}

/**
 * Маска ПД для текста, уходящего в Telegram партнёру (разбор 03.11, п.6):
 * сверх телефона и почты — ссылки на профили (vk, t.me, instagram и любые
 * адреса), @ники, имя, которым человек представился («меня зовут Анна»,
 * «это Иван», подпись «— Мария»), и известные имена отправителя (`names`).
 * Имя вне этих оборотов не угадывается: любое слово с большой буквы — это и
 * «Камчатка», и «Авачинский».
 */
export function redactChatPD(text: string | null | undefined, names: ReadonlyArray<string | null | undefined> = []): string {
  // Известное имя ищется и в том виде, в каком записано, и «голым».
  const known = names.flatMap((n) => (n ? [n, joinSeams(bareOf(n)).text, spaceSeams(bareOf(n)).text] : []));
  return text ? masked(text, (t) => maskChatPD(t, known)) : '';
}

function maskChatPD(text: string, names: ReadonlyArray<string | null | undefined>): string {
  // Ссылки: со схемой и голые домены соцсетей.
  let out = text.replace(/\bhttps?:\/\/\S+/gi, '[ссылка]');
  out = out.replace(/\b(?:www\.)?(?:vk\.com|vk\.ru|m\.vk\.com|t\.me|telegram\.me|instagram\.com|ok\.ru|wa\.me|max\.ru)\/\S+/gi, '[ссылка]');
  // Почта — раньше ников: «a@b.ru» не должен стать «a[ник]».
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]');
  out = out.replace(/(^|[^\w@])@[A-Za-z0-9_]{3,32}\b/g, '$1[ник]');
  // Представился: «меня зовут Анна», «я — Иван Петров», «это Мария», «my name is John».
  const NAME = '[А-ЯЁA-Z][а-яёa-z]+(?:[ -][А-ЯЁA-Z][а-яёa-z]+){0,2}';
  out = maskIntroducedNames(out);
  // «Это Иван.», «Я — Мария,»: только если за именем конец фразы — иначе «это Авачинский вулкан».
  out = out.replace(new RegExp(`((?:^|[\\s,.!])(?:[Ээ]то|[Яя]|I'm|I\\s+am))(\\s*[—–-]?\\s*)(${NAME})(?=\\s*(?:[.,!;\\n)]|$))`, 'gu'), '$1$2[имя]');
  // Подпись в конце: «— Мария», «С уважением, Иван».
  out = out.replace(new RegExp(`(с\\s+уважением,?\\s*|спасибо,?\\s*|^|\\n)([—–-]\\s*)?(${NAME})\\s*$`, 'iu'), (m, pre: string, dash: string | undefined, name: string) =>
    (pre && /уважением|спасибо/i.test(pre)) || dash ? `${pre}${dash ?? ''}[имя]` : m);
  for (const n of names) {
    const t = n?.trim();
    if (!t || t.length < 2) continue;
    for (const part of [t, ...t.split(/\s+/).filter((w) => w.length >= 3)]) {
      const esc = part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // Без lookbehind: модуль идёт в клиентский бандл (Safari < 16.4).
      out = out.replace(new RegExp(`(^|[^\\p{L}])${esc}(?![\\p{L}])`, 'giu'), '$1[имя]');
    }
  }
  return maskPII(out);
}
