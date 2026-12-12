/**
 * #3990 (аудит сайта 01.12, пункт 3): календарь дат на карточке тура различает
 * три исхода — «даты есть», «дат нет», «не смогли загрузить» (§4.0). До правки
 * ответ не 200 и сетевая ошибка превращались в пустой список, и календарь
 * писал «Оператор пока не открыл даты», хотя даты могли быть; повисший запрос
 * держал скелет бесконечно.
 *
 * Сторож судит поведение: рендер календаря и формы заявки с подставным fetch,
 * вызов роута с подставной базой.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import AvailabilityCalendar, { SLOTS_TIMEOUT_MS, type CalendarLoadState } from '@/components/routes/AvailabilityCalendar';
import BookingFormClient from '@/components/marketplace/BookingFormClient';
import TourDateField from '@/components/marketplace/TourDateField';

function futureDate(daysAhead: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  return d.toISOString().slice(0, 10);
}

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

type Answer = Array<{ date: string; available?: boolean; free_slots?: number }> | 500 | 'network' | 'hang';

/** Ответ /api/tours/[id]/slots по номеру тура; висящий — ждёт отмены. */
function slotsAnswer(byTour: Record<number, Answer>) {
  fetchMock.mockImplementation((url: string, init?: { signal?: AbortSignal }) => {
    const m = String(url).match(/\/api\/tours\/(\d+)\/slots/);
    if (!m) return Promise.reject(new Error('unexpected fetch: ' + url));
    const a = byTour[Number(m[1])];
    if (a === 'network') return Promise.reject(new TypeError('Failed to fetch'));
    if (a === 500) return Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({ success: false }) });
    if (a === 'hang') {
      return new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ success: true, slots: a }) });
  });
}

const offer = (tourId: number) => ({ tourId, tourName: 'Тур', nextDeparture: null, nextSlots: null });
const EMPTY_TEXT = /Оператор пока не открыл даты/;
const FAILED_TEXT = /Не смогли загрузить свободные даты/;

beforeEach(() => { fetchMock.mockReset(); });
afterEach(() => { vi.useRealTimers(); });

describe('календарь: три исхода загрузки дат', () => {
  it('даты есть — сетка, исход «ready»', async () => {
    slotsAnswer({ 7: [{ date: futureDate(10), free_slots: 5 }] });
    const states: CalendarLoadState[] = [];
    render(<AvailabilityCalendar offers={[offer(7)]} onLoadState={(s) => states.push(s)} />);
    expect(await screen.findByRole('group', { name: 'Доступные даты' })).toBeInTheDocument();
    expect(states).toEqual(['loading', 'ready']);
  });

  it('дат нет — «Оператор пока не открыл даты», исход «empty» и onEmpty', async () => {
    slotsAnswer({ 7: [] });
    const states: CalendarLoadState[] = [];
    const onEmpty = vi.fn();
    render(<AvailabilityCalendar offers={[offer(7)]} onEmpty={onEmpty} onLoadState={(s) => states.push(s)} />);
    expect(await screen.findByText(EMPTY_TEXT)).toBeInTheDocument();
    expect(states).toEqual(['loading', 'empty']);
    expect(onEmpty).toHaveBeenCalledTimes(1);
  });

  it.each([[500 as const], ['network' as const]])('ответ %s — «не смогли загрузить», а не «дат нет»', async (answer) => {
    slotsAnswer({ 7: answer });
    const states: CalendarLoadState[] = [];
    const onEmpty = vi.fn();
    render(<AvailabilityCalendar offers={[offer(7)]} onEmpty={onEmpty} onLoadState={(s) => states.push(s)} />);
    expect(await screen.findByText(FAILED_TEXT)).toBeInTheDocument();
    expect(screen.queryByText(EMPTY_TEXT)).toBeNull();
    expect(states).toEqual(['loading', 'failed']);
    expect(onEmpty).not.toHaveBeenCalled();
  });

  it('ответа нет за SLOTS_TIMEOUT_MS — запрос отменён, исход «не смогли», скелет не висит', async () => {
    vi.useFakeTimers();
    slotsAnswer({ 7: 'hang' });
    const states: CalendarLoadState[] = [];
    render(<AvailabilityCalendar offers={[offer(7)]} onLoadState={(s) => states.push(s)} />);
    expect(screen.getByLabelText('Загружаем свободные даты')).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(SLOTS_TIMEOUT_MS - 100); });
    expect(states).toEqual(['loading']);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(screen.getByText(FAILED_TEXT)).toBeInTheDocument();
    expect(screen.queryByLabelText('Загружаем свободные даты')).toBeNull();
    expect(states).toEqual(['loading', 'failed']);
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it('несколько туров: даты одного показаны, даже если другой не ответил; «дат нет» — только когда ответили все', async () => {
    slotsAnswer({ 7: [{ date: futureDate(10), free_slots: 4 }], 8: 500 });
    const { unmount } = render(<AvailabilityCalendar offers={[offer(7), offer(8)]} />);
    expect(await screen.findByRole('group', { name: 'Доступные даты' })).toBeInTheDocument();
    unmount();

    slotsAnswer({ 7: [], 8: 'network' });
    render(<AvailabilityCalendar offers={[offer(7), offer(8)]} />);
    expect(await screen.findByText(FAILED_TEXT)).toBeInTheDocument();
  });
});

