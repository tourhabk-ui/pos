/**
 * Страница маршрута просила одно и то же по нескольку раз (30.12): календарь
 * туров грузил даты на каждой перерисовке и сбрасывал выбранный день, а кнопка
 * Кузьмича заново читала историю и затирала разговор.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';

// Маяк статистики в jsdom уходит через fetch — здесь считаются запросы чата.
vi.mock('@/lib/funnel/beacon', () => ({ funnelBeacon: () => {} }));
import AvailabilityCalendar from '@/components/routes/AvailabilityCalendar';
import { AssistantButton } from '@/components/shared/AssistantButton';

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const DAY = inDays(10);
const fetchMock = vi.fn();
const offer = (tourId: number) => ({ tourId, tourName: `Тур ${tourId}`, nextDeparture: null, nextSlots: null });
const asked = (part: string) => fetchMock.mock.calls.filter(([u]) => String(u).includes(part)).length;
const dayButton = () => screen.findByRole('button', { name: /дата по запросу/ });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('календарь туров на странице маршрута', () => {
  beforeEach(() => {
    fetchMock.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ slots: [{ date: DAY, available: true }] }) }));
  });

  it('выбор дня перерисовывает страницу, а даты заново не грузятся и день остаётся выбранным', async () => {
    const picked: string[] = [];
    function Page() {
      const [, setDate] = useState('');
      // Как на странице маршрута: массив туров каждый раз новый.
      return <AvailabilityCalendar offers={[1, 2].map(offer)} onDateSelect={(d, t) => { picked.push(`${d}/${t}`); setDate(d); }} />;
    }
    render(<Page />);
    fireEvent.click(await dayButton());
    expect(picked).toEqual([`${DAY}/1`]);
    await act(async () => { await Promise.resolve(); });
    expect(asked('/slots')).toBe(2);
    expect(screen.getByText(/Выбран/)).toBeInTheDocument();
  });

  it('туры пересортировали — запросов нет, а день называет первый тур по новому порядку', async () => {
    const onDateSelect = vi.fn();
    const { rerender } = render(<AvailabilityCalendar offers={[1, 2].map(offer)} onDateSelect={onDateSelect} />);
    await dayButton();
    rerender(<AvailabilityCalendar offers={[2, 1].map(offer)} onDateSelect={onDateSelect} />);
    fireEvent.click(await dayButton());
    expect(onDateSelect).toHaveBeenCalledWith(DAY, 2);
    expect(asked('/slots')).toBe(2);
  });

  it('другой набор туров — даты загружаются', async () => {
    const { rerender } = render(<AvailabilityCalendar offers={[offer(1)]} />);
    await dayButton();
    rerender(<AvailabilityCalendar offers={[offer(3)]} />);
    await waitFor(() => expect(asked('/tours/3/slots')).toBe(1));
  });

  it('скрытый календарь дат не просит, показанный — просит один раз', async () => {
    let show: (() => void) | null = null;
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb: (e: Array<{ isIntersecting: boolean }>) => void) { show = () => cb([{ isIntersecting: true }]); }
      observe() {}
      disconnect() {}
    });
    render(<AvailabilityCalendar offers={[offer(1)]} loadWhenShown />);
    await act(async () => { await Promise.resolve(); });
    expect(asked('/slots')).toBe(0);
    act(() => show!());
    await dayButton();
    expect(asked('/slots')).toBe(1);
  });
});

describe('кнопка Кузьмича', () => {
  const page = () => <AssistantButton pageContext={{ type: 'route', title: 'Маршрут' }} />;

  it('историю читает при открытии и один раз; перерисовка страницы разговор не стирает', async () => {
    fetchMock.mockImplementation(async (_u: string, init?: RequestInit) => ({
      ok: true, status: 200,
      json: async () => (init?.method === 'POST' ? { data: { answer: 'Ответ Кузьмича' } } : { data: { messages: [] } }),
    }));
    const { rerender } = render(page());
    rerender(page());
    await act(async () => { await Promise.resolve(); });
    expect(asked('/api/ai/chat')).toBe(0);

    fireEvent.click(screen.getByRole('button'));
    expect(await screen.findByText(/Интересный маршрут/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Что взять с собой?' }));
    expect(await screen.findByText('Ответ Кузьмича')).toBeInTheDocument();
    rerender(page());
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText('Ответ Кузьмича')).toBeInTheDocument();
    expect(asked('?sessionId=')).toBe(1);
  });

  it('вопрос ждёт историю: она встаёт перед ним, прежний такой же вопрос цел, повтора нет', async () => {
    let give: (v: unknown) => void = () => undefined;
    const posts = () => fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST').length;
    fetchMock.mockImplementation((_u: string, init?: RequestInit) => init?.method === 'POST'
      ? Promise.resolve({ json: async () => ({ data: { answer: 'Новый ответ' } }) })
      : new Promise((ok) => { give = ok; }));
    const { container } = render(page());
    fireEvent.click(screen.getByRole('button'));
    fireEvent.click(await screen.findByRole('button', { name: 'Что взять с собой?' }));
    await act(async () => { await Promise.resolve(); });
    expect(posts()).toBe(0);
    await act(async () => {
      give({ json: async () => ({ data: { messages: [{ role: 'user', content: 'Что взять с собой?' }, { role: 'assistant', content: 'Прежний ответ' }] } }) });
    });
    await screen.findByText('Новый ответ');
    const text = container.textContent ?? '';
    expect(text).toMatch(/Что взять с собой\?Прежний ответЧто взять с собой\?Новый ответ/);
    expect(posts()).toBe(1);
  });

  it('медленная история показывается, а сбой повторяется при следующем открытии', async () => {
    let give: (v: unknown) => void = () => undefined;
    let fail: (e: Error) => void = () => undefined;
    fetchMock.mockImplementation((_u: string, init?: RequestInit) => new Promise((ok, no) => {
      give = ok; fail = no;
      init?.signal?.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError')));
    }));
    vi.useFakeTimers();
    try {
      render(page());
      fireEvent.click(screen.getByRole('button'));
      await act(async () => { fail(new TypeError('Failed to fetch')); await vi.advanceTimersByTimeAsync(0); });
      fireEvent.click(screen.getByRole('button', { name: 'Закрыть помощника' }));
      fireEvent.click(screen.getByRole('button', { name: 'Открыть помощника' }));
      expect(asked('?sessionId=')).toBe(2);
      await act(async () => { await vi.advanceTimersByTimeAsync(9_000); });
      await act(async () => {
        give({ json: async () => ({ data: { messages: [{ role: 'assistant', content: 'Давний ответ' }] } }) });
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByText('Давний ответ')).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });

  it('вопрос ждёт историю не дольше 4 секунд', async () => {
    fetchMock.mockImplementation((_u: string, init?: RequestInit) => init?.method === 'POST'
      ? Promise.resolve({ json: async () => ({ data: { answer: 'Новый ответ' } }) })
      : new Promise((_ok, no) => { init?.signal?.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError'))); }));
    vi.useFakeTimers();
    try {
      render(page());
      fireEvent.click(screen.getByRole('button'));
      fireEvent.click(screen.getByRole('button', { name: 'Что взять с собой?' }));
      await act(async () => { await vi.advanceTimersByTimeAsync(4_100); });
      expect(screen.getByText('Новый ответ')).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });
});
