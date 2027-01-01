import { describe, it, expect } from 'vitest';
import { detectEmergency, withSosBlock } from '@/lib/safety/sos-detector';
import { placeQuestionMessage, Q_WEATHER } from '@/lib/kuzmich/place-question';

describe('ЧП в вопросе с карточки места', () => {
  it.each(['Помогите!', 'help', 'please help me', 'Нужна помощь', 'Помогите, пожалуйста', 'SOS', 'Я заблудился', 'Я сломал ногу'])(
    '«%s» сохраняет признаки ЧП и 112', (q) => {
      const direct = detectEmergency(q);
      expect(direct.detected).toBe(true);
      for (const place of ['Узон', 'Вулкан Авачинский', 'Парк «Вулканы Камчатки»']) {
        const message = placeQuestionMessage(place, q);
        const result = detectEmergency(message);
        expect(result.detected).toBe(true);
        expect(result.categories).toEqual(expect.arrayContaining(direct.categories));
        const answer = withSosBlock('Ответ', message);
        expect(answer.emergency).toBe(true);
        expect(answer.text).toContain('112');
      }
    },
  );

  it('обычный вопрос о месте не считается ЧП', () => {
    expect(detectEmergency(placeQuestionMessage('Узон', Q_WEATHER)).detected).toBe(false);
    expect(detectEmergency('').detected).toBe(false);
  });
});
