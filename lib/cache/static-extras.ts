/**
 * Кэш статичных дополнений страницы (unstable_cache).
 *
 * unstable_cache кладёт значение через JSON: при попадании в кэш Set
 * становится {}, Date — строкой, undefined пропадает, методы класса теряются.
 * Поэтому здесь результат сразу прогоняется через JSON.parse(JSON.stringify),
 * чтобы первый запрос и попадание в кэш отдавали одну и ту же форму.
 * В кэш нельзя класть Set/Map, экземпляры классов и значения, чей смысл
 * держится на undefined.
 *
 * В сервере Next кэш работает. В unit-тестах без контекста запроса
 * Next бросает «incrementalCache missing» — тогда выполняем функцию
 * напрямую (тоже через JSON-круг). Так существующие тесты карточки не
 * требуют мока, а на проде путь тот же, что у соседних catalog/related.
 */
import { unstable_cache } from '@/lib/cache/display-cache';

/** Тот же круг, что у Data Cache: ловит Set/Map и выравнивает Date. */
export function asCachedJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Date из драйвера pg в ISO-строку, чтобы в кэш не попал экземпляр Date. */
export function cacheDateText(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (value == null) return '';
  return String(value);
}

export function cacheStaticExtras<A extends unknown[], R>(
  fn: (...args: A) => Promise<R>,
  keyParts: string[],
  revalidate: number,
): (...args: A) => Promise<R> {
  const run = async (...args: A): Promise<R> => asCachedJson(await fn(...args));
  const cached = unstable_cache(run, keyParts, { revalidate });
  return (...args: A) =>
    Promise.resolve(cached(...args)).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('incrementalCache missing')) return run(...args);
      throw err;
    });
}
