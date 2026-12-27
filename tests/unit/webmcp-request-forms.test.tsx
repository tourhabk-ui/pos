/**
 * Формы заявок для агента в браузере — остальные пять (слово владельца 27.12
 * «да»): жильё, прокат автомобиля, машина с водителем, снаряжение, подбор тура.
 * Форму тура держит webmcp-form-attrs.test.tsx; правило одно на все.
 *
 * Судится рендером, у каждой формы:
 *  - инструмент без `toolautosubmit`, и описание говорит, что отправляет человек;
 *  - среди параметров агента нет ни одной галочки: согласие и платный выбор
 *    (страховка) — за человеком;
 *  - вписанное агентом мимо React перечитывается и уходит в заявку, но только
 *    после галочки и нажатия человека.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';

vi.mock('next/image', () => ({ default: () => null }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/', useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import RequestClient from '@/app/request/_RequestClient';
import { GearBookingForm } from '@/components/gear/GearBookingForm';
import { RentalRequestForm } from '@/components/rental/RentalRequestForm';
import { StayRequestForm } from '@/components/stay/StayRequestForm';
import { CharterRequestForm } from '@/components/transfers/CharterRequestForm';

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const D1 = day(40);
const D2 = day(43);
const PHONE = '+79001234567';

interface Case {
  title: string;
  tool: string;
  element: React.ReactElement;
  door: RegExp;
  /** Что вписывает агент: `name` поля → значение. Это же — весь список параметров. */
  fill: Record<string, string>;
  /** Что обязано уйти на сервер. */
  body: Record<string, unknown>;
}

const CASES: Case[] = [
  {
    title: 'жильё', tool: 'vedar_stay_request', door: /\/api\/accommodations\/acc-1\/request/,
    element: <StayRequestForm accommodationId="acc-1" phoneLabel={null} ownerOnMax={false} />,
    fill: { check_in: D1, check_out: D2, guests: '3', name: 'Анна', phone: PHONE, comment: 'С ребёнком' },
    body: { check_in: D1, check_out: D2, guests: 3, name: 'Анна', phone: PHONE, comment: 'С ребёнком', pd_consent: true },
  },
  {
    title: 'прокат автомобиля', tool: 'vedar_car_rental_request', door: /\/api\/car-rental-requests/,
    element: (
      <RentalRequestForm companySlug="prokat" companyName="Прокат" offers={[
        { title: 'Нива', priceRubPerDay: 4000, priceIsFrom: false }, { title: 'Делика', priceRubPerDay: 9000, priceIsFrom: true },
      ]} />
    ),
    fill: { car: 'Делика', date_from: D1, date_to: D2, name: 'Анна', phone: PHONE, comment: 'Из аэропорта' },
    body: { car: 'Делика', date_from: D1, date_to: D2, name: 'Анна', phone: PHONE, comment: 'Из аэропорта', pd_consent: true },
  },
  {
    title: 'машина с водителем', tool: 'vedar_charter_request', door: /\/api\/charter-requests/,
    element: <CharterRequestForm carrierSlug="cars" carrierName="Перевозчик" destinations={['Мутновский', 'Горелый']} />,
    fill: { destination: 'Горелый', date: D1, date_to: D2, passengers: '4', name: 'Анна', phone: PHONE, comment: 'Багаж' },
    body: { destination: 'Горелый', date_from: D1, date_to: D2, passengers: 4, name: 'Анна', phone: PHONE, comment: 'Багаж', pd_consent: true },
  },
  {
    title: 'машина с водителем, направлений в прайсе нет', tool: 'vedar_charter_request', door: /\/api\/charter-requests/,
    element: <CharterRequestForm carrierSlug="cars" carrierName="Перевозчик" destinations={[]} />,
    fill: { destination: 'Из аэропорта в Паратунку', date: D1, date_to: D2, passengers: '2', name: 'Анна', phone: PHONE, comment: 'Багаж' },
    body: { destination: 'Из аэропорта в Паратунку', passengers: 2, pd_consent: true },
  },
  {
    title: 'снаряжение', tool: 'vedar_gear_request', door: /\/api\/gear\/rentals/,
    element: (
      <GearBookingForm onBookingComplete={vi.fn()} onCancel={vi.fn()} gear={{
        id: 'g-1', name: 'Палатка', category: 'tent', pricePerDay: 800, insurancePerDay: 100, availableQuantity: 3, condition: 'good',
      }} />
    ),
    fill: { name: 'Анна', email: 'anna@example.com', phone: PHONE, start_date: D1, end_date: D2, quantity: '2', comments: 'Нужен коврик' },
    body: {
      customer: { name: 'Анна', email: 'anna@example.com', phone: PHONE },
      rental: { startDate: D1, endDate: D2, quantity: 2, insurance: false }, comments: 'Нужен коврик', pd_consent: true,
    },
  },
  {
    title: 'подбор тура', tool: 'vedar_tour_selection_request', door: /\/api\/leads/,
    element: <RequestClient />,
    fill: { name: 'Анна', phone: PHONE, comment: 'Вулканы, июль, двое' },
    body: { name: 'Анна', phone: PHONE, comment: 'Вулканы, июль, двое', pd_consent: true },
  },
];

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const fetchMock = vi.fn();
const listeners = new Set<(e: Event) => void>();

