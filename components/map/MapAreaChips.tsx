'use client';

/**
 * Кнопки «Показать места здесь» и «В выбранной части карты» (#5020) — одни на
 * шторку телефона и левую панель. Первая появляется после сдвига карты рукой.
 */
import { MapPinned } from 'lucide-react';

export interface MapAreaState {
  /** Мест под текущим фильтром там, куда человек сдвинул карту; null — карту не двигали. */
  hereCount: number | null;
  /** Список сужен до части карты. */
  on: boolean;
  onTake: () => void;
  onClear: () => void;
}

export const AREA_WORDS = 'В выбранной части карты';
export const AREA_EMPTY = 'В выбранной части карты таких мест нет. Отдалите карту или нажмите «Все».';

const CHIP = 'shrink-0 inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-full border text-xs font-semibold whitespace-nowrap tabular-nums';

export function MapAreaChips({ area }: { area: MapAreaState }) {
  const { hereCount, on, onTake, onClear } = area;
  return (
    <>
      {hereCount !== null && (hereCount > 0 ? (
        <button type="button" onClick={onTake} className={`${CHIP} bg-[var(--bg-card)] text-[var(--accent)] border-[var(--accent)]`}>
          <MapPinned className="w-4 h-4" aria-hidden="true" />
          {`Показать места здесь · ${hereCount}`}
        </button>
      ) : (
        <span className="shrink-0 inline-flex items-center min-h-[44px] text-xs text-[var(--text-secondary)] whitespace-nowrap">Здесь таких мест нет</span>
      ))}
      {on && (
        <button type="button" aria-pressed="true" onClick={onClear} className={`${CHIP} bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]`}>
          Часть карты
        </button>
      )}
    </>
  );
}
