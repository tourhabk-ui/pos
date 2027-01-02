'use client';
import { RecentViews } from '@/components/recent/RecentViews';

import { CATALOG_SEARCH_FORM_TOOL, isAgentInvokedSubmit, toolParam } from '@/lib/webmcp/form-attrs';
import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { replaceListUrl } from '@/lib/offline/replace-list-url';
import { CatalogPagination } from '@/components/marketplace/CatalogPagination';
import { CATALOG_PAGE_SIZE } from '@/lib/tours/marketplace-constants';
import {
  createEmptyFacetState,
  evaluateFacets,
  parseFacetStateFromParams,
  removeActiveChip,
  serializeFacetStateToParams,
  type ActiveChip,
  type FacetState,
} from '@/lib/search/facets';
import {
  CATALOG_PRICE_CHIPS,
  CATALOG_QUICK_PRESETS,
  buildCatalogFacetSpecs,
  matchCatalogTourSearch,
  type PartySizeBucket,
} from '@/lib/search/catalog-facets';
import {
  ActiveFacetChips,
  CatalogTravelerPartyCard,
  FacetDrawer,
  FacetSidebar,
  QuickPresetStrip,
} from '@/components/search/facets';
import { wishlistFailureText } from '@/lib/wishlist/contract';
import {
  ChevronRight, Heart,
  AlertCircle, Sparkles, Search, SlidersHorizontal,
  X, Mountain, ArrowRight, Send,
} from 'lucide-react';
import type { CatalogSummary } from '@/lib/search/tour-search';
import { OFFER_ORDER_NOTE_TURNS, SORT_CHOICE_NOTE_RU } from '@/lib/tours/offer-order';
import {
  catalogAvailability, AVAILABILITY_LABEL,
} from '@/lib/tours/catalog-availability';

/* ─── Types ─── */

interface Tour {
  id: number;
  /** Адрес карточки (ЧПУ, 1114). */
  slug?: string | null;
  title: string;
  /** Тексты для поиска: в первом HTML их нет (`toCatalogTour`), дочитываются при поиске. */
  description?: string | null;
  short_description?: string | null;
  base_price: number;
  price_old: number | null;
  price_unit: string | null;
  activity_type: string;
  location_type: string;
  location_name: string | null;
  tour_image: string | null;
  operator_name: string;
  operator_id: string;
  /** partners.is_verified: «проверен» пишется только при true (§4.0). */
  operator_verified?: boolean | null;
  /** partners.slug / partners.is_public — страница оператора; нет — имя текстом (13.10). */
  operator_slug?: string | null;
  operator_public?: boolean | null;
  bookings_count: number;
  duration_hours: number | null;
  duration_type: string | null;
  multi_day_count: number | null;
  difficulty: string | null;
  included?: string[] | null;
  kids_friendly?: boolean;
  included_groups?: readonly string[];
  season_start: string | null;
  season_end: string | null;
  /**
   * Есть ли открытая дата со свободными местами — сервер считает это в
   * lib/search/tour-search. Необязательное в типе намеренно: не пришло —
   * значит «не знаем», и карточка говорит «Даты по запросу», а не «Есть даты».
   */
  has_availability?: boolean | null;
  /**
   * Оператор выезжает «в любой день сезона», и сезон открыт (`anyDayOpenSql`,
   * #3476). Не пришло — не знаем, строка прежняя.
   */
  any_day_open?: boolean | null;
  /**
   * Тур ведёт календарь (`keepsScheduleSql`). false — календаря нет, и без
   * окна сезона тур принимает заявку на любую дату (`acceptsAnyDate`). Не
   * пришло — не знаем, строка прежняя.
   */
  keeps_schedule?: boolean | null;
  /**
   * Ближайшая дата со свободными местами 'YYYY-MM-DD' — то же поле строки
   * выдачи (lib/search/tour-search, nearestFreeDateSql), по которому строится
   * порядок. Строка «Ближайшая дата: ДД.ММ» на карточке (владелец 11.12 «да»)
   * берётся только отсюда; не пришло или null — строки нет.
   */
  nearest_free_date?: string | null;
}

/* ─── Constants ─── */

/**
 * Подписи — из единого словаря (lib/tours/labels). Свои копии здесь и привели
 * к тому, что `boat_trip` в каталоге назывался «Морской тур», в карточке
 * «Морские туры», а кое-где «Сплав» — то есть морская прогулка выдавалась за
 * сплав. Короткие подписи для чипов живут в том же словаре (ACTIVITY_SHORT).
 *
 * Сетка плиток направлений (CATEGORY_DATA) и сводка StatsBar удалены (аудит
 * П5, #47/#54/#60/#130): плитки и чипы были двумя фильтрами одного состояния
 * с разными названиями, шесть из восьми плиток были мёртвыми, а сводка
 * показывала «—» до второго запроса. Остался один фильтр — чипы по
 * направлениям, где туры ЕСТЬ, со счётчиком из серверной сводки.
 */
import { activityLabel, priceUnitLabel } from '@/lib/tours/labels';
import { photoSrc, photoSrcSet } from '@/lib/images/variant';
import { platePhotoSrc } from '@/lib/images/plate-photo';
import { BEAR_FALLBACK, shortCredit } from '@/lib/media/wildlife-photos';

const HERO_SRC = '/images/marketplace/hero-marketplace.jpg';
/** Тот же снимок в копиях главной: телефону 100 КБ вместо 260 (30.12), и он уже в кэше у пришедших с главной. */
const HERO_PHONE_SRC = '/images/hero/vulkan-osenyu.jpg';
import { plural } from '@/lib/home/data-freshness';
import { tourPhotoPosition } from '@/lib/tours/photo-focus';
import { tourPath } from '@/lib/tours/tour-url';
import { TripDates } from '@/components/marketplace/TripDates';
import { parseTrip, readTrip, tripLabel, tripParam, type TripWindow } from '@/lib/tours/trip-window';
import { ANY_DATE_LINE, acceptsAnyDate, onRequestLine } from '@/lib/tours/request-window';
import { anyDayCatalogLine } from '@/lib/tours/schedule-kind';
import { kamchatkaDate } from '@/lib/analytics/kamchatka-day';
import { cardDuration, cardPrice } from '@/lib/tours/card-facts';
import { OperatorNameLink } from '@/components/operators/OperatorNameLink';
import { sessionState } from '@/lib/auth/session-state';

const ACTIVITY_IMAGES: Record<string, string> = {
  fishing:    '/images/activities/fishing.jpg',
  trekking:   '/images/activities/volcanoes.jpg',
  thermal:    '/images/activities/hotsprings.jpg',
  helicopter: '/images/activities/helicopter.jpg',
  rafting:    '/images/activities/rafting.jpg',
  boat_trip:  '/images/activities/sea.jpg',
  bears:      BEAR_FALLBACK.src,
  snowmobile: '/images/activities/snowmobile.jpg',
};

/**
 * Порядок по умолчанию — правило 1в (слово владельца 29.10): сначала туры со
 * свободными местами по ближайшему выезду, остальные — жребием дня. Это не
 * «рекомендуемые»: платформа никого не рекомендует выше других. «Новые» сняты —
 * новизна в порядок не входит. Цену включает сам турист, с подписью под выбором.
 */
const SORT_OPTIONS = [
  { value: 'recommended', label: 'Сначала с местами' },
  { value: 'price_asc',   label: 'Цена: дешевле' },
  { value: 'price_desc',  label: 'Цена: дороже' },
];

