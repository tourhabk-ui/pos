/**
 * Публичный ответ GET /api/tours/[id]/slots — без чисел мест (слово владельца
 * 07.11, подтверждено 30.11 для #3954; доводка страницы тура после #4132).
 */
import { describe, it, expect } from 'vitest';
import { toPublicTourSlots, type TourSlotRow } from '@/lib/tours/tour-slots';

const ROW: TourSlotRow = {
  date: '2027-07-26',
  available_slots: 12,
  booked_slots: 0,
  free_slots: 12,
  vedar_seats: true,
};

describe('публичный вид слотов тура', () => {
  it('оставляет дату и available: true, вырезает числа мест', () => {
    const out = toPublicTourSlots([ROW]);
    expect(out).toEqual([{ date: '2027-07-26', available: true }]);
    const json = JSON.stringify(out);
    expect(json).not.toMatch(/available_slots|booked_slots|free_slots|participants|capacity|vedar_seats/);
  });

  it('пустой список остаётся пустым (дат нет — не «мест нет») ', () => {
    expect(toPublicTourSlots([])).toEqual([]);
  });
});
