/**
 * Заголовок дорожного поста называет закрытие, а не шутку (сводка 01.01.2027):
 * «Надеемся, вам сегодня ночью не нужно в Усть-Камчатск» / «Дорога закрыта до утра».
 */
import { describe, expect, it } from 'vitest';
import { classifyRoadChannelPost, closureUntil } from '@/lib/services/safety/road-channel';
import { isUnnamedRoadClosure } from '@/lib/safety/unnamed-road-closure';

const post = (text: string, datetime = '2026-12-31T10:58:59+00:00') => ({
  id: 't.me/pravonarul/1', url: 'https://t.me/pravonarul/1', text, datetime, photos: [],
});
const at = (iso: string, text: string) => closureUntil(text, new Date(iso))?.toISOString() ?? null;

describe('заголовок дорожного поста', () => {
  it('шутка первой строкой — вперёд встаёт закрытие, место остаётся', () => {
    const e = classifyRoadChannelPost(post('Надеемся, вам сегодня ночью не нужно в Усть-Камчатск\n\nДорога закрыта до утра\n\n@pravonarul'));
    expect(e?.title).toBe('Дорога закрыта до утра. Надеемся, вам сегодня ночью не нужно в Усть-Камчатск');
    // Дорога в строке названа: из «Что меняет планы» она не выпадет.
    expect(isUnnamedRoadClosure(e?.title)).toBe(false);
    // 22:58 по Камчатке → полдень 1 января, 13 ч с минутами, вверх до 14.
    expect(e?.expires_hours).toBe(14);
  });

  it('закрытие уже в первой строке — заголовок прежний', () => {
    const e = classifyRoadChannelPost(post('Закрыто движение на участке Мильково — Ключи\nДорога закрыта до утра'));
    expect(e?.title).toBe('Закрыто движение на участке Мильково — Ключи');
  });
});

describe('«до утра» без часа', () => {
  it('ближайший полдень по Камчатке, «завтрашнего» — следующего дня', () => {
    expect(at('2026-12-31T10:58:59Z', 'Дорога закрыта до утра')).toBe('2027-01-01T00:00:00.000Z');
    expect(at('2026-12-31T17:00:00Z', 'Дорога закрыта до утра')).toBe('2027-01-01T00:00:00.000Z');
    expect(at('2026-12-31T10:58:59Z', 'Дорога закрыта до завтрашнего утра')).toBe('2027-01-01T00:00:00.000Z');
  });
  it('названный час сильнее', () => {
    expect(at('2026-12-31T10:58:59Z', 'Закрыта до 10 утра')).toBe('2026-12-31T22:00:00.000Z');
  });
});
