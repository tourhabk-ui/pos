// @vitest-environment jsdom
/**
 * Мелочи каталога /places (слово владельца 13.12 через Эскиза):
 *  - «· 1 тур» / «· 2 тура» / «· 5 туров» вместо «… к месту» (висячее «месту»
 *    на второй строке телефона); плитка подборок PlaceCard прежняя;
 *  - бейдж «Закрыто» на плитке — только по isOpen === false, непрозрачный,
 *    контрастный (--danger с --on-danger), без стекла и прозрачности;
 *  - мягкий fade правого края у ленты фильтров и чипов «Парки»:
 *    pointer-events-none, поверх прокрутки, aria-hidden.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';

vi.mock('@/components/routes/useAnchor', () => ({
  useAnchor: () => ({ anchor: { lat: 53.0195, lng: 158.6505 }, label: 'от Петропавловска', requestGeo: () => {} }),
}));

import PlaceCatalogCard from '@/components/routes/PlaceCatalogCard';
import ParksStrip from '@/components/routes/ParksStrip';
import ScrollFade from '@/components/routes/ScrollFade';
import { placeToursLine, placeToursShort } from '@/lib/places/place-tours-line';
import { placeClosure } from '@/lib/routes/closures';
import type { RouteItem } from '@/components/routes/RouteCard';

afterEach(cleanup);

const place = (over: Partial<RouteItem>): RouteItem => ({
  id: '11111111-1111-4111-8111-111111111111', kind: 'place', urlSlug: 'vulkan-gorelyj', category: 'vulkani',
  locationType: 'volcano', title: 'Вулкан Мутновский', description: '', lat: 52.45, lng: 158.2,
  difficulty: null, durationDays: null, hasRealImage: false, ...over,
});

describe('строка о турах на плитке: «1 тур» / «2 тура» / «5 туров»', () => {
  it('склонение: 1, 2–4, 5–20, 21, 22, 25, 111, 112', () => {
    const cases: Array<[number, string]> = [
      [1, '1 тур'], [2, '2 тура'], [3, '3 тура'], [4, '4 тура'], [5, '5 туров'], [11, '11 туров'], [12, '12 туров'],
      [14, '14 туров'], [20, '20 туров'], [21, '21 тур'], [22, '22 тура'], [25, '25 туров'], [111, '111 туров'], [112, '112 туров'],
    ];
    for (const [n, text] of cases) expect(placeToursShort(n), String(n)).toBe(text);
  });

  it('туров нет, ноль, не число, дробь — строки нет (и «туров нет» не утверждается)', () => {
    for (const n of [0, -1, 2.5, Number.NaN, null, undefined]) expect(placeToursShort(n as number | null | undefined)).toBeNull();
  });

  it('длинная строка подборок (PlaceCard) не тронута', () => {
    expect(placeToursLine(1)).toBe('1 тур к месту');
    expect(placeToursLine(5)).toBe('5 туров к месту');
  });

  it('плитка каталога: старый серый хвост «· 2 тура» убран, белая пилюля «от 12 000 ₽» (без «к месту»)', () => {
    const { container } = render(<PlaceCatalogCard route={place({ placeTours: 2, tourCount: 2, minTourPrice: 12000, imageUrl: '/p.jpg' })} />);
    const meta = container.querySelector('article p')!.textContent!;
    expect(meta).not.toMatch(/тур/);
    const badge = container.querySelector('[data-testid="place-card-tours-badge"]')!.textContent!;
    expect(badge).toBe('от 12 000 ₽');
    expect(badge).not.toContain('к месту');
  });

  it('туров нет — в строке только вид и расстояние', () => {
    const { container } = render(<PlaceCatalogCard route={place({ placeTours: 0 })} />);
    expect(container.querySelector('article p')!.textContent).not.toMatch(/тур/);
  });
});

describe('бейдж «Закрыто» по подтверждённому закрытию места (Эскиз, 13.12)', () => {
  const badge = (over: Partial<RouteItem>) =>
    render(<PlaceCatalogCard route={place(over)} />).container.querySelector('[data-testid="place-card-closed"]');

  it('Мутновский: placeClosure(vulkan-mutnovskij).closed === true — красный бейдж «Закрыто», хотя isOpen = true', () => {
    expect(placeClosure('vulkan-mutnovskij')?.closed).toBe(true);
    const b = badge({ urlSlug: 'vulkan-mutnovskij', isOpen: true });
    expect(b).not.toBeNull();
    expect(b!.textContent).toBe('Закрыто');
    expect(badge({ urlSlug: 'vulkan-mutnovskij', isOpen: null })).not.toBeNull();
  });

  it('Ключевская Сопка: запись есть, но это статус-совет без closed — бейджа «Закрыто» нет', () => {
    expect(placeClosure('vulkan-klyuchevskaya-sopka')).not.toBeNull();
    expect(placeClosure('vulkan-klyuchevskaya-sopka')?.closed).not.toBe(true);
    expect(badge({ urlSlug: 'vulkan-klyuchevskaya-sopka', title: 'Ключевская Сопка', isOpen: true })).toBeNull();
  });

  it('место без записи о закрытии и без urlSlug — бейджа нет', () => {
    expect(badge({ urlSlug: 'kurilskoe-ozero', isOpen: true })).toBeNull();
    expect(badge({ urlSlug: null, isOpen: true })).toBeNull();
  });
});

describe('бейдж «Закрыто» на плитке места', () => {
  const badge = (over: Partial<RouteItem>) =>
    render(<PlaceCatalogCard route={place(over)} />).container.querySelector('[data-testid="place-card-closed"]');

  it('isOpen === false — красный бейдж «Закрыто» на самой плитке', () => {
    const b = badge({ isOpen: false });
    expect(b).not.toBeNull();
    expect(b!.textContent).toBe('Закрыто');
  });

  it('isOpen true / null / не задан — бейджа нет: «никто не закрыл» не значит «проверено», а неизвестное не домысливается', () => {
    expect(badge({ isOpen: true })).toBeNull();
    expect(badge({ isOpen: null })).toBeNull();
    expect(badge({})).toBeNull();
  });

  it('региональные и общие предупреждения бейджа не дают: место с алертами, но без isOpen === false — без «Закрыто»', () => {
    expect(badge({ isOpen: true, hazards: ['seismic', 'ash'], volcanoStatus: 'orange' } as Partial<RouteItem>)).toBeNull();
  });

  it('бейдж непрозрачный и контрастный: сплошной --danger, текст --on-danger, без прозрачности и стекла', () => {
    const b = badge({ isOpen: false })!;
    expect(b.className).toContain('bg-[var(--danger)]');
    expect(b.className).toContain('text-[var(--on-danger)]');
    expect(b.className).not.toMatch(/backdrop|blur|opacity|bg-\S+\/\d/);
    expect(b.getAttribute('style') ?? '').not.toMatch(/color-mix|rgba|transparent|backdrop/);
  });

  it('контраст пары в обеих темах ≥ 4.5:1 (значения из globals.css)', () => {
    const css = readFileSync('app/globals.css', 'utf-8');
    const lum = (hex: string) => {
      const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const ratio = (a: string, b: string) => {
      const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
      return (x + 0.05) / (y + 0.05);
    };
    const pair = (block: string) => {
      const d = block.match(/--danger:\s*(#[0-9A-Fa-f]{6})/)![1];
      const o = block.match(/--on-danger:\s*(#[0-9A-Fa-f]{6})/)![1];
      return ratio(d, o);
    };
    // Тёмная тема — корневой блок, светлая — блок с #B91C1C.
    const dark = css.slice(css.indexOf('--danger: #F85149'), css.indexOf('--danger: #F85149') + 600);
    const light = css.slice(css.indexOf('--danger: #B91C1C'), css.indexOf('--danger: #B91C1C') + 120);
    expect(pair(dark)).toBeGreaterThanOrEqual(4.5);
    expect(pair(light)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('fade правого края у горизонтальных лент', () => {
  it('ScrollFade: градиент pointer-events-none, aria-hidden, поверх контейнера прокрутки справа', () => {
    const { container } = render(<ScrollFade className="overflow-x-auto" fadeFrom="var(--bg-card)"><span>x</span></ScrollFade>);
    const fade = container.querySelector('[data-testid="scroll-fade"]') as HTMLElement;
    expect(fade).not.toBeNull();
    expect(fade.className).toContain('pointer-events-none');
    expect(fade.className).toContain('absolute');
    expect(fade.className).toContain('right-0');
    expect(fade.getAttribute('aria-hidden')).toBe('true');
    expect(fade.style.background).toContain('linear-gradient');
    expect(fade.style.background).toContain('var(--bg-card)');
    // Фейд — соседний слой, а не обёртка: клики идут в сам контейнер прокрутки.
    expect(fade.parentElement!.firstElementChild!.className).toContain('overflow-x-auto');
  });

  it('когда всё помещается или лента дотянута до конца — затухание гаснет (в jsdom ширин нет)', () => {
    const { container } = render(<ScrollFade><span>x</span></ScrollFade>);
    const fade = container.querySelector('[data-testid="scroll-fade"]') as HTMLElement;
    expect(fade.getAttribute('data-visible')).toBe('0');
    expect(fade.className).toContain('opacity-0');
  });

  it('чипы «Парки» лежат под fade; ссылки на парки остаются ссылками', () => {
    const { container } = render(<ParksStrip initialParks={[
      { slug: 'nalychevo', displayName: 'Природный парк «Налычево»' },
      { slug: 'bystrinskij', displayName: 'Природный парк «Быстринский»' },
    ] as never} />);
    expect(container.querySelector('[data-testid="scroll-fade"]')).not.toBeNull();
    expect([...container.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/park/nalychevo', '/park/bystrinskij']);
    // Палец в перчатке: до 01.01 кнопка была 30 точек высотой.
    for (const link of container.querySelectorAll('a')) expect(link.className).toContain('min-h-[44px]');
  });
});