/** Сколько туров дозапрашивает «Показать ещё» — тот же размер, что первая страница. */
const PAGE_SIZE = 50;
/**
 * Сколько туров на одной странице каталога (#3989, аудит сайта 01.12; шаг 5
 * Эскиза 13.12). Сервер читает все туры (CATALOG_FIRST_PAGE), но на телефоне
 * 77 карточек с фото, ценой и кнопками — длинная тяжёлая страница. До 13.12
 * остальные туры стояли под карточками хвостом из 53 строк-ссылок (страница
 * 24 000 px). Теперь страницы: 24 карточки и пагинация /catalog?page=N —
 * настоящими ссылками, так что у каждого тура по-прежнему есть ссылка в HTML
 * каталога, у робота — rel="next"/"prev", а у человека — короткая страница.
 */
export const CATALOG_FULL_CARDS = CATALOG_PAGE_SIZE;

/** Потолок `limit` роута (MarketplaceToursQuerySchema): перечитывание с начала не просит больше. */
const MAX_PAGE = 100;

/**
 * Прозрачность токена — через color-mix, а не классом `bg-[var(--x)]/N`:
 * Tailwind 3.4 не накладывает /N на var(), такой класс не генерируется вовсе,
 * и у пилюли героя, рамки баннера и подложки ошибки фона не было (аудит П5,
 * #53). Сторож: tests/unit/catalog-storefront.test.ts.
 */
const mix = (token: string, pct: number) => `color-mix(in srgb, var(${token}) ${pct}%, transparent)`;

/** Чипы/варианты фильтра — цель нажатия не меньше 44px (аудит П5, #136). */
const CHIP_BASE = 'min-h-[44px] px-4 rounded-lg text-sm font-medium border transition-all duration-200 inline-flex items-center';
// Текст на акценте — токен --on-accent (globals.css): тёмный в тёмной теме,
// белый в светлой; контраст выше 4.5:1 в обеих.
const CHIP_ON = 'bg-[var(--accent)] border-[var(--accent)] text-[var(--on-accent)]';
const CHIP_OFF = 'border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-card)]';

/* ─── Helpers ─── */

const formatDuration = (tour: Tour): string | null => cardDuration(tour);

const rub = (n: number) => `${n.toLocaleString('ru-RU')} ₽`;

/**
 * «ДД.ММ» ближайшей даты тура для карточки /catalog (владелец 11.12 «да»:
 * одна серая строка «Ближайшая дата: ДД.ММ» под «длительность · оператор»).
 *
 * Дата — только из `nearest_free_date` строки выдачи: ближайшая дата календаря
 * тура (`tour_availability`) не раньше сегодняшнего дня по Камчатке, не
 * отменённая и не удалённая, со свободными местами (nearestFreeDateSql).
 * Ничего не выдумывается: нет даты, дата не строкой 'YYYY-MM-DD' или дата
 * раньше сегодня — null, и строки на карточке нет (без «Сезон», «По запросу»
 * и заглушек). Сравнение с сегодняшним днём идёт при отрисовке, поэтому
 * прошедшая дата из кэша выдачи (600 с на сервере, до 3 мин у CDN для API)
 * на карточке не появится.
 */
export function nearestDateDayMonth(value: unknown, today: string): string | null {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const [, y, mo, d] = m;
  const month = Number(mo), day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(Number(y), month - 1, day));
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  if (value < today) return null;
  return `${d}.${mo}`;
}

/* ─── Skeleton ─── */

function TourCardSkeleton() {
  return (
    <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl overflow-hidden">
      <div className="ds-skeleton aspect-[16/10] w-full" />
      <div className="p-4 space-y-3">
        <div className="ds-skeleton h-3 w-1/3 rounded" />
        <div className="ds-skeleton h-5 w-4/5 rounded" />
        <div className="ds-skeleton h-3 w-full rounded" />
        <div className="ds-skeleton h-3 w-3/4 rounded" />
        <div className="ds-skeleton h-4 w-1/4 rounded mt-4" />
      </div>
    </div>
  );
}

/* ─── Hero Section ─── */

/**
 * Герой — на всю ширину БЕЗ отрицательных полей. Прежний `-mx-4 sm:-mx-6
 * lg:-mx-8` был рассчитан на родителя с px-4, а у .ds-page боковых отступов
 * нет: страница выходила шире экрана на 16/32px, fixed-шапка с SOS уезжала
 * вверх, кнопка заявки — за нижний край (аудит П5, #8/#12/#113).
 *
 * Факт в герое — из серверной сводки: «8 туров от 13 000 ₽». Сводки нет —
 * строки нет, а не выдуманное число и не «—» (§4.0).
 */
function HeroSection({ summary }: { summary: CatalogSummary | null }) {
  const fact = summary && summary.total > 0
    ? `${summary.total} ${plural(summary.total, 'тур', 'тура', 'туров')}${summary.minPrice != null ? ` от ${rub(summary.minPrice)}` : ''}`
    : null;
  return (
    <section className="relative overflow-hidden mb-3 sm:mb-8" aria-label="Туры на Камчатку">
      {/* Герой шёл оригиналом JPEG 1280 px, 576 КБ, в клетку 412×151 на телефоне
          (аудит 02.10). srcSet из нарезанных WebP: 640 — 46 КБ, 1280 — 260 КБ. */}
      <picture>
        {/* На телефоне это полоса высотой 87 точек под тёмной накидкой: по полной
            ширине плотный экран брал снимок 1024 — 103 КБ вместо 35 (31.12). */}
        <source media="(max-width: 640px)" srcSet={photoSrcSet(HERO_PHONE_SRC)} sizes="48vw" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={photoSrc(HERO_SRC, 1280)}
          srcSet={photoSrcSet(HERO_SRC)}
          sizes="100vw"
          alt="Камчатка — земля вулканов"
          fetchPriority="high"
          decoding="async"
          className="absolute inset-0 w-full h-full object-cover"
        />
      </picture>
      <div className="absolute inset-0 bg-gradient-to-r from-black/80 via-black/55 to-black/20" />
      <div className="relative mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 py-3 sm:py-12 lg:py-14">
        {/* «Туры на Камчатку» — ровно запрос, с которым сюда приходят
            (аудит SEO 29.09, вечер); «Туры Камчатки» его не содержал. */}
        <h1
          className="text-[28px] sm:text-4xl lg:text-5xl font-bold text-white leading-tight"
          style={{ fontFamily: 'var(--font-playfair)' }}
        >
          Туры на Камчатку
        </h1>
        {fact && (
          <p className="mt-1 text-base sm:text-lg text-white/90 font-medium tabular-nums">
            {fact}
          </p>
        )}
        <p className="hidden sm:block mt-2 text-base text-white/80 leading-relaxed max-w-lg">
          Готовые туры от операторов: состав, цена и даты — до заявки.
        </p>
        <div className="hidden sm:flex gap-2 sm:gap-3 mt-3 sm:mt-6">
          <a href="#tours" className="ds-btn ds-btn-primary px-4 sm:px-5 whitespace-nowrap">
            Смотреть туры
            <ArrowRight className="w-4 h-4" />
          </a>
          <Link
            href="/planner"
            className="ds-btn px-3 sm:px-4 whitespace-nowrap text-white border border-white/30 bg-black/40 hover:bg-black/60 transition-all duration-200"
          >
            <Sparkles className="w-4 h-4" aria-hidden />
            <span className="sm:hidden">С Кузьмичом</span>
            <span className="hidden sm:inline">Подобрать с Кузьмичом</span>
          </Link>
        </div>
      </div>
    </section>
  );
}

