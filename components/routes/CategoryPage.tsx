import { pool } from '@/lib/db-pool';
import { notFound } from 'next/navigation';
import { CATEGORY_PAGES, categoryListingHref } from '@/lib/routes/category-meta';
import { ZONE_PAGES, MIN_ITEMS_FOR_PAGE, catalogZoneSql } from '@/lib/routes/zone-meta';
import { Header } from '@/components/layout/Header';
import RouteCard, { RouteItem } from './RouteCard';
import { arkUrlSlugSql, catalogHref } from '@/lib/routes/url-slug';
import { routeTourPriceLateralSql } from '@/lib/routes/route-tour-price-sql';
import { routeTourPriceOf } from '@/lib/routes/route-tour-price';
import { routeDurationDays } from '@/lib/routes/route-days';
import { shownDifficultyCode } from '@/lib/routes/difficulty-scale';
import { stripFillerLead } from '@/lib/text/filler-lead';
import { clipAtWord } from '@/lib/text/clip-at-word';
import Link from 'next/link';
import { pageContainer } from '@/lib/layout/page-width';
import { ChevronRight } from 'lucide-react';

/**
 * Начало описания на карточке категории (14.10). Карточка показывает две
 * строки, в HTML уходит до 300 знаков по границе слова: целое описание на 24
 * карточки удвоило бы страницу — оно едет и в разметке, и в данных клиентской
 * карточки.
 */
const CARD_DESCRIPTION_MAX = 300;

