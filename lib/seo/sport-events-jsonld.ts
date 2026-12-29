import { isOver, sportEventFacts, type SportEvent } from '@/lib/calendar/sport41';

/**
 * Schema.org: предстоящие события — только то, что напечатано на /events. Нет событий — узла нет.
 *
 * Google Search Console (29.12) просит ещё endDate, organizer, performer и image.
 * Это рекомендации, а не ошибки: организатора, исполнителей и снимков в открытых
 * данных sport41.ru нет, а конец события есть не у каждого. Чего источник не
 * назвал, того нет и в разметке (CLAUDE.md §0, §4.0).
 */
export function sportEventsJsonLd(events: SportEvent[], now: Date): Record<string, unknown> | null {
  const items = events.filter((e) => !isOver(e, now));
  if (items.length === 0) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'Спортивные события Камчатки',
    itemListElement: items.map((e, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      item: {
        '@type': 'Event',
        name: e.title,
        description: `${sportEventFacts(e).join('. ')}.`,
        url: e.url,
        startDate: `${e.date}T${e.start}:00+12:00`,
        ...(e.end && e.end > e.start ? { endDate: `${e.date}T${e.end}:00+12:00` } : {}),
        ...(e.fee === 'free' ? { isAccessibleForFree: true } : {}),
        ...(e.venue ? {
          location: {
            '@type': 'Place',
            name: e.venue,
            address: { '@type': 'PostalAddress', addressRegion: 'Камчатский край', addressCountry: 'RU' },
          },
        } : {}),
      },
    })),
  };
}
