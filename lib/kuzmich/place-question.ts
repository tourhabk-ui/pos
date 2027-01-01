/**
 * Вопрос о месте с карточки места (#5035, 01.01.2027).
 *
 * Кнопка «Спросить Кузьмича» на карточке вела в чат с `?context=place&id=…`,
 * а чат этот адрес не читал: турист с карточки Узона попадал в пустой чат и
 * объяснял заново, о чём спрашивает. Образец — блок «Вопросы» на карточке в
 * 2ГИС и кнопка Ask Maps вместо вопросов в Google Maps (2026).
 *
 * Правила:
 *  - имя места берётся с сервера по id (`/api/places/[id]?view=0`), а не из
 *    адреса: адрес может подделать кто угодно;
 *  - готовый вопрос показывается, только если ответ на него есть в данных
 *    карточки (§4.0): нет записи о разрешении — нет вопроса о разрешении;
 *  - вопрос уходит Кузьмичу с именем места, а отвечает он своими
 *    инструментами по карточке (get_place_info, get_guardian_context).
 *
 * Модуль чистый: без сети и без базы.
 */

export const PLACE_CONTEXT = 'place';

/** id места из адреса: ark_id (UUID) или слаг карточки. Иное — null. */
export function parsePlaceContext(params: URLSearchParams): string | null {
  if (params.get('context') !== PLACE_CONTEXT) return null;
  const id = (params.get('id') ?? '').trim();
  // loadPlaceDetail отвергает id короче 10 знаков; длиннее 80 — не id.
  if (id.length < 10 || id.length > 80) return null;
  return /^[A-Za-z0-9_-]+$/.test(id) ? id : null;
}

/** Ссылка с карточки места в чат. Имени в адресе нет: его даёт сервер. */
export function placeQuestionHref(placeId: string): string {
  return `/kuzmich?context=${PLACE_CONTEXT}&id=${encodeURIComponent(placeId)}`;
}

/** Поля карточки, по которым решается, какие вопросы показать. */
export interface PlaceCardForQuestions {
  name: string;
  eco?: { permitRequired: boolean | null } | null;
  accessInfo?: string | null;
  routeText?: unknown;
  lat?: number | null;
  lng?: number | null;
  tours?: readonly unknown[] | null;
}

export const Q_PERMIT = 'Нужно ли разрешение на посещение?';
export const Q_ACCESS = 'Как туда добраться?';
export const Q_WEATHER = 'Какая там погода в ближайшие дни?';
export const Q_TOURS = 'Какие туры туда есть?';

const finite = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n);

/** Готовые вопросы — только те, на которые в карточке есть ответ. */
export function placeQuestionChips(card: PlaceCardForQuestions): string[] {
  const out: string[] = [];
  if (typeof card.eco?.permitRequired === 'boolean') out.push(Q_PERMIT);
  // Текст маршрута — не всегда дорога к месту: вопрос только при записанном пути (ревью #5047).
  if ((card.accessInfo ?? '').trim()) out.push(Q_ACCESS);
  if (finite(card.lat) && finite(card.lng)) out.push(Q_WEATHER);
  if ((card.tours?.length ?? 0) > 0) out.push(Q_TOURS);
  return out;
}

/**
 * Текст, который уходит Кузьмичу. Если турист сам назвал место — как есть,
 * иначе впереди «О месте «Узон»:», чтобы Кузьмич знал, о чём речь.
 * Серверный детектор ЧП проверяет и сам вопрос за этой вводной; в браузер
 * его не подключаем: его регулярки ломают старый Safari.
 */
export function placeQuestionMessage(placeName: string, question: string): string {
  const q = question.trim();
  const name = placeName.trim();
  if (!name) return q;
  if (q.toLocaleLowerCase('ru').includes(name.toLocaleLowerCase('ru'))) return q;
  return `О месте «${name}»: ${q}`;
}

/** Разбор ответа `/api/places/[id]`: null — место не найдено или ответ не тот. */
export function placeCardFromResponse(body: unknown): PlaceCardForQuestions | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { success?: unknown; data?: unknown };
  if (b.success !== true || !b.data || typeof b.data !== 'object') return null;
  const d = b.data as Record<string, unknown>;
  if (typeof d.name !== 'string' || !d.name.trim()) return null;
  const eco = d.eco && typeof d.eco === 'object'
    ? { permitRequired: typeof (d.eco as Record<string, unknown>).permitRequired === 'boolean'
        ? (d.eco as Record<string, unknown>).permitRequired as boolean : null }
    : null;
  return {
    name: d.name,
    eco,
    accessInfo: typeof d.accessInfo === 'string' ? d.accessInfo : null,
    routeText: d.routeText ?? null,
    lat: typeof d.lat === 'number' ? d.lat : null,
    lng: typeof d.lng === 'number' ? d.lng : null,
    tours: Array.isArray(d.tours) ? d.tours : null,
  };
}

/** Вводная «О месте «Узон»: », которую ставит placeQuestionMessage. */
// До первого «»:», а не до первой «»»: в названии бывают свои кавычки
// («Природный парк «Налычево»», ревью #5047). Без просмотра назад — Safari до 16.4.
const PLACE_LEAD = /^\s*О месте «[^\n]*?»:\s*/u;

/**
 * Вопрос без вводной — для ответа без связи (ревью безопасности PR 5047).
 * Памятки выбираются по словам в строке, и слово из названия места
 * («Вулкан Горелый») подменяло памятку о травме памяткой о пепле, а шаблоны
 * «потерял паспорт», привязанные к началу строки, с вводной не совпадали.
 * Серверу и очереди вопрос уходит с вводной, как был.
 */
export function withoutPlaceLead(text: string): string {
  return text.replace(PLACE_LEAD, '');
}
