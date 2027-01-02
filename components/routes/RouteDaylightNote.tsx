'use client';

/**
 * Светлое время на карточке маршрута и «начните до…» (#5036).
 *
 * Считается на устройстве: страница, сохранённая вчера, без связи называет
 * сегодняшний закат. Сервер ничего не рисует — его «сегодня» в сохранённой
 * копии устарело бы.
 */
import { useSyncExternalStore } from 'react';
import { Sunset } from 'lucide-react';
import { useNow } from '@/hooks/use-now';
import { clock, routeDaylight, spanWords } from '@/lib/weather/daylight';

interface Props {
  lat: number | null | undefined;
  lng: number | null | undefined;
  /** Часы туда и обратно (`roundTripHours`); null — старт не называем. */
  hours: number | null;
}

const noSubscription = () => () => {};

export function RouteDaylightNote(props: Props) {
  const onDevice = useSyncExternalStore(noSubscription, () => true, () => false);
  return onDevice ? <Note {...props} /> : null;
}

function Note({ lat, lng, hours }: Props) {
  const d = routeDaylight(useNow().getTime(), lat, lng, hours);
  if (!d) return null;
  const day = d.day === 'today' ? 'Сегодня' : 'Завтра';
  const length = d.hours === null ? '' : spanWords(d.hours * 60);
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-3.5 py-3" data-testid="route-daylight">
      <Sunset className="w-4 h-4 mt-0.5 shrink-0 text-[var(--ocean)]" aria-hidden="true" />
      <div className="min-w-0 text-sm text-[var(--text-secondary)] tabular-nums">
        <p>{day} светло с {clock(d.sun.sunrise)} до {clock(d.sun.sunset)}.</p>
        {d.startBy !== null && !d.short && (
          <p className="mt-0.5 text-[var(--text-primary)]">
            <span className="font-semibold">Чтобы спуститься засветло, начните до {clock(d.startBy)}.</span>{' '}
            Туда и обратно — {length}, и час запаса.
          </p>
        )}
        {d.short && (
          <p className="mt-0.5 text-[var(--text-primary)]">
            <span className="font-semibold">Светлого времени на весь маршрут с запасом не хватит:</span>{' '}
            туда и обратно — {length}, а светло {spanWords(d.sun.sunset - d.sun.sunrise)}.
          </p>
        )}
      </div>
    </div>
  );
}
