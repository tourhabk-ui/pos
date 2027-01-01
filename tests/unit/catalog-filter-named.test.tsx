// @vitest-environment jsdom
/**
 * Включённый тип назван под заголовком (владелец 01.01, экран телефона: «а
 * почему мест всего 55 и туры для 9?»). Вкладка «Места» открылась ссылкой с
 * location_type=hot_spring, подпись говорила «55 природных мест и
 * достопримечательностей» — как будто это весь каталог, — а включённая кнопка
 * «Термальные» стояла за правым краем ленты.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react';

const nav = vi.hoisted(() => ({ qs: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.qs),
  usePathname: () => '/routes',
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/components/shared/Header', () => ({ default: () => null }));

import RoutesPageClient from '@/app/routes/_RoutesPageClient';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function open(qs: string, total: number, withToursCount: number) {
  nav.qs = qs;
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    success: true, data: [], meta: { total: 364, page: 1, pages: 16, withToursCount: 54 },
  }), { status: 200, headers: { 'content-type': 'application/json' } })));
  await act(async () => {
    render(<RoutesPageClient initialItems={[]} initialMeta={{ total, pages: 1, withToursCount }} initialError={false} initialKey="" />);
  });
}
const lead = () => screen.getByRole('heading', { level: 1 }).parentElement!.textContent!.replace(/\s+/g, ' ');

describe('каталог называет включённый тип', () => {
  it('места: вместо «природных мест» — имя фильтра; «Показать все места» его снимает', async () => {
    await open('kind=place&location_type=hot_spring', 55, 9);
    expect(lead()).toContain('Включён фильтр «Термальные»');
    expect(lead()).not.toContain('природных мест');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Показать все места' })); });
    await vi.waitFor(() => expect(lead()).toContain('364 природных мест и достопримечательностей · для 54 есть туры'));
    expect(screen.queryByRole('button', { name: 'Показать все места' })).toBeNull();
  });

  it('маршруты: занятие названо так же', async () => {
    await open('activity_type=thermal', 12, 3);
    expect(lead()).toContain('Включён фильтр «Термальные»');
    expect(screen.getByRole('button', { name: 'Показать все маршруты' })).toBeTruthy();
  });

  it('типа нет среди кнопок — фильтр всё равно назван, число не выдаётся за весь каталог', async () => {
    await open('kind=place&location_type=fumarole', 2, 0);
    expect(lead()).toContain('Включён фильтр «тип места»');
  });

  it('«С турами» вместе с типом: названы оба, «Показать все места» снимает оба', async () => {
    await open('kind=place&location_type=hot_spring&has_tours=1', 9, 9);
    expect(lead()).toContain('Включены фильтры «Термальные», «С турами»');
    expect(lead()).not.toContain('есть туры');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Показать все места' })); });
    // Запрос уходит с задержкой: ждём именно его, а не подпись.
    await vi.waitFor(() => {
      const urls = vi.mocked(fetch).mock.calls.map((c) => String(c[0]));
      expect(urls.at(-1)).not.toMatch(/has_tours|location_type/);
    });
    // Число приходит отдельным ответом: до него на месте числа стоит «…».
    await vi.waitFor(() => expect(lead()).toContain('364 природных мест'));
  });

  it('лента подкручена к включённой кнопке и после очистки поиска', async () => {
    const left = vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockReturnValue(400);
    await open('kind=place&location_type=hot_spring', 55, 9);
    const strip = () => screen.getByRole('button', { name: 'Термальные' }).closest('.overflow-x-auto')!;
    expect(strip().scrollLeft).toBe(400);
    const input = screen.getByPlaceholderText(/Поиск/);
    await act(async () => { fireEvent.change(input, { target: { value: 'налычево' } }); });
    expect(screen.queryByRole('button', { name: 'Термальные' })).toBeNull();
    await act(async () => { fireEvent.change(input, { target: { value: '' } }); });
    expect(strip().scrollLeft).toBe(400);
    left.mockRestore();
  });

  it('ответа ещё нет — «…», а не число прежнего набора', async () => {
    await open('kind=place&location_type=hot_spring', 55, 9);
    let answer: (r: Response) => void = () => {};
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((res) => { answer = res; })));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Показать все места' })); });
    expect(lead()).toContain('… природных мест');
    expect(lead()).not.toMatch(/55|есть туры/);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    await act(async () => { answer(new Response(JSON.stringify({ success: true, data: [], meta: { total: 364, page: 1, pages: 16, withToursCount: 54 } }))); });
    expect(lead()).toContain('364 природных мест и достопримечательностей · для 54 есть туры');
  });

  it('радиус в адресе сервер не считает: его итог не выдаётся за число рядом', async () => {
    nav.qs = 'kind=place&radius=50';
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    await act(async () => { render(<RoutesPageClient initialItems={[]} initialMeta={{ total: 364, pages: 16, withToursCount: 54 }} initialError={false} initialKey="" />); });
    expect(lead()).toContain('Включён фильтр');
    expect(lead()).toContain(': …');
    expect(lead()).not.toContain('364');
  });

  it('опоздавший ответ прежнего набора не затирает новый', async () => {
    await open('kind=place&location_type=hot_spring', 55, 9);
    const answers: Array<(r: Response) => void> = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((res) => { answers.push(res); })));
    const reply = (total: number, withToursCount: number) => new Response(JSON.stringify({ success: true, data: [], meta: { total, page: 1, pages: 1, withToursCount } }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Показать все места' })); });
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Термальные' })); });
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => { answers[1](reply(55, 9)); });
    expect(lead()).toContain('«Термальные»: 55 · для 9 есть туры');
    await act(async () => { answers[0](reply(364, 54)); });
    expect(lead()).toContain('«Термальные»: 55 · для 9 есть туры');
  });

  it('сбой называется у своего набора, у следующего — «…»', async () => {
    await open('kind=place&location_type=hot_spring', 55, 9);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Показать все места' })); });
    await vi.waitFor(() => expect(lead()).toContain('— природных мест'));
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Вулканы' })); });
    expect(lead()).toContain('«Вулканы»: …');
  });

  it('без фильтра подпись прежняя, кнопки «Показать все» нет', async () => {
    await open('kind=place', 364, 54);
    expect(lead()).toContain('природных мест и достопримечательностей');
    expect(lead()).not.toContain('Включён фильтр');
    expect(screen.queryByRole('button', { name: /Показать все/ })).toBeNull();
  });
});
