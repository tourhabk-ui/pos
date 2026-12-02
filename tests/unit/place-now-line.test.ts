/**
 * Строка погоды и предупреждений (PR 2): на первый экран — только угроза,
 * не обещание «всё спокойно»; температура названа прогнозом.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { nowLineWarning } from '@/components/places/place-now-line';

describe('nowLineWarning', () => {
  it('закрыто, опасно и «есть предупреждение» — теми же словами, что в «Сейчас»', () => {
    expect(nowLineWarning('closed')).toBe('Закрыто для посещения');
    expect(nowLineWarning('red')).toBe('Сегодня там опасно');
    expect(nowLineWarning('yellow')).toBe('Есть предупреждение — прочитайте, прежде чем ехать');
  });

  it('зелёный и «не знаем» одной строкой не обещает спокойствие', () => {
    expect(nowLineWarning('green')).toBeNull();
    expect(nowLineWarning('unknown')).toBeNull();
  });
});

describe('разметка строки', () => {
  const src = readFileSync(join(process.cwd(), 'components/places/PlaceNowLine.tsx'), 'utf-8');

  it('температура названа прогнозом, без стекла и blur', () => {
    expect(src).toContain('прогноз');
    expect(src).toContain('parseWeatherNow');
    expect(src).not.toMatch(/backdrop-blur|backdrop-filter/);
    expect(src).not.toMatch(/glass\s*=\s*true/);
  });

  it('не добавляет «скопировать координаты» и «сохранить офлайн»', () => {
    expect(src).not.toMatch(/Скопировать координаты|Сохранить офлайн/);
  });
});
