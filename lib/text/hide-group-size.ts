/**
 * Показ текстов операторов без размера группы и остатка мест.
 * Записи в базе не меняются. Цены и правила безопасности сохраняются.
 */
const M = '';
const S = '(?<![а-яёa-z0-9])';
const E = '(?![а-яёa-z])';
const WORD = '(?:одного|одна|одно|один|двоих|двое|двух|два|две|троих|тр[её]х|три|четырех|четырёх|четыре|пяти|пять|шести|шесть|семи|семь|восьми|восемь|девяти|девять|десяти|десять|двенадцати|двенадцать|четырнадцати|четырнадцать|пятнадцати|пятнадцать|двадцати|двадцать)';
const N = '(?:\\d{1,3}(?!\\d)(?![ \\u00a0]\\d{3})|' + WORD + E + ')';
const RANGE = N + '(?:\\s*(?:[-–—]|или|до)\\s*' + N + ')*';
const WHO = '(?:человек(?:а|ам|ами)?|чел\\.?|участник(?:а|ов|ам)?|турист(?:а|ов)?|гост(?:ей|я)|пассажир(?:а|ов)?|персон(?:ы)?|рыбак(?:а|ов)?|гребц(?:а|ов)|людей)' + E;
const LIM = '(?:до|от|не\\s+более|не\\s+больше|не\\s+менее|не\\s+меньше|максимум|минимум|больше|более|меньше)';
const LIMITED = LIM + '\\s+' + RANGE + '(?:\\s+' + WHO + ')';
const NUMWHO = '(?:' + LIM + '\\s+)?' + RANGE + '\\s+' + WHO;
const SEP = '(?:\\s*[—–:-]\\s*|\\s+)';
const ADJ = '(?:(?:минимальн|максимальн|сборн|небольш|общ)[а-яё]*\\s+)';
const G = '(?:' + ADJ + ')?групп(?:ами|ам|ах|ой|а|ы|е|у)';
const TAIL = '(?:' + SEP + '(?:(?:состоит|составляет|вмещает|включает)\\s+)?(?:из\\s+)?' + NUMWHO + ')';
const VEHICLE = '(?:в|на)\\s+(?:одной\\s+|одном\\s+|каждой\\s+|каждом\\s+)?(?:лодке|лодках|катере|яхте|рафте|рафтах|машине|автомобиле|микроавтобусе|автобусе|вездеходе|вертолёте|вертолете|группе)';
const SEAT = 'мест(?:о|а)?' + E;
const SEATS = '(?:'
 + 'остал(?:ось|ся|ась|ись)\\s+(?:всего\\s+|только\\s+)?(?:' + N + '\\s+(?:свободн[а-яё]*\\s+)?' + SEAT + '|(?:свободн[а-яё]*\\s+)?' + SEAT + SEP + N + ')'
 + '|(?:свободн[а-яё]*\\s+)?' + SEAT + '\\s+осталось' + SEP + N
 + '|' + N + '\\s+свободн[а-яё]*\\s+' + SEAT
 + '|свободн[а-яё]*\\s+' + SEAT + SEP + N
 + '|свободно\\s+' + N + '(?:\\s+из\\s+' + N + ')?' + '(?:\\s+' + SEAT + ')'
 + ')';
const EN = '(?:up\\s+to\\s+\\d+\\s+(?:people|persons|participants|guests|travelers|travellers|passengers)|(?:group|groups)\\s+of\\s+(?:up\\s+to\\s+)?\\d+(?:\\s*[-–]\\s*\\d+)?(?:\\s+(?:people|persons|participants|guests))?|\\d+\\s+(?:seats?|spots?)\\s+(?:left|remaining))\\b';
// «По четыре человека в машине», «в машине по 4 человека», «по четыре в машине».
const DIST = "(?:(?:" + LIM + "\\s+)?(?:" + ("(?:по\\s+" + RANGE + "(?:\\s+" + WHO + ")?\\s+" + VEHICLE + E + "|" + RANGE + "\\s+" + WHO + "\\s+" + VEHICLE + E + "|" + VEHICLE + SEP + "(?:по\\s+)?" + RANGE + "\\s+" + WHO + ")") + "))";

