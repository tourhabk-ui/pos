/**
 * Сборщик записей sitemap. Жил в app/sitemap.ts (метадата-роут) — и Next
 * пререндерил его НА СБОРКЕ, где БД на Timeweb недоступна по построению
 * (Docker-билд без DATABASE_URL): все динамические секции (туры, места,
 * маршруты) молча пустели, sitemap всегда был «тонкий ~46 URL» (аудит
 * «как ИИ видят Ведар», 08.08 — 0 карточек туров при живом llms.txt,
 * который как route-handler исполняется на запросе). Теперь XML отдаёт
 * app/sitemap.xml/route.ts с force-dynamic — тем же паттерном, что llms.txt.
 */
import { placeInSitemap, routeInSitemap } from '@/lib/seo/h1-templates';
import { NEW_LANDINGS, LANDINGS, LANDING_CANONICAL } from '@/lib/landings/landings';
import { FISH_TEXT_REVISION } from '@/lib/fish/fish-sources';
import { FISH_PAGE_DATE } from '@/lib/seo/fish-page';
import { PARK_HUB_TEXT_REVISION } from '@/lib/parks/park-hub';
import { tourPath } from '@/lib/tours/tour-url';
import { tourFirstOrder } from '@/lib/seo/sitemap-order';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { partnerSitemapRows } from '@/lib/seo/partner-sitemap';
import { MetadataRoute } from 'next';
import { pool } from '@/lib/db-pool';
import { carrierPagePath } from '@/lib/transfers/charter-format';
import { rentalPagePath } from '@/lib/rental/rental-format';
import { HAS_ACTIVE_RENTAL_OFFERS_SQL } from '@/lib/rental/rental';
import { rentalOnSite } from '@/lib/rental/site-pause';
import { publicAccommodationSql } from '@/lib/stay/moderation';
import { publicGuideWhere } from '@/lib/guides/visibility';
import { registryAdvertSql } from '@/lib/guides/registry-235fz';
import { getCatalogPages } from '@/lib/routes/catalog-sitemap';
import { PLAN_PRESETS, planLastModified, plansHubLastModified } from '@/lib/plans/presets';
import { NOT_MERGED } from '@/lib/places/aliases';
import { FISH_SPECIES } from '@/lib/fish-species';
import { CHRONICLE_ARTICLES } from '@/lib/chronicle/articles';
import { isArticleIndexable } from '@/lib/articles/noindex';
import { STATIC_SECTION_ARTICLES } from '@/lib/articles/static-articles';
import { DEFAULT_WEATHER_SLUG, WEATHER_PLACES, weatherPlaceHref } from '@/lib/weather/places';
import { ZH_STATIC_REVISION, zhPageUrls } from '@/lib/zh/pages';
import { QUERY_LANDINGS } from '@/lib/seo/query-landings';
import { loadZhDetailEntries, ZhTranslationsUnread } from '@/lib/zh/content';
import { publicPartnerSql } from '@/lib/partners/test-profile';
import { loadLiveSnapshotTimes, liveLastmods } from '@/lib/seo/live-snapshot';

const BASE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vedarai.ru';

// Дата последнего значимого обновления для стабильных страниц
// (избегаем new Date() который меняется при каждом деплое)
const STABLE = new Date('2026-06-01');
const RECENT  = new Date('2026-06-10');

// Приоритет страницы по типу локации
const LOCATION_PRIORITY: Record<string, number> = {
  volcano:    0.8,
  geyser:     0.8,
  hot_spring: 0.75,
  historical: 0.85,
  ethnic:     0.8,
  museum:     0.8,
  forest:     0.75,
  lake:       0.7,
  mountain:   0.7,
  bay:        0.65,
  river:      0.65,
  viewpoint:  0.65,
  waterfall:  0.65,
  beach:      0.65,
  rock:       0.6,
  cape:       0.6,
  island:     0.6,
};

/**
 * Записи sitemap и список секций, которые не удалось прочитать. Секция при
 * отказе базы выпадает, а sitemap остаётся ответом 200 — поэтому вызывающий
 * обязан знать, что ответ неполон: урезанный sitemap нельзя кэшировать
 * (с 29.09 он отдаётся с собственным Cache-Control, а не с общим no-store).
 */
