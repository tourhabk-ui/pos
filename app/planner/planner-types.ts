/**
 * Planner types — shared between PlannerClient and extracted components.
 */

import type { StayPrice, LodgingOrder } from '@/lib/planner/trip-extras';
import type { PlannerRoute } from '@/lib/planner/bg-routes';
import type { PriceBreakdown } from '@/lib/planner/estimate';
import type { TourCalendar } from '@/lib/planner/item-status';

export type TransportType = 'walking' | 'jeep' | 'helicopter' | 'boat';
export type DayType = 'arrival' | 'activity' | 'travel' | 'rest' | 'buffer' | 'departure';
export type FitnessLevel = 'beginner' | 'moderate' | 'active';
export type BudgetTier = 'economy' | 'comfort' | 'premium';
export type MobileTab = 'plan' | 'map';

export interface SelectItem {
  id: string;
  label: string;
  Icon: React.ElementType;
}

export interface DayPlan {
  day: number;
  type: DayType;
  zone: 'avachinsky' | 'western' | 'eastern' | 'northern' | 'southern';
  title: string;
  description: string;
  activityType: string;
  priceFrom: number;
  priceTo: number;
  coords: [number, number];
  /**
   * Зона, которую показывать человеку, когда она не равна `zone` (22.10).
   * День из маршрута карты, у которого зона в базе не из четырёх (район вне
   * зон) или не записана вовсе: `zone` у него — догадка по расстоянию, нужная
   * транспорту и логистике, а показывать догадку как факт нельзя (§4.0).
   * Здесь — зона маршрута как записана (null — не записана). Нет поля —
   * показывается `zone`. Только на экране планировщика: схема сохранённой
   * поездки (lib/trips/trip-schema) это поле не хранит.
   */
  zoneShown?: string | null;
  /**
   * День с карты, у маршрута которого вид занятия не записан: сложность,
   * возраст и цена-ориентир неизвестны, и экран так и говорит (разбор
   * планера 14.11, экран-3). Только на экране планировщика.
   */
  detailsUnknown?: true;
  defaultTransport: TransportType;
  allowedTransports: TransportType[];
  difficulty: 'easy' | 'moderate' | 'hard';
  childFriendly: boolean;
  minChildAge: number;
  dayWarnings: string[];
  /** Что взять по прогнозу — строка движка (lib/planner/weather-kit, #3394 п.6). */
  weatherKit?: string;
  /** Род активного дня — производит движок (lib/planner/day-mode). */
  activityMode?: 'operator' | 'self' | 'open';
  /** Самостоятельный день — карточка места /places/… (lib/planner/self-fill). */
  placeHref?: string;
  /**
   * Тур дня от движка. Здесь — только то, что читает клиент: включено ли
   * проживание (экран подбора жилья), id тура — по нему общие правила
   * правки (lib/planner/plan-ops) держат дни многодневного тура вместе, — и
   * единица цены с вместимостью группы: по ним смета на группу считает тур
   * (lib/planner/estimate, #2304).
   */
  realTour?: {
    tourId: string; lodgingIncluded: boolean | null; priceUnit?: string; maxParticipants?: number;
    /** Оператор тура — уходит в заявку на весь план (#2304, шаг 2). */
    operatorName?: string;
    /** Дни тура по правилу брони — для цены «за день на человека». */
    durationDays?: number;
    /** Почему цена отличается от заголовочной: «−15%, последние места». */
    priceLabel?: string;
    /** Ведёт ли тур расписание (движок; lib/planner/item-status). */
    calendar?: TourCalendar;
    /** Адрес оператора, нижняя граница группы, зависит ли тур от погоды — от движка. */
    operatorSlug?: string;
    /** Адрес карточки тура. Нет — ссылка по числовому id; UUID без адреса не публикуется. */
    slug?: string | null;
    minParticipants?: number;
    weatherDependent?: boolean;
  };
  /** Цена тура за единицу по правилу брони — у первого дня тура (смета, #2304). */
  realPrice?: number;
  /** Цены тура для этой группы нет, и почему (группа вне ступеней цены). */
  priceMissing?: string;
  /** Ближайшая свободная дата тура в окне поездки (от движка). */
  availableDate?: string;
  /**
   * Места тура на дату дня, время их проверки и «на группу не хватает» — от
   * движка и перечитки (lib/planner/tour-day-apply); по ним метка пункта
   * (lib/planner/item-status). Схема сохранённой поездки их не хранит: места
   * — данные момента.
   */
  availability?: 'open' | 'none' | 'unread';
  availabilityCheckedAt?: string;
  capacityWarning?: string;
  slotsRemaining?: number;
  /** Дату открыл Ведар, а не оператор: числа мест нет (пункт 0.8 плана броней). */
  vedarSeats?: boolean;
  /**
   * Ключ карточки на экране планировщика — постоянный, в отличие от номера
   * дня, который после перестановки меняется (lib/planner/calendar-days).
   * Схема сохранённой поездки его не хранит.
   */
  uiKey?: string;
}

