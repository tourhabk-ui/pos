/**
 * Список спортивных событий по дням. Серверный компонент: работает без скриптов.
 * Данные и исходы — lib/calendar/sport41.
 */
import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import {
  SPORT41_SITE_URL, upcomingByDay, type SportEvent, type SportEventFee, type SportEventsRead,
} from '@/lib/calendar/sport41';

const FEE_WORDS: Record<SportEventFee, string> = {
  free: 'Бесплатно',
  paid: 'Платно',
  mixed: 'Частично платно',
};

const dayFmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('ru-RU', { ...opts, timeZone: 'Asia/Kamchatka' });
const dayDate = (day: string) => new Date(`${day}T12:00:00+12:00`);
/** «4 января, понедельник». */
export const dayTitle = (day: string) =>
  `${dayFmt({ day: 'numeric', month: 'long' }).format(dayDate(day))}, ${dayFmt({ weekday: 'long' }).format(dayDate(day))}`;
const dayShort = (day: string) => dayFmt({ day: 'numeric', month: 'short' }).format(dayDate(day)).replace('.', '');

const SOURCE_LINK = 'underline font-semibold text-[var(--ocean)]';

function EventRow({ e }: { e: SportEvent }) {
  const place = [e.venue, e.venueNote].filter(Boolean).join(', ');
  return (
    <li className="py-3 grid gap-x-6 gap-y-0.5 sm:grid-cols-[7rem_1fr]">
      <p className="flex items-baseline justify-between gap-3 sm:flex-col sm:justify-start sm:gap-1">
        <span className="font-semibold tabular-nums">{e.start}{e.end ? `–${e.end}` : ''}</span>
        {e.fee && <span className="text-sm text-[var(--text-secondary)]">{FEE_WORDS[e.fee]}</span>}
      </p>
      <div className="min-w-0">
        <h3 className="text-base font-semibold leading-snug">
          <a
            href={e.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block py-1 no-underline hover:underline underline-offset-4"
          >
            {e.title}
            <ExternalLink size={14} aria-hidden className="ml-1.5 inline align-baseline text-[var(--ocean)]" />
          </a>
        </h3>
        <p className="text-sm text-[var(--text-secondary)]">{[e.sport, place].filter(Boolean).join(' · ')}</p>
        {e.forSvoFamilies && <p className="text-sm text-[var(--text-secondary)]">Детям из семей СВО</p>}
      </div>
    </li>
  );
}

export function SportEventsView({ read, now, freeOnly }: { read: SportEventsRead; now: Date; freeOnly: boolean }) {
  const all = read.kind === 'ok' ? upcomingByDay(read.events, now) : [];
  // Прежний снимок весь в прошлом, а источник молчит: о предстоящем мы не знаем (ревью #4558).
  if (read.kind === 'failed' || (read.stale && all.length === 0)) {
    return (
      <section className="ds-card p-5 flex flex-col gap-2" role="status">
        <p className="font-semibold">Список событий сейчас не загрузился</p>
        <p className="text-[var(--text-secondary)]">
          Это не значит, что событий нет. Посмотрите афишу на{' '}
          <a className={SOURCE_LINK} href={SPORT41_SITE_URL} target="_blank" rel="noopener noreferrer">sport41.ru</a>{' '}
          или откройте страницу чуть позже.
        </p>
      </section>
    );
  }

  const days = freeOnly
    ? upcomingByDay(read.events.filter((e) => e.fee === 'free'), now)
    : all;

  if (all.length === 0) {
    return (
      <section className="ds-card p-5" role="status">
        <p>
          Предстоящих событий sport41.ru сейчас не называет. Новые появятся здесь сами, когда их опубликует{' '}
          <a className={SOURCE_LINK} href={SPORT41_SITE_URL} target="_blank" rel="noopener noreferrer">источник</a>.
        </p>
      </section>
    );
  }

  const tab = (active: boolean) =>
    `inline-flex items-center min-h-[44px] px-4 rounded-lg border text-sm font-semibold ${active
      ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--bg-card)]'
      : 'border-[var(--border)] text-[var(--text-secondary)]'}`;

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-3">
        <nav className="flex flex-wrap gap-2" aria-label="Какие события показать">
          <Link href="/events" className={tab(!freeOnly)} aria-current={freeOnly ? undefined : 'page'}>Все события</Link>
          <Link href="/events?free=1" rel="nofollow" className={tab(freeOnly)} aria-current={freeOnly ? 'page' : undefined}>Только бесплатные</Link>
        </nav>
        {days.length > 1 && (
          <nav className="-mx-4 flex gap-x-4 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0" aria-label="Перейти к дню">
            {days.map((d) => (
              <a key={d.date} href={`#day-${d.date}`} className="inline-flex shrink-0 items-center min-h-[44px] text-sm underline underline-offset-4 text-[var(--ocean)]">
                {dayShort(d.date)}
              </a>
            ))}
          </nav>
        )}
      </div>

      {days.length === 0 && <p role="status">Бесплатных событий впереди в списке нет.</p>}

      {days.map((d) => (
        <section key={d.date} id={`day-${d.date}`} className="scroll-mt-24" aria-labelledby={`day-title-${d.date}`}>
          <h2 id={`day-title-${d.date}`} className="ds-h2">{dayTitle(d.date)}</h2>
          <ul className="mt-2 divide-y divide-[var(--border)] border-t border-[var(--border)]">
            {d.events.map((e) => <EventRow key={e.id} e={e} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}
