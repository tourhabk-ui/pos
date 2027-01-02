/**
 * Экстренное предупреждение МЧС для района маршрута — одна строка на карточке
 * (слово владельца 02.01.2027). Что показать, решает `routeEmergencyLine`.
 * Ссылка ведёт на полный список: на `/svodka` попадает не каждое предупреждение.
 */
import { ChevronRight, TriangleAlert } from 'lucide-react';
import type { RouteEmergencyLineData } from '@/lib/routes/route-card-status';

export function RouteEmergencyLine({ line }: { line: RouteEmergencyLineData }) {
  return (
    <a
      href="/safety#safety-alerts"
      data-testid="route-emergency"
      className="flex min-h-[44px] items-start gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-3 py-3"
      style={{ borderLeft: '4px solid var(--warning)' }}
    >
      <TriangleAlert className="w-4 h-4 mt-0.5 shrink-0 text-[var(--warning)]" aria-hidden="true" />
      <span className="min-w-0 flex-1 text-sm text-[var(--text-primary)]">
        {line.text}
        {line.more > 0 && <span className="text-[var(--text-secondary)]"> ·{'\u00a0'}ещё{'\u00a0'}{line.more}</span>}
      </span>
      <ChevronRight className="w-4 h-4 mt-0.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
    </a>
  );
}
