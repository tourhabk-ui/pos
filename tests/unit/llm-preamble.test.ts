import { describe, it, expect } from 'vitest';
import { stripLlmPreamble } from '@/lib/notifications/llm-preamble';

const POST_1912 = 'Смотрю на этот снимок — вороная лошадь идёт по чёрному песку, волна рядом шумит.\n\nhttps://vedarai.ru/routes';

describe('stripLlmPreamble — служебная вводная модели перед постом (19.12, «Вот текст для поста:»)', () => {
  it('снимает строку из поста 19.12 и пустую строку за ней', () => {
    const r = stripLlmPreamble(`Вот текст для поста:\n\n${POST_1912}`);
    expect(r.removed).toBe('Вот текст для поста:');
    expect(r.text).toBe(POST_1912);
  });

  it.each([
    'Вот пост:',
    'Текст поста:',
    'Текст для поста:',
    'Конечно, вот текст поста:',
    'Конечно! Вот ваш пост:',
    'Вот готовый пост для канала:',
    'вот текст для поста',
    '<b>Вот текст для поста:</b>',
    '**Вот текст для поста:**',
    'Готовый пост:',
  ])('снимает вводную %s', (line) => {
    expect(stripLlmPreamble(`${line}\n${POST_1912}`).text).toBe(POST_1912);
  });

  it('снимает вводную после пустых строк в начале', () => {
    expect(stripLlmPreamble(`\n\nВот текст для поста:\n${POST_1912}`).text).toBe(POST_1912);
  });

  it.each([
    'Вот она, медведица с четырьмя медвежатами, идёт вдоль воды по гальке.',
    'Вот, гляди. Если сесть на яру повыше, не шебуршать.',
    'Вот, значит, смотришь на этого красавца — и думаешь.',
    'Вот пост про вулкан, который стоит прочитать.',
    'Вот текст, который я написал для вас.',
    'Смотрю на этот снимок — вороная лошадь.',
  ])('не трогает живое начало: %s', (first) => {
    const text = `${first}\n\nДальше текст.`;
    const r = stripLlmPreamble(text);
    expect(r.removed).toBeNull();
    expect(r.text).toBe(text);
  });

  it('не снимает вводную, если после неё ничего нет', () => {
    const text = 'Вот текст для поста:';
    expect(stripLlmPreamble(text)).toEqual({ text, removed: null });
  });

  it('не трогает вводную в середине текста', () => {
    const text = `Начало.\nВот текст для поста:\n${POST_1912}`;
    expect(stripLlmPreamble(text).text).toBe(text);
  });
});
