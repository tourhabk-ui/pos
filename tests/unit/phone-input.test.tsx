/**
 * Телефон в гостевых формах (01.01.2027): ошибка видна на выходе из поля, а
 * сервер жилья и проката не принимает номер, по которому некуда звонить.
 */
import React, { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ submit: vi.fn(), query: vi.fn() }));
vi.mock('@/lib/leads/lead-session', () => ({ requireLeadSession: async () => ({ userId: 'u1' }) }));
vi.mock('@/lib/auth/middleware', () => ({ requireAuth: async () => ({ userId: 'u1', role: 'tourist' }) }));
vi.mock('@/lib/stay/stay-request-service', async (orig) => ({ ...(await orig<object>()), submitStayRequest: mocks.submit }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: mocks.query, connect: mocks.query } }));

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
