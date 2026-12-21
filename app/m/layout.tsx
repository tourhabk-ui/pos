import type { Metadata, Viewport } from 'next';
import Script from 'next/script';
import { MAX_BRIDGE_SRC } from '@/lib/miniapp/bridge';
import { TelegramBridgeScript } from '@/components/miniapp/TelegramBridgeScript';
import { MiniAppProvider } from '@/components/miniapp/app/state';
import { OfflineGate } from '@/components/miniapp/app/offline';
import { MiniAppMaxBridge } from '@/components/miniapp/MiniAppMaxBridge';
import './miniapp.css';

/**
 * Лёгкое мини-приложение туриста для MAX и Telegram (набор v2 Эскиза,
 * 06.12: /home/box/shared/research/eskiz-miniapp-2026-12/v2-clean). Экраны
 * новые — до мержа их одобряет владелец (07.12: «новые экраны на
 * согласование»). Вход бота в приложение (адрес в кабинетах MAX и
 * Telegram, `/map/compact`) этим PR не меняется.
 *
 * Своя поверхность Ведара (lib/embed/widget-frame: isMiniAppPath): без меню и
 * подвала сайта, без Метрики и баннера согласия, без приглашения поставить
 * PWA. В поиск не идёт. Мост MAX — только на этих путях (CSP, next.config.js),
 * мост Telegram — только если страницу открыл Telegram.
 */
export const metadata: Metadata = {
  title: 'Ведар — мини-приложение',
  robots: { index: false, follow: false },
  // Номер брони и адреса экранов не уходят чужим сайтам в Referer.
  referrer: 'no-referrer',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function MiniAppLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Script src={MAX_BRIDGE_SRC} strategy="afterInteractive" />
      <TelegramBridgeScript />
      <MiniAppMaxBridge />
      <MiniAppProvider>
        <OfflineGate>{children}</OfflineGate>
      </MiniAppProvider>
    </>
  );
}
