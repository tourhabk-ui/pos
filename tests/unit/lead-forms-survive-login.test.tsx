/**
 * Вход перед заявкой (слово владельца 14.12) не стоит человеку введённого.
 *
 * Дверь отвечает 401, форма уводит на вход и возвращает назад. До 22.12 часть
 * введённого при этом терялась: интересы на главной, направление машины, число
 * людей в запросе мест; окна заявки закрывались, страница /confirm теряла ключ
 * из #-части ссылки, а подборка оператора и чат Кузьмича ко входу не вели.
 *
 * Судится рендером: заполнил → 401 → страница открыта заново → что в полях.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('next/image', () => ({ default: (p: { alt?: string }) => <span role="img" aria-label={p.alt ?? ''} /> }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/', useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

import HomeV8Client from '@/app/_home/_HomeV8Client';
import type { HomeV8Data } from '@/app/_home/data';
import { ConfirmClient } from '@/app/confirm/_ConfirmClient';
import { BookingFormCard } from '@/app/kuzmich/_KuzmichClient';
import SelectionClient from '@/app/p/[code]/_SelectionClient';
import { BookingWidget } from '@/components/kuzmich/KuzmichWidget';
import BookingFormClient from '@/components/marketplace/BookingFormClient';
import { SeatRequestForm } from '@/components/planner/SeatRequestForm';
import LeadModal from '@/components/routes/LeadModal';
import { StayRequestForm } from '@/components/stay/StayRequestForm';
import { CharterRequestForm } from '@/components/transfers/CharterRequestForm';

const TOKEN = 'A'.repeat(32);
const DAY = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
const NEXT = new Date(Date.now() + 43 * 86_400_000).toISOString().slice(0, 10);
const SELECTION = {
  id: 's', title: 'Подборка', client_name: null, operator_name: 'Оператор', expires_at: null,
  tours: [51, 52].map((id) => ({
    item_id: `i${id}`, tour_id: id, position: 0, note: null, title: `Тур ${id}`, base_price: 5000, activity_type: 'trekking',
    duration_hours: 8, duration_days: null, difficulty: 'easy', description: null, photo_url: null, hazards: null, mchs_registration_required: false,
  })),
};
const DOORS = /\/api\/(leads|hub\/bookings\/create|charter-requests|seat-requests|requests\/pending\/send|accommodations\/[^/]+\/request)/;
let refused = 0;

beforeEach(() => {
  refused = 0;
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url);
    // Вход просрочен: токена формы сервер не даёт, и форма узнаёт об этом от двери брони (#4477).
    if (u === '/api/hub/bookings/form-token') return new Response(JSON.stringify({ code: 'login_required' }), { status: 401 });
    if (DOORS.test(u)) { refused += 1; return new Response(JSON.stringify({ code: 'login_required', error: 'войдите' }), { status: 401 }); }
    if (u.startsWith('/api/p/')) return new Response(JSON.stringify(SELECTION));
    if (u === '/api/requests/pending') {
      return new Response(JSON.stringify({ success: true, data: { state: 'pending', draft: 'Черновик заявки', name: 'Анна', phone: '+7 ***', consent_purposes: ['operator'], expires_at: new Date().toISOString() } }));
    }
    return new Response(JSON.stringify({ success: true, data: {}, slots: [] }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const q = <T extends Element = HTMLInputElement>(sel: string) => document.querySelector(sel) as T;
const type = (sel: string, value: string) => fireEvent.change(q(sel), { target: { value } });
/** Дверь отказала, страница ушла на вход и открыта заново. */
async function comeBack(again: React.ReactElement) {
  await waitFor(() => expect(refused).toBe(1));
  await waitFor(() => expect(sessionStorage.length).toBe(1));
  cleanup();
  render(again);
}

