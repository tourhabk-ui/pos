import { clipAtWord } from '@/lib/text/clip-at-word';

/**
 * Рассказ о туре для крупной карточки главной (владелец 24.12: «тур главный с
 * очень коротким описанием»).
 *
 * Карточка стоит во всю высоту списка рядом, а показывала одну короткую строку
 * оператора: у «В гости к северным оленям» это 64 знака из 1759, и половина
 * карточки пустовала. Берём начало полного описания — словами оператора, без
 * пересказа: целые абзацы и пункты, последний — по границе предложения.
 *
 * Полного описания нет — null: сочинять нечего (§4.0).
 */
export const FEATURED_ABOUT_MAX = 1000;
/** Короче этого — обрывок: такой кусок последнего абзаца не добавляем. */
const TAIL_MIN = 60;
/** Пункт списка: стоит вплотную к предыдущей строке, абзац — через пустую. */
const BULLET = /^[•·*✓–—-]\s*/u;

function sentencesWithin(text: string, max: number): string {
  let end = 0;
  for (const m of text.matchAll(/[.!?…]+[»")]*(?=\s|$)/gu)) {
    const at = m.index + m[0].length;
    if (at > max) break;
    end = at;
  }
  return text.slice(0, end);
}

export function featuredAbout(
  full: string | null | undefined,
  short: string | null | undefined,
  max = FEATURED_ABOUT_MAX,
): string | null {
  const lead = (short ?? '').trim();
  let body = (full ?? '').replace(/\r\n?/g, '\n').trim();
  // Короткая строка уже стоит выше — второй раз её не повторяем.
  if (lead && body.startsWith(lead)) body = body.slice(lead.length).trim();
  const lines = body.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);

  const out: string[] = [];
  let left = max;
  for (const line of lines) {
    if (line.length <= left) { out.push(line); left -= line.length; continue; }
    const part = sentencesWithin(line, left);
    // Первый абзац без точек режем по слову: молчать о туре, у которого есть
    // текст, хуже честного многоточия.
    if (part.length >= TAIL_MIN || (out.length === 0 && part)) out.push(part);
    else if (out.length === 0) out.push(clipAtWord(line, left));
    break;
  }
  // «Что вас ждёт:» без самих пунктов — обещание без продолжения.
  while (out.length > 0 && out[out.length - 1].endsWith(':')) out.pop();
  if (out.length === 0) return null;
  return out.reduce((text, line) => `${text}${BULLET.test(line) ? '\n' : '\n\n'}${line}`);
}