describe('календарь не показывает число мест', () => {
  it('цифр мест и легенды «осталось мало» нет, даже если ответ ещё принёс free_slots', async () => {
    // 26-е, а не 12-е: «12» в ячейке было бы остатком мест, а не номером дня.
    const d = new Date();
    d.setDate(d.getDate() + 40);
    const iso = `${d.getFullYear()}-07-26`;
    // Если июль уже прошёл относительно «сегодня+40» — берём июль следующего года.
    const iso2 = (new Date(iso + 'T00:00:00') <= new Date()) ? `${d.getFullYear() + 1}-07-26` : iso;
    slotsAnswer({ 7: [{ date: iso2, free_slots: 12, available: true }] as never });
    render(<AvailabilityCalendar offers={[offer(7)]} />);
    const btn = await screen.findByRole('button', { name: /26 \S+, дата по запросу/ });
    expect(btn).toBeInTheDocument();
    expect(btn.textContent).toBe('26');
    expect(screen.queryByText('осталось мало')).toBeNull();
    expect(screen.queryByText('есть места')).toBeNull();
    expect(screen.getByText('по запросу')).toBeInTheDocument();
    expect(screen.getByText('недоступна')).toBeInTheDocument();
  });
});

describe('ручной ввод обещан только там, где он есть', () => {
  it('страница маршрута (без onLoadState): строка о сбое без «укажите день вручную»', async () => {
    slotsAnswer({ 7: 500 });
    render(<AvailabilityCalendar offers={[offer(7)]} />);
    const line = await screen.findByText(FAILED_TEXT);
    expect(line.textContent).toBe('Не смогли загрузить свободные даты.');
  });

  it('форма (с onLoadState): строка о сбое зовёт указать день вручную', async () => {
    slotsAnswer({ 7: 500 });
    render(<AvailabilityCalendar offers={[offer(7)]} onLoadState={() => {}} />);
    expect((await screen.findByText(FAILED_TEXT)).textContent).toMatch(/Укажите день вручную/);
  });
});

describe('поле даты: режим принадлежит туру', () => {
  it('сменили тур после сбоя — ручное поле прошлого тура не остаётся, календарь нового тура рисуется', async () => {
    slotsAnswer({ 7: 500, 8: [{ date: futureDate(10), free_slots: 3 }] });
    const { rerender } = render(<TourDateField tourId={7} value="" onChange={() => {}} />);
    await screen.findByText(FAILED_TEXT);
    expect(document.querySelector('input[name="booking_date"]')).not.toBeNull();

    rerender(<TourDateField tourId={8} value="" onChange={() => {}} />);
    expect(await screen.findByRole('group', { name: 'Доступные даты' })).toBeInTheDocument();
    expect(document.querySelector('input[name="booking_date"]')).toBeNull();
  });
});

