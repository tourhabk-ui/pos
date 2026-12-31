'use client';

/**
 * Туры и маршруты к запросу на карте (#4932) — из поиска сайта `/api/search`.
 * Места карта ищет сама: их список уже на телефоне, и ответ одинаков с сетью и
 * без неё. «Не искали» и «не нашлось» — разные исходы (§4.0).
 */
import { useEffect, useState } from 'react';

export interface CatalogHit { id: string; title: string; subtitle: string | null; href: string }
export type CatalogPart = 'tours' | 'routes';
export type CatalogSearch =
  | { state: 'idle' | 'loading' | 'offline' | 'failed' }
  | { state: 'ok'; tours: CatalogHit[]; routes: CatalogHit[]; missing: CatalogPart[]; /** Сервер прочёл запрос иначе, чем он набран. */ readAs: string | null };

export const CATALOG_SEARCH_DELAY_MS = 200;
const SHOWN = 3;

interface Item { id: string; type: string; title: string; subtitle?: string | null; href: string }
const isItem = (v: unknown): v is Item => {
  const o = v as Partial<Item> | null;
  return typeof o === 'object' && o !== null && typeof o.id === 'string' && typeof o.type === 'string'
    && typeof o.title === 'string' && typeof o.href === 'string';
};

export function useMapCatalogSearch(query: string, offline: boolean, asTyped: boolean): CatalogSearch {
  const q = query.trim();
  const key = `${q}|${asTyped}`;
  const [answer, setAnswer] = useState<{ key: string; result: CatalogSearch } | null>(null);
  const idle = q.length < 2;

  useEffect(() => {
    if (idle || offline) return;
    const ctl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q.slice(0, 120))}&limit=10${asTyped ? '&as_typed=1' : ''}`, { signal: ctl.signal });
        const json = (await res.json()) as { success?: boolean; data?: unknown; unavailable?: unknown; reading?: { text?: unknown } };
        if (!res.ok || !json.success || !Array.isArray(json.data)) throw new Error(`HTTP ${res.status}`);
        const items = json.data.filter(isItem);
        const pick = (type: string): CatalogHit[] => items.filter((i) => i.type === type).slice(0, SHOWN)
          .map(({ id, title, subtitle, href }) => ({ id, title, subtitle: subtitle ?? null, href }));
        const down = Array.isArray(json.unavailable) ? json.unavailable : [];
        const missing: CatalogPart[] = [
          ...(down.includes('tours') ? ['tours' as const] : []),
          ...(down.includes('geo') || down.includes('routes') ? ['routes' as const] : []),
        ];
        setAnswer({ key, result: { state: 'ok', tours: pick('tour'), routes: pick('route'), missing, readAs: typeof json.reading?.text === 'string' ? json.reading.text : null } });
      } catch (err) {
        if (ctl.signal.aborted) return;
        console.error('[map-search] поиск туров и маршрутов не ответил:', err instanceof Error ? err.message : String(err));
        setAnswer({ key, result: { state: 'failed' } });
      }
    }, CATALOG_SEARCH_DELAY_MS);
    return () => { clearTimeout(timer); ctl.abort(); };
  }, [key, q, idle, offline, asTyped]);

  if (idle) return { state: 'idle' };
  if (offline) return { state: 'offline' };
  return answer?.key === key ? answer.result : { state: 'loading' };
}
