/**
 * Единый словарь подписей тура — ОДИН источник на всю платформу.
 *
 * Повод (аудит 2026-08-03). `ACTIVITY_LABELS` был скопирован в 12 файлов, и
 * копии РАЗОШЛИСЬ — один и тот же тур подписывался по-разному в зависимости от
 * страницы:
 *   • `boat_trip` — пять вариантов: «Сплав», «Сплав / лодка», «Морская
 *     прогулка», «Морские туры», «Морской тур». Два из них — «Сплав» —
 *     сталкивались с `rafting`, то есть морская прогулка выдавалась за сплав;
 *   • `rafting` — «Рафтинг» либо «Сплав». Для тура по Быстрой «Рафтинг» —
 *     прямая неправда: это спокойный семейный сплав, не спортивный рафтинг
 *     (см. миграцию 802);
 *   • `thermal` — четыре варианта; `skiing`/`ski`, `photo`/`photography`,
 *     `hiking`/`trekking` — дубли ключей;
 *   • в одной из копий подпись была набрана вперемешку кириллицей и латиницей
 *     («Фototур») — такое не находится поиском и не читается голосом.
 *
 * Ключи ниже — то, что реально встречается в `operator_tours.activity_type`
 * (`boat_trip`, `eco`, `fishing`, `helicopter`, `rafting`, `trekking`) плюс
 * значения, использовавшиеся в UI. Ничего не выдумано: подписи взяты из
 * CLAUDE.md (§2 чип «Сплав» → rafting, §11 «вертолётная экскурсия») и из
 * существующих формулировок.
 */

/** Тип активности тура → человеческая подпись. */
export const ACTIVITY_LABELS: Record<string, string> = {
  trekking:      'Треккинг',
  fishing:       'Рыбалка',
  thermal:       'Термальные источники',
  helicopter:    'Вертолётная экскурсия',
  boat_trip:     'Морская прогулка',
  bears:         'Наблюдение за медведями',
  rafting:       'Сплав',
  snowmobile:    'Снегоходный тур',
  volcano:       'Восхождение на вулкан',
  eco:           'Экотуризм',
  diving:        'Дайвинг',
  horseback:     'Конный маршрут',
  jeep_safari:   'Джип-сафари',
  skiing:        'Лыжи и скитур',
  kayak:         'Байдарки',
  photography:   'Фототур',
  birdwatching:  'Орнитология',
  cultural:      'Культурный тур',
  winter_hiking: 'Зимний поход',
  surf:          'Сёрфинг',
  // Встречаются у МАРШРУТОВ как занятие и торчали на плитках сырым словом
  // («geyser», «wildlife» — карточка «Похожих», 13.12).
  geyser:        'Гейзеры',
  // «Курильское озеро» в каталоге маршрутов стояло с сырым `wildlife` (13.12).
  wildlife:      'Дикая природа',
  // Встречаются у МАРШРУТОВ (kamchatka_routes.activity_type), не только у туров.
  hiking:        'Пеший поход',
  ski:           'Лыжи',
  sightseeing:   'Обзорная экскурсия',
  other:         'Маршрут',
};

/**
 * Синонимы типов у МАРШРУТОВ (kamchatka_routes.activity_type и фильтр
 * /routes): другое написание того же вида, не другой вид. Подпись и значок
 * берутся у канонического ключа — чтобы «bear_watching» не шёл сырым
 * словом там, где «bears» подписан по-русски (12.10, единый словарь значков).
 */
export const ACTIVITY_ALIASES: Record<string, string> = {
  bear_watching: 'bears',
  jeep:          'jeep_safari',
  photo:         'photography',
};

/** Канонический ключ типа: синоним → основной, остальное как есть. */
export function canonicalActivity(type: string): string {
  return ACTIVITY_ALIASES[type] ?? type;
}

/**
 * Все написания вида в базе: канонический ключ и его синонимы. Фильтр по
 * виду сравнивает `activity_type` со всеми ими: кнопка «Джип-сафари»
 * (`jeep_safari`) находит и туры, записанные как `jeep` (календарь, 16.11:
 * кнопка «Джип-тур» искала `jeep`, а туры записаны `jeep_safari`).
 */
