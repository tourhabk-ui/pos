/**
 * Места по вопросу хода — блок «МЕСТА ПО ЗАПРОСУ» в данных Кузьмича.
 *
 * Что было (разбор ответа гостю сайта 22.12, слово владельца 23.12 «исправь
 * ответы Кузьмича целиком»). Полнотекстовый поиск требовал ВСЕ слова вопроса:
 * на «Горячие источники на выходные» — и слово «выходные» в описании места.
 * Не находилось ничего, и запасной поиск отдавал пять записей с «источник» в
 * имени, которые правили последними. Гостю на выходные из города достались
 * источники за 180, 356 и 420 километров, а ближайшие в ответ не попали.
 *
 * Что стало:
 *  - слова о времени и просьбе («на выходные», «посоветуй», «рядом») в поиске
 *    не участвуют;
 *  - вопрос про вид мест без имени («горячие источники») — места этого вида
 *    от ближнего к Петропавловску, а не по дате правки;
 *  - вопрос с именем — сначала все слова, затем места, где совпало больше
 *    слов имени;
 *  - у места названы вид, расстояние со способом подсчёта, состояние на
 *    сегодня и адрес страницы. Скрытые и слитые записи не показываются: у
 *    них нет страницы, а координаты бывают сняты как неверные.
 *
 * Отказ базы — слова об отказе, пусто — «не нашлось» (§4.0).
 *
 * Сторожа: tests/unit/kuzmich-place-knowledge.test.ts,
 * tests/integration/mcp-search.pg.test.ts (сцена «места по вопросу Кузьмича»).
 */
import { getPublicBaseUrl } from '@/lib/config';
import { untrustedField } from '@/lib/ai/untrusted';
import { pool } from '@/lib/db-pool';
import { isoUtcSql } from '@/lib/db/timestamp-iso';
import { distanceToCity } from '@/lib/places/distance-to-city';
import { placeTypeLabel } from '@/lib/places/type-label';
import { asCoordSource } from '@/lib/places/coord-source';
import { isOutsideKraiSources } from '@/lib/safety/kuril-north';
import { placeStatusFields } from '@/lib/safety/place-day-status';
import { placeStatePhrase } from '@/lib/safety/tour-place-status';
import { QUERY_STOP_WORDS } from '@/lib/search/query-words';

/** Сколько мест и маршрутов печатает блок. */
const PLACES_CAP = 8;
const DESCRIPTION_CHARS = 200;

/** Место, которое увидела модель: по нему ответ получает ссылку на страницу. */
export interface TurnPlace {
  id: string;
  name: string;
  url: string;
}

export interface PlaceKnowledge {
  text: string;
  places: TurnPlace[];
  /**
   * Все найденные места сегодня в зелёном статусе и не закрыты.
   * Нет мест, статус не рассчитан или устарел — false: «не знаю» не зелёный (§4.0).
   */
  allPlacesGreen: boolean;
}

const NOTHING: PlaceKnowledge = { text: '', places: [], allPlacesGreen: false };

// ── Слова вопроса ───────────────────────────────────────────────────────────

/** Когда: к имени места отношения не имеет. Основы, начало слова. */
const TIME_WORD = /^(?:сегодня|завтра|послезавтра|выходн|недел|дн(?:я|ей|и|ем)$|день$|сут(?:ки|ок)|месяц|январ|феврал|март(?:а|е)?$|апрел|ма(?:й|я|е)$|июн|июл|август|сентябр|октябр|ноябр|декабр|зим(?:а|ы|ой|у)$|весн(?:а|ы|ой|у)$|лет(?:о|а|ом)$|осен|утр(?:о|а|ом)$|вечер|ноч(?:ь|и|ью)$|сейчас|скоро|праздник|каникул|today$|tomorrow$|weekend|weeks?$|days?$|now$)/;
/** Просьба, оценка и состав группы — тоже не имя. */
const ASK_WORD = /^(?:хочу|хотим|хочется|хотел|можно|нужн|надо|есть$|как(?:ие|ой|ая|ое|их)$|куда|скольк|почему|зачем|расскаж|покаж|посовет|подскаж|предлож|порекоменд|рекоменд|найд|найти|дай$|сходи|съезди|поеха|поед|поех|пойти|пойд|езжа|ехать|посети|посмотр|увиде|попасть|добра|доеха|отдохн|отдых|искупа|купа(?:ть|ем)|погре|поплава|лучш|хорош|интересн|красив|популярн|самы|рядом|недалек|неподалек|около|возле|близк|ближ|поблизост|мест(?:о|а|ах|е|у)?$|тур(?:ы|а|ов|у)?$|экскурс|поездк|камчат|край$|края$|нас$|мы$|я$|мне$|нам$|вдвоем$|втроем$|двое$|двоих$|трое$|троих$|дет(?:и|ей|ьми|ям)$|ребен|семь(?:я|и|ей|е|ю)$|машин|пешком|самостоятельн|сами$|один$|одна$|город(?:а|е|у|ом)?$|петропавловск|стоит$|цен(?:а|ы|у)$|привет|здравствуй|спасибо|want$|visit|see$|go$|going$|show$|tell$|me$|we$|near|closest$|recommend|please$|kamchatka$|there$|any$|city$|town$|this$|the$|for$|from$|with$|on$|at$)/;

