'use client';

/**
 * Привязка тура к маршруту карты (#4678).
 *
 * Список туров ведёт сюда якорем #route. Пишет только route_id — сразу,
 * не через очередь текста витрины. Отказ списка маршрутов не молчит и не
 * притворяется, что маршрутов нет.
 */
import { useEffect, useRef, useState } from 'react';

interface RouteOption {
  id: string;
  title: string;
}

export function TourRouteBind({
  tourId,
  routeId,
}: {
  tourId: string;
  routeId: string | null;
}) {
  const [routes, setRoutes] = useState<RouteOption[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [selected, setSelected] = useState(routeId ?? '');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(false);

  // Список просит сам оператор: пока он не меняет привязку, пятьсот маршрутов не нужны.
  function loadRoutes() {
    if (asked.current || routes !== null) return;
    asked.current = true;
    setLoadingList(true);
    setLoadError(null);
    fetch('/api/kamchatka-routes?limit=500')
      .then(async (res) => {
        const json = await res.json() as { success?: boolean; data?: RouteOption[]; error?: string };
        if (!res.ok || !json.success || !Array.isArray(json.data)) {
          throw new Error(json.error || 'Не удалось загрузить маршруты');
        }
        setRoutes(json.data.map((r) => ({ id: String(r.id), title: typeof r.title === 'string' ? r.title : String(r.id) })));
        setLoadError(null);
      })
      .catch((err: unknown) => {
        console.error('[TourRouteBind] список маршрутов не загружен:', err instanceof Error ? err.message : String(err));
        asked.current = false;
        setRoutes(null);
        setLoadError('Не смогли загрузить список маршрутов. Попробуйте ещё раз.');
      })
      .finally(() => setLoadingList(false));
  }

  useEffect(() => { setSelected(routeId ?? ''); }, [routeId]);

  const known = routes ?? [];
  const selectedMissing = selected !== '' && !known.some((r) => r.id === selected);

  async function save() {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/hub/operator/tours/${tourId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ route_id: selected || null }),
      });
      const json = await res.json() as { success?: boolean; error?: string };
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Не удалось привязать маршрут');
      }
      setNotice(selected ? 'Маршрут привязан. Линия появится на карте, если она есть у маршрута.' : 'Привязка снята. Тур без маршрута на карту не попадает.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Не удалось привязать маршрут');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section id="route" className="ds-card p-4 space-y-4">
      <h2 className="text-sm font-semibold text-balance" style={{ color: 'var(--text-primary)' }}>
        Маршрут на карте
      </h2>
      <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
        Без маршрута тур не попадает на карту. Линия берётся из привязанного маршрута.
      </p>
      {loadError && (
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>{loadError}</p>
      )}
      {routes === null && (
        <button
          type="button"
          onClick={loadRoutes}
          disabled={loadingList}
          className="ds-btn text-sm"
        >
          {loadingList ? 'Загружаем маршруты…' : 'Показать маршруты'}
        </button>
      )}
      <label htmlFor="tour-route-bind" className="ds-label mb-1">Базовый маршрут</label>
      <select
        id="tour-route-bind"
        value={selected}
        onFocus={loadRoutes}
        onChange={(e) => setSelected(e.target.value)}
        className="ds-input w-full min-w-0"
      >
        <option value="">— без привязки к маршруту —</option>
        {selectedMissing && (
          <option value={selected}>Привязанный маршрут</option>
        )}
        {known.map((r) => (
          <option key={r.id} value={r.id}>{r.title}</option>
        ))}
      </select>
      <button
        type="button"
        onClick={() => { void save(); }}
        disabled={saving}
        className="ds-btn ds-btn-primary text-sm"
      >
        {saving ? 'Сохраняем…' : 'Сохранить маршрут'}
      </button>
      {notice && <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>{notice}</p>}
      {error && <p className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}
    </section>
  );
}
