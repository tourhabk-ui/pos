import { Suspense } from 'react';
import type { Metadata } from 'next';
import { Header } from '@/components/layout/Header';
import BottomNav from '@/components/shared/BottomNav';
import { FlightBoardView } from '@/components/flights/FlightBoardView';
import { AirportWeather, AirportWeatherLoading } from '@/components/flights/AirportWeather';
import { MaxPromoCard } from '@/components/shared/MaxPromoCard';
import { LandingCrossLink } from '@/components/landings/LandingCrossLink';
import { kamchatkaStamp, loadPkcBoard } from '@/lib/flights/pkc-board';
import { airportMetarInTime, type MetarRead } from '@/lib/flights/metar';
import { defaultOgImages } from '@/lib/seo/og-image';
import { FLIGHTS_PAGE_DESCRIPTION, FLIGHTS_PAGE_TITLE } from '@/lib/seo/flights-meta';
import { BreadcrumbJsonLd, JsonLd } from '@/components/seo/JsonLd';
import { flightsAirportJsonLd, flightsBoardWebPageJsonLd } from '@/lib/seo/flights-about';

/**
 * Табло аэропорта Елизово — задержки и отмены (карт-бланш владельца 29.10, #2788).
 *
 * Рендер на каждый запрос: табло меняется каждые несколько минут. Сайт
 * аэропорта на каждый заход не дёргается — у loadPkcBoard своя память на три
 * минуты (lib/flights/pkc-board.ts).
 *
 * Рядом — сводка погоды аэродрома (METAR, lib/flights/metar.ts, 29.10): табло
 * причину задержки не называет, а погоду у полосы показать можно. Табло погоду
 * не ждёт: блок сводки досылается в ту же страницу, когда она придёт.
 */
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: FLIGHTS_PAGE_TITLE,
  description: FLIGHTS_PAGE_DESCRIPTION,
  alternates: { canonical: 'https://vedarai.ru/flights' },
  openGraph: {
    images: defaultOgImages(),
    title: FLIGHTS_PAGE_TITLE,
    description: FLIGHTS_PAGE_DESCRIPTION,
    url: 'https://vedarai.ru/flights',
    siteName: 'Ведар',
    locale: 'ru_RU',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: FLIGHTS_PAGE_TITLE,
    description: FLIGHTS_PAGE_DESCRIPTION,
  },
};

async function WeatherWhenReady({ read }: { read: Promise<MetarRead> }) {
  return <AirportWeather read={await read} />;
}

export default async function FlightsPage() {
  // Запрос погоды уходит сразу, вместе с табло. Загрузчик не бросает: отказ — значение.
  const metar = airportMetarInTime(undefined, undefined, { untilAnswer: true });
  const board = await loadPkcBoard();
  const hasSnapshot = board.departures.kind === 'ok' || board.arrivals.kind === 'ok';
  const dateModified = hasSnapshot ? kamchatkaStamp(board.fetchedAt).datetime : null;
  return (
    <>
      <JsonLd data={flightsAirportJsonLd()} />
      <JsonLd data={flightsBoardWebPageJsonLd(dateModified)} />
      <BreadcrumbJsonLd items={[
        { name: 'Главная', url: 'https://vedarai.ru/' },
        { name: 'Табло аэропорта Елизово', url: 'https://vedarai.ru/flights' },
      ]} />
      <Header />
      <main className="flights-page">
        <FlightBoardView
          board={board}
          weather={<Suspense fallback={<AirportWeatherLoading />}><WeatherWhenReady read={metar} /></Suspense>}
        />
        {/* Карточка MAX — ниже всего табло, само табло не тронуто (одобрено владельцем 21.12). */}
        <div className="mx-auto w-full max-w-[1120px] px-4 pb-6">
          <MaxPromoCard section="flights" />
        </div>
        <LandingCrossLink path="/flights" />
      </main>
      <BottomNav activePath="/flights" />
    </>
  );
}
