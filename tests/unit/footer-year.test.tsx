/**
 * Год в подвале (ревью #4879).
 *
 * Подвал каркаса дорисовывается в браузере. Пока год брался из часов устройства,
 * девять часов вокруг Нового года сервер в Москве и телефон на Камчатке называли
 * бы разный год, и React перерисовывал бы страницу целиком.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { Footer } from '@/components/layout/Footer';

afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });
const at = (iso: string) => vi.useFakeTimers({ now: new Date(iso), toFake: ['Date'] });
const yearOf = (html: string) => /©\s*(?:<!-- -->)?(\d{4})/.exec(html)?.[1];

describe('год в подвале', () => {
  it('меняется в полночь по Камчатке, а не по часам сервера', () => {
    at('2026-12-31T11:59:00Z');
    expect(yearOf(renderToString(<Footer />))).toBe('2026');
    at('2026-12-31T12:01:00Z');
    expect(yearOf(renderToString(<Footer />))).toBe('2027');
  });

  it('страница, собранная до полуночи и открытая после, оживает без ошибки', async () => {
    at('2026-12-31T11:59:00Z');
    const box = document.createElement('div');
    box.innerHTML = renderToString(<Footer />);
    document.body.append(box);
    at('2026-12-31T12:01:00Z');
    const errors: unknown[] = [];
    const root = await act(async () => hydrateRoot(box, <Footer />, { onRecoverableError: (e) => errors.push(e) }));
    expect(errors).toEqual([]);
    await act(async () => root.unmount());
  });
});
