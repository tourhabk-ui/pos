/**
 * Заголовок и описание карточек места и маршрута для поиска — из ФАКТОВ.
 *
 * Срез 02.10 (публичные сигналы, без Search Console): у «Долины гейзеров»
 * title «Долина гейзеров — место на Камчатке» и description из первой фразы
 * очерка («Я спускался в каньон…», 73 знака). Запрос человека звучит иначе:
 * «как добраться», «сезон», «опасно ли», «нужна ли регистрация». Карточка на
 * эти вопросы отвечает блоками «Как добраться», «Сейчас», «Что знать» — а
 * заголовок и сниппет об этом молчали, и в выдаче место проигрывало
 * Википедии и туроператорам.
 *
 * Правило §4.0 здесь главное: в заголовок попадает только то, чем карточка
 * располагает. «Сезон» — если сезон записан; «опасности» — если профиль
 * безопасности их знает или требует регистрацию в МЧС; «как добраться» —
 * всегда, потому что автопуть и пеший путь строятся по координатам, а они у
 * места обязательны. Описание собирается из тех же фактов, и лишь остаток
 * места добирается очерком. Пустые факты не выдумываются: нет сезона — нет
 * слова «сезон».
 */
import { TITLE_LIMIT, BRAND_SUFFIX } from '@/lib/seo/title-fit';
import { metaDescription, META_DESCRIPTION_MAX } from '@/lib/seo/meta-description';
import { placeZoneLabel, routeSeasonLabel } from '@/lib/places/zone-labels';
import { PK, bearingDeg, directionWord } from '@/lib/places/access-text';
import { cityKmRounded } from '@/lib/places/distance-to-city';
import { distanceKm } from '@/lib/geo/kamchatka';

export interface PlaceMetaFacts {
  name: string;
  /** Подпись типа строчными («вулкан», «озеро»); «место» — тип не записан. */
  typeLabel: string | null;
  zone: string | null;
  bestSeason: string | null;
  altitudeM: number | null;
  /** Профиль безопасности знает опасности этого места (измеренные, не шаблон). */
  hazardsRecorded: boolean;
  registrationRequired: boolean;
  /** Реалтайм-статус: закрыто сейчас. null — не записано. */
  isOpen: boolean | null;
  /** Очерк/описание — добирает описание до предела, не сочиняя. */
  essence: string | null;
  /**
   * Ближайшие места — тем же списком и расстоянием, что блок «Рядом» карточки
   * (lib/places/nearby). Добирают описание, когда очерка нет.
   */
  nearby?: ReadonlyArray<{ name: string; km: number }>;
  /** Координаты места (у места они обязательны) — последний запас фактов. */
  lat?: number | null;
  lng?: number | null;
  /**
   * Сколько туров витрины идут к месту (главное место или точка пути —
   * lib/places/place-tours, тот же отбор, что блок «Туры к этому месту»).
   * null / не передано — не прочитано: слова «туры» в заголовке нет (§4.0).
   */
  toursCount?: number | null;
}

/**
 * Короче этого сниппет поисковик дописывает сам — кусками страницы (порог
 * переписи sitemap, `dlen`).
 */
export const PLACE_DESCRIPTION_MIN = 70;

/** Сколько ближайших мест называть в описании — не больше, чем помещается. */
const NEARBY_IN_DESCRIPTION = 3;

export function nearbyDistance(km: number): string {
  return km < 1 ? 'меньше километра' : `${Math.round(km)} км`;
}

/** Хвост-умолчание, когда ни один фактический не поместился. */
export const PLACE_TITLE_FALLBACK = ' — место на Камчатке';

/**
 * Дальше этого «как добраться» в title не ответ: место уже не однодневный
 * подъезд от Петропавловска (GSC 18.11–01.12: Ука 536 км, Икар 318 км,
 * Фусса 385 км). Та же точка и округление, что у placeWhere.
 */
export const PLACE_TITLE_FAR_KM = 150;

/** Из каких ответов складывается хвост заголовка места. */
export function placeTitleTopics(f: Pick<PlaceMetaFacts, 'bestSeason' | 'hazardsRecorded' | 'registrationRequired' | 'toursCount'>): string[] {
  // «туры» — первым: этим словом люди ищут место (план продвижения 10.11:
  // «Авачинский тур», «Курильское озеро экскурсия»), а блок туров на карточке
  // есть. Только когда туры к месту на витрине действительно есть.
  const topics = (f.toursCount ?? 0) > 0 ? ['туры', 'как добраться'] : ['как добраться'];
  if (f.bestSeason) topics.push('сезон');
  if (f.hazardsRecorded || f.registrationRequired) topics.push('опасности');
  return topics;
}