describe('форма заявки на карточке тура при загрузке и сбое дат', () => {
  const submit = () => screen.getByRole('button', { name: /Оставить заявку/ });

  it('пока календарь грузится — подпись «Загружаем свободные даты…», а не «выберите в календаре»', async () => {
    slotsAnswer({ 7: 'hang' });
    render(<BookingFormClient tourId={7} basePrice={5000} tourTitle="Тур" />);
    expect(screen.getByText('Загружаем свободные даты…')).toBeInTheDocument();
    expect(screen.queryByText(/в календаре выше/)).toBeNull();
    expect(submit()).toBeDisabled();
  });

  it('даты загрузились — подпись снова про календарь', async () => {
    slotsAnswer({ 7: [{ date: futureDate(10), free_slots: 5 }] });
    render(<BookingFormClient tourId={7} basePrice={5000} tourTitle="Тур" />);
    expect(await screen.findByText('Сначала выберите дату заезда в календаре выше.')).toBeInTheDocument();
  });

  it('сбой загрузки — «не смогли», ручное поле; после даты и согласия кнопка включается', async () => {
    slotsAnswer({ 7: 500 });
    render(<BookingFormClient tourId={7} basePrice={5000} tourTitle="Тур" />);
    expect(await screen.findByText(FAILED_TEXT)).toBeInTheDocument();
    const manual = document.querySelector('input[name="booking_date"]') as HTMLInputElement;
    expect(manual).not.toBeNull();
    expect(screen.getByText('Сначала укажите дату заезда выше.')).toBeInTheDocument();
    expect(submit()).toBeDisabled();

    fireEvent.change(manual, { target: { value: futureDate(20) } });
    fireEvent.click(screen.getByRole('checkbox', { name: /обработку персональных данных/i }));
    await waitFor(() => expect(submit()).not.toBeDisabled());
  });

  it('турист сам перешёл на ручной ввод, пока даты грузились, — подпись про поле, а не про загрузку', async () => {
    slotsAnswer({ 7: 'hang' });
    render(<BookingFormClient tourId={7} basePrice={5000} tourTitle="Тур" />);
    fireEvent.click(screen.getByRole('button', { name: 'Ввести дату вручную' }));
    expect(screen.getByText('Сначала укажите дату заезда выше.')).toBeInTheDocument();
  });
});

describe('роут /api/tours/[id]/slots: сбой пишет в журнал шаг и SQLSTATE', () => {
  it('ошибка базы — 500 и строка в журнале с шагом, туром и SQLSTATE', async () => {
    vi.resetModules();
    const query = vi.fn()
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ '?column?': 1 }] })
      .mockRejectedValueOnce(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }));
    vi.doMock('@/lib/db-pool', () => ({ pool: { query } }));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { GET } = await import('@/app/api/tours/[id]/slots/route');
      const res = await GET({} as never, { params: Promise.resolve({ id: '7' }) });
      expect(res.status).toBe(500);
      expect(err).toHaveBeenCalledWith('[tours/slots] свободные даты не прочитаны', expect.objectContaining({
        step: 'dates', tourId: 7, sqlstate: '57014',
      }));
    } finally {
      err.mockRestore();
      vi.doUnmock('@/lib/db-pool');
    }
  });

  it('пул не дал соединения на проверке витрины — шаг «visibility», SQLSTATE нет', async () => {
    vi.resetModules();
    const query = vi.fn().mockRejectedValueOnce(new Error('timeout exceeded when trying to connect'));
    vi.doMock('@/lib/db-pool', () => ({ pool: { query } }));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { GET } = await import('@/app/api/tours/[id]/slots/route');
      const res = await GET({} as never, { params: Promise.resolve({ id: '7' }) });
      expect(res.status).toBe(500);
      expect(err).toHaveBeenCalledWith('[tours/slots] свободные даты не прочитаны', expect.objectContaining({
        step: 'visibility', sqlstate: null, message: 'timeout exceeded when trying to connect',
      }));
    } finally {
      err.mockRestore();
      vi.doUnmock('@/lib/db-pool');
    }
  });
});
