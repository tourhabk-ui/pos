/**
 * Публичные статьи и посадочные не называют размер группы и остаток мест.
 * Работает при чтении: статья, сохранённая в базе, тоже не отдаёт эти числа.
 * Тексты операторов в базе не меняются.
 */

// В JS граница слова \b не работает с кириллицей, поэтому границы — явные.
const START = '(?<![а-яёa-z0-9])';
const END = '(?![а-яёa-z])';
const WORD = '(?:одно|одна|один|одного|два|двух|двое|три|тр[её]х|четыре|четыр[её]х|пять|пяти|шесть|шести|семь|восьми|восемь|девять|девяти|десять|десяти|двенадцати|четырнадцати|пятнадцати|двадцати)';
const N = '(?:\\d{1,3}(?!\\d)(?![ \\u00a0]\\d{3})|' + WORD + ')';
const RANGE = N + '(?:\\s*[-–—]\\s*' + N + '|\\s+до\\s+' + N + ')?';
const WHO = '(?:человек(?:а)?|чел\\.?|участник(?:а|ов)?|турист(?:а|ов)?|гост(?:ей|я)|пассажир(?:а|ов)?|персон(?:ы)?|рыбак(?:а|ов)?|гребц(?:а|ов))(?![а-яё])';
const LIMIT = '(?:до|от|не\\s+более|не\\s+больше|не\\s+менее|максимум|минимум|меньше|больше)';

const PATTERNS = [
  // «Группа — до 14 человек», «в группе не больше 12 человек», «минимальная группа — 5 человек»
  START + 'групп(?:а|ы|е|у|ой|ами|ам|ах)?[^.!?;\\n|,]{0,25}?' + START + '(?:' + LIMIT + '|из|по)\\s+' + RANGE + '(?![а-яё])(?!\\s*(?:лет|года|год\\b|дн|день|сут|час|мин|км|м' + END + '|руб|тыс|%|°|℃|₽|январ|феврал|март|апрел|ма[яй]|июн|июл|август|сентябр|октябр|ноябр|декабр))',
  START + 'групп(?:а|ы|е|у|ой|ами)?\\s*[—–:-]?\\s*(?:из\\s+)?' + RANGE + '\\s+' + WHO,
  START + RANGE + '\\s+' + WHO + '\\s+(?:в|на)\\s+(?:одной\\s+)?групп(?:ами|ой|ам|ах|а|ы|е|у)?',
  // «до 10 человек», «не более 8 участников»
  START + LIMIT + '\\s+' + RANGE + '\\s+' + WHO,
  // «Осталось 3 места», «мест осталось 3», «3 свободных места»
  START + 'остал(?:ось|ся|ась|ись)\\s+(?:всего\\s+)?(?:только\\s+)?(?:' + N + '\\s+(?:свободн(?:ое|ых|ые|ого)\\s+)?мест(?:о|а)?|(?:свободн(?:ое|ых|ые|ого)\\s+)?мест(?:о|а)?\\s*[:—–-]?\\s*' + N + ')' + END,
  START + '(?:свободн(?:ое|ых|ые)\\s+)?мест(?:о|а)?\\s+осталось\\s*[:—–-]?\\s*' + N + END,
  START + N + '\\s+свободн(?:ое|ых|ые|ого)\\s+мест(?:о|а)?' + END,
  START + 'свободн(?:ое|ых|ые|ого)\\s+мест(?:о|а)?\\s*[:—–-]?\\s*' + N + END,
  '\\bup to\\s+\\d+\\s+(?:people|persons|participants|guests|travelers|travellers|passengers)\\b',
  '\\b(?:groups?|party)\\s+(?:of\\s+)?(?:up to\\s+)?\\d+(?:\\s*[-–]\\s*\\d+)?\\b',
  '\\b\\d+\\s+(?:seats?|spots?)\\s+(?:left|remaining)\\b',
  '(?:最多|不超过)\\s*\\d+\\s*[人名]',
].map((p) => new RegExp(p, 'i'));

/** Названы ли в предложении размер группы или количество свободных мест. */
export function hasGroupSizeText(text: string): boolean {
  return PATTERNS.some((p) => p.test(text));
}

/** Известные обороты, где соседняя часть предложения полезна и остаётся. */
const REWRITES: Array<[RegExp, string]> = [
  [/Группы\s*[—–-]\s*от\s+\d+\s+до\s+\d+\s+человек,\s*продолжительность/gi, 'Продолжительность'],
  [/,\s*(?:в лодке до \d+ человек|группа \d+\s*[–—-]\s*\d+ человек)(?=\s*[,;])/gi, ''],
  [/(Стоимость[^.\n]*?),\s*в группе до \d+ человек/gi, '$1'],
  [/на рафтах, которые берут до \d+ человек/gi, 'на рафтах'],
  [/Рафт берёт до \d+ человек с учётом снаряжения и удобнее/gi, 'Рафт удобнее'],
  [/,\s*принимает до \d+ туристов летом и до \d+ зимой/gi, ''],
];

