/**
 * Музей лосося — новый адрес (слово владельца 26.12): миграция 1592 ставит
 * карточку на Ленинскую, 62 и даёт текст по справочнику администрации города.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { descriptionVoice } from '@/lib/places/description-voice';

const SQL = readFileSync(join(__dirname, '../../migrations/1592_salmon_museum_new_address.sql'), 'utf-8');
const CODE = SQL.replace(/^\s*--.*$/gm, '');
const TXT = /'(Музей «Камчатский лосось»[^']+)'/.exec(CODE)?.[1] ?? '';

describe('миграция 1592: новый адрес Музея лосося', () => {
  it('трогает только эту карточку и источник назван', () => {
    const slugs = [...CODE.matchAll(/'(muzej-[a-z-]+)'/g)].map((m) => m[1]);
    expect(new Set(slugs)).toEqual(new Set(['muzej-lososya']));
    expect(CODE).toContain('https://pkgo41.gosuslugi.ru/spravochnik/muzei-i-vystavki/');
  });

  it('текст называет новый адрес и предупреждает о старом', () => {
    expect(TXT).toContain('на Ленинской улице, 62');
    expect(TXT).toMatch(/старых справочниках.*Королёва, 58/);
    expect(descriptionVoice(TXT).voice).toBe('plain');
  });

  it('часов работы и утверждения о переезде в тексте нет', () => {
    expect(TXT).not.toMatch(/\d{1,2}:\d{2}|ежедневно|понедельник|вторник|воскресен/i);
    expect(TXT).not.toMatch(/переехал|2004|единственн/i);
  });
});
