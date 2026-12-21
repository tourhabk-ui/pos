/**
 * ПОИСК · фильтр-поиск публичного каталога туров (operator_tours).
 *
 * Часть движка «Поиск» (`lib/search`). Консолидация июль 2026: перемещено из
 * `lib/tours/marketplace-query.ts` без изменения поведения.
 *
 * Потребители:
 *   - GET /api/hub/marketplace/tours (клиентские рефетчи при смене фильтров);
 *   - app/catalog/page.tsx и app/marketplace/page.tsx (серверный первый рендер).
 */

import { searchTerms } from '@/lib/search/query-words';
import { fuzzyMatchSql, normRu } from '@/lib/search/fuzzy';
import { nearestFreeDateSql } from '@/lib/tours/nearest-free-date';
import { freeSlotsSql, occupiedOnDaySql } from '@/lib/bookings/occupancy';
import { computeTourPartyBuckets, type PartySizeBucket } from '@/lib/search/catalog-facets';
import { anyDayOpenSql } from '@/lib/tours/schedule-kind';
import { keepsScheduleSql } from '@/lib/tours/schedule';
import { compareTourOffers, offerOrderDay, orderOffersByCompanyTurns, pinnedOfferDay } from '@/lib/tours/offer-order';
import { z } from 'zod';
import { unstable_cache } from 'next/cache';
import { pool } from '@/lib/db-pool';
import { tourHeroImageSql } from '@/lib/tours/hero-image';
import { publicTourSql } from '@/lib/tours/public-visibility';