interface PlaceKind {
  types: readonly string[];
  /** Как вид назван в заголовке блока. */
  words: string;
  /** Слова, которыми человек называет вид. */
  named: RegExp;
  /** Слова, которые при этом виде тоже не имя («горячие»). */
  with?: RegExp;
}

const PLACE_KINDS: readonly PlaceKind[] = [
  { types: ['hot_spring', 'thermal'], words: 'горячие источники', named: /^(?:источник|термал|купальн|springs?$)/, with: /^(?:горяч|минеральн|природн|дик(?:ие|их)$|hot$|thermal$)/ },
  { types: ['volcano'], words: 'вулканы', named: /^(?:вулкан|volcano)/ },
  { types: ['waterfall'], words: 'водопады', named: /^(?:водопад|waterfalls?$)/ },
  { types: ['geyser'], words: 'гейзеры', named: /^(?:гейзер|geysers?$)/ },
  { types: ['lake'], words: 'озёра', named: /^(?:озер|lakes?$)/ },
  { types: ['bay'], words: 'бухты', named: /^(?:бухт|bays?$)/ },
  { types: ['beach'], words: 'пляжи', named: /^(?:пляж|beach)/ },
  { types: ['glacier'], words: 'ледники', named: /^ледник/ },
  { types: ['cave'], words: 'пещеры', named: /^пещер/ },
  { types: ['museum'], words: 'музеи', named: /^(?:музе|museums?$)/ },
  { types: ['viewpoint'], words: 'смотровые площадки', named: /^(?:смотров|видов(?:ая|ые|ых|ую|ой)$)/, with: /^(?:площадк|точк)/ },
];

export interface PlaceQuestion {
  /** Слова вопроса без времени и просьбы, как написаны (ё → е). */
  words: string[];
  /** Из них слова, которые не называют вид: имя, река, посёлок. */
  names: string[];
  /** Названные виды мест. */
  kinds: PlaceKind[];
}

/** Разбор вопроса на вид мест и имя. */
export function parsePlaceQuestion(question: string): PlaceQuestion {
  const all = question.toLowerCase().replace(/ё/g, 'е').split(/[^a-zа-я0-9]+/)
    .filter((w) => w.length >= 2 && !QUERY_STOP_WORDS.has(w) && !/^\d+$/.test(w));
  const words = all.filter((w) => !TIME_WORD.test(w) && !ASK_WORD.test(w)).slice(0, 8);
  const kinds = PLACE_KINDS.filter((k) => words.some((w) => k.named.test(w)));
  const names = words.filter((w) => !kinds.some((k) => k.named.test(w) || k.with?.test(w)));
  return { words, names, kinds };
}

// ── База ────────────────────────────────────────────────────────────────────

interface PlaceHit {
  id: string;
  ref: string;
  name: string;
  description: string | null;
  location_type: string | null;
  lat: number;
  lng: number;
  zone: string | null;
  coord_source: string | null;
  is_open: boolean | null;
  status: string | null;
  status_at: string | null;
  status_reason: string | null;
}

const PLACE_COLUMNS = `p.id::text AS id, COALESCE(NULLIF(p.slug, ''), p.ark_id::text, p.id::text) AS ref, p.name,
         p.description, p.location_type, p.lat::float8 AS lat, p.lng::float8 AS lng, p.zone, p.coord_source,
         lrs.is_open, lrs.recommender_status AS status, ${isoUtcSql('lrs.updated_at')} AS status_at,
         lrs.status_reason`;
const PLACE_FROM = `FROM places p
    LEFT JOIN location_real_time_status lrs ON lrs.agent_route_id = p.ark_id
   WHERE p.is_visible = TRUE AND p.merged_into_id IS NULL`;
/** Выражение индекса idx_places_search_fts (942) — символ в символ, иначе индекс не берётся. */
const PLACE_TEXT = `to_tsvector('russian',
    COALESCE(p.name, '')::text || ' ' ||
    COALESCE(p.description, '')::text || ' ' ||
    COALESCE(p.location_type, '')::text || ' ' ||
    COALESCE(p.activity_type, '')::text)`;

