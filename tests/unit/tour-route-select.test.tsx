/**
 * Маршрут тура в кабинете оператора (#4678): выбор в форме и метка в списке — рендером.
 * Что правка идёт через проверку, судит tests/integration/tour-moderation.pg.test.ts.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/hub/operator/tours',
  useParams: () => ({}),
}));

import TourRouteSelect from '@/components/operator/Tours/TourRouteSelect';
import ToursManagementClient from '@/app/hub/operator/tours/_ToursManagementClient';

const answer = (body: unknown, status = 200) => {
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
};
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('выбор маршрута в форме тура', () => {
  const ROUTES = { success: true, data: [{ id: 'b', title: 'Тропа Б' }, { id: 'a', title: 'Тропа А' }] };

  it('список по алфавиту; выбор и «Не указан» уходят наверх', async () => {
    answer(ROUTES);
    const onChange = vi.fn();
    render(<TourRouteSelect value="b" onChange={onChange} />);
    const select = screen.getByLabelText('Маршрут');
    await waitFor(() => expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['Не указан', 'Тропа А', 'Тропа Б']));
    fireEvent.change(select, { target: { value: 'a' } });
    expect(onChange).toHaveBeenLastCalledWith('a');
    fireEvent.change(select, { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('список не загрузился — сказано словами, выбранное на месте, повтор работает', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    answer({ success: false }, 500);
    render(<TourRouteSelect value="b" onChange={vi.fn()} />);
    const retry = await screen.findByRole('button', { name: 'Повторить' });
    expect(screen.getByLabelText('Маршрут')).toHaveValue('b');
    expect(screen.getByLabelText('Маршрут')).toBeDisabled();
    answer(ROUTES);
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getByLabelText('Маршрут')).toBeEnabled());
    expect(screen.getByLabelText('Маршрут')).toHaveDisplayValue('Тропа Б');
  });

  it('маршрут тура скрыли — это сказано, а не «Не указан»', async () => {
    answer(ROUTES);
    render(<TourRouteSelect value="net" onChange={vi.fn()} />);
    await waitFor(() => expect(screen.getByLabelText('Маршрут')).toHaveDisplayValue('Указан, но скрыт или удалён'));
  });

  it('пришли по метке из списка (#route) — форма прокручена к полю; без якоря — нет', () => {
    answer(ROUTES);
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(<TourRouteSelect value={null} onChange={vi.fn()} />);
    expect(scroll).not.toHaveBeenCalled();
    cleanup();
    window.location.hash = '#route';
    render(<TourRouteSelect value={null} onChange={vi.fn()} />);
    expect(scroll).toHaveBeenCalledTimes(1);
    window.location.hash = '';
  });
});

describe('список туров: у каких нет маршрута', () => {
  const tour = (id: string, extra: object) => ({
    id, title: `Тур ${id}`, is_active: true, is_published: true, on_storefront: true, activity_type: null,
    location_name: null, base_price: '5000', max_participants: 10, duration_hours: 8, difficulty: null, tour_image: null,
    photos: null, rating: null, review_count: 0, total_bookings: '0', total_revenue: '0',
    created_at: '2026-10-20T00:00:00Z', available_slots: null, next_available_date: null, ...extra,
  });

  it('число — по всем турам; метка только у тура без маршрута и ведёт к полю; поля нет — метки нет', async () => {
    answer({ success: true, no_route: 5, pagination: { total: 30 }, data: [tour('1', { route_id: null }), tour('2', { route_id: 'r' }), tour('3', {})] });
    render(<ToursManagementClient />);
    expect((await screen.findByTestId('tours-no-route')).textContent).toContain('Без маршрута: 5 из 30.');
    const links = screen.getAllByRole('link', { name: 'Указать маршрут' });
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/hub/operator/tours/1#route']);
  });

  it('у всех туров маршрут есть — строки нет', async () => {
    answer({ success: true, no_route: 0, pagination: { total: 1 }, data: [tour('2', { route_id: 'r' })] });
    render(<ToursManagementClient />);
    await screen.findByText('Тур 2');
    expect(screen.queryByTestId('tours-no-route')).toBeNull();
  });
});
