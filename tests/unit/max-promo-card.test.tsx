/**
 * MaxPromoCard — inline-карточка MAX внизу внутренних разделов
 * (макет Эскиза, одобрен владельцем 21.12, чат Гло t923u: «да»).
 *
 * Рендером: заголовок и контекстный текст раздела, две ссылки (бот Кузьмича
 * в MAX и канал новостей) с target=_blank и rel="noopener noreferrer".
 * Текстом: карточка стоит на 5 разделах и не стоит на главной «/».
 */
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ORGANIZATION_PROFILES } from '@/lib/seo/organization-profiles';
import {
  MaxPromoCard,
  MAX_PROMO_TEXTS,
  MAX_PROMO_TITLE,
  MAX_PROMO_BOT_HREF,
  MAX_PROMO_CHANNEL_HREF,
  type MaxPromoSection,
} from '@/components/shared/MaxPromoCard';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const SECTIONS = Object.keys(MAX_PROMO_TEXTS) as MaxPromoSection[];

afterEach(() => cleanup());

describe('MaxPromoCard', () => {
  it.each(SECTIONS)('%s: заголовок, свой текст и две ссылки в новой вкладке', (section) => {
    render(<MaxPromoCard section={section} />);
    const card = screen.getByRole('complementary', { name: MAX_PROMO_TITLE });
    expect(card.getAttribute('data-max-promo')).toBe(section);
    expect(card.textContent).toContain(MAX_PROMO_TEXTS[section]);

    const bot = screen.getByRole('link', { name: 'Открыть Кузьмича' });
    expect(bot.getAttribute('href')).toBe(MAX_PROMO_BOT_HREF);
    expect(MAX_PROMO_BOT_HREF.startsWith('https://max.ru/id4101147649_bot')).toBe(true);

    const channel = screen.getByRole('link', { name: 'Канал новостей' });
    // Именная пригласительная ссылка «Сайт» со счётчиком подписчиков (21.12).
    expect(channel.getAttribute('href')).toBe('https://max.ru/join/hEuIPbUbyUw2jjR-VuYOtlvCowXTeakuI_pX-5_1koU');
    expect(MAX_PROMO_CHANNEL_HREF).toBe('https://max.ru/join/hEuIPbUbyUw2jjR-VuYOtlvCowXTeakuI_pX-5_1koU');
    expect(ORGANIZATION_PROFILES.maxChannel).toBe('https://max.ru/id4101147649_biz');

    for (const a of [bot, channel]) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
      expect(a.className).toContain('min-h-[44px]');
    }
  });

  it('у каждого раздела свой контекстный текст', () => {
    const texts = SECTIONS.map((s) => MAX_PROMO_TEXTS[s]);
    expect(new Set(texts).size).toBe(texts.length);
  });

  it('цвета — токены темы, без жёстких цветов и без красного', () => {
    const src = read('components/shared/MaxPromoCard.tsx');
    expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(src).not.toMatch(/danger|red-/);
    for (const token of ['--bg-card', '--border', '--accent', '--on-accent', '--text-primary', '--text-secondary']) {
      expect(src).toContain(token);
    }
  });

  it('подключена в 5 внутренних разделов и не на главной «/»', () => {
    const placed: Record<string, string> = {
      'app/flights/page.tsx': 'flights',
      'app/fish/page.tsx': 'fish',
      'app/places/[id]/_PlaceDetailClient.tsx': 'place',
      'app/places/_PlacesPageClient.tsx': 'places',
      'app/weather/(list)/page.tsx': 'weather',
      'app/safety/page.tsx': 'safety',
    };
    for (const [file, section] of Object.entries(placed)) {
      expect(read(file), file).toContain(`MaxPromoCard section="${section}"`);
    }
    for (const file of ['app/page.tsx', 'app/weather/[place]/page.tsx']) {
      expect(read(file), file).not.toContain('MaxPromoCard');
    }
  });

  it('на /flights стоит ниже табло', () => {
    const src = read('app/flights/page.tsx');
    expect(src.indexOf('<FlightBoardView')).toBeLessThan(src.indexOf('MaxPromoCard section='));
  });
});
