/** Миграция 1603: 8 и 14 км — путь в одну сторону; зимой это половина дороги. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { descriptionVoice } from '@/lib/places/description-voice';
import { routeDistanceWords } from '@/lib/routes/distance-words';

const SQL = readFileSync(join(__dirname, '../../migrations/1603_topolovoe_one_way_length.sql'), 'utf-8');
const TEXT = SQL.match(/SET description = '((?:[^']|'')*)'/)![1];
const NOTE = SQL.match(/SET distance_note = '([^']+)'/)![1];

describe('миграция 1603', () => {
  it('карточка называет сторону рядом с числом', () => {
    expect(routeDistanceWords(14, NOTE)).toBe('14 км в одну сторону');
  });

  it('два пути со своей длиной, обратный не посчитан, часы — для снегохода', () => {
    expect(TEXT).toMatch(/Левой Тополовой — 8 км/);
    expect(TEXT).toMatch(/Бархатную — около 14 км/);
    expect(TEXT).toContain('Это длина в одну сторону');
    expect(TEXT).toMatch(/3–4 часа, указано для снегохода/);
  });

  it('устаревших ограничений 2023–2024 годов и чужих телефонов в тексте нет', () => {
    expect(TEXT).not.toMatch(/202[34]|\+7|Авачинск|₽|Ведар/);
    expect(descriptionVoice(TEXT).voice).toBe('plain');
  });
});
