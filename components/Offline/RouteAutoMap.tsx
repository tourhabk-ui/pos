'use client';

/**
 * Автосохранение карты на карточке маршрута (#5022): один раз предлагает
 * включить, включённое — работает молча и говорит только итог.
 */
import { useEffect, useState } from 'react';
import type { RegionPack } from '@/lib/map/field-base-map';
import { AutoMapsSwitch } from '@/components/Offline/AutoMapsSwitch';
import { autoSaveRouteMap, readAutoMaps, writeAutoMaps } from '@/lib/offline/auto-maps';

/** Сколько человек должен пробыть на карточке: пролистнутый маршрут не качаем. */
export const AUTO_MAP_DWELL_MS = 20_000;

export function RouteAutoMap({ routeId, regionPacks }: { routeId: string; regionPacks: readonly RegionPack[] }) {
  // null до чтения хранилища: на сервере выбора не видно.
  const [choice, setChoice] = useState<'on' | 'off' | 'ask' | null>(null);
  /** Предложение остаётся на экране, пока открыта карточка, где его приняли. */
  const [offered, setOffered] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    const c = readAutoMaps();
    setChoice(c ?? 'ask');
    setOffered(c === null);
  }, []);

  useEffect(() => {
    if (choice !== 'on') { setNote(null); return; }
    let alive = true;
    const t = window.setTimeout(() => {
      setNote('Сохраняем карту этого маршрута в телефон…');
      // Удачу называет строка под «Скачать для похода»: она читает ту же запись.
      void autoSaveRouteMap(routeId, regionPacks).then((r) => { if (alive) setNote('note' in r ? r.note : null); });
    }, AUTO_MAP_DWELL_MS);
    return () => { alive = false; window.clearTimeout(t); };
  }, [choice, routeId, regionPacks]);

  if (choice === null) return null;
  return (
    <>
      {offered && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-3 py-2" data-testid="auto-maps-offer">
          <AutoMapsSwitch on={choice === 'on'} onChange={(on) => setChoice(on ? 'on' : 'off')} />
          {choice === 'ask' && (
            <button type="button" onClick={() => { writeAutoMaps('off'); setChoice('off'); setOffered(false); }}
              className="min-h-[44px] text-sm text-[var(--text-secondary)] underline">
              Не нужно
            </button>
          )}
        </div>
      )}
      {note && <p role="status" className="text-xs text-[var(--text-secondary)]">{note}</p>}
    </>
  );
}