export const MarketplaceToursQuerySchema = z.object({
  search:        z.string().max(200).optional(),
  activity_type: z.string().max(60).optional(),
  location_type: z.string().max(60).optional(),
  // «Новые» (recent) сняты правилом 1в (слово владельца 29.10): новизна в
  // порядок не входит. Старые ссылки `?sort=recent` не ломаются — идут как
  // порядок по правилу.
  sort:          z.enum(['recommended', 'price_asc', 'price_desc', 'recent']).default('recommended')
                   .transform((s) => (s === 'recent' ? 'recommended' : s)),
  difficulty:    z.enum(['easy', 'medium', 'hard']).optional(),
  duration_type: z.enum(['day', 'half_day', 'multi_day']).optional(),
  price_min:        z.coerce.number().min(0).optional(),
  price_max:        z.coerce.number().min(0).optional(),
  has_availability: z.union([z.boolean(), z.enum(['1', 'true', '0', 'false'])])
                      .transform((v) => v === true || v === '1' || v === 'true')
                      .optional(),
  exclude:          z.string().max(120).optional(),
  operator_id:      z.string().max(80).optional(),
  id:            z.coerce.number().int().optional(),
  limit:         z.coerce.number().int().min(1).max(100).default(50),
  offset:        z.coerce.number().int().min(0).default(0),
  // День жребия первой страницы (ревью 29.10): «Показать ещё» режет страницу
  // из того же порядка. Принимается только сегодня/вчера по Камчатке
  // (pinnedOfferDay), иначе — сегодня.
  day:           z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export type MarketplaceToursFilters = z.infer<typeof MarketplaceToursQuerySchema>;

export interface MarketplaceTourRow {
  id: number;
  /** Адрес карточки (ЧПУ, миграция 1114); null — ссылка по числу. */
  slug: string | null;
  title: string;
  description: string;
  short_description: string | null;
  base_price: number;
  price_old: number | null;
  price_unit: string | null;
  activity_type: string;
  location_type: string;
  location_name: string | null;
  tour_image: string | null;
  /** Обезличенные бакеты числа участников (вычисляются на сервере; сырая вместимость на клиент не уходит). */
  party_buckets?: PartySizeBucket[];
  duration_hours: number | null;
  duration_type: string | null;
  multi_day_count: number | null;
  difficulty: string | null;
  included: string[] | null;
  season_start: string | null;
  season_end: string | null;
  operator_name: string;
  operator_id: string;
  /**
   * `partners.is_verified` как есть: true — проверен, false — нет, null — в
   * записи не установлено. Карточка каталога пишет «проверен» ТОЛЬКО при true
   * (§4.0): безусловная отметка была бы обещанием без источника.
   */
  operator_verified: boolean | null;
  /** partners.slug / partners.is_public — страница оператора; закрыта или без адреса — имя текстом (13.10). */
  operator_slug: string | null;
  operator_public: boolean | null;
  bookings_count: number;
  has_availability: boolean;
  /** Ближайшая дата со свободными местами ('YYYY-MM-DD'); нет — null. Ключ правила 1в. */
  nearest_free_date: string | null;
  /** Тур «в любой день сезона» открыт сейчас (`anyDayOpenSql`). Ключ правила 1в. */
  any_day_open: boolean | null;
  /** Тур ведёт календарь (`keepsScheduleSql`): строка о датах на карточке, не порядок. */
  keeps_schedule: boolean | null;
}

export interface MarketplaceToursResult {
  tours: MarketplaceTourRow[];
  /** Сколько туров прошло фильтры — для «показано N из M». */
  total: number;
  /** День правила 1в (дата Камчатки), по которому выстроен жребий. */
  day?: string;
}

/**
 * «У тура есть свободные даты» — одно условие для витрин (ленты площадок).
 *
 * С 29.10 каталог и главная (app/_home/data.ts, fetchPlates) берут саму
 * ближайшую свободную дату (nearestFreeDateSql) — по ней строится порядок, а
 * «даты есть» выводится из неё: то же условие, без второго подзапроса. Первая
 * редакция П4 (24.09) держала там ручную копию этого EXISTS — правка условия
 * здесь развела бы витрины для одного и того же тура, как с «13 турами»
 * (#1780). Сторож: tests/unit/home-plates-tours.test.ts.
 *
 * Алиас тура — `ot` (как у листинга каталога).
 *
 * С 29.10 (правило 1в) условие — та же «ближайшая свободная дата», по которой
 * строится порядок витрин (lib/tours/nearest-free-date): «сегодня» по Камчатке,
 * горизонт в год, вместимость не больше `max_participants`. До этого здесь
 * была своя копия по `CURRENT_DATE` без потолка мест, и тур мог быть «с
 * датами» в каталоге и «без дат» в каталоге Кузьмича.
 */
export function hasAvailabilitySql(): string {
  return `(${nearestFreeDateSql('ot')} IS NOT NULL)`;
}

export async function queryMarketplaceTours(filters: MarketplaceToursFilters): Promise<MarketplaceToursResult> {
  const {
    search, activity_type, location_type, sort,
    difficulty, duration_type, price_min, price_max,
    has_availability, exclude, operator_id,
    id, limit, offset, day: requestedDay,
  } = filters;

  const selectFields = `
      ot.id,
      ot.slug,
      ot.title,
      ot.description,
      ot.short_description,
      ot.base_price,
      ot.price_old,
      ot.price_unit,
      ot.activity_type,
      ot.location_type,
      ot.location_name,
      -- Главный кадр — первый кадр галереи, как в карточке тура (lib/tours/hero-image).
      ${tourHeroImageSql('ot')} AS tour_image,
      ot.min_participants,
      ot.max_participants,
      (SELECT MAX(${freeSlotsSql('ta_mf', 'ot', 'occ_mf.taken')})
         FROM tour_availability ta_mf
         CROSS JOIN LATERAL (${occupiedOnDaySql({ booking: 'ob_mf', day: 'ta_mf.date', tourId: 'ta_mf.operator_tour_id' })}) occ_mf
        WHERE ta_mf.operator_tour_id = ot.id
          AND ta_mf.date >= (NOW() AT TIME ZONE 'Asia/Kamchatka')::date
          AND ta_mf.date <= (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + INTERVAL '1 year'
          AND COALESCE(ta_mf.is_cancelled, false) = false
          AND ta_mf.deleted_at IS NULL
          AND ${freeSlotsSql('ta_mf', 'ot', 'occ_mf.taken')} > 0) AS max_free_spots,
      ot.duration_hours,
      ot.duration_type,
      ot.multi_day_count,
      ot.difficulty,
      ot.included,
      ot.season_start,
      ot.season_end,
      p.name as operator_name,
      p.id as operator_id,
      p.is_verified as operator_verified,
      p.slug as operator_slug,
      p.is_public as operator_public,
      COUNT(ob.id)::INT as bookings_count,
      -- Ключ порядка (правило 1в) и «есть даты» — одно условие,
      -- lib/tours/nearest-free-date: has_availability выводится из него в TS.
      ${nearestFreeDateSql('ot')} AS nearest_free_date, ${anyDayOpenSql('ot')} AS any_day_open,
      -- Ведёт ли тур календарь: без него и без окна сезона карточка пишет
      -- «Любая дата — места подтвердит оператор» (слово владельца 02.12 «1»).
      ${keepsScheduleSql('ot.id')} AS keeps_schedule`;

  const from = `
    FROM operator_tours ot
    JOIN partners p ON ot.operator_id = p.id
    LEFT JOIN operator_bookings ob ON ob.operator_tour_id = ot.id`;

  // Живой тур витрины — шлюз publicTourSql: одно условие на листинг, сводку
  // (queryCatalogSummary), главную и витрину компаний. Две копии условия дали
  // бы герою «8 туров», а сетке другое число, как уже было с константой
  // «13 туров» (#1780). До 15.10 здесь жил второй канон того же правила —
  // LIVE_TOUR_CONDITIONS с теми же тремя флагами; два канона расходятся при
  // первой правке одного из них, поэтому он снят (находка аудита 15.10 P1-04).
  const conditions: string[] = [publicTourSql('ot')];
  const params: unknown[] = [];
  let idx = 1;

  if (id != null) {
    conditions.push(`ot.id = $${idx++}`);
    params.push(id);
  }
  if (activity_type) {
    conditions.push(`ot.activity_type = $${idx++}`);
    params.push(activity_type);
  }
  if (location_type) {
    conditions.push(`ot.location_type = $${idx++}`);
    params.push(location_type);
  }
  if (difficulty) {
    conditions.push(`ot.difficulty = $${idx++}`);
    params.push(difficulty);
  }
  if (duration_type) {
    conditions.push(`ot.duration_type = $${idx++}`);
    params.push(duration_type);
  }
  if (price_min != null) {
    conditions.push(`ot.base_price >= $${idx++}`);
    params.push(price_min);
  }
  if (price_max != null) {
    conditions.push(`ot.base_price <= ${idx++}`);
    params.push(price_max);
  }
  if (has_availability) {
    conditions.push(hasAvailabilitySql());
  }
  if (operator_id) {
    conditions.push(`ot.operator_id = ${idx++}`);
    params.push(operator_id);
  }
  if (exclude) {
    const excl = exclude.split(',').map((s) => s.trim()).filter(Boolean);
    if (excl.includes('helicopter')) {
      conditions.push(`(ot.activity_type IS DISTINCT FROM 'helicopter' AND ot.title NOT ILIKE '%вертол%')`);
    }
    if (excl.includes('hard_climb')) {
      conditions.push(`ot.difficulty IS DISTINCT FROM 'hard'`);
    }
  }
  if (search) {
    // Плюс нечётко по словам в названии (lib/search/fuzzy, 21.11): и/ы, е/ё/э,
    // опечатки. Нечёткая ветка требует все слова запроса.
    const norms = searchTerms(search).map(normRu);
    const fuzzy = norms.map((_, i) => fuzzyMatchSql('ot.title', `$${idx + 1 + i}`)).join(' AND ');
    conditions.push(`(ot.title ILIKE $${idx} OR ot.description ILIKE $${idx}${norms.length ? ` OR (${fuzzy})` : ''})`);
    params.push(`%${search}%`, ...norms);
    idx += 1 + norms.length;
  }

  const where = `WHERE ${conditions.join(' AND ')}`;

  // Порядок — правило 1в, в TypeScript (lib/tours/offer-order), а не в
  // ORDER BY: второй копии правила в SQL нет. До 29.10 здесь стояло
  // `has_availability DESC, created_at DESC` — новизна поднимала свежие туры,
  // и «показано 50» резало хвост без продолжения. Живых туров на витрине —
  // десятки, загрузить все и отрезать страницу в памяти дешевле, чем держать
  // два правила.
  const dataQuery = `
    SELECT ${selectFields} ${from} ${where}
    GROUP BY ot.id, p.id`;

  const day = pinnedOfferDay(requestedDay);
  type RawMarketplaceTourRow = MarketplaceTourRow & {
    min_participants?: number | null;
    max_participants?: number | null;
    max_free_spots?: number | null;
  };
  const { rows } = await pool.query<RawMarketplaceTourRow>(dataQuery, params);
  const sanitized: MarketplaceTourRow[] = rows.map(
    ({ min_participants, max_participants, max_free_spots, ...publicRow }) => {
      const hasAvailability = publicRow.nearest_free_date != null;
      return {
        ...publicRow,
        has_availability: hasAvailability,
        party_buckets: computeTourPartyBuckets({
          minParticipants: min_participants,
          maxParticipants: max_participants,
          maxFreeSpots: max_free_spots,
          keepsSchedule: publicRow.keeps_schedule,
          hasAvailability,
          anyDayOpen: publicRow.any_day_open,
        }),
      };
    },
  );
  const all = orderMarketplaceTours(sanitized, sort, day);

  return {
    tours: all.slice(offset, offset + limit),
    total: all.length,
    day,
  };
}

/**
 * Порядок выдачи каталога. `recommended` — правило 1в кругом компаний
 * (`orderOffersByCompanyTurns`, как get_tours и каталог Кузьмича): ступени
 * правила те же, внутри ступени — по одному туру от компании за круг (#3988:
 * среди первых 24 карточек 23 были одной компании — у неё много туров с
 * местами на сегодня). Подпись на странице — OFFER_ORDER_NOTE_TURNS. Цена —
 * только когда её выбрал турист (кнопка с подписью SORT_CHOICE_NOTE_RU), и
 * равные цены идут правилом 1в, а не по названию. Цена без записи (null) — в
 * конце при любом направлении: «не знаем» не дешевле и не дороже.
 */
export function orderMarketplaceTours<T extends { id: number | string; base_price: number | string | null; nearest_free_date: string | null; any_day_open?: boolean | null; operator_id?: string | null }>(
  rows: readonly T[],
  sort: MarketplaceToursFilters['sort'],
  day: string,
): T[] {
  const rule = compareTourOffers(day);
  const byRule = (a: T, b: T) => rule(
    { id: a.id, nearestFreeDate: a.nearest_free_date, anyDayOpen: a.any_day_open ?? null },
    { id: b.id, nearestFreeDate: b.nearest_free_date, anyDayOpen: b.any_day_open ?? null },
  );
  const price = (r: T): number | null => {
    if (r.base_price == null) return null;
    const n = Number(r.base_price);
    return Number.isFinite(n) ? n : null;
  };
  if (sort === 'price_asc' || sort === 'price_desc') {
    const dir = sort === 'price_asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const pa = price(a);
      const pb = price(b);
      if ((pa === null) !== (pb === null)) return pa === null ? 1 : -1;
      if (pa !== null && pb !== null && pa !== pb) return (pa - pb) * dir;
      return byRule(a, b);
    });
  }
  return orderOffersByCompanyTurns(
    rows,
    (r) => ({ id: r.id, nearestFreeDate: r.nearest_free_date, anyDayOpen: r.any_day_open ?? null, partnerId: r.operator_id }),
    { day },
  );
}

