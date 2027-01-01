/**
 * Форма заявки v3 на странице тура (#5012) — рендером.
 * Гость отправляет без входа, дата внутри формы, степпер без потолка,
 * согласие снято, повтор не создаёт вторую заявку.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TourDateProvider } from '@/components/tours/TourDateContext';
import TourRequestFormV3 from '@/components/marketplace/TourRequestFormV3';
import { priceCaption, parsePeople, manualDateProblem, notIncludedLine } from '@/lib/booking/request-form-v3';

const auth = vi.hoisted(() => ({ value: { user: null, isLoading: false } as unknown }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/contexts/AuthContext', () => ({ useOptionalAuth: () => auth.value }));

const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
let answer: () => Response;

beforeEach(() => {
  auth.value = { user: null, isLoading: false };
  calls.length = 0;
  answer = () => new Response(JSON.stringify({
    success: true,
    data: {
      awaiting_contact: true,
      page: 'https://vedarai.ru/zayavka#k',
      verify: {
        max_link: 'https://max.ru/b?start=lv_' + 'a'.repeat(32),
        telegram_link: 'https://t.me/b?start=lv_' + 'a'.repeat(32),
        code: 'lv_' + 'a'.repeat(32),
      },
    },
  }), { status: 201 });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      calls.push({ url: String(url), body: init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {} });
      return answer();
    }
    return new Response(JSON.stringify({ success: true, total: 30000, baseTotal: 30000 }));
  }));
  vi.stubGlobal('navigator', { onLine: true });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function form() {
  return render(
    <TourDateProvider>
      <TourRequestFormV3
        tourId={27}
        basePrice={15000}
        priceUnit="per_person"
        tourTitle="Мутновский"
        basePath="/catalog/tours/mutnovsky"
        compactDates={{ mode: 'near', dates: ['2099-07-10', '2099-07-11'] }}
      />
    </TourDateProvider>,
  );
}

function fill() {
  fireEvent.change(document.querySelector('#booking-name')!, { target: { value: 'Анна' } });
  fireEvent.change(document.querySelector('#booking-phone')!, { target: { value: '+7 914 123-45-67' } });
  fireEvent.click(document.querySelector('#pd-consent-tour-booking')!);
}

describe('чистые подписи', () => {
  it('цена за человека, за тур и за день; цены нет — null', () => {
    expect(priceCaption({ basePrice: 15000, priceUnit: 'per_person', participants: 2 })?.formula).toBe('15\u00a0000\u00a0₽ × 2 чел.');
    expect(priceCaption({ basePrice: 40000, priceUnit: 'per_tour', participants: 4 })?.formula).toContain('за весь тур');
    expect(priceCaption({ basePrice: 5000, priceUnit: 'per_day_per_person', participants: 2, days: 3 })?.formula).toContain('× 3 дн.');
    expect(priceCaption({ basePrice: 0, participants: 1 })).toBeNull();
  });
  it('степпер принимает 13 и 101', () => {
    expect(parsePeople('13')).toBe(13);
    expect(parsePeople('101')).toBe(101);
    expect(parsePeople('0')).toBeNull();
  });
  it('ручная дата: формат, прошлое, сезон', () => {
    expect(manualDateProblem('2.1.2027', { required: false })).toMatch(/ДД\.ММ\.ГГГГ/);
    expect(manualDateProblem('01.01.2020', { required: false, today: '2027-01-01' })).toMatch(/прошла/);
    expect(manualDateProblem('01.01.2099', { required: false, today: '2027-01-01', season: { from: '2099-06-01', to: '2099-09-01' } })).toMatch(/сезон/);
  });
});

describe('гость', () => {
  it('согласие снято, кнопка жива, ошибки после отправки, заявка без входа', async () => {
    form();
    expect(document.querySelector<HTMLInputElement>('#pd-consent-tour-booking')!.checked).toBe(false);
    expect(screen.getByRole('button', { name: 'Оставить заявку' })).toBeEnabled();
    expect(screen.queryByText(/осталось|до \d|Нужно больше мест/)).toBeNull();
    fireEvent.submit(document.querySelector('form')!);
    expect(await screen.findByRole('alert')).toHaveTextContent('Заявку пока не отправили');
    expect(screen.getByRole('alert').querySelector('h3')?.textContent).toBe('Заявку пока не отправили');
    expect(calls.filter((c) => c.url === '/api/leads/tour-request')).toHaveLength(0);
    fill();
    fireEvent.submit(document.querySelector('form')!);
    expect(await screen.findByText('Заявка отправлена')).toBeInTheDocument();
    const leads = calls.filter((c) => c.url === '/api/leads/tour-request');
    expect(leads).toHaveLength(1);
    expect(leads[0]!.body.participants_count).toBe(1);
    expect(screen.getAllByText(/Ведар оплату не принимает|Ведар платежи не принимает/).length).toBe(1);
  });

  it('чип выбирает дату без перезагрузки, степпер до 13', async () => {
    const { container } = form();
    const chip = container.querySelector('a[data-date="2099-07-10"]')!;
    fireEvent.click(chip);
    expect(chip.getAttribute('aria-current')).toBe('date');
    expect(container.textContent).toContain('Выбрана дата:');
    for (let i = 0; i < 12; i++) fireEvent.click(screen.getByRole('button', { name: 'Больше' }));
    expect(screen.getByText('13 чел.')).toBeInTheDocument();
  });

  it('повтор той же отправки несёт тот же ключ', async () => {
    answer = () => new Response(JSON.stringify({ success: false, error: 'Связь прервалась' }), { status: 503 });
    form();
    fill();
    fireEvent.submit(document.querySelector('form')!);
    await screen.findByRole('alert');
    fireEvent.submit(document.querySelector('form')!);
    await screen.findByRole('alert');
    expect(calls).toHaveLength(2);
    expect(calls[0]!.body.idempotency_key).toBe(calls[1]!.body.idempotency_key);
  });
});

describe('не входит', () => {
  it('пункты дословно через запятую; пусто — строки нет', () => {
    expect(notIncludedLine(['трансфер до базы', 'питание'])).toBe('Не входит: трансфер до базы, питание');
    expect(notIncludedLine([])).toBeNull();
    expect(notIncludedLine(null)).toBeNull();
    expect(notIncludedLine(['  '])).toBeNull();
  });

  it('строка стоит сразу под итогом; без поля её нет', () => {
    const { container, rerender } = render(
      <TourDateProvider>
        <TourRequestFormV3 tourId={27} basePrice={15000} priceUnit="per_person" tourTitle="Мутновский" basePath="/catalog/tours/mutnovsky" notIncluded={['трансфер до базы']} />
      </TourDateProvider>,
    );
    const line = container.querySelector('[data-testid="booking-not-included"]')!;
    expect(line.textContent).toBe('Не входит: трансфер до базы');
    expect(line.previousElementSibling?.getAttribute('data-testid')).toBe('booking-total');
    rerender(
      <TourDateProvider>
        <TourRequestFormV3 tourId={27} basePrice={15000} priceUnit="per_person" tourTitle="Мутновский" basePath="/catalog/tours/mutnovsky" notIncluded={[]} />
      </TourDateProvider>,
    );
    expect(container.querySelector('[data-testid="booking-not-included"]')).toBeNull();
  });
});

describe('правки Эскиза перед выпуском', () => {
  it('три строки под согласием идут по порядку, пометка один раз и связана с галочкой', () => {
    const { container } = render(
      <TourDateProvider>
        <TourRequestFormV3 tourId={27} basePrice={15000} priceUnit="per_person" tourTitle="Мутновский" basePath="/catalog/tours/mutnovsky" cancellationFacts={{ cancellation_policy: null }} />
      </TourDateProvider>,
    );
    expect([...container.querySelectorAll('[data-testid="booking-consent-notes"] > p')].map((n) => n.textContent)).toEqual([
      'Условия отмены уточнит оператор.',
      'Входить не нужно. После отправки подтвердите контакт в MAX или Telegram — и заявка уйдёт исполнителю.',
      'Согласие даёте вы, а не ИИ-помощник.',
    ]);
    expect(screen.getAllByText('Согласие даёте вы, а не ИИ-помощник.')).toHaveLength(1);
    const checkbox = container.querySelector('#pd-consent-tour-booking')!;
    expect(document.getElementById(checkbox.getAttribute('aria-describedby')!)?.textContent).toBe('Согласие даёте вы, а не ИИ-помощник.');
  });

  it('без даты — «Все даты», с датой — «Изменить»; обе открывают тот же календарь', () => {
    window.history.replaceState(null, '', '/');
    const { container } = form();
    expect(screen.queryByRole('button', { name: 'Изменить' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Все даты' }));
    expect(container.querySelector('.trf-cal')).not.toBeNull();
    fireEvent.click(container.querySelector('#dates a[data-date="2099-07-10"]')!);
    expect(screen.getByRole('button', { name: 'Изменить' })).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Все даты' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Снять' }));
    expect(screen.getByRole('button', { name: 'Все даты' })).not.toBeNull();
  });
});
