import Link from 'next/link';
import RouteDescription from '@/components/routes/RouteDescription';
import type { PlaceRouteText } from '@/lib/places/route-text';

/** Предупреждение часто стоит в последнем абзаце — текст виден целиком. */
const ROUTE_TEXT_VISIBLE_CHARS = 900;

/** У места своего описания нет, а маршрут его имени описан: слова о пути — под именем маршрута. */
export default function PlaceRouteTextBlock({ route }: { route: PlaceRouteText }) {
  return (
    <div className="min-w-0 space-y-2" data-place-route-text>
      <h3 className="text-base font-semibold text-[var(--text-primary)] text-balance">Из описания маршрута «{route.title}»</h3>
      <RouteDescription paragraphs={route.paragraphs} summaryMax={ROUTE_TEXT_VISIBLE_CHARS} />
      <Link
        href={route.href}
        className="inline-flex min-h-[44px] items-center text-sm font-medium text-[var(--ocean)] underline underline-offset-2"
      >
        Карточка маршрута
      </Link>
    </div>
  );
}
