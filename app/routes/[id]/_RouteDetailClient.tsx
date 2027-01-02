'use client';

import { funnelBeacon } from '@/lib/funnel/beacon';
import { photoSrc } from '@/lib/images/variant';
import type { RouteClosure } from '@/lib/routes/closures';
import { ClosureNotice } from '@/components/routes/ClosureNotice';
import { RouteEmergencyLine } from '@/components/routes/RouteEmergencyLine';
import { seasonLabel } from '@/lib/routes/season-label';
import { shownElevationGainM } from '@/lib/routes/elevation-gain-display';
import { createElement, useState, useEffect, useCallback, useMemo, useRef, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { OperatorNameLink } from '@/components/operators/OperatorNameLink';
import { operatorPagePath } from '@/lib/operators/page-link';
import { linkKindLabel } from '@/lib/routes/link-kind';
import { activityIcon } from '@/lib/tours/activity-icons';
import Image from 'next/image';
import { HeroPhoto } from '@/components/media/HeroPhoto';
import {
  MapPin, Clock, Calendar, AlertTriangle, Send,
  Star, CheckCircle, Phone, ChevronLeft, ChevronRight,
  MessageSquare,
  Download, Navigation, ShieldAlert, ExternalLink, FileText,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import { Header } from '@/components/layout/Header';
import { RouteServerSummary, type RouteSummary } from '@/components/routes/RouteServerSummary';
import { SURFACE_TYPES as SURFACE_LABELS } from '@/lib/import/elevation-profile';
import { pluralRu } from '@/lib/tours/multi-dates';
import LeadModal from '@/components/routes/LeadModal';
import TourPaymentModal from '@/components/booking/TourPaymentModal';
import AvailabilityCalendar from '@/components/routes/AvailabilityCalendar';
import { RouteOfferSortBar } from '@/components/routes/RouteOfferSortBar';
import { sortRouteOffers, type RouteOfferSort } from '@/lib/routes/route-offer-sort';
import ParkPermitAction from '@/components/safety/ParkPermitAction';
import { ParkApprovedRoute } from '@/components/routes/ParkApprovedRoute';
import type { ApprovedRouteCase } from '@/lib/parks/approved-routes-words';
import type { RoutePermitCardCase } from '@/lib/parks/route-permit-card';
import ReliefChart from '@/components/routes/ReliefChart';
import RegistryPassportNote from '@/components/routes/RegistryPassportNote';
import type { RegistryPassportRef } from '@/lib/routes/registry-passport';
import MchsRegistrationBlock from '@/components/safety/MchsRegistrationBlock';
import { registerFormHref } from '@/lib/safety/register-submit';
import { type RouteItem } from '@/components/routes/RouteCard';
import { RelatedRoutes } from '@/components/routes/RelatedRoutes';
import { PhotoCreditLink } from '@/components/media/PhotoCreditLink';
import type { PhotoCredit } from '@/lib/media/author-credit';
import type { RouteTourPhoto } from '@/lib/routes/tour-photos';
import { RecordModified } from '@/components/seo/RecordModified';
import { planRouteMap, saveRouteMap, type RouteMapProgress } from '@/lib/offline/route-map-save';
import { parseSavedMap, savedMapKey } from '@/lib/offline/saved-map';
import { autoSaveRouteMap, SAVED_MAP_EVENT } from '@/lib/offline/auto-maps';
import { RouteAutoMap } from '@/components/Offline/RouteAutoMap';
import { probeCoverage } from '@/lib/offline/coverage';
import { routeMapReadiness } from '@/lib/offline/route-map-readiness';
import { checkRouteMapFreshness } from '@/lib/offline/map-freshness';
import { builtRegionPacks } from '@/lib/map/field-base-map';
import { trackLine } from '@/lib/map/line-standard';
// Сложность — из ЕДИНОГО словаря (lib/tours/labels). Здесь лежали свои
// DIFFICULTY_RU и DIFFICULTY_COLOR, знавшие три написания из семи: у
// маршрута с `extreme` бейдж выходил пустым, а `moderate` печатался
// по-английски.
import { difficultyLabel, difficultyColor } from '@/lib/tours/labels';
import { routeHeading } from '@/lib/seo/h1-templates';
import { lineOwnership } from '@/lib/routes/line-ownership';
import { approachCaption as approachCaptionText, reliefPassportNote } from '@/lib/routes/approach-caption';
import { checkedAtWords, type TrailFacilities } from '@/lib/routes/trail-facilities';
import { AssistantButton } from '@/components/shared/AssistantButton';
import { MarkerType, type MapMarker } from '@/components/shared/leaflet-types';
import RouteDescription from '@/components/routes/RouteDescription';
import RouteGoalPlace from '@/components/routes/RouteGoalPlace';
import type { GoalPlaceText } from '@/lib/routes/goal-place';
import { HazardBadgeStrip } from '@/components/shared/HazardBadgeStrip';

import SafetyWarnings from '@/components/safety/SafetyWarnings';
import RouteVerdict, { useRouteVerdict } from '@/components/routes/RouteVerdict';
import RouteDescriptionNotice from '@/components/routes/RouteDescriptionNotice';
import { routeFactLead } from '@/lib/routes/fact-lead';
import { verdictInlineNote, verdictLook } from '@/lib/routes/verdict-presentation';
import { routeCardVerdict, routeEmergencyLine, routePlaceAlerts, kmWords } from '@/lib/routes/route-card-status';
import { routeFactCells } from '@/lib/routes/route-facts-grid';
import { RouteDaylightNote } from '@/components/routes/RouteDaylightNote';
import { RouteObservations } from '@/components/routes/RouteObservations';
import { roundTripHours } from '@/lib/weather/daylight';
import { MCHS_DEADLINE_SHORT, MCHS_CHANNELS, MCHS_REQUIRED_DATA, MCHS_SOURCE } from '@/lib/safety/mchs-registration';
// Типы мест — один список на платформу (lib/places/location-types).
// Здесь лежала своя копия на 19 ключей из 24: `pass`, `plateau`,
// `valley`, `park` и `thermal` выводились сырыми английскими словами
// прямо в списке путевых точек.
import { locationTypeLabel } from '@/lib/places/location-types';
import { WaypointTypeCaption } from '@/components/routes/WaypointTypeCaption';
import BottomNav from '@/components/shared/BottomNav';
import { useCatalogReturnHref } from '@/hooks/use-catalog-return';
import { KUZMICH_MAX_URL, KUZMICH_TELEGRAM_URL } from '@/components/shared/KuzmichActions';
import { publicRouteDetail } from '@/lib/routes/public-route-detail';
import { offerShownPrice } from '@/lib/routes/route-tour-price';

const LeafletMap = dynamic(() => import('@/components/shared/LeafletMap'), { ssr: false });
// Подъезд к старту — своим рассчитанным автопутём (владелец 08.09: «на
// примере места открываются сторонние карты, но не наша — убери их отсюда,
// оставь нашу»), тем же компонентом, что уже стоит на карточке места
// (roadGraphCarProvider, свой граф Камчатки, §12). Заменяет внешнюю ссылку
// на Яндекс.Карты — решение 11.08 «чужой навигатор строит дорогу лучше
// нас» владелец здесь отменяет прямо: собственный роутер уже подключён и
// посчитан, ждать больше нечего.
const PlaceOwnRoute = dynamic(() => import('@/components/places/PlaceOwnRoute').then(m => ({ default: m.PlaceOwnRoute })), { ssr: false });


const ACTIVITY_TYPE_LABELS: Record<string, string> = {
  trekking: 'Треккинг', fishing: 'Рыбалка', bear_watching: 'Наблюдение за медведями',
  helicopter: 'Вертолётный тур', thermal: 'Термальные источники',
  boat_trip: 'Морская прогулка', snowmobile: 'Снегоход', jeep: 'Джип-тур',
  eco: 'Экотуризм', diving: 'Дайвинг', surf: 'Сёрфинг', ski: 'Фрирайд',
  cultural: 'Культура', photo: 'Фототур', camping: 'Кемпинг',
  sightseeing: 'Осмотр', wildlife: 'Дикая природа', other: 'Активный отдых',
};

const LOCATION_TYPE_IMAGES: Record<string, string> = {
  volcano:    '/api/images/s3/photos/partners/kamchatintour/avacha-winter.jpg',
  geyser:     '/api/images/s3/photos/partners/kamchatintour/seo4.jpg',
  hot_spring: '/api/images/s3/photos/partners/kamchatintour/laguna-winter.jpg',
  bay:        '/api/images/s3/photos/partners/kamchatintour/seo5.jpg',
  snowmobile: '/api/images/s3/photos/partners/kamchatintour/snowmobile.jpg',
  helicopter: '/api/images/s3/photos/partners/kamchatintour/helicopter.jpg',
  mountain:   '/api/images/s3/photos/partners/kamchatintour/winter-adventures.jpg',
  forest:     '/api/images/s3/photos/partners/kamchatintour/seo1.jpg',
  beach:      '/images/bento/khalaktyr.jpg',
  lake:       '/images/gallery/bay-sunset.jpg',
  river:      '/images/activities/fishing.jpg',
  viewpoint:  '/api/images/s3/photos/partners/kamchatintour/seo3.jpg',
  museum:     '/api/images/s3/photos/partners/kamchatintour/about1.jpg',
  historical: '/images/gallery/stela.jpg',
  other:      '/images/hero/hero-dark.jpg',
};

const ACTIVITY_COLORS: Record<string, string> = {
  fishing: 'var(--ocean)', trekking: 'var(--success)', thermal: 'var(--warning)',
  helicopter: 'var(--accent)', bear_watching: 'var(--danger)', boat_trip: 'var(--ocean)',
  snowmobile: 'var(--ocean)', jeep: 'var(--accent)', other: 'var(--text-muted)',
};



/** Высота плоской шапки (52 px) — место под фиксированную шапку (как у карточки тура). */
const FLAT_HEADER_SPACER = 'calc(env(safe-area-inset-top, 0px) + 52px)';
/** Пункт крошек — тач-цель 44 px (§10 vedar-design). */
const CRUMB = 'inline-flex items-center min-h-[44px] hover:text-[var(--text-primary)] transition-colors';

const MONTHS = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];

function formatDuration(hours: number, durationType?: string | null, multiDay?: number | null): string {
  if (durationType === 'multi_day' && multiDay) {
    if (multiDay === 1) return '1 день';
    if (multiDay >= 2 && multiDay <= 4) return `${multiDay} дня`;
    return `${multiDay} дней`;
  }
  const days = Math.round(hours / 24);
  if (days <= 0) return `${hours} ч`;
  if (days === 1) return '1 день';
  if (days < 5) return `${days} дня`;
  return `${days} дней`;
}

function formatSeasonDates(start: string | null, end: string | null): string | null {
  if (!start || !end) return null;
  // Дата без времени («2026-06-01») — это полночь UTC; без явного пояса
  // браузер западнее Гринвича показывал предыдущий день, а сервер и браузер
  // расходились бы в разметке карточки, отданной с сервера (SEO, 10.10).
  const fmt = (d: string) => new Date(d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return `${fmt(start)} — ${fmt(end)}`;
}

function priceUnitLabel(unit: string | null): string {
  switch (unit) {
    case 'per_day_per_person': return '/ сут / чел';
    case 'per_person': return '/ чел';
    case 'per_day': return '/ сут';
    default: return '';
  }
}

interface Offer {
  tourId: number; tourSlug?: string | null; tourName: string; shortDesc: string | null;
  /** Место на пути маршрута, к которому идёт тур; null — тур записан на сам маршрут. */
  viaPlace?: string | null;
  priceBase: number | null; priceOld: number | null; priceUnit: string | null;
  durationHours: number | null; durationType: string | null; multiDayCount: number | null;
  difficulty: string | null;
  rating: number | null; reviewCount: number | null;
  included: string[];
  seasonStart: string | null; seasonEnd: string | null;
  operator: { id: string; name: string; slug: string | null; isPublic: boolean | null; rating: number | null; reviewCount: number | null; verified: boolean; };
  tourImage: string | null; operatorHeroImage: string | null;
  /** Ближайшая свободная дата и места на неё — из того же батча, что порядок (правило 1в). */
  nextDeparture: string | null;
  /** Порядок сортировки по наличию мест и признак малого числа мест — без чисел мест. */
  availabilityRank?: number | null; lowAvailability?: boolean;
  /**
   * Ближайшую дату открыл Ведар, а не оператор (метка 1543): числа мест нет
   * (`nextSlots` — null), есть слова сервера — пометка у даты и строка для
   * формы заявки. Нет поля — дату открыл оператор.
   */
  nextVedarSeats?: { tag: string; dateNote: string } | null;
  /** Даты Ведара тура, которые можно выбрать, и строка о такой дате — для формы заявки. */
  bookingVedarSeats?: { dateNote: string; dates: string[] } | null;
  /** 'failed' — даты не прочитались: «не загрузились», а не «дат нет» (§4.0). */
  datesState?: 'ok' | 'failed';
}

interface RouteWaypoint {
  position: number;
  isStart: boolean;
  isEnd: boolean;
  notes: string | null;
  placeId: string;
  /** ЧПУ места; нет — ссылка по id (аудит 01.10). */
  placeSlug?: string | null;
  placeName: string;
  locationType: string | null;
  lat: number | null;
  lng: number | null;
  altitudeM: number | null;
  hazardTypes: string[];
  /**
   * Чем эта связь является (миграция 874): `waypoint` — точка пути,
   * `nearby` — «это рядом, загляните», `unknown` — не размечено.
   */
  linkKind?: 'waypoint' | 'nearby' | 'unknown';
}

/** Один вычисленный ориентир — форма из lib/routes/derived-stages. */
interface DerivedStage {
  placeId: string;
  slug?: string | null;
  name: string;
  locationType: string | null;
  position: number;
  offLineKm: number;
  proximity: 'on_line' | 'near_line';
  origin: 'derived';
  /** Объяснение приходит с сервера вместе с мерой — см. derived-stages. */
  why: string;
}

interface DerivedStages {
  onLine: DerivedStage[];
  nearLine: DerivedStage[];
  /** Линия идёт через полкрая и цепляет всё по пути. */
  sweeping: boolean;
  onLineKm: number;
  nearLineKm: number;
}

export interface RouteDetail {
  id: string; category: string; locationType: string | null; activityType: string | null;
  title: string; description: string;
  /** Описание снято до переписи по источникам (миграция 1261) и не переписано. */
  descriptionWithdrawn?: boolean;
  /** Описания нет, а место из имени маршрута описано. */
  goalPlace?: GoalPlaceText | null;
  lat: number | null; lng: number | null;
  sourceUrl: string | null; sourceName: string | null;
  season: string | null; difficulty: string | null;
  durationDays: number | null; bestMonths: number[] | null;
  altitude: number | null; groupSizeMax?: number | null; dangerLevel: string | null;
  equipment: string[] | null; kuzmichReview: string | null;
  photos: string[] | null; offers: Offer[];
  /** Есть реальное фото (wikimedia) в хранилище — AI-генерации не показываются */
  hasRealImage: boolean;
  /**
   * Кадры точек пути, когда своих у маршрута нет (04.10, lib/routes/
   * waypoint-photos). Автор и место — у каждого кадра свои, тем же порядком.
   */
  waypointPhotos?: { urls: string[]; authors: Array<string | null>; placeNames: string[]; credits?: Array<PhotoCredit | null> } | null;
  /**
   * Снимки туров, записанных на маршрут или его точку пути, — когда нет ни
   * своих кадров, ни кадров точек (21.11, lib/routes/tour-photos). У каждого
   * подпись автора со ссылкой.
   */
  tourPhotos?: RouteTourPhoto[] | null;
  mchsRequired: boolean;
  mchsPhone: string | null;
  parkName: string | null;
  parkSlug: string | null;
  parkApprovalUrl: string | null;
  /** Условия посещения территории — случай с сервера; у старой офлайн-копии поля нет. */
  permit?: RoutePermitCardCase | null;
  /** Утверждённый маршрут парка (lib/parks/approved-routes); у старой офлайн-копии поля нет. */
  approvedRoute?: ApprovedRouteCase | null;
  hazards: string[] | null;
  distanceKm: number | null;
  distanceNote?: string | null;
  /** Паспорт реестра, к карточке не привязанный: «маршрут в паспорте может отличаться» (1478, #3568). */
  registryPassports?: RegistryPassportRef[];
  elevationGainM: number | null;
  elevationLossM: number | null;
  elevationMinM: number | null;
  elevationMaxM: number | null;
  surfaceTypes: string[] | null;
  durationHours: number | null;
  pdfUrl: string | null;
  officialPassportUrl: string | null;
  passportAgency: string | null;
  /** GPS-трек [lat, lng][] (прорежен на сервере); null — трека нет */
  track?: [number, number][] | null;
  /** Происхождение линии, как записано в геометрии; null — записи нет. */
  geometrySource?: string | null;
  /**
   * Профиль высот, посчитанный сервером по полному треку (app/api/routes/[id]).
   * `reliable: false` — высот в данных нет, графика не будет.
   */
  relief?: {
    reliable: boolean; elevationSource: string | null;
    minM: number | null; maxM: number | null;
    points: { dM: number; zM: number }[];
  } | null;
  reviews?: RouteReview[];
  waypoints?: RouteWaypoint[];
  /**
   * Ориентиры, ВЫЧИСЛЕННЫЕ по линии (Ф3 плана).
   *
   * Приходят отдельным полем и никогда не подмешиваются к `waypoints`:
   * установленная связь и найденное платформой место — утверждения разной
   * силы, и список, где они вперемешку, выдаёт второе за первое.
   */
  derivedStages?: DerivedStages | null;
  /** Обустройство тропы — факты из источника с датой проверки (lib/routes/trail-facilities). */
  trailFacilities?: TrailFacilities | null;
  operationalAlerts?: OperationalAlert[];
  /** Зонные алерты района (общие для ≥2 точек) — показываются один раз на маршрут */
  zoneAlerts?: string[];
  zoneHiddenCount?: number;
}

// Живой статус точек маршрута (закрытия, пропускной режим) — в отличие
// от hazards, это не свойство места, а «что происходит прямо сейчас»
interface OperationalAlert {
  placeId: string;
  placeName: string;
  hiddenAlertsCount?: number;
  isOpen: boolean;
  message: string | null;
  activeAlerts: string[];
  severity: number;
}

interface RouteReview {
  id: string;
  rating: number | null;
  comment: string | null;
  authorName: string;
  createdAt: string;
}

// ── Ссылка на страницу оператора первого предложения ─────────────────────────

/** Страница есть у открытой карточки с адресом (lib/operators/page-link); нет — ссылки нет. */
function OperatorProfileLink({ offers }: { offers: Offer[] }) {
  const first = offers[0];
  const href = first ? operatorPagePath({ slug: first.operator.slug, is_public: first.operator.isPublic }) : null;
  if (!href) return null;
  return (
    <Link href={href} className="flex items-center justify-between text-xs text-[var(--ocean)] hover:underline py-1">
      <span>Профиль оператора</span>
      <ExternalLink className="w-3 h-3" />
    </Link>
  );
}

// ── Карточка оффера ───────────────────────────────────────────────────────────

const toursCount = (n: number) => `${n} ${pluralRu(n, 'тур', 'тура', 'туров')}`;

/** Тур к одному месту пути — не тур «на маршрут»: заголовок говорит, что это. */
function offersHeading(offers: Offer[]): string {
  return `${toursCount(offers.length)} ${offers.some((o) => o.viaPlace) ? 'к местам маршрута' : 'на маршрут'}`;
}

function OfferCard({ offer, activityType, onBook }: {
  offer: Offer; activityType: string | null; onBook: () => void;
}) {
  // Цена тура — та, что на его карточке (§11): base_price. До 18.11 здесь
  // стояла effective_price вьюхи — COALESCE(price_old, base_price), то есть
  // зачёркнутая старая цена выдавалась за действующую.
  const price = offerShownPrice(offer);
  const nextDate = offer.nextDeparture
    ? new Date(offer.nextDeparture).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' })
    : null;
  const accentColor = ACTIVITY_COLORS[activityType ?? 'other'] ?? 'var(--accent)';
  const duration = offer.durationHours
    ? formatDuration(offer.durationHours, offer.durationType, offer.multiDayCount)
    : null;
  const isLowSlots = offer.lowAvailability === true;
  const cardImage = offer.tourImage || offer.operatorHeroImage;
  const seasonStr = formatSeasonDates(offer.seasonStart, offer.seasonEnd);
  // Фото сбоку — только на планшете, где карточка во всю ширину. С lg она стоит в
  // колонке 360px: в ряд там цена ломалась по одной цифре в строке.
  return (
    <div
      data-offer-card
      className="ds-card overflow-hidden hover:shadow-lg transition-all duration-200 cursor-pointer group flex flex-col md:max-lg:flex-row md:max-lg:gap-4"
      onClick={onBook}
    >
      {/* Фото — полная ширина на телефоне и в боковой колонке, сбоку на планшете */}
      <div className="relative w-full md:max-lg:w-40 flex-shrink-0 h-48 md:max-lg:h-auto overflow-hidden">
        {cardImage ? (
          <Image
            src={photoSrc(cardImage, 640)}
            alt={offer.tourName}
            fill
            className="object-contain group-hover:scale-110 transition-transform duration-300"
            sizes="(max-width: 767px) 100vw, (max-width: 1023px) 160px, 360px"
          />
        ) : (
          <div
            className="absolute inset-0 flex items-center justify-center"
            style={{ background: `color-mix(in srgb, ${accentColor} 12%, var(--bg-hover))` }}
          >
            {/* Значок — из единого словаря (синонимы маршрутов bear_watching/jeep — там же);
                createElement — чтобы линтер React Compiler не счёл поиск в словаре новым компонентом. */}
            {createElement(activityIcon(activityType ?? 'other'), { className: 'w-12 h-12 opacity-40', style: { color: accentColor } })}
          </div>
        )}
        {/* Badge типа / сложность */}
        <div className="absolute top-2 left-2 flex gap-1.5">
          {offer.durationType && (
            <span className="text-[11px] font-bold bg-[var(--bg-card)] text-[var(--text-secondary)] border border-[var(--border)] px-2 py-0.5 rounded">
              {offer.durationType === 'multi_day' ? `${offer.multiDayCount ?? ''}д` : '1д'}
            </span>
          )}
          {offer.difficulty && (
            <span
              className="text-[11px] font-bold px-2 py-0.5 rounded"
              style={{
                color: difficultyColor(offer.difficulty),
                background: `color-mix(in srgb, ${difficultyColor(offer.difficulty)} 20%, transparent)`,
                border: `1px solid color-mix(in srgb, ${difficultyColor(offer.difficulty)} 40%, transparent)`,
              }}
            >
              {difficultyLabel(offer.difficulty, true)}
            </span>
          )}
        </div>
      </div>

      {/* Контент */}
      <div className="flex-1 min-w-0 p-4 md:max-lg:p-0 md:max-lg:py-3 md:max-lg:pr-4 flex flex-col justify-between gap-3">
        {/* Оператор + рейтинг */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            {/* Имя — ссылка на страницу оператора (владелец 13.10); клик по
                ней не открывает форму заявки всей карточки. */}
            <span className="text-xs text-[var(--text-muted)]" onClick={e => e.stopPropagation()}>
              <OperatorNameLink name={offer.operator.name} slug={offer.operator.slug} isPublic={offer.operator.isPublic} />
            </span>
            {offer.operator.verified && <CheckCircle className="w-3.5 h-3.5 text-[var(--success)] flex-shrink-0" />}
          </div>
          {offer.operator.rating != null && offer.operator.rating > 0 && (
            <div className="flex items-center gap-0.5 flex-shrink-0">
              <Star className="w-3.5 h-3.5 fill-[var(--warning)] text-[var(--warning)]" />
              <span className="text-xs font-semibold text-[var(--text-primary)]">{offer.operator.rating.toFixed(1)}</span>
            </div>
          )}
        </div>

        {/* Название + описание */}
        <div>
          <p className="text-base font-bold text-[var(--text-primary)] leading-snug">
            {offer.tourName}
          </p>
          {offer.viaPlace && (
            <p className="text-xs text-[var(--text-secondary)] mt-1">
              К месту на этом маршруте: {offer.viaPlace}
            </p>
          )}
          {offer.shortDesc && (
            <p className="text-xs text-[var(--text-secondary)] mt-1 line-clamp-1">
              {offer.shortDesc}
            </p>
          )}
        </div>

        {/* Мета-информация в одну строку или сетку */}
        <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-secondary)]">
          {duration && (
            <span className="flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" style={{ color: accentColor }} />
              {duration}
            </span>
          )}
          {seasonStr && (
            <span className="flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5" style={{ color: accentColor }} />
              <span>{seasonStr}</span>
            </span>
          )}
        </div>

        {/* Включено в стоимость */}
        {offer.included.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {offer.included.slice(0, 3).map((item, i) => (
              <span key={i} className="text-[10px] bg-[var(--bg-hover)] text-[var(--text-secondary)] px-1.5 py-0.5 rounded">
                {String(item)}
              </span>
            ))}
            {offer.included.length > 3 && (
              <span className="text-[10px] text-[var(--text-muted)] self-center">
                +{offer.included.length - 3}
              </span>
            )}
          </div>
        )}

        {/* Цена + кнопка */}
        <div className="flex items-end justify-between gap-3 mt-auto pt-2 border-t border-[var(--border)]">
          <div className="min-w-0">
            {price != null && price > 0 ? (
              <div className="flex items-baseline gap-1.5">
                <span className="font-bold text-lg text-[var(--text-primary)] whitespace-nowrap">
                  {price.toLocaleString('ru-RU')} ₽
                </span>
                {offer.priceUnit && (
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {priceUnitLabel(offer.priceUnit)}
                  </span>
                )}
              </div>
            ) : (
              <span className="text-sm text-[var(--text-muted)] font-medium">По запросу</span>
            )}
            {offer.priceOld != null && price != null && offer.priceOld > price && (
              <p className="text-xs line-through text-[var(--text-muted)]">
                было {offer.priceOld.toLocaleString('ru-RU')} ₽
              </p>
            )}
            {nextDate && (offer.nextVedarSeats ? (
              // Дату открыл Ведар: ни числа мест, ни зелёной галочки «места
              // есть» — оператор этих мест не подтверждал.
              <p data-vedar-seats className="text-[11px] mt-1 font-medium text-[var(--text-muted)]">
                {nextDate} · {offer.nextVedarSeats.tag}
              </p>
            ) : (
              <p className={`text-[11px] mt-1 font-medium ${isLowSlots ? 'text-[var(--warning)]' : 'text-[var(--success)]'}`}>
                {isLowSlots
                  ? <AlertTriangle className="w-3 h-3 inline mr-0.5" />
                  : <CheckCircle className="w-3 h-3 inline mr-0.5" />
                }{isLowSlots ? 'мало мест · ' : ''}{nextDate}
              </p>
            ))}
            {offer.datesState === 'failed' && (
              <p className="text-[11px] mt-1 text-[var(--text-muted)]">даты не загрузились</p>
            )}
          </div>
          <button
            type="button"
            className="ds-btn ds-btn-primary px-4 py-2 text-sm font-semibold flex-shrink-0 whitespace-nowrap"
            onClick={e => { e.stopPropagation(); onBook(); }}
          >
            Отправить заявку
          </button>
        </div>
      </div>
    </div>
  );
}

