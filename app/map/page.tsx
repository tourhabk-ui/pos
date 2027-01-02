import type { Metadata } from 'next';
import { Suspense } from 'react';
import MapPageClient from './_MapPageClient';
import { MAP_PACK_BASE_URL_ENV } from '@/lib/map/pack-source';
import { MapPlacesIndexSection } from '@/components/map/MapPlacesIndex';
import { mapPageProps } from '@/lib/map/map-page-props';
import { JsonLd } from '@/components/seo/JsonLd';
import { topicOgImages, topicPageJsonLd } from '@/lib/seo/og-image';

export const dynamic = 'force-dynamic';

// Заголовок — частый запрос целиком («карта Камчатки с достопримечательностями»);
// описание — без цифр: число мест в статичном тексте устарело бы молча (§4.0).
export const metadata: Metadata = {
  alternates: { canonical: '/map' },
  title: 'Карта Камчатки с достопримечательностями',
  description: 'Интерактивная карта Камчатки: вулканы, термальные источники, гейзеры, озёра и бухты. Обстановка в крае и землетрясения — на той же карте.',
  openGraph: {
    images: topicOgImages('map'),
    title: 'Карта Камчатки с достопримечательностями',
    description: 'Интерактивная карта Камчатки: вулканы, термальные источники, гейзеры, озёра и бухты. Обстановка в крае и землетрясения — на той же карте.',
    url: 'https://vedarai.ru/map',
    siteName: 'Ведар',
    locale: 'ru_RU',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Карта Камчатки с достопримечательностями',
    description: 'Интерактивная карта Камчатки: вулканы, термальные источники, гейзеры, озёра и бухты.',
    images: topicOgImages('map').map((i) => i.url),
  },
};

export default async function MapPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Ссылка на место или на сводку обстановки (`?place=`, `?show=safety`,
  // payload мини-приложения MAX) — та же карта, без второй копии
  // (lib/map/map-target.ts). Место ищется в базе: по ссылке без записанной
  // координаты точка не ставится.
  const { focus, openSafety, address } = await mapPageProps(searchParams);
  // Адрес хранилища пакетов — с сервера, в момент запроса (см. шапку
  // lib/map/pack-source.ts: NEXT_PUBLIC_* в клиентский бандл не доходит,
  // сборка Timeweb идёт внутри Docker без переменных приложения).
  const mapPackBaseUrl = process.env[MAP_PACK_BASE_URL_ENV] || null;
  // Указатель мест — своей границей ожидания: запрос к базе не задерживает
  // разметку карты, она уходит сразу, как и раньше.
  return (
    <>
      <JsonLd data={topicPageJsonLd('map', {
        url: 'https://vedarai.ru/map',
        name: 'Карта Камчатки с достопримечательностями',
      })} />
      {/* Указатель мест — внутри контейнера карты, под закреплённой шапкой. */}
      <MapPageClient mapPackBaseUrl={mapPackBaseUrl} focus={focus} openSafety={openSafety} address={address}>
        <Suspense fallback={null}>
          <MapPlacesIndexSection />
        </Suspense>
      </MapPageClient>
    </>
  );
}