/* ─── Tour Card ─── */

/**
 * Простая карточка тура (владелец 11.12, «остальное да»; макет Связного —
 * design/route-cards): фото сверху, под ним сплошной блок — вид тура,
 * название, «срок · оператор», цена и одна кнопка «Смотреть тур». Заявка
 * подаётся на странице тура, а не с карточки.
 *
 * Было (до 11.12): рейл иконок на стекле, плашка срока на стекле, затемнение
 * фото, «что входит +N», слоган, «проверен», «Есть даты», «Сезон», сложность,
 * место. Всё это есть на странице тура; данные из API не убраны, убрана только
 * подача. Стекла на карточке нет: фон везде сплошной (CLAUDE.md §2).
 *
 * Статус дат говорит словом только там, где даты НЕ открыты («Даты по запросу»,
 * «Сезон завершён…», окно сезона): это честность карточки (#3473, #3476),
 * молчание о ней было бы обещанием, которого тур не даёт. «Есть даты» — норма
 * и места не занимает.
 *
 * Шрифты — Playfair (заголовок) и Outfit (остальное) по §3.
 * Корзины на карточке нет (решение владельца 24.09, развилка 6).
 */
function TourCard({
  tour,
  isLiked,
  onToggleLike,
  priority = false,
  tripDate,
}: {
  tour: Tour;
  isLiked: boolean;
  onToggleLike: (tourId: number) => void;
  /** Первая карточка — элемент LCP витрины на телефоне: грузится сразу. */
  priority?: boolean;
  /** Каталог отобран по дням поездки: дата выезда или null — дату подтвердит оператор. */
  tripDate?: string | null;
}) {
  const activity = activityLabel(tour.activity_type, true);
  // 640-вариант: оптимизатор Next выключен, без нарезки карточка каталога
  // грузила оригинал (см. lib/images/variant.ts).
  const plainSrc = photoSrc(tour.tour_image ?? ACTIVITY_IMAGES[tour.activity_type] ?? '/images/activities/volcanoes.jpg', 640);
  // Вертикальный снимок 640×853 в рамке 16:10 показывает меньше половины строк,
  // а телефон качал весь файл: фото первой карточки — 74 КБ, элемент LCP витрины
  // (замер 04.12: 5,1 с). Копия под рамку 4:3 (lib/images/plate-crop) тех же 640
  // по ширине, но без срезаемых строк — 44 КБ. Кадр на экране тот же: копия
  // обрезана по той же точке снимка, по которой рамка режет её дальше. Только у
  // своего снимка тура: у заглушки по виду активности точка кадра другая.
  const croppedSrc = platePhotoSrc(tour.tour_image);
  // Копии в хранилище нет или она не дошла — обычная копия 640 другим запросом.
  const [cropFailed, setCropFailed] = useState(false);
  const photoRef = useRef<HTMLImageElement>(null);
  const imageSrc = croppedSrc && !cropFailed ? croppedSrc : plainSrc;
  // Отказ ловится своим слушателем, а не свойством `onError` у next/image: с
  // ним компонент при каждой перерисовке присваивает картинке её же адрес
  // (`img.src = img.src`, обход потерянной до гидратации ошибки), и лайк,
  // фильтр или «показать ещё» перезапрашивали бы фото каждой карточки, включая
  // первую — элемент LCP (находка Bugbot, #4116). Ошибку, случившуюся до
  // гидратации, слушатель не услышит: после монтирования снимок сверяется сам —
  // загрузка кончилась, а ширины нет.
  useEffect(() => {
    const img = photoRef.current;
    if (!croppedSrc || cropFailed || !img) return;
    if (img.complete && img.naturalWidth === 0) {
      setCropFailed(true);
      return;
    }
    const onFail = () => setCropFailed(true);
    img.addEventListener('error', onFail);
    return () => img.removeEventListener('error', onFail);
  }, [croppedSrc, cropFailed]);
  // Заглушка «Медведи» — снимок с названным автором (09.10); подпись видна там,
  // где показан чужой кадр, и только там: свой снимок тура подписи не получает.
  const placeholderCredit = !tour.tour_image && tour.activity_type === 'bears' ? BEAR_FALLBACK.credit : null;
  const duration = formatDuration(tour);
  const nearestDate = nearestDateDayMonth(tour.nearest_free_date, kamchatkaDate(new Date()));
  const availability = catalogAvailability(tour);
  // Без календаря с записанным сезоном — одна строка «Сезон …, даты — по
  // запросу у оператора» (#3473), а не голое «Даты по запросу».
  // Оператор выезжает в любой день сезона (#3476): так он записал сам, и
  // карточка говорит его словом, а не «даты по запросу».
  const anyDay = availability !== 'dates' && tour.any_day_open === true
    ? anyDayCatalogLine(tour, kamchatkaDate(new Date()))
    : null;
  // Календаря и окна сезона нет — заявка на любую дату, места подтвердит
  // оператор (слово владельца 02.12 «1»). Мест строка не обещает.
  const anyDate = availability !== 'dates' && anyDay == null && acceptsAnyDate(tour, kamchatkaDate(new Date()));
  const availabilityText = anyDay
    ?? (anyDate ? ANY_DATE_LINE
      : availability === 'on_request'
        ? onRequestLine(tour, kamchatkaDate(new Date()))
        : AVAILABILITY_LABEL[availability]);
  const priceOld = tour.price_old ? Number(tour.price_old) : null;
  const basePrice = cardPrice(tour);
  const href = tripDate ? `${tourPath(tour)}?date=${tripDate}` : tourPath(tour);
  return (
    // Фото сверху, текст под ним — решение владельца 29.09; с 11.12 карточка
    // простая: ни стекла, ни рейла иконок, ни затемнения. Текст стоит сплошным
    // блоком на --bg-card (CLAUDE.md §2).
    <div className="group relative flex flex-col rounded-2xl overflow-hidden bg-[var(--bg-card)] border border-[var(--border)] shadow-sm hover:shadow-md transition-shadow duration-200">
      {/* Навигация по всей карточке (под оверлеями) — сразу на канонический
          адрес: /marketplace/* уходит 308-редиректом (#129). */}
      <Link href={href} className="absolute inset-0 z-[1]" aria-label={tour.title} />

      <div className="relative aspect-[16/9] sm:aspect-[16/10] overflow-hidden bg-[var(--bg-hover)]">
        <Image
          ref={photoRef}
          src={imageSrc}
          alt={tour.title}
          fill
          priority={priority}
          fetchPriority={priority ? 'high' : undefined}
          sizes="(max-width: 768px) 100vw, (max-width: 1024px) 50vw, 33vw"
          className="object-cover"
          style={{ objectPosition: tourPhotoPosition(tour.tour_image), filter: 'saturate(1.12) contrast(1.04)' }}
        />
        {/* Подпись автора чужого кадра-заглушки — обязательна (09.10), но на
            сплошной плашке, без стекла. */}
        {placeholderCredit && (
          <span className="absolute bottom-2 left-2 z-[2] px-2 py-0.5 rounded-full text-xs leading-tight text-[var(--text-secondary)] bg-[var(--bg-card)] border border-[var(--border)] pointer-events-none">
            Фото: {shortCredit(placeholderCredit)}
          </span>
        )}

        {/* Избранное — сплошной белый круг, цель 44px */}
        <button
          type="button"
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); onToggleLike(tour.id); }}
          aria-label={isLiked ? 'Убрать из избранного' : 'В избранное'}
          aria-pressed={isLiked}
          className="absolute top-2 right-2 z-[3] w-11 h-11 rounded-full grid place-items-center bg-[var(--bg-card)] border border-[var(--border)] transition-colors duration-200 hover:bg-[var(--bg-hover)]"
        >
          <Heart className={`w-5 h-5 ${isLiked ? 'fill-[var(--accent)] text-[var(--accent)]' : 'text-[var(--text-secondary)]'}`} />
        </button>
      </div>

      {/* Текст — сплошным блоком под фото; кнопка непрозрачная */}
      <div
        className="relative z-[2] flex flex-col flex-1 p-3.5 sm:p-4 text-[var(--text-primary)] pointer-events-none"
        style={{ fontFamily: 'var(--font-outfit)' }}
      >
        <p className="mb-1 text-xs font-semibold leading-tight text-[var(--text-secondary)]">{activity}</p>

        <h3
          className="text-lg sm:text-xl font-semibold leading-tight line-clamp-2"
          style={{ fontFamily: 'var(--font-playfair)', textWrap: 'balance' }}
        >
          {tour.title}
        </h3>

        {/* Срок · оператор. Нет срока в данных — его нет и здесь. Имя — ссылка
            на страницу оператора (владелец 13.10); блок pointer-events-none,
            поэтому ссылке — auto. py-1 -my-1: цель 24 px по высоте
            (Lighthouse, прогон 14). */}
        <p data-testid="tour-card-meta" className="mt-1.5 text-sm text-[var(--text-secondary)]">
          {duration && <span data-testid="tour-duration">{duration}{' · '}</span>}
          <OperatorNameLink name={tour.operator_name} slug={tour.operator_slug} isPublic={tour.operator_public} className="pointer-events-auto py-1 -my-1" />
        </p>

        {/* Ближайшая дата — одна серая строка сразу под «длительность ·
            оператор» (владелец 11.12 «да»). Только настоящая будущая дата из
            данных; нет её — строки нет. Без бейджей и чипов, цвет — тот же
            приглушённый токен, что у строки выше. */}
        {tripDate !== undefined && (
          <p data-testid="tour-trip-date" className="mt-0.5 text-sm text-[var(--text-primary)]">
            {tripDate ? `Выезд ${nearestDateDayMonth(tripDate, '')} — в дни вашей поездки` : 'Дату в эти дни подтвердит оператор'}
          </p>
        )}
        {tripDate === undefined && nearestDate && (
          <p data-testid="tour-nearest-date" className="mt-0.5 text-sm text-[var(--text-secondary)]">
            Ближайшая дата: {nearestDate}
          </p>
        )}

        {tripDate === undefined && availability !== 'dates' && (
          <p data-testid="tour-availability" className="mt-1 text-[13px] leading-snug text-[var(--text-secondary)]">{availabilityText}</p>
        )}

        {/* Цена, ниже — единственная кнопка. mt-auto — низ карточек в ряду
            выровнен. */}
        <div className="mt-auto pt-2 flex flex-col items-stretch gap-3 pointer-events-auto">
          <span className="whitespace-nowrap leading-tight">
            {basePrice != null && priceOld && priceOld > basePrice && (
              <span className="mr-1.5 text-xs text-[var(--text-secondary)] line-through tabular-nums">{rub(priceOld)}</span>
            )}
            {basePrice != null ? (
              <>
                <span data-testid="tour-price" className="text-[22px] font-bold tabular-nums">{rub(basePrice)}</span>{' '}
                <span className="text-sm text-[var(--text-secondary)]">{priceUnitLabel(tour.price_unit, true)}</span>
              </>
            ) : (
              <span data-testid="tour-price" className="text-lg font-semibold text-[var(--text-secondary)]">Цена по запросу</span>
            )}
          </span>
          <Link
            href={href}
            onClick={(e) => e.stopPropagation()}
            className="ds-btn ds-btn-primary w-full justify-center px-4 whitespace-nowrap"
          >
            Смотреть тур
          </Link>
        </div>
      </div>
    </div>
  );
}

