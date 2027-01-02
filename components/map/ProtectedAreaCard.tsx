'use client';
/**
 * Карточка охраняемой территории по тапу внутри её границы на /map (#5038):
 * как называется, нужен ли пропуск и где условия. Сплошная, без стекла:
 * правило входа — элемент безопасности (DESIGN.md §5).
 */
import { useRef } from 'react';
import { Trees, X } from 'lucide-react';
import { useOverlayEscape } from '@/hooks/use-modal-dialog';
import type { ProtectedAreaInfo } from '@/lib/map/protected-areas';

const PERMIT_PAGE = '/razreshenie-na-poseshchenie';

/** ГГГГ-ММ-ДД → ДД.ММ.ГГГГ. */
function dateRu(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

export function ProtectedAreaCard({ area, asOf, onClose, bottomPx }: {
  area: ProtectedAreaInfo;
  asOf: string;
  onClose: () => void;
  /** Отступ снизу, когда под карточкой панель своей высоты (экран без связи). */
  bottomPx?: number;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  useOverlayEscape(true, onClose, cardRef);
  return (
    <div
      ref={cardRef}
      role="dialog"
      aria-label={area.title}
      style={bottomPx === undefined ? undefined : { bottom: bottomPx }}
      className="absolute left-3 right-3 lg:right-auto lg:w-96 bottom-[88px] lg:bottom-14 z-[600] flex items-start gap-3 px-4 py-3 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)] shadow-md"
    >
      <Trees className="w-5 h-5 mt-0.5 flex-shrink-0 text-[var(--success)]" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{area.title}</p>
        <p className="text-sm mt-1">{area.visit}</p>
        {area.partial && <p className="text-sm mt-1">{area.partial}</p>}
        <a href={area.href ?? PERMIT_PAGE} className="inline-flex items-center min-h-[44px] text-sm text-[var(--ocean)] underline underline-offset-2">
          {area.href ? 'Условия посещения' : 'Где нужно разрешение'}
        </a>
        <p className="text-xs text-[var(--text-muted)]">
          Граница примерная: OpenStreetMap, {dateRu(asOf)}. Отмечены не все территории.
        </p>
      </div>
      <button type="button" onClick={onClose} aria-label="Закрыть"
        className="w-11 h-11 -mr-2 -mt-2 flex items-center justify-center rounded-full">
        <X className="w-4 h-4" aria-hidden="true" />
      </button>
    </div>
  );
}
