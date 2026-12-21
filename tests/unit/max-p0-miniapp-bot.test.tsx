/**
 * Пакет P0-правок мини-приложения /m и чат-бота Кузьмича в MAX (21.12.2026).
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/m/trip',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, onClick, children, ...rest }: { href: string; onClick?: React.MouseEventHandler<HTMLAnchorElement>; children: React.ReactNode }) =>
    <a href={href} onClick={onClick} {...rest}>{children}</a>,
}));
vi.mock('next/script', () => ({ default: (p: { src: string }) => <script data-src={p.src} /> }));
vi.mock('@/lib/map/map-focus', () => ({ loadMapFocus: vi.fn() }));
vi.mock('@/app/map/_MapPageClient', () => ({ default: () => <div data-testid="map-client" /> }));

import { MiniAppSosButton } from '@/components/shared/EmergencyAction';
import { BOT_MAX, BOT_TG, BotLink, ExtLink, withMiniAppUtm } from '@/components/miniapp/app/links';
import { SosScreen } from '@/components/miniapp/app/tourist';
import { TripScreen } from '@/components/miniapp/app/trip';
import { COMMENT_FALLBACK_REPLY } from '@/lib/max/channel-comments';
import { CONTACT_REQUEST_LABEL, PHONE_BUTTONS } from '@/lib/kuzmich/quick-replies';
import { PARTNER_LINK_TTL_MS } from '@/lib/partners/channel-link';
import { badLinkReplyText } from '@/lib/partners/bind-channel';
import { metadata as compactMapMeta } from '@/app/map/compact/page';

const origUa = navigator.userAgent;

afterEach(() => {
  cleanup();
  router.push.mockReset();
  Object.defineProperty(window.navigator, 'userAgent', { configurable: true, get: () => origUa });
  delete (window as { Telegram?: unknown }).Telegram;
  delete (window as { WebApp?: unknown }).WebApp;
});

describe('MAX P0: SOS в десктопном web.max.ru', () => {
  it('на десктопе SOS · 112 переводит на /m/sos без навигации по tel:112', () => {
    Object.defineProperty(window.navigator, 'userAgent', {
      configurable: true,
      get: () => 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
    });
    const { container } = render(<MiniAppSosButton />);
    const link = container.querySelector('a[data-miniapp-sos]')!;
    const notPrevented = fireEvent.click(link);
    expect(notPrevented).toBe(false);
    expect(router.push).toHaveBeenCalledWith('/m/sos');
  });

  it('экран /m/sos содержит кнопку «Скопировать 112» и десктопную подсказку', () => {
    const { container } = render(<SosScreen />);
    expect(container.querySelector('button[data-copy-112]')).not.toBeNull();
    expect(container.textContent).toMatch(/На компьютере наберите 112 с телефона/);
  });
});

describe('MAX P0: BotLink и авто-UTM в ExtLink', () => {
  it('BotLink по умолчанию ведёт в MAX (@id4101147649_bot), а не в Telegram', () => {
    const { container } = render(<BotLink>Чат</BotLink>);
    expect(container.querySelector('a')?.getAttribute('href')).toBe(BOT_MAX);
  });

  it('BotLink в Telegram ведёт в BOT_TG', () => {
    (window as { Telegram?: unknown }).Telegram = { WebApp: { initData: 'hash=1', openLink: vi.fn(), openTelegramLink: vi.fn() } };
    const { container } = render(<BotLink>Чат</BotLink>);
    expect(container.querySelector('a')?.getAttribute('href')).toBe(BOT_TG);
  });

  it('ExtLink добавляет utm_source=max&utm_medium=miniapp&utm_campaign=<screen> на vedarai.ru и не трогает внешние сайты', () => {
    const { container } = render(
      <>
        <ExtLink href="/catalog">Каталог</ExtLink>
        <ExtLink href="https://forms.mchs.gov.ru/test">МЧС</ExtLink>
      </>,
    );
    const links = container.querySelectorAll('a');
    expect(links[0]?.getAttribute('href')).toBe('https://vedarai.ru/catalog?utm_source=max&utm_medium=miniapp&utm_campaign=trip');
    expect(links[1]?.getAttribute('href')).toBe('https://forms.mchs.gov.ru/test');
    expect(withMiniAppUtm('/routes?utm_source=custom', '/m/solo')).toContain('utm_source=custom');
  });
});

describe('MAX P0: ожидание ответа, комментарии, request_contact, TTL 14 дней, /map/compact', () => {
  it('экран ожидания показывает время Камчатки и честный статус «Заявка — не бронь»', () => {
    const { container } = render(
      <TripScreen items={[{
        ref: '101', tour: 'Авача', date: '2026-12-25', state: 'waiting',
        human: 'Оператор ещё не ответил.', voucher: false, operatorPhone: null,
        situation: { kind: 'unchecked' },
      }]} />,
    );
    expect(container.textContent).toMatch(/Сейчас на Камчатке \d{2}:\d{2}/);
    expect(container.textContent).toMatch(/Заявка — не бронь/);
  });

  it('COMMENT_FALLBACK_REPLY называет @id4101147649_bot, закреп и 112', () => {
    expect(COMMENT_FALLBACK_REPLY).toContain('@id4101147649_bot');
    expect(COMMENT_FALLBACK_REPLY).toMatch(/закрепе/);
    expect(COMMENT_FALLBACK_REPLY).toContain('112');
  });

  it('PHONE_BUTTONS включает кнопку request_contact', () => {
    expect(PHONE_BUTTONS.flat()).toContain(CONTACT_REQUEST_LABEL);
  });

  it('TTL ссылки привязки партнёра — 14 дней', () => {
    expect(PARTNER_LINK_TTL_MS).toBe(14 * 24 * 60 * 60 * 1000);
    expect(badLinkReplyText('expired')).toContain('14 дней');
  });

  it('/map/compact не имеет conflicting canonical и закрыт noindex, nofollow', () => {
    expect(compactMapMeta.alternates).toBeUndefined();
    expect(compactMapMeta.robots).toEqual({ index: false, follow: false });
  });
});
