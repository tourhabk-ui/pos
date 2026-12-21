'use client';

/**
 * Исходящие ссылки мини-приложения: на сайт — во внешнем браузере,
 * в чат бота — внутри мессенджера (`openMaxLink` / `openTelegramLink`). Нет
 * моста (обычный браузер) или он не открыл ссылку — обычный переход по
 * адресу, а не тишина.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';
import { isTelegramLaunch, miniAppBridge } from '@/lib/miniapp/bridge';

export const SITE = 'https://vedarai.ru';
/** Боты Кузьмича: «Моя поездка», чат с оператором, смена даты и отмена. */
export const BOT_TG = 'https://t.me/kuzmichai_bot';
export const BOT_MAX = 'https://max.ru/id4101147649_bot';

type AnchorProps = Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'onClick'>;

/** Короткое имя экрана /m для utm_campaign (без ПД и id записей). */
export function miniAppCampaign(pathname: string | null | undefined): string {
  if (!pathname || pathname === '/m' || pathname === '/m/') return 'home';
  const rest = pathname.replace(/^\/m\/?/, '');
  if (!rest) return 'home';
  const parts = rest.split('/').filter(Boolean);
  if (parts[0] === 'route') return 'route';
  if (parts[0] === 'cabinet' && parts[1]) return `cabinet_${parts[1].replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'home'}`;
  return parts[0]!.replace(/[^a-z0-9_-]/gi, '').slice(0, 32) || 'home';
}

/**
 * Авто-UTM для переходов из /m на vedarai.ru (app/m/layout.tsx ставит
 * referrer: no-referrer, иначе 100% кликов теряются в Direct). Внешние сайты
 * (forms.mchs.gov.ru и др.) и уже размеченные ссылки не трогаем.
 */
export function withMiniAppUtm(rawUrl: string, pathname?: string | null): string {
  const full = rawUrl.startsWith('/') ? `${SITE}${rawUrl}` : rawUrl;
  try {
    const u = new URL(full);
    if (u.hostname !== 'vedarai.ru' && u.hostname !== 'www.vedarai.ru') return full;
    if (!u.searchParams.has('utm_source')) u.searchParams.set('utm_source', 'max');
    if (!u.searchParams.has('utm_medium')) u.searchParams.set('utm_medium', 'miniapp');
    if (!u.searchParams.has('utm_campaign')) u.searchParams.set('utm_campaign', miniAppCampaign(pathname));
    return u.href;
  } catch {
    return full;
  }
}

/** Адрес сайта (путь `/…` или полный) — во внешнем браузере. */
export function ExtLink({ href, children, ...rest }: AnchorProps & { href: string }) {
  const pathname = usePathname();
  const url = useMemo(() => withMiniAppUtm(href, pathname), [href, pathname]);
  const onClick = useCallback((e: React.MouseEvent<HTMLAnchorElement>) => {
    const bridge = miniAppBridge();
    if (bridge && bridge.openLink(url)) e.preventDefault();
  }, [url]);
  return <a href={url} target="_blank" rel="noopener noreferrer" onClick={onClick} data-ext {...rest}>{children}</a>;
}

/**
 * Чат бота Кузьмича в том мессенджере, где открыто приложение.
 * По умолчанию — MAX (`BOT_MAX`); Telegram — только при запуске из Telegram.
 */
export function BotLink({ children, ...rest }: AnchorProps) {
  const [fallbackHref, setFallbackHref] = useState(BOT_MAX);
  useEffect(() => {
    const isTg = miniAppBridge()?.platform === 'telegram' ||
      isTelegramLaunch(window.location.hash, window.sessionStorage);
    if (isTg) setFallbackHref(BOT_TG);
  }, []);
  const onClick = useCallback((e: React.MouseEvent<HTMLAnchorElement>) => {
    const bridge = miniAppBridge();
    if (!bridge) return;
    const url = bridge.platform === 'telegram' ? BOT_TG : BOT_MAX;
    if (bridge.openBotChat(url) || bridge.openLink(url)) e.preventDefault();
  }, []);
  return <a href={fallbackHref} target="_blank" rel="noopener noreferrer" onClick={onClick} data-bot {...rest}>{children}</a>;
}
