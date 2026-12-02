/**
 * Пока открыта полноэкранная галерея места: она выше SOS и плашки согласия,
 * те их не перекрывают; крестик доступен сразу; при закрытии SOS возвращается.
 */
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('next/image', () => ({
  default: (p: { src: string; alt: string; className?: string }) =>
    React.createElement('img', { src: p.src, alt: p.alt, className: p.className }),
}));
vi.mock('next/link', () => ({
  default: (p: { href: string; children: React.ReactNode; className?: string; 'aria-label'?: string }) =>
    React.createElement('a', { href: p.href, className: p.className, 'aria-label': p['aria-label'] }, p.children),
}));
vi.mock('@/hooks/use-wishlist', () => ({
  useWishlist: () => ({ on: false, toggle: () => {}, localOnly: false }),
  wishlistLabel: () => 'В избранное',
  WISHLIST_LOCAL_ONLY_HINT: '',
}));
vi.mock('@/components/shared/WeatherNowChip', () => ({ default: () => null }));
vi.mock('@/lib/share', () => ({ shareLink: async () => 'copied', shareOutcomeMessage: () => null }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, back: () => {} }),
  usePathname: () => '/places/skaly-tri-brata',
}));


import { PhotoLightbox } from '@/components/shared/PhotoLightbox';
import PlaceHero from '@/components/places/PlaceHero';
import PlaceSOS from '@/components/places/PlaceSOS';
import { PlaceActionBar } from '@/components/places/PlaceActionBar';
import { PHOTO_LIGHTBOX_OPEN_CLASS } from '@/lib/ui/photo-lightbox-open';

const PHOTOS = [
  'https://example.test/a.jpg',
  'https://example.test/b.jpg',
];

const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf-8');

afterEach(() => {
  cleanup();
  document.body.classList.remove(PHOTO_LIGHTBOX_OPEN_CLASS);
});

describe('галерея выше панелей, SOS возвращается', () => {
  it('просмотрщик выше SOS (z-100) и согласия (z-60)', () => {
    const src = read('components/shared/PhotoLightbox.tsx');
    expect(src).toMatch(/z-\[200\]/);
    expect(src).not.toMatch(/className="fixed inset-0 z-50 /);
  });

  it('открытие вешает класс на body, закрытие снимает — SOS остаётся в дереве', () => {
    function Host() {
      const [open, setOpen] = React.useState(false);
      return (
        <>
          <PlaceSOS />
          {open ? (
            <PhotoLightbox images={PHOTOS} alt="Тест" startIdx={0} onClose={() => setOpen(false)} />
          ) : (
            <button type="button" onClick={() => setOpen(true)}>открыть</button>
          )}
        </>
      );
    }
    render(<Host />);
    expect(document.querySelector('[data-place-sos]')).toBeTruthy();
    expect(document.body.classList.contains(PHOTO_LIGHTBOX_OPEN_CLASS)).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'открыть' }));
    expect(document.body.classList.contains(PHOTO_LIGHTBOX_OPEN_CLASS)).toBe(true);
    expect(document.querySelector('[data-place-sos]')).toBeTruthy();
    const close = screen.getByRole('button', { name: 'Закрыть' });
    expect(close).toBeTruthy();
    fireEvent.click(close);
    expect(document.body.classList.contains(PHOTO_LIGHTBOX_OPEN_CLASS)).toBe(false);
    expect(document.querySelector('[data-place-sos]')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'МЧС, пожарные и спасатели, номер 101' })).toBeTruthy();
  });

  it('крестик в диалоге есть сразу, без ожидания', () => {
    render(<PhotoLightbox images={PHOTOS} alt="Тест" startIdx={0} onClose={() => {}} />);
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Закрыть' })).toBeTruthy();
  });

  it('CSS скрывает SOS и плашку согласия, пока класс на body', () => {
    const css = read('app/globals.css');
    expect(css).toMatch(/body\.photo-lightbox-open \[data-place-sos\]/);
    expect(css).toMatch(/body\.photo-lightbox-open \[data-consent-banner\]/);
    expect(css).toMatch(/display:\s*none\s*!important/);
    expect(read('components/places/PlaceSOS.tsx')).toMatch(/data-place-sos/);
    expect(read('components/legal/ThirdPartyScripts.tsx')).toMatch(/data-consent-banner/);
  });

  it('герой открывает галерею — класс есть; закрыли — класса нет, SOS на месте', () => {
    render(
      <>
        <PlaceHero
          placeId="p"
          name="Скалы Три Брата"
          locationType="rock"
          lat={52.894}
          lng={158.688}
          photoUrl={PHOTOS[0]}
          photoCount={2}
          images={PHOTOS}
        />
        <PlaceSOS />
      </>,
    );
    expect(document.body.classList.contains(PHOTO_LIGHTBOX_OPEN_CLASS)).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Открыть фото 1 из 2 на весь экран' }));
    expect(document.body.classList.contains(PHOTO_LIGHTBOX_OPEN_CLASS)).toBe(true);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Закрыть' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.classList.contains(PHOTO_LIGHTBOX_OPEN_CLASS)).toBe(false);
    expect(document.querySelector('[data-place-sos]')).toBeTruthy();
  });

  it('без стекла и blur', () => {
    for (const f of [
      'components/shared/PhotoLightbox.tsx',
      'components/places/PlaceHero.tsx',
      'components/places/PlaceSOS.tsx',
    ]) {
      expect(read(f), f).not.toMatch(/backdrop-blur|backdrop-filter/);
    }
  });
});

describe('кнопка маршрута в одну строку', () => {
  it('не переносит текст: nowrap, на узком экране «Маршрут», доступное имя прежнее', () => {
    render(<PlaceActionBar lat={52.8} lng={158.6} placeId="p" name="Скалы Три Брата" trailHref="/planning?mode=trail" />);
    const btn = screen.getByRole('button', { name: 'Проложить путь' });
    expect(btn.className).toMatch(/whitespace-nowrap/);
    expect(btn.className).toMatch(/flex-nowrap/);
    expect(btn.textContent).toMatch(/Маршрут/);
    expect(btn.getAttribute('aria-label')).toBe('Проложить путь');
  });
});
