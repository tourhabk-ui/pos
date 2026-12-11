'use client';

/**
 * Ссылки мини-приложения: на сайт — во внешнем браузере (мост `openLink`),
 * в чат бота — внутри мессенджера (`openTelegramLink` / `openMaxLink`). Нет
 * моста (обычный браузер) или он не открыл ссылку — обычный переход по
 * адресу, а не тишина.
 */
import { useCallback } from 'react';
import { miniAppBridge } from '@/lib/miniapp/bridge';

export const SITE = 'https://vedarai.ru';
/** Боты Кузьмича: «Моя поездка», чат с оператором, смена даты и отмена. */
export const BOT_TG = 'https://t.me/kuzmichai_bot';
export const BOT_MAX = 'https://max.ru/id4101147649_bot';

type AnchorProps = Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'onClick'>;

/** Адрес сайта (путь `/…` или полный) — во внешнем браузере. */
export function ExtLink({ href, children, ...rest }: AnchorProps & { href: string }) {
  const url = href.startsWith('/') ? `${SITE}${href}` : href;
  const onClick = useCallback((e: React.MouseEvent<HTMLAnchorElement>) => {
    const bridge = miniAppBridge();
    if (bridge && bridge.openLink(url)) e.preventDefault();
  }, [url]);
  return <a href={url} target="_blank" rel="noopener noreferrer" onClick={onClick} data-ext {...rest}>{children}</a>;
}

/** Чат бота Кузьмича в том мессенджере, где открыто приложение. */
export function BotLink({ children, ...rest }: AnchorProps) {
  const onClick = useCallback((e: React.MouseEvent<HTMLAnchorElement>) => {
    const bridge = miniAppBridge();
    if (!bridge) return;
    const url = bridge.platform === 'max' ? BOT_MAX : BOT_TG;
    if (bridge.openBotChat(url) || bridge.openLink(url)) e.preventDefault();
  }, []);
  return <a href={BOT_TG} target="_blank" rel="noopener noreferrer" onClick={onClick} data-bot {...rest}>{children}</a>;
}
