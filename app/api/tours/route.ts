import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/database';
import { ApiResponse } from '@/types';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { nearestFreeDateSql } from '@/lib/tours/nearest-free-date';
import { anyDayOpenSql } from '@/lib/tours/schedule-kind';
import { orderOffersByCompanyTurns } from '@/lib/tours/offer-order';
import { publicRating } from '@/lib/reviews/public-rating';
import { BEAR_FALLBACK } from '@/lib/media/wildlife-photos';
import { groupSizeOf } from '@/lib/tours/card-facts';

export const dynamic = 'force-dynamic';

/**
 * Кэш списка (аудит 16.11, #3463 п. 3): минута при успехе — список туров
 * меняется не чаще, а обходчики и агенты зовут его пачками. Отказ базы
 * (`degraded`) не кэшируется: пустой список не должен застревать на минуту.
 * Обстановку и вулканы так не кэшируем — устаревшая тревога хуже лишнего
 * запроса. Общее правило no-store в next.config.js этот адрес исключает.
 */
const TOURS_CACHE_CONTROL = 'public, max-age=60';
const TOURS_DEGRADED_CACHE_CONTROL = 'no-store';

interface TourResponse {
  id: string;
  name: string;
  description: string;
  shortDescription: string;
  category: string;
  difficulty: string;
  duration: number;
  price: number;
  currency: string;
  season: unknown[];
  coordinates: unknown[];
  requirements: string[];
  included: string[];
  notIncluded: string[];
  /** Из `max_participants`; не записано — null, без умолчания 20 (#3487). */
  maxGroupSize: number | null;
  minGroupSize: number | null;
  /**
   * `null` — тур никто не оценивал. Тип обязан допускать отсутствие (§4.0):
   * объявленный `number` принуждал бы выдумать число, а ноль читается экраном
   * и планером как ОЦЕНКА «нуль звёзд».
   */
  rating: number | null;
  reviewCount: number;
  isActive: boolean;
  images: string[];
  createdAt: Date;
  updatedAt: Date;
  sourceUrl: string | null;
  sourceName: string | null;
  source: 'tour' | 'route';
}

// Локальные изображения-заглушки по категориям (fallback последнего уровня)
const CATEGORY_IMAGES: Record<string, string> = {
  vulkani:              '/images/bento/mutnovsky.jpg',
  geyzery:              '/images/bento/mutnovsky.jpg',
  rybalka:              '/images/activities/fishing.jpg',
  termalnye_istochniki: '/images/bento/paratunka.jpg',
  medvedi:              BEAR_FALLBACK.src,
  morskie_progulki:     '/images/activities/sea.jpg',
  vertoletnye_tury:     '/images/activities/helicopter.jpg',
  trekking:             '/images/gallery/camp-sunset.jpg',
  snegohod:             '/images/activities/snowmobile.jpg',
  dzhip:                '/images/activities/jeep.jpg',
  ozera:                '/images/gallery/bay-sunset.jpg',
  gory:                 '/images/gallery/stela.jpg',
  reki:                 '/images/bento/khalaktyr.jpg',
  eko:                  '/images/gallery/aurora.jpg',
  kombo:                '/images/activities/volcanoes.jpg',
};

// Маппинг старых английских слагов → русские (для обратной совместимости)
const CATEGORY_ALIAS: Record<string, string> = {
  volcanoes: 'vulkani', fishing: 'rybalka', thermal: 'termalnye_istochniki',
  geysers: 'geyzery', wildlife: 'medvedi', bears: 'medvedi',
  helicopter: 'vertoletnye_tury', snowmobile: 'snegohod', jeep: 'dzhip',
  mountains: 'gory', rivers: 'reki', lakes: 'ozera',
  eco: 'eko', combo: 'kombo', adventure: 'trekking',
};

