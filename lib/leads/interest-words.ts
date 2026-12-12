/**
 * lib/leads/interest-words.ts — интересы заявки словами для человека.
 *
 * Формы пишут в `source_data.interests` коды: планировщик — плитки мест и
 * занятий (`volcano`, `hot_spring`), «Связаться» — свои чипы (`skiing`,
 * `kayak`, `other`), заявка ИИ-агента на большую группу — вид тура
 * (`rafting`). Очередь заявок без адресата показывала компании коды как есть:
 * «Интересы: volcano, fishing» (разбор текстов очереди 11.12, PR #4303).
 *
 * Слово берётся из словаря движка `ACTIVITY_NAMES` — того же перевода, что у
 * планировщика и Кузьмича: второй перевод тех же ключей разошёлся бы с первым.
 * Трёх чипов «Связаться» в нём нет — они названы словами самой формы
 * (`app/contact/_ContactClient.tsx`). Вид тура — подписью вида тура
 * (`lib/tours/labels`). Код, которого не знает ни один словарь, печатается
 * как записан: это слово формы или агента, прятать его не за что.
 */

import { ACTIVITY_NAMES } from '@/lib/planner/constants';
import { ACTIVITY_LABELS, ACTIVITY_ALIASES as TOUR_ACTIVITY_ALIASES } from '@/lib/tours/labels';

/** Чипы формы «Связаться», которых нет в словаре движка, — словами самой формы. */
const CONTACT_FORM_WORDS: Record<string, string> = {
  skiing: 'горные лыжи',
  kayak: 'байдарки',
  other: 'другое',
};

/**
 * Слово из словаря или null. Только собственные ключи: интересы приходят из
 * публичной формы, и `constructor` или `toString` не должен найтись в
 * прототипе объекта.
 */
function own(dict: Record<string, string>, key: string): string | null {
  return Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : null;
}

/** Подпись вида тура с маленькой буквы («Сплав» — «сплав»). */
function tourActivityWord(key: string): string | null {
  const label = own(ACTIVITY_LABELS, own(TOUR_ACTIVITY_ALIASES, key) ?? key);
  return label ? label.charAt(0).toLowerCase() + label.slice(1) : null;
}

/** Один интерес словом: словарь движка, чипы «Связаться», вид тура, иначе как записан. */
export function leadInterestWord(code: string): string {
  const key = code.trim();
  return own(ACTIVITY_NAMES, key) ?? own(CONTACT_FORM_WORDS, key) ?? tourActivityWord(key) ?? key;
}

/** Интересы заявки словами, без повторов: `thermal` и `hot_spring` — два слова, `jeep` и `jeep_safari` — одно. */
export function leadInterestWords(codes: readonly string[]): string[] {
  const out: string[] = [];
  for (const code of codes) {
    const word = leadInterestWord(code);
    if (word !== '' && !out.includes(word)) out.push(word);
  }
  return out;
}