/** Первая буква имени в title — с заглавной («вулкан Фусса» → «Вулкан Фусса»). H1 не трогаем. */
export function placeTitleName(name: string): string {
  const t = name.replace(/\s+/g, ' ').trim();
  if (!t) return t;
  return t.charAt(0).toLocaleUpperCase('ru-RU') + t.slice(1);
}

function placeKmFromPk(lat: number | null | undefined, lng: number | null | undefined): number | null {
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const raw = distanceKm(PK, { lat, lng });
  if (!Number.isFinite(raw)) return null;
  return cityKmRounded(raw);
}

/**
 * Хвосты — по ПРИОРИТЕТУ, не по длине (в отличие от fitTitle): ответ на
 * запрос важнее слова «место», даже если то длиннее и тоже помещается.
 * Не поместился ни один — имя без хвоста.
 * Дальше PLACE_TITLE_FAR_KM км «как добраться» из хвоста убираем: подставляем
 * тип и высоту с карточки, если они есть и не повторяют имя.
 */
export function placeTitle(f: PlaceMetaFacts, limit: number = TITLE_LIMIT): string {
  const name = placeTitleName(f.name);
  const km = placeKmFromPk(f.lat, f.lng);
  const far = km != null && km >= PLACE_TITLE_FAR_KM;
  const topics = far
    ? placeTitleTopics(f).filter((topic) => topic !== 'как добраться')
    : placeTitleTopics(f);
  const withTours = topics[0] === 'туры';
  const rest = withTours ? topics.slice(1) : topics;
  const type = f.typeLabel && f.typeLabel !== 'место' ? f.typeLabel : null;
  const nameHasType = !!(type && startsWithWord(name, type));
  const altitude = f.altitudeM != null && f.altitudeM > 0 ? Math.round(f.altitudeM) : null;
  const farTails = far && topics.length === 0
    ? [
        ...(!nameHasType && type && altitude != null ? [` — ${type}, ${altitude} м`] : []),
        ...(!nameHasType && type ? [` — ${type} на Камчатке`] : []),
        ...(altitude != null ? [`: ${altitude} м`] : []),
      ]
    : [];
  const tails = [
    ...(topics.length ? [`: ${topics.join(', ')}`] : []),
    ...(withTours ? (far ? [': туры'] : [': туры и как добраться', ': туры']) : []),
    ...(!far && rest.length > 1 ? [': как добраться и что знать'] : []),
    ...(!far ? [': как добраться'] : []),
    ...farTails,
    // Имя уже содержит тип («Озеро Икар», «вулкан Фусса») — без хвоста «место».
    ...(far && nameHasType ? [''] : []),
    PLACE_TITLE_FALLBACK,
  ];
  const room = limit - BRAND_SUFFIX.length - name.length;
  return name + (tails.find(t => t.length <= room) ?? '');
}

function sentence(s: string): string {
  const t = s.trim().replace(/\s+/g, ' ');
  if (!t) return '';
  return /[.!?…]$/.test(t) ? t : `${t}.`;
}

/**
 * «, N км по прямой к <стороне> от Петропавловска» — из координат карточки; та
 * же точка отсчёта, округление и румбы, что в composeAccessText. Нет координат
 * или они не числа — ''.
 */
export function placeWhere(lat: number | null | undefined, lng: number | null | undefined): string {
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return '';
  const raw = distanceKm(PK, { lat, lng });
  if (!Number.isFinite(raw)) return '';
  const km = cityKmRounded(raw);
  // Ближе километра — без подписи («0 км» читается как сбой). Ближе 15 км —
  // число без стороны света: на такой дистанции румб ничего не говорит.
  if (km < 1) return '';
  if (km < 15) return `, ${km} км по прямой от Петропавловска`;
  return `, ${km} км по прямой к ${directionWord(bearingDeg(PK, { lat, lng }))} от Петропавловска`;
}

/**
 * Если очерк сам начинается с имени места («Чёртов мост — переход…»), он
 * ведёт описание: шаблонный тип («река на Камчатке») иначе перебивает смысл
 * и обрезает очерк. Путевая заметка, которая с имени не начинается
 * («Я спускался…»), по-прежнему идёт после фактов, а не вперёд.
 */
