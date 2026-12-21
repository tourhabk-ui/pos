/**
 * Календарь дат тура не красит зелёным то, что оператор не подтверждал
 * (аудит бронирования 05.12, слово владельца 06.12 «да, делай все 4 правки
 * бронирования»). В `tour_availability` нет метки, кто открыл дату (Ведар или
 * оператор), поэтому сервер ответа «подтверждено» не присылает, и все дни —
 * «по запросу»: нейтральные, выбираемые, без числа мест.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';

import AvailabilityCalendar from '@/components/routes/AvailabilityCalendar';

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

function future(daysAhead: number): string {
  // Берём дни внутри следующего месяца (10 + offset), чтобы два соседних слота
  // никогда не расходились по разным месяцам в конце текущего месяца (21.12).
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + 1);
  d.setDate(daysAhead);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const answer = (slots: unknown[]) => fetchMock.mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ success: true, slots }) });
const offers = [{ tourId: 7, tourName: 'Тур', nextDeparture: null, nextSlots: null }];

beforeEach(() => { fetchMock.mockReset(); });

describe('календарь: «по запросу», а не зелёный', () => {
  it('день из ответа слотов без отметки — нейтральный «по запросу», зелёного и «доступна» нет', async () => {
    answer([{ date: future(10), available: true }, { date: future(11), available: true }]);
    const { container } = render(<AvailabilityCalendar offers={offers} />);
    const days = await screen.findAllByRole('button', { name: /дата по запросу$/ });
    expect(days.length).toBeGreaterThanOrEqual(2);
    for (const b of days) {
      expect(b.getAttribute('data-day-state')).toBe('request');
      expect(b.getAttribute('style') ?? '').not.toContain('--success');
    }
    expect(container.querySelector('[data-day-state="confirmed"]')).toBeNull();
    expect(screen.queryByText('доступна')).toBeNull();
    expect(screen.queryByText('места подтвердил оператор')).toBeNull();
    expect(screen.getByText('по запросу')).toBeInTheDocument();
  });

  it('дни по запросу выбираются как заявка', async () => {
    answer([{ date: future(10), available: true }]);
    const onDateSelect = vi.fn();
    render(<AvailabilityCalendar offers={offers} onDateSelect={onDateSelect} />);
    const [day] = await screen.findAllByRole('button', { name: /дата по запросу$/ });
    await act(async () => { fireEvent.click(day); });
    expect(onDateSelect).toHaveBeenCalledWith(future(10), 7);
  });

  it('зелёным становится только день с явным confirmed: true; число мест не показывается', async () => {
    answer([{ date: future(10), available: true, confirmed: true, free_slots: 9 }, { date: future(11), available: true }]);
    const { container } = render(<AvailabilityCalendar offers={offers} />);
    await screen.findAllByRole('button', { name: /дата по запросу$/ });
    const green = container.querySelectorAll('[data-day-state="confirmed"]');
    expect(green).toHaveLength(1);
    expect(green[0].getAttribute('style') ?? '').toContain('--success');
    expect(green[0].getAttribute('aria-label')).toMatch(/места подтверждены оператором$/);
    expect(green[0].textContent).toMatch(/^\d{1,2}$/);
    expect(screen.getByText('места подтвердил оператор')).toBeInTheDocument();
    expect(screen.getByText('по запросу')).toBeInTheDocument();
  });

  it('сервер пока не присылает метку подтверждения: публичный ответ слотов — только дата и признак', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'lib/tours/tour-slots.ts'), 'utf8');
    expect(src).toMatch(/export type PublicTourSlot = \{ date: string; available: true \};/);
  });
});
