/**
 * Даты, которые человек назвал в вопросе: «на выходные», «завтра», «26 декабря»,
 * «с 5 по 12 июля».
 *
 * Зачем (разбор ответа гостю сайта 22.12, слово владельца 23.12 «исправь ответы
 * Кузьмича целиком»). На «Горячие источники на выходные» Кузьмич ответил
 * вопросом «на какие даты планируете?», а свободные места показал за ближайшие
 * дни подряд, не за выходные. Ближайшие выходные в промпте были названы
 * (`date-context`), но связать их с вопросом оставалось модели. Теперь это
 * делает код: даты вопроса идут отдельной строкой и ими отбираются места.
 *
 * Чего не понял — null, а не догадка: «следующие выходные» одни читают как
 * ближайшие, другие как через одни; «новогодние» и «майские» — не суббота с
 * воскресеньем. Тогда спрашивает модель.
 *
 * Модуль чистый. Сторож: tests/unit/kuzmich-asked-dates.test.ts.
 */
import { parseChatBookingPrefill } from '@/lib/kuzmich/booking-prefill';
import { calendarDay, ruDate } from '@/lib/kuzmich/season-window';

export interface AskedDates {
  /** 'YYYY-MM-DD' по Камчатке, включительно. */
  start: string;
  end: string;
  /** «26 декабря 2026 (суббота) и 27 декабря 2026 (воскресенье)». */
  words: string;
}

const WEEKDAY = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'] as const;
const DAY_MS = 86_400_000;

const at = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
const plusDays = (iso: string, n: number): string => new Date(at(iso) + n * DAY_MS).toISOString().slice(0, 10);

/** «26 декабря 2026 (суббота)». */
export function dayWithWeekday(iso: string): string {
  return `${ruDate(iso) ?? iso} (${WEEKDAY[new Date(at(iso)).getUTCDay()]})`;
}

function span(start: string, end: string): AskedDates {
  if (start === end) return { start, end, words: dayWithWeekday(start) };
  const joint = plusDays(start, 1) === end ? ' и ' : ' — ';
  return { start, end, words: `${dayWithWeekday(start)}${joint}${dayWithWeekday(end)}` };
}

/** Дальше назад начавшийся отрезок не ищем: длиннее двух месяцев разбор диапазона не принимает. */
const RUNNING_BACK_DAYS = 61;

const WEEKEND = /(?<![а-я])выходн(?:ые|ых|ым|ыми)(?![а-я])/;
/** Выходные, про которые не ясно, какие они. */
const OTHER_WEEKEND = /(?<![а-я])(?:следующ|прошл|прошедш|новогодн|праздничн|майск|июньск|каждые|каждых|любые|любых|будущ)[а-я]*\s+(?:[а-я]+\s+)?выходн/;

export function askedDates(question: string, now: Date = new Date()): AskedDates | null {
  const text = question.toLowerCase().replace(/ё/g, 'е');
  const today = calendarDay(now).iso;

  // Числа с месяцем — тем же разбором, что форма заявки: он знает диапазоны,
  // «1.5 часа» и прошедшие даты. Назван день — он важнее слова «выходные».
  // Заявке нужна дата впереди, и сегодняшнее число он переносит на год; а
  // вопрос «23 декабря», заданный 23-го, — про сегодня, как и «с 20 по 26
  // декабря»: из начавшегося отрезка остаются дни с сегодняшнего.
  const running = parseChatBookingPrefill(question, new Date(at(today) - RUNNING_BACK_DAYS * DAY_MS));
  const runsTo = running.dateEnd ?? running.date;
  if (running.date && runsTo && running.date <= today && today <= runsTo) return span(today, runsTo);
  const named = parseChatBookingPrefill(question, new Date(at(today)));
  if (named.date) return span(named.date, named.dateEnd && named.dateEnd >= named.date ? named.dateEnd : named.date);
  if (named.pastDate) return null;

  if (/(?<![а-я])послезавтра(?![а-я])/.test(text)) return span(plusDays(today, 2), plusDays(today, 2));
  if (/(?<![а-я])завтра(?![а-я])/.test(text)) return span(plusDays(today, 1), plusDays(today, 1));
  if (WEEKEND.test(text) && !OTHER_WEEKEND.test(text)) {
    // В воскресенье «выходные» — текущие, как в `date-context`: остался один день.
    const weekday = new Date(at(today)).getUTCDay();
    if (weekday === 0) return span(today, today);
    const saturday = plusDays(today, 6 - weekday);
    return span(saturday, plusDays(saturday, 1));
  }
  if (/(?<![а-я])сегодня(?![а-я])/.test(text)) return span(today, today);
  return null;
}

/** Строка промпта; даты не названы — пусто. */
export function askedDatesBlock(dates: AskedDates | null): string {
  if (!dates) return '';
  return `ДАТЫ ИЗ ВОПРОСА: ${dates.words}. Человек их уже назвал — не спрашивай, на какие даты, и отвечай про эти дни.`;
}
