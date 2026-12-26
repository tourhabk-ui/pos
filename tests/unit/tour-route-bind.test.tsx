/**
 * Привязка маршрута на странице тура (#4678).
 *
 * Список маршрутов не запрашивается, пока оператор сам его не откроет.
 * Отказ списка — словами, не «маршрутов нет». В правку уходит только route_id.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import { TourRouteBind } from '@/components/operator/TourRouteBind';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ROUTES = {
  success: true,
  data: [
    { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', title: 'Авачинский' },
    { id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', title: 'Голубые озёра' },
  ],
};

describe('привязка маршрута', () => {
  it('при открытии страницы список маршрутов не запрашивается', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<TourRouteBind tourId="41" routeId={null} />);
    expect(screen.getByRole('button', { name: 'Показать маршруты' })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('по кнопке показывает маршруты и пишет только route_id', async () => {
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      if (init?.method === 'PATCH') {
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      if (u.includes('/api/kamchatka-routes')) {
        return new Response(JSON.stringify(ROUTES), { status: 200 });
      }
      return new Response(JSON.stringify({ success: false }), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<TourRouteBind tourId="41" routeId={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Показать маршруты' }));
    expect(await screen.findByRole('option', { name: 'Авачинский' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Показать маршруты' })).toBeNull();

    fireEvent.change(screen.getByLabelText('Базовый маршрут'), {
      target: { value: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить маршрут' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/hub/operator/tours/41',
      expect.objectContaining({ method: 'PATCH' }),
    ));
    const patch = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH');
    expect(JSON.parse(String((patch?.[1] as RequestInit).body))).toEqual({
      route_id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    });
  });

  it('отказ списка не называется «маршрутов нет»', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: false, error: 'Ошибка загрузки маршрутов' }), { status: 500 })));
    render(<TourRouteBind tourId="41" routeId={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Показать маршруты' }));
    expect(await screen.findByText(/Не смогли загрузить список маршрутов/)).toBeTruthy();
    expect(screen.queryByText(/маршрутов нет/i)).toBeNull();
    expect(screen.getByRole('button', { name: 'Показать маршруты' })).toBeTruthy();
  });
});
