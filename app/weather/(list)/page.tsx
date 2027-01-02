import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Header } from '@/components/layout/Header';
import BottomNav from '@/components/shared/BottomNav';
import { WeatherView } from '@/components/weather/WeatherView';
import { MaxPromoCard } from '@/components/shared/MaxPromoCard';
import { pageContainer } from '@/lib/layout/page-width';
import { loadWeatherPage } from '@/lib/weather/weather-page';
import { DEFAULT_WEATHER_SLUG } from '@/lib/weather/places';
import { JsonLd } from '@/components/seo/JsonLd';
import { topicOgImages, topicPageJsonLd } from '@/lib/seo/og-image';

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
    images: topicOgImages('weather'),
    title: 'Погода на Камчатке — прогноз на 7 дней',
    description: 'Прогноз по местам маршрутов: осадки по частям дня, ветер, предупреждения Росгидромета.',
    url: 'https://vedarai.ru/weather',
    siteName: 'Ведар',
    locale: 'ru_RU',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Погода на Камчатке — прогноз на 7 дней',
    description: 'Прогноз по местам маршрутов: осадки по частям дня, ветер, предупреждения Росгидромета.',
    images: topicOgImages('weather').map((i) => i.url),
  },
};

export default async function WeatherPage() {
  const data = await loadWeatherPage(DEFAULT_WEATHER_SLUG);
  if (!data) notFound();
  return (
    <>
      <JsonLd data={topicPageJsonLd('weather', {
        url: 'https://vedarai.ru/weather',
        name: 'Погода на Камчатке — 7 дней по местам маршрутов',
      })} />
      <Header compact />
      <main className="ds-page pt-20 pb-24 max-md:pt-[calc(env(safe-area-inset-top,0px)+50px)]">
        <WeatherView data={data} />
        {/* Карточка MAX — ниже прогноза и строки про 112, ничего из них не перекрывает. */}
        <div className={`${pageContainer('card')} mt-6`}>
          <MaxPromoCard section="weather" />
        </div>
      </main>
      <BottomNav activePath="/weather" />
    </>
  );
}