/** Значение легло в поле мимо React — так, как его мог бы вписать браузер. */
function setDomValue(el: Field, value: string) {
  const proto = Object.getPrototypeOf(el) as object;
  // У управляемого поля React ставит свой `value` на сам элемент; берём родной сеттер.
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
}
const formOf = (c: HTMLElement) => c.querySelector('form') as HTMLFormElement;
const field = (f: HTMLFormElement, name: string) => f.elements.namedItem(name) as Field;
const fire = () => act(() => { for (const l of listeners) l(new Event('toolactivated')); });
const sent = (door: RegExp) => fetchMock.mock.calls.filter((c) => door.test(String(c[0])) && (c[1] as RequestInit | undefined)?.method === 'POST');

beforeEach(() => {
  sessionStorage.clear();
  listeners.clear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) => (String(url).includes('blocked-dates')
    ? new Response(JSON.stringify({ success: true, data: { blockedDates: [] } }))
    : new Response(JSON.stringify({ success: false, error: 'тест' }), { status: 503 })));
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  Object.defineProperty(document, 'modelContext', {
    configurable: true,
    value: {
      registerTool: vi.fn(),
      addEventListener: (_t: string, l: (e: Event) => void) => { listeners.add(l); },
      removeEventListener: (_t: string, l: (e: Event) => void) => { listeners.delete(l); },
    },
  });
});
afterEach(() => {
  cleanup();
  delete (document as unknown as { modelContext?: unknown }).modelContext;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each(CASES)('форма заявки для агента: $title', ({ tool, element, door, fill, body }) => {
  it('инструмент без автоотправки; описание говорит, что проверяет и отправляет человек', () => {
    const form = formOf(render(element).container);
    expect(form.getAttribute('toolname')).toBe(tool);
    expect(form.hasAttribute('toolautosubmit')).toBe(false);
    expect(form.getAttribute('tooldescription')).toContain('Форма не отправляется сама');
    expect(form.getAttribute('tooldescription')).toContain('поставить галочку согласия');
  });

  it('параметры агенту — ровно эти поля; ни одной галочки среди них нет', () => {
    const form = formOf(render(element).container);
    const params = [...form.querySelectorAll('[toolparamdescription]')].map((el) => el.getAttribute('name'));
    expect(params.sort()).toEqual(Object.keys(fill).sort());
    const boxes = [...form.querySelectorAll('input[type="checkbox"]')];
    expect(boxes.length).toBeGreaterThan(0);
    for (const box of boxes) {
      expect(box.getAttribute('name')).toBeNull();
      expect(box.hasAttribute('toolparamdescription')).toBe(false);
    }
  });

  it('вписанное агентом уходит в заявку, но только после галочки и нажатия человека', async () => {
    const form = formOf(render(element).container);
    await act(async () => { await Promise.resolve(); });
    for (const [name, value] of Object.entries(fill)) setDomValue(field(form, name), value);
    fire();
    const submit = form.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(sent(door)).toHaveLength(0);

    fireEvent.click(form.querySelector('input[type="checkbox"][id*="consent"]') as HTMLInputElement);
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    await waitFor(() => expect(sent(door)).toHaveLength(1));
    expect(JSON.parse(String((sent(door)[0]![1] as RequestInit).body))).toMatchObject(body);
  });

  it('пустое поле агента не стирает введённое человеком', () => {
    const form = formOf(render(element).container);
    fireEvent.change(field(form, 'name'), { target: { value: 'Пётр' } });
    setDomValue(field(form, 'phone'), '');
    fire();
    expect(field(form, 'name').value).toBe('Пётр');
  });
});

describe('правила отдельных форм', () => {
  it('жильё: агент сдвинул заезд за выезд — выезд становится следующим днём, как у выбора руками', () => {
    const form = formOf(render(CASES[0]!.element).container);
    setDomValue(field(form, 'check_in'), D2);
    fire();
    expect(field(form, 'check_in').value).toBe(D2);
    expect(field(form, 'check_out').value).toBe(day(44));
  });

  it('машина с водителем: «Другое направление» открывает поле, которое агент тоже может заполнить', () => {
    const form = formOf(render(CASES[2]!.element).container);
    expect(form.elements.namedItem('destination_other')).toBeNull();
    setDomValue(field(form, 'destination'), '__other__');
    fire();
    setDomValue(field(form, 'destination_other'), 'Озеро Толмачёва');
    fire();
    expect(field(form, 'destination').value).toBe('__other__');
    expect(field(form, 'destination_other').value).toBe('Озеро Толмачёва');
  });
});