/* ─── Planner Banner ─── */

function PlannerBanner({ wide }: { wide: boolean }) {
  return (
    // Стоит четвёртым. В два и в четыре столбца — плитка в ряду с турами: полоса
    // во всю ширину оставляла дыру рядом с третьей карточкой (23.12). Туров ровно
    // два — полоса: плитка сама оставила бы пустую половину ряда.
    <Link
      href="/planner"
      className={`col-span-full ${wide ? '' : 'sm:col-span-1 xl:col-span-full 2xl:col-span-1 '}group flex items-center gap-4 p-5 rounded-lg border transition-all duration-200 hover:shadow-md`}
      style={{
        borderColor: mix('--accent', 25),
        background: `linear-gradient(90deg, ${mix('--accent', 10)}, ${mix('--accent', 3)})`,
      }}
    >
      <div className="w-11 h-11 rounded-lg flex items-center justify-center shrink-0" style={{ background: mix('--accent', 15) }}>
        <Sparkles className="w-5 h-5 text-[var(--accent)]" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-bold text-[var(--text-primary)] mb-0.5">Не знаете, что выбрать?</p>
        <p className="text-sm text-[var(--text-secondary)] leading-relaxed">Кузьмич подберёт тур по вашим датам, бюджету и физической подготовке</p>
      </div>
      <ChevronRight className="w-5 h-5 text-[var(--accent)] shrink-0 group-hover:translate-x-1 transition-transform duration-200" />
    </Link>
  );
}

/* ─── Marketplace Client ─── */

interface TripTours { trip: string; tours: Record<string, string | null> | null }

/**
 * Последний ответ на даты поездки. «Назад» из тура собирает каталог заново:
 * без него список на миг пустел, и человек терял место, где смотрел. Живёт,
 * пока открыта вкладка; старше TRIP_KEEP_MS — спрашиваем снова: места уходят.
 */
const TRIP_KEEP_MS = 5 * 60_000;
let lastTrip: (TripTours & { at: number }) | null = null;
function keptTrip(trip: string): TripTours | null {
  return lastTrip && lastTrip.trip === trip && Date.now() - lastTrip.at < TRIP_KEEP_MS ? lastTrip : null;
}

interface MarketplaceClientProps {
  /** Первый рендер с сервера (SEO): данные, снятые RSC-страницей каталога. */
  initialTours?: Tour[];
  initialTotal?: number;
  /**
   * День жребия правила 1в, по которому выстроена первая страница. «Показать
   * ещё» шлёт его серверу, чтобы следующая страница резалась из того же
   * порядка (ревью 29.10: после полуночи по Камчатке туры терялись).
   */
  initialDay?: string | null;
  /** Ключ фильтров серверного рендера — чтобы не дублировать fetch на маунте. */
  initialKey?: string | null;
  /**
   * Сводка витрины (без фильтров), посчитанная на сервере: число туров, цена
   * «от» и счётчики направлений. null — не посчитана (отказ записан в лог
   * страницей): герой без факта.
   */
  summary?: CatalogSummary | null;
  /**
   * Страница выдачи с сервера (?page=N, уже сжатая до существующей). Страница
   * без фильтров — свой адрес для поисковика; с фильтром страница выбирается в клиенте.
   */
  initialPage?: number;
  /**
   * Сервер отдал только начало списка (дочитывание полного каталога не
   * удалось): карточки уже в HTML, но клиент тихо дочитывает весь список,
   * иначе пагинация считалась бы по куску и поздние туры пропали бы (Bugbot #4326).
   */
  refetchInitial?: boolean;
}

