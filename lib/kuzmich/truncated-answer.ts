/**
 * Ответ, оборванный пределом длины, не выдаётся за готовый (слово владельца
 * 23.12 «исправь ответы Кузьмича целиком»; выгрузка диалогов A2A за 19–25.12).
 *
 * ── Что было ──────────────────────────────────────────────────────────────
 *
 * Ноги хода с инструментами просят у модели не больше 1000 токенов. Модель,
 * упёршись в предел, отдаёт `finish_reason: "length"` и текст, оборванный на
 * полуслове. Ноги признак не читали: обрывок шёл человеку как готовый ответ,
 * и к нему ещё приклеивались блоки туров («…стоимость уточняется у» — и сразу
 * список). В выгрузке таких ответов четыре.
 *
 * ── Что здесь ─────────────────────────────────────────────────────────────
 *
 * Обрывок срезается до последней законченной фразы или строки, и человеку
 * сказано словами, что ответ оборван (§4.0: «не смог» не выдаётся за
 * «готово»). Законченного ничего нет — остаётся одна эта строка. Строка
 * стоит последней: блоки туров, которые дописывает код, идут перед ней.
 *
 * Чистый модуль. Сторож: tests/unit/kuzmich-truncated-answer.test.ts.
 */

export const TRUNCATED_NOTE = {
  ru: 'Ответ получился длиннее, чем помещается: часть текста не вошла. Спросите о нужной части отдельно — отвечу подробнее.',
  en: 'The answer was longer than fits, so part of the text is missing. Ask about the part you need and I will answer in more detail.',
  zh: '回答超出长度限制，部分内容未能显示。请单独询问您需要的部分，我会详细回答。',
} as const;

type Lang = keyof typeof TRUNCATED_NOTE;

// Иероглиф — слово или его половина, буква — пятая часть слова: без веса один абзац
// по-китайски проиграл бы одному русскому названию тура.
const HAN_WEIGHT = 3;

/**
 * Язык строки — по письменности, которой больше в вопросе и ответе вместе. Названия в кавычках и адреса ссылок не
 * считаются: длинное русское название тура в английском ответе языка разговора не меняет (ревью PR #4572).
 * Один вопрос судить нельзя: к нему бывает приклеено русское описание снимка, а «ok» в русском разговоре — не английский.
 */
function noteLanguage(answer: string, question = ''): Lang {
  const text = `${question} ${answer}`.replace(/https?:\/\/\S+/g, ' ').replace(/«[^»\n]*»|“[^”\n]*”|"[^"\n]*"/g, ' ');
  const count = (re: RegExp) => text.match(re)?.length ?? 0;
  const han = count(/[\u4e00-\u9fff]/g) * HAN_WEIGHT;
  const cyr = count(/[а-яё]/gi);
  const lat = count(/[a-z]/gi);
  if (han > cyr && han > lat) return 'zh';
  return lat > cyr ? 'en' : 'ru';
}

// Конец фразы: знак, за ним пробел, перевод строки или конец; закрывающие кавычка, скобка и звёздочки — часть фразы.
// Точка внутри числа («15.000») и сокращения без пробела («т.е.») концом не считаются: после них нет пробела.
// В китайском тексте пробела после знака нет: «。», «！», «？» кончают фразу сами.
const SENTENCE_END = /[.!?…]["»”)\]*]*(?=\s|$)|[。！？][”」）]*/g;

// Точка, которая фразу не кончает (ревью PR #4572): номер пункта списка в начале строки («2.»),
// одна буква («г.», «т. е.», «м.», инициал) и частые сокращения. Слова, которыми кончают обычную фразу
// («no.», «час.», «им.», «1st.»), в список не входят. Сомнение решается в сторону
// «не конец»: срез уйдёт к предыдущей фразе, а обрывок после «г.» человеку не покажется.
const NOT_AN_END = /(?:^|\n)[ \t]*(?:[-*•][ \t]*)?\d+$|(?<![\p{L}\d])\p{L}$|(?<![\p{L}\d])(?:тыс|руб|млн|млрд|ул|см|стр|чел|мин|ок|пос|оз|влк|св|др|пр|проф|тел|напр|Mr|Mrs|Ms|Dr|St|Mt|vs|approx|Tel|etc)$/iu;

/** Где кончается последняя законченная фраза или строка; 0 — законченного нет. */
function lastCompleteEnd(text: string): number {
  let end = 0;
  for (const found of text.matchAll(SENTENCE_END)) {
    if (found[0].startsWith('.') && NOT_AN_END.test(text.slice(0, found.index))) continue;
    end = found.index + found[0].length;
  }
  // Законченная строка списка без точки — тоже законченное: обрыв всегда в последней строке.
  return Math.max(end, text.lastIndexOf('\n'));
}

/** Оборванный ответ по частям: законченный текст (может быть пустым) и строка об обрыве. */
export function cutTruncatedAnswer(text: string, question?: string): { kept: string; note: string } {
  let kept = text.slice(0, Math.max(0, lastCompleteEnd(text))).trimEnd();
  // Незакрытое выделение осталось бы звёздочками в тексте.
  if ((kept.match(/\*\*/g)?.length ?? 0) % 2 === 1) kept = kept.replace(/\*\*(?![\s\S]*\*\*)/, '');
  return { kept, note: TRUNCATED_NOTE[noteLanguage(text, question)] };
}

/** Оборванный ответ: законченная часть и строка о том, что он оборван. */
export function closeTruncatedAnswer(text: string, question?: string): string {
  const { kept, note } = cutTruncatedAnswer(text, question);
  return kept ? `${kept}\n\n${note}` : note;
}

/**
 * То же, когда к ответу ещё дописывает код (блоки туров): дописка идёт к законченной части,
 * а строка об обрыве стоит последней — после неё ответ не продолжается.
 */
export async function closeTruncatedAnswerWith(
  text: string,
  complete: (kept: string | null) => Promise<string | null>,
  question?: string,
): Promise<string> {
  const { kept, note } = cutTruncatedAnswer(text, question);
  const done = await complete(kept || null);
  return done ? `${done.trimEnd()}\n\n${note}` : note;
}
