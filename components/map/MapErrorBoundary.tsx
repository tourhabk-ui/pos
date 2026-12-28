'use client';

import { Component, type ReactNode } from 'react';
import { MapPin } from 'lucide-react';

/**
 * Код карты не загрузился — пропадает карта, а не экран: компас, точки, поиск
 * и SOS живут без неё. Повтор — перезагрузкой: неудачную загрузку next/dynamic
 * помнит до конца жизни страницы.
 */
export class MapErrorBoundary extends Component<{ children: ReactNode; fallback?: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  componentDidCatch(err: unknown) {
    console.error('[map] карта не загрузилась', err instanceof Error ? err.name : typeof err);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;
    return (
      <div className="flex items-center justify-center h-full min-h-[300px] rounded-lg bg-[var(--bg-hover)] border border-[var(--border)]">
        <div className="text-center px-4">
          <MapPin className="w-8 h-8 text-[var(--text-muted)] mx-auto mb-3" aria-hidden="true" />
          <p className="text-sm font-medium text-[var(--text-secondary)] mb-1">Карта не загрузилась</p>
          <button type="button" onClick={() => window.location.reload()} className="min-h-[44px] px-3 text-sm text-[var(--accent)] hover:underline">
            Обновить страницу
          </button>
        </div>
      </div>
    );
  }
}