export default function RouteDetailClient({ id, mapPackBaseUrl, summary = null, initialRoute = null, initialRelated = null, recordUpdatedAt = null, closure = null, children = null }: {
  id: string;
  /** Маршрут закрыт (lib/routes/closures, 21.11) — плашка под заголовком. */
  closure?: RouteClosure | null;
  /** Перекрёстная ссылка посадочной (SSR, внутри основного контента). */
  children?: ReactNode;
  /**
   * Последняя правка записи маршрута (kamchatka_routes.updated_at, ISO) —
   * видимая дата в первом HTML (аудит 20.11). null — даты нет, строки нет.
   */
  recordUpdatedAt?: string | null;
  mapPackBaseUrl: string | null;
  summary?: RouteSummary | null;
  /**
   * Карточка, собранная на сервере (lib/routes/route-detail, SEO 10.10):
   * поисковик и человек получают её в первом HTML. null — сервер собрать не
   * смог, карточка грузится из браузера, как раньше.
   */
  initialRoute?: RouteDetail | null;
  /**
   * «Похожие маршруты» с сервера (lib/routes/related, 13.10): соседи по
   * кольцу, ссылки в первом HTML. null — сервер не собрал, блок грузится из
   * браузера, как раньше; [] — похожих нет, и спрашивать незачем.
   */
  initialRelated?: RouteItem[] | null;
}) {
  // Ссылка «назад» — в тот список, откуда пришли (страница, фильтры), не в голый раздел.
  const backHref = useCatalogReturnHref('/routes');
  const router = useRouter();
  const [route, setRoute] = useState<RouteDetail | null>(initialRoute);
  const [loading, setLoading] = useState(!initialRoute);
  const [notFound, setNotFound] = useState(false);
  const [showLead, setShowLead] = useState(false);
  const [bookingOffer, setBookingOffer] = useState<Offer | null>(null);
  const [relatedRoutes, setRelatedRoutes] = useState<RouteItem[]>(initialRelated ?? []);
  const [galleryIdx, setGalleryIdx] = useState(0);
  const [showAllOffers, setShowAllOffers] = useState(false);
  // 'order' — порядок сервера (правило 1в); цену, дату и места включает турист.
  const [sortBy, setSortBy] = useState<RouteOfferSort>('order');
  const [calendarDate, setCalendarDate] = useState<string | null>(null);
  const [priceRange, setPriceRange] = useState<[number, number]>([0, 1000000]);
  const [filterDifficulty, setFilterDifficulty] = useState<string | null>(null);
  const [filterDurationType, setFilterDurationType] = useState<string | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [dlState, setDlState] = useState<'idle'|'loading'|'downloading'|'done'|'error'>('idle');
  const [dlProgress, setDlProgress] = useState<RouteMapProgress>({ done: 0, total: 0, unit: 'МБ' });
  /** Итог закачки словами: причина отказа, недокачанное или вес сохранённого. */
  const [dlNote, setDlNote] = useState<string | null>(null);
  const [savedTick, setSavedTick] = useState(0);
  /** Закачка кнопкой: пока она идёт, запись не перечитываем; missed — за это время карта легла сама. */
  const manualDl = useRef({ run: 0, busy: false, missed: false });
  const regionPacks = useMemo(() => builtRegionPacks(mapPackBaseUrl), [mapPackBaseUrl]);

  // Карта уже в телефоне (с этой кнопки или с полевого экрана — запись одна).
  // Запись — заявление закачки; на месте ли карта сейчас, говорит проба
  // Cache Storage (#2558, #2789): неполная или вычищенная — «Повторить».
  useEffect(() => {
    if (manualDl.current.busy) { manualDl.current.missed = true; return; }
    const { run } = manualDl.current;
    let rec: ReturnType<typeof parseSavedMap> = null;
    try {
      rec = parseSavedMap(localStorage.getItem(savedMapKey(id)));
    } catch { /* хранилище закрыто — значит, записи нет */ }
    if (!rec) return;
    const saved = rec;
    let alive = true;
    const show = (coverage: Awaited<ReturnType<typeof probeCoverage>> | null) => {
      if (!alive || manualDl.current.run !== run) return;
      const r = routeMapReadiness(saved, coverage);
      setDlState(r.state === 'redo' ? 'error' : 'done');
      setDlNote(r.note);
    };
    show(null);
    void probeCoverage(saved.sampleUrls).then(show, () => show(null)).then(async () => {
      // Проба записи говорит, на месте ли СКАЧАННОЕ. Отстаёт ли оно от того,
      // что карта запросит сегодня (сменилась версия слоя мест, добавилась
      // клетка), видно только со связью — по сегодняшнему плану (#2808,
      // lib/offline/map-freshness). Без связи строка выше остаётся как есть.
      const fresh = await checkRouteMapFreshness(id, regionPacks).catch(() => null);
      if (!alive || manualDl.current.run !== run || !fresh || fresh.state !== 'behind') return;
      setDlState('error');
      setDlNote(fresh.note);
    });
    return () => { alive = false; };
  }, [id, regionPacks, savedTick]);
  // Карта легла сама (#5022) — перечитать запись, не трогая идущую закачку.
  useEffect(() => {
    const bump = (e: Event) => { if ((e as CustomEvent).detail === id) setSavedTick((n) => n + 1); };
    window.addEventListener(SAVED_MAP_EVENT, bump);
    return () => window.removeEventListener(SAVED_MAP_EVENT, bump);
  }, [id]);

  /**
   * «Скачать для похода» — свои пакеты карты тем же правилом, что полевой
   * экран (lib/offline/route-map-save, 25.09). До этого кнопка слала
   * растровую закачку OSM, выключенную с 28.08, и не сохраняла ни разу, а без
   * service worker'а сразу рисовала «Готово к офлайн», не положив ни байта.
   */
  const downloadOfflineBundle = useCallback(async () => {
    if (dlState === 'downloading' || dlState === 'loading') return;
    manualDl.current = { run: manualDl.current.run + 1, busy: true, missed: false };
    try {
      setDlState('loading');
      setDlNote(null);
      const planned = await planRouteMap(id, regionPacks);
      if (!planned.ok) { setDlState('error'); setDlNote(planned.error); return; }
      setDlState('downloading');
      const saved = await saveRouteMap(id, planned.plan, setDlProgress);
      if (!saved.ok) { setDlState('error'); setDlNote(saved.error); return; }
      // Легло не всё — это не «готово»: запись есть, но кнопка зовёт повторить.
      if (saved.warning) { setDlState('error'); setDlNote(saved.warning); return; }
      setDlState('done');
      setDlNote(`Карта маршрута в телефоне: ${saved.rec.mb} МБ`);
    } finally {
      manualDl.current.busy = false;
      if (manualDl.current.missed) setSavedTick((n) => n + 1);
    }
  }, [id, dlState, regionPacks]);

  const CACHE_KEY = `route_cache_${id}`;
  const CACHE_TTL = 24 * 60 * 60 * 1000; // 24 часа

  // Запрос из браузера идёт и тогда, когда карточка пришла с сервера: он
  // засчитывает просмотр (серверный рендер его не считает — туда ходят и
  // поисковики) и кладёт свежую карточку в офлайн-кэш.
  useEffect(() => {
    fetch(`/api/routes/${id}`)
      .then(r => r.json())
      .then(j => {
        if (j.success) {
          const fresh = publicRouteDetail(j.data as RouteDetail);
          setRoute(fresh);
          try { localStorage.setItem(CACHE_KEY, JSON.stringify({ data: fresh, ts: Date.now() })); } catch { /* игнорируем */ }
        } else if (!initialRoute) {
          setNotFound(true);
        }
      })
      .catch(() => {
        // Карточка уже пришла с сервера — отказ обновления её не прячет.
        if (initialRoute) return;
        // Сеть недоступна — пробуем кеш
        try {
          const raw = localStorage.getItem(CACHE_KEY);
          if (raw) {
            const { data, ts } = JSON.parse(raw) as { data: RouteDetail; ts: number };
            if (Date.now() - ts < CACHE_TTL) { setRoute(publicRouteDetail(data)); setFromCache(true); return; }
          }
        } catch { /* игнорируем */ }
        setNotFound(true);
      })
      .finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (!route || initialRelated) return;
    fetch(`/api/routes?kind=route&activity_type=${route.activityType ?? ''}&limit=5&sort=recommended`)
      .then(r => r.json())
      .then(j => {
        if (j.success) setRelatedRoutes((j.data as RouteItem[]).filter(r => r.id !== id).slice(0, 4));
      })
      .catch(() => {});
  }, [route, id, initialRelated]);

  // Один запрос вердикта на страницу: его читают и блок наверху, и строка под
  // кнопкой навигации. Два fetch дали бы два источника правды об одном дне.
  const verdictData = useRouteVerdict(id);
  // Карточке — только правдивые ограничения этого маршрута (слово владельца
  // 12.12): без «статус не известен», без ленты края (lib/routes/route-card-status).
  const cardVerdict = useMemo(() => routeCardVerdict(verdictData), [verdictData]);
  const emergencyLine = useMemo(() => routeEmergencyLine(verdictData, cardVerdict), [verdictData, cardVerdict]);

  const handleStartNavigation = useCallback(() => {
    if (!route) return;
    try { localStorage.setItem('active_trail_route_id', route.id); } catch { /* ignore */ }
    funnelBeacon('tool_route_start', route.id);
    void autoSaveRouteMap(id, regionPacks); // само проверит, разрешено ли
    router.push('/planning?mode=trail');
  }, [route, router, id, regionPacks]);

  /**
   * Точки ПУТИ и места РЯДОМ — разные вещи, и с 874 это записано в данных.
   *
   * Связь рода `nearby` завела миграция 167 как «место в 15 км от центра
   * маршрута». Показывать её как этап пути значит врать человеку, который
   * собирается по этим этапам идти; рисовать по ней линию на карте — врать
   * ещё грубее. Неразмеченная связь (`unknown`) считается путевой: до
   * разметки платформа вела себя именно так, и менять поведение задним
   * числом — значит менять линейку, а не данные.
   */
  const pathWaypoints = useMemo(
    () => (route?.waypoints ?? []).filter(w => w.linkKind !== 'nearby'),
    [route],
  );
  const nearbyWaypoints = useMemo(
    () => (route?.waypoints ?? []).filter(w => w.linkKind === 'nearby'),
    [route],
  );

  /**
   * Вычисленные ориентиры на линии.
   *
   * Держатся отдельным списком от `pathWaypoints` намеренно: слить их значило
   * бы получить нумерацию, в которой установленная связь и догадка идут
   * подряд одним рядом.
   */
  const derivedOnLine = useMemo(
    () => route?.derivedStages?.onLine ?? [],
    [route],
  );

  // Данные карты — useMemo обязателен: LeafletMap пересоздаёт карту при смене
  // identity center/markers, а карточка ре-рендерится на каждый чих (галерея,
  // фильтры туров) — без мемоизации карта мигала и сбрасывала зум.
  // Хук стоит ДО ранних return (правила хуков), поэтому терпит route=null.
  const mapData = useMemo(() => {
    if (!route) {
      return {
        navWaypoints: [] as (RouteWaypoint & { lat: number; lng: number })[],
        trackCoords: null as [number, number][] | null,
        mapCenter: [53.02, 158.65] as [number, number],
        cardMapMarkers: [] as MapMarker[],
        approachCaption: null as string | null,
        hiddenCaption: null as string | null,
        lineMismatch: false,
      };
    }
    // Трек для карты: серверный GPS-трек, при его отсутствии — линия по
    // waypoints (≥2 точек). Одна координата треком НЕ считается: обещать
    // навигацию, по которой нельзя идти, опаснее, чем не обещать.
    // Только точки ПУТИ: ломаная по местам «рядом» нарисовала бы маршрут
    // через Музей лосося и Халактырский пляж — линию, по которой никто не
    // ходит, но которая на карте выглядит как тропа.
    const navWaypoints = pathWaypoints.filter(
      (w): w is RouteWaypoint & { lat: number; lng: number } => w.lat != null && w.lng != null,
    );
    const usingServerTrack = (route.track?.length ?? 0) >= 2;
    const trackCoords: [number, number][] | null =
      usingServerTrack
        ? route.track!
        : navWaypoints.length >= 2
          ? navWaypoints.map(w => [w.lat, w.lng] as [number, number])
          : null;
    // Карта карточки: трек-линия + стартовый пин + точки маршрута (кликабельные).
    const mapCenter: [number, number] = route.lat != null && route.lng != null
      ? [Number(route.lat), Number(route.lng)]
      : trackCoords?.[0] ?? [53.02, 158.65];
    // Род линии — по ЗАПИСАННОМУ источнику, а не по плотности точек:
    // серверный трек несёт свой источник из geometry.source (null = в данных
    // не записан, и это говорится словами), ломаная по waypoints — синтетика
    // по построению, у неё источник известен без API.
    const track = trackLine(
      trackCoords,
      usingServerTrack ? (route.geometrySource ?? null) : 'waypoints_synthetic',
    );
    // Подъезд, влитый в линию. Перепись 22.08: у 129 маршрутов из 290 линия
    // доходит до места, но начинается за десятки километров — в неё записана
    // дорога заброски. Врёт при этом не линия, а её ПОДАЧА: длина по всей
    // ломаной выдаётся за пеший маршрут. Пока число не расшито на «подъезд +
    // путь», честный минимум — сказать это словами рядом с картой.
    // Только для серверного трека: у наброска по точкам подъезда не бывает.
    const ownership = usingServerTrack && trackCoords
      ? lineOwnership({
          routePoint: route.lat != null && route.lng != null
            ? { lat: Number(route.lat), lng: Number(route.lng) } : null,
          coords: trackCoords.map(([lat, lng]) => [lng, lat]),
        })
      : null;
    const approachCaption = ownership?.verdict === 'own_with_approach'
      ? approachCaptionText(ownership.tailKm, route.distanceNote)
      : null;
    /**
     * Линия есть, но она не сходится с местом — не рисуем (решение
     * владельца 22.08, пункт 2: «спрятать»).
     *
     * Судья ставит `unclear`, когда линия подходит к своей точке на
     * расстояние между порогами: не настолько близко, чтобы считать её
     * своей, и не настолько далеко, чтобы назвать чужой. Таких линий 19.
     * Нарисованная, такая линия обещает ведение ровно так же уверенно, как
     * проверенная, — и решение «идти по ней» человек примет, глядя на
     * карту, а не на наши пороги. Пока не разобрались глазами, честнее
     * показать место без линии и сказать словами, что путь не подтверждён.
     *
     * Данные не трогаются: линия остаётся в записи и вернётся на карту
     * сама, как только сойдётся с местом.
     */
    const lineHidden = ownership?.verdict === 'unclear';
    // Линия проходит мимо места: её высоты словами маршруту не приписываем.
    const lineMismatch = ownership?.verdict === 'foreign' || (lineHidden && ownership?.nearestKm != null);
    const hiddenCaption = lineHidden && ownership?.nearestKm !== null && ownership !== null
      ? `Линия записана, но проходит в ${kmWords(ownership.nearestKm!)} от самого места — ` +
        'мы не показываем её, пока не проверим на земле. Ориентируйтесь по точкам маршрута.'
      : null;
    const cardMapMarkers: MapMarker[] = [
      {
        coords: mapCenter,
        title: route.title,
        description: locationTypeLabel(route.locationType, 'Маршрут'),
        color: 'red',
        type: MarkerType.TOUR,
        category: route.locationType ?? 'other',
        // Линия рисуется по своему происхождению (lib/map/line-standard).
        // Сплошная в четыре пикселя — обещание тропы, а у полутора сотен
        // маршрутов geometry построена миграцией 168 прямыми между точками:
        // такая линия проходит через каньон и реку и выглядела здесь ровно
        // так же уверенно, как снятый GPS-трек.
        ...(track && !lineHidden
          ? { geometry: { type: 'polyline' as const, coordinates: trackCoords as [number, number][], ...track.style } }
          : {}),
      },
      ...navWaypoints.map(w => ({
        coords: [w.lat, w.lng] as [number, number],
        title: w.placeName,
        href: `/places/${w.placeSlug ?? w.placeId}`,
        color: 'blue',
        type: MarkerType.POI,
        category: w.locationType ?? 'other',
      })),
    ];
    return { navWaypoints, trackCoords, mapCenter, cardMapMarkers, track, approachCaption, hiddenCaption, lineMismatch };
  }, [route, pathWaypoints]);

  // Пока грузится полная карточка — то, что сервер уже знает (Н1 аудита SEO).
  if (loading && summary) {
    return (
      <>
        <Header overPhoto={false} flat />
        <RouteServerSummary summary={summary} />
      </>
    );
  }

  if (loading) {
    return (
      <>
        <Header overPhoto={false} flat />
        <div className="ds-page pt-20 pb-10 space-y-3">
          <div className="ds-skeleton rounded h-56 w-full" />
          <div className="ds-skeleton rounded h-6 w-2/3" />
          <div className="ds-skeleton rounded h-4 w-1/2" />
        </div>
      </>
    );
  }

  // Полная карточка не пришла (нет сети, /api/ недоступен), а сервер маршрут
  // нашёл — показываем найденное, а не «не найден».
  if ((notFound || !route) && summary) {
    return (
      <>
        <Header overPhoto={false} flat />
        <RouteServerSummary summary={summary} note="Подробности маршрута не загрузились. Проверьте связь и обновите страницу." />
      </>
    );
  }

  if (notFound || !route) {
    return (
      <>
        <Header overPhoto={false} flat />
        <div className="ds-page pt-32 text-center space-y-4">
          <p className="text-[var(--text-secondary)]">Маршрут не найден</p>
          <Link href={backHref} className="ds-btn ds-btn-secondary">Назад к каталогу</Link>
        </div>
      </>
    );
  }

  const hasGeo = route.lat != null && route.lng != null;
  // Профиль для графика — только надёжный и с конечными числами: форма
  // ответа проверяется защитно, ответ мог прийти из старого кэша карточки.
  const reliefPointsAll = route.relief?.reliable === true && Array.isArray(route.relief.points)
    ? route.relief.points.filter(p => Number.isFinite(p?.dM) && Number.isFinite(p?.zM))
    : null;
  const reliefPoints = reliefPointsAll && reliefPointsAll.length >= 2 ? reliefPointsAll : null;
  const { navWaypoints, trackCoords, mapCenter, cardMapMarkers, track } = mapData;
  const hasTrack = trackCoords != null;
  // Линии нет — это ответ сервера. Поля track нет вовсе (карточка из старого
  // кэша) — не знаем, и тогда об отсутствии линии не говорим (§4.0).
  const lineMissing = !hasTrack && route.track !== undefined;
  const locLabel = locationTypeLabel(route.locationType, 'Маршрут');
  const actLabel = ACTIVITY_TYPE_LABELS[route.activityType ?? 'other'] ?? 'Активный отдых';

  // Фильтрация и сортировка туров
  const allOffers = route.offers ?? [];
  const filteredOffers = sortRouteOffers(allOffers
    .filter(o => {
      const price = offerShownPrice(o) ?? 0;
      if (price < priceRange[0] || price > priceRange[1]) return false;
      if (filterDifficulty && o.difficulty !== filterDifficulty) return false;
      if (filterDurationType && o.durationType !== filterDurationType) return false;
      return true;
    }), sortBy);

  const offers = filteredOffers;
  const maxPrice = allOffers.length > 0
    ? Math.max(...allOffers.map(o => offerShownPrice(o) ?? 0).filter(p => p > 0))
    : 500000;
  // Hero: реальные фото → реальное фото из хранилища (wikimedia) → честный
  // градиент по типу места. AI-картинки чужих пейзажей больше не показываем.
  const ownPhotos = [...new Set(route.photos ?? [])];
  // Своих кадров нет — кадры точек пути (§10: «без своего — фото точки»).
  const wpPhotos = ownPhotos.length === 0 && !route.hasRealImage ? route.waypointPhotos ?? null : null;
  // Нет и кадров точек — снимки туров по этому пути (21.11).
  const tourShots = ownPhotos.length === 0 && !route.hasRealImage && !wpPhotos?.urls.length
    ? (route.tourPhotos ?? []).filter((t) => t.url && t.credit?.name)
    : [];
  const photos = wpPhotos ? wpPhotos.urls : tourShots.length > 0 ? tourShots.map((t) => t.url) : ownPhotos;
  const storedImageUrl = `/api/images/route/${route.id}`;
  const heroImage = photos[galleryIdx] ?? photos[0] ?? (route.hasRealImage ? storedImageUrl : null);

  // Цена на карточке МАРШРУТА — только от реальных туров операторов (§10:
  // маршрут — инструкция, тур — коммерция). payload.price_from — цена из
  // наскрапленной статьи-источника, показывать её как цену маршрута нельзя
  // («Рыболовная база» показывала «от 18 000 ₽» без единого оффера —
  // скрин владельца 2026-07-18).
  const minPrice = allOffers.length > 0
    ? Math.min(...allOffers.map(o => offerShownPrice(o) ?? 0).filter(p => p > 0))
    : 0;
  const uniqueOperators = new Set(allOffers.map(o => o.operator.id)).size;
  // Факты сеткой 2×2 — только записанное (lib/routes/route-facts-grid).
  const factCells = routeFactCells({
    distanceKm: route.distanceKm,
    distanceNote: route.distanceNote,
    durationText: route.durationDays != null
      ? formatDuration(0, 'multi_day', route.durationDays)
      : route.durationHours != null && route.durationHours > 0 ? formatDuration(route.durationHours) : null,
    difficulty: route.difficulty,
    elevationGainM: route.elevationGainM,
    season: route.season,
  });
  // Место, к которому ведёт маршрут, — первая проверенная точка ПУТИ
  // (linkKind === 'waypoint') со slug (§4.1, 19.12: неразмеченные unknown
  // и «рядом» не должны выдавать чужое место за цель маршрута).
  const primaryPlaceWp = pathWaypoints.find((w) => w.linkKind === 'waypoint' && w.placeSlug);
  const primaryPlace = primaryPlaceWp?.placeSlug
    ? { slug: primaryPlaceWp.placeSlug, name: primaryPlaceWp.placeName }
    : null;
  // Точка для расчёта солнца: координата маршрута, без неё — первая точка пути.
  const daylightAt = [route, ...pathWaypoints].find((p) => p.lat != null && p.lng != null) ?? null;
  const placeAlerts = routePlaceAlerts(route.operationalAlerts ?? []);
  const descParagraphs = route.description?.split('\n').filter(p => p.trim()) ?? [];
  const factLead = descParagraphs.length === 0 ? routeFactLead({
    title: route.title,
    cells: factCells,
    // При длине из паспорта (distanceNote) подъезд в число не входит.
    lengthWithApproach: mapData.approachCaption != null && !route.distanceNote?.trim(),
    relief: reliefPoints && !mapData.lineMismatch
      ? { minM: route.relief?.minM ?? null, maxM: route.relief?.maxM ?? null, byModel: Boolean(route.relief?.elevationSource) }
      : null,
    parkName: route.parkName,
    waypoints: pathWaypoints,
  }) : null;

  return (
    <>
      <Header overPhoto={false} flat />

      {/* Шапка фиксирована: место под неё занимает распорка (как у карточки тура). */}
      <div aria-hidden style={{ height: FLAT_HEADER_SPACER }} />

      {/* Ориентир <main> карточки маршрута. display: contents — коробки нет. */}
      <main id="route-main" className="contents">

      {/* ── ЗАГОЛОВОК: крошки и H1 (макет Эскиза v2, слово владельца 12.12) ── */}
      <div className="bg-[var(--bg-card)] border-b border-[var(--border)]" data-testid="route-top">
        <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 pb-3.5">
          <nav aria-label="Хлебные крошки" className="flex flex-wrap items-center gap-x-1.5 text-[13px] text-[var(--text-secondary)]">
            {/* Ссылка «назад» — в тот список, откуда пришли (страница, фильтры). */}
            <Link href={backHref} className={CRUMB}>Маршруты</Link>
            <span aria-hidden="true">›</span>
            <Link
              href={route.activityType ? `/routes?activity_type=${encodeURIComponent(route.activityType)}` : '/routes'}
              className={CRUMB}
            >
              {actLabel}
            </Link>
            {fromCache && (
              <span className="ml-1 text-xs text-[var(--text-muted)] border border-[var(--border)] rounded px-1.5 py-0.5">
                из кеша
              </span>
            )}
          </nav>
          <h1 className="text-2xl font-bold leading-tight tracking-[-0.3px] text-[var(--text-primary)] max-w-4xl">
            {/* Типизированный H1 из полей записи (Сыщик 21.11): голое имя
                совпадало с H1 места-тёзки. */}
            {routeHeading(route)}
          </h1>
        </div>
      </div>

      {/* ── ФОТО: компактное, ~140 px, без пустой дыры ──────────────────────
          Нет своего кадра — контейнера нет вовсе (ни градиента-заглушки, ни
          серой полосы): макет v2, слово владельца 12.12. */}
      {heroImage && (
        <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 pt-3">
          <div className="relative w-full overflow-hidden rounded-xl bg-[var(--bg-hover)]" data-testid="route-hero" style={{ height: 140 }}>
            {/* Герой — LCP: без ленивой загрузки (priority). alt — название места:
                у кадра точки — сама точка, у кадра тура — точка, к которой он идёт. */}
            <HeroPhoto
              src={heroImage}
              alt={heroAlt(route.title, photos.indexOf(heroImage), wpPhotos, tourShots)}
              objectPosition="50% 50%"
              fitDesktop="cover"
            />
            {photos.length > 1 && (
              <div className="absolute bottom-1 right-1 z-[2] flex items-center rounded-lg bg-[var(--bg-card)] border border-[var(--border)]">
                <button type="button" aria-label="Предыдущее фото" onClick={() => setGalleryIdx(i => Math.max(0, i - 1))}
                  className="w-11 h-11 flex items-center justify-center text-[var(--text-primary)]">
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-[var(--text-secondary)] text-xs tabular-nums">{galleryIdx + 1}/{photos.length}</span>
                <button type="button" aria-label="Следующее фото" onClick={() => setGalleryIdx(i => Math.min(photos.length - 1, i + 1))}
                  className="w-11 h-11 flex items-center justify-center text-[var(--text-primary)]">
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Кадр взят у места на пути — подпись говорит чей и откуда, под ТЕМ
          кадром, что на экране (04.10, владелец: «если фото Ильи — то и
          подпись его, если моя — владелец платформы»). */}
      {wpPhotos && heroImage && (() => {
        const i = Math.max(0, photos.indexOf(heroImage));
        const place = wpPhotos.placeNames[i];
        const author = wpPhotos.authors[i];
        const credit = wpPhotos.credits?.[i] ?? null;
        return (
          <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 pt-1.5 text-right text-[11px] text-[var(--text-muted)]" data-testid="route-photo-credit">
            {place ? `Фото места «${place}»` : 'Фото места на маршруте'}
            {credit ? <>: <PhotoCreditLink credit={credit} /></> : author ? `: ${author}` : ''}
          </div>
        );
      })()}
      {/* Кадр взят у тура по этому пути (21.11): чей тур и чей снимок — под
          тем кадром, что на экране; имя ведёт на страницу партнёра или на
          фотоленту автора. */}
      {!wpPhotos && tourShots.length > 0 && heroImage && (() => {
        const shot = tourShots[Math.max(0, photos.indexOf(heroImage))] ?? tourShots[0];
        return (
          <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 pt-1.5 text-right text-[11px] text-[var(--text-muted)]" data-testid="route-photo-credit">
            {`Снимок с тура «${shot.tourTitle}»${shot.placeName ? ` к месту «${shot.placeName}»` : ''} · Фото: `}
            <PhotoCreditLink credit={shot.credit} />
          </div>
        );
      })()}

      {closure && (
        <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 pt-3">
          <ClosureNotice closure={closure} />
        </div>
      )}

      {/* ── ФАКТЫ: сетка 2×2 (макет Эскиза v2, слово владельца 12.12) ───────
          Только записанное: пустой ячейки и «не указано» нет. «Лёгкий»,
          опровергнутый километрами записи, не показывается
          (lib/routes/difficulty-scale, contradictedEasy). Размера группы нет. */}
      {factCells.length > 0 && (
        <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 pt-3">
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--border)] tabular-nums" data-testid="route-facts">
            {factCells.map((c) => (
              <div key={c.key} className={`bg-[var(--bg-card)] px-3.5 py-2.5 min-h-[56px]${c.wide ? ' col-span-2' : ''}`} data-fact={c.key}>
                <dt className="text-xs text-[var(--text-secondary)]">{c.label}</dt>
                <dd
                  className="text-[15px] font-semibold text-[var(--text-primary)] leading-snug"
                  style={c.difficultyCode ? { color: difficultyColor(c.difficultyCode) } : undefined}
                >
                  {c.value}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {/* Цена по турам — не внутри сетки фактов: у маршрута могут быть туры,
          но ни одного записанного факта, и строка пропадала (Bugbot к #4321). */}
      {allOffers.length > 0 && Number.isFinite(minPrice) && minPrice > 0 && (
        <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 pt-2">
          <p className="text-sm text-[var(--text-secondary)]" data-testid="route-tours-price">
            {allOffers.some((o) => o.viaPlace) ? 'Туры к местам маршрута' : 'Туры по маршруту'}: <span className="font-semibold text-[var(--text-primary)]">от {minPrice.toLocaleString('ru-RU')} ₽</span>
            {` · ${toursCount(allOffers.length)}`}
            {uniqueOperators > 1 ? ` · ${uniqueOperators} ${pluralRu(uniqueOperators, 'оператор', 'оператора', 'операторов')}` : ''}
          </p>
        </div>
      )}

      {/* ── МЕСТО МАРШРУТА: явная ссылка в первом HTML ───────────────────────
          Маршрут ведёт к месту — карточка места на /places/{slug}. Обычный
          <a>, а не только клик по карте: ссылка есть в SSR-разметке. */}
      {primaryPlace && (
        <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 pt-3">
          <a
            href={`/places/${primaryPlace.slug}`}
            data-testid="route-place-link"
            className="flex items-center justify-between gap-3 min-h-[48px] rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-3.5 py-2 hover:border-[var(--ocean)] transition-colors"
          >
            <span className="min-w-0">
              <span className="block text-xs text-[var(--text-secondary)]">Место на маршруте</span>
              <span className="block text-[15px] font-semibold text-[var(--ocean)] truncate">{primaryPlace.name}</span>
            </span>
            <ChevronRight className="w-4 h-4 text-[var(--text-muted)] flex-shrink-0" aria-hidden="true" />
          </a>
        </div>
      )}

      {/* ── ВЕРДИКТ НА СЕГОДНЯ ───────────────────────────────────────────────
          Стоит выше всех подробностей: человек приходит сюда с одним
          вопросом, и ответ на него не должен лежать под пятью секциями.
          Блок не исчезает при отказе сети — молчание читалось бы как
          «всё спокойно». */}
      {/* ── ПАСПОРТ РЕЕСТРА, К КАРТОЧКЕ НЕ ПРИВЯЗАННЫЙ (#3568, слово владельца
          20.11 «2 дописать»): тот ли это маршрут, по карточке не понять, и
          паспортную длину мы на неё не переносим. Строка стоит у фактов, где
          человек сравнивает длину, а не внизу у ссылок. */}
      {(route.registryPassports?.length ?? 0) > 0 && (
        <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 pt-4">
          <RegistryPassportNote refs={route.registryPassports ?? []} />
        </div>
      )}

      {/* Только настоящее ограничение этого маршрута; «Идти» и «не знаем» —
          без блока (lib/routes/route-card-status, слово владельца 12.12). */}
      {cardVerdict && (
        <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 pt-3">
          <RouteVerdict routeId={route.id} data={cardVerdict} cardWording />
        </div>
      )}

      {/* Экстренное предупреждение МЧС для района — одной строкой (слово владельца
          02.01.2027). Остальная краевая лента на карточку не выходит. */}
      {emergencyLine && (
        <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 pt-3">
          <RouteEmergencyLine line={emergencyLine} />
        </div>
      )}

      {/* Светлое время и «начните до…» (#5036): считает устройство, без сети. */}
      {daylightAt && (
        <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 pt-3">
          <RouteDaylightNote lat={daylightAt.lat} lng={daylightAt.lng} hours={route.durationDays != null && route.durationDays > 1 ? null : roundTripHours(route)} />
        </div>
      )}

      {/* Наблюдения туристов у маршрута за две недели (#5040): что видели на
          тропе — рядом с вердиктом и светлым временем, до подробностей. */}
      {route.id && (
        <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 pt-3">
          <RouteObservations routeId={route.id} />
        </div>
      )}

      {/* ── ОГРАНИЧЕНИЯ МЕСТ ЭТОГО МАРШРУТА ───────────────────────────────────
          Только собственные закрытия и сообщения точек пути. Общие для района
          строки («В районе маршрута») убраны: владелец 12.12 — без глобальной
          ленты ограничений края на карточке. */}
      {placeAlerts.length > 0 && (
        <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 pt-3">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-3.5 py-3 space-y-2" data-testid="route-place-alerts">
            {placeAlerts.map(alert => (
              <div key={alert.placeId} className="flex items-start gap-2.5">
                <AlertTriangle className={`w-4 h-4 mt-0.5 shrink-0 ${alert.severity >= 2 || !alert.isOpen ? 'text-[var(--danger)]' : 'text-[var(--warning)]'}`} />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[var(--text-primary)]">
                    {alert.placeName}
                    {!alert.isOpen && <span className="text-[var(--danger)]"> — закрыто</span>}
                  </p>
                  {alert.message && (
                    <p className="text-xs text-[var(--text-secondary)]">{alert.message}</p>
                  )}
                  {!alert.message && alert.activeAlerts.length > 0 && (
                    <p className="text-xs text-[var(--text-secondary)]">
                      {alert.activeAlerts.join(' · ')}
                      {(alert.hiddenAlertsCount ?? 0) > 0 && (
                        <span className="text-[var(--text-muted)]"> · и ещё {alert.hiddenAlertsCount}</span>
                      )}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── ОПАСНОСТИ ────────────────────────────────────────────────────────── */}
      {((route.hazards?.length ?? 0) > 0 || route.mchsRequired) && (
        <div className="border-b border-[var(--border)] bg-[var(--bg-card)]">
          <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 py-3">
            <HazardBadgeStrip hazards={route.hazards ?? []} mchsRequired={route.mchsRequired} />
          </div>
        </div>
      )}

      {/* ── ОСНОВНОЙ КОНТЕНТ ─────────────────────────────────────────────────── */}
      {/* [overflow-wrap:anywhere] наследуется всем содержимым: длинный голый
          адрес не распирает колонку шире экрана (Вачкажец, 13.12). Колонки
          сетки — minmax(0, …): без этого одна непереносимая строка растягивает
          дорожку до своей ширины. */}
      <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 pt-8 pb-24 min-w-0 [overflow-wrap:anywhere]">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-8 items-start">

          {/* ── Левая колонка ───────────────────────────────────────────────── */}
          <div className="min-w-0 space-y-8 lg:[&_p]:max-w-[80ch]">

            {/* Описания нет — колонку открывают факты маршрута (lib/routes/fact-lead). */}
            {factLead && (
              <p className="text-[15px] leading-relaxed text-[var(--text-primary)]" data-route-fact-lead>{factLead}</p>
            )}

            {/* Высотный профиль и покрытие — только реальные данные из трека;
                где null — блок честно не показывается. График — с 03.10
                (ReliefChart), только для профиля с реальными высотами. */}
            {(route.elevationGainM != null || (route.surfaceTypes?.length ?? 0) > 0 || reliefPoints) && (
              <section className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-4">
                {reliefPoints && (
                  <div className="mb-3">
                    <ReliefChart
                      points={reliefPoints}
                      minM={route.relief?.minM ?? null}
                      maxM={route.relief?.maxM ?? null}
                      source={route.relief?.elevationSource ?? null}
                      note={reliefPassportNote(route.distanceNote)}
                    />
                  </div>
                )}
                {shownElevationGainM(route.elevationGainM) != null && route.elevationLossM != null && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-1">
                    <div>
                      <p className="text-[11px] text-[var(--text-muted)]">Набор</p>
                      <p className="text-sm font-semibold text-[var(--text-primary)]">+{shownElevationGainM(route.elevationGainM)} м</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[var(--text-muted)]">Сброс</p>
                      <p className="text-sm font-semibold text-[var(--text-primary)]">−{route.elevationLossM} м</p>
                    </div>
                    {route.elevationMinM != null && (
                      <div>
                        <p className="text-[11px] text-[var(--text-muted)]">Мин. высота</p>
                        <p className="text-sm font-semibold text-[var(--text-primary)]">{route.elevationMinM} м</p>
                      </div>
                    )}
                    {route.elevationMaxM != null && (
                      <div>
                        <p className="text-[11px] text-[var(--text-muted)]">Макс. высота</p>
                        <p className="text-sm font-semibold text-[var(--text-primary)]">{route.elevationMaxM} м</p>
                      </div>
                    )}
                  </div>
                )}
                {(route.surfaceTypes?.length ?? 0) > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {route.surfaceTypes!.map(s => (
                      <span key={s} className="ds-badge text-[var(--text-secondary)] border border-[var(--border)]">
                        {SURFACE_LABELS[s] ?? s}
                      </span>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* Описание: выжимка сразу, остаток из паспорта — под <details>;
                голый длинный адрес — короткой подписью (13.12, Эскиз). */}
            {descParagraphs.length > 0 && (
              <RouteDescription
                paragraphs={descParagraphs}
                fromPassport={Boolean(route.officialPassportUrl || route.pdfUrl)}
              />
            )}
            {descParagraphs.length === 0 && route.goalPlace && <RouteGoalPlace place={route.goalPlace} />}

            {/*
              Точки маршрута.
              
              Показываются только те связи, что описывают ПУТЬ. Связи рода
              «рядом» (миграция 874) уехали в отдельный блок ниже: до этого
              карточка «Скал Три Брата» перечисляла краевой музей, Вулканариум
              и батарею Максутова как этапы маршрута, а поход к Авачинскому —
              Музей лосося и Халактырский пляж. Связи заводила миграция 167
              как «места в 15 км от центра», и читать их как шаги пути значит
              врать человеку, который собирается по ним идти.
            */}
            {pathWaypoints.length > 0 && (
              <section id="route-points" className="scroll-mt-24">
                <h2 className="text-lg font-playfair font-bold text-[var(--text-primary)] mb-3">
                  Точки маршрута
                </h2>
                <ol className="space-y-3">
                  {pathWaypoints.map((wp, i) => (
                    <li key={wp.placeId ?? i} className="flex items-start gap-3">
                      <span className="w-6 h-6 rounded-full bg-[var(--accent)]/15 text-[var(--accent)] text-xs font-bold flex items-center justify-center flex-shrink-0 mt-0.5">
                        {i + 1}
                      </span>
                      <Link href={`/places/${wp.placeSlug ?? wp.placeId}`} className="flex-1 min-w-0 group">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <WaypointTypeCaption type={wp.locationType} name={wp.placeName} />
                            <p className="text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--ocean)] transition-colors leading-tight truncate">
                              {wp.placeName}
                            </p>
                            {wp.altitudeM && (
                              <p className="text-xs text-[var(--text-muted)]">{wp.altitudeM.toLocaleString('ru-RU')} м</p>
                            )}
                            {wp.notes && (
                              <p className="text-xs text-[var(--text-secondary)] mt-0.5 line-clamp-2">{wp.notes}</p>
                            )}
                          </div>
                          <ChevronRight className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--ocean)] flex-shrink-0 mt-1 transition-colors" />
                        </div>
                      </Link>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {/*
              Рядом с маршрутом — не этапы пути, а контекст. Отдельный блок,
              другая подпись, без нумерации: порядок здесь ничего не значит.
            */}
            {nearbyWaypoints.length > 0 && (
              <section>
                {/* Слово берётся из общего словаря рода связи: то же самое
                    было написано здесь вторым экземпляром, и разойтись им
                    ничего не мешало (§4.1 — род связи называется одинаково
                    везде). */}
                <h2 className="text-lg font-playfair font-bold text-[var(--text-primary)] mb-1">
                  {linkKindLabel('nearby')}
                </h2>
                <p className="text-xs text-[var(--text-muted)] mb-3">
                  Эти места находятся поблизости, но маршрут через них не проходит
                </p>
                <ul className="flex flex-wrap gap-2">
                  {nearbyWaypoints.map((wp, i) => (
                    <li key={wp.placeId ?? i}>
                      <Link
                        href={`/places/${wp.placeSlug ?? wp.placeId}`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-hover)] border border-[var(--border)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--ocean)] transition-colors"
                      >
                        {wp.placeName}
                        <ChevronRight className="w-3 h-3" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/*
              Ориентиры вдоль линии (Ф3 плана).

              Блок появляется только там, где путь НЕ описан связями: у
              маршрута есть линия и меньше двух путевых точек. Раньше на таком
              месте была пустота, и человек уходил ни с чем, хотя линия есть и
              места вдоль неё есть тоже.

              Три вещи блок обязан сказать вслух, иначе он опаснее пустоты:
              откуда точка взялась, чем меряли, и что она НЕ подтверждает
              маршрут. Список без этих слов через неделю прочитается как
              «этапы», а по этапам идут.
            */}
            {derivedOnLine.length > 0 && (
              <section>
                <h2 className="text-lg font-playfair font-bold text-[var(--text-primary)] mb-1">
                  Ориентиры вдоль линии
                </h2>
                <p className="text-xs text-[var(--text-muted)] mb-3">
                  Путь этого маршрута не описан точками. Эти места платформа нашла сама —
                  они лежат ближе {Math.round((route.derivedStages?.onLineKm ?? 0.2) * 1000)} м
                  от линии. Это ориентиры, а не подтверждённые этапы: маршрут они не поверяют.
                </p>
                {route.derivedStages?.sweeping && (
                  <p className="text-xs text-[var(--warning)] mb-3">
                    Линия идёт через большую территорию и задевает много мест — список
                    показывает всё найденное, а не отобранный путь.
                  </p>
                )}
                <ul className="space-y-2">
                  {derivedOnLine.map((st) => (
                    <li key={st.placeId}>
                      <Link href={`/places/${st.slug ?? st.placeId}`} className="flex items-start gap-3 group">
                        <span className="w-6 h-6 rounded-full border border-dashed border-[var(--text-muted)] text-[var(--text-muted)] text-xs font-bold flex items-center justify-center flex-shrink-0 mt-0.5">
                          {st.position + 1}
                        </span>
                        <span className="flex-1 min-w-0">
                          <WaypointTypeCaption type={st.locationType} name={st.name} />
                          <span className="text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--ocean)] transition-colors leading-tight block truncate">
                            {st.name}
                          </span>
                          <span className="text-xs text-[var(--text-muted)] block">{st.why}</span>
                        </span>
                        <ChevronRight className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--ocean)] flex-shrink-0 mt-1 transition-colors" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Описание снято до переписи по источникам (1261) — сказано словами,
                после фактов маршрута. */}
            <RouteDescriptionNotice
              withdrawn={route.descriptionWithdrawn === true}
              hasDescription={descParagraphs.length > 0}
            />

            {/* Предупреждение */}
            {(route.dangerLevel === 'high' || route.dangerLevel === 'extreme') && (
              <div className="flex items-start gap-3 p-4 rounded-lg bg-[var(--warning)]/10 border border-[var(--warning)]/25">
                <AlertTriangle className="w-4 h-4 text-[var(--warning)] flex-shrink-0 mt-0.5" />
                <p className="text-sm text-[var(--warning)]">
                  Маршрут повышенной сложности. Требует физической подготовки и опытного гида.
                </p>
              </div>
            )}

            {/* Фильтры и сортировка туров */}
            {allOffers.length > 1 && (
              <section className="space-y-3">
                {/* Порядок туров: по умолчанию правило 1в с подписью; цену, дату
                    и места включает сам турист (слово владельца 29.10). */}
                <RouteOfferSortBar sortBy={sortBy} onChange={setSortBy} />

                <div className="flex gap-2 flex-wrap">
                  {/* Сложность */}
                  {['easy', 'medium', 'hard'].some(d => allOffers.some(o => o.difficulty === d)) && (
                    <div>
                      <p className="text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                        Сложность
                      </p>
                      <div className="flex gap-1.5">
                        {(['easy', 'medium', 'hard'] as const).map(diff => {
                          const hasOption = allOffers.some(o => o.difficulty === diff);
                          if (!hasOption) return null;
                          return (
                            <button
                              key={diff}
                              onClick={() => setFilterDifficulty(filterDifficulty === diff ? null : diff)}
                              className={`px-2.5 py-1 text-xs font-semibold rounded transition-all ${
                                filterDifficulty === diff
                                  ? `text-[var(--bg-primary)]`
                                  : 'bg-[var(--bg-hover)] text-[var(--text-primary)] hover:bg-[var(--border)]'
                              }`}
                              style={{
                                background:
                                  filterDifficulty === diff
                                    ? difficultyColor(diff)
                                    : undefined,
                              }}
                            >
                              {difficultyLabel(diff, true)}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Тип тура */}
                  {['day', 'multi_day'].some(dt => allOffers.some(o => o.durationType === dt)) && (
                    <div>
                      <p className="text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                        Тип
                      </p>
                      <div className="flex gap-1.5">
                        {(['day', 'multi_day'] as const).map(dt => {
                          const hasOption = allOffers.some(o => o.durationType === dt);
                          if (!hasOption) return null;
                          return (
                            <button
                              key={dt}
                              onClick={() => setFilterDurationType(filterDurationType === dt ? null : dt)}
                              className={`px-2.5 py-1 text-xs font-semibold rounded transition-all ${
                                filterDurationType === dt
                                  ? 'bg-[var(--accent)] text-[var(--bg-primary)]'
                                  : 'bg-[var(--bg-hover)] text-[var(--text-primary)] hover:bg-[var(--border)]'
                              }`}
                            >
                              {dt === 'day' ? 'Один день' : 'Многодневный'}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Слайдер цены */}
                <div>
                  <p className="text-[11px] font-semibold text-[var(--text-muted)] mb-2">
                    Цена: {priceRange[0].toLocaleString('ru-RU')} — {priceRange[1].toLocaleString('ru-RU')} ₽
                  </p>
                  <input
                    type="range"
                    min={minPrice}
                    max={maxPrice}
                    value={priceRange[1]}
                    onChange={e => setPriceRange([priceRange[0], Math.max(priceRange[0], Number(e.target.value))])}
                    className="w-full accent-[var(--accent)]"
                  />
                </div>

                {filteredOffers.length === 0 && allOffers.length > 0 && (
                  <p className="text-sm text-[var(--text-muted)] text-center py-4">
                    Туры по вашим фильтрам не найдены
                  </p>
                )}
              </section>
            )}

            {/* Офферы — mobile */}
            {offers.length > 0 && (
              <section className="lg:hidden">
                <h2 className="text-base font-semibold text-[var(--text-primary)] mb-3">
                  {offersHeading(offers)}
                </h2>
                <div className="space-y-3">
                  {(showAllOffers ? offers : offers.slice(0, 3)).map(offer => (
                    <OfferCard key={offer.tourId} offer={offer} activityType={route.activityType} onBook={() => setBookingOffer(offer)} />
                  ))}
                </div>
                {offers.length > 3 && !showAllOffers && (
                  <button type="button" onClick={() => setShowAllOffers(true)}
                    className="mt-3 w-full py-2.5 text-sm text-[var(--ocean)] border border-[var(--border)] rounded-lg hover:border-[var(--ocean)] transition-colors">
                    Ещё {toursCount(offers.length - 3)}
                  </button>
                )}
              </section>
            )}

            {/*
              Обустройство тропы (13.12): только факты источника, со ссылкой
              и датой проверки. Фото нет — права на снимки не ясны.
            */}
            {route.trailFacilities && (
              <section className="ds-card p-5">
                <h2 className="text-lg font-playfair font-bold text-[var(--text-primary)] mb-1">
                  Обустройство тропы
                </h2>
                <p className="text-sm text-[var(--text-secondary)] mb-3">
                  «{route.trailFacilities.trailName}». {route.trailFacilities.start}
                </p>
                <ul className="list-disc pl-5 space-y-1 text-sm text-[var(--text-secondary)] leading-relaxed">
                  {route.trailFacilities.facts.map((fact) => (
                    <li key={fact}>{fact}</li>
                  ))}
                </ul>
                <p className="mt-3 text-xs text-[var(--text-muted)]">
                  Источник:{' '}
                  <a
                    href={route.trailFacilities.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-[var(--ocean)]"
                  >
                    {route.trailFacilities.sourceName}
                  </a>
                  {' '}· проверено {checkedAtWords(route.trailFacilities.checkedAt)}
                </p>
              </section>
            )}

            {/* Кузьмич */}
            {route.kuzmichReview && (
              <section className="ds-card p-5 border-l-[3px] border-[var(--accent)]">
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-full bg-[var(--accent)]/12 flex items-center justify-center flex-shrink-0 mt-0.5">
                    <MessageSquare className="w-4 h-4 text-[var(--accent)]" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-[var(--accent)] mb-2">
                      Кузьмич о маршруте
                    </p>
                    <p className="text-sm text-[var(--text-secondary)] leading-relaxed italic">
                      &ldquo;{route.kuzmichReview}&rdquo;
                    </p>
                  </div>
                </div>
              </section>
            )}

            {/* Что входит */}
            {offers.length > 0 && (() => {
              const allIncluded = [...new Set(offers.flatMap(o => o.included))].filter(Boolean).slice(0, 10);
              if (!allIncluded.length) return null;
              return (
                <section>
                  <h2 className="text-lg font-playfair font-bold text-[var(--text-primary)] mb-3">Что входит в туры</h2>
                  <div className="flex flex-wrap gap-2">
                    {allIncluded.map((item, i) => (
                      <span key={i} className="inline-flex items-center gap-1.5 text-xs bg-[var(--success)]/8 text-[var(--success)] border border-[var(--success)]/20 px-2.5 py-1 rounded-full">
                        <CheckCircle className="w-3 h-3 flex-shrink-0" />
                        {item}
                      </span>
                    ))}
                  </div>
                </section>
              );
            })()}

            {/* Лучшие месяцы */}
            {route.bestMonths && route.bestMonths.length > 0 && (
              <section>
                <h2 className="text-lg font-playfair font-bold text-[var(--text-primary)] mb-3 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-[var(--accent)]" /> Лучшие месяцы
                </h2>
                <div className="flex gap-1.5 flex-wrap">
                  {MONTHS.map((m, i) => (
                    <span key={i} className={`text-xs px-2.5 py-2 rounded-lg font-medium min-w-[3rem] text-center ${
                      route.bestMonths!.includes(i + 1)
                        ? 'bg-[var(--accent)] text-[var(--bg-primary)] font-semibold'
                        : 'bg-[var(--bg-hover)] text-[var(--text-muted)]'
                    }`}>
                      {m}
                    </span>
                  ))}
                </div>
              </section>
            )}

            {/* Снаряжение */}
            {route.equipment && route.equipment.length > 0 && (
              <section>
                <h2 className="text-lg font-playfair font-bold text-[var(--text-primary)] mb-3">Снаряжение</h2>
                <div className="flex flex-wrap gap-1.5">
                  {route.equipment.map((eq, i) => (
                    <span key={i} className="text-xs bg-[var(--bg-hover)] text-[var(--text-secondary)] px-2.5 py-1.5 rounded-lg">
                      {eq}
                    </span>
                  ))}
                </div>
              </section>
            )}

          </div>

          {/* ── Правый сайдбар — desktop ─────────────────────────────────────── */}
          <div className={hasTrack || hasGeo || lineMissing ? 'min-w-0' : 'hidden min-w-0 lg:block'}>
            {/* На телефоне сайдбар — только «Навигация» и «На карте» (идут после
                левой колонки); туры, мессенджеры и ссылка оператора — только на
                десктопе. Один рендер вместо двух копий: карта монтируется ровно
                один раз (13.12, Эскиз). */}
            <div className="flex flex-col gap-8 lg:sticky lg:top-32 lg:gap-4">

              <div className="hidden flex-col gap-4 lg:flex">

              {offers.length > 0 ? (
                <>
                  <AvailabilityCalendar
                    loadWhenShown
                    offers={offers.map(o => ({
                      tourId: o.tourId,
                      tourName: o.tourName,
                      nextDeparture: o.nextDeparture,
                    }))}
                    onDateSelect={(date, tourId) => {
                      setCalendarDate(date);
                      const offer = offers.find(o => o.tourId === tourId) ?? offers[0];
                      if (offer) setBookingOffer(offer);
                    }}
                  />

                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-playfair font-bold text-[var(--text-primary)]">
                      {offersHeading(offers)}
                      {uniqueOperators > 1 ? ` · ${uniqueOperators} ${pluralRu(uniqueOperators, 'оператор', 'оператора', 'операторов')}` : ''}
                    </h2>
                  </div>

                  <div className="space-y-3">
                    {(showAllOffers ? offers : offers.slice(0, 3)).map(offer => (
                      <OfferCard key={offer.tourId} offer={offer} activityType={route.activityType} onBook={() => setBookingOffer(offer)} />
                    ))}
                  </div>

                  {offers.length > 3 && !showAllOffers && (
                    <button type="button" onClick={() => setShowAllOffers(true)}
                      className="w-full py-2.5 text-sm text-[var(--ocean)] border border-[var(--border)] rounded-lg hover:border-[var(--ocean)] transition-colors">
                      Ещё {toursCount(offers.length - 3)}
                    </button>
                  )}

                  <button type="button" onClick={() => setShowLead(true)}
                    className="w-full text-center text-xs text-[var(--text-muted)] hover:text-[var(--text-secondary)] transition-colors py-1">
                    Не нашли нужный вариант? Оставьте заявку →
                  </button>
                </>
              ) : (
                <div className="ds-card p-6 text-center space-y-3">
                  <div className="w-10 h-10 rounded-full bg-[var(--accent)]/10 flex items-center justify-center mx-auto">
                    <Phone className="w-5 h-5 text-[var(--accent)]" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-[var(--text-primary)] text-sm">Хотите на этот маршрут?</h3>
                    <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                      Подберём оператора и дату под ваш запрос
                    </p>
                  </div>
                  <button type="button" onClick={() => setShowLead(true)}
                    className="ds-btn ds-btn-primary w-full flex items-center justify-center gap-1.5 text-sm">
                    <Send className="w-3.5 h-3.5" /> Оставить заявку
                  </button>
                </div>
              )}

              {/* Мессенджеры — спросить Кузьмича. До 05.12 Telegram открывался с параметром
                  запуска вида route_<id>, который не разбирал ни один бот; теперь обе ссылки — общие, со стартом lead. */}
              <div className="space-y-2">
                <p className="text-xs text-[var(--text-muted)] text-center">Или напишите AI-консьержу</p>
                <div className="flex gap-2">
                  <a
                    href={KUZMICH_TELEGRAM_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-lg text-xs font-semibold text-white transition-opacity hover:opacity-90"
                    style={{ background: 'var(--telegram)' }}
                  >
                    <MessageSquare className="w-3.5 h-3.5" /> Telegram
                  </a>
                  <a
                    href={KUZMICH_MAX_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-lg text-xs font-semibold text-white transition-opacity hover:opacity-90"
                    style={{ background: 'var(--purple)' }}
                  >
                    <MessageSquare className="w-3.5 h-3.5" /> MAX
                  </a>
                </div>
              </div>
              </div>

            {/* Навигация — один блок на все экраны (13.12): экспорт — скачать GPX / открыть в навигаторе.
                Только при реальном треке: обещать навигацию по одной
                координате — обман, из-за которого туристы блуждают */}
            {hasTrack && (
              <section>
                <h2 className="text-lg font-playfair font-bold text-[var(--text-primary)] mb-3 flex items-center gap-1.5">
                  <Navigation className="w-3.5 h-3.5 text-[var(--accent)]" /> Навигация
                </h2>
                <div className="flex flex-col gap-2">
                  {/* Кнопка — при ЛЮБОЙ линии, а не при двух путевых точках
                      (скрин владельца 03.10, «Гора Замок»: снятый трек на
                      6.9 км есть, путевая точка одна — и кнопки не было).
                      Полевой экран ведёт по треку сам: без точек он берёт
                      начало и конец линии (_PlanningClient, fetchRouteWaypoints). */}
                  {hasTrack && (
                    <button
                      onClick={handleStartNavigation}
                      className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold transition-colors"
                      style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
                    >
                      <Navigation className="w-4 h-4" /> Начать навигацию
                    </button>
                  )}
                  {/* Подготовка — отдельная фаза до поля: семь потребностей
                      выхода, а не только скачанная карта (план FCN, этап 4). */}
                  <Link
                    href={`/routes/${id}/prepare`}
                    className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold transition-colors"
                    style={{
                      background: 'color-mix(in srgb, var(--success) 10%, transparent)',
                      color: 'var(--success)',
                      border: '1px solid color-mix(in srgb, var(--success) 25%, transparent)',
                    }}
                  >
                    Собрать план подготовки
                  </Link>
                  {/* Запрет НЕ запирает вход в поле. Кнопка ведёт на полевой
                      экран — след, офлайн-карта, ступень связи, — а он нужен
                      именно тому, кто уже вышел и как раз узнал про запрет.
                      Бан адресован тому, кто ещё дома. Поэтому строка, а не
                      disabled: сказать обязаны, отобрать инструменты — нет. */}
                  {hasTrack && cardVerdict
                    && verdictInlineNote(cardVerdict.verdict.status, cardVerdict.verdict.reason) && (
                    <p
                      className="text-xs leading-snug pl-3"
                      style={{
                        borderLeft: `2px solid ${verdictLook(cardVerdict.verdict.status).color}`,
                        color: 'var(--text-secondary)',
                      }}
                    >
                      {verdictInlineNote(cardVerdict.verdict.status, cardVerdict.verdict.reason)}
                    </p>
                  )}
                  <a
                    href={`/api/routes/${route.id}/export?format=gpx`}
                    download
                    className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[var(--bg-hover)] border border-[var(--border)] text-[var(--text-secondary)] text-sm font-medium hover:border-[var(--accent)]/30 transition-colors"
                  >
                    <Download className="w-4 h-4" /> GPX
                  </a>
                  {/* Подъезд к старту — своим рассчитанным автопутём, не
                      ссылкой на чужую карту (владелец 08.09). Отдаём только
                      точку — первую вершину трека, а не якорь маршрута (якорь
                      бывает городом старта тура, и дорога «к якорю» привезла
                      бы человека не туда). Точка есть только при треке —
                      секция и так под hasTrack. */}
                  <PlaceOwnRoute lat={trackCoords![0][0]} lng={trackCoords![0][1]} name="Старт маршрута" />
                  <button
                    type="button"
                    onClick={downloadOfflineBundle}
                    disabled={dlState === 'loading' || dlState === 'downloading'}
                    className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl border text-sm font-semibold transition-colors disabled:opacity-60"
                    style={{
                      background: dlState === 'done' ? 'color-mix(in srgb, var(--success) 10%, var(--bg-hover))' : 'var(--bg-hover)',
                      borderColor: dlState === 'done' ? 'var(--success)' : 'var(--border)',
                      color: dlState === 'done' ? 'var(--success)' : 'var(--text-secondary)',
                    }}
                  >
                    <Download className="w-4 h-4" />
                    {dlState === 'idle' && 'Скачать для похода'}
                    {dlState === 'loading' && 'Подготовка…'}
                    {dlState === 'downloading' && `Карта ${dlProgress.done}/${dlProgress.total} ${dlProgress.unit}`}
                    {dlState === 'done' && 'Готово к офлайн'}
                    {dlState === 'error' && 'Повторить'}
                  </button>
                  {dlNote && (
                    <p className="text-xs" style={{ color: dlState === 'error' ? 'var(--danger)' : 'var(--text-muted)' }}>{dlNote}</p>
                  )}
                  <RouteAutoMap routeId={id} regionPacks={regionPacks} />
                </div>
              </section>
            )}

            {/* Без линии кнопок навигации нет — сказано, почему (#4797). */}
            {lineMissing && (
              <section data-testid="route-no-line">
                <h2 className="text-lg font-playfair font-bold text-[var(--text-primary)] mb-3 flex items-center gap-1.5">
                  <Navigation className="w-3.5 h-3.5 text-[var(--accent)]" /> Навигация
                </h2>
                <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                  Линии этого маршрута на Ведаре нет. Поэтому нет GPX, навигации и карты для похода без связи.
                  {pathWaypoints.length > 0 && (
                    <>
                      {' '}
                      <a href="#route-points" className="text-[var(--accent)] underline">Точки маршрута</a>
                    </>
                  )}
                </p>
              </section>
            )}

            {/* Карта: трек + точки маршрута, не одинокий пин. Один блок на все
                экраны — раньше стояли две копии (mobile и desktop), и карта
                грузилась дважды (13.12, Эскиз). */}
            {(hasGeo || hasTrack) && (
              <section>
                <h2 className="text-lg font-playfair font-bold text-[var(--text-primary)] mb-3 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-[var(--accent)]" /> На карте
                </h2>
                <LeafletMap
                  center={mapCenter}
                  zoom={10}
                  markers={cardMapMarkers}
                  height="240px"
                  className="w-full rounded-lg"
                />
                {/* Второй канал того же факта: на карточке в 240 пикселей
                    пунктир от сплошной отличит не каждый глаз, а решение
                    «идти по этой линии» человек принимает именно здесь. */}
                {track && track.caption !== '' && (
                  <p className="mt-2 text-xs text-[var(--warning)] leading-snug">{track.caption}</p>
                )}
                {mapData.approachCaption && (
                  <p className="mt-2 text-xs text-[var(--warning)] leading-snug">{mapData.approachCaption}</p>
                )}
                {mapData.hiddenCaption && (
                  <p className="mt-2 text-xs text-[var(--warning)] leading-snug">{mapData.hiddenCaption}</p>
                )}
              </section>
            )}

              <div className="hidden lg:block">
                <OperatorProfileLink offers={offers} />
              </div>
            </div>
          </div>
        </div>

        {/* ── Регистрация МЧС ─────────────────────────────────────────────
            Разметка вынесена в components/safety/MchsRegistrationBlock (20.09):
            вид проверяется сторожем по файлу, а не глазами внутри карточки на
            2600 строк. Красную рамку блок потерял намеренно — красный на
            Ведаре означает тревогу и SOS, а регистрация это подготовка;
            на странице должна быть ровно одна красная вещь, и это кнопка SOS. */}
        {route.mchsRequired && (
          <div className="mt-10 pt-8 border-t border-[var(--border)]">
            <MchsRegistrationBlock
              mchsPhone={route.mchsPhone}
              parkName={route.parkName}
              parkSlug={route.parkSlug}
              formHref={registerFormHref(route.title)}
            />
          </div>
        )}

        {/* ── Разрешение на посещение парка ──────────────────────────────────
            Решение владельца 19.09: где нужна регистрация — там же и «Зелёная
            кнопка». Блок отдельный от МЧС намеренно: это разные обязанности
            перед разными ведомствами, и выполнивший одну не освобождён от
            второй. Факты — из lib/safety/park-permit (страница парка).
            Что блок УТВЕРЖДАЕТ, решает случай территории с сервера
            (route.permit, #3302): парк не записан — способы названы с
            условием, а не словами «нужны оба». */}
        {(route.mchsRequired || route.parkName || route.parkApprovalUrl) && (
          <div className="mt-10 pt-8 border-t border-[var(--border)]">
            <ParkPermitAction
              title={route.title}
              parkName={route.parkName}
              parkApprovalUrl={route.parkApprovalUrl}
              permit={route.permit ?? null}
            />
          </div>
        )}

        {/* ── Утверждённый маршрут парка (20.11) ─────────────────────────────
            Список парка «Туристические маршруты»: есть в нём — сезоны, способ
            передвижения, паспорт и трек парка; не нашли — так и сказано. */}
        {route.approvedRoute && (
          <div className="mt-10 pt-8 border-t border-[var(--border)]">
            <ParkApprovedRoute approved={route.approvedRoute} />
          </div>
        )}

        {/* ── Паспорт маршрута (PDF, visitkamchatka.ru) ───────────────────────
            officialPassportUrl — привязка, верифицированная импортом (с
            ведомством); pdfUrl — историческая ссылка ранних импортов.
            Показываем один блок, не дублируем ссылки. */}
        {(route.officialPassportUrl || route.pdfUrl) && (
          <div className="mt-10 pt-8 border-t border-[var(--border)]">
            <a
              href={route.officialPassportUrl ?? route.pdfUrl ?? '#'}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between gap-3 p-4 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] hover:border-[var(--accent)] transition-colors"
            >
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg flex-shrink-0" style={{ background: 'color-mix(in srgb, var(--accent) 12%, transparent)' }}>
                  <FileText className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                </div>
                <div>
                  <p className="font-semibold text-[var(--text-primary)] flex items-center gap-2 flex-wrap">
                    {route.officialPassportUrl ? 'Официальный паспорт маршрута' : 'Паспорт маршрута (PDF)'}
                    {route.officialPassportUrl && (
                      <span className="ds-badge text-[var(--success)] border border-[var(--border)]">Проверено</span>
                    )}
                  </p>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    {route.passportAgency
                      ? `Утверждён: ${route.passportAgency} · нитка маршрута, сезонность, требования`
                      : 'Официальный документ: нитка маршрута, сезонность, требования'}
                  </p>
                </div>
              </div>
              <ExternalLink className="w-4 h-4 text-[var(--ocean)] flex-shrink-0" />
            </a>
          </div>
        )}

        {/* ── Безопасность маршрута ───────────────────────────────────────────
            Отступ сверху — и от паспорта выше, и от подписей под картой
            (13.12, Эскиз: плашка прилипала к соседям). Пустой блок отступа не
            рисует: margin пустой обёртки схлопывается с соседним. */}
        <div className="mt-10">
          <SafetyWarnings routeId={route.id} />
        </div>

        {/* ── Офлайн-инструкции выживания ───────────────────────────────────── */}
        <div className="mt-10 pt-8 border-t border-[var(--border)]">
          <Link
            href="/safety/offline"
            className="flex items-center justify-between gap-3 p-4 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] hover:border-[var(--accent)] transition-colors"
          >
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg flex-shrink-0" style={{ background: 'color-mix(in srgb, var(--danger) 12%, transparent)' }}>
                <AlertTriangle className="w-4 h-4" style={{ color: 'var(--danger)' }} />
              </div>
              <div>
                <p className="font-semibold text-[var(--text-primary)]">Инструкции выживания на Камчатке</p>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Медведь, вулкан, гипотермия, потерялся, сигнализация. Работает офлайн.
                </p>
              </div>
            </div>
            <span className="text-sm text-[var(--ocean)] flex-shrink-0">→</span>
          </Link>
        </div>

        {/* ── Отзывы о маршруте (перенесено из /routes/detail) ──────────────── */}
        {(route.reviews?.length ?? 0) > 0 && (
          <div className="mt-10 pt-8 border-t border-[var(--border)]">
            <h2 className="text-base font-semibold text-[var(--text-primary)] mb-5 flex items-center gap-2">
              <Star className="w-4 h-4 text-[var(--warning)]" /> Отзывы о маршруте
            </h2>
            <div className="space-y-3">
              {route.reviews!.map(rv => (
                <div key={rv.id} className="p-4 rounded-xl border border-[var(--border)] bg-[var(--bg-card)]">
                  <div className="flex items-center gap-2 mb-2">
                    {rv.rating != null && (
                      <div className="flex items-center gap-0.5">
                        {Array.from({ length: 5 }).map((_, i) => (
                          <Star key={i} className={`w-3.5 h-3.5 ${i < (rv.rating ?? 0) ? 'fill-[var(--warning)] text-[var(--warning)]' : 'text-[var(--border)]'}`} />
                        ))}
                      </div>
                    )}
                    <span className="text-xs text-[var(--text-muted)]">{rv.authorName}</span>
                    <span className="text-xs text-[var(--text-muted)]">
                      {new Date(rv.createdAt).toLocaleDateString('ru-RU', { month: 'short', year: 'numeric', timeZone: 'Asia/Kamchatka' })}
                    </span>
                  </div>
                  {rv.comment && <p className="text-sm text-[var(--text-secondary)]">{rv.comment}</p>}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── Похожие: соседи по кольцу с сервера (lib/routes/related) ───── */}
        <RelatedRoutes routes={relatedRoutes} activityType={route.activityType ?? null} />

        {/* Дата правки записи (lib/seo/record-modified, аудит 20.11). */}
        <RecordModified value={recordUpdatedAt} className="mt-6 text-xs text-[var(--text-muted)]" />
      </div>

      {/*
        ФИКСИРОВАННОГО БАРА С ЦЕНОЙ И БРОНЬЮ ЗДЕСЬ БОЛЬШЕ НЕТ (19.09, слово
        владельца «трогай»).

        Он был второй копией действия: у каждой карточки тура (`OfferCard`)
        своя кнопка брони, и «Оставить заявку» в секции туров тоже своя.
        Копия действия расходится поведением — это уже случалось (#887).

        Но решило не это, а ЧТО он занимал. Бар стоял `fixed bottom-0`, то
        есть ровно в слоте нижней навигации платформы, которой на этом экране
        не было вовсе — при том что §2 объявляет её единой («единая навигация
        вместо трёх разных», решение владельца 18.07) и она стоит на семи
        других экранах. Коммерция вытеснила навигацию: с карточки маршрута
        нельзя было уйти ни на карту, ни к Кузьмичу иначе как через шапку.

        По §10 маршрут — ИНСТРУКЦИЯ, туры на нём — компактные ссылки; липкая
        бронь по §11 живёт на карточке тура. Бронь никуда не делась, она в
        секции туров, где человек её и ищет.
      */}
      {/* Нижняя навигация платформы — как на остальных экранах (§2).
          activePath — настоящий адрес: карточка маршрута не является ни одним
          из пяти пунктов, и подсвечивать чужой было бы неправдой. */}
      {children}
      </main>

      <BottomNav activePath={`/routes/${route.id}`} />

      <LeadModal open={showLead} onClose={() => setShowLead(false)} onRestore={() => setShowLead(true)} routeId={route.id} routeTitle={route.title} />
      {bookingOffer && (
        <TourPaymentModal
          open={bookingOffer !== null}
          onClose={() => { setBookingOffer(null); setCalendarDate(null); }}
          tourId={bookingOffer.tourId}
          tourName={bookingOffer.tourName}
          operatorName={bookingOffer.operator.name}
          priceBase={bookingOffer.priceBase}
          priceUnit={bookingOffer.priceUnit}
          duration={{ multi_day_count: bookingOffer.multiDayCount, duration_hours: bookingOffer.durationHours }}
          nextDeparture={calendarDate ?? bookingOffer.nextDeparture}
          vedarSeats={bookingOffer.bookingVedarSeats ?? null}
        />
      )}
      <AssistantButton pageContext={{ type: 'route', title: route.title, category: locLabel }} />
    </>
  );
}


/**
 * alt героя — название места на снимке (21.11): у кадра точки пути — точка,
 * у кадра тура — точка, к которой тур идёт; иначе — название маршрута.
 */
function heroAlt(
  title: string,
  i: number,
  wp: { placeNames: string[] } | null,
  tours: readonly RouteTourPhoto[],
): string {
  const at = Math.max(0, i);
  if (wp) return wp.placeNames[at] || title;
  const t = tours[at];
  return t?.placeName || title;
}
