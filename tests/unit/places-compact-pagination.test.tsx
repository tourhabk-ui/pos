// @vitest-environment jsdom
/**
 * Пагинация /places в одну строку (слово владельца 13.12 через Эскиза):
 * «‹ 1 2 3 … 17 ›» вместо четырёх рядов номеров.
 *
 * Судится и чистая функция окна (compactPageItems), и рендер:
 *  - строка не переносится (flex-nowrap), каждая цель касания ≥ 44×44 px;
 *  - на узком экране (< 480 px) видимых элементов не больше семи вместе со
 *    стрелками: 7 × 44 + зазоры помещаются в 328 px телефона 360;
 *  - «…» стоит ровно там, где пропущены страницы, и на узком экране тоже;
 *  - доступность: aria-label у ссылок, aria-current="page" у текущей;
 *  - номера и стрелки — настоящие ссылки (обход поисковика не потерян);
 *  - /routes остаётся с прежней пагинацией.
 */
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import CompactPagination from '@/components/routes/CompactPagination';
import { compactPageItems, type CompactPageItem } from '@/lib/seo/catalog-paging';

afterEach(cleanup);

/** Что видно на экране заданной ширины — строкой «1 2 3 … 17». */
function visible(items: CompactPageItem[], wide: boolean): string[] {
  const out: string[] = [];
  for (const it of items) {
    if (it.kind === 'page') {
      if (it.show === 'always' || wide) out.push(String(it.n));
    } else if ((it.show === 'wide') === wide) {
      out.push('…');
    }
  }
  return out;
}

describe('compactPageItems — окно номеров', () => {
  it('17 страниц, первая: «1 2 3 … 17» на любом экране', () => {
    const it = compactPageItems(1, 17);
    expect(visible(it, false)).toEqual(['1', '2', '3', '…', '17']);
    expect(visible(it, true)).toEqual(['1', '2', '3', '…', '17']);
  });

  it('середина: на телефоне «1 … k … N», на широком «1 … k-1 k k+1 … N»', () => {
    const it = compactPageItems(9, 17);
    expect(visible(it, false)).toEqual(['1', '…', '9', '…', '17']);
    expect(visible(it, true)).toEqual(['1', '…', '8', '9', '10', '…', '17']);
  });

  it('хвост: «1 … 15 16 17» с последней страницы', () => {
    const it = compactPageItems(17, 17);
    expect(visible(it, false)).toEqual(['1', '…', '15', '16', '17']);
    expect(visible(it, true)).toEqual(['1', '…', '15', '16', '17']);
  });

  it('пропуск в одну страницу закрыт номером, а не многоточием; на телефоне — многоточие на месте скрытых', () => {
    // Страница 4 из 17: на широком «1 2 3 4 5 … 17», на телефоне 2, 3 и 5
    // спрятаны — «1 … 4 … 17», пропущенное не выдаётся за соседнее.
    const it = compactPageItems(4, 17);
    expect(visible(it, true)).toEqual(['1', '2', '3', '4', '5', '…', '17']);
    expect(visible(it, false)).toEqual(['1', '…', '4', '…', '17']);
  });

  it('пять страниц и короче — все номера на любом экране; одна страница — пусто', () => {
    for (let pages = 2; pages <= 5; pages++) {
      const all = Array.from({ length: pages }, (_, i) => String(i + 1));
      for (let page = 1; page <= pages; page++) {
        expect(visible(compactPageItems(page, pages), false)).toEqual(all);
        expect(visible(compactPageItems(page, pages), true)).toEqual(all);
      }
    }
    expect(compactPageItems(1, 1)).toEqual([]);
    expect(compactPageItems(1, 0)).toEqual([]);
  });

  it('при любой странице любого каталога: на телефоне не больше пяти номеров и двух «…» (+ 2 стрелки = 7 элементов), первая и последняя на месте', () => {
    for (let pages = 2; pages <= 40; pages++) {
      for (let page = 1; page <= pages; page++) {
        const m = visible(compactPageItems(page, pages), false);
        const w = visible(compactPageItems(page, pages), true);
        const numbers = (v: string[]) => v.filter((x) => x !== '…').map(Number);
        expect(m.length + 2, `${page}/${pages}`).toBeLessThanOrEqual(7);
        for (const v of [m, w]) {
          expect(numbers(v)[0]).toBe(1);
          expect(numbers(v).at(-1)).toBe(pages);
          expect(numbers(v)).toContain(page);
          // Номера идут по возрастанию без повторов.
          const n = numbers(v);
          expect([...n].sort((a, b) => a - b)).toEqual(n);
          expect(new Set(n).size).toBe(n.length);
          // Многоточие не стоит рядом с многоточием и по краям.
          expect(v[0]).not.toBe('…');
          expect(v.at(-1)).not.toBe('…');
          expect(v.join(' ')).not.toContain('… …');
        }
        // Пропуск назван многоточием: между соседними видимыми номерами
        // разрыв > 1 ровно тогда, когда между ними стоит «…».
        for (const v of [m, w]) {
          for (let i = 0; i < v.length - 1; i++) {
            if (v[i] === '…' || v[i + 1] === '…') continue;
            expect(Number(v[i + 1]) - Number(v[i]), `${page}/${pages}: ${v.join(' ')}`).toBe(1);
          }
        }
      }
    }
  });
});

