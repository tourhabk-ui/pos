// @vitest-environment jsdom
/**
 * Закрепление на табло: кнопка, подсказка, порядок строк, тихое снятие.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FlightBoardView } from '@/components/flights/FlightBoardView';
import { FLIGHT_PIN_KEY, readFlightPin } from '@/lib/flights/flight-pin';
import type { PkcBoard, BoardFlight } from '@/lib/flights/pkc-board';

afterEach(() => {
  cleanup();
  try { localStorage.removeItem(FLIGHT_PIN_KEY); } catch { /* ignore */ }
});

const flight = (o: Partial<BoardFlight> & Pick<BoardFlight, 'flight' | 'direction' | 'city' | 'scheduledAt'>): BoardFlight => ({
  airline: o.airline ?? 'Тайга',
  cityCode: null,
  status: o.status ?? 'Ожидается',
  statusKind: o.statusKind ?? 'other',
  expectedAt: o.expectedAt ?? o.scheduledAt,
  lateMinutes: o.lateMinutes ?? null,
  note: o.note ?? null,
  ...o,
});

const board: PkcBoard = {
  fetchedAt: '2026-12-05T13:18:00.000Z',
  departures: {
    kind: 'ok',
    flights: [
      flight({ direction: 'dep', flight: 'SU-1731', city: 'Москва', scheduledAt: '2026-12-06T01:00:00.000Z' }),
      flight({ direction: 'dep', flight: 'HZ-4027', city: 'Хабаровск', scheduledAt: '2026-12-06T04:45:00.000Z' }),
    ],
  },
  arrivals: {
    kind: 'ok',
    flights: [
      flight({ direction: 'arr', flight: 'HZ-5684', city: 'Владивосток', scheduledAt: '2026-12-06T06:00:00.000Z' }),
    ],
  },
};

const failed: PkcBoard = {
  fetchedAt: '2026-12-05T13:18:00.000Z',
  departures: { kind: 'failed', reason: 'сайт аэропорта не ответил (timeout)' },
  arrivals: { kind: 'failed', reason: 'сайт аэропорта не ответил (timeout)' },
};

function ids(name: string): string[] {
  return [...screen.getByRole('region', { name }).querySelectorAll('[data-pin-id]')].map((el) => el.getAttribute('data-pin-id')!);
}

