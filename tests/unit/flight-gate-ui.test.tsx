// @vitest-environment jsdom
/**
 * Выход и стойки по раскрытию вылета на /flights (владелец, 05.12.2026):
 * кнопка только у вылета в окне 4 часов, данные — после нажатия, «Уточняем
 * выход…» пока ждём, «Выход смотрите на табло в аэропорту» без связи, время
 * получения — в <time> с +12:00.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { FlightBoardView } from '@/components/flights/FlightBoardView';
import type { BoardFlight, PkcBoard } from '@/lib/flights/pkc-board';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const NOW = new Date('2026-12-05T04:00:00Z'); // 16:00 по Камчатке
const dep = (o: Partial<BoardFlight>): BoardFlight => ({
  direction: 'dep', flight: 'HZ-5685', airline: 'Аврора', city: 'Хабаровск', cityCode: 'KHV',
  status: null, statusKind: 'other', scheduledAt: '2026-12-05T04:45:00.000Z', expectedAt: null,
  lateMinutes: null, note: null, cardId: 'dep-hz-2726630', ...o,
});
const board = (departures: BoardFlight[], arrivals: BoardFlight[] = []): PkcBoard => ({
  departures: { kind: 'ok', flights: departures },
  arrivals: { kind: 'ok', flights: arrivals },
  fetchedAt: NOW.toISOString(),
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('кнопка «Выход и стойки»', () => {
  it('есть у вылета в окне, нет у прилёта, далёкого рейса и рейса без карточки', () => {
    const arr = dep({ direction: 'arr', flight: 'PTK-1', cardId: 'arr-ptk-1' });
    const far = dep({ flight: 'SU-1', cardId: 'dep-su-1', scheduledAt: '2026-12-05T10:00:00.000Z' });
    const none = dep({ flight: 'SU-2', cardId: null });
    const { container } = render(<FlightBoardView board={board([dep({}), far, none], [arr])} now={NOW} />);
    expect(screen.getAllByRole('button', { name: 'Выход и стойки' }).length).toBe(1);
    expect(container.querySelector('[data-flight="HZ-5685"] .gate-btn')).toBeTruthy();
    expect(container.querySelector('[data-flight="PTK-1"] .gate-btn')).toBeNull();
    expect(container.querySelector('[data-flight="SU-1"] .gate-btn')).toBeNull();
    expect(container.querySelector('[data-flight="SU-2"] .gate-btn')).toBeNull();
    expect(container.querySelector('.gate-btn')!.getAttribute('aria-expanded')).toBe('false');
  });

  it('до нажатия запросов нет', () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    render(<FlightBoardView board={board([dep({})])} now={NOW} />);
    expect(f).not.toHaveBeenCalled();
  });

  it('нажатие: «Уточняем выход…», потом выход, стойки и время получения в камчатском времени', async () => {
    let release: (r: Response) => void = () => {};
    const f = vi.fn(() => new Promise<Response>((r) => { release = r; }));
    vi.stubGlobal('fetch', f);
    const { container } = render(<FlightBoardView board={board([dep({})])} now={NOW} />);
    fireEvent.click(screen.getByRole('button', { name: 'Выход и стойки' }));
    expect(screen.getByText('Уточняем выход…')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Выход и стойки' }).getAttribute('aria-expanded')).toBe('true');
    expect(f).toHaveBeenCalledTimes(1);
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe('/api/flights/gate?id=dep-hz-2726630');
    release(json({ gate: '5', counters: '3, 4, 5', fetchedAt: '2026-12-05T04:01:00.000Z' }));
    await waitFor(() => expect(container.querySelector('.gate-out b')).toBeTruthy());
    expect(container.querySelector('.gate-out b')!.textContent).toBe('Выход 5 · стойки регистрации 3, 4, 5');
    const time = container.querySelector('.gate-out time')!;
    expect(time.getAttribute('datetime')).toBe('2026-12-05T16:01:00+12:00');
    expect(time.textContent).toBe('16:01');
    expect(container.querySelector('.gate-out')!.textContent).toMatch(/по табло на 16:01 \(Камчатка\)/);
    expect(screen.queryByText('Уточняем выход…')).toBeNull();
  });

  it('повторное раскрытие свежих данных не перезапрашивает; свёрнуто — не видно', async () => {
    const f = vi.fn(async () => json({ gate: '5', counters: null, fetchedAt: '2026-12-05T04:01:00.000Z' }));
    vi.stubGlobal('fetch', f);
    const { container } = render(<FlightBoardView board={board([dep({})])} now={NOW} />);
    const btn = screen.getByRole('button', { name: 'Выход и стойки' });
    fireEvent.click(btn);
    await waitFor(() => expect(container.querySelector('.gate-out b')).toBeTruthy());
    expect(container.querySelector('.gate-out b')!.textContent).toBe('Выход 5');
    fireEvent.click(btn);
    expect((container.querySelector('.gate-out') as HTMLElement).hidden).toBe(true);
    fireEvent.click(btn);
    expect((container.querySelector('.gate-out') as HTMLElement).hidden).toBe(false);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('пустой ответ табло — честно «пока не указаны», без выдуманного выхода', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ gate: null, counters: null, fetchedAt: '2026-12-05T04:01:00.000Z' })));
    const { container } = render(<FlightBoardView board={board([dep({})])} now={NOW} />);
    fireEvent.click(screen.getByRole('button', { name: 'Выход и стойки' }));
    await waitFor(() => expect(container.querySelector('.gate-out b')).toBeTruthy());
    expect(container.querySelector('.gate-out b')!.textContent).toBe('Выход и стойки пока не указаны на табло');
  });

  it('нет связи или сервис не ответил — «Выход смотрите на табло в аэропорту»', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const a = render(<FlightBoardView board={board([dep({})])} now={NOW} />);
    fireEvent.click(a.getByRole('button', { name: 'Выход и стойки' }));
    await waitFor(() => expect(a.container.textContent).toMatch(/Выход смотрите на табло в аэропорту/));
    a.unmount();

    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'unavailable' }, 503)));
    const b = render(<FlightBoardView board={board([dep({})])} now={NOW} />);
    fireEvent.click(b.getByRole('button', { name: 'Выход и стойки' }));
    await waitFor(() => expect(b.container.textContent).toMatch(/Выход смотрите на табло в аэропорту/));
  });

  it('рейс вышел из окна (404) — ничего не рисуем, никаких догадок', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'not_available' }, 404)));
    const { container } = render(<FlightBoardView board={board([dep({})])} now={NOW} />);
    fireEvent.click(screen.getByRole('button', { name: 'Выход и стойки' }));
    await waitFor(() => expect(screen.queryByText('Уточняем выход…')).toBeNull());
    expect(container.querySelector('.gate-out')!.textContent).toBe('');
  });

  it('ответ не того вида — как сбой, не как выход', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ gate: '5', counters: '3', fetchedAt: 'вчера' })));
    const { container } = render(<FlightBoardView board={board([dep({})])} now={NOW} />);
    fireEvent.click(screen.getByRole('button', { name: 'Выход и стойки' }));
    await waitFor(() => expect(container.textContent).toMatch(/Выход смотрите на табло в аэропорту/));
    expect(container.querySelector('.gate-out b')).toBeNull();
  });
});