export async function collectSitemapEntriesWithStatus(): Promise<{ entries: MetadataRoute.Sitemap; degraded: string[] }> {
  const degraded: string[] = [];
  /** Отказ секции: в лог имя и причину, в список — имя (§4.0: «не смог» ≠ «пусто»). */
  const fail = (section: string, e: unknown) => {
    degraded.push(section);
    console.error('[sitemap] секция не прочитана:', section, e instanceof Error ? e.message : e);
  };
  // Статические страницы
  const staticPages: MetadataRoute.Sitemap = [
    { url: BASE,                            changeFrequency: 'hourly',  priority: 1.0 },
    { url: `${BASE}/places`,               changeFrequency: 'daily',   priority: 0.9 },
    { url: `${BASE}/routes`,               changeFrequency: 'daily',   priority: 0.9 },
    { url: `${BASE}/map`,                  lastModified: STABLE,      changeFrequency: 'daily',   priority: 0.85 },
    { url: `${BASE}/safety`,               changeFrequency: 'daily',   priority: 0.9 },
    // Английская пара /safety (24.12): живая обстановка и правила.
    { url: `${BASE}/en/safety`,            changeFrequency: 'daily',   priority: 0.8 },
    { url: `${BASE}/safety/incidents`,     changeFrequency: 'daily',   priority: 0.8 },
    { url: `${BASE}/safety/offline`,       lastModified: STABLE,      changeFrequency: 'monthly', priority: 0.7 },
    // Safety-кластер — уникальный контент ниши (аудит 01.08): регистрация
    // МЧС, связь в поле, правила природы. Страницы существовали, но в
    // sitemap не попали и для поиска не существовали.
    // /register — noindex с 21.11 (спецификация Сыщика): в sitemap не идёт.
    { url: `${BASE}/safety/communication`, lastModified: new Date('2026-07-31'), changeFrequency: 'monthly', priority: 0.75 },
    // Памятка перед поездкой (30.09): факты — импортом из справочников МЧС, парка, SOS.
    { url: `${BASE}/prepare`,             lastModified: new Date('2026-09-30'), changeFrequency: 'monthly', priority: 0.8 },
    // Сводка дня (аудит 01.10): живая, на неё ведут двадцать три страницы, а в
    // sitemap её не было. Собирается на каждый запрос (force-dynamic), поэтому
    // дата — сегодняшняя.
    { url: `${BASE}/svodka`,               changeFrequency: 'daily',   priority: 0.85 },
    // Экстренная помощь: в карте сайта только /sos (канон). Статический
    // /emergency — офлайн-шлюз без React, noindex, из sitemap убран (аудит 24.11).
    // Страница жива: кнопка SOS в офлайне и пункт «Экстренные номера» в /menu
    // ведут сюда. /sos/relay — приём QR, noindex, в sitemap не идёт.
    { url: `${BASE}/sos`,                  lastModified: new Date('2026-11-23'), changeFrequency: 'monthly', priority: 0.8 },
    // Погода (08.10): страница края и страницы мест — из одного списка
    // lib/weather/places, sitemap не разъезжается с роутом.
    { url: `${BASE}/weather`,              lastModified: new Date(),  changeFrequency: 'hourly',  priority: 0.85 },
    ...WEATHER_PLACES.filter((p) => p.slug !== DEFAULT_WEATHER_SLUG).map((p) => ({
      url: `${BASE}${weatherPlaceHref(p)}`, lastModified: new Date(), changeFrequency: 'hourly' as const, priority: 0.75,
    })),
    // Табло аэропорта Елизово (29.10): задержки и отмены, меняется за минуты.
    { url: `${BASE}/flights`,              changeFrequency: 'hourly',  priority: 0.6 },
    // Спортивные события по открытым данным sport41.ru (24.12): список меняется в течение дня.
    { url: `${BASE}/events`,               changeFrequency: 'daily',   priority: 0.6 },
    { url: `${BASE}/eco`,                  lastModified: new Date('2026-08-01'), changeFrequency: 'monthly', priority: 0.7 },
    // /planner с 14.11 открывается только после входа (слово владельца «6-3»):
    // поисковику там экран входа, и в карте сайта страницы нет. Готовые планы
    // для поиска — /plans/<slug>.
    // Человекочитаемый первоисточник о MCP-сервере: поисковые AI-ответы читают
    // HTML, а не JSON-манифест (диагноз 15.08 — Алиса галлюцинировала «MCP нет»).
    { url: `${BASE}/mcp`,                  lastModified: new Date('2026-08-15'), changeFrequency: 'monthly', priority: 0.7 },
    // Пилотный отчёт об аудите Vedar MCP, HTML-страница под Google Scholar (12.12).
    { url: `${BASE}/research/vedar-mcp-audit-2026-12`, lastModified: new Date('2026-12-12'), changeFrequency: 'monthly', priority: 0.5 },
    // Журнал 21.11: /kuzmich открывается из Google, robots index, follow,
    // в карте сайта страницы не было. Достижима с таб-бара (mobile-two-taps).
    { url: `${BASE}/kuzmich`,              lastModified: new Date('2026-11-21'), changeFrequency: 'weekly',  priority: 0.7 },
    // Текст о Кузьмиче уехал с чата на свою страницу (слово владельца 28.11).
    { url: `${BASE}/o-kuzmiche`,           lastModified: new Date('2026-11-28'), changeFrequency: 'monthly', priority: 0.6 },
    // Китайский HTML-вход (12.10): поисковики КНР индексируют HTML, а не llms.txt.
    // Список китайских страниц один — lib/zh/pages (аудит 15.10, CN-quick): тот
    // же читает пинг IndexNow, и новая /zh/<…> не разъедется между ними.
    ...zhPageUrls(BASE).map((url) => ({
      url, lastModified: new Date(ZH_STATIC_REVISION), changeFrequency: 'monthly' as const, priority: 0.7,
    })),
    // Посадочные под запросы туристов (17.10); китайские — выше, через zhPageUrls.
    // Дата посадочной — дата её туров (ниже, после чтения секций), а не
    // «сейчас»: `new Date()` говорил поисковику «изменено» на каждом запросе
    // карты (задача индексации, 19.11).
    ...QUERY_LANDINGS.filter((l) => l.lang !== 'zh-CN').map((l) => ({
      url: `${BASE}${l.path}`, changeFrequency: 'daily' as const, priority: 0.8,
    })),
    // Программатик-страницы готовых планов («Мой план 2.0», A-1): пресеты из
    // lib/plans/presets — единственный источник, sitemap не разъезжается с роутом.
    // Дата — ревизия текста плана (кластер или общая PLANS_TEXT_REVISION), а не
    // STABLE: константа июня говорила поисковику «не менялось четыре месяца».
    // Две страницы, посчитанные из базы (разбор видимости в ответах ИИ, 19.11).
    { url: `${BASE}/skolko-stoit-poezdka-na-kamchatku`, changeFrequency: 'daily', priority: 0.8 },
    // Справка о разрешениях (#3566 п.5): факты — справочник lib/safety/park-permit.
    { url: `${BASE}/razreshenie-na-poseshchenie`, changeFrequency: 'weekly', priority: 0.7 },
    { url: `${BASE}/kogda-ehat-na-kamchatku`, changeFrequency: 'daily', priority: 0.8 },
    // Посадочные Сыщика (20.11, lib/landings): lastmod — дата ревизии текста.
    ...NEW_LANDINGS.map((l) => ({
      url: `${BASE}${l.path}`, lastModified: new Date(`${l.dateModified ?? l.date}T00:00:00Z`), changeFrequency: 'monthly' as const, priority: 0.7,
    })),
    { url: `${BASE}/plans`,                lastModified: plansHubLastModified(), changeFrequency: 'weekly', priority: 0.85 },
    ...PLAN_PRESETS.map((p) => ({
      url: `${BASE}/plans/${p.slug}`, lastModified: planLastModified(p), changeFrequency: 'weekly' as const, priority: 0.8,
    })),
    { url: `${BASE}/planning`,             lastModified: STABLE,      changeFrequency: 'weekly',  priority: 0.75 },
    { url: `${BASE}/catalog`,              changeFrequency: 'daily',   priority: 0.85 },
    // Посадочная «Рыбалка» из шапки сайта (открыта для индекса 29.09) и
    // справочник рыб — страницы были, в sitemap их не было (аудит SEO 29.09, Н9).
    { url: `${BASE}/hub/fishing`,          changeFrequency: 'daily',   priority: 0.85 },
    // Дата ревизии текста справочника — та же, что Article.dateModified (Сыщик 21.11).
    { url: `${BASE}/fish`,                 lastModified: new Date(`${FISH_PAGE_DATE}T00:00:00Z`), changeFrequency: 'monthly', priority: 0.7 },
    ...FISH_SPECIES.map((f) => ({
      url: `${BASE}/fish/${f.id}`, lastModified: new Date(`${f.dateModified ?? FISH_TEXT_REVISION}T00:00:00Z`), changeFrequency: 'monthly' as const, priority: 0.6,
    })),
    // Летопись Камчатки (03.10): оглавление и статьи; дата — последней сверки с источниками.
    { url: `${BASE}/letopis`,              lastModified: STABLE,      changeFrequency: 'monthly', priority: 0.6 },
    ...CHRONICLE_ARTICLES.map((a) => ({
      url: `${BASE}/letopis/${a.slug}`, lastModified: new Date(a.checkedAt), changeFrequency: 'monthly' as const, priority: 0.6,
    })),
    { url: `${BASE}/accommodations`,       lastModified: RECENT,      changeFrequency: 'daily',   priority: 0.8 },
    // Трансферы: машина целиком под заказ (13.10; витрина мест в поездках снята).
    { url: `${BASE}/transfers`,            lastModified: new Date('2026-09-02'), changeFrequency: 'daily', priority: 0.7 },
    // Аренда автомобилей: машина без водителя за сутки (23.10, схема 1317).
    { url: `${BASE}/car-rental`,           lastModified: new Date('2026-10-23'), changeFrequency: 'daily', priority: 0.6 },
    { url: `${BASE}/collections`,          lastModified: STABLE,      changeFrequency: 'weekly',  priority: 0.75 },
    // Список охраняемых территорий (аудит 20.11: /park отвечал 404) — дата
    // ниже, по самой поздней правке карточек парков.
    { url: `${BASE}/park`,                 changeFrequency: 'monthly', priority: 0.75 },
    // Календарь туров (аудит 20.11): страница была в меню, но не в карте.
    // Даты выездов — живые из каталога; дата — по турам, ниже.
    { url: `${BASE}/calendar`,             changeFrequency: 'daily',   priority: 0.6 },
    { url: `${BASE}/trending`,             changeFrequency: 'daily',   priority: 0.7 },
    // Раздел статей (11.08): двадцать шесть текстов о природе и крае, до
    // этого лежавших в справочнике МАРШРУТОВ как маршруты. Без записи здесь
    // раздел для поиска не существует — ровно так уже пропали туры (08.08).
    { url: `${BASE}/articles`,             changeFrequency: 'weekly',  priority: 0.75 },
    { url: `${BASE}/guides`,               lastModified: STABLE,      changeFrequency: 'weekly',  priority: 0.75 },
    { url: `${BASE}/prilozheniya`,         lastModified: STABLE,      changeFrequency: 'weekly',  priority: 0.7 },
    { url: `${BASE}/about`,                lastModified: STABLE,      changeFrequency: 'monthly', priority: 0.7 },
    { url: `${BASE}/partners`,             lastModified: STABLE,      changeFrequency: 'monthly', priority: 0.6 },
    { url: `${BASE}/operators`,            lastModified: STABLE,      changeFrequency: 'weekly',  priority: 0.7 },
    { url: `${BASE}/for-operators`,        lastModified: STABLE,      changeFrequency: 'weekly',  priority: 0.65 },
    { url: `${BASE}/faq`,                  lastModified: STABLE,      changeFrequency: 'weekly',  priority: 0.7 },
    { url: `${BASE}/help`,                 lastModified: STABLE,      changeFrequency: 'weekly',  priority: 0.65 },
    { url: `${BASE}/help/tourists`,        lastModified: STABLE,      changeFrequency: 'weekly',  priority: 0.65 },
    { url: `${BASE}/help/operators`,       lastModified: STABLE,      changeFrequency: 'weekly',  priority: 0.6 },
    { url: `${BASE}/help/guides`,          lastModified: STABLE,      changeFrequency: 'weekly',  priority: 0.55 },
    { url: `${BASE}/contact`,              lastModified: STABLE,      changeFrequency: 'monthly', priority: 0.6 },
    { url: `${BASE}/legal/privacy`,        lastModified: STABLE,      changeFrequency: 'monthly', priority: 0.4 },
    { url: `${BASE}/legal/terms`,          lastModified: STABLE,      changeFrequency: 'monthly', priority: 0.4 },
    { url: `${BASE}/legal/offer`,          lastModified: STABLE,      changeFrequency: 'monthly', priority: 0.4 },
    // Английские переводы en/legal закрыты noindex (24.11): оригинал русский,
    // в карту сайта не идут. Пара hreflang на страницах сохраняется.
  ];

  // Категории и зонные срезы каталога — динамически, только живые (≥3
  // объектов; тонкие отдают 404 и в sitemap не предлагаются), lastmod из
  // max(updated_at) выборки. БД недоступна → честно без этих страниц,
  // а не статичный список с непроверенным правилом ≥3.
  let categoryPages: MetadataRoute.Sitemap = [];
  try {
    const catalogPages = await getCatalogPages();
    categoryPages = catalogPages.map(p => ({
      url: `${BASE}/routes/${p.path}`,
      lastModified: p.lastModified,
      changeFrequency: 'weekly' as const,
      priority: p.path.includes('/') ? 0.75 : 0.85,
    }));
  } catch (e) {
    fail('каталог', e);
  }

  // Динамические страницы мест (places) — 779 страниц /places/[id]
  let placesPages: MetadataRoute.Sitemap = [];
  try {
    const { rows } = await pool.query<{
      ark_id: string;
      slug: string | null;
      updated_at: Date;
      location_type: string | null;
    }>(`
      SELECT ark_id, slug, updated_at, location_type
      FROM places
      WHERE is_visible = TRUE
        -- Слитое место отвечает 308 на своё основное, которое в sitemap и так
        -- есть: адрес с редиректом sitemap предлагать не должен (Н9).
        AND ${NOT_MERGED('places')}
      ORDER BY updated_at DESC
      LIMIT 2000
    `);
    // Смотровые с каноникалом на родителя и noindex — не в sitemap (Сыщик 21.11).
    placesPages = rows.filter((row) => placeInSitemap(row.slug)).map(row => ({
      url: `${BASE}/places/${row.slug ?? row.ark_id}`,
      lastModified: row.updated_at,
      changeFrequency: 'weekly' as const,
      priority: LOCATION_PRIORITY[row.location_type ?? ''] ?? 0.65,
    }));
  } catch (e) {
    fail('места', e);
  }

  // Страницы статей (11.08). Оглавление без страниц — половина работы:
  // обходчик увидел бы раздел и ни одного текста в нём.
  let articlePages: MetadataRoute.Sitemap = [];
  let articlesUnread = false;
  try {
    const { rows } = await pool.query<{ slug: string; updated_at: Date; source_url: string | null }>(`
      SELECT slug, updated_at, source_url
      FROM articles
      WHERE is_visible = TRUE
      ORDER BY updated_at DESC
      LIMIT 500
    `);
    // Копии источника (noindex, аудит 20.11) в карту не идут: slug в списке
    // lib/articles/noindex или источник — kamchatkaland.ru. Переписанные
    // (миграция 1471) возвращаются с lastmod = updated_at записи.
    // Статья с canonical на посадочную (LANDING_CANONICAL) в карту не идёт.
    articlePages = rows.filter((row) => isArticleIndexable(row.slug, row.source_url) && !LANDING_CANONICAL[`/articles/${row.slug}`]).map((row) => ({
      url: `${BASE}/articles/${row.slug}`,
      lastModified: row.updated_at,
      changeFrequency: 'monthly' as const,
      priority: 0.6,
    }));
  } catch (e) {
    // Без статей, а не выдуманный список адресов — но отказ виден.
    articlesUnread = true;
    fail('статьи', e);
  }
  // Статические статьи из кода (sos-offline-guide, перенесённая из /blog
  // 25.12) в таблице articles не лежат — добавляем их явно, по тем же
  // правилам индексации; lastmod — дата правки записи.
  {
    const seen = new Set(articlePages.map((p) => p.url));
    for (const a of STATIC_SECTION_ARTICLES) {
      const url = `${BASE}/articles/${a.slug}`;
      if (seen.has(url)) continue;
      if (!isArticleIndexable(a.slug, a.sourceUrl) || LANDING_CANONICAL[`/articles/${a.slug}`]) continue;
      articlePages.push({
        url,
        ...(a.updatedAt ? { lastModified: new Date(a.updatedAt) } : {}),
        changeFrequency: 'monthly' as const,
        priority: 0.6,
      });
    }
  }

  // Динамические страницы: все видимые маршруты kamchatka_routes
  let routePages: MetadataRoute.Sitemap = [];
  try {
    // id — в пространстве VIEW, COALESCE(ark_id, id): им карточка /routes/[id]
    // ищет маршрут по UUID. Голый kr.id у записи с заполненным ark_id там не
    // находится — адрес маршрута без slug отвечал бы 404 (тот же дефект, что
    // чинили в /api/trending; аудит SEO 29.09, вечер).
    const { rows } = await pool.query<{
      id: string;
      slug: string | null;
      updated_at: Date;
    }>(`
      SELECT COALESCE(kr.ark_id, kr.id) AS id, kr.slug, kr.updated_at
      FROM kamchatka_routes kr
      WHERE (kr.is_visible = TRUE OR kr.is_visible IS NULL)
        AND kr.merged_into_id IS NULL
        -- Двойник места отвечает 308 на /places/{slug} (решение владельца
        -- 29.09): адрес с редиректом sitemap не предлагает.
        AND NOT EXISTS (SELECT 1 FROM places tp WHERE tp.slug = kr.slug AND tp.is_visible = TRUE)
        -- Статья-двойник «kl-*» отвечает 308 на /articles/{slug} (аудит 02.10):
        -- тот же текст лежал под двумя адресами, второй — с разметкой маршрута.
        AND NOT EXISTS (SELECT 1 FROM articles ta WHERE ta.is_visible = TRUE AND kr.slug = 'kl-' || ta.slug)
      ORDER BY kr.updated_at DESC
      LIMIT 2000
    `);

    // Маршрут с canonical на посадочную (LANDING_CANONICAL) sitemap не предлагает.
    routePages = rows.filter(row => !LANDING_CANONICAL[`/routes/${row.slug ?? row.id}`] && routeInSitemap(row.slug)).map(row => ({
      url: `${BASE}/routes/${row.slug ?? row.id}`,
      lastModified: row.updated_at,
      changeFrequency: 'weekly' as const,
      priority: 0.7,
    }));
  } catch (e) {
    fail('маршруты', e);
  }

  // Детальные страницы жилья /accommodations/[id]
  let accommodationPages: MetadataRoute.Sitemap = [];
  try {
    const { rows } = await pool.query<{ id: string; updated_at: Date }>(
      `SELECT id, updated_at FROM accommodations
       WHERE ${publicAccommodationSql('')}
       ORDER BY updated_at DESC LIMIT 500`
    );
    accommodationPages = rows.map(row => ({
      url: `${BASE}/accommodations/${row.id}`,
      lastModified: row.updated_at,
      changeFrequency: 'weekly' as const,
      priority: 0.7,
    }));
  } catch (e) {
    fail('жильё', e);
  }

  // Реестр гидов: пока одобренных платформой гидов нет, /guides — пустая
  // страница «профили на проверке» (перепись 13.10: 49 слов), и в sitemap
  // её не предлагаем, как пустой раздел жилья. Не смогли спросить — раздел
  // остаётся: «не знаю» не равно «пусто» (§4.0).
  let publicGuides: number | null = null;
  try {
    const { rows } = await pool.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM partners p WHERE ${publicGuideWhere('p')}${registryAdvertSql('p')}`
    );
    publicGuides = rows[0]?.n ?? 0;
  } catch (e) {
    fail('гиды', e);
  }

  // Маркетплейс-туры. Раньше фильтр шёл по is_visible — колонке PLACES,
  // которой у operator_tours нет: запрос падал, catch молчал, и в sitemap
  // не было НИ ОДНОЙ карточки тура (аудит «как ИИ видят Ведар», 08.08 —
  // обходчики не находили каталог). Витринные флаги туров — is_active и
  // is_published (837).
  let marketplacePages: MetadataRoute.Sitemap = [];
  try {
    // Тот же предикат и та же связка с партнёром, что у витрины и карточки
    // (lib/tours/public-visibility, tour-detail-query): срез 02.10 — в
    // sitemap 12 туров, на /about 11; тур без строки партнёра карточкой
    // не открывается, и в sitemap ему не место.
    const { rows } = await pool.query<{ id: string; slug: string | null; updated_at: Date }>(
      `SELECT ot.id, ot.slug, ot.updated_at FROM operator_tours ot
       JOIN partners p ON ot.operator_id = p.id
       WHERE ${publicTourSql('ot')}
       ORDER BY ot.updated_at DESC LIMIT 500`
    );
    marketplacePages = rows.map(row => ({
      url: `${BASE}${tourPath(row)}`,
      lastModified: row.updated_at,
      changeFrequency: 'weekly' as const,
      priority: 0.85,
    }));
  } catch (e) {
    // Молчаливый catch прятал сломанный фильтр — теперь причину видно в логах.
    fail('туры', e);
  }

  // Подборки (collections)
  let collectionPages: MetadataRoute.Sitemap = [];
  try {
    const { rows } = await pool.query<{ slug: string; updated_at: Date }>(
      `SELECT slug, updated_at FROM collections
       WHERE is_public = true
       ORDER BY updated_at DESC LIMIT 200`
    );
    collectionPages = rows.map(row => ({
      url: `${BASE}/collections/${row.slug}`,
      lastModified: row.updated_at,
      changeFrequency: 'weekly' as const,
      priority: 0.7,
    }));
  } catch (e) {
    // Молчал годами: колонка называлась is_published, а в таблице is_public —
    // подборки не попадали в sitemap ни разу, и отличить это от «таблицы нет»
    // было нечем.
    fail('подборки', e);
  }

  // Профили операторов и гидов с турами /operators/[slug]. Правило — в
  // lib/seo/partner-sitemap (09.11): страница открывается только при
  // is_public (без него sitemap раздавал 404, Н9); гид — с туром на витрине;
  // тестовый стенд — никогда.
  let operatorPages: MetadataRoute.Sitemap = [];
  try {
    const rows = await partnerSitemapRows(pool);
    operatorPages = rows.map(row => ({
      url: `${BASE}/operators/${row.slug}`,
      lastModified: row.updated_at,
      changeFrequency: 'weekly' as const,
      priority: 0.65,
    }));
  } catch (e) {
    // То же самое: фильтр стоял по partner_type, которого в partners нет —
    // профили операторов в sitemap не попадали, и отказ был не виден.
    fail('операторы', e);
  }

  // Страницы перевозчиков /transfers/[slug] (стандарт карточки трансфера,
  // 13.10). Условие то же, что у самой страницы: публичный партнёр категории
  // transfer со slug — иначе sitemap раздавал бы адреса, отвечающие 404.
  let carrierPages: MetadataRoute.Sitemap = [];
  try {
    const { rows } = await pool.query<{ slug: string; updated_at: Date }>(
      `SELECT slug, updated_at FROM partners
       WHERE category = 'transfer' AND slug IS NOT NULL AND ${publicPartnerSql('')}
       ORDER BY updated_at DESC LIMIT 200`
    );
    carrierPages = rows.map(row => ({
      url: `${BASE}${carrierPagePath(row.slug)}`,
      lastModified: row.updated_at,
      changeFrequency: 'weekly' as const,
      priority: 0.6,
    }));
  } catch (e) {
    fail('перевозчики', e);
  }

  // Страницы прокатчиков /car-rental/[slug] (витрина проката, 23.10). Условие
  // то же, что у самой страницы: публичный партнёр со slug и живым прайсом
  // проката — не категория карточки («Лагуна Прокат» заведена перевозчиком).
  let rentalPages: MetadataRoute.Sitemap = [];
  try {
    const { rows } = await pool.query<{ slug: string; updated_at: Date }>(
      `SELECT p.slug, p.updated_at FROM partners p
       WHERE p.slug IS NOT NULL AND ${publicPartnerSql('p')}
         AND ${HAS_ACTIVE_RENTAL_OFFERS_SQL('p')}
       ORDER BY p.updated_at DESC LIMIT 200`
    );
    // Прокатчик под паузой (lib/rental/site-pause) в sitemap не стоит: его
    // страница открывается только по прямой ссылке из MCP и A2A.
    rentalPages = rentalOnSite(rows).shown.map(row => ({
      url: `${BASE}${rentalPagePath(row.slug)}`,
      lastModified: row.updated_at,
      changeFrequency: 'weekly' as const,
      priority: 0.6,
    }));
  } catch (e) {
    fail('прокатчики', e);
  }

  // Карточки парков (01.10): с серверной отрисовкой у них есть содержимое —
  // прежде страница собиралась в браузере, и поисковик видел 12–13 слов.
  let parkPages: MetadataRoute.Sitemap = [];
  try {
    const { rows } = await pool.query<{ slug: string; updated_at: Date }>(
      `SELECT slug, updated_at FROM parks
       WHERE is_active = true
       ORDER BY display_name LIMIT 50`
    );
    parkPages = rows.map(row => ({
      url: `${BASE}/park/${row.slug}`,
      lastModified: row.updated_at,
      changeFrequency: 'monthly' as const,
      priority: 0.75,
    }));
  } catch (e) {
    fail('парки', e);
  }

  // Китайские страницы из базы. Туры — все живые (китайские факты, не
  // дожидаясь перевода прозы). Места — только со свежим переводом: иначе под
  // китайским адресом был бы русский текст. Переводы не прочитались — туры
  // остаются (они от таблицы не зависят), места не выдаются за «переводов нет».
  // Адреса собирает тот же zhPageUrls, что у пинга IndexNow.
  let zhDetailPages: MetadataRoute.Sitemap = [];
  const zhDetailToPages = (detail: { path: string; lastModified: Date | null }[]): MetadataRoute.Sitemap => {
    const lastmod = new Map(detail.map((d) => [`${BASE}${d.path}`, d.lastModified]));
    return zhPageUrls(BASE, detail.map((d) => d.path))
      .filter((url) => lastmod.has(url))
      .map((url) => ({
        url,
        lastModified: lastmod.get(url) ?? undefined,
        changeFrequency: 'weekly' as const,
        priority: 0.6,
      }));
  };
  try {
    zhDetailPages = zhDetailToPages(await loadZhDetailEntries());
  } catch (e) {
    if (e instanceof ZhTranslationsUnread) {
      fail('переводы китайских мест', e);
      zhDetailPages = zhDetailToPages(e.tours);
    } else {
      fail('китайские страницы', e);
    }
  }

  // Пустой раздел жилья — тонкая страница с обещанием «реальных цен»: пока нет
  // ни одного опубликованного объекта, в sitemap её не предлагаем (Н9).
  const staticLive = staticPages
    .filter((p) => accommodationPages.length > 0 || p.url !== `${BASE}/accommodations`)
    // Оглавление статей закрыто noindex, пока в индексе нет ни одной статьи
    // (lib/articles/noindex). Секция не прочиталась — оглавление остаётся.
    .filter((p) => articlePages.length > 0 || articlesUnread || p.url !== `${BASE}/articles`)
    .filter((p) => publicGuides !== 0 || p.url !== `${BASE}/guides`);

  // Страница-список меняется, когда меняется её содержимое. `new Date()` у
  // /places, /routes, /catalog говорил «изменено сейчас» на каждом запросе
  // sitemap — и поисковик учится не верить lastmod сайта целиком (аудит
  // 01.10). Секция не прочиталась — у списка остаётся прежняя дата.
  const listOf: Array<[string, MetadataRoute.Sitemap]> = [
    [`${BASE}/places`, placesPages],
    [`${BASE}/routes`, routePages],
    [`${BASE}/catalog`, marketplacePages],
    [`${BASE}/hub/fishing`, marketplacePages],
    [`${BASE}/accommodations`, accommodationPages],
    [`${BASE}/collections`, collectionPages],
    [`${BASE}/operators`, operatorPages],
    [`${BASE}/articles`, articlePages],
    [`${BASE}/park`, parkPages],
    [`${BASE}/calendar`, marketplacePages],
  ];
  for (const [url, section] of listOf) {
    const at = latestModified(section);
    const page = staticLive.find((e) => e.url === url);
    if (at && page) page.lastModified = at;
  }
  // Живые страницы (/, /safety, /svodka, /flights и др.): lastmod —
  // время СНИМКА их данных или дата правки записей, из которых они считаются, а
  // не время запроса карты (Сыщик 05.12; прежде у 18 адресов стоял `new Date()`,
  // и поисковик перестаёт верить lastmod сайта целиком). Времени нет — у адреса
  // нет `<lastmod>`, а не «сейчас». Источники и правила — lib/seo/live-snapshot.
  {
    const snapshots = await loadLiveSnapshotTimes();
    const live = liveLastmods(
      snapshots,
      { tours: latestModified(marketplacePages), stays: latestModified(accommodationPages) },
      BASE,
    );
    for (const page of staticLive) {
      if (!live.has(page.url)) continue;
      const at = live.get(page.url);
      if (at) page.lastModified = at;
      else delete page.lastModified;
    }
  }
  // Хаб /park: вводный текст (21.11) — тоже правка страницы; дата — позднейшая
  // из записей парков и ревизии текста.
  {
    const hub = staticLive.find((e) => e.url === `${BASE}/park`);
    const rev = new Date(`${PARK_HUB_TEXT_REVISION}T00:00:00Z`);
    if (hub && (!hub.lastModified || new Date(hub.lastModified) < rev)) hub.lastModified = rev;
  }
  // Посадочные под запросы — списки туров (и одна — перевозчиков). Дата — самое
  // позднее изменение туров и перевозчиков; не прочиталось ничего — даты нет
  // вовсе: «не знаю» честнее, чем «изменено сейчас» (§4.0).
  const landingAt = latestModified([...marketplacePages, ...carrierPages]);
  if (landingAt) {
    const landingUrls = new Set(QUERY_LANDINGS.map((l) => `${BASE}${l.path}`));
    for (const page of staticLive) if (landingUrls.has(page.url)) page.lastModified = landingAt;
  }
  // Апгрейды посадочных Сыщика (страница жила раньше, текст — посадочной):
  // lastmod — дата ревизии текста, та же, что Article.dateModified на странице
  // (Сыщик 21.11: у /dolina-gejzerov-ekskursiya стояла дата туров, у Паратунки —
  // дата записи места).
  const upgradeAt = new Map(LANDINGS.filter((l) => l.type === 'upgrade').map((l) => [`${BASE}${l.path}`, new Date(`${l.dateModified ?? l.date}T00:00:00Z`)]));
  for (const page of [...staticLive, ...placesPages]) {
    const at = upgradeAt.get(page.url);
    if (at) page.lastModified = at;
  }

  const entries: MetadataRoute.Sitemap = [
    ...staticLive,
    ...categoryPages,
    ...placesPages,
    ...articlePages,
    ...routePages,
    ...accommodationPages,
    ...marketplacePages,
    ...collectionPages,
    ...operatorPages,
    ...carrierPages,
    ...rentalPages,
    ...parkPages,
    ...zhDetailPages,
  ];
  return { entries: tourFirstOrder(entries, BASE), degraded };
}

/** Только записи — для IndexNow bulk, которому полнота не нужна для ответа. */
export async function collectSitemapEntries(): Promise<MetadataRoute.Sitemap> {
  return (await collectSitemapEntriesWithStatus()).entries;
}

/** Самая поздняя дата изменения в секции; `null` — дат нет. */
export function latestModified(section: MetadataRoute.Sitemap): Date | null {
  let max: number | null = null;
  for (const e of section) {
    if (e.lastModified == null) continue;
    const t = new Date(e.lastModified).getTime();
    if (!Number.isNaN(t) && (max === null || t > max)) max = t;
  }
  return max === null ? null : new Date(max);
}