describe('кнопка и подсказка', () => {
  it('у каждого рейса звезда 44 px с aria-pressed и подписью; подсказка одной строкой', () => {
    const { container } = render(<FlightBoardView board={board} />);
    const pins = [...container.querySelectorAll('button.pin')];
    expect(pins).toHaveLength(3);
    expect(pins.every((b) => b.getAttribute('aria-pressed') === 'false')).toBe(true);
    expect(pins[1]?.getAttribute('aria-label')).toBe('Закрепить рейс HZ-4027, Хабаровск, 16:45');
    expect(container.querySelector('[data-pin-hint]')?.textContent).toBe('☆ Закрепите свой рейс — он будет сверху');
    expect((container.querySelector('[data-pin-hint]') as HTMLElement).hidden).toBe(false);
    expect(container.querySelector('.th-pin')?.textContent).toBe('Мой рейс');
    const css = readFileSync(join(__dirname, '../../components/flights/flights-board.css'), 'utf8');
    expect(css).toMatch(/\.pin \{[^}]*width: 44px;[^}]*height: 44px/);
    expect(css).toMatch(/\.pin\[aria-pressed="true"\]/);
    expect(css).not.toMatch(/(?:^|[^-])backdrop-filter\s*:|(?:^|[^-])filter\s*:\s*blur/m);
  });

  it('нажатие закрепляет рейс сверху своей вкладки, прячет подсказку и ставит флаг «нажата»', async () => {
    const { container } = render(<FlightBoardView board={board} />);
    const hz = container.querySelector('button.pin[data-pin-for="dep|HZ-4027|2026-12-06T04:45:00.000Z"]')!;
    fireEvent.click(hz);
    await waitFor(() => expect(readFlightPin()).toBe('dep|HZ-4027|2026-12-06T04:45:00.000Z'));
    expect(ids('Вылет')).toEqual([
      'dep|HZ-4027|2026-12-06T04:45:00.000Z',
      'dep|SU-1731|2026-12-06T01:00:00.000Z',
    ]);
    expect(ids('Прилёт')).toEqual(['arr|HZ-5684|2026-12-06T06:00:00.000Z']);
    expect(hz.getAttribute('aria-pressed')).toBe('true');
    expect(hz.getAttribute('aria-label')).toBe('Открепить рейс HZ-4027, Хабаровск, 16:45');
    expect((container.querySelector('[data-pin-hint]') as HTMLElement).hidden).toBe(true);
    expect(container.querySelector('button.pin[data-pin-for="dep|SU-1731|2026-12-06T01:00:00.000Z"]')?.getAttribute('aria-pressed')).toBe('false');
  });

  it('повторное нажатие снимает закрепление и возвращает порядок; другой рейс сменяет предыдущий', async () => {
    const { container } = render(<FlightBoardView board={board} />);
    const hz = container.querySelector('button.pin[data-pin-for="dep|HZ-4027|2026-12-06T04:45:00.000Z"]')!;
    const su = container.querySelector('button.pin[data-pin-for="dep|SU-1731|2026-12-06T01:00:00.000Z"]')!;
    fireEvent.click(hz);
    fireEvent.click(su);
    await waitFor(() => expect(readFlightPin()).toBe('dep|SU-1731|2026-12-06T01:00:00.000Z'));
    expect(ids('Вылет')[0]).toBe('dep|SU-1731|2026-12-06T01:00:00.000Z');
    expect(hz.getAttribute('aria-pressed')).toBe('false');
    expect(su.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(su);
    await waitFor(() => expect(readFlightPin()).toBeNull());
    expect(ids('Вылет')).toEqual([
      'dep|SU-1731|2026-12-06T01:00:00.000Z',
      'dep|HZ-4027|2026-12-06T04:45:00.000Z',
    ]);
    expect((container.querySelector('[data-pin-hint]') as HTMLElement).hidden).toBe(false);
  });
});

describe('хранение и исчезновение', () => {
  it('после перезагрузки закреплённый рейс снова сверху, в localStorage тот же id', async () => {
    localStorage.setItem(FLIGHT_PIN_KEY, 'dep|HZ-4027|2026-12-06T04:45:00.000Z');
    const { container } = render(<FlightBoardView board={board} />);
    await waitFor(() => expect(ids('Вылет')[0]).toBe('dep|HZ-4027|2026-12-06T04:45:00.000Z'));
    expect(readFlightPin()).toBe('dep|HZ-4027|2026-12-06T04:45:00.000Z');
    expect((container.querySelector('[data-pin-hint]') as HTMLElement).hidden).toBe(true);
    expect(container.querySelector('button.pin[data-pin-for="dep|HZ-4027|2026-12-06T04:45:00.000Z"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('если закреплённого рейса нет на прочитанном табло, закрепление тихо снимается', async () => {
    localStorage.setItem(FLIGHT_PIN_KEY, 'dep|GONE-1|2026-12-06T01:00:00.000Z');
    const { container } = render(<FlightBoardView board={board} />);
    await waitFor(() => expect(readFlightPin()).toBeNull());
    expect((container.querySelector('[data-pin-hint]') as HTMLElement).hidden).toBe(false);
    expect(container.textContent).not.toMatch(/нет на табло|исчез/);
  });

  it('если табло не прочиталось, закрепление не снимается', async () => {
    localStorage.setItem(FLIGHT_PIN_KEY, 'dep|HZ-4027|2026-12-06T04:45:00.000Z');
    render(<FlightBoardView board={failed} />);
    await waitFor(() => expect(document.querySelector('.flights-board')?.getAttribute('data-board')).toBe('failed'));
    expect(readFlightPin()).toBe('dep|HZ-4027|2026-12-06T04:45:00.000Z');
  });

  it('кнопка не ходит в сеть: ни fetch, ни sendBeacon', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'));
    const beacon = vi.fn();
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: beacon });
    const { container } = render(<FlightBoardView board={board} />);
    fireEvent.click(container.querySelector('button.pin')!);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(beacon).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