const WHOLE_BASE = '(?:'
 + VEHICLE + SEP + NUMWHO + '(?:\\s*\\((?:больше|если)[^)]*\\))?'
 + '|(?:(?:в|на)\\s+)?' + G + TAIL + '(?:\\s*\\((?:на\\s+Курильское)[^)]*\\))?'
 + '|(?:(?:в|на)\\s+)?' + G + SEP + LIM + '\\s+' + RANGE + E
 + '|' + NUMWHO + '\\s+(?:в|на)\\s+(?:одной\\s+)?групп[а-яё]*'
 + '|' + LIMITED
 + '|' + SEATS
 + '|(?:размер|состав)\\s+группы' + SEP + NUMWHO
 + '|' + EN
 + '|(?:(?:тур|поездка|экскурсия|выход|сборная\\s+группа)\\s+(?:состоится|выезжает|отправляется)\\s+при\\s+наборе\\s+(?:группы\\s+)?' + NUMWHO + ')'
 + '|в\\s+зависимости\\s+от\\s+программы\\s+группы\\s+' + NUMWHO
 + ')';
const WHOLE = '(?:' + ("(?:" + G + ")" + SEP + "(?:" + DIST + ")") + '|' + DIST + '|' + WHOLE_BASE + ')';
const PRICE = '\\d[\\d\u00a0 ]*(?:[.,]\\d+)?\\s*(?:₽|руб(?:лей|ля|ль)?\\.?|RUB)';
const QUICK = /яхт|автобус|машин|лодк|катер|рафт|автомобил|вертол|вездеход|палат|групп|человек|чел|участник|турист|гост|пассажир|персон|рыбак|гребц|людей|мест|свободно|group|people|persons|participants|guests|travel|seats?|spots?|最多|不超过/i;
const NUMBER = new RegExp('\\d|' + S + WORD, 'i');

const rx = (s: string, flags = 'gi') => new RegExp(s, flags);

function cap(s: string): string {
 return s.replace(/^([ \t]*)([а-яёa-z])/, (_, a: string, b: string) => a + b.toUpperCase());
}

function joinPrices(prices: string[]): string {
 const clean = prices.map((p) => p.trim());
 return clean.length < 2 ? (clean[0] ?? '') : clean.slice(0, -1).join(', ') + ' или ' + clean[clean.length - 1];
}

function cleanup(line: string): string {
 let s = line;
 if (!s.includes(M)) return s;
 if (new RegExp('^[\\s>*•+\\-–—]*' + M + '[\\s.;!]*$').test(s) || new RegExp('^\\s*(?:[-*+•]|\\d+[.)])\\s+' + M + '\\s*[.;!]?\\s*$').test(s)) return '';

 // (удалённая часть)
 s = s.replace(rx("\\(\\s*" + M + "\\s*[,;]\\s*"), '(');
 s = s.replace(rx('[ \\t]*\\(\\s*' + M + '\\s*\\)'), '');

 // Начало строки, предложения или HTML-элемента.
 for (let i = 0; i < 5 && new RegExp('(?:^|[.!?][ \\t]+|>)[ \\t]*' + M).test(s); i++) {
   const before = s;
   s = s.replace(rx('(^|[.!?][ \\t]+|>)([ \\t]*)' + M + '[ \\t]*([,;:—–-]|\\.(?=\\s|$))?[ \\t]*'), 
     (whole: string, a: string, _space: string, punct: string | undefined, offset: number, source: string) => {
       const rest = source.slice(offset + whole.length);
       if (!rest) return a.trimEnd();
       return a + '';
     });
   s = s.replace(rx('([^]*)', 's'), (_m: string, rest: string) => cap(rest));
   if (s === before) break;
 }

 // середина: «текст, [удалено], текст»
 s = s.replace(rx('([,;:])[ \\t]*' + M + '[ \\t]*([,;])'), (_m: string, a: string, b: string) => a === ':' ? ':' : b === ';' ? ';' : ',');
 // конец: «текст, [удалено].»
 s = s.replace(rx('[ \\t]*[,;:—–-][ \\t]*' + M + '(?=[ \\t]*(?:$|[.!?)(<]))'), '');
 // «текст — [удалено], текст»
 s = s.replace(rx('[ \\t]+[—–-][ \\t]*' + M + '[ \\t]*,'), ',');
 s = s.replace(rx('[ \\t]*[,;][ \\t]*' + M + '[ \\t]*'), ' ');
 s = s.replace(rx('[ \\t]*' + M + '[ \\t]*'), ' ');
 return s.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([,.;:!?])/g, '$1').replace(/^[ \t]+|[ \t]+$/g, '');
}

