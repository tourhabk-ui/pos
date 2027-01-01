/**
 * Места в браузере и чате — без точного числа и размера группы (issue #5002).
 *
 * Агенту MCP число мест нужно, чтобы не обещать заявку, которую гейт отклонит.
 * Человеку в чате и в браузере точное число и размер группы не уходят: только
 * «есть места», «мест нет» или «уточняйте». Число, которое назвал Ведар, и
 * раньше не обещалось (lib/tours/seats-origin); здесь то же правило на число,
 * которое назвал оператор, — на пути к человеку, не на пути агента.
 *
 * Чистая замена оборотов. Сторож: tests/unit/chat-seat-words.test.ts.
 */

export const CHAT_SEATS_YES = 'есть места';
export const CHAT_SEATS_NO = 'мест нет';
export const CHAT_SEATS_ASK = 'уточняйте';

/** Что сказать человеку о числе мест. Нет числа — «уточняйте», не выдуманный ноль. */
export function humanSeatPhrase(remaining: number | null | undefined): string {
  if (remaining == null || !Number.isFinite(remaining)) return CHAT_SEATS_ASK;
  return remaining > 0 ? CHAT_SEATS_YES : CHAT_SEATS_NO;
}

/**
 * Убрать из текста для человека точное число мест и размер группы.
 * Цену, дату и «112» не трогает: шаблоны держатся за слова о местах и группе.
 */
export function hideSeatCountsForHuman(text: string): string {
  return text
    .replace(/Мест:\s*\d+/g, `Мест: ${CHAT_SEATS_YES}`)
    .replace(/Мест:\s*нет свободных/g, `Мест: ${CHAT_SEATS_NO}`)
    .replace(/свободно\s+\d+/gi, CHAT_SEATS_YES)
    .replace(/осталось\s+\d+\s+мест(?:а|о)?/gi, CHAT_SEATS_YES)
    .replace(/\d+\s+свободн(?:ых|ые|ое|ый|ыми)?\s+мест(?:а|о)?/gi, CHAT_SEATS_YES)
    .replace(/на \d+ чел\. мест по календарю не хватит/g, CHAT_SEATS_NO)
    .replace(/на \d+ чел\. мест не хватит/g, CHAT_SEATS_NO)
    .replace(/за группу до \d+ чел\./g, 'за группу, размер уточняйте')
    .replace(/группа \d+[–-]\d+ чел\./g, `размер группы ${CHAT_SEATS_ASK}`)
    .replace(/группа до \d+ чел\./g, `размер группы ${CHAT_SEATS_ASK}`)
    .replace(/до \d+ человек/g, `размер группы ${CHAT_SEATS_ASK}`);
}
