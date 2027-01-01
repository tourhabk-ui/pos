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

/**
 * Слова карты о сбое для человека и техническая причина рядом (01.01.2027).
 *
 * На карте сайта человек читал «Своя карта не отрисовалась — krai-overview…:
 * AJAXError: Failed to fetch (0): https://…». Причина нужна разбору (скрины из
 * поля 01–02.09), поэтому она не выбрасывается, а лежит под «Подробности».
 * `details: null` — строка и так написана для человека.
 */
export interface MapStatusWords {
  words: string;
  details: string | null;
}

export function mapStatusWords(diag: string, isOffline: boolean): MapStatusWords {
  const offline = mapDiagnosticWords(diag, isOffline);
  if (offline !== diag) return { words: offline, details: null };
  const retrying = / — качаем заново$/.test(diag);
  // Совета «обновите страницу» нет: тем же экраном идут по маршруту.
  const again = retrying ? ' Загружаем ещё раз.' : '';
  if (LAYER_MISSED.test(diag)) return { words: `Часть карты не загрузилась.${again}`, details: diag };
  if (/^Своя карта не отрисовалась/.test(diag)) return { words: `Карта загрузилась не полностью.${again}`, details: diag };
  if (/^сбой кадра/.test(diag)) return { words: 'Карта показывается с ошибкой.', details: diag };
  return { words: diag, details: null };
}

/** Слова о подложке, пришедшей не вся или никак, — одни на карту и на экран вокруг неё. */
export const TILES_MISSING_RU = 'Подложка загрузилась не полностью, точки и линии на месте';
