/**
 * Компактная вёрстка посадочной (флаг `compact` в lib/landings/design): чистые
 * функции над блоками Markdown. Слова текста не меняются: блоки только
 * переставляются и режутся по границам предложений.
 */
import type { Block, Inline } from '@/lib/articles/markdown';

export interface Section { h2: Extract<Block, { t: 'h2' }>; body: Block[] }

/** Блоки до первого H2 и разделы «H2 + всё до следующего H2». */
export function splitSections(blocks: readonly Block[]): { pre: Block[]; sections: Section[] } {
  const pre: Block[] = [];
  const sections: Section[] = [];
  for (const b of blocks) {
    if (b.t === 'h2') sections.push({ h2: b, body: [] });
    else if (sections.length === 0) pre.push(b);
    else sections[sections.length - 1].body.push(b);
  }
  return { pre, sections };
}

/**
 * Режет абзац после N-го предложения. Конец предложения — «.», «!», «?» перед пробелом
 * или концом текста в обычном текстовом узле верхнего уровня (внутри strong/link не ищем:
 * там «Коротко.» и подписи). Ссылки-сноски [n] — отдельные узлы, поэтому «… [1].» режется верно.
 */
export function splitAfterSentences(nodes: readonly Inline[], count: number): { head: Inline[]; rest: Inline[] } {
  let seen = 0;
  const head: Inline[] = [];
  for (let i = 0; i < nodes.length; i += 1) {
    const n = nodes[i];
    if (n.t !== 'text') { head.push(n); continue; }
    const re = /[.!?](?=\s|$)/g;
    let m: RegExpExecArray | null;
    let cut = -1;
    while ((m = re.exec(n.v))) {
      seen += 1;
      if (seen === count) { cut = m.index + 1; break; }
    }
    if (cut < 0) { head.push(n); continue; }
    head.push({ t: 'text', v: n.v.slice(0, cut) });
    const tail = n.v.slice(cut).replace(/^\s+/, '');
    const rest: Inline[] = [...(tail ? [{ t: 'text', v: tail } as Inline] : []), ...nodes.slice(i + 1)];
    return { head, rest };
  }
  return { head, rest: [] };
}

export const SAFETY_H2 = /^как обезопасить детей/i;
export const FAMILY_H2 = /^какие семейные туры/i;
export const CAN_GO_H2 = /^можно ли ехать/i;
export const FAQ_H2 = /^частые вопросы$/i;
export const NEXT_H2 = /^куда дальше/i;
export const SOURCES_H2 = /^источники$/i;

/** Разделы, которые не сворачиваем в details: остальные длинные — да. */
export function isFoldedSection(h2Text: string): boolean {
  return !(SAFETY_H2.test(h2Text) || FAMILY_H2.test(h2Text) || CAN_GO_H2.test(h2Text)
    || FAQ_H2.test(h2Text) || NEXT_H2.test(h2Text) || SOURCES_H2.test(h2Text));
}

/**
 * Порядок страницы: «Как обезопасить детей» (без правок текста) идёт сразу после
 * блока «Какие семейные туры», выше ленты туров. Возвращает новые before/after.
 */
export function liftSafety(before: Block[], after: Block[]): { before: Block[]; after: Block[] } {
  const a = splitSections(after);
  const idx = a.sections.findIndex((s) => SAFETY_H2.test(s.h2.text));
  if (idx < 0) return { before, after };
  const [safety] = a.sections.splice(idx, 1);
  const flat = (secs: Section[]): Block[] => secs.flatMap((s) => [s.h2, ...s.body]);
  return { before: [...before, safety.h2, ...safety.body], after: [...a.pre, ...flat(a.sections)] };
}
