/**
 * Столбцы карточки места на компьютере (слово владельца 28.12 «нужна перелиновка»).
 *
 * До этого первый экран стоял левой половиной, а все разделы — правой, и под
 * кнопками слева до конца страницы было пусто. Теперь рядом со снимком стоят
 * «О месте» и, если помещаются, «Опасности», остальное — столбцами ниже.
 *
 * Высоты здесь — прикидка в пикселях по объёму текста и числу строк, а не
 * замер: разбивку считает сервер, и после загрузки блоки между столбцами не
 * прыгают. Ошибка прикидки стоит неровного края внизу, ничего не прячет.
 * Порядок блоков разбивка не меняет: столбцы — подряд идущие куски списка.
 */

/** Столько высоты есть рядом с первым экраном: заголовок, снимок, плашка дня, кнопки. */
export const BESIDE_PHOTO_HEIGHT = 780;

const CHARS_PER_LINE = 60;
const LINE_HEIGHT = 24;

/** Высота абзаца в столбце. Нет текста — нет и высоты. */
export function textHeight(text: string | null | undefined): number {
  const chars = text?.trim().length ?? 0;
  return Math.ceil(chars / CHARS_PER_LINE) * LINE_HEIGHT;
}

/** Высота списка ссылок: строка — 44 px, область нажатия. */
export function rowsHeight(rows: number): number {
  return rows * 44;
}

/** Сколько первых блоков уходит в первый из двух столбцов, чтобы они вышли ближе по высоте. */
export function splitTwoColumns(heights: readonly number[]): number {
  let best = heights.length;
  let bestMax = Infinity;
  const total = heights.reduce((a, b) => a + b, 0);
  let left = 0;
  for (let i = 0; i < heights.length; i++) {
    left += heights[i];
    const max = Math.max(left, total - left);
    if (max < bestMax) { bestMax = max; best = i + 1; }
  }
  return best;
}
