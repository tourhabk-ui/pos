/**
 * Список туров кабинета: сколько не попадёт на карту и почему (#4678).
 *
 * Слова — из lib/routes/route-card-status, один источник с ответом API.
 * «Не смогли проверить» не подменяется на «нет маршрута».
 */
import Link from 'next/link';
import {
  TOUR_MAP_READINESS_LABELS,
  tourRouteBindHref,
  type TourMapReadiness,
  type TourMapReadinessReport,
} from '@/lib/routes/route-card-status';

const TONE: Record<Exclude<TourMapReadiness, 'on_map'>, string> = {
  no_route: 'bg-[var(--warning)]/10 text-[var(--warning)]',
  route_without_line: 'bg-[var(--warning)]/10 text-[var(--warning)]',
  unknown: 'bg-[var(--bg-hover)] text-[var(--text-muted)]',
};

export function TourMapReadinessBadge({
  readiness,
  tourId,
}: {
  readiness: TourMapReadiness | null | undefined;
  tourId: string;
}) {
  if (!readiness || readiness === 'on_map') return null;
  const href = tourRouteBindHref(tourId);
  const label = TOUR_MAP_READINESS_LABELS[readiness];
  const action = readiness === 'unknown' ? 'Открыть тур' : 'Привязать маршрут';
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className={`ds-badge shrink-0 ${TONE[readiness]}`}>{label}</span>
      <Link href={href} className="text-xs no-underline hover:underline" style={{ color: 'var(--ocean)' }}>
        {action}
      </Link>
    </span>
  );
}

export function TourMapReadinessSummary({ report }: { report: TourMapReadinessReport | null }) {
  if (!report) return null;
  const total = report.on_map + report.route_without_line + report.no_route + report.unknown;
  if (total === 0) return null;

  if (!report.checked) {
    return (
      <p className="text-sm" style={{ color: 'var(--text-secondary)' }} data-testid="map-readiness-summary">
        Не смогли проверить, какие туры попадут на карту.
      </p>
    );
  }

  return (
    <p className="text-sm" style={{ color: 'var(--text-secondary)' }} data-testid="map-readiness-summary">
      Без маршрута: {report.no_route} из {total}. Маршрут без линии: {report.route_without_line}.
      {report.unknown > 0 ? ` Не смогли проверить: ${report.unknown}.` : ''}
    </p>
  );
}