describe('после входа введённое на месте', () => {
  it('главная: интересы', async () => {
    const data: HomeV8Data = {
      safety: { activeCount: 0, maxSeverity: 0, alerts: [], volcanoes: [], updatedAt: null },
      seismic: { events: [], source: 'none', updatedAt: null, checkedAt: null },
      radar: { hazards: [], center: { lat: 53.04, lng: 158.65, label: 'Петропавловск-Камчатский' } },
      zones: { open: 0, total: 0, updatedAt: null },
      plates: [], transfer: null, stay: null, explore: [], feed: [], stats: [], elements: [],
    };
    const page = <HomeV8Client data={data} weather={{ kind: 'failed' }} />;
    const chip = (t: string) => [...document.querySelectorAll('#lead .chip')].find((b) => b.textContent === t) as HTMLElement;
    render(page);
    fireEvent.click(chip('Медведи'));
    fireEvent.click(chip('Термы'));
    type('#lead-name', 'Анна');
    type('#lead-phone', '+79141234567');
    fireEvent.click(q('#pd-consent-home'));
    fireEvent.click(q('#lead .field button'));
    await comeBack(page);
    expect(['Медведи', 'Термы', 'Рыбалка'].map((t) => chip(t).getAttribute('aria-pressed'))).toEqual(['true', 'true', 'false']);
    expect(q('#lead-phone').value).toBe('+79141234567');
    expect(q('#pd-consent-home').checked).toBe(false);
    // Срок ответа код не держит — форма его и не обещает (слово владельца 27.12).
    expect(q('#lead .lead > p').textContent).toBe('Опишите поездку — подберём маршруты и передадим операторам.');
  });

  it('машина под заказ: направление; введённая дата сильнее даты из ссылки', async () => {
    window.history.replaceState(null, '', `/transfers/x?date=${NEXT}&guests=2`);
    const page = <CharterRequestForm carrierSlug="x" carrierName="Х" destinations={['Горелый', 'Толбачик']} />;
    render(page);
    fireEvent.change(q('#charter-destination'), { target: { value: '__other__' } });
    fireEvent.change(screen.getByPlaceholderText(/Мутновский/), { target: { value: 'Бухта Русская' } });
    type('#charter-date-from', DAY);
    type('#charter-passengers', '7');
    type('#charter-name', 'Анна');
    type('#charter-phone', '+79141234567');
    fireEvent.click(q('#charter-consent'));
    fireEvent.submit(q('form'));
    await comeBack(page);
    expect((screen.getByPlaceholderText(/Мутновский/) as HTMLInputElement).value).toBe('Бухта Русская');
    expect([q('#charter-date-from').value, q('#charter-passengers').value]).toEqual([DAY, '7']);
  });

  it('жильё: введённые даты сильнее дат из ссылки', async () => {
    window.history.replaceState(null, '', `/stay/x?check_in=${NEXT}&guests=2`);
    const page = <StayRequestForm accommodationId="a1" phoneLabel={null} ownerOnMax={false} />;
    render(page);
    type('input[name="check_in"]', DAY);
    type('input[name="check_out"]', NEXT);
    type('input[name="guests"]', '5');
    type('input[name="name"]', 'Анна');
    type('input[name="phone"]', '+79141234567');
    fireEvent.click(q('#stay-request-consent'));
    fireEvent.submit(q('form'));
    await comeBack(page);
    expect(['check_in', 'check_out', 'guests'].map((n) => q(`input[name="${n}"]`).value)).toEqual([DAY, NEXT, '5']);
  });

  it('карточка тура: окно «Спросить места» открыто, люди и способ ответа на месте', async () => {
    const page = <BookingFormClient tourId={5} basePrice={13000} tourTitle="Сплав" askSeatsFirst />;
    render(page);
    fireEvent.click(screen.getByRole('button', { name: 'Спросить места у оператора' }));
    type('[role="dialog"] input[type="date"]', DAY);
    type('[role="dialog"] input[type="number"]', '6');
    type('[role="dialog"] input[type="tel"]', '+79141234567');
    fireEvent.click(screen.getByRole('button', { name: 'WhatsApp' }));
    fireEvent.click(q('[role="dialog"] input[type="checkbox"]'));
    fireEvent.submit(q('[role="dialog"] form'));
    await comeBack(page);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(q('[role="dialog"] input[type="number"]').value).toBe('6');
    expect(screen.getByRole('button', { name: 'WhatsApp' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('запрос мест: черновик одного тура не попадает в другой и ждёт своего', async () => {
    const form = (id: string) => <SeatRequestForm tour={{ id, title: 'Т' }} defaultDate="" defaultParticipants={1} onClose={() => undefined} />;
    render(form('5'));
    type('input[type="date"]', DAY);
    type('input[type="tel"]', '+79141234567');
    fireEvent.click(q('input[type="checkbox"]'));
    fireEvent.submit(q('form'));
    await comeBack(form('6'));
    expect(q('input[type="date"]').value).toBe('');
    cleanup();
    render(form('5'));
    expect(q('input[type="date"]').value).toBe(DAY);
  });

  it('карточка тура: заполнял обычную заявку — видит её, а не шаг «Спросить места»', async () => {
    const page = <BookingFormClient tourId={5} basePrice={13000} tourTitle="Сплав" askSeatsFirst />;
    sessionStorage.setItem('vedar-lead-draft:tour-booking:/', JSON.stringify({ tourist_name: 'Анна', participants_count: '3' }));
    render(page);
    expect(await screen.findByRole('heading', { name: 'Оставить заявку на тур' })).toBeInTheDocument();
    expect(screen.getByDisplayValue('Анна')).toBeInTheDocument();
  });

  it('маршрут: окно заявки открывается само', async () => {
    function Page() {
      const [open, setOpen] = React.useState(false);
      return <><button onClick={() => setOpen(true)}>Заявка</button><LeadModal open={open} onClose={() => setOpen(false)} onRestore={() => setOpen(true)} routeTitle="Горелый" /></>;
    }
    render(<Page />);
    fireEvent.click(screen.getByText('Заявка'));
    type('#lead-name', 'Анна');
    type('#lead-phone', '+79141234567');
    type('#lead-comment', 'двое детей');
    fireEvent.click(q('#pd-consent-lead-modal'));
    fireEvent.submit(q('form'));
    await comeBack(<Page />);
    await waitFor(() => expect(q('#lead-comment')?.value).toBe('двое детей'));
  });

  it('подборка оператора: та же форма того же тура', async () => {
    const page = <SelectionClient code="CODE" />;
    render(page);
    fireEvent.click(await screen.findByText('Тур 52'));
    fireEvent.click((await screen.findAllByRole('button', { name: /Записаться на тур/ }))[1]!);
    fireEvent.change(screen.getByLabelText(/Ваше имя/), { target: { value: 'Анна' } });
    fireEvent.change(screen.getByLabelText(/Телефон/), { target: { value: '+79141234567' } });
    type('#selection-email', 'a@example.test');
    type('#selection-date', DAY);
    type('#selection-people', '4');
    fireEvent.click(q('#pd-consent-selection'));
    fireEvent.click(screen.getByRole('button', { name: 'Отправить заявку' }));
    await comeBack(page);
    expect(await screen.findByRole('heading', { name: 'Тур 52', level: 2 })).toBeInTheDocument();
    expect([q('#selection-date').value, q('#selection-people').value]).toEqual([DAY, '4']);
  });

  it('/confirm: заявка ИИ-агента открывается снова, ключ в адрес входа не попал', async () => {
    window.history.replaceState(null, '', `/confirm#${TOKEN}`);
    render(<ConfirmClient />);
    fireEvent.click(await screen.findByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Отправить/ }));
    await waitFor(() => expect(refused).toBe(1));
    // Экран входа возвращает на путь без #-части.
    window.history.replaceState(null, '', '/confirm');
    await comeBack(<ConfirmClient />);
    expect(await screen.findByText(/Черновик заявки/)).toBeInTheDocument();
    expect(window.location.hash).toBe(`#${TOKEN}`);
  });
});

describe('чат Кузьмича: вход в новой вкладке, карточка с введённым остаётся', () => {
  const DATA = { tourId: 51, tourTitle: 'Тур', tourPrice: 5000, tourImage: null, operatorName: 'Оператор' };
  it.each([
    ['страница /kuzmich', <BookingFormCard key="p" data={DATA} onConfirmed={() => undefined} />],
    ['виджет', <BookingWidget key="w" data={DATA} onDone={() => undefined} />],
  ])('%s', async (_n, card) => {
    render(card);
    const value = { date: DAY, tel: '+79141234567', email: 'a@example.test', text: 'Анна' } as Record<string, string>;
    for (const i of document.querySelectorAll('input')) if (value[i.type]) fireEvent.change(i, { target: { value: value[i.type] } });
    fireEvent.click(q('input[type="checkbox"]'));
    fireEvent.submit(q('form'));
    const link = await screen.findByRole('link', { name: 'Войдите в новой вкладке' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('href')).toMatch(/^\/auth\/login\?next=/);
    expect(screen.getByDisplayValue('a@example.test')).toBeInTheDocument();
  });
});
