import { capacityWarningFor } from '@/lib/planner/capacity-warning';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query }, transaction: vi.fn() }));
vi.mock('@/lib/planner', () => ({
  createPlannerCache: () => ({}),
  fetchAvailabilityForTour: async () => [{ date: '2027-07-15', remaining: 7 }, { date: '2027-07-16', remaining: 0 }],
}));

import { executeKuzmichTool } from '@/lib/kuzmich/core';
import { fetchDocument } from '@/lib/mcp/connector-tools';
import { publicPriceNote } from '@/lib/tours/public-price-note';
import { withPublicTourOutput, publicCapacityWarning } from '@/lib/mcp/public-tour-output';
import { capacityWarningFor } from '@/lib/planner/capacity-warning';
import { tourAvailabilityLine } from '@/lib/kuzmich/trip-plan-tool';
import { publicGroupOverSeats, publicGroupOverSeatsLine, groupOverSeats } from '@/lib/mcp/booking-capacity';

beforeEach(() => query.mockReset());

const OPERATOR = 'Текст оператора: группа до 4 человек | Мест: 3';
const NOTE = 'Цена от 15 000 ₽ за автомобиль Tank-300 (до 4 человек) по сайту оператора на 26.10.2026 — так сказано в примечании к туру; в заголовке страницы та же сумма стоит «за человека». Поездку можно совместить с трансфером.';
const base = {
  id: 95, title: 'Халактырский пляж', slug: 'khalaktyr', base_price: 15000, currency: 'RUB', price_unit: 'per_tour',
  short_description: OPERATOR, description: OPERATOR, location_name: 'Халактырский пляж', activity_type: 'sightseeing',
  multi_day_count: null, duration_type: 'day', duration_hours: 5, season_start: null, season_end: null,
  max_participants: 4, min_participants: 2, group_size_unlimited: false, operator_name: 'Лагуна',
  included: null, not_included: null, what_to_bring: null, safety_notes: null, program: null, cancellation_policy: null,
  available_slots: 3, has_schedule: true, next_available_date: null, has_details: true, price_note: NOTE,
};