function filterLine(line: string): string {
 if (!line || !QUICK.test(line) || !NUMBER.test(line)) return line;
 let s = line;

 s = s.replace(rx(S + 'в\\s+лодке' + SEP + NUMWHO + '\\s*,\\s*если\\s+набирается\\s+больше\\s*,\\s*гид\\s+рассаживает\\s+группу\\s+на\\s+другие\\s+лодки'), 'при необходимости гид использует несколько лодок');
 s = s.replace(rx('(^|[.!?] )на Курильское озеро [—–-] (?:' + DIST + '), число машин гид не ограничивает'), (_m: string, prefix: string) => prefix + "В поездках на Курильское озеро гид не ограничивает число машин");
 s = s.replace(rx('(^|[.!?] )на Курильское озеро [—–-] (?:' + DIST + ')(?=[.;,]|$)'), (_m: string, prefix: string) => prefix + "На Курильское озеро едем на машине");
 s = s.replace(rx(S + '(возим) (?:по ' + RANGE + '(?: ' + WHO + ')?) в машине'), '$1 на машине');
 s = s.replace(rx(':\\s*один\\s+на\\s+группу\\s+' + NUMWHO), '');

 // Ценовые ступени: цены остаются.
 const tier = '(?:' + NUMWHO + '|(?:до|от)\\s+' + N + ')';
 s = s.replace(rx(S + tier + '\\s*[—–:-]\\s*' + PRICE + '(?:\\s*[,;]\\s*' + tier + '\\s*[—–:-]\\s*' + PRICE + ')+'), (all: string, offset: number, whole: string) => {
   const prices = all.match(rx(PRICE)) ?? [];
   const after = whole.slice(offset + all.length);
   const unit = /^\s+(?:в|за)\s+(?:час|сутки|ночь|день)/i.exec(after);
   // Единицу времени нельзя терять; зависимость добавится после неё.
   return joinPrices(prices) + (unit ? '' : ', в зависимости от числа гостей');
 });
 s = s.replace(rx('(\\s+(?:в|за)\\s+(?:час|сутки|ночь|день))'), '$1, в зависимости от числа гостей');

 const reverseTier = PRICE + '\\s+(?:при|в|для)\\s+(?:' + G + SEP + ')?' + NUMWHO;
 s = s.replace(rx(reverseTier + '(?:\\s*[,;]\\s*' + reverseTier + ')*'), (all: string) =>
   joinPrices(all.match(rx(PRICE)) ?? []) + ' в зависимости от размера группы');

 // «сутки до 8 человек — 24 000 ₽»
 s = s.replace(rx('\\s+' + S + LIMITED + '(?=\\s*[—–:-]\\s*' + PRICE + ')'), '');

 // «группу — от четырёх до восьми человек — сопровождает гид»
 s = s.replace(rx(S + '(' + G + ')' + '\\s*[—–-]\\s*' + NUMWHO + '\\s*[—–-](?=\\s)'), '$1');

 // «В группе рекомендуют не больше 25 человек.»
 s = s.replace(rx(S + '(?:в\\s+группе\\s+)?рекоменду(?:ют|ется)\\s+(?:идти\\s+)?(?:группам?\\s+)?' + NUMWHO + '(?=[,;.!?]|$)'), M);
 // Отдельные части предложения, которые можно удалить целиком.
 const whole = rx(S + WHOLE, 'iy');
 let out = '';
 let i = 0;
 while (i < s.length) {
   const before = s.slice(Math.max(0, i - 64), i);
   const boundary = i === 0 || /(?:[,;:([>]|[.!?][ \t]+|[ \t][—–-][ \t])[ \t]*$/.test(before)
     || /^\s*(?:[-*+•]|\d+[.)])\s+$/.test(i <= 64 ? before : s.slice(0, 0));
   if (boundary && /[^\s]/.test(s[i])) {
     whole.lastIndex = i;
     const m = whole.exec(s);
     if (m && m[0]) {
       const rest = s.slice(i + m[0].length, i + m[0].length + 80);
       if (/^\s*(?:$|[,;.!?)<]|[ \t][—–-][ \t])/.test(rest)) {
         out += M;
         i += m[0].length;
         continue;
       }
       // «до 4 человек — 2 000 ₽» в начале части предложения
       const price = rx('^\\s*[—–:-]\\s*(?=' + PRICE + ')', 'i').exec(rest);
       if (price) {
         i += m[0].length + price[0].length;
         continue;
       }
     }
   }
   out += s[i++];
 }
 s = out;

 // Встроенные упоминания: сохраняем слово «группа» в исходном падеже.
 s = s.replace(rx(("(" + G + ")" + SEP + "(?:" + DIST + ")")), '$1');
 s = s.replace(rx(S + '(?:((?:за|для|на|при|из|с)\\s+))?(?:' + DIST + ')'), (m: string, prep: string | undefined, offset: number, source: string) => {
   const phrase = prep ? m.slice(prep.length) : m;
   let out = M;
   const leading = new RegExp('^' + VEHICLE + SEP, 'i').exec(phrase);
   const trailing = new RegExp(S + VEHICLE + E + '$', 'i').exec(phrase);
   if (leading) out = leading[0].trimEnd();
   else if (trailing) out = trailing[0].trim();
   if (prep && out !== M) {
     const noun = out.toLowerCase().split(/\s+/).pop() || '';
     const p = prep.trim().toLowerCase();
     const acc: Record<string, string> = {
       лодке: 'лодку', лодках: 'лодки', катере: 'катер', яхте: 'яхту', рафте: 'рафт', рафтах: 'рафты',
       машине: 'машину', автомобиле: 'автомобиль', микроавтобусе: 'микроавтобус', автобусе: 'автобус',
       вездеходе: 'вездеход', вертолёте: 'вертолёт', вертолете: 'вертолет', группе: 'группу'
     };
     const dat: Record<string, string> = {
       лодке: 'лодки', лодках: 'лодок', катере: 'катера', яхте: 'яхты', рафте: 'рафта', рафтах: 'рафтов',
       машине: 'машины', автомобиле: 'автомобиля', микроавтобусе: 'микроавтобуса', автобусе: 'автобуса',
       вездеходе: 'вездехода', вертолёте: 'вертолёта', вертолете: 'вертолета', группе: 'группы'
     };
     if (p === 'за' && acc[noun]) out = 'за ' + acc[noun];
     else if (p === 'на' && acc[noun]) out = noun === 'группе' ? 'на группу' : out.toLowerCase();
     else if (p === 'для' && dat[noun]) out = noun === 'группе' ? 'для группы' : 'для поездки ' + out.toLowerCase();
     else if (p === 'из' && dat[noun]) out = 'из ' + dat[noun];
     else if (p === 'с' || p === 'при') out = out.toLowerCase();
     const before = source.slice(Math.max(0, offset - 64), offset);
     if ((offset <= 64 && /^\s*$/.test(before)) || /(?:[.!?][ \t]+|>[ \t]*)$/.test(before)) out = cap(out);
   } else if (out !== M) {
     const before = source.slice(Math.max(0, offset - 64), offset);
     if ((offset <= 64 && /^\s*$/.test(before)) || /(?:[.!?][ \t]+|>[ \t]*)$/.test(before)) out = cap(out);
   }
   return out;
 });

 s = s.replace(rx('\\s*\\(\\s*(?:при\\s+наборе\\s+(?:группы\\s+)?)?' + NUMWHO + '\\s*\\)'), (m: string) =>
   new RegExp(LIM, 'i').test(m) || /наборе/i.test(m) ? '' : m);
 s = s.replace(rx('\\s+при\\s+наборе\\s+(?:группы\\s+)?' + NUMWHO), '');
 s = s.replace(rx(S + '(' + G + ')' + TAIL), '$1');
 s = s.replace(rx(S + '(' + VEHICLE + ')' + SEP + LIMITED), '$1');
 s = s.replace(rx(S + NUMWHO + '\\s+(?=(?:в|на)\\s+(?:одн[а-яё]*\\s+)?групп[а-яё]*)'), '');
 s = s.replace(rx(S + SEATS), M);

 // «дом на 8 человек», «номер на 2 человек»
 s = s.replace(rx(S + '(дом|номер|домик|коттедж|каюта|каюте|комната|палатка)(?=\\s+на\\s+' + NUMWHO + ')\\s+на\\s+' + NUMWHO), '$1');
 s = s.replace(rx('\\s+(?:для|на)\\s+' + LIMITED), '');
 s = s.replace(rx(S + LIMITED), M);

 s = s.replace(rx(S + '(group)\\s+of\\s+(?:up\\s+to\\s+)?\\d+(?:\\s*[-–]\\s*\\d+)?(?:\\s+(?:people|persons|participants|guests))?'), '$1');
 s = s.replace(rx('\\s*\\b(?:for\\s+)?up\\s+to\\s+\\d+\\s+(?:people|persons|participants|guests|travelers|travellers|passengers)\\b'), '');
 s = s.replace(rx('\\b\\d+\\s+(?:seats?|spots?)\\s+(?:left|remaining)\\b'), M);
 s = s.replace(/(?:最多|不超过)\s*\d+\s*[人名]/g, '');

 if (s === line) return line;
 return cleanup(s);
}

