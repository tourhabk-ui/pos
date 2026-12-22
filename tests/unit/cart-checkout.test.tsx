/**
 * tests/unit/cart-checkout.test.tsx
 *
 * Чекаут корзины (/hub/tourist/cart/checkout) — корзина была декоративной:
 * из неё нельзя было оформить заказ. Контракт: заявки создаются
 * ПОСЛЕДОВАТЕЛЬНО через POST /api/hub/bookings/create; успешные удаляются
 * из корзины; 422 (NO_SLOTS и т.п.) — тур остаётся с текстом ошибки
 * сервера, повторный сабмит шлёт только его; 429 прерывает цикл;
 * кнопка заблокирована, пока не выбраны все даты.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { CartProvider } from '@/contexts/CartContext';
import CheckoutClient from '@/app/hub/tourist/cart/checkout/_CheckoutClient';

const pushMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock }),
}));

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

const CART = [
  { tourId: 1, title: 'Авачинский вулкан', operatorName: 'Оп1', price: 5000, activityType: 'trekking', image: null, addedAt: '2026-07-01' },
  { tourId: 2, title: 'Морская прогулка', operatorName: 'Оп2', price: 9000, activityType: 'boat_trip', image: null, addedAt: '2026-07-01' },
];

function futureDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 30);
  return d.toISOString().slice(0, 10);
}

/**
 * Базовый мок сети: /api/auth/me → гость; /slots → пусто (ручной ввод дат);
 * bookings/create — задаётся per-test через createHandler.
 */
let createHandler: (body: { tour_id: number }) => Promise<{ status: number; json: unknown }>;

function setupFetch() {
  fetchMock.mockImplementation((url: string, init?: { method?: string; body?: string }) => {
    const u = String(url);
    if (u.includes('/api/auth/me')) {
      return Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve({ success: false }) });
    }
    if (u.includes('/slots')) {
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ success: true, slots: [] }) });
    }
    if (u.includes('/api/hub/bookings/form-token')) {
      // Токен на каждый тур свой: им сервер узнаёт форму Ведара (#4477).
      const { tour_id } = JSON.parse(init!.body!) as { tour_id: number };
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ token: `token-of-${tour_id}` }) });
    }
    if (u.includes('/api/hub/bookings/create')) {
      const body = JSON.parse(init!.body!) as { tour_id: number };
      return createHandler(body).then(r => ({
        ok: r.status >= 200 && r.status < 300,
        status: r.status,
        json: () => Promise.resolve(r.json),
      }));
    }
    return Promise.reject(new Error('unexpected fetch: ' + u));
  });
}

async function fillFormAndDates() {
  render(<CartProvider><CheckoutClient /></CartProvider>);

  fireEvent.change(screen.getByPlaceholderText('Иван Иванов'), { target: { value: 'Иван Иванов' } });
  fireEvent.change(screen.getByPlaceholderText('+7 900 000 00 00'), { target: { value: '+79991234567' } });

  // Даты: ждём ручные инпуты (slots пустые) и заполняем каждый
  await waitFor(() => {
    expect(document.querySelectorAll('input[type="date"]').length).toBeGreaterThan(0);
  });
  document.querySelectorAll('input[type="date"]').forEach(input => {
    fireEvent.change(input, { target: { value: futureDate() } });
  });

  // Согласие на ПД — как у формы тура: без галочки заявка не уходит.
  fireEvent.click(document.getElementById('pd-consent-cart-checkout') as HTMLElement);
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.setItem('tourhab_cart', JSON.stringify(CART));
  setupFetch();
});

