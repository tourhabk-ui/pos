/**
 * Строка «Кузьмич» в сводке суток (MAX): ответы разведены по месту, где
 * спрашивали. Перепись 22.12 (prod-check 215): из 123 ответов за 7 суток 86
 * ушли по A2A ботам каталогов и проверяльщикам, а сводка показывала одно число
 * — его читали как спрос туристов. Слово владельца 22.12 «карт-бланш пока
 * мусор в A2A».
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn() } }));

import { kuzmichAnswersText } from '@/lib/max/admin-read';

describe('сводка суток: ответы Кузьмича по месту', () => {
  it('сайт и A2A — отдельными числами, общее число впереди', () => {
    expect(kuzmichAnswersText({ answers: 42, by_surface: { a2a: 37, web: 3, 'web-stream': 1, widget: 1 } }))
      .toBe('42 ответов (сайт 5, агентам по A2A 37)');
  });

  it('Telegram и MAX — одной группой, неизвестная поверхность — «прочее», нули не печатаются', () => {
    expect(kuzmichAnswersText({ answers: 4, by_surface: { telegram: 1, max: 2, other: 1, a2a: 0 } }))
      .toBe('4 ответов (Telegram и MAX 3, прочее 1)');
  });

  it('ответов нет — без пустых скобок', () => {
    expect(kuzmichAnswersText({ answers: 0, by_surface: {} })).toBe('0 ответов');
  });
});
