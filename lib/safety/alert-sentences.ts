/**
 * Фразы текста ленты: одно правило на разбор постов
 * (lib/services/safety/seismic-parser) и на цитату в пересказе сводки
 * (lib/safety/mchs-bulletin). Чистый модуль, без просмотра назад в регулярках.
 */

/**
 * Сокращения перед названием: точка после них фразу не кончает — «р. Палана»,
 * «п. Термальный», «оз. Курильское», «ул. Ленинская». Однобуквенные («с.»,
 * «о.», «м.», «т. е.») — все, кроме «г.» после числа (ниже).
 */
const NAME_ABBREVIATIONS = new Set(['оз', 'пос', 'пгт', 'им', 'ул', 'ст', 'мкр', 'обл', 'руч', 'пер', 'просп', 'кв', 'вдхр']);

/**
 * Кончает ли точка фразу. Не кончает:
 *  - после сокращения перед названием и после одной буквы («р. Палана»);
 *  - перед строчной буквой — это сокращение, которого нет в списке.
 * «г.» после числа — «год»: фраза кончается, если дальше заглавная
 * («до 25 ноября 2026 г. Ожидается…»), а «г. Петропавловск» — город.
 */
function dotEndsSentence(text: string, dotIndex: number, after: number): boolean {
  const before = text.slice(0, dotIndex);
  const next = /^\s*(\S)/u.exec(text.slice(after))?.[1] ?? '';
  if (/\p{Ll}/u.test(next)) return false;
  const token = /(?:^|[^\p{L}])(\p{L}+)$/u.exec(before)?.[1]?.toLowerCase();
  if (!token) return true;
  if (token === 'г' && /\d\s*г$/iu.test(before)) return next === '' || /\p{Lu}/u.test(next);
  return !(token.length === 1 || NAME_ABBREVIATIONS.has(token));
}

/**
 * Фразы текста по порядку. Граница — «.», «!» или «?» с пробелом или концом
 * строки после: «5.2» и «07:00.» внутри строки фразу не рвут, сокращение —
 * тоже (dotEndsSentence). Знак конца остаётся при фразе.
 */
export function sentencesOf(text: string): string[] {
  const out: string[] = [];
  const re = /[.!?]+(?=\s|$)/gu;
  let start = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const end = m.index + m[0].length;
    if (m[0] === '.' && !dotEndsSentence(text, m.index, end)) continue;
    const sentence = text.slice(start, end).trim();
    if (sentence) out.push(sentence);
    start = end;
  }
  const tail = text.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}
