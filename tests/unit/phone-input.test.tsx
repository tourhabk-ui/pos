/**
 * Телефон в гостевых формах (01.01.2027): ошибка видна на выходе из поля, а
 * сервер жилья и проката не принимает номер, по которому некуда звонить.
 */
import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ submit: vi.fn(), query: vi.fn() }));
vi.mock('@/lib/leads/lead-session', () => ({ requireLeadSession: async () => ({ userId: 'u1' }) }));
vi.mock('@/lib/auth/middleware', () => ({ requireAuth: async () => ({ userId: 'u1', role: 'tourist' }) }));
vi.mock('@/lib/stay/stay-request-service', async (orig) => ({ ...(await orig<object>()), submitStayRequest: mocks.submit }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: mocks.query, connect: mocks.query } }));

import SelectionClient from '@/app/p/[code]/_SelectionClient';
import { SeatRequestForm } from '@/components/planner/SeatRequestForm';
import { StayRequestForm } from '@/components/stay/StayRequestForm';
import { PhoneInput } from '@/components/shared/PhoneInput';
import { LEAD_PHONE_INVALID } from '@/lib/leads/lead-phone';
import { POST as stayPost } from '@/app/api/accommodations/[id]/request/route';
import { POST as gearPost } from '@/app/api/gear/rentals/route';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

function Form() {
  const [v, setV] = useState('');
  return <><label htmlFor="p">Телефон</label><PhoneInput id="p" value={v} onChange={(e) => setV(e.target.value)} /></>;
}
const hint = () => document.getElementById(screen.getByLabelText('Телефон').getAttribute('aria-describedby')!)!.textContent;

describe('поле телефона', () => {
  it('пока человек пишет — молчит; вышел с неполным — сказано; дописал — ошибка ушла', () => {
    render(<Form />);
    const field = screen.getByLabelText('Телефон');
    expect(field.getAttribute('type')).toBe('tel');
    fireEvent.change(field, { target: { value: '+7 900 123' } });
    expect(hint()).toBe('Номер другой страны начните с «+»');
    fireEvent.blur(field);
    expect(hint()).toBe('Номер неполный или с ошибкой');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(field, { target: { value: '+7 900 123 45 67' } });
    expect(hint()).toBe('Номер другой страны начните с «+»');
    expect(field.getAttribute('aria-invalid')).toBeNull();
  });

  it('пустое поле ошибкой не называется, номер другой страны принимается', () => {
    render(<Form />);
    const field = screen.getByLabelText('Телефон');
    fireEvent.blur(field);
    expect(hint()).toBe('Номер другой страны начните с «+»');
    fireEvent.change(field, { target: { value: '+49 151 23456789' } });
    expect(hint()).toBe('Номер другой страны начните с «+»');
  });
});

/** Поле назвало номер негодным — форма его и не отправляет (ревью #5077). */
describe('отправка не спорит с полем', () => {
  const DAY = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
  const NEXT = new Date(Date.now() + 43 * 86_400_000).toISOString().slice(0, 10);
  const TOUR = { item_id: 'i1', tour_id: 51, position: 0, note: null, title: 'Тур 51', base_price: 5000, activity_type: 'trekking',
    duration_hours: 8, duration_days: null, difficulty: 'easy', description: null, photo_url: null, hazards: null, mchs_registration_required: false };
  const DOOR = /seat-requests|bookings\/(create|form-token)|accommodations\/[^/]+\/request/;
  const q = (sel: string) => document.querySelector(sel) as HTMLInputElement;
  const type = (sel: string, value: string) => fireEvent.change(q(sel), { target: { value } });
  const sent = vi.fn();
  beforeEach(() => {
    sent.mockClear();
    sessionStorage.clear();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (DOOR.test(String(url))) { sent(String(url)); return new Response(JSON.stringify({ error: 'нет' }), { status: 400 }); }
      if (String(url) === '/api/p/c1') {
        return new Response(JSON.stringify({ id: 's', title: 'Подборка', client_name: null, operator_name: 'О', expires_at: null, tours: [TOUR] }));
      }
      return new Response(JSON.stringify({ success: true, data: {} }));
    }));
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  async function refusedThenSent(tel: string) {
    type(tel, '8 900 123 45 67 Иван');
    fireEvent.submit(q('form'));
    expect((await screen.findByRole('alert')).textContent).toContain(LEAD_PHONE_INVALID);
    expect(sent).not.toHaveBeenCalled();
    type(tel, '8 900 123 45 67');
    fireEvent.submit(q('form'));
    await waitFor(() => expect(sent).toHaveBeenCalled());
  }

  it('запрос мест', async () => {
    render(<SeatRequestForm tour={{ id: '5', title: 'Т' }} defaultDate={DAY} defaultParticipants={1} onClose={() => undefined} />);
    fireEvent.click(q('input[type="checkbox"]'));
    await refusedThenSent('input[type="tel"]');
  });

  it('жильё: и номер с лишними пробелами поле не обрезает', async () => {
    render(<StayRequestForm accommodationId="a1" phoneLabel={null} ownerOnMax={false} />);
    expect(q('input[name="phone"]').maxLength).toBe(30);
    type('input[name="check_in"]', DAY);
    type('input[name="check_out"]', NEXT);
    type('input[name="name"]', 'Анна');
    fireEvent.click(q('#stay-request-consent'));
    await refusedThenSent('input[name="phone"]');
  });

  it('подборка оператора', async () => {
    render(<SelectionClient code="c1" />);
    fireEvent.click(await screen.findByText('Тур 51'));
    fireEvent.click(await screen.findByRole('button', { name: /Записаться на тур/ }));
    type('#selection-name', 'Анна');
    type('#selection-email', 'a@b.test');
    type('#selection-date', DAY);
    fireEvent.click(q('form input[type="checkbox"]'));
    await refusedThenSent('#selection-phone');
  });
});

describe('сервер', () => {
  const ID = '0b1e5f5e-1111-4111-8111-000000000000';
  const post = (body: unknown) => new NextRequest('https://t.test/x', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  const stay = (phone: string) => stayPost(post({ check_in: '2030-07-10', check_out: '2030-07-12', guests: 2, name: 'Иван', phone, pd_consent: true }), { params: Promise.resolve({ id: ID }) });

  it('жильё: лишняя цифра — отказ словами, заявки нет; верный номер уходит в одном виде', async () => {
    const bad = await stay('8 900 123 45 678');
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: LEAD_PHONE_INVALID, field: 'phone' });
    expect(mocks.submit).not.toHaveBeenCalled();
    mocks.submit.mockResolvedValue({ status: 'not_found' });
    await stay('8 900 123-45-67');
    expect(mocks.submit.mock.calls[0]?.[0]).toMatchObject({ guestPhone: '+79001234567' });
  });

  it('прокат снаряжения: «12345» — отказ словами, базы не коснулись', async () => {
    const res = await gearPost(post({
      gearId: ID, customer: { name: 'Иван', email: 'a@b.test', phone: '12345' },
      rental: { startDate: '2030-07-10', endDate: '2030-07-12', quantity: 1 }, pd_consent: true,
    }));
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain(LEAD_PHONE_INVALID);
    expect(mocks.query).not.toHaveBeenCalled();
  });
});
