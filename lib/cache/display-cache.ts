import { unstable_cache as nextCache } from 'next/cache';
import { displayCached, withoutPublicDisplay } from '@/lib/text/public-display-context';

/** Общий кэш хранит исходные данные; фильтр показа применяется при чтении. */
export const unstable_cache: typeof nextCache = ((callback: (...args: never[]) => unknown, ...rest: unknown[]) => {
  const factory = nextCache as unknown as (...args: unknown[]) => (...args: unknown[]) => Promise<unknown>;
  const cached = factory((...args: never[]) => withoutPublicDisplay(() => callback(...args)), ...rest);
  return async (...args: unknown[]) => displayCached(await cached(...args));
}) as typeof nextCache;
