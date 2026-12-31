'use client';

import { useState } from 'react';
import { X } from 'lucide-react';

/** Почему своя карта не поднялась: нет WebGL2 на устройстве или другой сбой. */
export type MapUnavailableReason = 'webgl' | 'error';

/** Строка поверх запасной карты: чего на ней нет и почему (#4916). */
export function MapFallbackNotice({ reason }: { reason: MapUnavailableReason | null }) {
  const [hidden, setHidden] = useState(false);
  if (!reason || hidden) return null;
  return (
    <div
      role="status"
      data-testid="map-fallback-notice"
      className="pointer-events-auto flex max-w-full items-center gap-1 rounded-xl border border-[var(--warning)] bg-[var(--bg-card)] pl-3 text-xs text-[var(--text-primary)] shadow-md"
    >
      <span className="py-2">
        Простая карта без рельефа: {reason === 'webgl' ? 'браузер не поддерживает WebGL2.' : 'основная не запустилась.'}
      </span>
      <button
        type="button"
        onClick={() => setHidden(true)}
        aria-label="Скрыть сообщение о простой карте"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
