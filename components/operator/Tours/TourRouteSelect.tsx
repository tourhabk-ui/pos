'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Маршрут тура в форме правки (#4678). По этой связи тур стоит на странице
 * маршрута, поэтому правка уходит на проверку вместе с остальной формой.
 *
 * Список, который не загрузился, говорит об этом словами (§4.0); выбранный
 * маршрут при этом не теряется.
 */
interface RouteOption { id: string; title: string }

function isRoute(x: unknown): x is RouteOption {
  if (!x || typeof x !== 'object') return false;
  const r = x as Record<string, unknown>;
  return typeof r.id === 'string' && typeof r.title === 'string';
}

export default function TourRouteSelect({ value, onChange }: {
  value: string | null;
  onChange: (next: string | null) => void;
}) {
  const [routes, setRoutes] = useState<RouteOption[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const res = await fetch('/api/kamchatka-routes?limit=500');
      const json = await res.json() as { success?: boolean; data?: unknown };
      if (!res.ok || !json.success || !Array.isArray(json.data)) throw new Error(`HTTP ${res.status}`);
      setRoutes(json.data.filter(isRoute).sort((a, b) => a.title.localeCompare(b.title, 'ru')));
    } catch (err) {
      console.error('[TourRouteSelect] список маршрутов не загружен:', err instanceof Error ? err.message : String(err));
      setFailed(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  // Форма появляется после загрузки тура, и браузер якорь #route из списка туров уже пропустил.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (window.location.hash === '#route') box.current?.scrollIntoView({ block: 'center' });
  }, []);

  const listed = (routes ?? []).some((r) => r.id === value);
  return (
    <div id="route" ref={box}>
      <label htmlFor="tour-route" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Маршрут</label>
      <select
        id="tour-route"
        className="w-full min-w-0 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-3 py-2 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
        value={value ?? ''}
        disabled={routes === null}
        onChange={(e) => onChange(e.target.value || null)}
      >
        <option value="">Не указан</option>
        {value !== null && !listed && (
          <option value={value}>{routes === null ? 'Указан, название загружается' : 'Указан, но скрыт или удалён'}</option>
        )}
        {(routes ?? []).map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
      </select>
      {failed ? (
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Список маршрутов не загрузился, выбор не изменится.{' '}
          <button type="button" onClick={() => { void load(); }} className="text-[var(--accent)] underline">Повторить</button>
        </p>
      ) : (
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Тур будет виден на странице этого маршрута. Нужного нет в списке — оставьте «Не указан».
        </p>
      )}
    </div>
  );
}