/** Число из базы; ноль и пустота — «не записано». */
function positiveOrNull(value: unknown): number | null {
  const n = value == null ? NaN : Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * SEO-страница категории (/routes/[category]) и её зонного среза
 * (/routes/[category]/[zone]). Правило ≥3: страница с меньшим числом
 * объектов отдаёт 404 и не попадает в sitemap — никакого индексного мусора.
 * Никакого сгенерированного SEO-текста: intro категории написан вручную
 * (category-meta), зонный срез показывает только реальные данные.
 */
export default async function CategoryPage({ category, zone }: { category: string; zone?: string }) {
  const meta = CATEGORY_PAGES[category];
  const zoneMeta = zone ? ZONE_PAGES[zone] : null;
  if (!meta || (zone && !zoneMeta)) notFound();

  const [routeResult, countResult, zonesResult, parksResult, categoriesResult] = await Promise.all([
    pool.query<{
      id: string; title: string; description: string; category: string;
      lat: unknown; lng: unknown; difficulty: string | null;
      duration_days: unknown; source_name: string | null;
      kind: string | null; url_slug: string | null;
      tour_price_from: unknown; priced_tours: unknown;
      fig_difficulty: string | null; fig_km: unknown; fig_note: string | null;
      fig_gain: unknown; fig_hours: unknown; fig_days: unknown;
    }>(
      `SELECT id, title, description, category, lat, lng, kind,
              ${arkUrlSlugSql('agent_route_knowledge')} AS url_slug,
              payload->>'difficulty' AS difficulty,
              payload->>'duration_days' AS duration_days,
              -- Цифры пути — из строки маршрута, как в каталоге: в payload их нет
              -- почти ни у кого (01.01: сложность пуста у 219 из 258 маршрутов).
              fig.fig_difficulty, fig.fig_km, fig.fig_note, fig.fig_gain, fig.fig_hours, fig.fig_days,
              source_name,
              -- Цена маршрута — из его туров (18.11 «1»), то же правило, что
              -- в каталоге (lib/routes/route-tour-price). Своей цены у записи нет.
              tp.price_from AS tour_price_from,
              tp.tours      AS priced_tours
       FROM agent_route_knowledge
       ${routeTourPriceLateralSql('agent_route_knowledge', 'tp')}
       LEFT JOIN LATERAL (
         SELECT NULLIF(btrim(kr.difficulty), '') AS fig_difficulty, kr.distance_km AS fig_km,
                kr.distance_note AS fig_note, kr.elevation_gain_m AS fig_gain,
                kr.duration_hours AS fig_hours, kr.duration_days AS fig_days
           FROM kamchatka_routes kr
          WHERE agent_route_knowledge.kind = 'route'
            AND (kr.id = agent_route_knowledge.id OR kr.ark_id = agent_route_knowledge.id)
            AND kr.merged_into_id IS NULL
          LIMIT 1
       ) fig ON TRUE
       WHERE category = $1 AND is_visible = TRUE
         AND ($2::text IS NULL OR ${catalogZoneSql('zone')} = $2)
       -- Порядок по НАПОЛНЕННОСТИ карточки, а не по тому, с чьего сайта она
       -- скачана (07.09). Прежде первыми шли записи с source_name
       -- 'idilesom.com', вторыми 'kamchatintour.ru' — то есть витрина
       -- категории поднимала наверх контент конкурентов просто потому, что он
       -- подробнее. После миграции 941 первое условие не совпало бы ни с чем,
       -- и наверх молча уехал бы второй конкурент — поэтому правило заменено, а
       -- не подчищено. Порог 300 знаков — тот же, по которому Editor судит
       -- описание бедным (§11).
       ORDER BY
         CASE WHEN length(COALESCE(description, '')) >= 300 THEN 0 ELSE 1 END,
         title ASC
       LIMIT 24`,
      [category, zone ?? null]
    ),
    pool.query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM agent_route_knowledge
       WHERE category = $1 AND is_visible = TRUE
         AND ($2::text IS NULL OR ${catalogZoneSql('zone')} = $2)`,
      [category, zone ?? null]
    ),
    // Живые зонные срезы этой категории — для перелинковки (только ≥3)
    pool.query<{ zone: string; count: string }>(
      `SELECT ${catalogZoneSql('zone')} AS zone, COUNT(*) AS count FROM agent_route_knowledge
       WHERE category = $1 AND is_visible = TRUE AND zone IS NOT NULL
       GROUP BY 1`,
      [category]
    ),
    // Парки-согласователи зоны — для блока «Разрешения» на зонном срезе
    // (issue #367); для страницы категории без зоны не запрашиваются
    zone
      ? pool.query<{ slug: string; display_name: string }>(
          `SELECT slug, display_name FROM parks
           WHERE zone = $1 AND is_active = true
           ORDER BY display_name`,
          [zone]
        )
      : Promise.resolve({ rows: [] as { slug: string; display_name: string }[] }),
    // Живые категории — для блока «Другие виды». Тот же счёт, что у самой
    // страницы категории: ссылка на тонкую категорию вела в 404 (аудит 01.10:
    // 12 битых ссылок с семи страниц категорий).
    pool.query<{ category: string; count: string }>(
      `SELECT category, COUNT(*) AS count FROM agent_route_knowledge
       WHERE is_visible = TRUE AND category IS NOT NULL
       GROUP BY category`
    ),
  ]);

  const total = Number(countResult.rows[0].count);
  // Правило ≥3 — тонкие страницы отдают 404
  if (total < MIN_ITEMS_FOR_PAGE) notFound();

  const routes: RouteItem[] = routeResult.rows.map(r => ({
    id: r.id,
    // Адрес — по роду и ЧПУ (lib/routes/url-slug); вид карточки не меняется:
    // род в саму карточку не передаётся, только в ссылку и в строку цифр.
    href: catalogHref({ id: r.id, kind: r.kind, urlSlug: r.url_slug }, '/routes'),
    category: r.category,
    title: r.title,
    description: clipAtWord(stripFillerLead(r.description), CARD_DESCRIPTION_MAX),
    lat: r.lat != null ? Number(r.lat) : null,
    lng: r.lng != null ? Number(r.lng) : null,
    pathFigures: r.kind === 'route',
    difficulty: shownDifficultyCode(r.fig_difficulty ?? r.difficulty, positiveOrNull(r.fig_km), positiveOrNull(r.fig_gain)),
    durationDays: routeDurationDays(r.duration_days, r.fig_days, r.fig_hours),
    distanceKm: positiveOrNull(r.fig_km),
    distanceNote: r.fig_note ?? null,
    elevationGainM: positiveOrNull(r.fig_gain),
    durationHours: positiveOrNull(r.fig_hours),
    sourceName: r.source_name,
    tourPrice: routeTourPriceOf(r.tour_price_from, r.priced_tours),
  }));

  const liveCategories = new Set(
    categoriesResult.rows
      .filter(r => Number(r.count) >= MIN_ITEMS_FOR_PAGE)
      .map(r => r.category),
  );
  const otherCategories = Object.values(CATEGORY_PAGES)
    .filter(c => c.slug !== category && liveCategories.has(c.slug));
  const liveZones = zonesResult.rows
    .filter(z => Number(z.count) >= MIN_ITEMS_FOR_PAGE && ZONE_PAGES[z.zone])
    .map(z => ({ ...ZONE_PAGES[z.zone], count: Number(z.count) }));

  const h1 = zoneMeta ? `${meta.name}: ${zoneMeta.name}` : meta.h1;
  const zoneParks = parksResult.rows;
  // null — у этого слага пары в витрине нет, и ссылку «Смотреть все» не рисуем.
  const listingHref = categoryListingHref(category);

  return (
    <>
      <Header />
      <div className={`${pageContainer('showcase')} ds-page pt-20 pb-10`}>

        {/* Breadcrumb */}
        <nav className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] mb-6">
          <Link href="/" className="hover:text-[var(--accent)] transition-colors">Главная</Link>
          <ChevronRight className="w-3 h-3" />
          <Link href="/routes" className="hover:text-[var(--accent)] transition-colors">Маршруты</Link>
          <ChevronRight className="w-3 h-3" />
          {zoneMeta ? (
            <>
              <Link href={`/routes/${category}`} className="hover:text-[var(--accent)] transition-colors">{meta.name}</Link>
              <ChevronRight className="w-3 h-3" />
              <span className="text-[var(--text-primary)]">{zoneMeta.name}</span>
            </>
          ) : (
            <span className="text-[var(--text-primary)]">{meta.name}</span>
          )}
        </nav>

        {/* Hero: intro — только рукописный текст категории, зонный срез без
            сочинённых текстов, только реальные данные */}
        <div className="mb-8 max-w-2xl">
          <h1 className="ds-h1 mb-3">{h1}</h1>
          {!zoneMeta && (
            <p className="text-[var(--text-secondary)] leading-relaxed text-base">{meta.intro}</p>
          )}
        </div>

        {/* Stats */}
        <div className="flex items-center gap-3 mb-6 text-sm">
          <span className="text-[var(--text-muted)]">{total} маршрутов</span>
          {/* Ссылка «все» только на странице категории: листинг /routes
              не умеет фильтровать по зоне, для среза она обманула бы счётчиком.
              Адрес — из categoryListingHref: параметр `category` витрина не
              читает вовсе, и прежняя ссылка открывала полный список маршрутов
              без фильтра (20.09). Пары нет — ссылки нет. */}
          {!zoneMeta && total > 24 && listingHref && (
            <>
              <span className="text-[var(--border)]">·</span>
              <Link
                href={listingHref}
                className="text-[var(--accent)] hover:underline"
              >
                Смотреть все {total} →
              </Link>
            </>
          )}
        </div>

        {/* Зонные срезы категории (перелинковка; только живые, ≥3) */}
        {liveZones.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-8">
            {zoneMeta && (
              <Link
                href={`/routes/${category}`}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--bg-card)] border border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors"
              >
                Все зоны
              </Link>
            )}
            {liveZones.filter(z => z.slug !== zone).map(z => (
              <Link
                key={z.slug}
                href={`/routes/${category}/${z.slug}`}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--bg-card)] border border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors"
              >
                {z.name} · {z.count}
              </Link>
            ))}
          </div>
        )}

        {/* Разрешения в этой зоне: парки-согласователи (issue #367).
            Только реальные данные из parks — нет парков, нет блока */}
        {zoneMeta && zoneParks.length > 0 && (
          <div className="mb-8 p-4 bg-[var(--bg-card)] border border-[var(--border)] rounded-lg max-w-2xl">
            <p className="text-sm font-semibold text-[var(--text-primary)] mb-2">
              Разрешения в этой зоне
            </p>
            <p className="text-xs text-[var(--text-secondary)] mb-3">
              Часть маршрутов проходит по особо охраняемым территориям — посещение согласуется с дирекцией парка.
            </p>
            <div className="flex flex-wrap gap-2">
              {zoneParks.map(p => (
                <Link
                  key={p.slug}
                  href={`/park/${p.slug}`}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--bg-primary)] border border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors"
                >
                  {p.display_name}
                </Link>
              ))}
            </div>
          </div>
        )}

        {/* Grid */}
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 mb-10">
          {routes.map(r => (
            <RouteCard key={r.id} route={r} />
          ))}
          {routes.length === 0 && (
            <p className="col-span-full text-[var(--text-muted)] text-sm py-8 text-center">
              Маршруты не найдены
            </p>
          )}
        </div>

        {/* Other categories — только живые (≥3), иначе ссылка ведёт в 404 */}
        {otherCategories.length > 0 && (
          <div className="border-t border-[var(--border)] pt-8">
            <h2 className="text-lg font-semibold text-[var(--text-primary)] mb-4">
              Другие виды туров на Камчатке
            </h2>
            <div className="flex flex-wrap gap-2">
              {otherCategories.map(c => (
                <Link
                  key={c.slug}
                  href={`/routes/${c.slug}`}
                  className="px-4 py-2 rounded-xl text-sm font-medium bg-[var(--bg-card)] border border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors"
                >
                  {c.name}
                </Link>
              ))}
            </div>
          </div>
        )}

      </div>
    </>
  );
}
