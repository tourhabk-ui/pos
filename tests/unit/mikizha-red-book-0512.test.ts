/**
 * Проходная микижа (камчатская сёмга) — в Красной книге РФ (Сыщик, 05.12).
 * Одна нейтральная фраза и ссылка на приказ Минприроды. Запрет лова не пишем.
 */
import { describe, expect, it } from 'vitest';
import { FISH_BY_ID } from '@/lib/fish-species';

const SOURCE =
  'https://fish.gov.ru/wp-content/uploads/2025/10/prikaz-ministerstva-prirodnyh-resursov-i-ekologii-rf-ot-24-marta-2020-g-n-162-ob.pdf';

describe('микижа: проходная форма в Красной книге РФ', () => {
  const m = FISH_BY_ID.mikizha;

  it('одна нейтральная фраза про проходную форму, со ссылкой на приказ № 162', () => {
    expect(m.leadAnswer).toBeDefined();
    expect(m.leadAnswer!.text).toBe(
      'Проходная форма микижи (камчатская сёмга) занесена в Красную книгу Российской Федерации.',
    );
    expect(m.leadAnswer!.source.url).toBe(SOURCE);
    expect(m.leadAnswer!.source.title).toMatch(/162/);
    expect(m.leadAnswer!.source.title).toMatch(/Минприроды/);
  });

  it('нет прямого запрета лова и карточка в остальном прежняя', () => {
    const blob = [
      m.leadAnswer!.text,
      m.leadAnswer!.source.title,
      m.shortDesc,
      m.funFact,
      m.season,
    ].join('\n');
    expect(blob).not.toMatch(/запрещ/i);
    expect(blob).not.toMatch(/отпустить/i);
    expect(blob).not.toMatch(/штраф/i);
    expect(blob).not.toMatch(/лов запрещён/i);
    expect(m.season).toBe('Круглогодично (пик — май–июнь)');
    expect(m.seasonMonths).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(m.name).toBe('Микижа');
    expect(m.nameLatin).toBe('Oncorhynchus mykiss');
    expect(m.shortDesc).not.toMatch(/Красн/);
  });
});
