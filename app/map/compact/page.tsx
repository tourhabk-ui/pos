import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import Script from 'next/script';
import MapPageClient from '../_MapPageClient';
import { MAX_BRIDGE_SRC } from '@/lib/miniapp/bridge';
import { TelegramBridgeScript } from '@/components/miniapp/TelegramBridgeScript';
import { MAP_PACK_BASE_URL_ENV } from '@/lib/map/pack-source';
import { mapPageProps } from '@/lib/map/map-page-props';
import { compactMapOpensHome } from '@/lib/map/map-target';

/**
 * Узкий вход в карту обстановки — для мини-приложения MAX (задача владельца
 * 27.11). Та же `/map` (тот же клиент, те же слои и ссылки `?place=`,
 * `?show=safety`, payload `WebAppStartParam`), без обвязки сайта: нижней
 * навигации, плавающего помощника, указателя мест, кнопки «моё место» и
 * ссылок в кабинет. Геолокации здесь нет (решение владельца 27.11).
 *
 * Обычный запуск мини-приложения (нет `WebAppStartParam`, он пустой или
 * не из списка карты) уходит на главную `/`. Карта открывается только по
 * payload `map`, `map-safety`, `place-<ref>`, `volcano-<ref>`, `map-route-<id>` — ссылки из
 * постов и от Кузьмича. Адрес в кабинете MAX не меняем.
 *
 * В поиск не идёт: это вход приложения, его страница для людей и обходчиков —
 * `/map`.
 */
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Карта обстановки Камчатки',
  robots: { index: false, follow: false },
};

export default async function MapCompactPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  if (compactMapOpensHome(params)) redirect('/');
  const mapPackBaseUrl = process.env[MAP_PACK_BASE_URL_ENV] || null;
  const { focus, openSafety, address } = await mapPageProps(Promise.resolve(params));
  // Мост MAX — только здесь (CSP разрешает его только этому адресу,
  // next.config.js): по нему кнопка SOS открывает /sos во внешнем браузере.
  return (
    <>
      <Script src={MAX_BRIDGE_SRC} strategy="afterInteractive" />
      {/* Мост Telegram — тоже только здесь и только если страницу открыл Telegram. */}
      <TelegramBridgeScript />
      <MapPageClient mapPackBaseUrl={mapPackBaseUrl} focus={focus} openSafety={openSafety} address={address} compact />
    </>
  );
}