async function placesByAllWords(words: readonly string[]): Promise<PlaceHit[]> {
  const { rows } = await pool.query<PlaceHit>(
    `SELECT ${PLACE_COLUMNS}
    ${PLACE_FROM}
     AND ${PLACE_TEXT} @@ plainto_tsquery('russian', $1)
   ORDER BY (to_tsvector('russian', p.name) @@ plainto_tsquery('russian', $1)) DESC,
            ts_rank(${PLACE_TEXT}, plainto_tsquery('russian', $1)) DESC, p.name
   LIMIT ${PLACES_CAP}`,
    [words.join(' ')],
  );
  return rows;
}

/**
 * Места, в имени которых есть хоть одно слово-имя вопроса. Совпало больше
 * слов — выше, и слово вида тоже считается: «до Курильского озера» — это
 * Курильское озеро, а не любое место со словом из той же фразы. Формы слова
 * сводит словарь базы: «Мутновского» — «Мутновский».
 */
async function placesByNameWords(names: readonly string[], words: readonly string[]): Promise<PlaceHit[]> {
  const asked = names.filter((w) => w.length > 3);
  if (asked.length === 0) return [];
  const hits = (param: string) => `(SELECT count(*) FROM unnest(${param}::text[]) AS w(word)
      WHERE to_tsvector('russian', translate(p.name, 'Ёё', 'Ее')) @@ plainto_tsquery('russian', w.word))`;
  const { rows } = await pool.query<PlaceHit>(
    `SELECT ${PLACE_COLUMNS}
    ${PLACE_FROM}
     AND ${hits('$1')} > 0
   ORDER BY ${hits('$2')} DESC, p.name
   LIMIT 5`,
    [asked, words],
  );
  return rows;
}

async function placesOfKind(kind: PlaceKind): Promise<PlaceHit[]> {
  const { rows } = await pool.query<PlaceHit>(
    `SELECT ${PLACE_COLUMNS}
    ${PLACE_FROM}
     AND p.location_type = ANY($1::text[])`,
    [[...kind.types]],
  );
  return rows;
}

/** Маршруты, в названии которых есть все слова вопроса, — описания без координат. */
async function routesByAllWords(words: readonly string[]): Promise<Array<{ title: string; description: string }>> {
  const { rows } = await pool.query<{ title: string; description: string }>(
    `SELECT title, description
       FROM v_kamchatka_routes_api
      WHERE is_visible = TRUE AND description IS NOT NULL
        AND to_tsvector('russian', title) @@ plainto_tsquery('russian', $1)
      ORDER BY ts_rank(to_tsvector('russian', title), plainto_tsquery('russian', $1)) DESC, title
      LIMIT 3`,
    [words.join(' ')],
  );
  return rows;
}

// ── Текст ───────────────────────────────────────────────────────────────────

/**
 * Заглушка и координата, угаданная по названию, ничего не меряют: ни
 * расстояния, ни «точных координат» по ним нет — как в ответах карточки места.
 */
const isRough = (p: PlaceHit): boolean => ['placeholder', 'geocoded'].includes(asCoordSource(p.coord_source));

function cityDistance(p: PlaceHit): { km: number; label: string } | null {
  return isRough(p) ? null : distanceToCity(p.lat, p.lng);
}

function placeUrl(p: PlaceHit): string {
  return `${getPublicBaseUrl()}/places/${encodeURIComponent(p.ref)}`;
}

function placeLine(p: PlaceHit): string {
  const type = placeTypeLabel(p.location_type);
  const distance = cityDistance(p);
  return [
    `- ${untrustedField(p.name)}${type ? ` (${type.toLocaleLowerCase('ru-RU')})` : ''}`,
    distance ? `от Петропавловска ${distance.label}` : '',
    isRough(p)
      ? 'координата приблизительная: расстояния и точных координат не называй'
      : `координаты ${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`,
    placeStatePhrase(placeStatusFields({
      isOpen: p.is_open, status: p.status, updatedAt: p.status_at,
      outsideKraiSources: isOutsideKraiSources(p.zone), reason: p.status_reason,
    })),
    `страница: ${placeUrl(p)}`,
    p.description ? untrustedField(p.description, DESCRIPTION_CHARS) : 'описания в базе нет',
  ].filter(Boolean).join(' | ');
}

const HOW_TO_READ = 'Километры — по прямой: дорога длиннее, а до части мест её нет вовсе; время в пути по ним не считай. '
  + 'Статус — на сегодня и не гарантия безопасности; дорога, сезон и условия посещения здесь не сверялись. '
  + 'Называя место, дай ссылку на его страницу.';

