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
    { url: `${BASE}/blog`,                 changeFrequency: 'daily',   priority: 0.75 },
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