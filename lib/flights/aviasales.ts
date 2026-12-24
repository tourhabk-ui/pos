/**
 * Авиабилеты — ссылки на Авиасейлс через Travelpayouts (маркер 402896).
 *
 * Прежняя короткая ссылка aviasales.tpk.lu/Joo5slIY вела на
 * /search/MOW0000PKC1 — поиск с пустой датой: человек видел «Ой, поиск не
 * запустился» (проверено 24.12). Адрес с `params` открывает форму, где города
 * уже стоят, а дату человек выбирает сам.
 *
 * Слово после маркера называет место ссылки — по нему клики различимы в отчёте
 * Travelpayouts. erid — тот же, что выдан программе Авиасейлс.
 */
const MARKER = '402896';
const ERID = '2VtzqvEKeT8';

/** Маркировка рекламы (38-ФЗ): показывается рядом с каждой ссылкой. */
export const AVIASALES_DISCLOSURE = `Реклама. Go Travel Un Limited. ИНН 9909520797. erid: ${ERID}`;

export type AviasalesDirection = 'to_kamchatka' | 'from_kamchatka';

/** Москва — самый частый город вылета; другой человек меняет в форме сам. */
const PARAMS: Record<AviasalesDirection, string> = {
  to_kamchatka: 'MOWPKC1',
  from_kamchatka: 'PKCMOW1',
};

export function aviasalesLink(direction: AviasalesDirection, place: string): string {
  return `https://www.aviasales.ru/?params=${PARAMS[direction]}&marker=${MARKER}.${place}&erid=${ERID}`;
}
