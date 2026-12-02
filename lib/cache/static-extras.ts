/**
 * Кэш статичных дополнений страницы (unstable_cache).
 *
 * В сервере Next кэш работает. В unit-тестах без контекста запроса
 * Next бросает «incrementalCache missing» — тогда выполняем функцию
 * напрямую, без кэша. Так существующие тесты карточки не требуют
 * мока, а на проде путь тот же, что у соседних catalog/related.
 */
import { unstable_cache } from 'next/cache';

export function cacheStaticExtras<A extends unknown[], R>(
  fn: (...args: A) => Promise<R>,
  keyParts: string[],
  revalidate: number,
): (...args: A) => Promise<R> {
  const cached = unstable_cache(fn, keyParts, { revalidate });
  return (...args: A) =>
    Promise.resolve(cached(...args)).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('incrementalCache missing')) return fn(...args);
      throw err;
    });
}
