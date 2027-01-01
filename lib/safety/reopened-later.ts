/**
 * lib/safety/reopened-later.ts — закрытие дороги, после которого пришло
 * сообщение о возобновлении движения.
 *
 * Случай 01.01.2027: в «Сводке дня» рядом стояли «возобновлено движение на
 * участке Мильково — Ключи — Усть-Камчатск» и вечернее закрытие дороги на
 * Усть-Камчатск, и какая строка новее, видно не было.
 *
 * Закрытие не прячется. Открывают и часть дороги, и только для легковых, а
 * тот ли это участок, по двум заголовкам не решить. Поэтому под закрытием
 * встаёт пометка, и человек сверяет сам.
 *
 * Пометка ставится, когда возобновление пришло ПОЗЖЕ закрытия и оба называют
 * одно место. Время не записано или места не названы — пометки нет.
 */
import { stemRu } from '@/lib/search/query-words';
import { isLiftedNotice } from '@/lib/safety/ticker-compact';
import { isRoadLimit } from '@/lib/safety/unnamed-road-closure';

export const REOPENED_LATER_NOTE =
  'Позже пришло сообщение, что движение возобновили: оно есть в этом списке. Проверьте, тот ли это участок';

const ROAD_WORD_RE = /движени|проезд|дорог|зимник|трасс|переправ/i;
/** Имя с заглавной, через дефис — одним словом: «Усть-Камчатск» и «Усть-Большерецк» — разные места. */
const NAME_RE = /[А-ЯЁ][а-яё]+(?:-[А-ЯЁ][а-яё]+)*/g;
/** Край целиком, ведомства и страна места на дороге не называют. */
const NOT_A_PLACE_RE = /^(?:камчат|росси|минтур|минтранс|министерств|управлени|упрдор|автодор|госавто|росгидромет|гидромет|турпортал)/;
const MIN_STEM = 4;

/** Основы названных мест. Первое слово фразы и слово после двоеточия бывают с заглавной и без имени — их не считаем. */
export function namedPlaceStems(title: string): string[] {
  const stems: string[] = [];
  for (const m of title.matchAll(NAME_RE)) {
    const before = title.slice(0, m.index).trimEnd();
    if ((before === '' || /[.!?:]$/.test(before)) && !m[0].includes('-')) continue;
    const word = m[0].toLowerCase().replace(/ё/g, 'е');
    const stem = stemRu(word);
    if (stem.length >= MIN_STEM && !NOT_A_PLACE_RE.test(word)) stems.push(stem);
  }
  return stems;
}

/**
 * Одно место в разных падежах: основа режется по длине слова («Палану» →
 * «пала», «Паланой» → «палан»), поэтому одна — начало другой. Разница больше
 * падежной — другое имя: «Ключи» и «Ключевская».
 */
const samePlace = (a: string, b: string) =>
  (a.startsWith(b) || b.startsWith(a)) && Math.abs(a.length - b.length) <= 2;

/** Для каждой строки ленты: это закрытие дороги, после которого движение возобновили. */
export function reopenedLater(
  titles: readonly string[],
  when: ReadonlyArray<{ createdAt: string | null } | null> | null | undefined,
): boolean[] {
  const at = titles.map((_, i) => Date.parse(when?.[i]?.createdAt ?? ''));
  const lifted = titles.map((t) => ROAD_WORD_RE.test(t) && isLiftedNotice({ title: t }));
  return titles.map((title, i) => {
    if (lifted[i] || !isRoadLimit(title)) return false;
    const places = namedPlaceStems(title);
    // Сравнение с NaN — ложь: время не записано — пометки нет.
    return titles.some((other, j) =>
      lifted[j] && at[j]! > at[i]! && namedPlaceStems(other).some((p) => places.some((q) => samePlace(p, q))));
  });
}