/** Начинается ли строка с этих слов целиком: «Озеро Икар» с «озеро» — да, «Озерки» — нет. */
function startsWithWord(text: string, prefix: string): boolean {
  const t = text.toLocaleLowerCase('ru-RU');
  const p = prefix.toLocaleLowerCase('ru-RU');
  if (!p || !t.startsWith(p)) return false;
  return t.length === p.length || !/[\p{L}\p{N}]/u.test(t.charAt(p.length));
}

export function placeEssenceDefinesName(name: string, essence: string | null | undefined): string {
  const e = (essence ?? '').replace(/\s+/g, ' ').trim();
  const n = name.replace(/\s+/g, ' ').trim();
  if (e.length < 30 || !n) return '';
  return startsWithWord(e, n) ? e : '';
}

/**
 * Описание: сначала факты, потом очерк — пока помещается. Режется тем же
 * правилом, что и прежде (по предложению или слову, не посреди слова).
 */
export function placeDescription(f: PlaceMetaFacts, max: number = META_DESCRIPTION_MAX): string {
  const type = f.typeLabel && f.typeLabel !== 'место' ? f.typeLabel : null;
  // Подпись зоны (places.zone) из сниппета убрана (28.11): это адрес рассылки
  // тревог, а не район — «avachinsky» ловит всё южнее 55,5°N, и Ксудач (153 км),
  // Кроноцкий вулкан (230 км) читались как «…на Камчатке, Авачинский». Вместо неё —
  // то, что считается из координат карточки, тем же способом и с тем же
  // округлением, что абзац «Как добраться» (composeAccessText): «N км по прямой
  // к <стороне> от Петропавловска». Нет координат — нет подписи.
  const where = placeWhere(f.lat, f.lng);
  const defining = placeEssenceDefinesName(f.name, f.essence);
  if (defining) {
    const lead = /[.!?…]$/.test(defining) ? defining : `${defining}.`;
    const whereClause = where.replace(/^,\s*/, '');
    const withWhere = where && !lead.includes('от Петропавловска')
      ? `${lead} ${whereClause.charAt(0).toLocaleUpperCase('ru-RU')}${whereClause.slice(1)}.`
      : lead;
    // Расстояние добавляем только если влезает целиком — иначе очерк важнее.
    const led = metaDescription(withWhere.length <= max ? withWhere : lead, max);
    // Короче минимума сниппета поисковик перепишет его из страницы — тогда
    // описание собирается из фактов, как без определяющего очерка.
    if (led.length >= PLACE_DESCRIPTION_MIN) return led;
  }
  const facts: string[] = [
    type ? `${f.name} — ${type} на Камчатке${where}.` : `${f.name} — место на Камчатке${where}.`,
  ];
  if (f.altitudeM != null && f.altitudeM > 0) facts.push(`Высота ${Math.round(f.altitudeM)} м.`);
  if (f.bestSeason) facts.push(sentence(`Сезон: ${f.bestSeason}`));
  if (f.isOpen === false) facts.push('Сейчас закрыто.');
  if (f.registrationRequired) facts.push('Нужна регистрация в МЧС.');
  const factsText = facts.join(' ');
  const essence = f.essence ? metaDescription(f.essence, Math.max(0, max - factsText.length - 1)) : '';
  // Очерк короче 30 знаков — обрывок, а не фраза; без него честнее.
  if (essence.length >= 30) return metaDescription(`${factsText} ${essence}`, max);
  return metaDescription(withCardFacts(factsText, f, max), max);
}

/**
 * Очерка нет — описание добирается тем, что есть на карточке, а не сочиняется
 * (14.10). У 111 мест описание снято как путевая заметка (миграция 1247) и
 * переписывается по источникам; до этого сниппет был одной фразой «Моржовый —
 * мыс на Камчатке, Авачинский.» — 43 знака, и поисковик дописывал его сам.
 * Сначала «Рядом» — местами, которые карточка и так называет, с теми же
 * километрами; не хватило до порога — координаты.
 */
