/**
 * Запрос, набранный не той раскладкой или латиницей (#4932).
 *
 * «fdfx» — это «авач» на английской клавиатуре. До 31.12 раскладку не
 * переводил никто: карта и поиск сайта отвечали «не найдено». Правило одно на
 * карту (с сетью и без) и на `/api/search`. Обе функции только предлагают
 * прочтение: решает вызывающий, и лишь когда как набрано не нашлось ничего.
 */
const EN = "`qwertyuiop[]asdfghjkl;'zxcvbnm,.";
const RU = 'ёйцукенгшщзхъфывапролджэячсмитьбю';

const swap = (s: string, from: string, to: string): string =>
  [...s].map((ch) => { const i = from.indexOf(ch); return i < 0 ? ch : to[i]!; }).join('');

/** Тот же набор клавиш в другой раскладке; смешанный или короткий запрос — null. */
export function swapLayout(query: string): { text: string; typed: 'en' | 'ru' } | null {
  const q = query.trim().toLowerCase();
  if (/^[a-z`[\];',.\s-]+$/.test(q) && /[a-z].*[a-z]/.test(q)) return { text: swap(q, EN, RU), typed: 'en' };
  if (/^[а-яё\s-]+$/.test(q) && /[а-яё].*[а-яё]/.test(q)) return { text: swap(q, RU, EN), typed: 'ru' };
  return null;
}

/** Длинные сочетания — раньше коротких. */
const TRANSLIT: ReadonlyArray<readonly [RegExp, string]> = [
  [/shch|sch/g, 'щ'], [/zh/g, 'ж'], [/kh/g, 'х'], [/ts|tz/g, 'ц'], [/ch/g, 'ч'], [/sh/g, 'ш'],
  [/yu|ju/g, 'ю'], [/ya|ja/g, 'я'], [/yo|jo/g, 'е'], [/ye|je/g, 'е'],
  [/sk(?:iy|ii|yy|y|i)\b/g, 'ский'], [/(?:iy|yy)\b/g, 'ий'], [/([aeiou])y/g, '$1й'], [/y/g, 'ы'],
];
const LETTERS: Readonly<Record<string, string>> = {
  a: 'а', b: 'б', c: 'к', d: 'д', e: 'е', f: 'ф', g: 'г', h: 'х', i: 'и', j: 'й', k: 'к', l: 'л', m: 'м',
  n: 'н', o: 'о', p: 'п', q: 'к', r: 'р', s: 'с', t: 'т', u: 'у', v: 'в', w: 'в', x: 'кс', z: 'з',
};

/** «zhupanovsky» → «жупановский». Запрос не из одной латиницы — null. */
export function translitToRu(query: string): string | null {
  const q = query.trim().toLowerCase();
  if (!/^[a-z\s'-]+$/.test(q) || !/[a-z].*[a-z]/.test(q)) return null;
  let out = q.replace(/'/g, 'ь');
  for (const [re, ru] of TRANSLIT) out = out.replace(re, ru);
  return out.replace(/[a-z]/g, (ch) => LETTERS[ch] ?? ch);
}
