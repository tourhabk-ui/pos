/** Миграция 1602: зимний маршрут к Тополовому описан зимним и у своего вулкана. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { descriptionVoice } from '@/lib/places/description-voice';

const SQL = readFileSync(join(__dirname, '../../migrations/1602_topolovoe_winter_text_tolbachik_medium.sql'), 'utf-8');
const TEXT = SQL.match(/SET description = '((?:[^']|'')*)'/)![1];

describe('миграция 1602', () => {
  it('маршрут зимний, у Вилючинского; Авачинского и лета в тексте нет', () => {
    expect(TEXT).toMatch(/^Зимний маршрут природного парка «Вилючинский»/);
    expect(TEXT).toContain('с декабря по май');
    expect(TEXT).not.toMatch(/Авачинск|июл|август|пешая/i);
  });

  it('старт и время — из паспорта: северная граница парка, часы для снегохода', () => {
    expect(TEXT).toContain('начинается на северной границе парка');
    expect(TEXT).toMatch(/от 8 до 14 км[^.]*3–4 часа[^.]*для снегохода/);
    expect(TEXT).toMatch(/на колёсной технике ехать по маршруту запрещено/);
    expect(TEXT).not.toMatch(/скорее всего|вероятно|судя по|₽|Ведар|по прямой/i);
    expect(descriptionVoice(TEXT).voice).toBe('plain');
  });
});
