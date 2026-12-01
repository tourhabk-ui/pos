/**
 * Правило 1в — порядок предложений туров на ОБЩИХ витринах (слово владельца
 * 29.10, «1в 2б 3 да»).
 *
 * Сначала туры со свободной датой — по ближайшему выезду. Затем туры «в
 * любой день сезона», открытые сейчас (слово владельца 16.11 «Выезды
 * первыми», #3476): у них формально свободен любой день, но это не выезд в
 * календаре, и обгонять настоящие выезды они не должны. Остальные (и ничьи
 * по дате) — «жребий дня»: порядок меняется раз в сутки, по календарной дате
 * Камчатки. Жребий воспроизводим: FNV-1a 32 от строки «дата:id» и
 * финальное перемешивание fmix32 (murmur3), а не Math.random и не RANDOM()
 * в SQL. Любой, у кого есть дата и id, повторит порядок сам — значит, его
 * можно проверить, а не поверить ему.
 *
 * Почему fmix32 поверх FNV-1a (ревью 29.10): у туров одной компании id идут
 * подряд (заведены одной миграцией), строки жребия различаются последней
 * цифрой, а голый FNV-1a меняет от неё только младшие биты перед последним
 * умножением — соседние id годами стояли рядом (замер: пары 2k/2k+1 соседи
 * в 41,8% дней при честных ~2,7%), и туры одной компании шли кучей.
 *
 * Чего в порядке НЕТ и быть не должно (CLAUDE.md §0): комиссии платформы,
 * новизны, номера тура как ранга (id — только последний ключ ради
 * устойчивости), длины названия, рейтинга, случайности и цены по умолчанию.
 * Цена и дата — только кнопка, которую нажимает турист, с подписью
 * SORT_CHOICE_NOTE_RU. Правило называется туристу на странице
 * (OFFER_ORDER_NOTE) и кончается фразой «Место в списке не продаётся.».
 * Списки, которые листают сверху вниз (get_tours, каталог Кузьмича, с #3988
 * каталог /catalog, посадочные, /api/tours, Алиса и поиск в шапке), внутри
 * ступени идут кругом компаний (orderOffersByCompanyTurns), и их подпись
 * называет круг (OFFER_ORDER_NOTE_TURNS и короткие варианты).
 *
 * Где правило НЕ действует: список КОМПАНИЙ /operators (по алфавиту,
 * lib/operators/list-query) и своя витрина партнёра — его страница, сайт и
 * виджет (там его закрепление, миграция 1267).
 *
 * «Свободная дата» — одно SQL-условие, lib/tours/nearest-free-date.
 * Этот модуль чистый: без базы, безопасен для клиента.
 *
 * Порядок считается только здесь, в TypeScript, после SQL: второй копии
 * правила в ORDER BY нет. Живых туров на 29.10 — 75, загрузить все и
 * отсортировать в памяти дешевле, чем держать два правила. Потолок — около
 * тысячи живых туров: дальше загрузку всей витрины придётся пересмотреть.
 *
 * Сторож: tests/unit/offer-order.test.ts.
 */

import { kamchatkaDate } from '@/lib/analytics/kamchatka-day';
import { plural } from '@/lib/home/data-freshness';
import { longDay, requestWindow, windowLabel } from '@/lib/tours/request-window';

export const OFFER_ORDER_VERSION = '1v-2026-11-16-any-day';

const encoder = new TextEncoder();