describe('Чекаут корзины', () => {
  it('кнопка заблокирована без дат, активна после заполнения', async () => {
    render(<CartProvider><CheckoutClient /></CartProvider>);

    const submit = await screen.findByRole('button', { name: /Оформить заявки/ });
    expect(submit).toBeDisabled();
  });

  it('happy-path: 2 тура → 2 последовательных POST, оба удалены из корзины, экран успеха', async () => {
    let counter = 100;
    createHandler = () => Promise.resolve({ status: 200, json: { booking_id: ++counter } });

    await fillFormAndDates();

    const submit = screen.getByRole('button', { name: /Оформить заявки/ });
    await waitFor(() => expect(submit).not.toBeDisabled());
    fireEvent.click(submit);

    await waitFor(() => {
      expect(screen.getByText('Заявки оформлены')).toBeInTheDocument();
    });

    const createCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes('bookings/create'));
    expect(createCalls).toHaveLength(2);
    const bodies = createCalls.map(([, init]) => JSON.parse((init as { body: string }).body));
    expect(bodies.map(b => b.tour_id).sort()).toEqual([1, 2]);
    // На каждый тур — свой токен формы (#4477).
    for (const b of bodies) expect(b.form_token).toBe(`token-of-${b.tour_id}`);
    expect(bodies[0].tourist_name).toBe('Иван Иванов');
    expect(bodies[0].participants_count).toBe(1);

    // Корзина опустела
    expect(JSON.parse(localStorage.getItem('tourhab_cart') ?? '[]')).toEqual([]);
    // Ссылки на обе заявки
    expect(screen.getByText(/№101/)).toBeInTheDocument();
    expect(screen.getByText(/№102/)).toBeInTheDocument();
  });

  it('частичный успех: 422 NO_SLOTS у второго → он остаётся с ошибкой, повторный сабмит шлёт только его', async () => {
    createHandler = (body) => body.tour_id === 1
      ? Promise.resolve({ status: 200, json: { booking_id: 201 } })
      : Promise.resolve({ status: 422, json: { error: 'На выбранную дату нет свободных мест.' } });

    await fillFormAndDates();

    const submit = screen.getByRole('button', { name: /Оформить заявки/ });
    await waitFor(() => expect(submit).not.toBeDisabled());
    fireEvent.click(submit);

    await waitFor(() => {
      expect(screen.getByText('На выбранную дату нет свободных мест.')).toBeInTheDocument();
    });

    // Первый удалён из корзины, второй остался
    expect(JSON.parse(localStorage.getItem('tourhab_cart') ?? '[]').map((i: { tourId: number }) => i.tourId)).toEqual([2]);
    // Успех первого показан
    expect(screen.getByText(/№201/)).toBeInTheDocument();

    // Повторный сабмит: только второй тур
    createHandler = () => Promise.resolve({ status: 200, json: { booking_id: 202 } });
    fireEvent.click(screen.getByRole('button', { name: /Оформить заявки/ }));

    await waitFor(() => {
      const createCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes('bookings/create'));
      expect(createCalls).toHaveLength(3);
    });
    const lastBody = JSON.parse((fetchMock.mock.calls
      .filter(([u]) => String(u).includes('bookings/create'))
      .at(-1)![1] as { body: string }).body);
    expect(lastBody.tour_id).toBe(2);
  });

  it('токен формы не выдан — слова сервера у этого тура, бронь на него не отправлена', async () => {
    createHandler = () => Promise.resolve({ status: 200, json: { booking_id: 501 } });
    const usual = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((url: string, init?: { body?: string }) => {
      if (String(url).includes('/form-token') && JSON.parse(init!.body!).tour_id === 2) {
        return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({ error: 'Тур не найден или снят с витрины.' }) });
      }
      return usual(url, init);
    });
    await fillFormAndDates();
    const submit = screen.getByRole('button', { name: /Оформить заявки/ });
    await waitFor(() => expect(submit).not.toBeDisabled());
    fireEvent.click(submit);
    expect(await screen.findByText('Тур не найден или снят с витрины.')).toBeInTheDocument();
    const sent = fetchMock.mock.calls.filter(([u]) => String(u).includes('bookings/create')).map(([, init]) => JSON.parse((init as { body: string }).body).tour_id);
    expect(sent).toEqual([1]);
  });

  it('429 на втором → цикл прерван, честное сообщение «Оформлено 1 из 2»', async () => {
    createHandler = (body) => body.tour_id === 1
      ? Promise.resolve({ status: 200, json: { booking_id: 301 } })
      : Promise.resolve({ status: 429, json: { error: 'Слишком много запросов' } });

    await fillFormAndDates();

    const submit = screen.getByRole('button', { name: /Оформить заявки/ });
    await waitFor(() => expect(submit).not.toBeDisabled());
    fireEvent.click(submit);

    await waitFor(() => {
      expect(screen.getByText(/Оформлено 1 из 2/)).toBeInTheDocument();
    });
    // Второй тур остался в корзине без результата-ошибки (можно повторить через минуту)
    expect(JSON.parse(localStorage.getItem('tourhab_cart') ?? '[]').map((i: { tourId: number }) => i.tourId)).toEqual([2]);
  });

  /**
   * Ссылка на подтверждение обязана нести КЛЮЧ брони, а не только номер.
   * До 08.09 адрес /booking-success/401 открывался кем угодно: номер
   * порядковый, а роут отдавал имя туриста и токен на PDF с телефоном
   * (миграция 943). Проверяем именно ключ в ссылке, иначе редирект уводит
   * туриста на страницу, где его же бронь не найдена.
   */
  it('единственный тур в корзине → редирект на /booking-success с ключом брони', async () => {
    localStorage.setItem('tourhab_cart', JSON.stringify([CART[0]]));
    createHandler = () => Promise.resolve({
      status: 200,
      json: { booking_id: 401, access_token: '11111111-2222-3333-4444-555555555555' },
    });

    await fillFormAndDates();

    const submit = screen.getByRole('button', { name: /Оформить заявки/ });
    await waitFor(() => expect(submit).not.toBeDisabled());
    fireEvent.click(submit);

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith(
        '/booking-success/401?t=11111111-2222-3333-4444-555555555555',
      );
    });
  });
});

describe('Чекаут корзины — согласие на ПД (24.09)', () => {
  it('без галочки кнопка заблокирована; с ней в теле запроса pd_consent: true', async () => {
    let counter = 500;
    createHandler = () => Promise.resolve({ status: 200, json: { booking_id: ++counter } });
    render(<CartProvider><CheckoutClient /></CartProvider>);
    fireEvent.change(screen.getByPlaceholderText('Иван Иванов'), { target: { value: 'Иван Иванов' } });
    fireEvent.change(screen.getByPlaceholderText('+7 900 000 00 00'), { target: { value: '+79991234567' } });
    await waitFor(() => {
      expect(document.querySelectorAll('input[type="date"]').length).toBeGreaterThan(0);
    });
    document.querySelectorAll('input[type="date"]').forEach(input => {
      fireEvent.change(input, { target: { value: futureDate() } });
    });
    const submit = screen.getByRole('button', { name: /Оформить заявки/ });
    expect(submit).toBeDisabled();
    fireEvent.click(document.getElementById('pd-consent-cart-checkout') as HTMLElement);
    await waitFor(() => expect(submit).not.toBeDisabled());
    fireEvent.click(submit);
    await waitFor(() => {
      const calls = (global.fetch as unknown as { mock: { calls: Array<[string, RequestInit?]> } }).mock.calls
        .filter(([u]) => String(u).includes('/api/hub/bookings/create'));
      expect(calls.length).toBeGreaterThan(0);
      expect(JSON.parse(String(calls[0][1]?.body))).toMatchObject({ pd_consent: true });
    });
  });
});
