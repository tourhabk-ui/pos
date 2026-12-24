import type { Metadata } from 'next';
import Link from 'next/link';
import { Header } from '@/components/layout/Header';
import BottomNav from '@/components/shared/BottomNav';
import { SportEventsView } from '@/components/events/SportEventsView';
import { BreadcrumbJsonLd, JsonLd } from '@/components/seo/JsonLd';
import { loadSportEvents, SPORT41_SITE_URL } from '@/lib/calendar/sport41';
import { sportEventsJsonLd } from '@/lib/seo/sport-events-jsonld';
import { kamchatkaStamp } from '@/lib/flights/pkc-board';
import { pageContainer } from '@/lib/layout/page-width';
import { defaultOgImages } from '@/lib/seo/og-image';
import { liveWebPageJsonLd } from '@/lib/seo/live-page-jsonld';

/**
 * Спортивные события Камчатки (владелец 24.12). Рендер на каждый запрос:
 * прошедшее уходит из списка само; источник читается не чаще раза в час
 * (lib/calendar/sport41).
 */
export const dynamic = 'force-dynamic';

const URL_PAGE = 'https://vedarai.ru/events';
const TITLE = 'Спортивные события Камчатки: афиша по дням';
const DESCRIPTION =
  'Соревнования, катки, лыжи и экскурсии по спорткомплексам Камчатки по дням: время, площадка, платно или бесплатно. По открытым данным sport41.ru.';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: URL_PAGE },
  openGraph: {
    images: defaultOgImages(),
    title: TITLE,
    description: DESCRIPTION,
    url: URL_PAGE,
    siteName: 'Ведар',
    locale: 'ru_RU',
    type: 'website',
  },
};

const LINK = 'underline font-semibold text-[var(--ocean)]';

export default async function EventsPage({ searchParams }: { searchParams: Promise<{ free?: string | string[] }> }) {
  const now = new Date();
  const [{ free }, read] = await Promise.all([searchParams, loadSportEvents(now)]);
  const list = read.kind === 'ok' ? sportEventsJsonLd(read.events, now) : null;
  const snapshot = liveWebPageJsonLd({ url: URL_PAGE, name: TITLE, snapshotAt: read.kind === 'ok' ? read.fetchedAt : null });

  return (
    <>
      {snapshot && <JsonLd data={snapshot} />}
      {list && <JsonLd data={list} />}
      <BreadcrumbJsonLd items={[
        { name: 'Главная', url: 'https://vedarai.ru/' },
        { name: 'Спортивные события', url: URL_PAGE },
      ]} />
      <Header />
      <main className="ds-page pt-20 pb-24">
        <div className={`${pageContainer('reading')} flex flex-col gap-8`}>
          <header className="flex flex-col gap-3">
            <h1 className="ds-h1">Спортивные события Камчатки</h1>
            <p className="text-[var(--text-secondary)]">
              Соревнования, катки, лыжи и экскурсии по спорткомплексам. Время камчатское.
            </p>
            {read.kind === 'ok' && (
              <p className="text-sm text-[var(--text-secondary)]">
                {read.stale ? 'Источник сейчас не отвечает, список прочитан ' : 'По данным '}
                {!read.stale && <a className={LINK} href={SPORT41_SITE_URL} target="_blank" rel="noopener noreferrer">sport41.ru</a>}
                {read.stale ? '' : ', прочитано '}
                <time dateTime={kamchatkaStamp(read.fetchedAt).datetime}>{kamchatkaStamp(read.fetchedAt).label}</time>.
              </p>
            )}
          </header>

          <SportEventsView read={read} now={now} freeOnly={free === '1'} />

          <section className="ds-card p-5 flex flex-col gap-3" aria-labelledby="events-about">
            <h2 id="events-about" className="text-base font-semibold">Перед выходом из дома</h2>
            <p className="text-sm text-[var(--text-secondary)]">
              Время и место могут поменяться: уточните у организатора. Программа, запись и контакты открываются
              по названию события на sport41.ru. «Бесплатно» — слово источника об участии: прокат и подъёмник
              могут стоить отдельно.
            </p>
            <p className="text-sm text-[var(--text-secondary)]">
              Ведар эти события не проводит и на них не записывает. Ещё по теме:{' '}
              <Link className={LINK} href="/gornolyzhnye-bazy-kamchatki">горнолыжные базы Камчатки</Link>,{' '}
              <Link className={LINK} href="/novyj-god-na-kamchatke">Новый год на Камчатке</Link>,{' '}
              <Link className={LINK} href="/weather">погода</Link>.
            </p>
          </section>
        </div>
      </main>
      <BottomNav activePath="/events" />
    </>
  );
}
