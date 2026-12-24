/**
 * Контекстная плашка погоды и JSON-LD (HowTo + TouristDestination) для
 * /komandorskie-ostrova-kak-popast (аудит Сыщика и UX-спека Эскиза 20.12.2026).
 * Цвета — токены: спокойный --accent, красный — только МЧС и закрытия.
 * Никаких выдуманных статусов рейсов и тарифов.
 */
import Link from 'next/link';

export const KOMANDORY_CHECKED = '2026-12-20';

const PAGE_URL = 'https://vedarai.ru/komandorskie-ostrova-kak-popast';

export function KomandoryContext() {
  return (
    <section
      aria-label="Погода и транспортная зависимость Командорских островов"
      data-komandory-context=""
      className="rounded-lg bg-[var(--bg-card)] px-4 py-3 space-y-1.5"
      style={{ border: '1px solid var(--border)', borderLeft: '3px solid var(--accent)' }}
    >
      <p className="text-sm font-semibold text-[var(--text-primary)]">
        Транспорт на Никольское напрямую зависит от погоды
      </p>
      <p className="text-sm text-[var(--text-primary)]">
        Самолёты КАП и теплоход «Василий Завойко» часто сдвигают из-за туманов, ветра и штормов — закладывайте запасные дни до обратного вылета с Камчатки.
      </p>
      <p className="text-xs text-[var(--text-secondary)] flex flex-wrap items-center gap-x-3 gap-y-1">
        <Link className="underline font-medium text-[var(--accent)]" href="/svodka">Сводка МЧС и обстановка</Link>
        <Link className="underline font-medium text-[var(--accent)]" href="/weather">Погода на Камчатке</Link>
        <span>Проверено 20 декабря 2026</span>
      </p>
    </section>
  );
}

/** HowTo: 4 шага поездки на Командорские острова (аудит Сыщика 20.12). */
export function komandoryHowToJsonLd(): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    '@id': `${PAGE_URL}#howto`,
    name: 'Как добраться до Командорских островов',
    description: 'Порядок подготовки поездки на Командорские острова (с. Никольское, о. Беринга): запись на рейс или теплоход, разрешение нацпарка, погранпропуск и жильё.',
    url: PAGE_URL,
    step: [
      {
        '@type': 'HowToStep',
        position: 1,
        name: 'Записаться на рейс КАП или теплоход',
        text: 'Оставьте предварительную запись на рейсы ДЕ 139/140 на сайте Камчатского авиапредприятия (aokap.ru) или уточните рейс теплохода «Василий Завойко» на 15-е число месяца в «КамчатТрансФлоте» (+7 914 999-10-86).',
      },
      {
        '@type': 'HowToStep',
        position: 2,
        name: 'Оформить разрешение в буферную зону нацпарка',
        text: 'Для хозяйственной зоны разрешение не нужно; для буферной зоны оформите платное разрешение в отделе охраны нацпарка в Никольском (ул. 50 лет Октября, 31, будни 9:00–18:00, +7 41547 222-25) по паспорту.',
      },
      {
        '@type': 'HowToStep',
        position: 3,
        name: 'Получить пограничный пропуск для выхода в море',
        text: 'Сам остров Беринга не входит в погранзону, но пропуск нужен для островов Топорков, Арий Камень, Медный и любого выхода в море (по данным нацпарка — 2 рабочих дня для граждан РФ, до 40 дней для иностранцев).',
      },
      {
        '@type': 'HowToStep',
        position: 4,
        name: 'Забронировать жильё через отдел туризма парка',
        text: 'Заранее согласуйте размещение в домиках национального парка «Командорские острова» через отдел туризма (commanderislands.ru) и заложите запасные дни на случай непогоды.',
      },
    ],
  };
}

/** TouristDestination: Командорские острова (аудит Сыщика 20.12). */
export function komandoryDestinationJsonLd(): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'TouristDestination',
    '@id': `${PAGE_URL}#destination`,
    name: 'Командорские острова',
    alternateName: 'Национальный парк «Командорские острова»',
    description: 'Архипелаг в Беринговом море (острова Беринга и Медный, с. Никольское) — национальный парк, лежбища морских млекопитающих, птичьи базары и миграции китов.',
    url: PAGE_URL,
    geo: {
      '@type': 'GeoCoordinates',
      latitude: 55.1973,
      longitude: 165.9972,
    },
    address: {
      '@type': 'PostalAddress',
      addressLocality: 'с. Никольское',
      addressRegion: 'Камчатский край',
      addressCountry: 'RU',
    },
    touristType: ['Экологический туризм', 'Морские круизы', 'Наблюдение за дикой природой'],
  };
}