export function activitySpellings(activity: string): string[] {
  const canon = canonicalActivity(activity);
  return [canon, ...Object.keys(ACTIVITY_ALIASES).filter((k) => ACTIVITY_ALIASES[k] === canon)];
}

/** Категории маршрутов, у которых занятие названо другим словом, чем в словаре. */
const ACTIVITY_ROUTE_CATEGORIES: Record<string, string[]> = {
  thermal:   ['hot_spring'],
  boat_trip: ['sea_cruise'],
};

/**
 * Категории, по которым маршрут БЕЗ записанного занятия относится к виду.
 * Плитка каталога в этом случае подписана категорией, и фильтр обязан искать
 * так же: 01.01 «Треккинг» находил 83 маршрута, а ещё 193 с той же подписью
 * на плитке терял.
 */
export function activityRouteCategories(activity: string): string[] {
  return [...activitySpellings(activity), ...(ACTIVITY_ROUTE_CATEGORIES[canonicalActivity(activity)] ?? [])];
}

/**
 * Подпись вида, только если вид есть в словаре; неизвестный ключ — null, а
 * не служебное слово («horseback» стояло сырым в календаре, 16.11).
 */
export function knownActivityLabel(type: string | null | undefined, short = false): string | null {
  if (!type) return null;
  const key = canonicalActivity(type);
  if (!(key in ACTIVITY_LABELS)) return null;
  return short ? (ACTIVITY_SHORT[key] ?? ACTIVITY_LABELS[key]) : ACTIVITY_LABELS[key];
}

/**
 * Короткие подписи — для чипов на плитке каталога, где длинная не помещается.
 * Это ВТОРОЙ РЕГИСТР одного словаря, а не вторая правда: смысл совпадает с
 * полной подписью. Нет короткой — берём полную.
 */
export const ACTIVITY_SHORT: Record<string, string> = {
  thermal:     'Термальные',
  helicopter:  'Вертолёт',
  bears:       'Медведи',
  snowmobile:  'Снегоход',
  boat_trip:   'Море',
  volcano:     'Вулкан',
  photography: 'Фото',
  winter_hiking: 'Зимний поход',
};

/** Тип локации тура → подпись. */
export const LOCATION_LABELS: Record<string, string> = {
  mountain:   'Горы',
  volcano:    'Вулканы',
  hot_spring: 'Горячие источники',
  lake:       'Озёра',
  sea:        'Море',
  river:      'Реки',
  forest:     'Тайга',
  coast:      'Побережье',
  geyser:     'Гейзеры',
};

/**
 * Сложность: подпись + семантический токен цвета (никогда не хардкод-hex).
 * `moderate` и `expert` — синонимы, встречались в отдельных копиях словаря.
 *
 * ── Что нашлось 19.09 ─────────────────────────────────────────────────────
 *
 * В колонке `difficulty` (varchar) живут СЕМЬ написаний, и берутся они из трёх
 * разных словарей нашего же кода:
 *
 *   lib/ai/image-tagger.ts    easy | moderate | extreme
 *   lib/planner/engine.ts     easy | moderate | hard
 *   lib/services/tours        easy | medium | hard | extreme
 *   lib/safety/tour-risk.ts   высокий риск: hard | difficult | extreme | expert
 *
 * Этот словарь знал пять и не знал `extreme` и `difficult` — при том что
 * САМ модуль риска считает оба высоким риском. Подсчёт по репозиторию:
 * `easy` 49, `hard` 16, `medium` 13, `moderate` 9, `extreme` 4.
 *
 * Цена пробела видна на карточке маршрута, а это главная инструкция туриста:
 * бейдж сложности рисовался без запаса (`MAP[x]` без `?? x`), и у маршрута с
 * `extreme` он выходил ПУСТЫМ — цветная плашка без слова. Пустая плашка
 * читается как «ничего особенного» ровно там, где написано «экстремальный».
 *
 * Добавлены оба недостающих написания. Слова не придуманы: `extreme` берёт
 * подпись `expert` (тот же ярус у tour-risk) и короткое слово
 * «Экстремальный», которое уже есть в шкале мест; `difficult` — полный
 * синоним `hard`.
 *
 * Различать `hard` и `extreme` ЦВЕТОМ — решение владельца, не моё: сейчас оба
 * `--danger`, как и `expert`. Придумать им разные оттенки значило бы завести
 * новое правило безопасности без того, кто его принял.
 */