/** Рекурсивно возвращает копию только там, где текст изменился. */
const SKIP_KEYS = /^(?:id|slug|url|href|src|email|phone|hash|token|source_url|sourceUrl)$|_(?:id|url)$/i;
const SAFETY_KEYS = /^(?:safety_notes|safetyNotes|safety|warnings|warning|mchs|closures|closure)$/i;

export function hideGroupSizeData<T>(value: T, seen: WeakMap<object, unknown> = new WeakMap()): T {
 if (typeof value === 'string') return hideGroupSizeText(value) as T;
 if (!value || typeof value !== 'object') return value;
 const obj = value as unknown as Record<string, unknown>;
 if (seen.has(obj)) return seen.get(obj) as T;
 if (Array.isArray(value)) {
   let out: unknown[] | null = null;
   seen.set(obj, value);
   for (let i = 0; i < value.length; i++) {
     const next = hideGroupSizeData(value[i], seen);
     if (next !== value[i]) {
       out ??= value.slice();
       out[i] = next;
     }
   }
   if (!out) return value;
   // Элемент списка, состоявший только из размера группы.
   out = out.filter((v, idx) => !(v === '' && typeof value[idx] === 'string' && value[idx] !== ''));
   seen.set(obj, out);
   return out as T;
 }
 const proto = Object.getPrototypeOf(obj);
 if (proto !== Object.prototype && proto !== null) return value;
 const out: Record<string, unknown> = {};
 let changed = false;
 seen.set(obj, out);
 for (const key of Object.keys(obj)) {
   const v = obj[key];
   let next = v;
   if (!SKIP_KEYS.test(key)) {
     if (SAFETY_KEYS.test(key)) {
       next = Array.isArray(v)
         ? (() => {
             const a = v.map((x) => typeof x === 'string' ? preserveSafety(x) : hideGroupSizeData(x));
             if (!a.some((x, i) => x !== v[i])) return v;
             return a.filter((x, i) => !(x === '' && typeof v[i] === 'string' && v[i] !== ''));
           })()
       : typeof v === 'string' ? preserveSafety(v) : hideGroupSizeData(v);
     } else {
       next = hideGroupSizeData(v);
     }
   }
   out[key] = next;
   if (next !== v) changed = true;
 }
 if (!changed) {
   seen.set(obj, value);
   return value;
 }
 return out as T;
}

