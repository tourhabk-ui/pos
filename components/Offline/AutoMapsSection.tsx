'use client';

/** «Сохранено само» на экране «Офлайн-карты» (#5022): переключатель, список, вес и удаление. */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AutoMapsSwitch } from '@/components/Offline/AutoMapsSwitch';
import { autoMapsMb, listAutoMaps, readAutoMaps, removeAutoMap, SAVED_MAP_EVENT, type AutoMap } from '@/lib/offline/auto-maps';
import { savedAtLabel } from '@/lib/offline/saved-map';

export function AutoMapsSection() {
  const [on, setOn] = useState<boolean | null>(null);
  const [maps, setMaps] = useState<AutoMap[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setMaps(listAutoMaps());
    setOn(readAutoMaps() === 'on');
    read();
    window.addEventListener(SAVED_MAP_EVENT, read);
    return () => window.removeEventListener(SAVED_MAP_EVENT, read);
  }, []);
  if (on === null) return null;
  const remove = (id: string) => {
    setProblem(null);
    removeAutoMap(id).catch((err: unknown) => {
      console.error('[auto-maps] карта не удалена:', err instanceof Error ? err.message : err);
      setProblem('Удалить не получилось. Повторите.');
    });
  };
  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)] p-4 space-y-3">
      <AutoMapsSwitch on={on} onChange={setOn} />
      {maps.length > 0 && (
        <div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">{`Сохранено само · ${autoMapsMb(maps)} МБ`}</h2>
          <ul className="divide-y divide-[var(--border)]">
            {maps.map(({ routeId, rec }) => (
              <li key={routeId} className="flex items-center gap-3 py-1">
                <span className="flex-1 min-w-0">
                  <Link href={`/routes/${routeId}`} className="block text-sm text-[var(--text-primary)]">{rec.auto.title ?? 'Маршрут без названия'}</Link>
                  <span className="text-xs text-[var(--text-secondary)]">
                    {rec.failedFiles > 0 ? `сохранена частично, не легло файлов: ${rec.failedFiles} из ${rec.tiles}` : `${rec.mb} МБ, ${savedAtLabel(rec.at)}`}
                  </span>
                </span>
                <button type="button" onClick={() => remove(routeId)} aria-label={`Удалить карту: ${rec.auto.title ?? 'маршрут'}`}
                  className="min-h-[44px] px-3 text-sm text-[var(--danger)]">
                  Удалить
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {problem && <p role="status" className="text-xs text-[var(--danger)]">{problem}</p>}
    </section>
  );
}