/** FNV-1a 32 бит по байтам UTF-8; результат без знака. */
export function fnv1a32(s: string): number {
  let h = 2166136261;
  for (const b of encoder.encode(s)) {
    h ^= b;
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Финальное перемешивание murmur3 (fmix32): каждый бит входа влияет на все биты выхода. */
export function fmix32(x: number): number {
  let h = x >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Билет жребия: FNV-1a по строке, затем fmix32. */
export function lotOf(s: string): number {
  return fmix32(fnv1a32(s));
}

/** Жребий дня тура: день — 'YYYY-MM-DD' по Камчатке. */
export function tourLot(day: string, tourId: string | number): number {
  return lotOf(`${day}:${String(tourId)}`);
}

/** Жребий дня компании: один билет на компанию, сколько бы туров у неё ни было. */
export function companyLot(day: string, partnerId: string): number {
  return lotOf(`${day}:company:${partnerId}`);
}

/** День правила для момента `now` — календарная дата Камчатки. */
export function offerOrderDay(now: Date = new Date()): string {
  return kamchatkaDate(now);
}

/**
 * День жребия, закреплённый за списком, который листают страницами
 * («Показать ещё», get_tours с offset): страница 2 обязана резаться из того
 * же порядка, что страница 1, иначе после полуночи по Камчатке туры с новых
 * мест 0..49 не приходят никогда (ревью 29.10). Принимается только сегодня
 * или вчера по Камчатке — дальше закреплять нечего, и чужой день не даёт
 * выбрать порядок произвольно. Иначе — сегодня.
 */
export function pinnedOfferDay(requested: string | null | undefined, now: Date = new Date()): string {
  const today = offerOrderDay(now);
  if (typeof requested !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(requested)) return today;
  const yesterday = offerOrderDay(new Date(now.getTime() - 86_400_000));
  return requested === today || requested === yesterday ? requested : today;
}

export interface OfferKeyInput {
  id: string | number;
  /** Ближайшая дата со свободными местами, 'YYYY-MM-DD'; нет — null. */
  nearestFreeDate: string | null;
  /**
   * Тур «в любой день сезона» открыт сейчас (`anyDayOpenSql`,
   * lib/tours/schedule-kind). Обязателен: витрина, которая его не спросила,
   * молча поставила бы такой тур в жребий — передать `null` можно только
   * осознанно, и это «не знаю», а не «нет».
   */
  anyDayOpen: boolean | null;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}/;

/** Дата как ключ: только 'YYYY-MM-DD'; всё прочее — «даты нет», а не ошибка порядка. */
function dayKey(v: string | null | undefined): string | null {
  return typeof v === 'string' && ISO_DAY.test(v) ? v.slice(0, 10) : null;
}

function compareIds(a: string | number, b: string | number): number {
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

/** Ступень тура: 0 — есть свободный выезд, 1 — открыт «в любой день сезона», 2 — остальные. */
export function offerTier(k: OfferKeyInput): 0 | 1 | 2 {
  if (dayKey(k.nearestFreeDate) !== null) return 0;
  return k.anyDayOpen === true ? 1 : 2;
}

/** Компаратор тура: ступень → дата раньше (у выездов) → жребий дня → id числом. */
export function compareTourOffers(day: string): (a: OfferKeyInput, b: OfferKeyInput) => number {
  return (a, b) => {
    const ta = offerTier(a);
    const tb = offerTier(b);
    if (ta !== tb) return ta - tb;
    const da = dayKey(a.nearestFreeDate);
    const db = dayKey(b.nearestFreeDate);
    if (da !== null && db !== null && da !== db) return da < db ? -1 : 1;
    const la = tourLot(day, a.id);
    const lb = tourLot(day, b.id);
    if (la !== lb) return la - lb;
    return compareIds(a.id, b.id);
  };
}

export interface OfferOrderOptions {
  now?: Date;
  /** День правила; задаётся один раз за запрос и передаётся вниз. */
  day?: string;
}

function resolveDay(opts?: OfferOrderOptions): string {
  return opts?.day ?? offerOrderDay(opts?.now ?? new Date());
}

/** Порядок по правилу 1в. Новый массив, вход не меняется. */
export function orderOffers<T extends OfferKeyInput>(rows: readonly T[], opts?: OfferOrderOptions): T[] {
  return [...rows].sort(compareTourOffers(resolveDay(opts)));
}

/**
 * То же правило для строк, у которых ключи названы иначе (`next_open_date`,
 * `nearest_free_date`): ключ достаётся функцией, строка возвращается как была.
 */
export function orderOffersBy<T>(
  rows: readonly T[],
  key: (row: T) => OfferKeyInput,
  opts?: OfferOrderOptions,
): T[] {
  const cmp = compareTourOffers(resolveDay(opts));
  return rows
    .map((row) => ({ row, k: key(row) }))
    .sort((a, b) => cmp(a.k, b.k))
    .map((x) => x.row);
}

export interface CompanyGroup<T> {
  partnerId: string;
  partnerName: string;
  tours: T[];
}

/**
 * Группы по компаниям (карточка места, главная). Компания с датой — выше
 * компании без дат, раньше дата — выше; ничья — жребий дня КОМПАНИИ: у
 * компании с четырьмя турами один билет, а не четыре. Внутри — порядок тура.
 */
export function groupOffersByCompany<T extends OfferKeyInput & { partnerId: string; partnerName: string }>(
  rows: readonly T[],
  opts?: OfferOrderOptions,
): CompanyGroup<T>[] {
  const day = resolveDay(opts);
  const byPartner = new Map<string, CompanyGroup<T>>();
  for (const r of rows) {
    const g = byPartner.get(r.partnerId);
    if (g) g.tours.push(r);
    else byPartner.set(r.partnerId, { partnerId: r.partnerId, partnerName: r.partnerName, tours: [r] });
  }
  const cmpTour = compareTourOffers(day);
  const groups = [...byPartner.values()].map((g) => {
    const tours = [...g.tours].sort(cmpTour);
    const head = tours[0];
    return { group: { ...g, tours }, tier: head ? offerTier(head) : 2, first: dayKey(head?.nearestFreeDate) };
  });
  groups.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.first !== null && b.first !== null && a.first !== b.first) return a.first < b.first ? -1 : 1;
    const la = companyLot(day, a.group.partnerId);
    const lb = companyLot(day, b.group.partnerId);
    if (la !== lb) return la - lb;
    return a.group.partnerId < b.group.partnerId ? -1 : a.group.partnerId > b.group.partnerId ? 1 : 0;
  });
  return groups.map((g) => g.group);
}

/** Круг по компаниям: первый тур каждой группы в порядке групп, затем второй… */
export function roundRobinByCompany<T>(groups: readonly CompanyGroup<T>[]): T[] {
  const out: T[] = [];
  const depth = groups.reduce((m, g) => Math.max(m, g.tours.length), 0);
  for (let i = 0; i < depth; i++) {
    for (const g of groups) if (i < g.tours.length) out.push(g.tours[i]);
  }
  return out;
}

/**
 * Правило 1в по кругу компаний — для списков, которые читают целиком сверху
 * вниз по страницам (get_tours, каталог Кузьмича; с #3988 — каталог /catalog,
 * посадочные, /api/tours). Ступени правила 1в те же
 * и идут друг за другом: выезды, затем «в любой день сезона», затем
 * остальные. Внутри ступени — круг: по одному туру от компании, компании в
 * порядке `groupOffersByCompany` (ближайшая дата компании, ничья — жребий дня
 * компании, один билет на компанию), затем второй тур каждой и так далее.
 *
 * Зачем (бриф 17.11, слово владельца «го»): тур за туром первая страница
 * get_tours по «вулканам» — три тура из четырёх одного гида. Его жребий
 * выпадал раньше, потому что туров у него больше: билет у каждого тура свой.
 * Круг даёт компании одно место за раз, сколько бы туров у неё ни было.
 *
 * Тур без компании — сам себе очередь (`tour:<id>`). Новый массив.
 */
export function orderOffersByCompanyTurns<T>(
  rows: readonly T[],
  key: (row: T) => OfferKeyInput & { partnerId: string | null | undefined },
  opts?: OfferOrderOptions,
): T[] {
  const day = resolveDay(opts);
  const items = rows.map((row) => {
    const k = key(row);
    const pid = typeof k.partnerId === 'string' && k.partnerId.trim() !== '' ? k.partnerId.trim() : `tour:${String(k.id)}`;
    return { row, id: k.id, nearestFreeDate: k.nearestFreeDate, anyDayOpen: k.anyDayOpen, partnerId: pid, partnerName: '' };
  });
  const out: T[] = [];
  for (const tier of [0, 1, 2] as const) {
    const part = items.filter((x) => offerTier(x) === tier);
    if (part.length === 0) continue;
    out.push(...roundRobinByCompany(groupOffersByCompany(part, { day })).map((x) => x.row));
  }
  return out;
}

// ── Подписи ──────────────────────────────────────────────────────────────

export const OFFER_ORDER_NOTE = {
  ru: 'Порядок: сначала туры со свободными местами — по ближайшему выезду; затем туры в любой день сезона; остальные раз в сутки меняются местами по жребию. Место в списке не продаётся.',
  en: 'Order: tours with open seats first, by the nearest departure; then tours running any day of the season; the rest are reshuffled by lot once a day. Positions are not for sale.',
  zh: '排序：有空位的团队游在前，按最近出发日期排列；其次是旺季内每天均可出发的团队游；其余每天抽签调换一次顺序。排名不出售。',
} as const;

/**
 * Подпись для списков туров, которые идут кругом компаний
 * (`orderOffersByCompanyTurns`): каталог /catalog, посадочные страницы
 * запросов и блоки туров посадочных (#3988, аудит сайта 01.12: среди первых
 * 24 карточек каталога 23 были одной компании). Те же ступени правила 1в, и
 * круг назван: внутри ступени компании идут по очереди, по одному туру за
 * круг. Кончается «Место в списке не продаётся.».
 */
export const OFFER_ORDER_NOTE_TURNS = {
  ru: 'Порядок: сначала туры со свободными местами, затем туры в любой день сезона, затем остальные. Внутри каждой части компании идут по кругу, по одному туру за круг; раньше — компания с более близким выездом, при равенстве — по жребию, который меняется раз в сутки. Место в списке не продаётся.',
  en: 'Order: tours with open seats first, then tours running any day of the season, then the rest. Within each part, companies take turns, one tour per turn; a company with an earlier departure goes first, ties are settled by a lot that changes once a day. Positions are not for sale.',
  zh: '排序：先是有空位的团队游，其次是旺季内每天均可出发的团队游，然后是其余。每一部分内各公司轮流出现，每轮一个团队游；出发日期更近的公司在前，相同时按每天更换一次的抽签决定。排名不出售。',
} as const;

/**
 * Короткая подпись к списку кругом компаний — для голоса (Алиса читает
 * список каталога, а он с #3988 идёт кругом). Та же суть, что
 * OFFER_ORDER_NOTE_TURNS, одной фразой.
 */
export const OFFER_ORDER_NOTE_TURNS_SHORT_RU =
  'Порядок: сначала туры со свободными местами, затем в любой день сезона, остальные — по жребию дня; компании идут по очереди, по одному туру. Место в списке не продаётся.';

/**
 * Короткая подпись для списков в чате (Telegram, MAX, веб-чат) и голоса:
 * длинная не помещается в ответ, но правило называется и там (§0).
 */
export const OFFER_ORDER_NOTE_SHORT_RU =
  'Порядок: сначала туры со свободными местами, затем в любой день сезона, остальные — по жребию дня. Место в списке не продаётся.';

/**
 * Список «другие компании на вашу дату» после отказа (этап 4а): порядок
 * КОМПАНИЙ, и первый ключ — места в календаре на дату заявки, а не ближайший
 * выезд вообще.
 */
export const OFFER_ORDER_NOTE_ON_DATE_RU =
  'Компании идут так: сначала те, у кого в календаре есть места на эту дату, затем те, кто выезжает в любой день сезона, затем остальные; внутри каждой группы — жребий дня. Место в списке не продаётся.';

/**
 * Календарь туров (/calendar), панель одного дня: у всех туров в ней есть
 * свободные места на этот день, ближайший выезд у всех один — первый ключ
 * правила 1в их не различает, и порядок даёт жребий дня.
 */
export const OFFER_ORDER_NOTE_DAY_RU =
  'Здесь только туры со свободными местами на этот день. Порядок — жребий дня: раз в сутки туры меняются местами. Место в списке не продаётся.';

/** Карточка места: порядок КОМПАНИЙ. */
export const OFFER_ORDER_NOTE_GROUPED_RU =
  'Компании идут так: сначала те, у кого есть свободные места, — по ближайшему выезду; затем те, кто выезжает в любой день сезона; остальные раз в сутки меняются местами по жребию. Место в списке не продаётся.';

/** Под кнопками сортировки (каталог, карточка маршрута). */
export const SORT_CHOICE_NOTE_RU =
  'Сортировку по цене включаете вы — без неё порядок как выше. Цена сравнивается как записана: за человека, за группу или за день.';

/** Для агента (каталог Кузьмича, get_tours, get_place_info): та же суть одной строкой. */
export const OFFER_ORDER_NOTE_AGENT =
  'Порядок туров — правило платформы: сначала со свободными местами по ближайшей дате, затем туры в любой день сезона, остальные раз в сутки по жребию; не «лучшие» и не «рекомендуемые». Место в списке не продаётся.';

/**
 * Для агента, когда список идёт кругом компаний (`orderOffersByCompanyTurns`:
 * get_tours и каталог Кузьмича). Та же суть, что OFFER_ORDER_NOTE_AGENT, и
 * круг назван: агент, видящий подряд туры разных компаний, не должен читать
 * это как «лучшие».
 */
export const OFFER_ORDER_NOTE_AGENT_TURNS =
  'Порядок туров — правило платформы: сначала со свободными местами по ближайшей дате, затем туры в любой день сезона, остальные раз в сутки по жребию; внутри каждой части по одному туру от компании за круг; не «лучшие» и не «рекомендуемые». Место в списке не продаётся.';

/** «2 предложения от 2 компаний», «1 предложение от 1 компании», «21 предложение от 21 компании». */
export function offersSummary(tours: number, companies: number): string {
  return `${tours} ${plural(tours, 'предложение', 'предложения', 'предложений')} от ${companies} ${plural(companies, 'компании', 'компаний', 'компаний')}`;
}

// ── Фраза о датах ────────────────────────────────────────────────────────

export interface DatesPhraseInput {
  nearestFreeDate: string | null;
  /** Ведёт ли тур календарь (keepsScheduleSql); null — не прочитано. */
  keepsSchedule: boolean | null;
  season_start: string | null;
  season_end: string | null;
  duration_type: string | null;
  multi_day_count: number | null;
  duration_hours: number | null;
}

/**
 * Одна строка о датах тура для списков. Пять исходов: даты не загрузились;
 * есть свободная дата; даты по заявке в сезон; даты по заявке без сезона;
 * календарь есть, но на открытые даты мест нет (§4.0: это не «даты не
 * записаны»).
 */
export function offerDatesPhrase(t: DatesPhraseInput, today: string, datesState: 'ok' | 'failed'): string {
  if (datesState === 'failed') return 'даты не загрузились';
  const d = dayKey(t.nearestFreeDate);
  if (d) return `ближайшая дата со свободными местами — ${longDay(d)}`;
  if (t.keepsSchedule === false) {
    const w = requestWindow({
      season_start: t.season_start, season_end: t.season_end,
      duration_type: t.duration_type, multi_day_count: t.multi_day_count, duration_hours: t.duration_hours,
    }, today);
    return w.kind === 'season'
      ? `даты по заявке, ${windowLabel(w)}`
      : 'даты не записаны — оператор подтвердит дату по заявке';
  }
  if (t.keepsSchedule === true) return 'на открытые даты мест нет';
  return 'даты не загрузились';
}