function withCardFacts(factsText: string, f: PlaceMetaFacts, max: number): string {
  let text = factsText;
  const near: string[] = [];
  for (const n of (f.nearby ?? []).slice(0, NEARBY_IN_DESCRIPTION)) {
    const candidate = [...near, `${n.name.trim()} — ${nearbyDistance(n.km)}`];
    if (`${factsText} Рядом: ${candidate.join(', ')}.`.length > max) break;
    near.push(candidate[candidate.length - 1]);
  }
  if (near.length > 0) text = `${factsText} Рядом: ${near.join(', ')}.`;
  if (text.length < PLACE_DESCRIPTION_MIN && f.lat != null && f.lng != null
      && Number.isFinite(f.lat) && Number.isFinite(f.lng)) {
    const coords = ` Координаты: ${f.lat.toFixed(4)}, ${f.lng.toFixed(4)}.`;
    if (text.length + coords.length <= max) text += coords;
  }
  return text;
}

/**
 * Служебные фразы карточки (откуда координата, статус предупреждений, баннер
 * снятого описания) — это UI, а не текст о месте. В сниппет и JSON-LD они не
 * входят: иначе поисковик ставит их вместо описания (Долина смерти в выдаче
 * Brave, 02.12).
 */
export const PLACE_SERVICE_SNIPPET_RE =
  /Откуда координата|снята ли она на месте|Предупреждений по месту нет|Серьёзных предупреждений нет|Описание этого места было написано не по источникам|Опасности этого места у нас не записаны/;

export function isPlaceServiceSnippet(text: string | null | undefined): boolean {
  return PLACE_SERVICE_SNIPPET_RE.test(text ?? '');
}

/**
 * Описание места для JSON-LD: сначала свой очерк или описание, обрезанный до
 * лимита сниппета без обрыва слова. Нет своего текста (снят как не по
 * источникам) — посадочная / поисковая строка или факты карточки. Служебные
 * фразы UI в описание не попадают.
 */
export function placeEntityDescription(
  f: PlaceMetaFacts,
  editorial?: { landing?: string | null; search?: string | null } | null,
): string {
  const real = f.essence ? metaDescription(f.essence, META_DESCRIPTION_MAX) : '';
  if (real && !isPlaceServiceSnippet(real)) return real;
  const editorialText = metaDescription(editorial?.landing || editorial?.search || '');
  if (editorialText.length >= 30 && !isPlaceServiceSnippet(editorialText)) return editorialText;
  const facts = placeDescription({ ...f, essence: isPlaceServiceSnippet(f.essence) ? null : f.essence });
  if (facts && !isPlaceServiceSnippet(facts)) return facts;
  return 'Место на Камчатке';
}

export interface RouteMetaFacts {
  title: string;
  zone: string | null;
  distanceKm: number | null;
  /** Как в паспорте: «в одну сторону» / «в обе стороны». Нет — только число. */
  distanceNote?: string | null;
  durationHours: number | null;
  durationDays: number | null;
  elevationGainM: number | null;
  /** easy / medium / hard или свободный текст источника. */
  difficulty: string | null;
  season: string | null;
  mchsRequired: boolean;
  description: string | null;
  /** Охраняемая территория маршрута (kamchatka_routes.park_name), как на карточке. */
  parkName?: string | null;
  /** Высшая точка трека, м (kamchatka_routes.elevation_max_m). */
  elevationMaxM?: number | null;
}

/**
 * Сниппет короче этого — «короткий» (замечание Сыщика 21.11): его добирают
 * поля записи — территория и высшая точка трека. Только поля, ничего от себя.
 */
export const ROUTE_DESCRIPTION_SHORT = 120;

const DIFFICULTY_RU: Record<string, string> = {
  easy: 'лёгкая', medium: 'средняя', hard: 'сложная', extreme: 'экстремальная',
};


function fmtNum(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ',');
}

/** Факты маршрута одной строкой: «12 км · набор 700 м · 6 ч · сложность средняя · сезон лето». */
export function routeFactsLine(f: RouteMetaFacts): string {
  const parts: string[] = [];
  if (f.distanceKm != null && f.distanceKm > 0) {
    const note = (f.distanceNote ?? '').trim();
    parts.push(note ? `${fmtNum(f.distanceKm)} км ${note}` : `${fmtNum(f.distanceKm)} км`);
  }
  if (f.elevationGainM != null && f.elevationGainM > 0) parts.push(`набор ${Math.round(f.elevationGainM)} м`);
  if (f.durationDays != null && f.durationDays > 1) parts.push(`${f.durationDays} дн.`);
  else if (f.durationHours != null && f.durationHours > 0) parts.push(`${fmtNum(f.durationHours)} ч`);
  if (f.difficulty) parts.push(`сложность ${DIFFICULTY_RU[f.difficulty] ?? f.difficulty.toLowerCase()}`);
  // Сезон бывает списком («summer, autumn» — payloadText склеивает массив): переводится каждый.
  // Код без перевода (`all` импорта, #3568) не печатается: «сезон all» — не сезон.
  const season = routeSeasonLabel(f.season);
  if (season) parts.push(`сезон ${season.toLowerCase()}`);
  return parts.join(' · ');
}

