/**
 * Перечень возможностей — не обещание мест (#4720, журнал A2A 27.12).
 *
 * На «кто тебя сделал» агент получал «Seat availability not confirmed…» вместо
 * ответа. Судится готовый ответ — тем же вызовом, что у двери A2A.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { finishKuzmichAnswer } from '@/lib/kuzmich/answer-guards';
import { foreignSeatsLeftToOperator, withoutSeatTopics } from '@/lib/kuzmich/seat-topics';

const said = (answer: string) => finishKuzmichAnswer({
  surface: 'a2a', answer, question: 'Who built you?', toolRuns: [], offerTours: null, context: '',
}).text;

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { vi.restoreAllMocks(); });

describe('рассказ о себе уходит как есть', () => {
  it.each([
    'Vedar put me online so agents can check tours, free seats and volcano status without scraping.',
    'No, I stay on vedarai.ru and answer through MCP and A2A. You can ask me about tours, available seats, weather and safety.',
    'I was built by the Vedar team to give agents live data: live tours, seat availability, safety alerts and weather.',
    'Ask about tours and dates; the operator confirms seats.',
    'For other topics visit the site, ask about tours, free seats and weather.',
    'What I do is help check tours, open seats and weather.',
    'Меня сделала команда Ведара, чтобы агенты видели туры, свободные места и статус вулканов.',
    'Спросите про туры, свободные места, погоду и безопасность.',
    'Кузьмич подскажет туры, наличие мест, погоду и дороги.',
    '我可以帮你查询旅游线路、空位、天气和安全。',
  ])('%s', (answer) => {
    expect(said(answer)).toBe(answer);
  });
});

describe('обещание мест без данных по-прежнему под проверкой', () => {
  it.each([
    '5 seats left on December 27.',
    'There are free seats on the Gorely tour.',
    'We have tours, free seats and good weather.',
    'You can check tours, free seats and prices, 3 left.',
    'I see tours, free seats and dates for you.',
    'Ask me: tours, free seats and dates are ready.',
    'You can check: tours, free seats and dates are confirmed.',
    'Check it out, tours, free seats and weather all good.',
    'Check tours, free seats and dates that look limited.',
    'Check tours, free seats and dates that are limited, seat availability and weather.',
    'Ask about tours, free seats and weather; they look good.',
    'We see tours, free seats and dates for you.',
    'We see tours, free seats and weather.',
    'Know that tours, free seats and weather await you.',
    'Help yourself: tours, free seats.',
    'Learn about tours and free seats this weekend.',
    'Tours, free seats, great weather — book now!',
    'Свободные места на 27.12 есть.',
    'Свободные места: 4.',
    'осталось 2 места',
    'Есть туры, свободные места и погода хорошая.',
    'Проверил туры, свободные места и даты на завтра.',
    'Есть туры и свободные места на субботу.',
    'Спросите про туры, свободные места на «Горелый» есть.',
    'Ask about tours, free seats and weather — all bookable.',
    'Ask about tours, free seats and weather, you can sign up for the next departure.',
    'Спросите про туры, свободные места и погоду — они в продаже.',
    'Спросите про туры, свободные места и погоду — да.',
    'Мы видели туры, свободные места и погоду.',
    'Можно узнать даты, свободные места и цены радуют.',
    '有空位。',
  ])('%s', (answer) => {
    expect(said(answer)).not.toBe(answer);
  });
});

describe('что снимается с проверки', () => {
  it('один тур, число, кавычки и день оставляют предложение целиком', () => {
    for (const sentence of [
      'Ask about the tour, free seats and dates',
      'Спросите про тур, свободные места и погоду',
      'Ask about tours, free seats and 2 dates',
      'Hurry, few remain: check tours, free seats and weather',
      'Завтра можно посмотреть туры, свободные места и погоду',
      'Ask about "Gorely", tours, free seats and weather',
      'Ask about tours, free seats and weather: "Gorely"',
      'Ask about tours, free seats and weather, they are fine',
      'Спросите про туры, свободные места и погоду в субботу',
    ]) expect(withoutSeatTopics(sentence)).toBe(sentence);
  });

  it('слово о местах заменяется, остальное предложение прежнее', () => {
    expect(withoutSeatTopics('Ask about tours, free seats and weather')).toBe('Ask about tours, topics and weather');
    expect(withoutSeatTopics('Спросите про туры, свободные места и погоду')).toBe('Спросите про туры, темы и погоду');
  });

  it('«оператор подтверждает места» — только без числа и в настоящем времени', () => {
    expect(foreignSeatsLeftToOperator('The operator confirms availability.')).toBe(true);
    expect(foreignSeatsLeftToOperator('空位由运营商确认。')).toBe(true);
    expect(foreignSeatsLeftToOperator('The operator confirmed 5 seats.')).toBe(false);
    expect(foreignSeatsLeftToOperator('The operator confirms seats for December 27.')).toBe(false);
    expect(foreignSeatsLeftToOperator('The operator confirms seats, 5 of them.')).toBe(false);
    expect(foreignSeatsLeftToOperator('Yes, the operator confirms seats.')).toBe(false);
    expect(foreignSeatsLeftToOperator('The operator confirms seats, so come along.')).toBe(false);
    expect(foreignSeatsLeftToOperator('The operator confirmed seats.')).toBe(false);
  });

  it('длинный ответ судится быстро', () => {
    const at = Date.now();
    said(`${'tour '.repeat(8000)}\n${'туры, '.repeat(8000)}\n${'seats , '.repeat(5000)}`);
    expect(Date.now() - at).toBeLessThan(3000);
  });
});