/**
 * Вариант для серверного рендера листинга: кэш 600с на комбинацию фильтров.
 * Поисковые запросы идут мимо кэша — множество ключей не ограничено.
 */
export async function queryMarketplaceToursForPage(filters: MarketplaceToursFilters): Promise<MarketplaceToursResult> {
  if (filters.search) return queryMarketplaceTours(filters);
  return unstable_cache(
    () => queryMarketplaceTours(filters),
    // v2: строка получила operator_verified (аудит П5); v3 — operator_slug и
    // operator_public (ссылка на страницу оператора, 13.10). Смена формы
    // строки — смена ключа, иначе кэш 600с отдаёт карточке строки без поля.
    // v4 — правило 1в (29.10): строка несёт nearest_free_date, а в ключе стоит
    // день Камчатки — иначе после полуночи до 10 минут стоял бы вчерашний жребий.
    // v5 — строка несёт any_day_open (#3476, тур «в любой день сезона»).
    // v6 — порядок по умолчанию идёт кругом компаний (#3988): иначе до 10
    // минут после выката отдавался бы прежний порядок под новой подписью.
    // v7 — строка несёт keeps_schedule (02.12): без поля карточка не знала
    // бы, что тур принимает любую дату, и до 10 минут писала прежнее.
    // v8 — max_participants снят из публичной строки, добавлены обезличенные party_buckets.
    ['marketplace-tours-query-v8', offerOrderDay(), JSON.stringify(filters)],
    { revalidate: 600 }
  )();
}

