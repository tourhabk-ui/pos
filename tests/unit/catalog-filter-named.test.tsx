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

  it('без фильтра подпись прежняя, кнопки «Показать все» нет', async () => {
    await open('kind=place', 364, 54);
    expect(lead()).toContain('природных мест и достопримечательностей');
    expect(lead()).not.toContain('Включён фильтр');
    expect(screen.queryByRole('button', { name: /Показать все/ })).toBeNull();
  });
});