export interface TripWarning {
  type: string;
  severity: 'critical' | 'important' | 'info';
  message: string;
}

/**
 * Разбивка цены плана, как её отдаёт движок: сумма цен туров на человека и из
 * чего она сложена. Ночей, переездов и трансфера в ней нет — их цену называет
 * исполнитель (слово владельца 14.11 «5 -1»). Экран смету считает сам
 * (lib/planner/estimate, `estimateGroup`).
 */
export type { PriceBreakdown };

export interface Recommendation {
  zones: Array<{ zone: string; score: number; reason: string; crowdScore?: number | null }>;
  days: DayPlan[];
  warnings: TripWarning[];
  priceBreakdown: PriceBreakdown;
  itinerary: string;
  /** Как исполнены стиль поездки и дни отдыха (движок, lib/planner/travel-style). */
  preferences?: {
    travelStyle: 'self' | 'operator' | 'mixed';
    restDaysRequested: number;
    restDaysPlanned: number;
    notes: Array<{ topic: 'travel_style' | 'rest_days'; status: 'honoured' | 'partial' | 'not_honoured'; message: string }>;
  };
}

/**
 * Маршрут фоновой точки карты. Форма — разбор ответа каталога
 * (lib/planner/bg-routes, toPlannerRoute): до 22.10 здесь была своя копия
 * со snake_case полями, а ответ приводился к ней вслепую, и поля, которых
 * каталог так не называет, были пустыми всегда.
 */
export type RoutePoint = PlannerRoute;

export interface Partner {
  id: string;
  name: string;
  slug: string;
  /** partners.is_public — страница оператора открыта (ссылка строится одним правилом). */
  is_public?: boolean | null;
  rating: number;
  review_count: number;
  short_description: string;
  /** partners.contacts — JSONB без гарантии формы: массив людей или объект каналов. */
  contacts: unknown;
  has_matching_tours: boolean;
}

export interface TourPreview {
  id: string;
  /** Адрес карточки (ЧПУ, миграция 1114); null — ссылка по числу. */
  slug: string | null;
  title: string;
  base_price: string;
  price_unit: string | null;
  operator_slug: string;
  /** Тур не из зоны дня: в зоне подходящего нет (разбор планера 14.11). */
  other_zone?: boolean;
}

export interface ValidationResult {
  valid: boolean;
  message: string;
}

/** Что ещё нужно к поездке — ответ /api/planner/trip-extras. */
export type ExtrasOutcome<T> =
  | { state: 'ok'; items: T[] }
  | { state: 'empty' }
  | { state: 'unavailable' };

export interface LodgingOptionView {
  id: string;
  name: string;
  type: string;
  priceFrom: number | null;
  rating: number | null;
  reviewCount: number;
  isVerified: boolean;
  /**
   * Цена стоянки на всю группу по правилу брони (lib/planner/trip-extras).
   * Нет — ответ сервера старше экрана: показывается «от … за ночь».
   */
  stay?: StayPrice;
}

export interface LodgingStayView {
  zone: string;
  zoneName: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  result: ExtrasOutcome<LodgingOptionView>;
}

/** Перевозчик «под заказ» — машина целиком (форма lib/planner/trip-extras-data, CharterOffer). */
export interface CharterOfferView {
  slug: string;
  name: string;
  fleet: string | null;
  priceFromRub: number | null;
  destinations: number;
  /**
   * Цена за час и за полный день (1292); null — такой цены нет. Поля может не
   * быть вовсе: план, сохранённый офлайн до 1292, пришёл без них — это «нет
   * такой цены», а не «не число ₽ в час».
   */
  hourRub?: number | null;
  dayRub?: number | null;
  /** true — тарифы на разные виды машин (1318): hourRub/dayRub — самая низкая, экран говорит «от». */
  ratesFrom?: boolean;
}

export interface TripExtrasData {
  lodging?:
    | { state: 'no_dates' }
    | {
      state: 'checked'; stays: LodgingStayView[]; nightsInTours: number; unzonedCount: number | null;
      /** Порядок вариантов (#3394 п.1). Нет поля — ответ сервера старше экрана: прежний порядок. */
      order?: LodgingOrder;
    };
  transfer?: ExtrasOutcome<CharterOfferView>;
  car?:
    | { state: 'ok'; items: RentalOfferSummaryView[] }
    | { state: 'not_offered'; message: string; hint: string }
    | { state: 'unavailable'; message: string };
}

/** Прокатчик к плану — машина без водителя за сутки (форма lib/planner/trip-extras-data, RentalOfferSummary). */
export interface RentalOfferSummaryView {
  slug: string;
  name: string;
  offers: number;
  priceFromRub: number | null;
  driverOptional: boolean;
}