describe('публичный MCP: без размера группы и числа мест', () => {
  it('get_tours убирает только собранные данные и не портит общий кэш', async () => {
    const rows = [
      base,
      { ...base, id: 36, title: 'Рыбалка', activity_type: 'fishing', base_price: 22000, price_unit: 'per_day_per_person', max_participants: 14, min_participants: 5, available_slots: 0 },
      { ...base, id: 86, title: 'Ведар', available_slots: 5, vedar_seats: true },
    ];
    query.mockResolvedValue({ rows });
    vi.resetModules();
    const { executeKuzmichTool: run } = await import('@/lib/kuzmich/core');
    for (const args of [{}, { activity_type: 'sightseeing' }] as Record<string, string>[]) {
      const out = await run('get_tours', args, { surface: 'mcp' });
      const lines = out.split('\n').filter((l) => /^ID\d+:/.test(l));
      expect(lines.length).toBeGreaterThan(0);
      for (const l of lines) {
        const generated = l.slice(0, l.indexOf(OPERATOR));
        expect(generated).not.toMatch(/групп[аы] (до )?[0-9]|за группу до|при полной группе|Мест: [0-9]|нет свободных/);
        expect(l).toContain(OPERATOR);
      }
      expect(lines.find((l) => l.startsWith('ID95:'))).toMatch(/15\s000 ₽ за группу \|/);
      expect(lines.find((l) => l.startsWith('ID95:'))).toContain('| Есть места');
    }
    const chat = await run('get_tours', {}, { surface: 'chat' });
    expect(chat).toContain('(группа 5–14 чел.)');
    expect(chat).toContain('| Мест: 3');
    const all = await run('get_tours', {}, { surface: 'mcp' });
    expect(all.split('\n').find((l) => l.startsWith('ID36:'))).toContain('| Нет мест');
    expect(all.split('\n').find((l) => l.startsWith('ID86:'))).toContain('не подтверждены оператором — дату открыл Ведар');
  });

  it('get_tour_details не называет группу, текст оператора оставляет', async () => {
    for (const over of [{}, { price_unit: 'per_person' }, { group_size_unlimited: true }]) {
      const row = Object.freeze({ ...base, ...over });
      query.mockResolvedValue({ rows: [row] });
      const out = await executeKuzmichTool('get_tour_details', { name: '95' }, { surface: 'mcp' });
      const price = out.split('\n').find((l) => l.startsWith('Цена ('));
      expect(price).toMatch(/15\s000 ₽ за (группу|человека)$/);
      expect(out).not.toContain('Группа не ограничена');
      expect(out).not.toContain('Размер группы расходится');
      expect(out).toContain('Описание: ' + OPERATOR);
    }
  });

  it('fetch не называет группу и берёт единицу цены из записи тура', async () => {
    const row = Object.freeze({ ...base, id: '95', group_size_unlimited: true });
    query.mockResolvedValueOnce({ rows: [row] });
    const doc = await fetchDocument('tour:95', 'https://vedarai.ru');
    expect(doc.text).not.toContain('Группа не ограничена');
    expect(doc.text).toContain(OPERATOR);
    expect(doc.text).toContain('Цена: 15000 RUB за группу');
    expect(doc.text).toContain('в заголовке страницы этого тура на Ведаре та же сумма стоит «за группу». Поездку можно совместить с трансфером.');
    expect(doc.text).not.toContain('«за человека»');
    expect(doc.text).toContain('за автомобиль Tank-300 (до 4 человек)');
    expect(row.price_note).toBe(NOTE);
  });

  it('примечание следует за изменением единицы, неизвестную не выдумывает', () => {
    expect(publicPriceNote(NOTE, 15000, 'per_day_per_person')).toContain('та же сумма стоит «за чел./день»');
    expect(publicPriceNote(NOTE, 16000, 'per_tour')).toMatch(/на странице этого тура на Ведаре сейчас 16\s000 ₽ «за группу»/);
    expect(publicPriceNote(NOTE, 15000, null)).toContain('не указано, за что назначена цена');
    expect(publicPriceNote(NOTE, null, 'per_tour')).toContain('цена сейчас не указана');
    expect(publicPriceNote('Цена за человека.', 15000, 'per_tour')).toBe('Цена за человека.');
    expect(publicPriceNote(null, 15000, 'per_tour')).toBeNull();
  });

  it('даты тура — есть места или нет, без числа', async () => {
    query.mockResolvedValue({ rows: [{ ...base, operator_id: 'op' }] });
    const out = await executeKuzmichTool('get_tour_availability', { tour: '95', date_from: '2027-07-15', days: '2' }, { surface: 'mcp' });
    expect(out).toContain('(2027-07-15): есть места');
    expect(out).not.toMatch(/свободно \d+/);
  });

  it('план поездки и ответ на заявку не называют числа', () => {
    const warnings = [
      capacityWarningFor(2, 8, 2)!,
      capacityWarningFor(2, 8, 4)!,
      capacityWarningFor(2, null, 4)!,
      capacityWarningFor(2, 8, 10)!,
    ];
    for (const warning of warnings) {
      expect(withPublicTourOutput(() => publicCapacityWarning(warning))).not.toBe(warning);
    }
    expect(withPublicTourOutput(() => publicCapacityWarning(warnings[0]))).not.toMatch(/d/);
    expect(withPublicTourOutput(() => publicCapacityWarning(warnings[1]))).not.toMatch(/Свободно 2|из 8/);
    expect(withPublicTourOutput(() => publicCapacityWarning(warnings[3]))).not.toContain('до 8');
    const line = withPublicTourOutput(() => tourAvailabilityLine({
      realTour: { tourId: 95, calendar: 'dated' } as never,
      availability: 'open', availableDate: '2027-07-15', slotsRemaining: 7, capacityWarning: warnings[1],
    } as never, '2027-07-15', true));
    expect(line).toContain(', есть места');
    expect(line).not.toContain('свободно мест');
    expect(line).not.toContain('из 8');
    const g = groupOverSeats({ max: 4, unlimited: false, activityType: null }, { tourId: 95, participants: 6, remaining: 3, hasSchedule: true })!;
    expect(publicGroupOverSeats(g)).toEqual({ code: 'group_over_seats', tour_id: 95, participants: 6 });
    expect(publicGroupOverSeatsLine(g)).not.toMatch(/3|4 чел/);
  });
});

describe('публичные предупреждения при одном свободном месте', () => {
  it('скрывает число мест при любом остатке', () => {
    withPublicTourOutput(() => {
      for (const remaining of [0, 1, 2, 3, 5, 11, 21]) {
        for (const max of [null, 1, 8, 25]) {
          for (const people of [1, remaining, remaining + 1, 30]) {
            const warning = capacityWarningFor(remaining, max, people);
            const shown = publicCapacityWarning(warning);
            if (shown) {
              expect(shown).not.toMatch(/(?:Свободно|Осталось|берёт до) /);
            }
          }
        }
      }
      expect(publicCapacityWarning(capacityWarningFor(1, 8, 1))).toBe('Высокий спрос');
      expect(publicCapacityWarning(capacityWarningFor(1, null, 2))).toContain('На эту дату мест на всю группу не хватит, вас 2.');
    });
  });
});
