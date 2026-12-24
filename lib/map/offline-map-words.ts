/**
 * Слова карты о себе, когда связи нет (24.12, ревью #4545).
 *
 * Без связи не приходят соседние районы, которых в телефоне нет: карта честно
 * докладывает «Слой карты не пришёл — …: AJAXError: Failed to fetch», и человек
 * в поле читает это как поломку. Такую строку заменяем человеческой.
 *
 * Только её: «карта не отрисовалась», «сбой кадра», «вид вне всех районов» —
 * другие беды, и связь в них не виновата. Они доходят своими словами.
 */
export const OFFLINE_PARTIAL_MAP_WORDS = 'Нет связи: видны только сохранённые части карты';

const LAYER_MISSED = /^Слой карты не пришёл/;
// Последнее — слова старого Safari: «The Internet connection appears to be offline».
const NO_NETWORK = /Failed to fetch|Load failed|NetworkError|ERR_INTERNET_DISCONNECTED|appears to be offline/i;

export function mapDiagnosticWords(diag: string, isOffline: boolean): string {
  return isOffline && LAYER_MISSED.test(diag) && NO_NETWORK.test(diag) ? OFFLINE_PARTIAL_MAP_WORDS : diag;
}
