import { Phone } from 'lucide-react';
import { EmergencyAction } from '@/components/shared/EmergencyAction';

/**
 * ЕДИНСТВЕННЫЙ SOS-бар на карточке места (24.08). Раньше рядом жил ещё и
 * `MobileBottomBar`'s свой `tel:112` — два fixed bottom-0 бара, верхний по
 * z-index прятал «Навигация»/«Оффлайн». Теперь SOS — только тут; высота этого
 * бара БЕЗ safe-area (~52px) зашита в offset `MobileBottomBar`, чтобы бары не
 * перекрывались — поменяли отступы здесь, поменяйте и там.
 */
export default function PlaceSOS() {
  return (
    <div
      data-place-sos
      className="fixed bottom-0 left-0 right-0 z-[100] flex items-center justify-between gap-2 px-4"
      style={{
        background: 'var(--bg-card)',
        borderTop: '1px solid var(--border)',
        boxShadow: '0 -2px 12px rgba(0,0,0,0.10)',
        paddingTop: '10px',
        paddingBottom: 'calc(env(safe-area-inset-bottom) + 10px)',
      }}
    >
      <span
        className="text-xs font-semibold uppercase tracking-wide shrink-0"
        style={{ color: 'var(--danger)', fontFamily: 'var(--font-outfit)' }}
        aria-hidden="true"
      >
        SOS
      </span>

      <EmergencyAction
        className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-bold transition-opacity active:opacity-70 shrink-0"
        style={{ background: 'var(--danger)', color: 'var(--text-primary)' }}
      >
        <Phone className="w-3.5 h-3.5" aria-hidden="true" />
        112
      </EmergencyAction>

      <a
        href="tel:101"
        aria-label="МЧС, пожарные и спасатели, номер 101"
        className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-opacity active:opacity-70 shrink-0"
        style={{
          background: 'var(--bg-hover)',
          color: 'var(--text-primary)',
          border: '1px solid var(--border)',
        }}
      >
        <Phone className="w-3 h-3 shrink-0" style={{ color: 'var(--danger)' }} aria-hidden="true" />
        МЧС 101
      </a>

      <span
        className="text-xs text-right leading-tight shrink-0"
        style={{ color: 'var(--text-muted)' }}
        aria-label="Работает без интернета"
      >
        Без<br />связи
      </span>
    </div>
  );
}
