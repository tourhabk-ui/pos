import { describe, expect, it } from 'vitest';
import {
  dayButton, daysList, dayWithWeekday, offerHtml, parseDatesText, parseReschedulePress, reschedulePayload, toggleDate, touristButtons,
} from '@/lib/requests/reschedule/rules';

const TODAY = '2027-01-01';
const TOKEN = '01234567-89ab-cdef-0123-456789abcdef';

describe('даты текстом — правилами', () => {
  it.each([
    ['6, 7 и 9 января', ['2027-01-06', '2027-01-07', '2027-01-09']],
    ['давай 30 января и 2 февраля', ['2027-01-30', '2027-02-02']],
    ['06.01, 07.01', ['2027-01-06', '2027-01-07']],
    ['6 января 2027 и 1 мая', ['2027-01-06', '2027-05-01']],
    ['3 и 4 марта', ['2027-03-03', '2027-03-04']],
    ['6 и 6 и 7 января', ['2027-01-06', '2027-01-07']],
  ])('%s', (text, dates) => expect(parseDatesText(text, TODAY)).toEqual({ ok: true, dates }));
  it.each(['завтра', '6 января', '6, 7, 8 и 9 января', '6 и 7', '30 и 31 февраля', 'с 6 по 9 января', '6-9 января', ''])(
    'непонятное переспрашивается: «%s»', (text) => {
      const r = parseDatesText(text, TODAY);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.why).toContain('Напишите 2–3 даты');
    });
});

describe('выбор и слова', () => {
  it('четвёртая дата не добавляется, снять можно', () => {
    const three = ['2027-01-06', '2027-01-07', '2027-01-09'];
    expect(toggleDate(three, '2027-01-10')).toEqual({ dates: three, full: true });
    expect(toggleDate(three, '2027-01-07')).toEqual({ dates: ['2027-01-06', '2027-01-09'], full: false });
  });
  it('даты словами', () => {
    expect(daysList(['2027-01-09', '2027-01-06', '2027-01-07'])).toBe('6, 7 и 9 января');
    expect(daysList(['2027-01-30', '2027-02-02'])).toBe('30 января и 2 февраля');
    expect(dayButton('2027-01-06')).toBe('6 января (ср)');
    expect(dayWithWeekday('2027-01-02')).toBe('2 января, суббота');
  });
  it('сообщение: причина, «заявка, не бронь», пометка у даты под предупреждением, разметка тура не проходит', () => {
    const html = offerHtml({
      tourTitle: 'Два <b>вулкана</b>', originalDate: '2027-01-02', reason: 'экстренное предупреждение МЧС на 2–4 января',
      altDates: ['2027-01-04', '2027-01-06'], altWarned: ['2027-01-04'],
    });
    expect(html).toContain('<b>Предложение перенести выезд</b>');
    expect(html).toContain('Причина: экстренное предупреждение МЧС на 2–4 января.');
    expect(html).toContain('Ваш выбор — заявка, не бронь');
    expect(html).toContain('На 4 января сейчас тоже есть предупреждение');
    expect(html).toContain('&lt;b&gt;вулкана');
  });
});

describe('кнопки туриста', () => {
  it('туда и обратно, до 64 байт, без данных заявки', () => {
    const buttons = touristButtons(TOKEN, { altDates: ['2027-01-06', '2027-01-07', '2027-01-09'], altWarned: [] }, true);
    expect(buttons.map((b) => b.text)).toEqual(['6 января (ср)', '7 января (чт)', '9 января (сб)', 'Не смогу в эти даты', 'Написать организатору']);
    for (const b of buttons) expect(Buffer.byteLength(b.payload)).toBeLessThanOrEqual(64);
    expect(parseReschedulePress(buttons[0]!.payload)).toEqual({ token: TOKEN, answer: { kind: 'date', date: '2027-01-06' } });
    expect(parseReschedulePress(buttons[3]!.payload)?.answer).toEqual({ kind: 'cannot' });
    expect(parseReschedulePress(buttons[4]!.payload)?.answer).toEqual({ kind: 'write' });
  });
  it('чужое и битое — null', () => {
    expect(parseReschedulePress('wr:xyz:n')).toBeNull();
    expect(parseReschedulePress(reschedulePayload(TOKEN, { kind: 'cannot' }).replace(/n$/, '270230'))).toBeNull();
  });
});
