/**
 * Опечатка в слове — без сервера (#4932): карта ищет и без сети, а триграммы
 * `lib/search/fuzzy` живут в PostgreSQL. Буквы, которые путают на слух, сводит
 * то же `normRu`.
 */
import { normRu } from '@/lib/search/fuzzy';

/** Расстояние правки с перестановкой соседних букв; больше `max` — null. */
export function editDistance(a: string, b: string, max: number): number | null {
  if (Math.abs(a.length - b.length) > max) return null;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1];
      let d = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, prev2[j - 2]! + 1);
      row.push(d);
    }
    prev2 = prev;
    prev = row;
  }
  const d = prev[b.length]!;
  return d <= max ? d : null;
}

/** Сколько ошибок прощаем: слово короче четырёх букв — ни одной, от восьми — две. */
const allowed = (word: string): number => (word.length < 4 ? 0 : word.length < 8 ? 1 : 2);

/**
 * Насколько запрос похож на имя: сумма ошибок по словам или null. Каждое слово
 * запроса обязано найти своё слово имени — целиком или его начало (набирают).
 */
export function typoDistance(query: string, name: string): number | null {
  const split = (s: string): string[] => normRu(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const asked = split(query);
  const words = split(name);
  if (asked.length === 0 || words.length === 0) return null;
  let total = 0;
  for (const q of asked) {
    const max = allowed(q);
    let best: number | null = null;
    for (const w of words) {
      for (const candidate of w.length > q.length ? [w, w.slice(0, q.length), w.slice(0, q.length + 1)] : [w]) {
        const d = editDistance(q, candidate, max);
        if (d !== null && (best === null || d < best)) best = d;
      }
    }
    if (best === null) return null;
    total += best;
  }
  return total;
}
