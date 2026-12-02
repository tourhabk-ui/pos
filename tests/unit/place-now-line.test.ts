/**
 * Строка погоды и предупреждений (PR 2): на первый экран — только угроза,
 * не обещание «всё спокойно»; температура названа прогнозом.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { nowLineWarning, PLACE_SAFETY_ANCHOR } from '@/components/places/place-now-line';

describe('nowLineWarning', () => {
  it('закрыто и опасно — теми же словами, что в разделе; жёлтое — «Предупреждение» (PR 3)', () => {
    expect(nowLineWarning('closed')).toBe('Закрыто для посещения');
    expect(nowLineWarning('red')).toBe('Сегодня там опасно');
    expect(nowLineWarning('yellow')).toBe('Предупреждение');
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

describe('одна строка «⚠ … · подробнее» (PR 3)', () => {
  const src = readFileSync(join(process.cwd(), 'components/places/PlaceNowLine.tsx'), 'utf-8');

  it('ведёт якорем на раздел «Безопасность и связь»', () => {
    expect(src).toContain('href={`#${PLACE_SAFETY_ANCHOR}`}');
    expect(src).toContain('подробнее');
    expect(PLACE_SAFETY_ANCHOR).toBe('place-safety');
  });

  it('полный текст жёлтого предупреждения остаётся в разделе, а не пропал', () => {
    const status = readFileSync(join(process.cwd(), 'components/places/PlaceRealtimeStatus.tsx'), 'utf-8');
    expect(status).toContain('Есть предупреждение — прочитайте, прежде чем ехать');
    expect(status).toContain('Закрыто для посещения');
    expect(status).toContain('Сегодня там опасно');
  });
});
