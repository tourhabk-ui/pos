/**
 * Туры блока посадочной (lib/landings/landings) — из базы на запросе.
 * Витрина тура — тот же предикат, что каталог (publicTourSql), плюс отбор
 * оператора: из блока уходят туры на паузе и со статусом suspended/rejected
 * (lib/operators/site-pause). Порядок — правило 1в кругом компаний
 * (lib/tours/offer-order, orderOffersByCompanyTurns; #3988).
 * Отказ базы — null и причина в лог: страница говорит «не загрузилось»,
 * а не показывает пустой список (§4.0).
 */
import { TOLBACHIK_DIFFICULTY_NOTE } from '@/lib/seo/query-landings';
import { cache } from 'react';
import { pool } from '@/lib/db-pool';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { operatorShownInTourBlocksSql } from '@/lib/operators/site-pause';
import { nearestFreeDateSql } from '@/lib/tours/nearest-free-date';
import { anyDayOpenSql } from '@/lib/tours/schedule-kind';
import { OFFER_ORDER_NOTE_TURNS, orderOffersByCompanyTurns } from '@/lib/tours/offer-order';
import { logText } from '@/lib/log/log-text';
import { tourHeroImageSql } from '@/lib/tours/hero-image';
import { isOwnImageUrl } from '@/lib/images/own-image-url';
import { matchesTopic, type LandingTourRow } from '@/lib/seo/query-landings-data';
import type { Landing, LandingTourSpec } from '@/lib/landings/landings';

export interface LandingBlockTour extends LandingTourRow {
  difficulty?: string | null;
  /**
   * Обложка тура — то же правило, что у каталога (lib/tours/hero-image):
   * первый кадр галереи, иначе tour_image. Только наш адрес
   * (lib/images/own-image-url); чужой или пустой — null, и карточка рисует
   * градиент, а не битую картинку.
   */
  cover?: string | null;
  /** Записанный автор этой обложки (`partners.gallery_credits`); записи нет — null. */
  cover_credit?: string | null;
}

/** Сколько туров отдаёт блок: три видны сразу, остальные — под «Ещё N туров» (components/tours/TopicTours). */
export const LANDING_TOURS_MAX = 8;

function monthOf(v: string | null | undefined): number | null {
  const m = v ? /^\d{4}-(\d{2})-\d{2}/.exec(v) : null;
  const n = m ? Number(m[1]) : NaN;
  return n >= 1 && n <= 12 ? n : null;
}

/**
 * Возможен ли выезд тура в месяце `month`: открытая дата в этом месяце или
 * месяц внутри сезона оператора (season_start…season_end, через Новый год —
 * тоже). Сезона и даты нет — не знаем, и тур в месячный блок не идёт.
 */
export function tourRunsInMonth(t: Pick<LandingTourRow, 'season_start' | 'season_end' | 'next_open_date'>, month: number): boolean {
  if (monthOf(t.next_open_date) === month) return true;
  const a = monthOf(t.season_start); const b = monthOf(t.season_end);
  if (a === null || b === null) return false;
  const span = Date.parse(`${t.season_end!.slice(0, 10)}T00:00:00Z`) - Date.parse(`${t.season_start!.slice(0, 10)}T00:00:00Z`);
  if (Number.isFinite(span) && span >= 365 * 86_400_000) return true;
  return a <= b ? month >= a && month <= b : month >= a || month <= b;
}

/**
 * Зимний тур: снегоходный (тема snowmobile) или сезон оператора целиком
 * внутри ноября–апреля (через Новый год). Круглогодичные и летние не идут.
 */