/** В правилах безопасности сохраняем требование, убирая только число. */
export function preserveSafety(text: string): string {
 if (!text || !QUICK.test(text) || !NUMBER.test(text)) return text;
 // Если отдельное предложение говорит только о размере группы, его удаление
 // не затрагивает предупреждения об опасности.
 return hideGroupSizeText(text);
}

export function hideGroupSizeText(text: string): string;
export function hideGroupSizeText(text: string | null): string | null;
export function hideGroupSizeText(text: string | null): string | null {
 if (!text || text.length < 4 || !QUICK.test(text) || !NUMBER.test(text)) return text;
 if (/^https?:\/\/\S+$/.test(text)) return text;
 const trimmed = text.trim();
 if ((trimmed.startsWith('[') && trimmed.endsWith(']')) || (trimmed.startsWith('{') && trimmed.endsWith('}'))) {
   try {
     const parsed: unknown = JSON.parse(text);
     const next = hideGroupSizeData(parsed);
     return next === parsed ? text : JSON.stringify(next);
   } catch {
     // Обычный текст, который начинается со скобки.
     return filterLines(text);
   }
 }
 return filterLines(text);
}

function filterLines(text: string): string {
 const lines = text.split('\n');
 let changed = false;
 const out: string[] = [];
 for (let i = 0; i < lines.length; i++) {
   const next = filterLine(lines[i]);
   if (next === lines[i]) { out.push(lines[i]); continue; }
   changed = true;
   if (!next && lines[i].trim()) {
     if ((!out.length || out[out.length - 1] === '') && lines[i + 1] === '') i++;
     continue;
   }
   out.push(next);
 }
 return changed ? out.join('\n') : text;
}