// GET /api/tours — Каталог туров (из таблицы tours)
// Источник: tours таблица + информация об операторе из partners
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const category = searchParams.get('category');
    const search = searchParams.get('search');
    const limit = Math.min(parseInt(searchParams.get('limit') || '20'), 50);
    const offset = Math.max(parseInt(searchParams.get('offset') || '0'), 0);

    // Шлюз витрины — один на все публичные чтения туров
    // (`lib/tours/public-visibility.ts`). Прежде здесь стояло только
    // `t.is_active = true`, и черновик оператора (`is_published = false`)
    // выезжал в каталог наравне с живым туром.
    const whereConditions: string[] = [publicTourSql('t')];
    const queryParams: (string | number)[] = [];
    let paramIndex = 1;

    if (category) {
      // Резолвим alias (старые английские слаги → русские)
      const resolved = CATEGORY_ALIAS[category] || category;
      // Ищем и по новому русскому, и по старому английскому слагу
      const reverseAlias = Object.entries(CATEGORY_ALIAS).find(([, v]) => v === resolved)?.[0];
      if (reverseAlias) {
        whereConditions.push(`(t.activity_type = $${paramIndex} OR t.activity_type = $${paramIndex + 1})`);
        queryParams.push(resolved, reverseAlias);
        paramIndex += 2;
      } else {
        whereConditions.push(`t.activity_type = $${paramIndex}`);
        queryParams.push(resolved);
        paramIndex++;
      }
    }

    if (search) {
      whereConditions.push(
        `(t.title ILIKE $${paramIndex} OR t.description ILIKE $${paramIndex})`
      );
      queryParams.push(`%${search}%`);
    }

    const whereClause = `WHERE ${whereConditions.join(' AND ')}`;

    // Один запрос по РЕАЛЬНОЙ схеме. Прежде здесь были «два варианта схемы»,
    // оба арма которых были одинаковыми строками (бутафорский фоллбэк), и оба
    // просили шесть колонок, не существующих ни в одной миграции: season,
    // coordinates, requirements, reviews_count, images у operator_tours и
    // gallery у partners. Итог на проде — вечный degraded:true с пустотой
    // (вскрыто гардом фантомных колонок 08.08). Реальные имена: season_start/
    // season_end, latitude/longitude, review_count, photos, hero_image;
    // requirements аналога не имеет — отдаём пусто на уровне маппинга.
    const selectSql = `
      SELECT
        t.id,
        t.title AS name,
        t.description,
        t.short_description,
        t.activity_type AS category,
        t.difficulty,
        t.duration_hours AS duration,
        t.base_price AS price,
        t.currency,
        t.season_start,
        t.season_end,
        t.latitude,
        t.longitude,
        t.included,
        t.not_included,
        t.max_participants, t.min_participants,
        t.rating,
        t.review_count AS reviews_count,
        t.is_active,
        t.photos AS images,
        t.created_at,
        t.updated_at,
        t.operator_id::text AS operator_id,
        p.name as operator_name,
        p.hero_image as partner_hero_image,
        ${nearestFreeDateSql('t')} AS nearest_free_date, ${anyDayOpenSql('t')} AS any_day_open
      FROM operator_tours t
      LEFT JOIN partners p ON t.operator_id = p.id
      ${whereClause}
    `;

    // Порядок — правило 1в (слово владельца 29.10), а не новизна: до 29.10
    // здесь стояло `created_at DESC`. Порядок считается после SQL, страница
    // (offset/limit) режется после порядка, total — все прошедшие фильтры.
    // С #3988 внутри ступени — круг компаний, как get_tours и каталог: список
    // читают страницами сверху вниз, и одна компания не занимает первую.
    const result = await query(selectSql, queryParams);
    const ordered = orderOffersByCompanyTurns(result.rows, (r) => ({
      id: String(r.id),
      nearestFreeDate: typeof r.nearest_free_date === 'string' ? r.nearest_free_date : null,
      anyDayOpen: typeof r.any_day_open === 'boolean' ? r.any_day_open : null,
      partnerId: typeof r.operator_id === 'string' ? r.operator_id : null,
    }));
    const total = ordered.length;

    const tours: TourResponse[] = ordered.slice(offset, offset + limit).map(row => {
      const included = Array.isArray(row.included) ? (row.included as string[]) : [];
      const notIncluded = Array.isArray(row.not_included) ? (row.not_included as string[]) : [];
      // Схема хранит сезон парой дат, а точку — парой координат; форму ответа
      // (массивы) сохраняем для совместимости с потребителями.
      const season = [row.season_start, row.season_end].filter(Boolean);
      const lat = typeof row.latitude === 'string' ? parseFloat(row.latitude as string) : (row.latitude as number | null);
      const lng = typeof row.longitude === 'string' ? parseFloat(row.longitude as string) : (row.longitude as number | null);
      const coordinates = Number.isFinite(lat) && Number.isFinite(lng) ? [lat, lng] : [];

      return {
        id: row.id as string,
        name: (row.name as string) || '',
        description: (row.description as string) || '',
        shortDescription: (row.short_description as string) || '',
        category: (row.category as string) || '',
        difficulty: (row.difficulty as string) || 'medium',
        duration: typeof row.duration === 'number' ? row.duration : 0,
        price: typeof row.price === 'string' ? parseFloat(row.price as string) : (row.price as number),
        currency: (row.currency as string) || 'RUB',
        season,
        coordinates,
        requirements: [],
        included,
        notIncluded,
        // Число группы — из колонки, без умолчания (#3487): прежде строка из
        // драйвера («8») не проходила `typeof === 'number'`, и тур «до 8»
        // отдавался как «до 20».
        maxGroupSize: groupSizeOf(row.max_participants),
        minGroupSize: groupSizeOf(row.min_participants),
        // «Не оценивали» — null, а не ноль (§4.0). Правило одно на все выдачи
        // (lib/reviews/public-rating): оценка отдаётся, только когда её
        // подтверждает непустой счёт отзывов — колонка rating у туров стоит
        // с DEFAULT 0, и пропуска одного NULL тут не хватает.
        rating: publicRating(row.rating, row.reviews_count),
        reviewCount: typeof row.reviews_count === 'number' ? row.reviews_count : 0,
        isActive: row.is_active === true,
        images: (() => {
          // 1. Собственные изображения тура
          const parseArr = (v: unknown): string[] => {
            if (Array.isArray(v)) return (v as string[]).filter(s => typeof s === 'string' && s.startsWith('/'));
            if (typeof v === 'string') {
              try { const p = JSON.parse(v) as unknown; return Array.isArray(p) ? (p as string[]).filter(s => typeof s === 'string' && s.startsWith('/')) : []; }
              catch { return []; }
            }
            return [];
          };
          const own = parseArr(row.images);
          if (own.length > 0) return own;
          // 2. Hero-фото оператора (partners.gallery не существует — фантом,
          //    вскрытый гардом 08.08; hero_image — реальная колонка)
          const hero = typeof row.partner_hero_image === 'string' && (row.partner_hero_image as string).startsWith('/')
            ? row.partner_hero_image as string : null;
          if (hero) return [hero];
          // 3. Категорийный fallback
          const cat = CATEGORY_ALIAS[row.category as string] || (row.category as string);
          return [CATEGORY_IMAGES[cat] || '/images/bento/mutnovsky.jpg'];
        })(),
        createdAt: new Date(row.created_at as string),
        updatedAt: new Date(row.updated_at as string),
        sourceUrl: null,
        sourceName: row.operator_name as string | null,
        source: 'tour' as const,
      };
    });

    return NextResponse.json({
      success: true,
      data: {
        tours,
        pagination: {
          total,
          limit,
          offset,
          hasMore: offset + limit < total,
        },
      },
    } as ApiResponse<{ tours: TourResponse[]; pagination: { total: number; limit: number; offset: number; hasMore: boolean } }>,
    { headers: { 'Cache-Control': TOURS_CACHE_CONTROL } });

  } catch (error) {
    // Деградация была немой: причина глоталась, и «tours: []» на проде месяцами
    // выглядел как «туров нет», а не как «схема разошлась» (вскрытие пробой
    // 08.08: прод отвечает degraded:true, причину не знает никто). Пишем её в
    // журнал — следующий же вызов сам называет сломанную колонку.
    try {
      await query(
        `INSERT INTO ai_actions_log (action_type, metadata) VALUES ($1, $2)`,
        ['tours_listing_degraded', JSON.stringify({ error: error instanceof Error ? error.message : String(error) })],
      );
    } catch { /* БД недоступна целиком — деградируем молча, как раньше */ }
    return NextResponse.json({
      success: true,
      data: {
        tours: [],
        pagination: {
          total: 0,
          limit: 0,
          offset: 0,
          hasMore: false,
        },
      },
      degraded: true,
    } as ApiResponse<{ tours: TourResponse[]; pagination: { total: number; limit: number; offset: number; hasMore: boolean } }>,
    { status: 200, headers: { 'Cache-Control': TOURS_DEGRADED_CACHE_CONTROL } });
  }
}

// POST здесь снят (аудит 15.10, P2-02). Он писал в `tours` — запрещённую
// таблицу (CLAUDE.md §4), да ещё колонками, которых у неё нет (`title`,
// `max_participants`, `min_participants`): 42703 на разборе, то есть запрос
// не выполнялся ни разу. Вызывающих не было (греп по app, components, lib,
// hooks, .github). Тур оператор заводит в кабинете — `POST /api/hub/operator/tours`
// (`createTour`, lib/api/operator-tours.ts), запись в `operator_tours`. Без
// экспорта POST Next отвечает 405.