function blockText(kindWords: string | null, places: readonly PlaceHit[], routes: ReadonlyArray<{ title: string; description: string }>): string {
  const lines = places.map(placeLine);
  const routeLines = routes.map((r) => `- маршрут «${untrustedField(r.title)}» — ${untrustedField(r.description, DESCRIPTION_CHARS)}`);
  if (lines.length + routeLines.length === 0) return '';
  const head = kindWords ? `МЕСТА ПО ЗАПРОСУ — ${kindWords}, от ближних к Петропавловску` : 'МЕСТА ПО ЗАПРОСУ';
  return `${head} (точные данные из базы). ${HOW_TO_READ}\n${[...lines, ...routeLines].join('\n')}`;
}

/** Ближние первыми; у заглушки расстояния нет — в конец. */
function nearestFirst(places: readonly PlaceHit[]): PlaceHit[] {
  const km = (p: PlaceHit): number => cityDistance(p)?.km ?? Number.POSITIVE_INFINITY;
  return [...places].sort((a, b) => {
    const [ka, kb] = [km(a), km(b)];
    return ka === kb ? a.name.localeCompare(b.name, 'ru') : ka - kb;
  });
}

const uniqueById = (places: readonly PlaceHit[]): PlaceHit[] =>
  [...new Map(places.map((p) => [p.id, p])).values()];

async function placesOfKinds(kinds: readonly PlaceKind[]): Promise<PlaceHit[]> {
  const each = Math.max(2, Math.floor(PLACES_CAP / kinds.length));
  const lists = await Promise.all(kinds.map(placesOfKind));
  return uniqueById(lists.flatMap((list) => nearestFirst(list).slice(0, each)));
}

export async function findTurnPlaces(question: string): Promise<PlaceKnowledge> {
  if (!question || question.length < 3) return NOTHING;
  const { words, names, kinds } = parsePlaceQuestion(question);
  if (words.length === 0) return NOTHING;
  try {
    const kindWords = kinds.map((k) => k.words).join(', ');
    // Вид без имени: полнотекстовый поиск здесь выбирал бы по тому, где слово
    // встречается чаще, а человеку важно, куда можно доехать.
    if (kinds.length > 0 && names.length === 0) {
      return answer(kindWords, await placesOfKinds(kinds), []);
    }
    const [exact, routes] = await Promise.all([placesByAllWords(words), routesByAllWords(words)]);
    if (exact.length > 0 || kinds.length === 0) {
      return answer(null, exact.length > 0 ? exact : await placesByNameWords(names, words), routes);
    }
    // Вид с именем, а всех слов вместе нет нигде («источники у Эссо»): что
    // нашлось по имени, затем места этого вида.
    const [byName, ofKind] = await Promise.all([placesByNameWords(names, words), placesOfKinds(kinds)]);
    return answer(byName.length > 0 ? null : kindWords, uniqueById([...byName, ...ofKind]).slice(0, PLACES_CAP), routes);
  } catch (err) {
    // Пустой catch здесь стоил полутора месяцев немоты: запрос падал 42883 на
    // КАЖДОМ вызове, Кузьмич получал пустую строку и отвечал про безопасность
    // по памяти модели. Отказ обязан называться отказом — и в логе, и В ПРОМПТЕ.
    const code = typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code: unknown }).code) : 'нет кода';
    console.error('[kuzmich] поиск мест не выполнен', {
      code,
      message: err instanceof Error ? err.message : String(err),
    });
    // «Не нашлось» и «не смог посмотреть» — разные вещи, и во втором случае
    // выдумывать координаты нельзя.
    return {
      allPlacesGreen: false,
      text: 'СПРАВОЧНИК МЕСТ НЕДОСТУПЕН: свериться с базой не удалось. Не называй координаты, высоты и опасности по памяти — скажи, что не смог проверить, и предложи связаться с МЧС по 112.',
      places: [],
    };
  }
}

/** Зелёный статус на сегодня: цвет пересчёта зелёный, место не закрыто. */
function placeIsGreenToday(p: PlaceHit): boolean {
  const s = placeStatusFields({
    isOpen: p.is_open, status: p.status, updatedAt: p.status_at,
    outsideKraiSources: isOutsideKraiSources(p.zone), reason: p.status_reason,
  });
  return !s.closed && s.color === 'green';
}

function answer(kindWords: string | null, found: readonly PlaceHit[], routes: ReadonlyArray<{ title: string; description: string }>): PlaceKnowledge {
  return {
    text: blockText(kindWords, found, routes),
    places: found.map((p) => ({ id: p.id, name: p.name, url: placeUrl(p) })),
    // Маршрут без своего места статуса не несёт: если в блоке есть маршруты,
    // зелёный статус мест не доказан.
    allPlacesGreen: found.length > 0 && routes.length === 0 && found.every(placeIsGreenToday),
  };
}

/** Только текст блока — пробе достижимости (`/api/cron/retrieval-probe`). */
export async function searchPlaceKnowledge(question: string): Promise<string> {
  return (await findTurnPlaces(question)).text;
}
