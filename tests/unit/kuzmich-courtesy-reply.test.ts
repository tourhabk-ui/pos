/**
 * «Спасибо» и «ок» человеку — готовая фраза без модели (#5002). Вызовом.
 */
import { describe, expect, it } from 'vitest';
import { COURTESY_REPLY_EN, COURTESY_REPLY_RU, courtesyReply } from '@/lib/kuzmich/courtesy-reply';

const said = (content: string) => [{ role: 'user', content: 'Какая погода?' }, { role: 'assistant', content }];

describe('courtesyReply', () => {
  it('вежливость — одна фраза на языке человека', () => {
    for (const text of ['Спасибо!', 'ок', 'понял, спасибо большое', 'до свидания']) {
      expect(courtesyReply(text, said('Сегодня ясно.')), text).toEqual({ text: COURTESY_REPLY_RU, again: false });
    }
    expect(courtesyReply('Thank you')).toEqual({ text: COURTESY_REPLY_EN, again: false });
  });

  it('вопрос, просьба, ответ Кузьмичу и беда идут Кузьмичу', () => {
    expect(courtesyReply('спасибо, а сколько стоит тур?')).toBeNull();
    expect(courtesyReply('спасибо, мы заблудились')).toBeNull();
    expect(courtesyReply('да', said('Оставить заявку оператору?'))).toBeNull();
    expect(courtesyReply('туры на снегоходах')).toBeNull();
  });

  it('повтор вопроса не глушится: новый день — новый ответ', () => {
    expect(courtesyReply('Какая погода', [{ role: 'user', content: 'Какая погода' }, { role: 'assistant', content: 'Ясно.' }])).toBeNull();
  });

  it('вторая вежливость подряд помечена: мессенджер на неё молчит', () => {
    expect(courtesyReply('спасибо', said(COURTESY_REPLY_RU))?.again).toBe(true);
    expect(courtesyReply('thanks', said(COURTESY_REPLY_EN))?.again).toBe(true);
  });
});
