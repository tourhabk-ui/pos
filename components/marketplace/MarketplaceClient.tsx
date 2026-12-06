'use client';

import { CATALOG_SEARCH_FORM_TOOL, isAgentInvokedSubmit, toolParam } from '@/lib/webmcp/form-attrs';
import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { PRICE_RANGES } from '@/lib/tours/marketplace-constants';
import { wishlistFailureText } from '@/lib/wishlist/contract';
import {
  MapPin, ChevronRight, Heart, BadgeCheck,
  AlertCircle, Clock, Sparkles, Search, SlidersHorizontal,
  X, ChevronDown, Mountain, ArrowRight, Send,
} from 'lucide-react';
import type { CatalogSummary } from '@/lib/search/tour-search';
import { OFFER_ORDER_NOTE_TURNS, SORT_CHOICE_NOTE_RU } from '@/lib/tours/offer-order';
import { activityIcon, iconSpeaksInRow } from '@/lib/tours/activity-icons';
import {
  catalogAvailability, isInSeason, AVAILABILITY_LABEL, type CatalogAvailability,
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
import { activityLabel, locationLabel, priceUnitLabel } from '@/lib/tours/labels';
import { photoSrc, photoSrcSet } from '@/lib/images/variant';
import { platePhotoSrc } from '@/lib/images/plate-photo';
import { BEAR_FALLBACK, shortCredit } from '@/lib/media/wildlife-photos';

const HERO_SRC = '/images/marketplace/hero-marketplace.jpg';
import { plural } from '@/lib/home/data-freshness';
import { detectFishSpecies } from '@/lib/fish-species';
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
 * Сколько туров рисуется полными карточками, и на сколько их прибавляет
 * «Показать ещё» (#3989, аудит сайта 01.12). Первый HTML несёт всю выдачу
 * (CATALOG_FIRST_PAGE, сторож 08.11: у робота ссылка на каждый тур), но на
 * телефоне 77 карточек с фото, ценой и кнопками — длинная тяжёлая страница.
 * Остальные туры выдачи стоят под карточками видимым списком ссылок.
 */
export const CATALOG_FULL_CARDS = 24;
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

const DIFFICULTY_BADGE: Record<string, { label: string }> = {
  easy:   { label: 'Лёгкий' },
  medium: { label: 'Средний' },
  hard:   { label: 'Сложный' },
};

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
    <section className="relative overflow-hidden mb-4 sm:mb-8" aria-label="Туры на Камчатку">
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
      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-12 lg:py-14">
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
        <div className="flex gap-2 sm:gap-3 mt-3 sm:mt-6">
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

/* Рейл фич каталожной карточки: иконки выводим детерминированно из активности
   и ключевых слов названия/описания тура (медведи/рыбалка/сплав/источники и
   т.д.). Без нового столбца в БД — работает на любом туре, до 4 иконок. */
// Значки — из единого словаря (lib/tours/activity-icons); подписи рейла — свои, короткие.
const ACTIVITY_FEATURE: Record<string, { Icon: React.ElementType; label: string }> = {
  rafting:    { Icon: activityIcon('rafting'),    label: 'Сплав' },
  fishing:    { Icon: activityIcon('fishing'),    label: 'Рыбалка' },
  bears:      { Icon: activityIcon('bears'),      label: 'Медведи' },
  thermal:    { Icon: activityIcon('thermal'),    label: 'Источники' },
  trekking:   { Icon: activityIcon('trekking'),   label: 'Треккинг' },
  helicopter: { Icon: activityIcon('helicopter'), label: 'Вертолёт' },
  boat_trip:  { Icon: activityIcon('boat_trip'),  label: 'Море' },
  snowmobile: { Icon: activityIcon('snowmobile'), label: 'Снегоходы' },
};
const FEATURE_RULES: { re: RegExp; Icon: React.ElementType; label: string }[] = [
  { re: /медвед/i,                        Icon: activityIcon('bears'),      label: 'Медведи' },
  { re: /рыбалк|лосос|голец|удочк|рыбы?\b/i, Icon: activityIcon('fishing'),  label: 'Рыбалка' },
  { re: /сплав|рафт/i,                     Icon: activityIcon('rafting'),    label: 'Сплав' },
  { re: /источник|термальн|горяч/i,        Icon: activityIcon('thermal'),    label: 'Источники' },
  { re: /вулкан/i,                         Icon: activityIcon('volcano'),    label: 'Вулканы' },
  { re: /вертол[её]т/i,                    Icon: activityIcon('helicopter'), label: 'Вертолёт' },
  { re: /море|океан|морск/i,               Icon: activityIcon('boat_trip'),  label: 'Море' },
  { re: /снегоход/i,                       Icon: activityIcon('snowmobile'), label: 'Снегоходы' },
];
function deriveFeatures(tour: Tour): { Icon: React.ElementType; label: string }[] {
  const text = `${tour.title} ${tour.short_description ?? tour.description ?? ''}`;
  const out: { Icon: React.ElementType; label: string }[] = [];
  const seen = new Set<string>();
  const act = ACTIVITY_FEATURE[tour.activity_type];
  if (act) { out.push(act); seen.add(act.label); }
  // Виды рыб — единым справочником (детект тот же, что у сезонной сетки):
  // «Летняя: чавыча и нерка» без слова «рыбалка» иначе оставалась без иконки.
  if (!seen.has('Рыбалка') && detectFishSpecies(text).length > 0) {
    out.push({ Icon: activityIcon('fishing'), label: 'Рыбалка' });
    seen.add('Рыбалка');
  }
  for (const r of FEATURE_RULES) {
    if (out.length >= 4) break;
    if (r.re.test(text) && !seen.has(r.label)) { out.push({ Icon: r.Icon, label: r.label }); seen.add(r.label); }
  }
  return out.slice(0, 4);
}

/** Точка статуса дат: зелёная — есть даты, приглушённая — по запросу. */
const AVAILABILITY_DOT: Record<CatalogAvailability, string> = {
  dates: 'var(--success)',
  on_request: 'var(--warning)',
  season_over: 'var(--text-muted)',
};

/**
 * Карточка: фото на всю карточку, стекло поверх фото (контекст), CTA —
 * непрозрачная (действие). Контракт §2: «стекло — для контекста,
 * непрозрачность — для действия».
 *
 * Нижняя панель — bg-black/60 («плотнее, когда под стеклом сложный фон, а на
 * карточке текст/CTA»). Прежний `bg-black/22` не генерировался Tailwind, и
 * текст держался только на blur (аудит П5, #55/#58). При
 * prefers-reduced-transparency панель становится сплошной var(--bg-card) без
 * blur, а текст внутри — цветом темы: всё, что внутри, красится от
 * currentColor панели, поэтому фолбэк меняет один цвет, а не двадцать.
 *
 * Шрифты — Playfair (заголовок) и Outfit (остальное) по §3 (решение владельца
 * 24.09, развилка 7): Unbounded и JetBrains Mono на карточке были третьим и
 * четвёртым голосом одного продукта (#133).
 *
 * Корзины на карточке нет (решение владельца 24.09, развилка 6): у гостя
 * /cart ведёт на вход, в шапке её нет — зелёная галочка «в корзине» была
 * подтверждением действия, у которого нет продолжения (#50/#57/#59).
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
  const location = locationLabel(tour.location_type);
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
  const diffBadge = tour.difficulty ? DIFFICULTY_BADGE[tour.difficulty] : null;
  const duration = formatDuration(tour);
  const availability = catalogAvailability(tour);
  // «● Сезон» — только когда есть даты: иначе зелёная точка обещала то,
  // чего нет (тур 7 без дат и тур 5 с сезоном до 15.08 несли её, #51).
  const showSeason = availability === 'dates' && isInSeason(tour);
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
  const features = deriveFeatures(tour);
  const includedAll = (tour.included ?? []).filter(s => typeof s === 'string' && s.trim());
  // Компакт (02.11): один чип «что входит» + «+N», а не ряд из трёх.
  const included = includedAll.slice(0, 1);
  const includedMore = includedAll.length - included.length;
  const href = tourPath(tour);
  const chipStyle: React.CSSProperties = {
    background: 'color-mix(in srgb, currentColor 12%, transparent)',
    borderColor: 'color-mix(in srgb, currentColor 28%, transparent)',
  };

  return (
    // Фото сверху, текст под ним — решение владельца 29.09. До этого дня
    // стеклянная панель с описанием, «что входит», оператором и ценой лежала
    // ПОВЕРХ фото и на телефоне закрывала его почти целиком: «описание тура
    // закрывает фото, это не профессионально». Теперь фото свободно (на нём
    // только рейл фич и избранное — стекло), а текст стоит сплошным блоком на
    // --bg-card: на сплошном фоне стекла нет (CLAUDE.md §2).
    <div className="group relative flex flex-col rounded-2xl overflow-hidden bg-[var(--bg-card)] border border-[var(--border)] shadow-sm hover:shadow-md transition-shadow duration-200">
      {/* Навигация по всей карточке (под оверлеями) — сразу на канонический
          адрес: /marketplace/* уходит 308-редиректом и теряет #booking (#129). */}
      <Link href={href} className="absolute inset-0 z-[1]" aria-label={tour.title} />

      <div className="relative aspect-[16/10] overflow-hidden bg-[var(--bg-hover)]">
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
        {placeholderCredit && (
          <span className="absolute bottom-2 left-2 z-[2] px-2 py-0.5 rounded-full text-[10px] leading-tight text-white backdrop-blur-md bg-black/40 border border-white/15 pointer-events-none">
            Фото: {shortCredit(placeholderCredit)}
          </span>
        )}
        {/* Лёгкое затемнение сверху — под рейлом и сердцем, краски фото целы */}
        <div className="absolute inset-0 bg-gradient-to-b from-black/25 via-transparent to-transparent" />

        {/* Рейл фич — стекло поверх фото */}
        {features.length > 0 && (
          <div
            className="absolute top-3 left-3 z-[2] flex flex-col gap-0.5 p-1.5 rounded-2xl backdrop-blur-md bg-black/40 border border-white/15 pointer-events-none"
            role="list"
            aria-label="Что в туре"
          >
            {features.map((f) => (
              <span key={f.label} role="listitem" title={f.label} aria-label={f.label} className="w-8 h-8 grid place-items-center text-white">
                <f.Icon className="w-[18px] h-[18px]" aria-hidden />
              </span>
            ))}
          </div>
        )}

        {/* Избранное — стекло, цель 44px */}
        <button
          type="button"
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); onToggleLike(tour.id); }}
          aria-label={isLiked ? 'Убрать из избранного' : 'В избранное'}
          aria-pressed={isLiked}
          className="absolute top-2 right-2 z-[3] w-11 h-11 rounded-full grid place-items-center backdrop-blur-md bg-black/40 border border-white/15 transition-colors duration-200 hover:bg-black/55"
        >
          <Heart className={`w-5 h-5 ${isLiked ? 'fill-[var(--danger)] text-[var(--danger)]' : 'text-white'}`} />
        </button>
        {/* Срок тура — НА ФОТО крупно (владелец 02.11). Нет длительности в
            данных — плашки нет, ничего не придумываем. */}
        {duration && (
          <span data-testid="tour-duration-badge" className="absolute bottom-2 right-2 z-[2] inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[15px] font-semibold leading-tight text-white bg-black/60 border border-white/15 backdrop-blur-md pointer-events-none">
            <Clock className="w-4 h-4" aria-hidden />{duration}
          </span>
        )}
      </div>

      {/* Текст — сплошным блоком под фото; кнопка непрозрачная */}
      <div
        className="relative z-[2] flex flex-col flex-1 p-3.5 sm:p-4 text-[var(--text-primary)] pointer-events-none"
        style={{ fontFamily: 'var(--font-outfit)' }}
      >
        <div className="flex flex-wrap items-center gap-1.5 mb-1.5 text-xs font-semibold text-[var(--text-secondary)]">
          <span className="px-2 py-0.5 rounded-full border" style={chipStyle}>{activity}</span>
          {diffBadge && <span className="px-2 py-0.5 rounded-full border" style={chipStyle}>{diffBadge.label}</span>}
          <span className="inline-flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: AVAILABILITY_DOT[anyDate ? 'on_request' : availability] }} />
            <span className={availability === 'dates' ? '' : 'font-medium'}>{availabilityText}</span>
          </span>
          {showSeason && (
            <span className="inline-flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'var(--success)' }} />
              Сезон
            </span>
          )}
        </div>

        <h3
          className="text-lg sm:text-xl font-semibold leading-tight line-clamp-2 mb-1"
          style={{ fontFamily: 'var(--font-playfair)', textWrap: 'balance' }}
        >
          {tour.title}
        </h3>

        {(tour.short_description || tour.description) && (
          <p className="text-[15px] leading-snug text-[var(--text-secondary)] line-clamp-1 mb-1.5">
            {tour.short_description ?? tour.description}
          </p>
        )}

        {included.length > 0 && (
          <ul className="flex flex-nowrap sm:flex-wrap overflow-hidden gap-1 mb-2 text-xs text-[var(--text-secondary)]" aria-label="Входит в цену">
            {included.map(item => (
              <li key={item} className="shrink-0 max-w-[14rem] truncate px-2 py-0.5 rounded-full border" style={chipStyle} title={item}>
                {item}
              </li>
            ))}
            {includedMore > 0 && (
              <li className="shrink-0 px-2 py-0.5 rounded-full border" style={chipStyle} title={includedAll.slice(1).join(', ')}>+{includedMore}</li>
            )}
          </ul>
        )}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[var(--text-secondary)] mb-3">
          <span className="inline-flex items-center gap-1">
            {/* Имя — ссылка на страницу оператора (владелец 13.10). Текстовый
                блок под фото pointer-events-none, поэтому ссылке — auto.
                py-1 -my-1: цель 24 px по высоте при строке 16 px, а строка
                карточки не растёт. Без этого Lighthouse (прогон 14) отмечал
                target-size у каждой из 37 карточек: ссылка лежит на ссылке
                всей карточки. */}
            <OperatorNameLink name={tour.operator_name} slug={tour.operator_slug} isPublic={tour.operator_public} className="pointer-events-auto py-1 -my-1" />
            {tour.operator_verified === true && (
              <span className="inline-flex items-center gap-0.5 font-semibold text-[var(--success)]">
                <BadgeCheck className="w-3.5 h-3.5" aria-hidden /> проверен
              </span>
            )}
          </span>
          {(tour.location_name ?? location) && (
            <span className="hidden sm:inline-flex items-center gap-1 min-w-0"><MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden /><span className="truncate">{tour.location_name ?? location}</span></span>
          )}
        </div>

        {/* Цена строкой выше, кнопка — слева и по своей ширине. Плавающей
            кнопки на каталоге больше нет (владелец 19.10) — правый нижний угол
            свободен сам по себе. mt-auto — низ карточек в ряду выровнен. */}
        <div className="mt-auto flex flex-col items-stretch gap-2 pointer-events-auto">
          <div className="flex items-baseline justify-between gap-2 min-w-0">
            <span className="whitespace-nowrap leading-tight">
              {basePrice != null && priceOld && priceOld > basePrice && (
                <span className="mr-1.5 text-xs text-[var(--text-secondary)] line-through tabular-nums">{rub(priceOld)}</span>
              )}
              {basePrice != null ? (
                <>
                  <span data-testid="tour-price" className="text-[24px] font-semibold tabular-nums">{rub(basePrice)}</span>{' '}
                  <span className="text-xs text-[var(--text-secondary)]">{priceUnitLabel(tour.price_unit, true)}</span>
                </>
              ) : (
                <span data-testid="tour-price" className="text-lg font-semibold text-[var(--text-secondary)]">Цена по запросу</span>
              )}
            </span>
          </div>
          <Link
            href={`${href}#booking`}
            onClick={(e) => e.stopPropagation()}
            className="ds-btn ds-btn-primary w-full justify-center px-4 whitespace-nowrap"
          >
            {availability === 'dates' ? 'Отправить заявку' : 'Оставить заявку'}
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
}

