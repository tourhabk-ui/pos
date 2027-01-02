/**
 * Форма тура глазами гостя (30.12) — рендером: дата по желанию, почты нет,
 * вход не нужен, после отправки на месте формы — подтверждение контакта.
 * Вошедший видит прежнюю форму брони.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const auth = vi.hoisted(() => ({ value: undefined as unknown }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/contexts/AuthContext', () => ({ useOptionalAuth: () => auth.value, useAuth: () => auth.value }));

import BookingFormClient from '@/components/marketplace/BookingFormClient';
import { LeadLoginHint } from '@/components/leads/LeadLoginHint';
import { ReleaseLead } from '@/app/hub/admin/leads/_LeadsClient';

const CODE = `lv_${'a'.repeat(32)}`;
const OK = { success: true, created: true, data: {
  message: 'Заявка записана. Оператор получит её, когда вы подтвердите контакт.', page: 'https://vedarai.ru/zayavka#k',
  verify: { max_link: `https://max.ru/b?start=${CODE}`, telegram_link: `https://t.me/b?start=${CODE}`, code: CODE },
} };
const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
let answer: () => Response;

beforeEach(() => {
  auth.value = { user: null, isLoading: false };
  calls.length = 0;
  sessionStorage.clear();
  answer = () => new Response(JSON.stringify(OK), { status: 201 });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST' && /leads|bookings/.test(String(url))) {
      calls.push({ url: String(url), body: init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {} });
      return answer();
    }
    return new Response(JSON.stringify({ success: true, data: {}, slots: [] }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const submit = () => screen.getByRole('button', { name: /Оставить заявку/ });
function fill() {
  fireEvent.change(document.querySelector('#booking-name')!, { target: { value: 'Анна' } });
  fireEvent.change(document.querySelector('#booking-phone')!, { target: { value: '8 914 123-45-67' } });
  fireEvent.click(document.querySelector('#pd-consent-tour-booking')!);
}

describe('гость на карточке тура', () => {
  it('недописанный номер назван под полем сразу, а верный снимает замечание', () => {
    render(<BookingFormClient tourId={27} basePrice={13000} tourTitle="Мутновский" datesAbove />);
    const phone = document.querySelector<HTMLInputElement>('#booking-phone')!;
    const hint = document.querySelector('#booking-phone-hint')!;
    const type = (value: string) => fireEvent.change(phone, { target: { value } });
    type('+7 900 123 45 6');
    // Пока человек печатает, его не поправляют.
    expect(phone).not.toHaveAttribute('aria-invalid');
    fireEvent.blur(phone);
    expect(phone).toHaveAttribute('aria-invalid', 'true');
    expect(hint.textContent).toMatch(/неполный/);
    type('+7 900 123 45 67');
    expect(phone).not.toHaveAttribute('aria-invalid');
    expect(hint.textContent).toMatch(/другой страны/);
  });

  it('с недописанным номером заявка не уходит', async () => {
    render(<BookingFormClient tourId={27} basePrice={13000} tourTitle="Мутновский" datesAbove />);
    fill();
    fireEvent.change(document.querySelector('#booking-phone')!, { target: { value: '+7 900 123 45 6' } });
    fireEvent.submit(document.querySelector('form')!);
    expect(await screen.findByText(/Проверьте телефон/)).toBeInTheDocument();
    expect(calls).toHaveLength(0);
    // Правка другого поля замечание не снимает: номер всё ещё неверный.
    fireEvent.change(document.querySelector('#booking-name')!, { target: { value: 'Анна П.' } });
    expect(document.querySelector('#booking-phone-hint')!.textContent).toMatch(/неполный/);
  });

  it('без даты, почты и входа: заявка уходит, на месте формы — подтверждение контакта', async () => {
    render(<BookingFormClient tourId={27} basePrice={13000} tourTitle="Мутновский" datesAbove />);
    expect(document.querySelector('#booking-email')).toBeNull();
    expect(screen.getByText(/Дата заезда — можно не выбирать/)).toBeInTheDocument();
    expect(screen.getByText(/Входить не нужно/)).toBeInTheDocument();
    expect(submit()).toBeDisabled();
    fill();
    expect(submit()).toBeEnabled();
    fireEvent.submit(document.querySelector('form')!);
    expect(await screen.findByRole('heading', { name: 'Заявка записана' })).toBeInTheDocument();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/api/leads/tour-request');
    expect(calls[0]!.body).toMatchObject({ tour_id: 27, booking_date: null, participants_count: 1, tourist_name: 'Анна', tourist_phone: '+79141234567', pd_consent: true });
    expect(screen.getByRole('link', { name: /Подтвердить в MAX/ })).toHaveAttribute('href', OK.data.verify.max_link);
    expect(screen.getByRole('link', { name: 'Открыть страницу заявки' })).toHaveAttribute('href', OK.data.page);
    expect(document.querySelector('form')).toBeNull();
  });

  it('тур «спросить места»: гостю сразу короткая заявка — запрос мест требует входа', () => {
    render(<BookingFormClient tourId={27} basePrice={13000} tourTitle="Мутновский" askSeatsFirst />);
    expect(screen.queryByRole('button', { name: 'Спросить места у оператора' })).toBeNull();
    expect(submit()).toBeInTheDocument();
  });

  it('отказ о дате: слова сервера, форма с введённым на месте', async () => {
    answer = () => new Response(JSON.stringify({ success: false, error: 'На эту дату мест нет.', field: 'booking_date' }), { status: 422 });
    render(<BookingFormClient tourId={27} basePrice={13000} tourTitle="Мутновский" datesAbove />);
    fill();
    fireEvent.submit(document.querySelector('form')!);
    expect(await screen.findByRole('alert')).toHaveTextContent('На эту дату мест нет.');
    expect(screen.getByDisplayValue('Анна')).toBeInTheDocument();
  });

  it('сервер попросил войти — введённое сохранено во вкладке', async () => {
    answer = () => new Response('{}', { status: 401 });
    render(<BookingFormClient tourId={27} basePrice={13000} tourTitle="Мутновский" datesAbove />);
    fill();
    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() => expect(sessionStorage.length).toBe(1));
    expect(Object.values({ ...sessionStorage }).join()).toContain('Анна');
  });
});

it('вошедший видит бронь: дата и почта обязательны, подсказки о входе нет', () => {
  auth.value = { user: { id: 'u1' }, isLoading: false };
  render(<BookingFormClient tourId={27} basePrice={13000} tourTitle="Мутновский" datesAbove />);
  expect(document.querySelector('#booking-email')).toBeRequired();
  expect(screen.queryByText(/Входить не нужно/)).toBeNull();
  fill();
  expect(submit()).toBeDisabled();
});

it('подсказка: у двери со входом — вход, у открытой — подтверждение после отправки', () => {
  const { unmount } = render(<LeadLoginHint door="login" />);
  expect(screen.getByRole('link', { name: 'Войти' })).toBeInTheDocument();
  unmount();
  render(<LeadLoginHint />);
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.getByText(/подтвердите контакт/)).toBeInTheDocument();
});

it('администратор передаёт заявку сам; отказ сервера виден словами', async () => {
  const done = vi.fn();
  answer = () => new Response(JSON.stringify({ success: false, error: 'Передавать нечего' }), { status: 409 });
  render(<ReleaseLead leadId="l1" onReleased={done} />);
  fireEvent.click(screen.getByRole('button', { name: /передать заявку/ }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Передавать нечего');
  expect(done).not.toHaveBeenCalled();
  answer = () => new Response(JSON.stringify({ success: true }));
  fireEvent.click(screen.getByRole('button', { name: /передать заявку/ }));
  await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
  expect(calls[1]!.url).toBe('/api/admin/leads/l1/release');
});