export const DIFFICULTY_LABELS: Record<string, { label: string; short: string; color: string }> = {
  easy:      { label: 'Подходит новичкам',  short: 'Лёгкий',        color: 'var(--success)' },
  medium:    { label: 'Средняя сложность',  short: 'Средний',       color: 'var(--warning)' },
  moderate:  { label: 'Средняя сложность',  short: 'Средний',       color: 'var(--warning)' },
  hard:      { label: 'Требует подготовки', short: 'Сложный',       color: 'var(--danger)' },
  difficult: { label: 'Требует подготовки', short: 'Сложный',       color: 'var(--danger)' },
  expert:    { label: 'Только с опытом',    short: 'Экспертный',    color: 'var(--danger)' },
  extreme:   { label: 'Только с опытом',    short: 'Экстремальный', color: 'var(--danger)' },
};

/** Короткая подпись сложности для чипа. Неизвестное — как есть (§8). */
export function difficultyLabel(level: string | null | undefined, short = false): string {
  if (!level) return '';
  const d = DIFFICULTY_LABELS[level];
  if (!d) return level;
  return short ? d.short : d.label;
}

/**
 * Цвет сложности. Неизвестное написание — НЕЙТРАЛЬНЫЙ токен, а не `undefined`.
 *
 * Прежде карточка маршрута подставляла `MAP[x]` прямо в `color-mix(in srgb,
 * ... )`; для незнакомого написания туда уходило `undefined`, выражение
 * становилось невалидным и плашка теряла и цвет, и рамку. То есть у самого
 * опасного маршрута бейдж выглядел бледнее, чем у лёгкого.
 */
export function difficultyColor(level: string | null | undefined): string {
  if (!level) return 'var(--text-secondary)';
  return DIFFICULTY_LABELS[level]?.color ?? 'var(--text-secondary)';
}

/** Единица цены. Полная форма — для карточки, короткая — для плитки каталога. */
export const PRICE_UNIT_LABELS: Record<string, string> = {
  per_person:         'за человека',
  per_tour:           'за группу',
  per_day_per_person: 'за чел./день',
};

export const PRICE_UNIT_SHORT: Record<string, string> = {
  per_person:         '/чел.',
  per_tour:           '/группа',
  per_day_per_person: '/чел. в день',
};

/**
 * Подпись активности. Неизвестный тип возвращаем как есть — честнее показать
 * сырое значение, чем выдумать перевод (§8); заодно видно, что словарь отстал.
 */
export function activityLabel(type: string | null | undefined, short = false): string {
  if (!type) return '';
  const key = canonicalActivity(type);
  if (short) return ACTIVITY_SHORT[key] ?? ACTIVITY_LABELS[key] ?? type;
  return ACTIVITY_LABELS[key] ?? type;
}

/**
 * Подпись вида для плитки МАРШРУТА: по-русски всегда. Неизвестный тип с
 * латинским «сырым» ключом (geyser, wildlife, horseback…) на плитке не
 * показываем — там «Маршрут»; русское слово записи (как у категорий каталога)
 * остаётся как есть.
 */
export function routeKindLabel(type: string | null | undefined): string {
  const raw = activityLabel(type);
  if (!raw) return 'Маршрут';
  return /[A-Za-z_]/.test(raw) && !/[А-Яа-яЁё]/.test(raw) ? 'Маршрут' : raw;
}

export function locationLabel(type: string | null | undefined): string {
  if (!type) return '';
  return LOCATION_LABELS[type] ?? type;
}

/**
 * Подпись для поверхностей, где в одном списке лежат и туры, и места (корзина):
 * сначала пробуем тип активности, затем тип локации, иначе — как есть.
 */
export function anyTypeLabel(type: string | null | undefined): string {
  if (!type) return '';
  return ACTIVITY_LABELS[canonicalActivity(type)] ?? LOCATION_LABELS[type] ?? type;
}

export function priceUnitLabel(unit: string | null | undefined, short = false): string {
  const dict = short ? PRICE_UNIT_SHORT : PRICE_UNIT_LABELS;
  return dict[unit ?? ''] ?? (short ? '/чел.' : 'за человека');
}
