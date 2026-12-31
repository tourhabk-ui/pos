/**
 * Сторож: новая мобильная карточка места, PR 1 — снимок без названия поверх,
 * название/род/подпись автора под ним, полноэкранная галерея по нажатию.
 *
 * Держим поведением: нажатие на кадр открывает просмотрщик на нужном кадре;
 * счётчик, подпись автора, миниатюры; Esc и «назад» закрывают, крестик тоже;
 * кнопки доступны с клавиатуры; h1 один и остаётся названием места.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, act, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';

vi.mock('next/image', () => ({
  default: (p: { src: string; alt: string; onError?: () => void }) => React.createElement('img', { src: p.src, alt: p.alt, onError: p.onError }),
}));
vi.mock('next/link', () => ({
  default: (p: { href: string; children: React.ReactNode; className?: string }) =>
    React.createElement('a', { href: p.href, className: p.className }, p.children),
}));

import PlaceHero from '@/components/places/PlaceHero';
import { PhotoLightbox } from '@/components/shared/PhotoLightbox';
import PhotoCredit, { creditLine } from '@/components/places/PhotoCredit';

const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf-8');
const PHOTOS = ['/api/images/s3/photos/a.jpg', '/api/images/s3/photos/b.jpg', '/api/images/s3/photos/c.jpg'];
const BASE = {
  placeId: 'tri-brata',
  name: 'Скалы Три Брата',
  locationType: 'rock',
  lat: 52.894,
  lng: 158.688,
  photoUrl: null,
  photoCount: 3,
  images: PHOTOS,
};
const CREDITS: Record<string, string> = { [PHOTOS[0]!]: 'владелец платформы', [PHOTOS[1]!]: 'Илья Оноприйчук' };
const captionFor = (src: string) => (CREDITS[src] ? `Фото: ${CREDITS[src]}` : null);

// Размонтирование просмотрщика снимает свою запись истории асинхронно (back()):
// ждём, чтобы следующий тест не увидел чужую запись.
afterEach(async () => {
  cleanup();
  await new Promise((r) => setTimeout(r, 30));
});

describe('герой места: название под снимком', () => {
  it('h1 один, это название места; снимок и название — разные блоки', () => {
    const { container } = render(<PlaceHero {...BASE} />);
    const h1s = container.querySelectorAll('h1');
    expect(h1s).toHaveLength(1);
    expect(h1s[0]!.textContent).toBe('Скалы Три Брата');
    // Название не внутри блока со снимком (на телефоне — под ним).
    const photoBlock = container.querySelector('[data-hero-photo]')!.closest('div.overflow-hidden') as HTMLElement;
    expect(photoBlock.contains(h1s[0]!)).toBe(false);
  });

  it('heading (ООПТ, посадочная) остаётся текстом h1', () => {
    const { container } = render(<PlaceHero {...BASE} heading="Авачинская бухта" />);
    expect(container.querySelector('h1')!.textContent).toBe('Авачинская бухта');
  });

  it('на телефоне нет затемнения под текст на снимке, только на широком экране', () => {
    const { container } = render(<PlaceHero {...BASE} />);
    const bottomShade = [...container.querySelectorAll('div')].find((d) => d.className.includes('h-2/3'))!;
    expect(bottomShade.className).toMatch(/\bhidden\b/);
    expect(bottomShade.className).toMatch(/lg:block/);
  });

  it('название — цвет токена на телефоне, белый поверх фото только от lg; без стекла', () => {
    const { container } = render(<PlaceHero {...BASE} />);
    const cls = container.querySelector('h1')!.className;
    expect(cls).toContain('text-[var(--text-primary)]');
    expect(cls).toContain('lg:text-white');
    const html = container.innerHTML;
    expect(html).not.toMatch(/backdrop-blur|backdrop-filter/);
  });

  it('подпись автора стоит под снимком, в строке с родом места, и скрыта от lg', () => {
    const { container } = render(<PlaceHero {...BASE} credit={<PhotoCredit author="владелец платформы" license={null} licenseUrl={null} sourceUrl={null} />} />);
    const h1 = container.querySelector('h1')!;
    const credit = within(container).getByText(/владелец платформы/).closest('div.lg\\:hidden') as HTMLElement;
    expect(credit).toBeTruthy();
    expect(credit.textContent).toContain('Фото:');
    // подпись раньше названия в порядке разметки: род + автор, потом h1
    expect(credit.compareDocumentPosition(h1) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('герой места: полноэкранная галерея', () => {
  it('нажатие на кадр открывает просмотрщик на этом кадре, с названием и подписью автора', () => {
    render(<PlaceHero {...BASE} captionFor={captionFor} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Открыть фото 2 из 3 на весь экран' }));
    const dialog = screen.getByRole('dialog', { name: 'Скалы Три Брата: фото 2 из 3' });
    expect(within(dialog).getByText('2 / 3')).toBeTruthy();
    expect(dialog.textContent).toContain('Фото: Илья Оноприйчук');
    expect(dialog.textContent).toContain('Скалы Три Брата');
  });

  it('подпись меняется со снимком; у кадра без автора — только название, чужого автора не приписываем', () => {
    render(<PlaceHero {...BASE} captionFor={captionFor} />);
    fireEvent.click(screen.getByRole('button', { name: 'Открыть фото 1 из 3 на весь экран' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Фото: владелец платформы');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Далее' }));
    expect(dialog.textContent).toContain('Фото: Илья Оноприйчук');
    expect(dialog.textContent).not.toContain('владелец платформы');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Далее' }));
    expect(dialog.textContent).not.toContain('Фото:');
  });

  it('миниатюры: по числу снимков, нажатие листает, текущая помечена', () => {
    render(<PlaceHero {...BASE} captionFor={captionFor} />);
    fireEvent.click(screen.getByRole('button', { name: 'Открыть фото 1 из 3 на весь экран' }));
    const dialog = screen.getByRole('dialog');
    const group = within(dialog).getByRole('group', { name: 'Миниатюры' });
    const thumbs = within(group).getAllByRole('button');
    expect(thumbs).toHaveLength(3);
    expect(thumbs[0]!.getAttribute('aria-current')).toBe('true');
    fireEvent.click(thumbs[2]!);
    expect(screen.getByRole('dialog', { name: 'Скалы Три Брата: фото 3 из 3' })).toBeTruthy();
    expect(within(group).getAllByRole('button')[2]!.getAttribute('aria-current')).toBe('true');
  });

  it('свайп листает', () => {
    render(<PlaceHero {...BASE} />);
    fireEvent.click(screen.getByRole('button', { name: 'Открыть фото 1 из 3 на весь экран' }));
    const stage = screen.getByAltText('Скалы Три Брата — фото 1').parentElement!;
    fireEvent.touchStart(stage, { touches: [{ clientX: 300 }] });
    fireEvent.touchEnd(stage, { changedTouches: [{ clientX: 100 }] });
    expect(screen.getByRole('dialog', { name: 'Скалы Три Брата: фото 2 из 3' })).toBeTruthy();
  });

  it('герой включает «назад»: пока открыта галерея, в истории стоит запись, «назад» закрывает', async () => {
    render(<PlaceHero {...BASE} />);
    fireEvent.click(screen.getByRole('button', { name: 'Открыть фото 1 из 3 на весь экран' }));
    await waitFor(() => expect(window.history.state?.photoLightbox).toBe(true));
    act(() => { window.history.back(); });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Esc и ✕ закрывают', () => {
    render(<PlaceHero {...BASE} />);
    fireEvent.click(screen.getByRole('button', { name: 'Открыть фото 1 из 3 на весь экран' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Открыть фото 1 из 3 на весь экран' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Закрыть' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('стрелки с клавиатуры листают', () => {
    render(<PlaceHero {...BASE} />);
    fireEvent.click(screen.getByRole('button', { name: 'Открыть фото 1 из 3 на весь экран' }));
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByRole('dialog', { name: 'Скалы Три Брата: фото 2 из 3' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByRole('dialog', { name: 'Скалы Три Брата: фото 1 из 3' })).toBeTruthy();
  });

  it('открывалка — настоящая кнопка (доступна с клавиатуры), счётчик в углу тоже открывает', () => {
    render(<PlaceHero {...BASE} />);
    const opener = screen.getByRole('button', { name: 'Открыть фото 1 из 3 на весь экран' });
    expect(opener.tagName).toBe('BUTTON');
    expect((opener as HTMLButtonElement).tabIndex).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Все фото: 1 из 3' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('один снимок: открывается, без счётчика и миниатюр', () => {
    render(<PlaceHero {...BASE} images={undefined} photoUrl={PHOTOS[0]} photoCount={1} captionFor={captionFor} />);
    fireEvent.click(screen.getByRole('button', { name: 'Открыть фото на весь экран' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByText(/\/ 1/)).toBeNull();
    expect(within(dialog).queryByRole('group', { name: 'Миниатюры' })).toBeNull();
    expect(dialog.textContent).toContain('Фото: владелец платформы');
  });

  it('нет снимков — заглушка и никакой кнопки открытия', () => {
    render(<PlaceHero {...BASE} images={undefined} photoCount={0} />);
    expect(screen.queryByRole('button', { name: /на весь экран/ })).toBeNull();
  });
});

describe('просмотрщик: кнопка «назад»', () => {
  it('запись истории ставится на время просмотра; «назад» закрывает, а страница остаётся', async () => {
    const onClose = vi.fn();
    expect(window.history.state?.photoLightbox).toBeFalsy();
    render(<PhotoLightbox images={PHOTOS} alt="Тест" startIdx={0} onClose={onClose} closeOnBack />);
    await waitFor(() => expect(window.history.state?.photoLightbox).toBe(true));
    act(() => { window.history.back(); });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('закрыли крестиком — запись истории снята, «назад» не стоит на месте', async () => {
    function Host() {
      const [open, setOpen] = React.useState(true);
      return open ? <PhotoLightbox images={PHOTOS} alt="Тест" startIdx={0} onClose={() => setOpen(false)} closeOnBack /> : <p>закрыто</p>;
    }
    render(<Host />);
    await waitFor(() => expect(window.history.state?.photoLightbox).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
    await waitFor(() => expect(window.history.state?.photoLightbox).toBeFalsy());
    expect(screen.getByText('закрыто')).toBeTruthy();
  });

  it('без closeOnBack история не трогается (остальные галереи как были)', async () => {
    const before = window.history.length;
    render(<PhotoLightbox images={PHOTOS} alt="Тест" startIdx={0} onClose={() => {}} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(window.history.length).toBe(before);
  });
});

describe('подпись автора', () => {
  it('creditLine: автор и лицензия одной строкой; нет обоих — null', () => {
    expect(creditLine({ author: 'Илья Оноприйчук', license: 'CC BY-SA 4.0', licenseUrl: null, sourceUrl: null })).toBe('Фото: Илья Оноприйчук · CC BY-SA 4.0');
    expect(creditLine({ author: 'владелец платформы', license: null, licenseUrl: null, sourceUrl: null })).toBe('Фото: владелец платформы');
    expect(creditLine({ author: null, license: 'CC0', licenseUrl: null, sourceUrl: null })).toBe('Фото: CC0');
    expect(creditLine({ author: null, license: null, licenseUrl: null, sourceUrl: null })).toBeNull();
    expect(creditLine(null)).toBeNull();
  });
});

describe('сторож границ PR 1', () => {
  it('карточка передаёт подпись герою и не рисует вторую', () => {
    const page = read('app/places/[id]/_PlaceDetailClient.tsx');
    expect(page).toContain('credit={heroCredit ? <PhotoCredit {...heroCredit} /> : null}');
    expect(page).toContain('captionFor={');
    // Карточка v2: подпись одна — на снимке компактного героя; второй копии
    // (прежняя «hidden lg:block» под героем) нет, в HTML «Фото:» не двоится.
    expect((page.match(/<PhotoCredit \{\.\.\.heroCredit\}/g) ?? []).length).toBe(1);
    expect(page).not.toMatch(/hidden[^"]*lg:block[^"]*"[\s\S]{0,80}<PhotoCredit/);
  });

  it('герой и просмотрщик без backdrop-filter/blur и без «Сохранить офлайн»', () => {
    for (const f of ['components/places/PlaceHero.tsx', 'components/shared/PhotoLightbox.tsx']) {
      expect(read(f), f).not.toMatch(/backdrop-blur|backdrop-filter/);
    }
    expect(read('components/places/PlaceHero.tsx')).not.toMatch(/Сохранить офлайн/);
  });
});

describe('пустая обложка зовёт добавить снимок (31.12)', () => {
  const link = () => screen.queryByRole('link', { name: 'Был тут? Добавь фото' });
  it('снимка нет — ссылка на обложке раскрывает раздел с формой загрузки', () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const { container } = render(<>
      <PlaceHero {...BASE} compact images={[]} photoCount={0} />
      <details><div id="place-photo-upload" /></details>
    </>);
    expect(link()!.getAttribute('href')).toBe('#place-photo-upload');
    fireEvent.click(link()!);
    expect(container.querySelector('details')!.open).toBe(true);
    expect(scroll).toHaveBeenCalled();
  });

  // jsdom раскладки не знает: 31.12 ссылка на сайте была видна, но нажатие
  // забирала заглушка с z-10. Слой ссылки сравнивается со всеми слоями заглушки.
  it('ссылка лежит выше любого слоя заглушки', () => {
    const { container } = render(<PlaceHero {...BASE} compact images={[]} photoCount={0} />);
    const z = (el: Element) => Number(/(?:^|\s)z-\[?(\d+)/.exec(el.getAttribute('class') ?? '')?.[1] ?? 0);
    const layer = link()!.parentElement!;
    const placeholder = container.querySelector('.bg-gradient-to-br')!;
    expect(placeholder).not.toBeNull();
    const highest = Math.max(z(placeholder), ...[...placeholder.querySelectorAll('*')].map(z));
    expect(highest).toBeGreaterThan(0);
    expect(z(layer)).toBeGreaterThan(highest);
  });

  it('снимок есть — на обложке только он', () => {
    render(<PlaceHero {...BASE} compact />);
    expect(link()).toBeNull();
  });

  it('снимки есть, но не загрузились — просьбы нет, подпись автора свободна', () => {
    const { container } = render(<PlaceHero {...BASE} compact credit={<a href="/author">Автор</a>} />);
    // Отвалившийся кадр выбывает, и следующий рисуется заново — роняем, пока есть что.
    for (let i = 0; i < 10 && container.querySelector('[data-hero-photo] img'); i++) {
      container.querySelectorAll('[data-hero-photo] img').forEach((img) => fireEvent.error(img));
    }
    expect(container.querySelector('[data-hero-photo] img')).toBeNull();
    expect(link()).toBeNull();
    expect(screen.getByRole('link', { name: 'Автор' })).toBeTruthy();
  });
});