/**
 * Начало сниппета — с названия маршрута (SEO-аудит 20.11.2026). Прежде все
 * маршруты начинались одинаково: «Маршрут на Камчатке: 19,6 км · набор 901 м
 * · сложность средняя.» — у 188 страниц, у 162 из них этим сниппет и
 * кончался (описания нет). Для поисковика это шаблон, для человека — ни
 * слова о том, куда маршрут. Название — поле записи, не сочинительство.
 *
 * «Озеро Зелёное — маршрут, Авачинский: …»; без района — «… — маршрут на
 * Камчатке: …». Название уже начинается со слова «маршрут» — район в
 * скобках, без повтора: «Маршрут на вулкан Дыгерен (Западная Камчатка): …».
 */
export function routeDescriptionHead(title: string | null | undefined, zoneLabel: string | null, facts: string): string {
  const name = (title ?? '').replace(/\s+/g, ' ').trim().replace(/[.:;,\s]+$/, '');
  const tail = facts ? `: ${facts}.` : '.';
  if (!name) return `Маршрут на Камчатке${zoneLabel ? `, ${zoneLabel}` : ''}${tail}`;
  if (/^маршрут/i.test(name)) return `${name}${zoneLabel ? ` (${zoneLabel})` : ''}${tail}`;
  return `${name} — маршрут${zoneLabel ? `, ${zoneLabel}` : ' на Камчатке'}${tail}`;
}

export function routeDescription(f: RouteMetaFacts, max: number = META_DESCRIPTION_MAX): string {
  // Код зоны — подписью или никак (04.10, Кайныран: «…на Камчатке, avachinsky.»).
  const zoneLabel = placeZoneLabel(f.zone);
  const mchs = f.mchsRequired ? ' Регистрация в МЧС обязательна.' : '';
  const compose = (facts: string): { text: string; rest: string } => {
    const factsText = `${routeDescriptionHead(f.title, zoneLabel, facts)}${mchs}`;
    const rest = f.description ? metaDescription(f.description, Math.max(0, max - factsText.length - 1)) : '';
    return { text: rest.length >= 30 ? `${factsText} ${rest}` : factsText, rest };
  };
  let out = compose(routeFactsLine(f));
  // С названием впереди полная строка фактов может съесть место под начало
  // описания. Описание есть, а не влезло — факты короче: длина и сложность
  // (аудит 20.11: «название, район, длина, сложность, начало описания»).
  if (f.description && out.rest.length < 30) {
    const compact = compose(routeFactsLine({ ...f, elevationGainM: null, durationHours: null, durationDays: null, season: null }));
    if (compact.rest.length >= 30) out = compact;
  }
  return metaDescription(withRouteRecordFacts(out.text, out.rest, f, max), max);
}

/**
 * Короткий сниппет (описания нет или от него остался обрывок) добирается
 * живыми полями записи маршрута — территорией и высшей точкой трека, если они
 * записаны. Поля нет — ничего не добавляется; название территории, уже
 * стоящее в названии маршрута, не повторяется. Каждая добавка — целиком или
 * никак: обрубок «Территория: Природный па…» хуже короткой строки.
 */
function withRouteRecordFacts(text: string, rest: string, f: RouteMetaFacts, max: number): string {
  if (rest.length >= 30 || text.length >= ROUTE_DESCRIPTION_SHORT) return text;
  const extras: string[] = [];
  const park = (f.parkName ?? '').replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '');
  if (park && !(f.title ?? '').toLowerCase().includes(park.toLowerCase())) {
    extras.push(`Территория: ${park}.`);
  }
  if (f.elevationMaxM != null && Number.isFinite(f.elevationMaxM) && f.elevationMaxM > 0) {
    extras.push(`Высшая точка: ${Math.round(f.elevationMaxM)} м.`);
  }
  let out = text;
  for (const e of extras) {
    if (out.length + 1 + e.length <= max) out = `${out} ${e}`;
  }
  return out;
}
