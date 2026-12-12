/**
 * Разворот сущностей в тексте тревоги при чтении.
 *
 * В prod уже лежат строки с `&quot;` вокруг «поселок Палана». Миграцию
 * не делаем: один проход decodeHtmlEntities перед показом.
 */
import { describe, it, expect } from 'vitest';
import { decodeAlertText, decodeAlertTextOpt, decodeAlertLines } from '@/lib/safety/alert-text';

describe('decodeAlertText', () => {
  it('разворачивает &quot;', () => {
    expect(decodeAlertText('округ &quot;поселок Палана&quot;')).toBe('округ "поселок Палана"');
  });

  it('разворачивает &amp;', () => {
    expect(decodeAlertText('Иванов &amp; Ко')).toBe('Иванов & Ко');
  });

  it('разворачивает &laquo; и &raquo;', () => {
    expect(decodeAlertText('&laquo;поселок Палана&raquo;')).toBe('«поселок Палана»');
  });

  it('разворачивает &#34;', () => {
    expect(decodeAlertText('округ &#34;поселок Палана&#34;')).toBe('округ "поселок Палана"');
  });

  it('уже чистую строку не меняет', () => {
    expect(decodeAlertText('в городском округе «поселок Палана»')).toBe(
      'в городском округе «поселок Палана»',
    );
  });

  it('null остаётся null, строки в массиве разворачиваются', () => {
    expect(decodeAlertTextOpt(null)).toBeNull();
    expect(decodeAlertLines(['&quot;а&quot;', 'чистый'])).toEqual(['"а"', 'чистый']);
  });
});
