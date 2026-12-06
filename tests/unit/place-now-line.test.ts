/**
 * Строка погоды и предупреждений (PR 2): на первый экран — только угроза,
 * не обещание «всё спокойно»; температура названа прогнозом.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { nowLineWarning, PLACE_SAFETY_ANCHOR } from '@/components/places/place-now-line';
import type { PlaceRealtime } from '@/components/places/types';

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

  // Рендером, а не поиском строки в исходнике: слова ответа с 05.12 живут в
  // lib/safety/place-day-words (общие с «Куда водит» страницы компании), и
  // раздел их печатает — это и проверяется.
  it('полный текст жёлтого предупреждения остаётся в разделе, а не пропал', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { default: PlaceRealtimeStatus } = await import('@/components/places/PlaceRealtimeStatus');
    const now = Date.parse('2026-12-05T10:00:00Z');
    const realtime = (over: Partial<PlaceRealtime>): PlaceRealtime => ({
      isOpen: true, currentCrowds: null, currentWeather: null, activeAlerts: [], alertSeverity: null,
      alertMessage: null, touristsToday: null, touristsHour: null, status: 'green', reason: null,
      linkedVolcanoes: null, updatedAt: '2026-12-05T09:55:00Z', ...over,
    });
    const cases: Array<[Partial<PlaceRealtime>, string]> = [
      [{ status: 'yellow', activeAlerts: ['Ветер'] }, 'Есть предупреждение — прочитайте, прежде чем ехать'],
      [{ isOpen: false }, 'Закрыто для посещения'],
      [{ status: 'red', activeAlerts: ['Вулкан'] }, 'Сегодня там опасно'],
    ];
    for (const [over, words] of cases) {
      const html = renderToStaticMarkup(createElement(PlaceRealtimeStatus, { realtime: realtime(over), now }));
      expect(html).toMatch(/role="status"/);
      expect(html).toContain(words);
    }
  });
});
