'use client';

import { CATALOG_SEARCH_FORM_TOOL, isAgentInvokedSubmit, toolParam } from '@/lib/webmcp/form-attrs';
import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ScrollFade } from '@/components/shared/ScrollFade';
import { CatalogPagination } from '@/components/marketplace/CatalogPagination';
import { PRICE_RANGES, CATALOG_PAGE_SIZE } from '@/lib/tours/marketplace-constants';
import { wishlistFailureText } from '@/lib/wishlist/contract';
import {
  ChevronRight, Heart,
  AlertCircle, Sparkles, Search, SlidersHorizontal,
  X, ChevronDown, Mountain, ArrowRight, Send,
} from 'lucide-react';
import type { CatalogSummary } from '@/lib/search/tour-search';
import { OFFER_ORDER_NOTE_TURNS, SORT_CHOICE_NOTE_RU } from '@/lib/tours/offer-order';
import { activityIcon } from '@/lib/tours/activity-icons';
import {
  catalogAvailability, AVAILABILITY_LABEL,
} from '@/lib/tours/catalog-availability';

/* ─── Types ─── */

interface Tour {
  id: number;
  /** Адрес карточки (ЧПУ, 1114). */
  slug?: string | null;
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
  included: string[] | null;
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
import { plural } from '@/lib/home/data-freshness';
import { tourPhotoPosition } from '@/lib/tours/photo-focus';
import { tourPath } from '@/lib/tours/tour-url';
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
  { value: 'recommended', label: 'Сначала со свободными местами' },
  { value: 'price_asc',   label: 'Цена: дешевле' },
  { value: 'price_desc',  label: 'Цена: дороже' },
];

/** Старый адрес `?sort=recent` — порядок по правилу; незнакомое — тоже. */
function sortFromUrl(v: string | null): string {
  return SORT_OPTIONS.some(o => o.value === v) ? (v as string) : 'recommended';
}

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

/** Ключ набора фильтров: страница выдачи сбрасывается на первую, когда он меняется. */
function filterKeyOf(f: { search: string; activity: string; sort: string; difficulty: string; price: string; duration: string }): string {
  return JSON.stringify(f);
}
const DEFAULT_FILTER_KEY = filterKeyOf({ search: '', activity: '', sort: 'recommended', difficulty: '', price: '', duration: '' });
/** Потолок `limit` роута (MarketplaceToursQuerySchema): перечитывание с начала не просит больше. */
const MAX_PAGE = 100;

const DIFFICULTY_OPTIONS = [
  { value: '',       label: 'Любая' },
  { value: 'easy',   label: 'Лёгкая' },
  { value: 'medium', label: 'Средняя' },
  { value: 'hard',   label: 'Сложная' },
];

