import Link from 'next/link';
import RouteDescription from '@/components/routes/RouteDescription';
import type { GoalPlaceText } from '@/lib/routes/goal-place';

/** Текст о месте виден целиком: предупреждение об ожоге или газе часто стоит в последнем абзаце. */
const PLACE_TEXT_VISIBLE_CHARS = 900;

/** Описания маршрута нет, а место из его имени описано: текст о месте — под своим именем и со ссылкой. */
export default function RouteGoalPlace({ place }: { place: GoalPlaceText }) {
  return (
    <section className="min-w-0 space-y-3" data-route-goal-place>
      <h2 className="ds-h2">О месте: {place.name}</h2>
      <RouteDescription paragraphs={place.paragraphs} summaryMax={PLACE_TEXT_VISIBLE_CHARS} />
      <Link
        href={`/places/${place.slug}`}
        className="inline-flex min-h-[44px] items-center text-sm font-medium text-[var(--ocean)] underline underline-offset-2"
      >
        Карточка места
      </Link>
    </section>
  );
}
