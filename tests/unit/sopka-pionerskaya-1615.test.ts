/**
 * «Сопка Пионерская» по паспорту парка: миграция 1615 (слово владельца 28.12
 * «переписывай»). Прежний текст ставил сопку в Петропавловск. Судит сам текст;
 * запись в базу — сцена «1615» в tests/integration/model-place-text.pg.test.ts.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { descriptionVoice } from '@/lib/places/description-voice';

const SQL = readFileSync(join(process.cwd(), 'migrations/1615_sopka_pionerskaya_esso.sql'), 'utf-8');
const TEXT = /'(Подъём на сопку[^']*)'::text AS txt/.exec(SQL)?.[1] ?? '';

describe('миграция 1615: «Сопка Пионерская»', () => {
  it('место названо верно, прежней неправды нет', () => {
    expect(TEXT).toMatch(/над селом Эссо, в природном парке «Быстринский»/);
    expect(TEXT).toMatch(/Быстрая и Уксичан/);
    expect(TEXT).not.toMatch(/Петропавловск|Авачинск|Корякск|Козельск/);
  });

  it('числа и предупреждения — из паспорта', () => {
    for (const fact of [/3–4 часа/, /2 км в одну сторону/, /круг выходит 3 км/, /с 500 до 870 м/, /с июня по сентябрь/,
      /воды на маршруте нет/, /младше 10 лет маршрут не рекомендован/]) expect(TEXT).toMatch(fact);
    expect(SQL).toContain('1_pasport_ppb_esso_-_pionerskaya_sopka.pdf');
  });

  it('догадок, цен и рассказчика нет', () => {
    expect(TEXT).not.toMatch(/скорее всего|вероятно|предположительно|уникальн|₽|руб/i);
    expect(descriptionVoice(TEXT).voice).toBe('plain');
  });
});