const DURATION_OPTIONS = [
  { value: '',          label: 'Любая' },
  { value: 'day',       label: '1 день' },
  { value: 'multi_day', label: 'Многодневный' },
];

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
      <div className="absolute inset-0 bg-gradient-to-r from-black/80 via-black/55 to-black/20" />
      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 sm:py-12 lg:py-14">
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
}: {
  tour: Tour;
  isLiked: boolean;
  onToggleLike: (tourId: number) => void;
  /** Первая карточка — элемент LCP витрины на телефоне: грузится сразу. */
  priority?: boolean;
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
  const href = tourPath(tour);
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
        {nearestDate && (
          <p data-testid="tour-nearest-date" className="mt-0.5 text-sm text-[var(--text-secondary)]">
            Ближайшая дата: {nearestDate}
          </p>
        )}

        {availability !== 'dates' && (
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

function PlannerBanner() {
  return (
    <Link
      href="/planner"
      className="col-span-full group flex items-center gap-4 p-5 rounded-lg border transition-all duration-200 hover:shadow-md"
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
   * страницей): герой без факта, чипов направлений нет.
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

  const [tours, setTours] = useState<Tour[]>(initialTours ?? []);
  const [total, setTotal] = useState(initialTotal);
  const [orderDay, setOrderDay] = useState<string | null>(initialDay);
  const [loading, setLoading] = useState(initialKey === null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<Notice>(null);

  // Первый рендер — список по умолчанию, тот же, что отдал сервер (страница
  // без `searchParams` не стримится, см. app/catalog/(list)/page.tsx).
  // Фильтры из адреса читаются ПОСЛЕ монтирования: `useSearchParams` на
  // сервере дал бы другой первый HTML, чем у страницы, — расхождение гидратации.
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Filters
  const [activityFilter, setActivityFilter] = useState('');
  const [sort, setSort] = useState('recommended');
  const [difficulty, setDifficulty] = useState('');
  const [priceRange, setPriceRange] = useState('');
  const [durationType, setDurationType] = useState('');
  const [showFilters, setShowFilters] = useState(false);

  /** Выбранная страница выдачи, привязанная к набору фильтров, при котором её выбрали. */
  const [pageSel, setPageSel] = useState({ page: Math.max(1, Math.floor(initialPage) || 1), key: DEFAULT_FILTER_KEY });

  // Deep-link: параметры адреса применяются один раз при входе.
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const search = sp.get('search') ?? '';
    setSearchTerm(search);
    setDebouncedSearch(search);
    setActivityFilter(sp.get('activity_type') ?? '');
    setSort(sortFromUrl(sp.get('sort')));
    setDifficulty(sp.get('difficulty') ?? '');
    const price = sp.get('price') ?? '';
    const priceOk = PRICE_RANGES.some(r => r.value === price) ? price : '';
    setPriceRange(priceOk);
    const duration = sp.get('duration_type') ?? '';
    setDurationType(duration);
    // Страница отфильтрованной выдачи из адреса (?sort=price_asc&page=2):
    // страница привязана к набору фильтров адреса, иначе после их применения
    // ключ не совпал бы с умолчательным и выдача падала бы на первую
    // страницу (Bugbot #4326). Без фильтров страницу задаёт сервер.
    const urlKey = filterKeyOf({
      search, activity: sp.get('activity_type') ?? '', sort: sortFromUrl(sp.get('sort')),
      difficulty: sp.get('difficulty') ?? '', price: priceOk, duration,
    });
    const urlPage = parseInt(sp.get('page') ?? '1', 10);
    if (urlKey !== DEFAULT_FILTER_KEY && Number.isFinite(urlPage) && urlPage > 1) {
      setPageSel({ page: urlPage, key: urlKey });
    }
  }, []);

  // Пока не «потрачен» — первый эффект с совпадающим ключом не рефетчит
  // (данные уже отрендерены сервером; иначе мигание и лишний запрос на вход).
  const initialKeyRef = useRef<string | null>(initialKey);
  /** Один тихий дозапрос после серверного куска; дальше загрузки идут как обычно. */
  const quietRefetchRef = useRef(refetchInitial);

  // Wishlist
  const [likedMap, setLikedMap] = useState<Map<number, string>>(new Map());

  const activeFiltersCount = useMemo(
    () => [difficulty, priceRange, durationType].filter(Boolean).length,
    [difficulty, priceRange, durationType],
  );

  /**
   * Чипы направлений — только те, где туры есть (сводка GROUP BY по живым
   * турам), с числом: «Рыбалка · 7», «Сплав · 1». Направление, пришедшее
   * deep-link'ом без туров, показывается выбранным с нулём — чтобы его было
   * видно и можно было снять, а не чтобы звать в него.
   */
  const chips = useMemo(() => {
    const list = (summary?.byActivity ?? []).map(a => ({ value: a.activity_type, count: a.count }));
    if (activityFilter && !list.some(c => c.value === activityFilter)) list.push({ value: activityFilter, count: 0 });
    return list;
  }, [summary, activityFilter]);

  const getPriceParams = useCallback(() => {
    const range = PRICE_RANGES.find(r => r.value === priceRange);
    return { price_min: range?.min, price_max: range?.max };
  }, [priceRange]);

  // Debounce search
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setDebouncedSearch(searchTerm), 350);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [searchTerm]);

  // Тост гаснет сам
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  // Load wishlist — только вошедшему: у гостя роут отвечал 401 (аудит 01.10).
  useEffect(() => {
    sessionState()
      .then(authed => (authed === true
        ? fetch('/api/tourist/wishlist?type=tour').then(r => (r.ok ? r.json() : null))
        : null))
      .then(data => {
        if (data?.data) {
          const map = new Map<number, string>();
          for (const item of data.data as { item_id: string; id: string | number }[]) {
            map.set(parseInt(item.item_id), String(item.id));
          }
          setLikedMap(map);
        }
      })
      .catch(err => console.warn('[catalog] избранное не загружено', err instanceof Error ? err.message : err));
  }, []);

  /** Параметры запроса из текущих фильтров — один сборщик для списка и «Показать ещё». */
  const buildParams = useCallback(() => {
    const params = new URLSearchParams();
    if (debouncedSearch) params.append('search', debouncedSearch);
    if (activityFilter) params.append('activity_type', activityFilter);
    if (sort && sort !== 'recommended') params.append('sort', sort);
    if (difficulty) params.append('difficulty', difficulty);
    if (durationType) params.append('duration_type', durationType);
    const { price_min, price_max } = getPriceParams();
    if (price_min != null) params.append('price_min', String(price_min));
    if (price_max != null) params.append('price_max', String(price_max));
    return params;
  }, [debouncedSearch, activityFilter, sort, difficulty, durationType, getPriceParams]);

  // Fetch tours
  useEffect(() => {
    if (initialKeyRef.current !== null) {
      // Тот же формат ключа, что собирает RSC-страница.
      const currentKey = JSON.stringify({
        search: debouncedSearch,
        activityFilter,
        sort,
        difficulty,
        priceRange,
        durationType,
      });
      const matched = initialKeyRef.current === currentKey;
      initialKeyRef.current = null;
      if (matched && !quietRefetchRef.current) return;
    }
    const params = buildParams();
    let cancelled = false;

    // Тихое дочитывание: уже показанные сервером карточки не прячем за скелет.
    const quiet = quietRefetchRef.current;
    quietRefetchRef.current = false;
    if (!quiet) setLoading(true);
    setError('');
    setMoreError('');
    // Без limit роут отдаёт 50 туров по умолчанию: отфильтрованная выдача
    // больше 50 теряла бы страницы после второй, и адрес ?…&page=3 при
    // перезагрузке сжимался бы до последней загруженной (Bugbot #4326).
    // Берём потолок роута (100) и, если туров больше, дочитываем остальное
    // тем же порядком (день жребия первой части) до показа списка.
    const fetchChunk = async (offset: number, day: string | null) => {
      const p = new URLSearchParams(params);
      p.set('limit', String(MAX_PAGE));
      if (offset > 0) p.set('offset', String(offset));
      if (day) p.set('day', day);
      const r = await fetch(`/api/hub/marketplace/tours?${p}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return (await r.json()) as { tours?: Tour[]; total?: number; day?: string };
    };
    (async () => {
      const first = await fetchChunk(0, null);
      let list = first.tours ?? [];
      const totalAll = first.total ?? list.length;
      const day = typeof first.day === 'string' ? first.day : null;
      while (list.length > 0 && list.length < totalAll) {
        const next = await fetchChunk(list.length, day);
        const seen = new Set(list.map(t => t.id));
        const fresh = (next.tours ?? []).filter(t => !seen.has(t.id));
        if (fresh.length === 0) break;
        list = [...list, ...fresh];
      }
      return { ...first, tours: list };
    })()
      .then(data => {
        // Ответ устаревшего запроса (например, тихого дочитывания без фильтров,
        // пока адрес уже применил фильтр) не перетирает текущую выдачу (Bugbot #4326).
        if (cancelled) return;
        if (data?.tours) setTours(data.tours);
        if (data?.total != null) setTotal(data.total);
        setOrderDay(typeof data?.day === 'string' ? data.day : null);
      })
      .catch(err => {
        if (cancelled) return;
        console.error('[catalog] туры не загружены', err instanceof Error ? err.message : err);
        // Тихое дочитывание не удалось — серверные карточки остаются на месте.
        if (!quiet) setError('Не удалось загрузить туры. Попробуйте обновить страницу.');
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [debouncedSearch, activityFilter, sort, difficulty, priceRange, durationType, buildParams]);

  /**
   * «Показать ещё»: следующая страница того же порядка, дописывается в
   * список. До 29.10 каталог показывал 50 туров и молчал об остальных.
   * Отказ не глушится: сообщение у кнопки, уже показанное остаётся.
   *
   * Страница режется из порядка ПЕРВОЙ страницы: с запросом уходит её день
   * жребия. Если ответ всё же не добавил ни одного нового тура, хотя показано
   * меньше, чем всего (у тура за это время открылась или занялась дата, и он
   * переехал между страницами), — список перечитывается с начала на ту же
   * длину, а не остаётся с кнопкой, которая ничего не добавляет.
   *
   * С 13.12 кнопка стоит только на последней странице и только когда на
   * сервере туров больше, чем загружено (каталог больше потолка роута).
   */
  const loadMore = useCallback(async () => {
    const shown = tours;
    const fetchPage = async (offset: number, limit: number, day: string | null) => {
      const params = buildParams();
      params.append('offset', String(offset));
      params.append('limit', String(limit));
      if (day) params.append('day', day);
      const r = await fetch(`/api/hub/marketplace/tours?${params}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return (await r.json()) as { tours?: Tour[]; total?: number; day?: string };
    };
    setLoadingMore(true);
    setMoreError('');
    try {
      const data = await fetchPage(shown.length, PAGE_SIZE, orderDay);
      const seen = new Set(shown.map(t => t.id));
      const fresh = (data.tours ?? []).filter(t => !seen.has(t.id));
      const nextTotal = data.total ?? total;
      if (fresh.length === 0 && shown.length < nextTotal) {
        const again = await fetchPage(0, Math.min(shown.length + PAGE_SIZE, MAX_PAGE), null);
        setTours(again.tours ?? shown);
        if (again.total != null) setTotal(again.total);
        setOrderDay(typeof again.day === 'string' ? again.day : null);
        return;
      }
      setTours([...shown, ...fresh]);
      if (data.total != null) setTotal(data.total);
    } catch (err) {
      console.error('[catalog] следующие туры не загружены', err instanceof Error ? err.message : err);
      setMoreError('Следующие туры не загрузились. Попробуйте ещё раз.');
    } finally {
      setLoadingMore(false);
    }
  }, [buildParams, tours, total, orderDay]);

  /**
   * Страница выдачи. Без фильтров страницы — настоящие адреса /catalog?page=N
   * (сервер рендерит свою, ссылки идут через переход). С фильтром, поиском или
   * сортировкой выдача живёт в клиенте, и страница выбирается здесь; смена
   * любого фильтра возвращает на первую (ключ набора фильтров).
   */
  const filterKey = filterKeyOf({
    search: debouncedSearch, activity: activityFilter, sort, difficulty, price: priceRange, duration: durationType,
  });
  const unfiltered = filterKey === DEFAULT_FILTER_KEY;
  const pageCount = Math.max(1, Math.ceil(tours.length / CATALOG_PAGE_SIZE));
  const page = Math.min(pageSel.key === filterKey ? pageSel.page : 1, pageCount);
  /** Туры выбранной страницы — полные карточки; остальные страницы — по ссылкам пагинации. */
  const cards = tours.slice((page - 1) * CATALOG_PAGE_SIZE, page * CATALOG_PAGE_SIZE);
  /** Всего туров выдачи: не меньше загруженного, даже если сервер назвал меньше. */
  const outOf = Math.max(total, tours.length);

  /** Адрес страницы N с текущими фильтрами; первая страница — без ?page. */
  const pageHref = (n: number) => {
    const p = new URLSearchParams();
    if (debouncedSearch) p.set('search', debouncedSearch);
    if (activityFilter) p.set('activity_type', activityFilter);
    if (sort !== 'recommended') p.set('sort', sort);
    if (difficulty) p.set('difficulty', difficulty);
    if (priceRange) p.set('price', priceRange);
    if (durationType) p.set('duration_type', durationType);
    if (n > 1) p.set('page', String(n));
    return '/catalog' + (p.size ? '?' + p : '');
  };
  const selectPage = (n: number) => {
    setPageSel({ page: n, key: filterKey });
    const anchor = document.getElementById('tours');
    if (anchor && typeof anchor.scrollIntoView === 'function') anchor.scrollIntoView({ block: 'start' });
  };

  // Sync URL — deep-link на текущие фильтры всегда актуален. Первый прогон
  // пропускается: состояние ещё умолчательное, а адрес мог нести фильтры —
  // переписать его здесь значило бы стереть их раньше, чем они применились.
  const urlSyncArmedRef = useRef(false);
  useEffect(() => {
    if (!urlSyncArmedRef.current) { urlSyncArmedRef.current = true; return; }
    const p = new URLSearchParams();
    if (debouncedSearch) p.set('search', debouncedSearch);
    if (activityFilter) p.set('activity_type', activityFilter);
    if (sort !== 'recommended') p.set('sort', sort);
    if (difficulty) p.set('difficulty', difficulty);
    if (priceRange) p.set('price', priceRange);
    if (durationType) p.set('duration_type', durationType);
    // Страница отфильтрованной выдачи тоже в адресе: выбор страницы меняет
    // только состояние, и без этого перезагрузка / ссылка теряли бы её.
    if (page > 1) p.set('page', String(page));
    router.replace(`${pathname}${p.size ? '?' + p : ''}`, { scroll: false });
  }, [debouncedSearch, activityFilter, sort, difficulty, priceRange, durationType, page, pathname, router]);

  /**
   * Отказ избранного не глушится (§4.0, аудит П5 #50/#59): раньше сердце у
   * гостя молча откатывалось. 401 — «войдите», и это ожидаемый исход, в лог
   * уходит предупреждением; иной отказ — ошибкой с кодом.
   */
  const reportWishlistFailure = useCallback((status: number | null, op: 'add' | 'remove') => {
    if (status === 401) {
      console.warn(`[catalog] избранное: ${op} → 401, гость`);
      setNotice({ text: 'Войдите, чтобы сохранить тур в избранное', href: `/auth/login?from=${encodeURIComponent(pathname ?? '/catalog')}`, hrefLabel: 'Войти' });
    } else if (status === 403) {
      // 403 — аккаунт не туриста: ожидаемый исход, причина названа словами.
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
      setLikedMap(prev => { const next = new Map(prev); next.delete(tourId); return next; });
      let status: number | null = null;
      try {
        const res = await fetch(`/api/tourist/wishlist?id=${wishlistRowId}`, { method: 'DELETE' });
        if (res.ok) return;
        status = res.status;
      } catch { /* сеть: status остаётся null и называется в логе */ }
      setLikedMap(prev => { const next = new Map(prev); next.set(tourId, wishlistRowId); return next; });
      reportWishlistFailure(status, 'remove');
    } else {
      setLikedMap(prev => { const next = new Map(prev); next.set(tourId, ''); return next; });
      let status: number | null = null;
      try {
        const res = await fetch('/api/tourist/wishlist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ itemType: 'tour', itemId: String(tourId) }),
        });
        if (res.ok) {
          const data = await res.json() as { data?: { id?: string | number } };
          setLikedMap(prev => { const next = new Map(prev); next.set(tourId, String(data?.data?.id ?? '')); return next; });
          return;
        }
        status = res.status;
      } catch { /* сеть: status остаётся null и называется в логе */ }
      setLikedMap(prev => { const next = new Map(prev); next.delete(tourId); return next; });
      reportWishlistFailure(status, 'add');
    }
  }, [likedMap, reportWishlistFailure]);

  const resetFilters = () => {
    setDifficulty('');
    setPriceRange('');
    setDurationType('');
  };

  const sortSelect = (extra: string) => (
    <select
      value={sort}
      onChange={e => setSort(e.target.value)}
      aria-label="Сортировка"
      className={`ds-input min-h-[44px] pr-8 text-sm rounded-lg ${extra}`}
    >
      {SORT_OPTIONS.map(opt => (
        <option key={opt.value} value={opt.value}>{opt.label}</option>
      ))}
    </select>
  );

  const optionGroup = (
    title: string,
    options: { value: string; label: string }[],
    value: string,
    set: (v: string) => void,
  ) => (
    <div>
      <p className="ds-label mb-2.5 text-xs font-semibold uppercase tracking-wider">{title}</p>
      <div className="flex flex-wrap gap-2">
        {options.map(opt => (
          <button
            key={opt.value}
            type="button"
            aria-pressed={value === opt.value}
            onClick={() => set(value === opt.value ? '' : opt.value)}
            className={`${CHIP_BASE} ${value === opt.value ? CHIP_ON : CHIP_OFF}`}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );

  // «По направлению» — только когда пустоту дал сам выбор направления, а не
  // поиск или фильтры поверх него (у «Сплав · 1» туры есть).
  const emptyTitle = activityFilter && !debouncedSearch && activeFiltersCount === 0
    ? 'Готовых туров по направлению пока нет'
    : 'Туров по этому запросу нет';

  return (
    <div className="ds-page pb-8 !pt-[calc(env(safe-area-inset-top,0px)+52px)]">
      {/* ─── Hero (на всю ширину, без отрицательных полей) ─── */}
      <HeroSection summary={summary} />

      {/* Локальная обёртка контента: поля и ширина. Общий .ds-page не трогаем. */}
      <div className="px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto">
        {/* ─── Tours Section ─── */}
        <div id="tours" className="scroll-mt-20">
          {/* Заголовок списка для скринридера: названия туров в карточках —
              h3, и без h2 между ними и h1 героя порядок рвался (Lighthouse,
              прогон 14: heading-order). Видимого заголовка здесь нет намеренно —
              герой над списком уже называет страницу. */}
          <h2 className="sr-only">Список туров</h2>
          {/* Направления — одна строка чипов: значок из единого словаря,
              короткое слово вида и число («Джип-сафари 19»). Раньше чип был
              значком с числом (владелец 16.10), и по «19», «10» было не
              понять, что за направление (разбор 390×844, 11.12). Ряд
              прокручивается вбок внутри себя и страницу шире экрана не
              делает. Полное название — в доступном имени и подсказке. */}
          {chips.length > 0 && (
            <ScrollFade className="relative flex gap-2 overflow-x-auto max-w-full pb-1 mb-3 scrollbar-hide -mx-4 px-4 sm:mx-0 sm:px-0" role="group" aria-label="Направления">
              <button
                type="button"
                aria-pressed={activityFilter === ''}
                onClick={() => setActivityFilter('')}
                className={`flex-shrink-0 ${CHIP_BASE} ${activityFilter === '' ? CHIP_ON : CHIP_OFF}`}
              >
                Все{summary ? ` · ${summary.total}` : ''}
                {/* Разделитель для чтения без CSS (план Firecrawl 07.12): без него
                    ряд читался «Все · 761998865443322…». sr-only — absolute, в
                    gap и ряд не входит, на экране ничего не меняется. */}
                <span className="sr-only">, </span>
              </button>
              {chips.map((c, chipIndex) => {
                const on = activityFilter === c.value;
                const lastChip = chipIndex === chips.length - 1;
                const label = activityLabel(c.value, true);
                const Icon = activityIcon(c.value);
                return (
                  <button
                    key={c.value}
                    type="button"
                    aria-pressed={on}
                    aria-label={`${label} — ${c.count} ${plural(c.count, 'тур', 'тура', 'туров')}`}
                    title={label}
                    onClick={() => setActivityFilter(on ? '' : c.value)}
                    className={`flex-shrink-0 gap-1.5 ${CHIP_BASE} ${on ? CHIP_ON : CHIP_OFF}`}
                  >
                    <Icon className="w-[18px] h-[18px] shrink-0" aria-hidden />
                    {/* Слово видно всегда: агент и читалка без CSS видят
                        «Рыбалка 19», а не «19». Число отделено от слова
                        неразрывным пробелом и не переносится. */}
                    <span className="whitespace-nowrap">{label} <span className="tabular-nums">{c.count}</span></span>
                    {/* После последнего чипа запятой нет: читалка не должна
                        заканчивать ряд висящей запятой (Эскиз 07.12). */}
                    {!lastChip && <span className="sr-only">, </span>}
                  </button>
                );
              })}
            </ScrollFade>
          )}

          {/* Поиск + сортировка + фильтры: на телефоне одна строка */}
          <div className="flex gap-2 sm:gap-3 mb-3 sm:mb-4">
            {/* Форма — ради WebMCP (lib/webmcp/form-attrs): агент в браузере
                ищет туры этим полем и открывает /catalog?search=… тем же
                адресом, что разбирает страница. Человеку отбор приходит без
                перезагрузки, как и раньше: свою отправку форма гасит. */}
            <form
              role="search"
              action="/catalog"
              method="get"
              className="relative flex-1 min-w-0"
              onSubmit={(e) => { if (!isAgentInvokedSubmit(e.nativeEvent)) e.preventDefault(); }}
              {...CATALOG_SEARCH_FORM_TOOL}
            >
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" aria-hidden />
              <input
                type="search"
                name="search"
                {...toolParam('Слова из названия тура: вулкан, рыбалка, медведи, вертолёт')}
                placeholder="Поиск тура"
                aria-label="Поиск тура по названию"
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="ds-input w-full min-h-[44px] pl-10 pr-11 rounded-lg [&::-webkit-search-cancel-button]:appearance-none"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  aria-label="Очистить поиск"
                  className="absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 grid place-items-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </form>

            {sortSelect('hidden sm:block w-auto')}

            <button
              type="button"
              onClick={() => setShowFilters(v => !v)}
              aria-expanded={showFilters}
              aria-controls="catalog-filters"
              className={`relative ds-btn ds-btn-secondary shrink-0 text-sm rounded-lg ${
                showFilters ? 'border-[var(--accent)] text-[var(--accent)]' : ''
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" aria-hidden />
              <span>Фильтры</span>
              {activeFiltersCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[var(--accent)] text-white text-xs flex items-center justify-center font-bold">
                  {activeFiltersCount}
                </span>
              )}
              <ChevronDown className={`w-3 h-3 transition-transform duration-200 ${showFilters ? 'rotate-180' : ''}`} aria-hidden />
            </button>
          </div>

          {/* Правило порядка называется словами на самой странице (CLAUDE.md
              §0, правило 1в). Обе строки видны всегда: при сортировке по цене
              вторая говорит, что её включил сам турист, а без неё порядок —
              как в первой. */}
          {/* 02.11: свёрнуто в одну строку «Как устроен порядок ⓘ» — два
              абзаца над лентой отодвигали первую карточку на ~520px. Текст
              правила тот же, раскрывается одним тапом; сам порядок не менялся. */}
          <details className="group mb-1 sm:mb-3 text-xs leading-relaxed text-[var(--text-secondary)]" data-testid="catalog-order-note">
            <summary className="inline-flex items-center gap-1 cursor-pointer select-none py-1.5 font-medium list-none [&::-webkit-details-marker]:hidden">
              Как устроен порядок <span aria-hidden>ⓘ</span>
            </summary>
            <div className="mt-1 space-y-1">
              {/* Каталог идёт кругом компаний (#3988) — подпись называет круг. */}
              <p>{OFFER_ORDER_NOTE_TURNS.ru}</p>
              <p>{SORT_CHOICE_NOTE_RU}</p>
            </div>
          </details>

          {/* Expandable Filter Panel */}
          {showFilters && (
            <div id="catalog-filters" className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-5 mb-5 shadow-sm">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
                <div className="sm:hidden">
                  <p className="ds-label mb-2.5 text-xs font-semibold uppercase tracking-wider">Сортировка</p>
                  {sortSelect('w-full')}
                </div>
                {optionGroup('Цена', PRICE_RANGES, priceRange, setPriceRange)}
                {optionGroup('Сложность', DIFFICULTY_OPTIONS, difficulty, setDifficulty)}
                {optionGroup('Длительность', DURATION_OPTIONS, durationType, setDurationType)}
              </div>

              {activeFiltersCount > 0 && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="mt-4 ds-btn ds-btn-secondary text-sm rounded-lg"
                >
                  Сбросить фильтры
                </button>
              )}
            </div>
          )}

          {/* Строки «Показано 4 из 76 туров» больше нет (разбор 390×844,
              11.12): рядом с «76 туров» в шапке она читалась так, будто
              остальные туры скрыты, хотя дальше есть «Показать ещё» и список
              «Ещё N туров в этой выдаче». Для читалки остаётся счёт без
              видимой строки. */}
          {!loading && !error && outOf > 0 && (
            <p className="sr-only" aria-live="polite">
              {pageCount > 1 && 'Страница ' + page + ' из ' + pageCount + '. '}
              Показано {cards.length} из {outOf} {plural(outOf, 'тура', 'туров', 'туров')}
            </p>
          )}

          {/* Grid */}
          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
              {Array.from({ length: 6 }).map((_, i) => <TourCardSkeleton key={i} />)}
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
          ) : tours.length === 0 ? (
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
              {/* Первой — заявка через существующую форму /request (продажа не
                  теряется в тупике), второй — маршруты. КОНТЕКСТНО: искал
                  «Сплав» и туров нет → ведём на сплав-МАРШРУТЫ, а не в общий
                  список (жалоба Ярослава). Числа не хардкодим (CLAUDE.md). */}
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <Link href="/request" className="ds-btn ds-btn-primary text-sm rounded-lg">
                  <Send className="w-4 h-4" /> Оставить заявку
                </Link>
                <Link
                  href={activityFilter ? `/routes?kind=route&activity_type=${encodeURIComponent(activityFilter)}` : '/routes'}
                  className="ds-btn ds-btn-secondary text-sm rounded-lg"
                >
                  <Mountain className="w-4 h-4" />
                  {activityFilter
                    ? `Маршруты: ${activityLabel(activityFilter)}`
                    : 'Все маршруты'}
                </Link>
              </div>
              {(activeFiltersCount > 0 || activityFilter || searchTerm) && (
                <button
                  type="button"
                  onClick={() => { resetFilters(); setActivityFilter(''); setSearchTerm(''); }}
                  className="mt-4 min-h-[44px] px-3 text-sm text-[var(--ocean)] hover:underline"
                >
                  Сбросить все фильтры
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
              {cards.map((tour, i) => (
                <FragmentWithBanner key={tour.id} showBanner={i === Math.min(2, cards.length - 1)}>
                  {/* Фото первой карточки — элемент LCP витрины на телефоне
                      (прогон 9, 14.10: LCP 3,6 с, из них 2,1 с — задержка
                      ленивой загрузки). Остальные карточки — лениво. */}
                  <TourCard
                    tour={tour}
                    isLiked={likedMap.has(tour.id)}
                    onToggleLike={handleToggleLike}
                    priority={i === 0}
                  />
                </FragmentWithBanner>
              ))}
            </div>
          )}

          {/* Страницы выдачи — одна строка ссылок (Эскиз 13.12): вместо хвоста из
              53 туров без фото страница кончается пагинацией, а у каждого тура
              остаётся ссылка в HTML какой-то из страниц. */}
          {!loading && !error && cards.length > 0 && (
            <CatalogPagination
              page={page}
              pages={pageCount}
              hrefFor={pageHref}
              onSelect={unfiltered ? undefined : selectPage}
            />
          )}

          {!loading && !error && cards.length > 0 && page === pageCount && tours.length < outOf && (
            <div className="mt-6 flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                aria-busy={loadingMore}
                className="ds-btn ds-btn-secondary min-h-[44px] text-sm rounded-lg disabled:opacity-60"
              >
                {loadingMore ? 'Загружаем…' : 'Показать ещё ' + Math.min(PAGE_SIZE, outOf - tours.length)}
              </button>
              {moreError && (
                <p role="alert" className="text-sm text-[var(--danger)]">{moreError}</p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Тост: непрозрачный, над таб-баром и кнопкой заявки */}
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
          <button type="button" onClick={() => setNotice(null)} aria-label="Закрыть" className="w-11 h-11 -m-2 grid place-items-center text-[var(--text-secondary)]">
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
function FragmentWithBanner({ showBanner, children }: { showBanner: boolean; children: React.ReactNode }) {
  return (
    <>
      {children}
      {showBanner && <PlannerBanner />}
    </>
  );
}