type Notice = { text: string; href?: string; hrefLabel?: string } | null;

export default function MarketplaceClient({
  initialTours,
  initialTotal = 0,
  initialDay = null,
  initialKey = null,
  summary = null,
  initialPage = 1,
  refetchInitial = false,
}: MarketplaceClientProps) {
  const router = useRouter();
  const pathname = usePathname();

  const [allTours, setAllTours] = useState<Tour[]>(initialTours ?? []);
  const [serverTotal, setServerTotal] = useState(initialTotal);
  const [orderDay, setOrderDay] = useState<string | null>(initialDay);
  const [loading, setLoading] = useState(initialKey === null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<Notice>(null);
  const [searchTouched, setSearchTouched] = useState(false);
  const [textsFailed, setTextsFailed] = useState(false);

  // Первый рендер — список по умолчанию, тот же, что отдал сервер (страница
  // без `searchParams` не стримится, см. app/catalog/(list)/page.tsx).
  // Фильтры из адреса читаются ПОСЛЕ монтирования (без useSearchParams).
  const [facetState, setFacetState] = useState<FacetState>(() => createEmptyFacetState('recommended'));
  const [searchInput, setSearchInput] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [page, setPage] = useState(Math.max(1, initialPage));
  const [mounted, setMounted] = useState(false);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const urlSyncArmedRef = useRef(false);
  const [likedMap, setLikedMap] = useState<Map<number, string>>(new Map());

  const openFilterUi = useCallback(() => {
    if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
      const el = document.getElementById('catalog-facets-sidebar');
      if (el) {
        el.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        el.focus({ preventScroll: true });
      }
      return;
    }
    setDrawerOpen(true);
  }, []);

  // Чтение URL-фильтров и ?open_filters=1 на маунте + подписка на open-filters из шапки
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shouldOpen = params.get('open_filters') === '1';
    const parsed = parseFacetStateFromParams(params, 'recommended');
    // Даты из старой ссылки могли пройти: тогда каталог открывается без них.
    if (parsed.single.trip && !parseTrip(parsed.single.trip, kamchatkaDate(new Date()))) delete parsed.single.trip;
    setFacetState(parsed);
    setSearchInput(parsed.search);

    setMounted(true);

    if (shouldOpen) {
      params.delete('open_filters');
      const qs = params.toString();
      const cleaned = qs ? `${pathname || '/catalog'}?${qs}` : (pathname || '/catalog');
      window.history.replaceState(null, '', cleaned);
      openFilterUi();
    }

    const onOpenFilters = () => openFilterUi();
    window.addEventListener('open-filters', onOpenFilters);
    return () => window.removeEventListener('open-filters', onOpenFilters);
  }, [pathname, openFilterUi]);

  // Дебаунс поискового поля -> facetState.search
  useEffect(() => {
    if (!mounted) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setFacetState((prev) => (prev.search === searchInput ? prev : { ...prev, search: searchInput }));
    }, 200);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [searchInput, mounted]);

  // Дочитываем полный список только если SSR не отдал его целиком
  useEffect(() => {
    if (initialKey !== null && !refetchInitial) return;
    let cancelled = false;
    const loadAll = async () => {
      if (initialKey === null) setLoading(true);
      setError('');
      try {
        const r = await fetch(`/api/hub/marketplace/tours?limit=${MAX_PAGE}&offset=0`);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const data = (await r.json()) as { tours?: Tour[]; total?: number; day?: string };
        if (cancelled) return;
        const list = data.tours ?? [];
        setAllTours(list);
        setServerTotal(data.total ?? list.length);
        setOrderDay(data.day ?? null);
      } catch (e) {
        if (!cancelled && initialKey === null) {
          console.error('[catalog] не удалось загрузить туры', e instanceof Error ? e.message : e);
          setError('Не удалось загрузить туры. Попробуйте обновить страницу.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void loadAll();
    return () => { cancelled = true; };
  }, [initialKey, refetchInitial]);

  // Описания туров нужны только поиску, и в первом HTML их нет (31.12): они
  // дочитываются, когда человек встал в строку поиска или пришёл с запросом.
  const textsMissing = allTours.some((t) => t.description === undefined);
  const textsWanted = textsMissing && !textsFailed && (searchTouched || searchInput.trim() !== '');
  useEffect(() => {
    if (!textsWanted) return;
    let cancelled = false;
    const loadTexts = async () => {
      const texts = new Map<number, Pick<Tour, 'description' | 'short_description'>>();
      for (let offset = 0, total = 1; offset < total; offset += MAX_PAGE) {
        const r = await fetch(`/api/hub/marketplace/tours?limit=${MAX_PAGE}&offset=${offset}`);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const data = (await r.json()) as { tours?: Tour[]; total?: number };
        for (const t of data.tours ?? []) texts.set(t.id, { description: t.description ?? null, short_description: t.short_description ?? null });
        total = data.total ?? 0;
      }
      if (cancelled) return;
      // Тура в ответе нет (сняли с витрины) — null: текста не будет, ждать его незачем.
      setAllTours((prev) => prev.map((t) => (t.description === undefined ? { ...t, description: null, ...texts.get(t.id) } : t)));
    };
    loadTexts().catch((e: unknown) => {
      if (cancelled) return;
      console.error('[catalog] описания туров для поиска не загрузились', e instanceof Error ? e.message : e);
      setTextsFailed(true);
    });
    return () => { cancelled = true; };
  }, [textsWanted]);

  // Тост гаснет сам
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  // Load wishlist — только вошедшему: у гостя роут отвечал 401 (аудит 01.10).
  useEffect(() => {
    sessionState()
      .then((authed) =>
        authed === true
          ? fetch('/api/tourist/wishlist?type=tour').then((r) => (r.ok ? r.json() : null))
          : null,
      )
      .then((data) => {
        if (data?.data) {
          const map = new Map<number, string>();
          for (const item of data.data as { item_id: string; id: string | number }[]) {
            map.set(parseInt(item.item_id, 10), String(item.id));
          }
          setLikedMap(map);
        }
      })
      .catch((err) => console.warn('[catalog] избранное не загружено', err instanceof Error ? err.message : err));
  }, []);

  // Дни поездки: какие туры в них помещаются, отвечает сервер — он знает
  // свободные места. Не ответил — туры не прячем и говорим об этом словами.
  const trip = facetState.single.trip ?? '';
  const [tripAnswer, setTripAnswer] = useState<TripTours | null>(null);
  const [tripAttempt, setTripAttempt] = useState(0);
  useEffect(() => {
    if (!trip) { setTripAnswer(null); return; }
    const kept = keptTrip(trip);
    if (kept) { setTripAnswer(kept); return; }
    let cancelled = false;
    const [from, to] = trip.split('_');
    setTripAnswer(null);
    fetch(`/api/hub/marketplace/tours/trip?from=${from}&to=${to}`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const data = (await r.json()) as { tours?: Record<string, string | null> };
        if (!data.tours) throw new Error('ответ без туров');
        if (cancelled) return;
        lastTrip = { trip, tours: data.tours, at: Date.now() };
        setTripAnswer(lastTrip);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        console.error('[catalog] туры на даты поездки не загрузились', e instanceof Error ? e.message : e);
        setTripAnswer({ trip, tours: null });
      });
    return () => { cancelled = true; };
  }, [trip, tripAttempt]);
  // Сохранённый ответ — сразу в первом кадре, а не после эффекта.
  const tripTours = tripAnswer?.trip === trip ? tripAnswer : trip ? keptTrip(trip) : null;
  const tripDates = trip && tripTours?.trip === trip ? tripTours.tours : null;
  const tripFailed = trip !== '' && tripTours?.trip === trip && tripTours.tours === null;
  const tripLoading = trip !== '' && tripTours?.trip !== trip;

  // Фасетная оценка в памяти (<1 мс для 77–300 туров)
  const specs = useMemo(() => [
    ...buildCatalogFacetSpecs(allTours),
    {
      id: 'trip', label: 'Даты поездки', kind: 'single' as const, hiddenInSections: true,
      matches: (tour: Tour) => tripDates === null || String(tour.id) in tripDates,
      chipLabel: (value: string) => { const t = readTrip(value); return t ? tripLabel(t) : value; },
    },
  ], [allTours, tripDates]);
  const evaluation = useMemo(
    () => evaluateFacets(allTours, specs, facetState, matchCatalogTourSearch),
    [allTours, specs, facetState],
  );

  const sortedTours = useMemo(() => {
    const list = evaluation.filtered;
    if (facetState.sort === 'price_asc') {
      return [...list].sort((a, b) => Number(a.base_price) - Number(b.base_price));
    }
    if (facetState.sort === 'price_desc') {
      return [...list].sort((a, b) => Number(b.base_price) - Number(a.base_price));
    }
    // Порядок витрины тот же; на дни поездки вперёд выходят туры с датой в календаре.
    if (tripDates) return [...list].sort((a, b) => Number(tripDates[a.id] === null) - Number(tripDates[b.id] === null));
    return list;
  }, [evaluation.filtered, facetState.sort, tripDates]);

  const unfiltered =
    evaluation.activeCount === 0 &&
    facetState.search.trim() === '' &&
    facetState.sort === 'recommended';

  // Синхронизация URL без перезагрузки (при сбросе — голый /catalog)
  useEffect(() => {
    if (!urlSyncArmedRef.current) { urlSyncArmedRef.current = true; return; }
    const base = pathname || '/catalog';
    const params = serializeFacetStateToParams(facetState, 'recommended');
    if (page > 1) params.set('page', String(page));
    const qs = params.toString();
    const nextUrl = qs ? `${base}?${qs}` : base;
    replaceListUrl(router, nextUrl);
  }, [facetState, page, pathname, router]);

  const updateFacetState = useCallback((next: FacetState) => {
    setFacetState(next);
    setPage(1);
  }, []);

  const setTrip = useCallback((next: TripWindow | null) => {
    setFacetState((prev) => {
      const single = { ...prev.single };
      if (next) single.trip = tripParam(next);
      else delete single.trip;
      return { ...prev, single };
    });
    setPage(1);
  }, []);

  const resetAllFilters = useCallback(() => {
    setFacetState(createEmptyFacetState('recommended'));
    setSearchInput('');
    setPage(1);
  }, []);

  const handleRemoveChip = useCallback((chip: ActiveChip) => {
    if (chip.kind === 'search') setSearchInput('');
    setFacetState((prev) => removeActiveChip(prev, chip));
    setPage(1);
  }, []);

  const loadMore = useCallback(async () => {
    setLoadingMore(true);
    setMoreError('');
    try {
      const params = new URLSearchParams();
      params.append('offset', String(allTours.length));
      params.append('limit', String(PAGE_SIZE));
      if (orderDay) params.append('day', orderDay);
      const r = await fetch(`/api/hub/marketplace/tours?${params}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = (await r.json()) as { tours?: Tour[]; total?: number; day?: string };
      const seen = new Set(allTours.map((t) => t.id));
      const fresh = (data.tours ?? []).filter((t) => !seen.has(t.id));
      if (fresh.length > 0) {
        setAllTours((prev) => [...prev, ...fresh]);
        if (data.total != null) setServerTotal(data.total);
      } else if (allTours.length < (data.total ?? serverTotal)) {
        const reloadParams = new URLSearchParams();
        reloadParams.append('offset', '0');
        reloadParams.append('limit', String(Math.min(MAX_PAGE, allTours.length + PAGE_SIZE)));
        const r2 = await fetch(`/api/hub/marketplace/tours?${reloadParams}`);
        if (!r2.ok) throw new Error(`HTTP ${r2.status}`);
        const d2 = (await r2.json()) as { tours?: Tour[]; total?: number; day?: string };
        setAllTours(d2.tours ?? []);
        if (d2.total != null) setServerTotal(d2.total);
        if (d2.day) setOrderDay(d2.day);
      }
    } catch (e) {
      console.error('[catalog] догрузка туров не удалась', e instanceof Error ? e.message : e);
      setMoreError('Следующие туры не загрузились. Попробуйте ещё раз.');
    } finally {
      setLoadingMore(false);
    }
  }, [allTours, orderDay, serverTotal]);

  const pageCount = Math.max(1, Math.ceil(sortedTours.length / CATALOG_FULL_CARDS));
  const safePage = Math.min(page, pageCount);
  const cards = useMemo(
    () => sortedTours.slice((safePage - 1) * CATALOG_FULL_CARDS, safePage * CATALOG_FULL_CARDS),
    [sortedTours, safePage],
  );

  const pageHref = useCallback(
    (p: number) => {
      const params = serializeFacetStateToParams(facetState, 'recommended');
      if (p > 1) params.set('page', String(p));
      const qs = params.toString();
      return qs ? `/catalog?${qs}` : '/catalog';
    },
    [facetState],
  );

  const selectPage = useCallback((p: number) => {
    setPage(p);
    if (typeof window !== 'undefined') {
      document.getElementById('tours')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const reportWishlistFailure = useCallback((status: number | null, op: 'add' | 'remove') => {
    if (status === 401) {
      console.warn(`[catalog] избранное: ${op} → 401, гость`);
      setNotice({
        text: 'Войдите, чтобы сохранить тур в избранное',
        href: `/auth/login?from=${encodeURIComponent(pathname ?? '/catalog')}`,
        hrefLabel: 'Войти',
      });
    } else if (status === 403) {
      console.warn(`[catalog] избранное: ${op} → 403, роль не туриста`);
      setNotice({ text: wishlistFailureText(403) });
    } else {
      console.error(`[catalog] избранное: ${op} не удалось`, status ?? 'сеть');
      setNotice({ text: wishlistFailureText(status) });
    }
  }, [pathname]);

  const handleToggleLike = useCallback(async (tourId: number) => {
    const wishlistRowId = likedMap.get(tourId);
    const isLiked = likedMap.has(tourId);

    if (isLiked && wishlistRowId) {
      setLikedMap((prev) => { const next = new Map(prev); next.delete(tourId); return next; });
      let status: number | null = null;
      try {
        const res = await fetch(`/api/tourist/wishlist?id=${wishlistRowId}`, { method: 'DELETE' });
        if (res.ok) return;
        status = res.status;
      } catch (e) {
        console.warn('[catalog] избранное remove network', e instanceof Error ? e.message : e);
      }
      setLikedMap((prev) => { const next = new Map(prev); next.set(tourId, wishlistRowId); return next; });
      reportWishlistFailure(status, 'remove');
    } else {
      setLikedMap((prev) => { const next = new Map(prev); next.set(tourId, ''); return next; });
      let status: number | null = null;
      try {
        const res = await fetch('/api/tourist/wishlist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ itemType: 'tour', itemId: String(tourId) }),
        });
        if (res.ok) {
          const data = (await res.json()) as { data?: { id?: string | number } };
          setLikedMap((prev) => { const next = new Map(prev); next.set(tourId, String(data?.data?.id ?? '')); return next; });
          return;
        }
        status = res.status;
      } catch (e) {
        console.warn('[catalog] избранное add network', e instanceof Error ? e.message : e);
      }
      setLikedMap((prev) => { const next = new Map(prev); next.delete(tourId); return next; });
      reportWishlistFailure(status, 'add');
    }
  }, [likedMap, reportWishlistFailure]);

  // На экране 360 px рядом с «Фильтры» остаётся 199 px: с широкими полями подпись резалась.
  const sortSelect = (extra: string) => (
    <select
      value={facetState.sort}
      onChange={(e) => updateFacetState({ ...facetState, sort: e.target.value })}
      aria-label="Сортировка"
      className={`ds-input min-h-[44px] pl-3 pr-2 sm:pl-4 sm:pr-8 text-sm rounded-xl bg-[var(--bg-card)] border-[var(--border)] ${extra}`}
    >
      {SORT_OPTIONS.map((opt) => (
        <option key={opt.value} value={opt.value}>{opt.label}</option>
      ))}
    </select>
  );

  const activityFilter = (facetState.multi.activity_type ?? [])[0] ?? '';
  const emptyTitle =
    activityFilter && !facetState.search && evaluation.activeCount === 1
      ? 'Готовых туров по направлению пока нет'
      : trip ? 'На эти даты туров нет' : 'Туров по этому запросу нет';

  const filteredCount = sortedTours.length;
  // Описания ещё едут: «туров нет» говорить рано, поиск видел только названия.
  const searchingTexts = textsMissing && !textsFailed && facetState.search.trim() !== '';
  const applyLabel = searchingTexts ? 'Показать туры' : `Показать ${filteredCount} ${plural(filteredCount, 'тур', 'тура', 'туров')}`;
  const totalCount = Math.max(allTours.length, serverTotal);
  const tripParsed = readTrip(trip);
  const tripOpen = tripDates ? sortedTours.filter((t) => tripDates[t.id]).length : 0;
  const tripAsk = filteredCount - tripOpen;

  return (
    <div className="ds-page pb-8 !pt-[calc(env(safe-area-inset-top,0px)+52px)]">
      {/* ─── Hero ─── */}
      <HeroSection summary={summary} />

      <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10">
        <div id="tours" className="scroll-mt-20 flex items-start gap-6">
          {/* Десктопная левая колонка фильтров (288 px, всегда открыта на lg+) */}
          <FacetSidebar
            specs={specs}
            state={facetState}
            evaluation={evaluation}
            onChange={updateFacetState}
            onReset={resetAllFilters}
            priceChips={CATALOG_PRICE_CHIPS}
            topSlot={
              <CatalogTravelerPartyCard
                state={facetState}
                evaluation={evaluation}
                onChange={updateFacetState}
              />
            }
          />

          {/* Правая колонка: поиск, пресеты, сортировка, чипы, карточки */}
          <div className="flex-1 min-w-0">
            <h2 className="sr-only">Список туров</h2>

            {/* Строка поиска (с WebMCP-атрибутами) */}
            <div className="mb-3 flex flex-wrap gap-2">
              <form
                role="search"
                action="/catalog"
                method="get"
                className="relative min-w-0 flex-1"
                {...CATALOG_SEARCH_FORM_TOOL}
                onSubmit={(e) => {
                  if (isAgentInvokedSubmit(e.nativeEvent)) return;
                  e.preventDefault();
                  setFacetState((prev) => ({ ...prev, search: searchInput }));
                  setPage(1);
                }}
              >
                <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden />
                <input
                  type="search"
                  name="search"
                  value={searchInput}
                  onFocus={() => { setSearchTouched(true); setTextsFailed(false); }}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Поиск тура"
                  aria-label="Поиск тура по названию"
                  {...toolParam('Слова из названия тура, района, вулкана или оператора')}
                  className="ds-input w-full pl-10 pr-9 min-h-[44px] rounded-xl bg-[var(--bg-card)] border-[var(--border)] text-sm"
                />
                {searchInput && (
                  <button
                    type="button"
                    aria-label="Очистить поиск"
                    onClick={() => {
                      setSearchInput('');
                      setFacetState((prev) => ({ ...prev, search: '' }));
                      setPage(1);
                    }}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  >
                    <X size={15} />
                  </button>
                )}
              </form>
              <TripDates trip={tripParsed} onChange={setTrip} />
            </div>

            {/* Горизонтальная лента быстрых пресетов */}
            <QuickPresetStrip
              presets={CATALOG_QUICK_PRESETS}
              state={facetState}
              onChange={updateFacetState}
            />

            {/* «Недавно смотрели» — под быстрыми фильтрами (Эскиз, 01.01.2027). */}
            <RecentViews />

            {/* Строка управления: мобильная кнопка «Фильтры · N» + единая сортировка */}
            <div className="flex items-center justify-between gap-2 mb-3">
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-expanded={drawerOpen}
                aria-controls="catalog-filters"
                data-open-filters-btn=""
                className={`inline-flex lg:hidden items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl border text-sm font-semibold transition-colors shrink-0 ${
                  evaluation.activeCount > 0
                    ? 'bg-[var(--accent)] text-[var(--on-accent)] border-[var(--accent)]'
                    : 'bg-[var(--bg-card)] text-[var(--text-primary)] border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <SlidersHorizontal size={16} aria-hidden />
                <span>Фильтры</span>
                {evaluation.activeCount > 0 && (
                  <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[var(--bg-card)] px-1.5 text-xs font-bold text-[var(--accent)] tabular-nums">
                    {evaluation.activeCount}
                  </span>
                )}
              </button>
              {sortSelect('flex-1 min-w-0 lg:flex-none lg:w-auto')}
            </div>

            {/* Строка активных чипов со снятием и «Сбросить» */}
            <ActiveFacetChips
              chips={evaluation.chips}
              onRemove={handleRemoveChip}
              onResetAll={resetAllFilters}
            />

            {/* Компактная строка порядка и живого счёта при активных фильтрах */}
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <details
                className="group text-xs leading-relaxed text-[var(--text-secondary)]"
                data-testid="catalog-order-note"
              >
                <summary className="cursor-pointer select-none list-none inline-flex min-h-[44px] items-center gap-1 underline hover:text-[var(--text-primary)]">
                  <span>Как устроен порядок туров</span>
                </summary>
                <div className="mt-1 space-y-1 max-w-2xl">
                  <p>{OFFER_ORDER_NOTE_TURNS.ru}</p>
                  {tripDates && facetState.sort === 'recommended' && <p>Вы выбрали даты: туры с открытой датой в эти дни стоят первыми, внутри каждой части порядок тот же.</p>}
                  <p>{SORT_CHOICE_NOTE_RU}</p>
                </div>
              </details>
              {!unfiltered && !loading && !tripLoading && (
                <p className="text-xs font-medium text-[var(--text-secondary)] tabular-nums" aria-live="polite">
                  {searchingTexts ? 'Ищем в описаниях…' : `${filteredCount} из ${totalCount} ${plural(totalCount, 'тура', 'туров', 'туров')}`}
                </p>
              )}
            </div>

            {tripFailed && (
              <p role="alert" className="mb-3 text-sm text-[var(--text-primary)]">
                Даты туров не загрузились, показаны туры на любые даты.{' '}
                <button type="button" onClick={() => setTripAttempt((n) => n + 1)} className="min-h-[44px] underline">Повторить</button>
              </p>
            )}
            {tripDates && tripParsed && filteredCount > 0 && (
              <p role="status" data-testid="trip-summary" className="mb-3 text-sm text-[var(--text-primary)]">
                {tripLabel(tripParsed)}:{' '}
                {tripOpen > 0 ? `${tripOpen} ${plural(tripOpen, 'тур', 'тура', 'туров')} с открытой датой` : 'открытых дат в календарях нет'}
                {tripAsk > 0 ? `; ${tripOpen > 0 ? 'ещё ' : ''}${tripAsk} ${plural(tripAsk, 'тур', 'тура', 'туров')} — дату подтвердит оператор` : ''}.
              </p>
            )}

            {textsMissing && textsFailed && facetState.search.trim() !== '' && (
              <p role="status" className="mb-3 text-sm text-[var(--text-secondary)]">
                Описания туров не загрузились: поиск прошёл только по названиям, местам и компаниям.
              </p>
            )}

            {!loading && !error && !searchingTexts && sortedTours.length > 0 && (
              <p className="sr-only" aria-live="polite">
                {`${pageCount > 1 ? `Страница ${safePage} из ${pageCount}. ` : ''}Показано ${cards.length} из ${unfiltered ? totalCount : filteredCount} ${plural(unfiltered ? totalCount : filteredCount, 'тура', 'туров', 'туров')}`}
              </p>
            )}

            {/* Карточки туров */}
            {loading || tripLoading || (searchingTexts && filteredCount === 0) ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-5">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] overflow-hidden animate-pulse">
                    <div className="aspect-[16/10] bg-[var(--bg-hover)]" />
                    <div className="p-4 space-y-2.5">
                      <div className="h-4 bg-[var(--bg-hover)] rounded w-3/4" />
                      <div className="h-3 bg-[var(--bg-hover)] rounded w-1/2" />
                      <div className="h-8 bg-[var(--bg-hover)] rounded w-full mt-3" />
                    </div>
                  </div>
                ))}
              </div>
            ) : error ? (
              <div
                role="alert"
                className="flex items-center gap-3 text-[var(--danger)] border rounded-lg p-5"
                style={{ background: mix('--danger', 10), borderColor: mix('--danger', 30) }}
              >
                <AlertCircle className="w-5 h-5 flex-shrink-0" />
                <p className="text-sm">{error}</p>
              </div>
            ) : sortedTours.length === 0 ? (
              <div className="text-center py-14">
                <div className="w-16 h-16 rounded-lg bg-[var(--bg-hover)] flex items-center justify-center mx-auto mb-4">
                  <Search className="w-7 h-7 text-[var(--text-muted)]" />
                </div>
                <p className="ds-h2 mb-2">{emptyTitle}</p>
                <p className="text-sm text-[var(--text-secondary)] mb-5 max-w-md mx-auto">
                  Оставьте заявку — оператор предложит поездку под ваши даты. Но
                  Камчатка — это не только готовые туры: сотни маршрутов и мест,
                  поездку можно собрать самому.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                  <Link href="/request" className="ds-btn ds-btn-primary text-sm rounded-lg">
                    <Send className="w-4 h-4" /> Оставить заявку
                  </Link>
                  <Link
                    href={activityFilter ? `/routes?kind=route&activity_type=${encodeURIComponent(activityFilter)}` : '/routes'}
                    className="ds-btn ds-btn-secondary text-sm rounded-lg"
                  >
                    <Mountain className="w-4 h-4" />
                    {activityFilter ? `Маршруты: ${activityLabel(activityFilter)}` : 'Все маршруты'}
                  </Link>
                </div>
                {(evaluation.activeCount > 0 || facetState.search) && (
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="mt-4 min-h-[44px] px-3 text-sm text-[var(--ocean)] hover:underline"
                  >
                    Сбросить все фильтры
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-5">
                {cards.map((tour, i) => (
                  <FragmentWithBanner key={tour.id} showBanner={i === Math.min(2, cards.length - 1)} wideBanner={cards.length === 2}>
                    <TourCard
                      tour={tour}
                      isLiked={likedMap.has(tour.id)}
                      onToggleLike={handleToggleLike}
                      priority={i === 0}
                      tripDate={tripDates ? tripDates[tour.id] : undefined}
                    />
                  </FragmentWithBanner>
                ))}
              </div>
            )}

            {!loading && !error && cards.length > 0 && (
              <CatalogPagination
                page={safePage}
                pages={pageCount}
                hrefFor={pageHref}
                onSelect={unfiltered ? undefined : selectPage}
              />
            )}

            {!loading && !error && cards.length > 0 && safePage === pageCount && allTours.length < serverTotal && (
              <div className="mt-6 flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadMore()}
                  disabled={loadingMore}
                  aria-busy={loadingMore}
                  className="ds-btn ds-btn-secondary min-h-[44px] text-sm rounded-lg disabled:opacity-60"
                >
                  {loadingMore ? 'Загружаем…' : 'Показать ещё ' + Math.min(PAGE_SIZE, serverTotal - allTours.length)}
                </button>
                {moreError && (
                  <p role="alert" className="text-sm text-[var(--danger)]">{moreError}</p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Полноэкранная мобильная шторка фильтров (390 px) */}
      <FacetDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        specs={specs}
        state={facetState}
        evaluation={evaluation}
        onChange={updateFacetState}
        onReset={resetAllFilters}
        priceChips={CATALOG_PRICE_CHIPS}
        applyLabel={applyLabel}
        topSlot={
          <CatalogTravelerPartyCard
            state={facetState}
            evaluation={evaluation}
            onChange={updateFacetState}
          />
        }
      />

      {/* Тост: непрозрачный, над таб-баром */}
      {notice && (
        <div
          role="status"
          className="fixed left-4 right-4 sm:left-auto sm:right-6 sm:max-w-sm z-[110] flex items-center gap-3 p-4 rounded-lg bg-[var(--bg-card)] border border-[var(--border)] shadow-lg text-sm text-[var(--text-primary)]"
          style={{ bottom: 'calc(var(--bottom-nav-h, 0px) + 84px)' }}
        >
          <span className="flex-1">{notice.text}</span>
          {notice.href && (
            <Link href={notice.href} className="ds-btn ds-btn-primary shrink-0">{notice.hrefLabel}</Link>
          )}
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Закрыть"
            className="w-11 h-11 -m-2 grid place-items-center text-[var(--text-secondary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Баннер планировщика — после третьей карточки (или после последней, если
 * туров меньше), а не над выдачей: на первом экране должен быть тур (#7/#9).
 */
function FragmentWithBanner({ showBanner, wideBanner, children }: { showBanner: boolean; wideBanner: boolean; children: React.ReactNode }) {
  return (
    <>
      {children}
      {showBanner && <PlannerBanner wide={wideBanner} />}
    </>
  );
}