describe('CompactPagination — рендер', () => {
  const href = (p: number) => (p === 1 ? '/places' : `/places?page=${p}`);

  function mount(page: number, pages = 17, onPage: (p: number) => void = () => {}) {
    return render(<CompactPagination page={page} pages={pages} pageHref={href} onPage={onPage} />).container;
  }

  it('одна строка: flex-nowrap, без flex-wrap; стрелки «назад / вперёд» на концах', () => {
    const c = mount(1);
    const nav = c.querySelector('nav[aria-label="Страницы каталога"]')!;
    expect(nav.className).toContain('flex-nowrap');
    expect(nav.className).not.toContain('flex-wrap');
    const links = [...nav.querySelectorAll('a')].map((a) => a.getAttribute('aria-label'));
    expect(links).toEqual(['Страница 2', 'Страница 3', 'Страница 17', 'Следующая страница']);
    // На первой странице «назад» — не ссылка.
    expect(nav.querySelector('[aria-label="Предыдущая страница"]')).toBeNull();
  });

  it('каждая цель касания не меньше 44×44: min-h-[44px] min-w-[44px]', () => {
    const c = mount(9);
    const targets = [...c.querySelectorAll('nav a, nav [aria-current="page"]')];
    expect(targets.length).toBeGreaterThanOrEqual(7);
    for (const el of targets) {
      expect(el.className, el.textContent ?? '').toContain('min-h-[44px]');
      expect(el.className, el.textContent ?? '').toContain('min-w-[44px]');
    }
  });

  it('доступность: текущая — aria-current="page" и не ссылка; у ссылок есть aria-label; ссылки ведут на настоящие адреса', () => {
    const c = mount(9);
    const cur = c.querySelectorAll('[aria-current="page"]');
    expect(cur).toHaveLength(1);
    expect(cur[0].tagName).toBe('SPAN');
    expect(cur[0].textContent).toBe('9');
    for (const a of c.querySelectorAll('nav a')) {
      expect(a.getAttribute('aria-label')).toBeTruthy();
      expect(a.getAttribute('href')).toMatch(/^\/places(\?page=\d+)?$/);
    }
    expect(c.querySelector('a[aria-label="Страница 10"]')?.getAttribute('href')).toBe('/places?page=10');
    expect(c.querySelector('a[aria-label="Предыдущая страница"]')?.getAttribute('href')).toBe('/places?page=8');
    expect(c.querySelector('a[aria-label="Следующая страница"]')?.getAttribute('href')).toBe('/places?page=10');
  });

  it('клик по номеру отдаёт страницу клиенту и не уходит по адресу', () => {
    const got: number[] = [];
    const c = mount(1, 17, (p) => got.push(p));
    const ok = fireEvent.click(c.querySelector('a[aria-label="Страница 3"]')!);
    fireEvent.click(c.querySelector('a[aria-label="Следующая страница"]')!);
    expect(ok).toBe(false); // preventDefault
    expect(got).toEqual([3, 2]);
  });

  it('на телефоне видны ≤ 7 элементов: соседи текущей и «…» широкой строки скрыты классом hidden до 480 px', () => {
    const c = mount(9);
    const nav = c.querySelector('nav')!;
    const items = [...nav.children] as HTMLElement[];
    const mobileVisible = items.filter((el) => !/(^|\s)hidden(\s|$)/.test(el.className));
    expect(mobileVisible.length).toBeLessThanOrEqual(7);
    // Широкая строка показывает соседей: они hidden + min-[480px]:inline-flex.
    const neighbours = items.filter((el) => ['8', '10'].includes(el.textContent ?? ''));
    expect(neighbours).toHaveLength(2);
    for (const el of neighbours) expect(el.className).toMatch(/hidden[^]*min-\[480px\]:inline-flex/);
  });

  it('страница одна — ничего не рисуется', () => {
    expect(mount(1, 1).querySelector('nav')).toBeNull();
  });
});
