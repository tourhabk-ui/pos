/**
 * lib/requests/other-offers-words.ts — слова о «других компаниях к месту на
 * дату» после отказа (план «после отказа», этап 4а).
 *
 * Одни слова на сообщение человеку в чате (answer-notice-text), страницу
 * заявки (components/requests/RequestOtherOffers) и письмо менеджеру: если бы
 * каждая поверхность писала их сама, чат сказал бы «места есть», а страница —
 * «свободно», и это читалось бы как два разных обещания.
 *
 * Без базы и без серверных модулей: файл читает и клиентская страница.
 * Сторожа: tests/unit/answer-notice.test.ts (сообщение),
 * tests/unit/request-other-offers.test.tsx (страница — рендером).
 */
import { plural } from '@/lib/home/data-freshness';
import { VEDAR_SEATS_TAG } from '@/lib/tours/seats-origin';

/**
 * `calendar` — в календаре тура на дату хватает мест на всю группу;
 * `vedar` — дата в календаре открыта, но число мест на ней назвал Ведар, а не
 * оператор (метка 1543, план броней, пункт 0.8): «места есть» было бы
 * обещанием, которого оператор не давал;
 * `by_request` — календаря у тура нет, дату подтверждает оператор.
 */
export type OtherOfferSeats = 'calendar' | 'vedar' | 'by_request';

/** О дате Ведара в строке компании: та же пометка, что у витрин и ответов агенту (`VEDAR_SEATS_TAG`). */
export const OTHER_OFFER_VEDAR_SEATS_RU = `дату в календаре открыл Ведар, а не оператор — ${VEDAR_SEATS_TAG}`;

/**
 * Что это за список и кому уйдут данные. «Может принять» — это календарь, а
 * не слово компании: без этой строки список читался бы как обещание.
 */
export const OTHER_OFFERS_NOT_ANSWER_RU =
  'Это не ответ этих компаний: места и дату каждая подтверждает сама. '
  + 'Заявку вы оставляете сами по ссылке — имя и телефон получит только та компания, которой вы её оставите.';

/** Ответ компании на вопрос Ведара «возьмёте на эту дату?» (этап 4б): пока знаем только «Беру». */
export type OtherOfferSaid = 'take' | null;

/** Слова о компании, которая сама ответила Ведару. Это её слово, но ещё не бронь — об этом строка ниже списка. */
export const OTHER_OFFER_TOOK_RU = 'компания ответила Ведару: возьмёт на эту дату';

/**
 * Что известно о местах у тура другой компании на дату заявки. `people` — на
 * сколько человек считали; null — не записано. Ответ компании сильнее
 * календаря: он и назван.
 */
export function otherOfferSeatsWords(seats: OtherOfferSeats, people: number | null, said: OtherOfferSaid = null): string {
  if (said === 'take') return `${OTHER_OFFER_TOOK_RU}${people ? ` (${people} чел.)` : ''}`;
  if (seats === 'calendar') return `в календаре на эту дату места${people ? ` на ${people} чел.` : ''} есть`;
  if (seats === 'vedar') return OTHER_OFFER_VEDAR_SEATS_RU;
  return 'расписания на Ведаре нет — дату подтверждает оператор';
}

/**
 * Когда в списке есть компания, ответившая «Беру», строка «это не ответ этих
 * компаний» стала бы неправдой о ней. Тогда сказано, где чьё слово.
 */
export const OTHER_OFFERS_PARTLY_ANSWERED_RU =
  'Где сказано «компания ответила» — это её слово, но ещё не бронь. У остальных это не ответ компании, а её календарь: места и дату она подтверждает сама. '
  + 'Заявку вы оставляете сами по ссылке — имя и телефон получит только та компания, которой вы её оставите.';

/** Строка под списком: что это за список и кому уйдут данные. */
export function otherOffersNoteWords(anySaidTake: boolean): string {
  return anySaidTake ? OTHER_OFFERS_PARTLY_ANSWERED_RU : OTHER_OFFERS_NOT_ANSWER_RU;
}

/** «у компании к этому месту ещё 2 тура»; нет других — пустая строка. */
export function otherOfferMoreToursWords(n: number): string {
  return n > 0 ? `у компании к этому месту ещё ${n} ${plural(n, 'тур', 'тура', 'туров')}` : '';
}

/** «Ещё 3 компании»; нет — пустая строка. */
export function otherOffersMoreCompaniesWords(n: number): string {
  return n > 0 ? `Ещё ${n} ${plural(n, 'компания', 'компании', 'компаний')}` : '';
}
