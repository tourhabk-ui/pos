/**
 * Статус-плашка «Берингии-2027» сразу после лида (UX-спека Эскиза 20.12, аудит Сыщика
 * /workspace/seo/top3-beringiya-2026-12-20.md). Спокойный --accent — красный
 * только для МЧС и закрытий. Только объявленные факты, без выдуманных дат финиша.
 */
export const BERINGIYA_2027_CHECKED = '2026-12-20';

export function BeringiyaStatus() {
  return (
    <section
      aria-label="Статус гонки «Берингия-2027»"
      data-beringiya-status=""
      className="rounded-lg bg-[var(--bg-card)] px-4 py-3 space-y-1"
      style={{ border: '1px solid var(--border)', borderLeft: '3px solid var(--accent)' }}
    >
      <p className="text-sm font-semibold text-[var(--text-primary)]">Берингия-2027: старт 27 февраля в Мильково</p>
      <p className="text-sm text-[var(--text-primary)]">Мильково → Палана → Эссо (~1 200 км)</p>
      <p className="text-xs text-[var(--text-secondary)]">
        Даты финиша, Елизовского спринта, пролога и «Берингии. Авача» на 2027 год пока не объявлены.
      </p>
      <p className="text-xs text-[var(--text-secondary)]">
        Источник:{' '}
        <a className="underline text-[var(--accent)]" href="https://tass.ru/obschestvo/28300585" target="_blank" rel="noopener noreferrer">ТАСС</a>
        {' '}· Проверено 20 декабря 2026
      </p>
    </section>
  );
}

/**
 * SportsEvent без endDate: дата финиша не объявлена. Организатор — как он назван
 * в карточке гонки на Orgeo (источник 4 на странице). Снимка гонки и списка
 * участников у Ведара нет: кадр страницы — собаки питомника, и подпись это
 * говорит, — поэтому image и performer здесь не стоят.
 */
export function beringiyaEventJsonLd(): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'SportsEvent',
    '@id': 'https://vedarai.ru/gonka-beringiya#event',
    name: 'Гонка на собачьих упряжках «Берингия» 2027',
    description: 'Старт 27 февраля 2027 года в селе Мильково. Маршрут Мильково → Палана → Эссо, около 1 200 км.',
    sport: 'Гонки на собачьих упряжках',
    startDate: '2027-02-27',
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: {
      '@type': 'Place',
      name: 'с. Мильково',
      address: { '@type': 'PostalAddress', addressLocality: 'с. Мильково', addressRegion: 'Камчатский край', addressCountry: 'RU' },
    },
    organizer: { '@type': 'Organization', name: 'Sleddogparty Team' },
    url: 'https://vedarai.ru/gonka-beringiya',
  };
}
