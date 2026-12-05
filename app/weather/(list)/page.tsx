import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Header } from '@/components/layout/Header';
import BottomNav from '@/components/shared/BottomNav';
import { WeatherView } from '@/components/weather/WeatherView';
import { loadWeatherPage } from '@/lib/weather/weather-page';
import { DEFAULT_WEATHER_SLUG } from '@/lib/weather/places';
import { defaultOgImages } from '@/lib/seo/og-image';
import { JsonLd } from '@/components/seo/JsonLd';
import { liveWebPageJsonLd, weatherSnapshotIso } from '@/lib/seo/live-page-jsonld';

/**
 * Погода на Камчатке — страница края (решение владельца 08.10). Данные и
 * источники — lib/weather/weather-page.ts, места — lib/weather/places.ts.
 *
 * Рендер на каждый запрос, как у /svodka: пререндер при сборке шёл бы без
 * базы, и первый посетитель после деплоя получил бы «не удалось» у мест из
 * каталога и у предупреждений. Open-Meteo на каждый заход не дёргается — у
 * fetchForecastDays свой кэш на три часа.
 */
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Погода на Камчатке — 7 дней по местам маршрутов',
  description:
    'Прогноз на 7 дней: Петропавловск, Авачинский, Мутновский, Налычево, Эссо, Ключи. По дням и частям дня — осадки, ветер, предупреждения Росгидромета.',
  alternates: { canonical: 'https://vedarai.ru/weather' },
  openGraph: {
    images: defaultOgImages(),
    title: 'Погода на Камчатке — прогноз на 7 дней',
    description: 'Прогноз по местам маршрутов: осадки по частям дня, ветер, предупреждения Росгидромета.',
    url: 'https://vedarai.ru/weather',
    siteName: 'Ведар',
    locale: 'ru_RU',
    type: 'website',
  },
};

export default async function WeatherPage() {
  const data = await loadWeatherPage(DEFAULT_WEATHER_SLUG);
  if (!data) notFound();
  // Время получения прогноза — в разметку (не время запроса); видимого тут нет.
  const snapshot = liveWebPageJsonLd({
    url: 'https://vedarai.ru/weather',
    name: 'Погода на Камчатке',
    snapshotAt: weatherSnapshotIso(data.selected),
  });
  return (
    <>
      {snapshot ? <JsonLd data={snapshot} /> : null}
      <Header />
      <main className="ds-page pt-20 pb-24">
        <WeatherView data={data} />
      </main>
      <BottomNav activePath="/weather" />
    </>
  );
}
