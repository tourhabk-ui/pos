import { isOver, type SportEvent } from '@/lib/calendar/sport41';

/** Schema.org: предстоящие события — только то, что напечатано на /events. Нет событий — узла нет. */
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