type Notice = { text: string; href?: string; hrefLabel?: string } | null;

export default function MarketplaceClient({
  initialTours,
  initialTotal = 0,
  initialDay = null,
  initialKey = null,
  summary = null,
}: MarketplaceClientProps) {
  const router = useRouter();
  const pathname = usePathname();

  const [tours, setTours] = useState<Tour[]>(initialTours ?? []);
  const [total, setTotal] = useState(initialTotal);
  const [orderDay, setOrderDay] = useState<string | null>(initialDay);
  const [loading, setLoading] = useState(initialKey === null);
  const [loadingMore, setLoadingMore] = useState(false);
  /** Сколько туров выдачи стоит полными карточками; остальные загруженные — списком ссылок. */
  const [cardCount, setCardCount] = useState(CATALOG_FULL_CARDS);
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
    setPriceRange(PRICE_RANGES.some(r => r.value === price) ? price : '');
    setDurationType(sp.get('duration_type') ?? '');
  }, []);

  // Пока не «потрачен» — первый эффект с совпадающим ключом не рефетчит
  // (данные уже отрендерены сервером; иначе мигание и лишний запрос на вход).
  const initialKeyRef = useRef<string | null>(initialKey);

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
  /** Виды, которым в ряду хватит значка без слова (iconSpeaksInRow, владелец 16.10). */
  const iconOnly = useMemo(() => iconSpeaksInRow(chips.map(c => c.value)), [chips]);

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
      if (matched) return;
    }
    const params = buildParams();

    setLoading(true);
    setError('');
    setMoreError('');
    fetch(`/api/hub/marketplace/tours?${params}`)
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then(data => {
        if (data?.tours) setTours(data.tours);
        if (data?.total != null) setTotal(data.total);
        setOrderDay(typeof data?.day === 'string' ? data.day : null);
        setCardCount(CATALOG_FULL_CARDS);
      })
      .catch(err => {
        console.error('[catalog] туры не загружены', err instanceof Error ? err.message : err);
        setError('Не удалось загрузить туры. Попробуйте обновить страницу.');
      })
      .finally(() => setLoading(false));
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
   * С #3989 запрос уходит, только когда карточкам не хватает уже загруженного:
   * `nextCards` — сколько карточек будет после удачного ответа. Отказ число
   * карточек не меняет.
   */
  const loadMore = useCallback(async (nextCards: number) => {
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
        setCardCount(nextCards);
        return;
      }
      setTours([...shown, ...fresh]);
      if (data.total != null) setTotal(data.total);
      setCardCount(nextCards);
    } catch (err) {
      console.error('[catalog] следующие туры не загружены', err instanceof Error ? err.message : err);
      setMoreError('Следующие туры не загрузились. Попробуйте ещё раз.');
    } finally {
      setLoadingMore(false);
    }
  }, [buildParams, tours, total, orderDay]);

  /** Туры выдачи полными карточками и лёгким списком: каждый тур — ровно в одном из двух. */
  const cards = tours.slice(0, Math.min(cardCount, tours.length));
  const listed = tours.slice(cards.length);
  /** Всего туров выдачи: не меньше загруженного, даже если сервер назвал меньше. */
  const outOf = Math.max(total, tours.length);

  /**
   * «Показать ещё»: следующие CATALOG_FULL_CARDS туров становятся карточками.
   * Пока их хватает в загруженном — без запроса; не хватает, а на сервере
   * есть ещё, — дозапрос следующей страницы.
   */
  const showMore = () => {
    const next = cards.length + CATALOG_FULL_CARDS;
    if (next > tours.length && tours.length < total) {
      void loadMore(next);
      return;
    }
    setMoreError('');
    setCardCount(Math.min(next, tours.length));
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
    router.replace(`${pathname}${p.size ? '?' + p : ''}`, { scroll: false });
  }, [debouncedSearch, activityFilter, sort, difficulty, priceRange, durationType, pathname, router]);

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
    <div className="ds-page pb-8">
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
          {/* Направления — одна строка чипов со счётчиком. Вид — значком из
              единого словаря и числом (владелец 16.10: «заменим надписи на
              иконки»): ряд словами не помещался в экран и обрезался посреди
              слова. Слово видно у выбранного вида — чтобы было ясно, что
              выбрано, — и там, где значок сам не скажет (iconSpeaksInRow).
              Полное название — в доступном имени и подсказке. */}
          {chips.length > 0 && (
            <div className="flex gap-2 overflow-x-auto pb-1 mb-3 scrollbar-hide -mx-4 px-4 sm:mx-0 sm:px-0" role="group" aria-label="Направления">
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
                const speaks = iconOnly.has(c.value);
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
                    {speaks && <Icon className="w-[18px] h-[18px] shrink-0" aria-hidden />}
                    {/* У чипа-значка название скрыто для глаз, но есть в тексте:
                        агент и читалка без CSS видят «Рыбалка: 19», а не «19». */}
                    {speaks && !on && <span className="sr-only">{label}: </span>}
                    <span className="tabular-nums">{speaks && !on ? c.count : `${label} · ${c.count}`}</span>
                    {/* После последнего чипа запятой нет: читалка не должна
                        заканчивать ряд висящей запятой (Эскиз 07.12). */}
                    {!lastChip && <span className="sr-only">, </span>}
                  </button>
                );
              })}
            </div>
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
                placeholder="Поиск по названию"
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
          <details className="group mb-3 text-xs leading-relaxed text-[var(--text-secondary)]" data-testid="catalog-order-note">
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

          {/* Сколько показано из скольких — всегда, и на телефоне: список
              может быть длиннее страницы, и это должно быть видно. */}
          {!loading && !error && outOf > 0 && (
            <p className="text-sm text-[var(--text-secondary)] mb-5 tabular-nums" aria-live="polite">
              Показано {cards.length} из {outOf} {plural(outOf, 'тура', 'туров', 'туров')}
              {listed.length > 0 && `, ещё ${listed.length} — списком ниже`}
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

          {!loading && !error && cards.length > 0 && cards.length < outOf && (
            <div className="mt-8 flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={showMore}
                disabled={loadingMore}
                aria-busy={loadingMore}
                className="ds-btn ds-btn-secondary min-h-[44px] text-sm rounded-lg disabled:opacity-60"
              >
                {loadingMore
                  ? 'Загружаем…'
                  : `Показать ещё ${Math.min(CATALOG_FULL_CARDS, outOf - cards.length)}`}
              </button>
              {moreError && (
                <p role="alert" className="text-sm text-[var(--danger)]">{moreError}</p>
              )}
            </div>
          )}

          {/* Остальные туры выдачи — видимым списком ссылок: название и
              компания, без фото и кнопок (#3989). Это текст страницы, а не
              скрытый блок: у робота поисковика ссылка на каждый тур выдачи,
              у человека на телефоне — короткая страница. */}
          {!loading && !error && listed.length > 0 && (
            <section className="mt-8" aria-labelledby="catalog-more-tours">
              <h2
                id="catalog-more-tours"
                className="text-base font-semibold tracking-tight leading-tight text-balance text-[var(--text-primary)] mb-3"
              >
                Ещё {listed.length} {plural(listed.length, 'тур', 'тура', 'туров')} в этой выдаче
              </h2>
              <ul
                aria-labelledby="catalog-more-tours"
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-card)] divide-y divide-[var(--border)]"
              >
                {listed.map(tour => (
                  <li key={tour.id} className="px-4 pb-2">
                    <Link
                      href={tourPath(tour)}
                      className="flex min-h-[44px] items-center text-sm text-[var(--ocean)] hover:underline"
                    >
                      {tour.title}
                    </Link>
                    {tour.operator_name?.trim() && (
                      <span className="block text-xs text-[var(--text-secondary)]">{tour.operator_name}</span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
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
