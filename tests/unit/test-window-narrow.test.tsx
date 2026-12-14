/**
 * Окно тестов — телефон, пока сам тест не подменил matchMedia.
 * jsdom 31.2 считает окно шириной 1024, и без подмены в test/setup.ts
 * легенда карты и календарь даты ведут себя как на компьютере.
 */
import { describe, expect, it } from 'vitest';

describe('окно тестов', () => {
  it('запрос ширины компьютера не совпадает', () => {
    expect(window.matchMedia('(min-width: 1024px)').matches).toBe(false);
    expect(window.matchMedia('(min-width:1024px)').matches).toBe(false);
  });
});