function cleanSegment(segment: string): string {
  if (!hasGroupSizeText(segment)) return segment;

  // Сохраняем разметку списка и заголовка.
  const prefix = /^\s*(?:(?:[-*+]|\d+\.)\s+|#{1,6}\s+|>\s*)?/.exec(segment)?.[0] ?? '';
  let body = segment.slice(prefix.length);

  for (const [p, replacement] of REWRITES) body = body.replace(p, replacement);

  // Граница предложения — после знака конца и необязательных ссылок на источники.
  const parts = body.match(/(?:[^.!?\n]|[.!?](?=\S))+(?:[.!?]+(?:\s*\[\d+\])*)?[ \t]*|[.!?]+[ \t]*/g) ?? [body];
  const sentences: string[] = [];
  for (const part of parts) {
    const prev = sentences[sentences.length - 1];
    const terminalList = prev && /(?:^|[\s(«])т\.\s*[дп]\.\s+$/i.test(prev);
    const previousIsYear = prev && /\d\s+г\.\s+$/i.test(prev);
    const abbreviation = prev && /(?:^|[\s(«])(?:ул|г|о|п|д|р|оз|пос|им|просп|напр|см|ср|т|е|к|ст|рис|табл|[А-ЯЁA-Z])\.\s+$/i.test(prev);
    const continues = /^[\s*_]*(?:[а-яёa-z0-9])/.test(part);
    const introducesName = prev && (/(?:^|[\s(«])(?:ул|г|о|п|д|р|оз|пос|им|просп|ст)\.\s+$/i.test(prev) || /(?:^|[\s(«])[А-ЯЁA-Z]\.\s+$/.test(prev));
    if (prev && (continues ? (abbreviation || terminalList) : (introducesName && !previousIsYear && !terminalList))) {
      sentences[sentences.length - 1] = prev + part;
    } else {
      sentences.push(part);
    }
  }
  const kept = sentences.filter((p) => !hasGroupSizeText(p));
  body = kept.join('').trimEnd();

  if (!body.trim()) return '';
  return prefix + body;
}

/** Убирает из markdown статей предложения о размере группы и остатке мест. */
export function withoutGroupSize(text: string): string;
export function withoutGroupSize(text: string | null): string | null;
export function withoutGroupSize(text: string | null): string | null {
  if (!text || !hasGroupSizeText(text)) return text;
  const lines = text.split('\n');
  const out: string[] = [];
  for (const line of lines) {
    if (!hasGroupSizeText(line)) {
      out.push(line);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      out.push(line.split('|').map((cell) => {
        if (!hasGroupSizeText(cell)) return cell;
        const cleaned = cleanSegment(cell.trim());
        return ' ' + (cleaned || '—') + ' ';
      }).join('|'));
      continue;
    }
    const cleaned = cleanSegment(line);
    if (cleaned) {
      out.push(cleaned);
    } else if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) {
      // Удалённый пункт не должен разрывать список.
      continue;
    } else if (out.length && out[out.length - 1] !== '' ) {
      // Пустая строка вместо удалённого абзаца разделит соседние абзацы.
      out.push('');
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

/** Заголовок остаётся непустым: удаляется только фраза с числом. */
export function titleWithoutGroupSize(title: string): string {
  if (!hasGroupSizeText(title)) return title;
  let result = title;
  for (const p of PATTERNS) {
    result = result.replace(new RegExp(p.source + '(?:\\s+' + WHO + ')?', 'gi'), '');
  }
  result = result
    .replace(/\(\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s*([,:;—–-])(?:\s*[,:;—–-])*\s*$/g, '')
    .replace(/^\s*[,:;—–-]+\s*/, '')
    .replace(/\s+([,:;!?])/g, '$1')
    .replace(/\s+(?:для|на|в|во|с|и)\s*$/i, '')
    .trim();
  return result && !hasGroupSizeText(result) ? result : 'Статья о Камчатке';
}

/** Пустые метаданные возвращаются как null, чтобы сработал запасной текст. */
export function metaWithoutGroupSize(text: string | null): string | null {
  if (!text) return text;
  const cleaned = withoutGroupSize(text);
  return cleaned.trim() ? cleaned : null;
}