export function isWinterTour(t: LandingBlockTour): boolean {
  // Новогодние программы — праздник, а не зимний выезд (UX-ревью #4357).
  if (/новогодн|нов(ый|ого|ом)\s+год/i.test(t.title)) return false;
  if (matchesTopic({ activity_type: t.activity_type ?? null, title: t.title, location_name: t.location_name ?? null }, 'snowmobile')) return true;
  const a = monthOf(t.season_start); const b = monthOf(t.season_end);
  if (a === null || b === null) return false;
  const inWinter = (m: number) => m >= 11 || m <= 4;
  if (!inWinter(a) || !inWinter(b)) return false;
  const span = Date.parse(`${t.season_end!.slice(0, 10)}T00:00:00Z`) - Date.parse(`${t.season_start!.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(span) && span < 365 * 86_400_000 && (a >= 11 ? b <= 4 || b >= a : b <= 4 && b >= a);
}


/**
 * Закреплённые туры для /voshozhdenie-na-avachinskij-vulkan (бриф Сыщика и Эскиза 19.12):
 *  - сначала профильные восхождения на вершину (однодневный 18 000 ₽ первым, затем
 *    многодневные программы с Авачинским), чтобы зимние снегоходы и облёты не
 *    вытесняли единственный однодневный тур-восхождение за пределы витрины;
 *  - далее 2–3 альтернативы по Авачинскому перевалу и облёту.
 */
export const AVACHA_SUMMIT_SLUGS = [
  'zaporozhets-avacha-voskhozhdenie',
  'volcanoesland-splav-bystraya-gorelyy-avachinskiy',
  'volcanoesland-kurilskoe-ozero-dolina-geyzerov-gorelyy-avacha',
] as const;

export const AVACHA_ALT_SLUGS = [
  'zaporozhets-avachinskiy-pereval-verblyud',
  'lagexp-dva-vulkana-avachinskij-pereval',
  'mestechko-oblet-koryakskiy-avachinskiy',
] as const;

export const AVACHA_PREFERRED_SLUGS = [
  ...AVACHA_SUMMIT_SLUGS,
  ...AVACHA_ALT_SLUGS,
] as const;

export const AVACHA_TOURS_MAX = 6;

export function selectAvachaTours(rows: readonly LandingBlockTour[]): LandingBlockTour[] {
  const rank = (t: LandingBlockTour) => {
    const i = (AVACHA_PREFERRED_SLUGS as readonly string[]).indexOf(t.slug ?? '');
    return i === -1 ? AVACHA_PREFERRED_SLUGS.length : i;
  };
  return [...rows]
    .sort((a, b) => {
      const d = rank(a) - rank(b);
      if (d !== 0) return d;
      const sa = a.slug ?? '';
      const sb = b.slug ?? '';
      if (sa !== sb) return sa < sb ? -1 : 1;
      return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
    })
    .slice(0, AVACHA_TOURS_MAX);
}

export const PROPUKS_VILYUCHINSKIJ_GROUND_SLUGS = [
  'lagexp-k-gamulam-na-vilyuchinskij-pereval',
] as const;

export function isPropuskHeliTour(t: Pick<LandingBlockTour, 'slug' | 'title'>): boolean {
  return /обл[ёе]т|вертол[ёе]т/i.test(t.title) || /oblj?ot|oblet|vertolj?ot/i.test(t.slug ?? '');
}

/**
 * Порядок туров на /propusk-ustoj-m-vilyuchinskij-pereval (19.12.2026):
 * наземный выезд к Вилючинскому перевалу — первым, вертолётные облёты — следом.
 */
export function selectPropuskVilyuchinskijTours(rows: readonly LandingBlockTour[]): LandingBlockTour[] {
  const rank = (t: LandingBlockTour): number => {
    const idx = (PROPUKS_VILYUCHINSKIJ_GROUND_SLUGS as readonly string[]).indexOf(t.slug ?? '');
    if (idx !== -1) return idx;
    return isPropuskHeliTour(t) ? 100 : 50;
  };
  return [...rows].sort((a, b) => {
    const d = rank(a) - rank(b);
    if (d !== 0) return d;
    const sa = a.slug ?? '';
    const sb = b.slug ?? '';
    if (sa !== sb) return sa < sb ? -1 : 1;
    return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
  }).slice(0, LANDING_TOURS_MAX);
}

export function tourMatchesSpec(t: LandingBlockTour, spec: LandingTourSpec): boolean {
  switch (spec.kind) {
    case 'none': return false;
    case 'all': return true;
    case 'month': return tourRunsInMonth(t, spec.month);
    case 'topic': return matchesTopic({ activity_type: t.activity_type ?? null, title: t.title, location_name: t.location_name ?? null }, spec.topic);
    case 'text': return spec.pattern.test(`${t.title} ${t.location_name ?? ''}`);
    case 'winter': return isWinterTour(t);
    case 'easy': {
      const h = Number(t.duration_hours);
      return t.difficulty === 'easy' && Number.isFinite(h) && h > 0 && h <= 24;
    }
  }
}

export const LANDING_PUBLIC_TOURS_SQL = `SELECT ot.id::text AS id, ot.slug, ot.title, ot.base_price::text AS base_price, ot.price_unit,
            ot.duration_hours::text AS duration_hours, ot.difficulty,
            ot.season_start::text AS season_start, ot.season_end::text AS season_end,
            ot.activity_type, ot.location_name, ${tourHeroImageSql('ot')} AS cover,
            p.gallery_credits ->> ${tourHeroImageSql('ot')} AS cover_credit, p.id::text AS operator_id, p.name AS operator_name, p.slug AS operator_slug, p.is_public AS operator_public,
            ${nearestFreeDateSql('ot')} AS next_open_date, ${anyDayOpenSql('ot')} AS any_day_open
       FROM operator_tours ot
       JOIN partners p ON ot.operator_id = p.id
      WHERE ${publicTourSql('ot')}
        AND ${operatorShownInTourBlocksSql('p')}`;

/**
 * Все опубликованные туры — один запрос на страницу (cache), без кэша между
 * запросами: свободные места и даты меняются, их нельзя показывать вчерашними
 * (Сыщик 21.11). null — база не ответила.
 */
export const loadPublicTours = cache(async (): Promise<LandingBlockTour[] | null> => {
  try {
    const { rows } = await pool.query<LandingBlockTour>(LANDING_PUBLIC_TOURS_SQL);
    return rows.map((r) => ({ ...r, cover: isOwnImageUrl(r.cover) ? r.cover.trim() : null }));
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error('[landing] туры не прочитаны:', typeof code === 'string' ? `SQLSTATE=${logText(code, 10)}` : '', logText(err instanceof Error ? err.message : err, 200));
    return null;
  }
});

/** Туры блока; null — база не ответила; [] — подходящих туров нет. Один раз на запрос. */
export const loadLandingTours = cache(async (slug: string, spec: LandingTourSpec): Promise<LandingBlockTour[] | null> => {
  if (spec.kind === 'none') return [];
  try {
    const rows = await loadPublicTours();
    if (rows === null) throw new Error('туры не прочитаны');
    const picked = rows.filter((r) => tourMatchesSpec(r, spec));
    if (slug === 'voshozhdenie-na-avachinskij-vulkan') return selectAvachaTours(picked);
    if (slug === 'propusk-ustoj-m-vilyuchinskij-pereval') return selectPropuskVilyuchinskijTours(picked);
    // Кругом компаний (#3988): в блоке восемь мест, и без круга их все могла
    // занять одна компания с местами на сегодня. Подпись — OFFER_ORDER_NOTE_TURNS.
    return orderOffersByCompanyTurns(picked, (r) => ({ id: r.id, nearestFreeDate: r.next_open_date ?? null, anyDayOpen: r.any_day_open ?? null, partnerId: r.operator_id })).slice(0, LANDING_TOURS_MAX);
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error('[landing] туры не прочитаны:', slug, typeof code === 'string' ? `SQLSTATE=${logText(code, 10)}` : '', logText(err instanceof Error ? err.message : err, 200));
    return null;
  }
});

export function loadToursFor(l: Landing): Promise<LandingBlockTour[] | null> {
  return loadLandingTours(l.slug, l.tours);
}

/** Подпись блока: что в нём, словами из полей базы. */
export function tourBlockHeading(spec: LandingTourSpec, slug?: string): string {
  if (slug === 'kamchatka-za-3-dnya-zimoy') return 'Однодневные зимние туры на Ведаре';
  if (slug === 'mozhno-li-kupatsya-na-kamchatke') return 'Туры к горячим источникам';
  switch (spec.kind) {
    case 'month': return `Туры на Ведаре с выездом в ${['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'][spec.month - 1]}`;
    case 'easy': return 'Лёгкие туры до суток';
    default: return 'Туры на Ведаре';
  }
}

/** Чем решён порядок блока. У двух страниц он постоянный, и общая подпись про свободные места о нём соврала бы (§0). */
export function landingOrderNote(slug: string): string {
  switch (slug) {
    case 'propusk-ustoj-m-vilyuchinskij-pereval': return 'Сначала наземные выезды к Вилючинскому перевалу, затем вертолётные облёты. Порядок постоянный. Место в списке не продаётся.';
    case 'voshozhdenie-na-avachinskij-vulkan': return 'Сначала восхождения на вершину, затем перевал, вездеходы и облёты. Порядок постоянный. Место в списке не продаётся.';
    default: return OFFER_ORDER_NOTE_TURNS.ru;
  }
}

export function tourBlockNote(spec: LandingTourSpec): string {
  if (spec.kind === 'winter') {
    return 'Снегоходные туры и туры, у которых сезон оператора приходится на зиму. Цена и даты — из карточки тура, без добавленного «от»; итог называет оператор.';
  }
  // Толбачик: «Лёгкий» и «Сложный» у одного направления — разные программы (Сыщик 21.11).
  if (spec.kind === 'topic' && spec.topic === 'tolbachik') {
    return `${TOLBACHIK_DIFFICULTY_NOTE} Цена и даты — из карточки тура, без добавленного «от»; итог называет оператор.`;
  }
  switch (spec.kind) {
    case 'month': return 'Месяц — по сезону, который указал оператор, или по открытой дате выезда. Цена и даты — из карточки тура, без добавленного «от»; итог называет оператор.';
    case 'easy': return 'Признака «для детей» у туров на Ведаре нет. Здесь туры, которым оператор поставил сложность «лёгкая» и длительность до суток; про возраст спросите оператора в заявке.';
    default: return 'Цена и даты — из карточки тура, без добавленного «от»; итог называет оператор.';
  }
}