/**
 * Сводка витрины для первого экрана каталога: сколько живых туров, от какой
 * цены и сколько по каждому направлению. Считается на сервере одним запросом
 * без фильтров — чтобы в первом кадре стояло число из данных, а не «—» до
 * второго клиентского запроса и не константа (аудит П5, #130/#137).
 *
 * Направления без единого тура сюда не попадают по построению (GROUP BY по
 * существующим турам): мёртвых чипов витрина нарисовать не может.
 */
export interface CatalogSummary {
  total: number;
  /** null — туров нет, минимальной цены не существует. */
  minPrice: number | null;
  byActivity: { activity_type: string; count: number }[];
}

export async function queryCatalogSummary(): Promise<CatalogSummary> {
  const { rows } = await pool.query<{ activity_type: string | null; n: number; min_price: string | number | null }>(
    `SELECT ot.activity_type, COUNT(*)::INT AS n, MIN(ot.base_price) AS min_price
       FROM operator_tours ot
       JOIN partners p ON ot.operator_id = p.id
      WHERE ${publicTourSql('ot')}
      GROUP BY ot.activity_type
      ORDER BY n DESC, ot.activity_type ASC`,
  );
  return summarizeCatalogRows(rows);
}

/** Чистая свёртка строк GROUP BY — отдельно, чтобы её держал тест без БД. */
export function summarizeCatalogRows(
  rows: { activity_type: string | null; n: number; min_price: string | number | null }[],
): CatalogSummary {
  let total = 0;
  let minPrice: number | null = null;
  const byActivity: CatalogSummary['byActivity'] = [];
  for (const r of rows) {
    const n = Number(r.n) || 0;
    total += n;
    const price = r.min_price == null ? null : Number(r.min_price);
    if (price != null && Number.isFinite(price) && (minPrice == null || price < minPrice)) minPrice = price;
    if (r.activity_type && n > 0) byActivity.push({ activity_type: r.activity_type, count: n });
  }
  return { total, minPrice, byActivity };
}

/** Сводка для RSC-страницы каталога: кэш 600с, как у листинга. */
export async function queryCatalogSummaryForPage(): Promise<CatalogSummary> {
  return unstable_cache(() => queryCatalogSummary(), ['catalog-summary'], { revalidate: 600 })();
}
