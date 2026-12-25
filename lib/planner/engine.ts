/**
 * TripPlanner AI Recommender v3
 * Knowledge-driven engine: distances, constraints, seasons, safety, real pricing
 */

import { callAIWithModelDirect } from '@/lib/ai/providers';
import { getModelForAgent } from '@/lib/ai/agent-models';
import type { ChatMessage } from '@/lib/ai/prompts';
import { pool } from '@/lib/db-pool';
// Зоны, активности и их сезонные окна переехали в чистый модуль без
// зависимостей (20.09) — см. его шапку. Здесь они ре-экспортируются, чтобы
// ни один прежний читатель `@/lib/planner/engine` не был тронут.
import {
  type ZoneId, type TransportType, type FitnessLevel, type ActivityConstraints, type BudgetTier, type DayType,
  ZONE_NAMES, ACTIVITY_CONSTRAINTS, ACTIVITY_NAMES, nightZoneOf, activityDayNotes, alertZonesOf,
} from '@/lib/planner/constants';
import { ZONE_GRAPH, type ZoneEdge } from '@/lib/planner/zone-graph';
import { weatherKitLine } from '@/lib/planner/weather-kit';
import { plannerZoneSql } from '@/lib/planner/zone-match';
import { zoneLegCost, legFits, legShortfallMessage, type ZoneLegCost } from '@/lib/planner/zone-leg';
import {
  asTripOrigin, framingDays, activeBudget as framedActiveBudget,
  arrivalDayText, departureDayText,
  HOME_NIGHTS_ASSUMPTION, LOCAL_HOME_ZONE, nightIsAtHome, type TripOrigin,
} from '@/lib/planner/trip-origin';
export { ZONE_GRAPH };
export type { ZoneEdge };

export {
  type ZoneId, type TransportType, type FitnessLevel, type ActivityConstraints,
  ZONE_NAMES, ACTIVITY_CONSTRAINTS, ACTIVITY_NAMES,
};
import {
  createPlannerCache, fetchRealToursForZone, fetchAvailabilityForTour,
  fetchZoneCapacity, fetchContingencyAlternatives, fetchReviewSignals,
  fetchActivitiesBookableInMonth, fetchSelfSafety,
  fetchActivitiesOnRequest, fetchTourKeepsSchedule,
  type PlannerCache, type RealTour,
} from '@/lib/planner/data';
import {
  activitySelfBlocker, routeSelfBlocker, fitRestDays, restSpacing, SELF_SAFETY_UNKNOWN,
  type TravelStyle, type PreferenceNote, type TripPreferences,
} from '@/lib/planner/travel-style';
import {
  fetchForecastDays, tripForecastWindow, computeQualityScore, assessHealthCompatibility,
} from '@/lib/planner/intelligence';
import { lodgingIncluded } from '@/lib/planner/lodging-included';
import { returnLegMissingMessage } from '@/lib/planner/plan-edit-warnings';
import { calculatePriceBreakdown, type PriceBreakdown } from '@/lib/planner/estimate';
import { tourPlanSpan, tourRoom } from '@/lib/planner/tour-span';
import {
  ROAD_CHECK_MIN_KM, tooFarForDayTrip, farDayTourLine, farSelfRouteLine, selfNoRoadDayLine, roadToTourText, roadBackText, farBundleLine, farBundleNoRoomLine, farBundleNoDateLine, farNoNightLine, farDayTourReason, noRoadLine, roadUnreadLine,
  pointUnknownLine, adjacentToursLine, isAirTour, roadDayLine, type RoadEstimate,
} from '@/lib/planner/road-reach';
import { roadEstimate } from '@/lib/planner/road-hours';
import { checkNights, nightGapLine, zoneLodgingCountSql } from '@/lib/planner/night-check';
import { publicAccommodationSql } from '@/lib/stay/moderation';
import { distanceKm as straightKm } from '@/lib/geo/kamchatka';
import { capacityWarningFor } from '@/lib/planner/tour-day-reread';
import { withGroupMinimum } from '@/lib/planner/group-minimum';
import { lineUpForDate, offDaysWarning, tourFitsDate, type TourDates } from '@/lib/planner/tour-day-fit';
import { kamchatkaToday } from '@/lib/seat-requests/core';
import { pastSeasonNote } from '@/lib/tours/request-window';
import { tourDurationDays } from '@/lib/bookings/duration';
import { planTourPrice, missingPriceText } from '@/lib/planner/tour-price';
import { priceWithUnitWords } from '@/lib/tours/price-label';
import { activityMode, type ActivityMode } from '@/lib/planner/day-mode';
import { rankByLoad, firstOverLimit, overLimitText, dateOfTripDay, slotOnTripDay, tripCalendarDays, type PlaceLoad } from '@/lib/planner/flow-balance';
import { fetchCandidateLoads, fetchTourLoads } from '@/lib/planner/place-load';
import { UNDATED_ALERT_HORIZON_DAYS } from '@/lib/safety/alert-horizon';
import {
  buildTripSeason, inSeasonIn, inTripSeason, monthOfIsoDate, monthsInWords, monthsOutOfSeason,
  onRequestOnlyEverywhere, onRequestOnlySomewhere, tripMonths, type TripSeason,
} from '@/lib/planner/trip-season';
import { loadActiveWarnings } from '@/lib/safety/active-warnings';
import { applyPlanParkStatus, loadPlanParkAlerts, parkNoteForDay, type PlanParkAlert } from '@/lib/planner/park-status';
import { applyPlanOfficialAlerts, officialAlertsPlanWarning, OFFICIAL_ALERTS_UNREAD_NOTE, planSafetyScope } from '@/lib/planner/official-alerts';
import { KRONOKI_ESCORT } from '@/lib/seo/query-landings';
import type { TourCalendar } from '@/lib/planner/item-status';
import { replaceIdeaDays, noTourDay, NO_SELF_ROUTE_DAY_TITLE, NO_TOUR_DAY_TITLE } from '@/lib/planner/honest-days';
import {
  admitsAt, capSkippedLine, emptyLedger, longTourSkippedLine, noteGap, noteVariety, outingVarietyKey, varietyAdmit, varietyKey,
  type VarietyLedger,
} from '@/lib/planner/day-variety';
import { shelterBadOutings } from '@/lib/planner/weather-plan-b';
import { placePoint } from '@/lib/planner/place-point';
import { assignCatalogFreeDays, fetchSelfFillPlaces } from '@/lib/planner/self-fill';
import { gateClosureFromAlerts, liveCardCoversDate, tourGate, type TourGate } from '@/lib/planner/tour-gates';
import {
  appendOfferingFlags, appendUnreadSafety, MCHS_UNREAD_NOTE, mchsBeforeTripNote, notesForPlanDay,
  splitWarningsForTrip, warningDigest, warningsForPlanZones, type ActiveWarning,
} from '@/lib/safety/mchs-bulletin';

// ─── Public types ────────────────────────────────────────────────────────────

// Уровень бюджета и род дня живут в constants: их читает смета
// (lib/planner/estimate), а её считает и браузер — без движка (#2304).
export type { BudgetTier, DayType };

export interface TripProfile {
  interests: string[];
  arrivalDate?: string;
  departureDate?: string;
  flightArrivalTime?: string;
  flightDepartureTime?: string;
  adults: number;
  children: number[];           // ages array, e.g. [8, 12]
  fitnessLevel: FitnessLevel;
  budgetTier: BudgetTier;
  seasickness?: boolean;        // motion sickness — avoid boat activities
  healthNotes?: string;         // free text: injuries, allergies, conditions
  mobilityLevel?: 'full' | 'limited' | 'wheelchair';
  /**
   * Стиль поездки (владелец 26.09). Нет или `mixed` — прежнее поведение
   * движка без единого отличия; правила `self`/`operator` — в
   * lib/planner/travel-style.
   */
  travelStyle?: TravelStyle;
  /** Сколько дней отдыха поставить; режется сроком поездки. */
  restDays?: number;
  /**
   * Прилетает человек или живёт в крае (владелец 27.09). Нет или `visitor` —
   * прежнее поведение движка без единого отличия; правило — в
   * lib/planner/trip-origin.
   */
  tripOrigin?: TripOrigin;
}

/**
 * Отказ чтения занятости тура — null («не знаю»), но не молча: имя тура и
 * SQLSTATE уходят в лог (§4.0). null дальше читается как `unread`, а не как
 * «мест нет».
 */
function availabilityUnread(tourId: string) {
  return (err: unknown): null => {
    const e = err as { code?: string; message?: string } | undefined;
    console.error('[planner] занятость тура не прочитана', { tourId, sqlstate: e?.code, message: e?.message });
    return null;
  };
}

export interface DayPlan {
  day: number;
  type: DayType;
  zone: ZoneId;
  title: string;
  description: string;
  activityType: string;
  /**
   * Тип места самостоятельного дня (`places.location_type`). По нему
   * правило разнообразия отличает музей от природы и источников.
   * Нет поля — день не место каталога.
   */
  placeKind?: string;
  priceFrom: number;
  priceTo: number;
  coords: [number, number];
  defaultTransport: TransportType;
  allowedTransports: TransportType[];
  difficulty: 'easy' | 'moderate' | 'hard';
  childFriendly: boolean;
  minChildAge: number;
  dayWarnings: string[];
  /**
   * Род активного дня: тур оператора, самостоятельный выход или «на выбор»
   * (см. lib/planner/day-mode). Только у `type: 'activity'`; у прилёта,
   * отдыха и резерва рода нет — их род и есть `type`.
   */
  activityMode?: ActivityMode;
  /**
   * Самостоятельный маршрут дня — id каталога маршрутов и мест (как
   * `agent_route_knowledge.id`). По нему день проверяется на закрытие парка
   * (lib/planner/park-status); у дня с туром ссылка — `realTour.tourId`.
   */
  routeId?: string;
  /**
   * Самостоятельный день по месту из базы (lib/planner/self-fill, 21.11):
   * полный адрес карточки места. Ставится, когда движок день не наполнил.
   */
  placeHref?: string;
  /**
   * У тура дня нет точки места в данных (аудит дорог 22.11): `coords` —
   * центр Петропавловска для карты, а не место тура. Нет поля — точка есть
   * или дня без тура.
   */
  pointUnknown?: boolean;
  /**
   * Зона дня, как её видит человек: зона главного места тура, когда она
   * записана и отличается от зоны блока (PDF 23.11: Толбачик был «Авачинской
   * зоной»). Нет поля — показывается `zone`.
   */
  zoneShown?: string | null;
  /** Точка прогноза погоды дня — место тура (см. `zoneShown`). Нет — по зоне дня. */
  weatherPoint?: [number, number];
  /**
   * День дороги к месту далёкого тура или обратно (этап 3 аудита дорог):
   * связка «дорога + тур + дорога», часы — оценка графа. Нет поля — обычный день.
   */
  roadLeg?: { tourId: string; direction: 'to' | 'back'; km: number; hours: number; nightOnSite: 'tour' };
  // Reality-aware fields (all optional for backward compat)
  realTour?: {
    tourId: string;
    operatorName: string;
    operatorSlug: string;
    operatorRating: number;
    tourRating: number | null;
    reviewCount: number;
    verified: boolean;
    /** Потолок группы; нет — группа без ограничения (E3). */
    maxParticipants?: number;
    /** Нижняя граница группы; нет — не записана (E3). */
    minParticipants?: number;
    weatherDependent: boolean;
    durationHours: number | null;
    /**
     * За что назначена цена тура: `per_person`, `per_tour` (за группу),
     * `per_day_per_person`. В сумму «на человека» идёт только `per_person`
     * (#2223): цена группы, сложенная как цена человека, завышала бы итог.
     */
    priceUnit: string;
    /**
     * Сколько дней тура считает бронь (`tourDurationDays`): по ним смета
     * считает цену «за день на человека» (#2304), а не по дням, которые тур
     * занял в плане.
     */
    durationDays?: number;
    /**
     * Ведёт ли тур расписание (#3399, п. 7): `request` — календаря нет, дату
     * подтверждает оператор по заявке; `dated` — ведёт. Нет поля — не
     * проверяли (план собран раньше или занятость не прочиталась). По нему
     * метка дня отличает «мест нет» от «дату подтвердит оператор».
     */
    calendar?: TourCalendar;
    /** Слово оператора о виде тура и текст, по которым день считается источниками. */
    activityType?: string | null;
    title?: string;
    shortDescription?: string | null;
    included?: string[] | null;
    /** Почему цена тура отличается от заголовочной: «−15%, последние места». */
    priceLabel?: string;
    /**
     * Включено ли проживание в тур: `true` / `false` / `null` — не знаем.
     * Ночь такого дня не оплачивается отдельно (см. calculatePriceBreakdown).
     */
    lodgingIncluded: boolean | null;
    /** Адрес карточки. Нет — ссылка по числовому id, UUID без адреса не публикуется. */
    slug?: string | null;
  };
  /**
   * Цена тура за единицу (`realTour.priceUnit`) — по правилу брони для этой
   * группы и даты дня (lib/planner/tour-price, #2304). Только у первого дня
   * тура: дни продолжения многодневного тура цены не несут.
   */
  realPrice?: number;
  /**
   * Цены тура для этой группы нет — и почему: группа вне ступеней цены
   * оператора или цену не удалось проверить. Только у первого дня тура; по
   * нему смета отличает «цена не названа» от дня продолжения.
   */
  priceMissing?: string;
  availableDate?: string;
  slotsRemaining?: number;
  /**
   * Дату тура открыл Ведар, а не оператор (метка 1543, пункт 0.8 плана
   * броней): число мест на ней оператор не подтверждал, и `slotsRemaining`
   * тогда нет — план уходит и в браузер, и ИИ-агентам. Нет поля — метки нет.
   */
  vedarSeats?: boolean;
  /**
   * Чем кончилось чтение занятости тура дня (только у дня с `realTour`):
   * `open` — на дату этого дня есть свободные места (`availableDate` — дата
   * этого дня), `none` — прочитано, на дату этого дня свободных мест нет,
   * `unread` — прочитать не смогли. Нет поля —
   * занятость не читалась (продолжение многодневного тура, нет дат поездки).
   * Без него «дат нет» и «не смогли проверить» снаружи неотличимы (§4.0, #2241).
   */
  availability?: 'open' | 'none' | 'unread';
  /**
   * Когда прочитана занятость этого дня (ISO, UTC) — есть у всякого дня с
   * `availability`, и у `unread` тоже: время попытки. Дата, ответ наличия и
   * время проверки — доказательство места в плане (совет, пересланный
   * владельцем 07.11, принцип 2). Нет времени — места «не подтверждены»:
   * у черновика, собранного до поля, ответ мог устареть как угодно.
   */
  availabilityCheckedAt?: string;
  capacityWarning?: string;
  weatherForecast?: {
    tempMax: number;
    tempMin: number;
    precipMm: number;
    windKmh: number;
    code: number;
    description: string;
  };
  /**
   * Что взять по прогнозу (#3394, п.6) — строка дня, только в пределах
   * прогноза (lib/planner/weather-kit). Нет прогноза — нет строки.
   */
  weatherKit?: string;
  alternatives?: Array<{
    tourId: string;
    title: string;
    price: number;
    discountPercent: number;
  }>;
  qualityScore?: number;
  reasoning?: string; // почему именно этот день/активность рекомендуется данному туристу
}

export interface TripWarning {
  /**
   * `zone_days` — про арифметику календаря: дальняя зона не влезла связкой
   * (переезд + день там + возвращение) либо план кончился не в той зоне.
   * Заведён 27.09 вместе с производителем, иначе это был бы объявленный тип
   * без источника (§10.09).
   *
   * `home_nights` — про допущение в счёте: у местного ночи в Авачинской зоне
   * не посчитаны, потому что план считает их ночами у себя дома. Адреса
   * платформа не знает, поэтому допущение говорится вслух, а не прячется в
   * цифре (§4.0).
   *
   * `tour_dates` — тур с выездами не в дни своего занятия: в план не встал и
   * в смету не вошёл, а назван с датами выезда (волна 3 аудита 07.11, 3.2).
   * Заведён вместе с производителем (`offDaysWarning`).
   *
   * `dates` — дат поездки нет, и план по дням не собран (разбор 14.11,
   * движок-11: пустой план приходил без единого слова о причине). Заведён
   * вместе с производителем в `collectWarnings`.
   */
  type: 'permit' | 'season' | 'safety' | 'children' | 'fitness' | 'duration' | 'weather' | 'license' | 'seasickness' | 'crowd' | 'mchs' | 'zone_days' | 'home_nights' | 'tour_dates' | 'dates';
  severity: 'critical' | 'important' | 'info';
  message: string;
}

export type { PriceBreakdown };

interface ZoneRecommendation {
  zone: ZoneId;
  score: number;
  reason: string;
  bestMonths: number[];
  /**
   * Занятость зоны на даты поездки, 0-100. `null` — НЕ ИЗМЕРЕНА: слотов на
   * эти даты нет вовсе либо запрос не выполнился. Ноль значит «свободно» и
   * только это.
   */
  crowdScore?: number | null;
}

export interface TripRecommendation {
  zones: ZoneRecommendation[];
  days: DayPlan[];
  warnings: TripWarning[];
  priceBreakdown: PriceBreakdown;
  itinerary: string;
  /**
   * Активности, открытые КАТАЛОГОМ на месяц поездки (слоты в продаже), даже
   * если зашитая таблица считает их закрытыми. `null` — каталог спросить не
   * вышло.
   *
   * Отдаётся наружу, чтобы отказ Кузьмича и план судили сезон ОДНИМ ответом.
   * Иначе план соберёт рыбалку в октябре, а отказ в соседней ветке скажет,
   * что в октябре рыбалка не сезон, — два голоса об одном (§10.09).
   */
  catalogueOpen: string[] | null;
  /**
   * Что человек попросил стилем и днями отдыха и что из этого вышло.
   * Есть только когда просьба была (стиль или дни отдыха переданы): без неё
   * ответ движка прежний.
   */
  preferences?: TripPreferences;
  /**
   * Занятия, убранные из плана по возрасту младшего ребёнка (решение
   * владельца 08.10: «убери»). Пусто или нет поля — ничего не убирали.
   */
  childBlocked?: ChildBlocked[];
}

export interface ChildBlocked {
  interest: string;
  minAge: number;
  youngest: number;
  alternative: string | null;
}

// ─── Knowledge base ──────────────────────────────────────────────────────────

const PKC_COORDS: [number, number] = [53.01, 158.65];


export const ZONE_COORDS: Record<ZoneId, [number, number]> = {
  avachinsky: [53.25, 158.75],
  eastern:    [54.80, 160.50],
  northern:   [54.50, 160.27],
  western:    [52.50, 156.50],
  // Курильское озеро (places, 51,4550 / 157,0983).
  southern:   [51.46, 157.10],
};

const ZONE_BEST_MONTHS: Record<ZoneId, number[]> = {
  avachinsky: [6, 7, 8, 9],
  western:    [5, 6, 7, 8, 9],
  eastern:    [7, 8, 9],
  northern:   [6, 7, 8, 9, 10],
  // Медведи на Курильском озере — июль–сентябрь (ACTIVITY_CONSTRAINTS.bears).
  southern:   [7, 8, 9],
};

// ── Zone transport constraints ──────────────────────────────────────────────

export const ZONE_ALLOWED_TRANSPORT: Record<ZoneId, TransportType[]> = {
  avachinsky: ['walking', 'jeep', 'helicopter'],
  western:    ['jeep', 'boat', 'helicopter'],
  eastern:    ['jeep', 'helicopter', 'boat'],
  northern:   ['helicopter'],
  southern:   ['helicopter', 'jeep'],
};

// ── Activity constraints ─────────────────────────────────────────────────────




const INTEREST_TO_ZONES: Record<string, ZoneId[]> = {
  volcano:    ['avachinsky'],
  fishing:    ['western', 'avachinsky'],
  bears:      ['southern'],
  helicopter: ['avachinsky', 'northern'],
  thermal:    ['avachinsky'],
  trekking:   ['avachinsky', 'eastern'],
  snowmobile: ['avachinsky', 'western'],
  sea:        ['avachinsky', 'eastern', 'western'],
  hot_spring: ['avachinsky'],
  geyser:     ['northern'],
  mountain:   ['avachinsky'],
  river:      ['western', 'avachinsky'],
  boat_trip:  ['avachinsky', 'western', 'eastern'],
};

// ── Accommodation by zone ───────────────────────────────────────────────────
//
// Ориентир ночи по зоне и уровню живёт в lib/planner/estimate.ts вместе со
// сметой: смету считает и браузер после правок плана, а этот модуль тянет
// базу и модели (#2304).

// ── Permits by zone ──────────────────────────────────────────────────────────

interface PermitInfo {
  type: 'reserve' | 'border' | 'license';
  name: string;
  /** Что сказать сверх названия — только с источником, иначе пусто. */
  note: string;
}

/*
 * Сроков оформления («за 30 дней», «за 14 дней») здесь больше нет (20.11,
 * #3552 п.6): у чисел не было источника, а турист видел их критическим
 * предупреждением. Требование разрешения остаётся; сроки называет тот, кто
 * его выдаёт, — оператор тура или заповедник. Сопровождение сотрудником
 * заповедника — по правилам пребывания (KRONOKI_ESCORT, lib/seo/query-landings).
 */
const ZONE_PERMITS: Partial<Record<ZoneId, PermitInfo[]>> = {
  northern: [
    { type: 'reserve', name: 'Кроноцкий государственный заповедник',
      note: `Долина гейзеров, кальдера Узон. ${KRONOKI_ESCORT}` },
  ],
  // Курильское озеро — в южной зоне (#3394 п.3); до 19.11 эта строка стояла
  // у Восточной, где озера нет.
  southern: [
    { type: 'reserve', name: 'Южно-Камчатский федеральный заказник',
      note: `Для посещения Курильского озера. ${KRONOKI_ESCORT}` },
  ],
  eastern: [
    { type: 'border', name: 'Пограничная зона ФСБ',
      note: 'Мыс Лопатка и части восточного побережья.' },
  ],
};

/** Срок оформления разрешения не записан — одна фраза на план и справку. */
const PERMIT_TERM_UNKNOWN = 'Срок оформления у нас не записан — уточните у оператора тура заранее.';

/**
 * Разрешения зон: для зон плана — критично, для зон-кандидатов вне плана —
 * одной справочной строкой (решение владельца 27.09). Сроков оформления нет:
 * у прежних чисел не было источника (#3552 п.6, 20.11).
 */
export function zonePermitWarnings(plannedZones: ReadonlySet<ZoneId>, candidateZones: readonly ZoneId[]): TripWarning[] {
  const warnings: TripWarning[] = [];
  // ── Разрешения: критично — только для зон ПЛАНА ──
  for (const zone of plannedZones) {
    const permits = ZONE_PERMITS[zone];
    if (!permits) continue;
    for (const p of permits) {
      warnings.push({
        type: 'permit', severity: 'critical',
        message: `${ZONE_NAMES[zone]}: требуется ${p.name}. ${PERMIT_TERM_UNKNOWN} ${p.note}`.trim(),
      });
    }
  }

  // ── Требования зон, которые в план НЕ вошли ──
  //
  // Решение владельца 27.09: показать, но без веса «critical» и одной справочной
  // строкой. Совсем молчать нельзя: человек может добавить такую зону руками
  // или спросить оператора, и тогда разрешение на погранзону — новость,
  // которую лучше узнать сейчас. Но и пугать требованиями к поездке, которой
  // нет, нельзя: критическое предупреждение не по делу обесценивает все
  // остальные.
  const notPlanned = [...new Set(candidateZones)].filter((z) => !plannedZones.has(z));
  const extraPermits = notPlanned.flatMap((zone) =>
    (ZONE_PERMITS[zone] ?? []).map((p) => `${ZONE_NAMES[zone]} — ${p.name}`),
  );
  if (extraPermits.length > 0) {
    warnings.push({
      type: 'permit', severity: 'info',
      message: `Если захотите добавить зоны, которых нет в этом плане, им нужны свои разрешения: ${extraPermits.join('; ')}.`,
    });
  }
  return warnings;
}

// ─── Database helpers ────────────────────────────────────────────────────────

interface RouteFromDB {
  id: string;
  title: string;
  lat: number;
  lng: number;
  zone: string;
  activity_type: string;
  location_type: string;
}

/**
 * Маршруты зоны под активность. `null` — спросить не вышло (см. шапку
 * `fetchRealToursForZone`): «не смогли» не равно «маршрутов нет».
 */
async function fetchRoutesForZone(zone: ZoneId, activityType: string, limit: number = 5): Promise<RouteFromDB[] | null> {
  try {
    const { rows } = await pool.query<RouteFromDB>(
      `SELECT id, title, lat, lng, ${plannerZoneSql('agent_route_knowledge')} AS zone, activity_type, location_type
       FROM agent_route_knowledge
       WHERE ${plannerZoneSql('agent_route_knowledge')} = $1 AND activity_type = $2 AND is_visible = TRUE
         AND lat IS NOT NULL AND lng IS NOT NULL
       ORDER BY RANDOM() LIMIT $3`,
      [zone, activityType, limit]
    );
    return rows;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[planner] маршруты зоны не прочитались (${zone}/${activityType}):`, message);
    return null;
  }
}

// ─── Safety alerts ────────────────────────────────────────────────────────────

export interface SafetyAlert {
  id: string;
  zone: string;
  severity: 'critical' | 'important' | 'info';
  title: string;
  message: string;
  source: string;
}

interface SafetyAlertRow {
  id: string;
  zone: string;
  severity: string;
  title: string;
  message: string;
  source: string;
}

/**
 * Активные предупреждения безопасности из БД.
 *
 * Пустой список при ОТКАЗЕ запроса — самая дорогая подмена на платформе:
 * планировщик подмешивает эти предупреждения в рекомендации, и «не смог
 * прочитать» превращается в «в этой зоне всё спокойно». Человек получает
 * маршрут туда, откуда, возможно, сейчас не выехать.
 *
 * Отказ по-прежнему не роняет планирование — но молчать о нём нельзя: имя
 * проверки и SQLSTATE идут в лог (§4.0). 23.08 выяснилось, что таблицу
 * вдобавок никто не ЗАПОЛНЯЛ: приёмник появился только тогда
 * (/api/cron/safety-alert), а до него слой предупреждений был пуст и
 * выглядел работающим.
 */
/** Число одно на платформу — lib/safety/alert-horizon. */
export { UNDATED_ALERT_HORIZON_DAYS };

/**
 * Тревоги безопасности на даты поездки. `null` — прочитать не вышло: это не
 * «тревог нет» (§4.0), и план говорит об этом строкой (SAFETY_ALERTS_UNREAD_NOTE).
 */
async function fetchSafetyAlerts(arrivalDate?: string, departureDate?: string): Promise<SafetyAlert[] | null> {
  try {
    const params: string[] = [];
    let dateFilter = '';
    if (arrivalDate && departureDate) {
      params.push(arrivalDate, departureDate, String(UNDATED_ALERT_HORIZON_DAYS));
      // Без срока окончания тревога — снимок обстановки на день публикации,
      // а не прогноз. «Проезд перекрыт» от 23.08 выводился в плане на июль
      // 2027 (аудит MCP 29.09). Такая тревога идёт только в план поездки,
      // начинающейся в ближайшие UNDATED_ALERT_HORIZON_DAYS дней; у датированной —
      // её собственный срок, как прежде.
      //
      // И только пока сама не устарела (03.10): та же сводка 23.08 в октябре
      // проходила это условие — поездка «в ближайшие две недели» есть всегда,
      // а возраст тревоги не спрашивался вовсе.
      dateFilter = `AND (active_until >= $1::date
                         OR (active_until IS NULL
                             AND $1::date <= CURRENT_DATE + $3::int
                             AND active_from > NOW() - make_interval(days => $3::int)))
                    AND active_from <= $2::date`;
    }
    const { rows } = await pool.query<SafetyAlertRow>(
      `SELECT id, zone, severity, title, message, source
       FROM safety_alerts
       WHERE is_active = TRUE ${dateFilter}
       ORDER BY severity = 'critical' DESC, created_at DESC
       LIMIT 10`,
      params
    );
    return rows as SafetyAlert[];
  } catch (err) {
    const code = (err as { code?: string } | null)?.code ?? 'unknown';
    console.error(
      `[planner] предупреждения безопасности не прочитаны, SQLSTATE ${code} — ` +
      'рекомендации строятся БЕЗ них',
    );
    return null;
  }
}

/**
 * Строка плана, когда тревоги безопасности не прочитались. До 07.11 отказ
 * писался только в лог, и план выглядел как «тревог нет» — для человека и
 * для агента одинаково (аудит планировщика 07.11, S1). У сводок МЧС такая
 * строка была (MCHS_UNREAD_NOTE), у тревог платформы — нет.
 */
export const SAFETY_ALERTS_UNREAD_NOTE =
  'Тревоги безопасности платформы не прочитаны — план собран без них, и называть его дни безопасными нельзя. Обстановку проверьте ближе к выезду; экстренный вызов — 112.';

/**
 * Имя активности и уровень подготовки словами — для текста предупреждений.
 * До 29.09 в них стоял ключ движка: «volcano: требуется уровень "active", у
 * вас "moderate"» уходило туристу и агентам MCP как есть (аудит MCP 29.09).
 * Словарь активностей один (ACTIVITY_NAMES), второй перевод разошёлся бы.
 */
function activityLabel(interest: string): string {
  const name = ACTIVITY_NAMES[interest] ?? interest;
  return name.charAt(0).toLocaleUpperCase('ru-RU') + name.slice(1);
}

const FITNESS_WORDS: Record<FitnessLevel, string> = {
  beginner: 'начальная',
  moderate: 'средняя',
  active: 'хорошая',
};

// ─── Core engine ─────────────────────────────────────────────────────────────

/*
 * Сезон активности. Правило — `inSeasonIn` (lib/planner/trip-season): с 14.11
 * сезон судится по месяцу КАЖДОГО дня поездки, а не по месяцу прилёта.
 *
 * Два свидетеля, и они не равнозначны:
 *   — таблица движка (`ACTIVITY_CONSTRAINTS.months`) — ПОЛ. Она несёт не
 *     только коммерцию, но и безопасность: «снег на тропах тает к середине
 *     июня». Снимать её нельзя;
 *   — каталог (`catalogueOpen`) — открытые слоты этого месяца. Это ДЕЙСТВИЕ
 *     оператора, а не его описание, и оно окно только расширяет.
 *
 * Замер 20.09: семь живых туров из восьми рыболовные, один — «Осенняя
 * рыбалка (октябрь-ноябрь)», а `fishing.months` = [6,7,8,9]. Пол один, без
 * каталога, отказывал туристу в том, что оператор продаёт.
 *
 * `catalogueOpen === null` — каталог спросить не вышло. Тогда действует один
 * пол, и вызывающий обязан сказать об этом словами.
 */

/** Активности, открытые ТОЛЬКО каталогом: расхождение, которое надо назвать. */
function openedByCatalogueOnly(
  interests: string[], month: number, catalogueOpen: Set<string> | null,
): string[] {
  if (!catalogueOpen) return [];
  return interests.filter(
    (i) => ACTIVITY_CONSTRAINTS[i] && !ACTIVITY_CONSTRAINTS[i].months.includes(month) && catalogueOpen.has(i),
  );
}

/**
 * Месяц прилёта — из строки даты, без часового пояса сервера (разбор 14.11,
 * движок-17). Дат нет — текущий месяц по Камчатке. Сезон занятий судит не он,
 * а `TripSeason` по дате каждого дня (lib/planner/trip-season).
 */
function getMonth(profile: TripProfile): number {
  return monthOfIsoDate(profile.arrivalDate) ?? monthOfIsoDate(kamchatkaToday()) ?? 1;
}

/** «1 день / 2 дня / 5 дней» — счёт в предупреждении читает человек. */
function pluralDays(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 14) return 'дней';
  switch (n % 10) {
    case 1: return 'день';
    case 2: case 3: case 4: return 'дня';
    default: return 'дней';
  }
}

/**
 * Сколько КАЛЕНДАРНЫХ ДНЕЙ в поездке, считая и первый, и последний.
 *
 * ── Что было до 27.09 ─────────────────────────────────────────────────────
 *
 * Возвращалась разница дат, то есть число НОЧЕЙ, а называлось днями. Прогон
 * на 10-17 июля давал семь дней, и последним днём плана — днём с подписью
 * «Сборы утром. Трансфер в аэропорт, вылет днём» — оказывалось 16 июля. Рейс
 * у человека 17-го.
 *
 * Цена этой ошибки считается по-разному в трёх местах:
 *
 *   • последняя строка плана читается как день рейса и указывала НЕ НА ТУ
 *     дату — ровно тот же сорт неправды, что и день прилёта в плане жителя
 *     края;
 *   • последний календарный день поездки не планировался вовсе: человек
 *     терял один день из каждой поездки;
 *   • `trip_days` уходит в лид оператору (`source_data`), и оператор читал
 *     «7 дней» о восьмидневной поездке.
 *
 * Равные даты — это ОДИН день, а не ноль: житель края выезжает утром и
 * возвращается вечером, и такая поездка законна (решение владельца 27.09 про
 * местных туристов).
 */
function getTripDays(profile: TripProfile): number {
  if (!profile.arrivalDate || !profile.departureDate) return 0;
  return tripCalendarDays(profile.arrivalDate, profile.departureDate);
}

function hasYoungChildren(profile: TripProfile): boolean {
  return profile.children.some(age => age < 10);
}

function youngestChild(profile: TripProfile): number | null {
  if (profile.children.length === 0) return null;
  return Math.min(...profile.children);
}

/**
 * Какие интересы идут в план семьи, а какие убираются по возрасту (решение
 * владельца 08.10: «убери»).
 *
 * До этого день 12+ (восхождение на вулкан) ставился в план семьи с
 * шестилетним ребёнком, а возраст звучал только предупреждением «Детям < 12:
 * альтернатива» на самом дне. План по построению обещал день, на который
 * половину группы не пустят. Теперь такой интерес в план не идёт вовсе,
 * причина и альтернатива называются (`childBlocked`), а освободившиеся дни
 * планер заполняет так же, как любые другие.
 *
 * Порог — `minChildAge` из `ACTIVITY_CONSTRAINTS`, своего здесь нет. Детей
 * нет — ничего не убирается.
 */
export function splitByChildAge(
  interests: readonly string[], youngest: number | null,
): { allowed: string[]; blocked: ChildBlocked[] } {
  if (youngest === null) return { allowed: [...interests], blocked: [] };
  const allowed: string[] = [];
  const blocked: ChildBlocked[] = [];
  for (const interest of interests) {
    const c = ACTIVITY_CONSTRAINTS[interest];
    if (c && youngest < c.minChildAge) {
      blocked.push({ interest, minAge: c.minChildAge, youngest, alternative: c.childAlternative ?? null });
    } else {
      allowed.push(interest);
    }
  }
  return { allowed, blocked };
}

/**
 * Окно дат поездки для отбора туров зоны: «ближайший выезд» правила 1в — в
 * днях поездки (аудит 07.11, E5). Дат нет — окна нет, порядок как у витрин.
 */
function tripWindow(profile: TripProfile): { from: string; to: string } | null {
  return profile.arrivalDate && profile.departureDate ? { from: profile.arrivalDate, to: profile.departureDate } : null;
}

function groupSize(profile: TripProfile): number {
  return profile.adults + profile.children.length;
}

// ── Warnings collector ──────────────────────────────────────────────────────

/**
 * Предупреждения, выведенные из данных о здоровье (подвижность, заметки о
 * здоровье). Сведения о здоровье — особая категория ПД; модели у нас
 * зарубежные, значит в промпт они не уходят ни текстом, ни пересказом
 * (решение владельца 26.09, §8). Человеку они показываются как прежде —
 * метка живёт вне объекта и в ответ API не попадает.
 */
const HEALTH_DERIVED = new WeakSet<TripWarning>();

/**
 * Тексты тех же предупреждений. С 23.11 «Подробная программа» зовётся
 * отдельным роутом: предупреждения едут в браузер и обратно новыми
 * объектами, тождество WeakSet через JSON не переживает. Поэтому признак —
 * ещё и сам текст (ревью безопасности #3743).
 */
const HEALTH_WARNING_TEXT = {
  wheelchair: 'Доступность мест и туров для коляски у нас не записана. Спросите оператора до заявки.',
  limited: 'План не подобран под ограниченную подвижность: в нём могут быть долгие переходы и подъёмы. Уточните нагрузку у оператора до заявки.',
} as const;
/**
 * Слова до 25.12. Обещали подбор, которого движок не делает, и доступность,
 * которой нет в данных; новые планы их не несут. Сохранённый раньше план или
 * открытая вкладка ещё пришлют их в «Подробную программу» — узнаём и не
 * отдаём модели.
 */
const RETIRED_HEALTH_TEXTS = [
  'Камчатка имеет крайне ограниченную безбарьерную инфраструктуру. Доступные варианты: термальные источники Паратунки, обзорные вертолётные экскурсии.',
  'Ограниченная подвижность: маршруты адаптированы, исключены многочасовые переходы и крутые подъёмы.',
];
const HEALTH_TEXTS = new Set<string>([...Object.values(HEALTH_WARNING_TEXT), ...RETIRED_HEALTH_TEXTS]);

/** Выведено из данных о здоровье — в промпт модели не идёт. */
export function isHealthDerivedWarning(w: TripWarning): boolean {
  return HEALTH_DERIVED.has(w) || HEALTH_TEXTS.has(String(w.message ?? '').trim());
}

function collectWarnings(
  profile: TripProfile,
  zones: ZoneRecommendation[],
  tripDays: number,
  alerts: SafetyAlert[] = [],
  /** Сезон поездки по месяцам (lib/planner/trip-season). */
  season: TripSeason,
  /**
   * Зоны ГОТОВОГО плана. Требования (разрешения, удалённость) относятся к ним,
   * а не к зонам-кандидатам: человек не должен читать «нужна погранзона ФСБ»
   * про зону, куда поездка не идёт.
   */
  plannedZones: Set<ZoneId>,
  /** В план встал резервный день на нелётную погоду (он ставится, только если влез). */
  bufferDayPlanned: boolean = false,
  /**
   * В плане есть вертолётный день (разбор 14.11, движок-7/13): строка о
   * нелётной погоде и резерве — про план, а не про просьбу. Вертолёта в плане
   * нет (вне сезона, «Сам», не по возрасту) — нет и строки.
   */
  heliDayPlanned: boolean = true,
  /**
   * Занятия, у которых в плане есть день (разбор 14.11, движок-13). Строки о
   * подготовке, вертолёте и медведях — про план, а не про просьбу: рядом с
   * «Вулканы: в план не вошло» стояло «Вулканы: нужна хорошая подготовка».
   * Не передано — судится вся просьба, как раньше.
   */
  servedInterests?: ReadonlySet<string>,
): TripWarning[] {
  const warnings: TripWarning[] = [];
  const youngest = youngestChild(profile);
  const inPlan = (i: string) => servedInterests === undefined || servedInterests.has(i);

  // ── МЧС / safety alerts ───────────────────────────────────────────────────
  for (const alert of alerts) {
    // Тревога — про зоны, куда план пошёл, а не про зоны-кандидаты (аудит
    // 07.11, S4): тревога о зоне, которой в плане нет, — шум в «Важно».
    // Южная зона плана получает и тревоги Западной (alertZonesOf, #3394 п.3).
    const zoneMatch = alert.zone === 'all' || [...plannedZones].some((z) => alertZonesOf(z).includes(alert.zone as ZoneId));
    if (zoneMatch) {
      warnings.push({
        type: 'mchs',
        severity: alert.severity as TripWarning['severity'],
        message: `[${alert.source}] ${alert.title}: ${alert.message}`,
      });
    }
  }

  // ── Seasickness ───────────────────────────────────────────────────────────
  if (profile.seasickness) {
    const boatRequired = profile.interests.filter(i => ACTIVITY_CONSTRAINTS[i]?.requiredTransport === 'boat');
    const boatOptional = profile.interests.filter(i => {
      const c = ACTIVITY_CONSTRAINTS[i];
      return c && c.allowedTransports.includes('boat') && c.requiredTransport !== 'boat';
    });

    if (boatRequired.length > 0) {
      warnings.push({
        type: 'seasickness', severity: 'critical',
        // Занятие словами, а не ключом движка («"boat_trip" требует катера»,
        // разбор планера 14.11, движок-15).
        message: `Морская болезнь: ${boatRequired.map((i) => `«${ACTIVITY_NAMES[i] ?? i}»`).join(', ')} — выход на катере. Прибрежные прогулки и наблюдение с берега заменят морские выходы. Уточните с оператором.`,
      });
    }
    if (boatOptional.length > 0) {
      warnings.push({
        type: 'seasickness', severity: 'important',
        message: `Морская болезнь учтена: рыбалка и речные маршруты скорректированы на береговые и джип-варианты.`,
      });
    }
    // If significant sea activities
    if (profile.interests.some(i => ['boat_trip', 'sea'].includes(i))) {
      warnings.push({
        type: 'seasickness', severity: 'important',
        message: 'Авачинская бухта и побережье доступны без морских выходов: пешие маршруты, смотровые площадки, маяки.',
      });
    }
  }

  // Без дат дней нет вовсе: сезон, места туров и переезды считаются по датам.
  if (tripDays <= 0) {
    warnings.push({
      type: 'dates', severity: 'critical',
      message: 'Даты поездки не указаны — план по дням не собран: сезон занятий и места в турах считаются по датам. Укажите даты прилёта и отъезда.',
    });
  }

  // Min trip duration
  //
  // Довод про короткую поездку у приезжего и у местного РАЗНЫЙ, а не один с
  // поправкой. Приезжему мало пяти дней, потому что два из них съедает
  // самолёт и джетлаг; местному эти два дня никто не отнимает, и «мало» у
  // него значит другое — погода на Камчатке переносит выход, и запаса дней
  // нет. Читать про «перелёт 8-9 часов из Москвы» жителю Петропавловска —
  // ровно тот же сорт неправды, что день прилёта в его плане (27.09).
  // Порог в КАЛЕНДАРНЫХ днях. Прежние `< 5` считались по ночам, то есть
  // срабатывали на поездке короче шести календарных дней; `< 6` — тот же
  // рубеж в новых единицах, а не новое решение о длине поездки.
  if (tripDays > 0 && tripDays < 6) {
    warnings.push({
      type: 'duration', severity: 'important',
      message: asTripOrigin(profile.tripOrigin) === 'local'
        ? `${tripDays} ${pluralDays(tripDays)} — короткая поездка: погода на Камчатке переносит выходы, и запасного дня в плане нет. Если выход сорвётся, заменить его будет нечем.`
        : `${tripDays} ${pluralDays(tripDays)} — очень мало для Камчатки. Перелёт 8-9 часов из Москвы + джетлаг (UTC+12). Рекомендуем минимум 7 дней.`,
    });
  }

  // Season warnings per activity
  for (const interest of profile.interests) {
    const c = ACTIVITY_CONSTRAINTS[interest];
    if (!c) continue;
    if (!inTripSeason(season, interest)) {
      warnings.push({
        type: 'season', severity: 'critical',
        // Без дат период никто не выбирал: сезон судится по текущему месяцу,
        // и так и сказано (движок-11).
        message: (profile.arrivalDate
          ? `${activityLabel(interest)}: недоступно в выбранный период. ${c.seasonNote ?? ''}`
          : `${activityLabel(interest)}: в ${monthsInWords(season.months)} не сезон — даты не указаны, сезон считал по текущему месяцу. ${c.seasonNote ?? ''}`).trim(),
      });
      continue;
    }
    // Поездка захватывает месяц вне сезона (разбор 14.11): в эти дни занятия
    // в плане нет — по дате дня, а не по месяцу прилёта.
    const out = monthsOutOfSeason(season, interest);
    if (out.length > 0) {
      warnings.push({
        type: 'season', severity: 'important',
        message: `${activityLabel(interest)}: в ${monthsInWords(out)} не сезон — в эти дни поездки этого занятия в плане нет. ${c.seasonNote ?? ''}`.trim(),
      });
    }
  }

  // Children constraints
  if (youngest !== null) {
    for (const interest of profile.interests) {
      const c = ACTIVITY_CONSTRAINTS[interest];
      if (!c) continue;
      if (youngest < c.minChildAge) {
        const alt = c.childAlternative ? ` Альтернатива: ${c.childAlternative}` : '';
        // Сезон, если он тоже снимает это занятие, — в той же строке: одна
        // причина не прячет другую (23.11). Отдельная строка сезона ниже остаётся.
        const seasonBit = !inTripSeason(season, interest) ? ' В выбранный период это занятие ещё и не в сезоне.' : '';
        warnings.push({
          type: 'children', severity: 'important',
          message: `${activityLabel(interest)}: в план не вошло — минимальный возраст ${c.minChildAge} лет, младшему ${youngest}.${alt}${seasonBit}`,
        });
      }
    }
  }

  // Fitness
  for (const interest of profile.interests) {
    const c = ACTIVITY_CONSTRAINTS[interest];
    if (!c || !inPlan(interest)) continue;
    const levels: FitnessLevel[] = ['beginner', 'moderate', 'active'];
    if (levels.indexOf(c.fitnessRequired) > levels.indexOf(profile.fitnessLevel)) {
      warnings.push({
        type: 'fitness', severity: 'important',
        // «В расчёте плана», а не «у вас указана»: в чате, MCP и на готовых
        // страницах подготовку никто не называл — движок берёт среднюю, и
        // «у вас указана средняя» модель пересказывала как слова человека
        // (ai-debug run 24, 07.11).
        message: `${activityLabel(interest)}: нужна ${FITNESS_WORDS[c.fitnessRequired]} подготовка, в расчёте плана — ${FITNESS_WORDS[profile.fitnessLevel]}. ${c.safetyNotes?.[0] ?? ''}`.trim(),
      });
    }
  }

  warnings.push(...zonePermitWarnings(plannedZones, zones.map((z) => z.zone)));

  // Fishing license
  if (profile.interests.includes('fishing')) {
    warnings.push({
      type: 'license', severity: 'important',
      message: 'Рыбалка: требуется рыболовная путёвка. Правила зависят от реки и вида рыбы. Оформляет оператор.',
    });
  }

  // Helicopter weather buffer
  const heliActivities = profile.interests.filter(i => {
    const c = ACTIVITY_CONSTRAINTS[i];
    return c?.requiredTransport === 'helicopter';
  });
  if (heliActivities.length > 0 && heliDayPlanned) {
    // Виды — словами, не ключами движка: в строке стояло «(helicopter)»
    // (независимая проверка 07.11). Сами «вертолётные экскурсии» в скобках
    // не повторяются.
    const heliWhat = heliActivities.filter((i) => i !== 'helicopter' && inPlan(i)).map((i) => ACTIVITY_NAMES[i] ?? i);
    warnings.push({
      type: 'weather', severity: 'important',
      // «Запасной день добавлен» — только когда он добавлен: резервный день
      // встаёт, лишь если влез до отъезда (аудит планировщика 07.11, E10).
      message: `Вертолётные экскурсии${heliWhat.length > 0 ? ` (${heliWhat.join(', ')})` : ''}: 30-50% рейсов отменяют из-за тумана. `
        + (bufferDayPlanned
          ? 'В план добавлен запасной день.'
          : 'Запасного дня в плане нет — если рейс отменят, перенести экскурсию будет некуда. Добавьте день к поездке.'),
    });
  }

  // Safety for remote areas
  // Удалённость — свойство зон ПЛАНА: предупреждать об отсутствии связи там,
  // куда человек не едет, значит приучать пропускать это предупреждение.
  const remoteZones = [...plannedZones].filter(z => z !== 'avachinsky');
  if (remoteZones.length > 0) {
    warnings.push({
      type: 'safety', severity: 'info',
      message: 'Удалённые зоны: нет сотовой связи, нет дорог. Рекомендуется спутниковый телефон и опытный гид.',
    });
  }

  // Bear safety
  if (profile.interests.some(i => ['bears', 'fishing', 'trekking'].includes(i) && inPlan(i))) {
    warnings.push({
      type: 'safety', severity: 'info',
      message: 'Территория медведей. Гид с фальшфейером обязателен. Перцовый спрей рекомендован.',
    });
  }

  // Health / mobility warnings
  //
  // Выведены из данных о здоровье — и потому помечаются: в промпт модели
  // (зарубежной, §8 / 152-ФЗ) они не уходят. См. HEALTH_DERIVED.
  if (profile.mobilityLevel === 'wheelchair') {
    const w: TripWarning = {
      type: 'safety', severity: 'critical',
      message: HEALTH_WARNING_TEXT.wheelchair,
    };
    HEALTH_DERIVED.add(w);
    warnings.push(w);
  } else if (profile.mobilityLevel === 'limited') {
    const w: TripWarning = {
      type: 'fitness', severity: 'important',
      message: HEALTH_WARNING_TEXT.limited,
    };
    HEALTH_DERIVED.add(w);
    warnings.push(w);
  }

  // Large group advisory
  const gs = groupSize(profile);
  if (gs >= 8) {
    warnings.push({
      type: 'season', severity: 'important',
      message: `Группа ${gs} человек — ограниченная вместимость на многих турах. Рекомендуем бронировать за 14+ дней.`,
    });
  }

  return warnings;
}

// ── Zone scoring ─────────────────────────────────────────────────────────────

async function scoreZones(
  profile: TripProfile,
  cache: PlannerCache,
  /** Сезон поездки по месяцам (lib/planner/trip-season). */
  season: TripSeason,
): Promise<ZoneRecommendation[]> {
  const scores: Record<string, number> = {};
  /** Занятость зоны на даты поездки; `null` — не измерена (§4.0). */
  const crowd: Partial<Record<ZoneId, number | null>> = {};

  for (const interest of profile.interests) {
    const c = ACTIVITY_CONSTRAINTS[interest];
    if (!c) continue;
    if (!inTripSeason(season, interest)) continue;
    for (const zone of c.bestZones) {
      scores[zone] = (scores[zone] ?? 0) + 25;
    }
  }

  // Penalize off-season zones
  for (const [zone, months] of Object.entries(ZONE_BEST_MONTHS)) {
    if (!season.months.some((m) => months.includes(m))) {
      scores[zone] = Math.max(0, (scores[zone] ?? 0) - 15);
    }
  }

  // If children < 8 and northern is scored, reduce (geyser minAge=8)
  const youngest = youngestChild(profile);
  if (youngest !== null && youngest < 8 && scores['northern']) {
    scores['northern'] = Math.max(0, scores['northern'] - 20);
  }

  // Seasickness: penalize zones with mandatory boat access
  if (profile.seasickness) {
    scores['western'] = Math.max(0, (scores['western'] ?? 0) - 15);
  }

  // Reality boosts: prefer zones with real operator tours + good ratings
  for (const zone of Object.keys(scores) as ZoneId[]) {
    if ((scores[zone] ?? 0) <= 0) continue;
    const primaryInterest = profile.interests[0] ?? 'trekking';
    const realTours = await fetchRealToursForZone(zone, primaryInterest, 3, cache, tripWindow(profile));
    // `null` — не смогли спросить. Ни надбавки, ни штрафа: зона не становится
    // хуже оттого, что про неё не удалось узнать. Трактовать отказ как
    // «туров нет» значило бы уводить план из зоны по выдуманной причине.
    if (realTours && realTours.length > 0) {
      scores[zone] = (scores[zone] ?? 0) + 10;
      const avgRating = realTours.reduce((s, t) => s + t.operatorRating, 0) / realTours.length;
      if (avgRating >= 4.0) {
        scores[zone] = (scores[zone] ?? 0) + 5;
      }
    }
    // Capacity check: penalize overloaded zones.
    //
    // Занятость запоминается и уходит наружу меткой зоны (`crowdScore`):
    // до 27.09 она считалась здесь, штрафовала оценку и терялась, а на экран
    // шёл захардкоженный ноль — метка «загружено / умеренно» не могла
    // зажечься ни при какой заполненности (§10.09: потребитель на экране был,
    // производителя не было).
    //
    // `null` — не измерено, и штрафовать за него нельзя: «слотов на эти даты
    // нет» не то же, что «зона переполнена».
    if (profile.arrivalDate && profile.departureDate) {
      const cap = await fetchZoneCapacity(zone, profile.arrivalDate, profile.departureDate, cache);
      crowd[zone] = cap.utilizationPercent;
      if (cap.utilizationPercent !== null && cap.utilizationPercent > 80) {
        scores[zone] = Math.max(0, (scores[zone] ?? 0) - 10);
      }
    }
  }

  // Все зоны с баллом, без потолка (разбор 14.11, движок-5): `.slice(0, 3)`
  // молча отрезал четвёртую — 21 день, гейзеры с туром на каждый день, а
  // Северной зоны в плане нет, пять свободных дней и в «Важно» ложное «тура
  // не нашли». Хватит ли дней на зону, решает раскладка ниже — и говорит,
  // если не хватило (zone-leg, «зона не вошла: нужно N дней»).
  return Object.entries(scores)
    .filter(([, s]) => s > 0)
    .sort(([, a], [, b]) => b - a)
    .map(([zone, score]) => ({
      zone: zone as ZoneId,
      score: Math.min(100, score),
      reason: `${profile.interests.filter(i => ACTIVITY_CONSTRAINTS[i]?.bestZones.includes(zone as ZoneId)).join(', ')}`,
      bestMonths: ZONE_BEST_MONTHS[zone as ZoneId] ?? [],
      // Настоящая занятость зоны из реальных броней; `null` — не измерена.
      crowdScore: crowd[zone as ZoneId] ?? null,
    }));
}

// ── Day plan generator ──────────────────────────────────────────────────────

/**
 * Дни плана и то, чего мы про них НЕ узнали.
 *
 * `unchecked` — пары «зона / активность», по которым запрос к каталогу не
 * выполнился. Без этого списка недобор дней объяснялся бы сезоном всегда, в
 * том числе когда причина другая и неизвестная (§4.0).
 */
interface DayPlanResult {
  days: DayPlan[];
  unchecked: string[];
  /** Туры, чья длительность не заполнена: поставлены одним днём. */
  spanUnknown: string[];
  /** Туры, не поместившиеся в срок: пропущены целиком, а не урезаны. */
  tooLong: string[];
  /**
   * Туры, под которые блок зоны растянут сверх раскладки: ни один тур зоны в
   * её блок не влезал, а поездка вмещала тур целиком (08.10).
   */
  extendedForTour: Array<{ title: string; span: number; zone: ZoneId; planned: number }>;
  /** Места, не предложенные из-за природоохранного лимита на даты поездки. */
  overLimit: string[];
  /** Как исполнены стиль и дни отдыха; пусто, если просьбы не было. */
  preferenceNotes: PreferenceNote[];
  /** Маршруты, не поставленные днём «сам», — с причиной (любой стиль). */
  selfSkipped: string[];
  /** Проверка безопасности мест не выполнилась хотя бы раз. */
  selfSafetyUnchecked: boolean;
  /**
   * Зоны, не вошедшие в план: связка «переезд + день там + возвращение» не
   * влезла в остаток дней. С числами, чтобы предупреждение было проверяемым.
   */
  skippedLegs: Array<{ zone: ZoneId; cost: ZoneLegCost; daysLeft: number; interests: string[] }>;
  /**
   * План кончился в чужой зоне, а дня на возвращение не нашлось. По
   * построению не должно случаться (день зарезервирован при входе) — поэтому
   * это самопроверка, а не штатный исход: молчание здесь и было дефектом.
   */
  returnLegMissing: ZoneId | null;
  /**
   * Туры, которым не нашлось дня поездки с выездом (волна 3 аудита 07.11,
   * 3.2): даты выезда в окне поездки или пусто — выездов в окне нет. Такой
   * тур в план не встаёт и в смету не идёт, но называется.
   */
  offDays: Array<{ title: string; dates: string[]; interest?: string; zone?: ZoneId }>;
  /** Туры без календаря вне сезонного ориентира: в план не ставились (23.11). */
  offSeasonSkipped?: string[];
  /** Дни одной категории сверх правила разнообразия: названы, не поставлены (23.11). */
  varietySkipped?: string[];
  /** Закрытие парка, окно места, возраст — почему тур не встал (PDF 23.11). */
  gateNotes?: Array<{ type: 'children' | 'season'; message: string }>;
  /** Туры с выездами в календаре, не вставшие в план: ими заполняются пустые дни. */
  fillPool?: Array<{ tourId: string; title: string; dates: string[]; interest: string; zone: ZoneId }>;
  /**
   * Почему интерес остался без дня — по интересу (разбор 08.11). До этого
   * причина была одна на все случаи, «дня для неё не нашлось», и печаталась
   * при свободном дне в плане: туры длиннее поездки, без мест и без выезда в
   * эти дни назывались только по названию тура, а к интересу не привязывались.
   */
  missReasons: Record<string, string[]>;
  /**
   * Зоны, куда «с оператором» ехать не за чем: ни у одного интереса блока
   * нет тура этой зоны (разбор 08.11: два дня дороги ради дня без тура).
   */
  skippedNoTour: Array<{ zone: ZoneId; interests: string[] }>;
  /**
   * Дорога до места тура (аудит дорог 22.11, lib/planner/road-reach):
   * однодневные туры дальше порога — не поставлены, с числом; до места нет
   * дороги в графе; граф не ответил. Нет поля — проверки не было.
   */
  roadNotes?: { farTours: string[]; noRoad: string[]; unread: string[] };
}

/**
 * Почему интерес остался без дня — словами (разбор 08.11). Причины по
 * интересу — первыми; нет их, а свободный день в плане есть, — «дня не
 * нашлось» было бы неправдой, и сказано, что не нашлось тура или маршрута.
 */
export function unservedInterestMessage(name: string, reasons: readonly string[], hasFreeDay: boolean): string {
  if (reasons.length > 0) {
    return `Интерес «${name}» в этот план не вошёл: ${listShort([...reasons])}. Сдвиньте даты или добавьте дни — тогда соберём заново.`;
  }
  if (hasFreeDay) {
    return `Интерес «${name}» в этот план не вошёл: подходящего тура или маршрута в ваши даты не нашли — свободный день в плане есть. `
      + 'Сдвиньте даты или добавьте другой интерес — тогда соберём заново.';
  }
  return `Интерес «${name}» в этот план не вошёл: дня для него не нашлось. Добавьте день к поездке или уберите другой интерес — тогда соберём заново.`;
}

/** День отдыха по просьбе человека (не автоматический после тяжёлого дня). */
const REQUESTED_REST_TEXT = 'Вы просили день без активностей: выспаться, горячие источники, прогулка рядом с жильём.';

/** День отдыха по просьбе человека (а не пустой слот). */
function isRequestedRestDay(d: DayPlan): boolean {
  return d.type === 'rest' && d.title === 'День отдыха' && d.description === REQUESTED_REST_TEXT;
}

function requestedRestDay(day: number, zone: ZoneId): DayPlan {
  return {
    day, type: 'rest', zone,
    title: 'День отдыха',
    description: REQUESTED_REST_TEXT,
    activityType: 'hot_spring',
    priceFrom: 0, priceTo: 0,
    coords: zone === 'avachinsky' ? PKC_COORDS : ZONE_COORDS[zone],
    defaultTransport: 'walking', allowedTransports: ['walking'],
    difficulty: 'easy', childFriendly: true, minChildAge: 0, dayWarnings: [],
  };
}

/** Метка на дне, который в стиле «С оператором» остался без тура. */
const NO_OPERATOR_TOUR_NOTE =
  'Тура оператора на этот день в ваши даты не нашли — поставили без тура. Уточните у оператора или спросите Кузьмича.';

/**
 * Общий день по интересу, который в этот месяц открыли только туры без
 * календаря: по нашему ориентиру не сезон, и без оператора туда не идут.
 * Говорится на самом дне — общий день иначе читается как приглашение пойти
 * самому (то же правило, что у активностей «только с гидом»).
 */
export const OUT_OF_SEASON_DAY_NOTE =
  'По нашему сезонному ориентиру не сезон — только с оператором: туры без календаря принимают заявку на любую дату, идёт ли тур в эти дни, подтвердит оператор.';

async function generateDayPlans(
  profile: TripProfile,
  zones: ZoneRecommendation[],
  tripDays: number,
  cache: PlannerCache,
  /**
   * Сезон поездки по месяцам (lib/planner/trip-season): занятие в сезоне в
   * месяц ДНЯ. Открытое только турами без календаря (`onRequestOnlyIn`) —
   * наш ориентир говорит «не сезон», а тур оператора принимает заявку на
   * любую дату: самостоятельный день по такому интересу не ставится — за
   * выход отвечает оператор, а у дня без него отвечающего нет.
   */
  season: TripSeason,
  /** Действующие предупреждения МЧС. Пустой список — их нет или сводка не прочиталась. */
  mchsWarnings: readonly ActiveWarning[] = [],
  /** Туры, которые уже стоят в большом плане: мини-план заполнения дня их не ставит (23.11). */
  excludeTourIds: ReadonlySet<string> = new Set(),
): Promise<DayPlanResult> {
  const unchecked = new Set<string>();
  if (tripDays <= 0 || zones.length === 0) return { days: [], unchecked: [], spanUnknown: [], tooLong: [], extendedForTour: [], overLimit: [], preferenceNotes: [], selfSkipped: [], selfSafetyUnchecked: false, skippedLegs: [], returnLegMissing: null, offDays: [], missReasons: {}, skippedNoTour: [] };
  const youngest = youngestChild(profile);

  const days: DayPlan[] = [];
  let dayNum = 1;

  // ── День прибытия — только у прилетающего (lib/planner/trip-origin) ──
  //
  // У жителя края дня прилёта нет вовсе: он не летит, не акклиматизируется и
  // не теряет на это день. До 27.09 этот день ставился безусловно, вместе с
  // описанием про перелёт 8-9 часов и разницу с Москвой.
  const origin = asTripOrigin(profile.tripOrigin);
  const framing = framingDays(origin);
  const arrivalDay = arrivalDayText(origin, profile.flightArrivalTime);
  if (arrivalDay) {
    days.push({
      day: dayNum++, type: 'arrival', zone: 'avachinsky',
      title: arrivalDay.title,
      description: arrivalDay.description,
      activityType: 'arrival', priceFrom: 0, priceTo: 0,
      coords: PKC_COORDS, defaultTransport: 'walking',
      allowedTransports: ['walking'], difficulty: 'easy',
      childFriendly: true, minChildAge: 0, dayWarnings: [],
    });
  }

  if (dayNum > tripDays) return { days, unchecked: [...unchecked], spanUnknown: [], tooLong: [], extendedForTour: [], overLimit: [], preferenceNotes: [], selfSkipped: [], selfSafetyUnchecked: false, skippedLegs: [], returnLegMissing: null, offDays: [], missReasons: {}, skippedNoTour: [] };

  // ── Active days budget ──
  const departureDays = framing.departure;
  const activeBudget = framedActiveBudget(tripDays, origin);

  // ── Стиль поездки и дни отдыха (владелец 26.09, lib/planner/travel-style) ──
  //
  // `mixed` и отсутствие стиля — прежний движок без единого отличия: все
  // ветки ниже включаются только при `style !== 'mixed'` или `restPlan > 0`.
  const style: TravelStyle = profile.travelStyle ?? 'mixed';
  const restRequested = Math.max(0, Math.floor(profile.restDays ?? 0));
  const restPlan = fitRestDays(restRequested, activeBudget);
  /** Бюджет активных дней за вычетом отдыха по просьбе. */
  const activityBudget = activeBudget - restPlan;
  const restEvery = restSpacing(activityBudget, restPlan);
  let restLeft = restPlan;
  let activeSinceRest = 0;
  /** Активности, которые в стиле «Сам» не ставятся, — с причиной. */
  const selfBlockedActivities = new Map<string, string>();
  /** Маршруты и места, не поставленные самостоятельным днём, — с причиной. */
  const selfSkipped = new Set<string>();
  /** Проверка безопасности мест не выполнилась хотя бы раз. */
  let selfSafetyUnchecked = false;
  /** Туры, у которых в даты поездки нет свободных мест (стиль «С оператором»). */
  const noSlotTours = new Set<string>();
  /**
   * Зоны, не вошедшие в план: связка (переезд + день там + возвращение) не
   * влезла в остаток дней. Хранится ПРИЧИНА с числами — иначе интерес
   * человека исчезает из плана молча (§4.0, решение владельца 27.09).
   */
  const skippedLegs: Array<{ zone: ZoneId; cost: ZoneLegCost; daysLeft: number; interests: string[] }> = [];
  /** Причины пропуска по интересу (08.11) — см. DayPlanResult.missReasons. */
  const missReasons = new Map<string, Set<string>>();
  const missFor = (interest: string | undefined, why: string): void => {
    if (!interest) return;
    const set = missReasons.get(interest) ?? new Set<string>();
    set.add(why);
    missReasons.set(interest, set);
  };
  /** Интерес, по которому тур взят в материал: причину пропуска тура — к нему. */
  const interestOfTour = new Map<string, string>();
  const skippedNoTour: Array<{ zone: ZoneId; interests: string[] }> = [];
  /** Дорога до места тура (аудит дорог 22.11): строки по tourId. */
  const farTourLines = new Map<string, string>();
  const noRoadTours = new Map<string, string>();
  const roadUnreadTours = new Map<string, string>();
  /** Дорога до места тура, что остался в плане: строка дня с «оценкой». */
  const roadOfTour = new Map<string, { km: number; hours: number }>();
  /** То же для самостоятельного маршрута (этап 3, п. 2): id маршрута → дорога. */
  const roadOfRoute = new Map<string, { km: number; hours: number }>();
  /** Маршруты «сам», к началу которых дорога в графе не строится (прод 22.11: Мутновско-Гореловская группа, старт в 13,7 км от дороги). */
  const noRoadRoutes = new Set<string>();
  /**
   * Далёкие однодневные туры, которые встают СВЯЗКОЙ (этап 3, п. 1): день
   * дороги туда + тур + день обратно. Только с ночлегом у места в составе
   * тура; трансфер план не обещает.
   */
  const farBundle = new Map<string, { km: number; hours: number }>();
  /** Связки, что встали: строка плана по tourId. */
  const bundledLines = new Map<string, string>();
  const titleOfFar = new Map<string, string>();
  /**
   * Однодневный тур Авачинской зоны с точкой дальше ROAD_CHECK_MIN_KM от
   * Петропавловска: сколько до него ехать по дороге. Дальше порога в одну
   * сторону — однодневным днём не ставится (правило DAY_TRIP_MAX_ROAD_HOURS).
   */
  const roadFromBase = async (t: RealTour): Promise<RoadEstimate | null> => {
    if (t.coordsKnown === false || isAirTour(t)) return null;
    const ownDays = tourPlanSpan(t.durationHours, t.multiDayCount);
    if (ownDays !== null && ownDays > 1) return null;
    if (straightKm({ lat: PKC_COORDS[0], lng: PKC_COORDS[1] }, { lat: t.lat, lng: t.lng }) < ROAD_CHECK_MIN_KM) return null;
    return roadEstimate(PKC_COORDS, [t.lat, t.lng]);
  };

  // Determine zone allocation
  /** `tail` — блок просьбы, которой не досталось дня (см. перед циклом блоков). */
  /** `startDay` — день, с которого блок начинается (тур ждёт своей даты выезда). */
  const zoneBlocks: Array<{ zone: ZoneId; interests: string[]; activeDays: number; tail?: boolean; onlyTour?: RealTour; startDay?: number }> = [];
  const totalScore = zones.reduce((s, z) => s + z.score, 0) || 1;

  for (const z of zones) {
    const zoneInterests = profile.interests.filter(i => {
      const c = ACTIVITY_CONSTRAINTS[i];
      return c?.bestZones.includes(z.zone) && inTripSeason(season, i);
    });
    if (zoneInterests.length === 0) continue;
    const rawDays = Math.max(1, Math.round((z.score / totalScore) * activityBudget));
    zoneBlocks.push({ zone: z.zone, interests: zoneInterests, activeDays: rawDays });
  }

  // Normalize to active budget
  let totalAllocated = zoneBlocks.reduce((s, b) => s + b.activeDays, 0);
  while (totalAllocated > activityBudget && zoneBlocks.length > 1) {
    const last = zoneBlocks[zoneBlocks.length - 1];
    if (last.activeDays > 1) { last.activeDays--; totalAllocated--; }
    else {
      zoneBlocks.pop();
      totalAllocated--;
      // Зона ушла из раскладки по нехватке дней — это и есть причина, а не
      // «тура не нашли» (разбор 14.11, движок-5).
      for (const i of last.interests) {
        if (!zoneBlocks.some((b) => b.interests.includes(i))) missFor(i, `дней не хватило — ${ZONE_NAMES[last.zone]} не вошла в раскладку поездки`);
      }
    }
  }
  while (totalAllocated < activityBudget && zoneBlocks[0]) {
    zoneBlocks[0].activeDays++;
    totalAllocated++;
  }

  // Need helicopter buffer day? Резерв держится под вертолётные просьбы;
  // ставится он, только если вертолётный день встал (ниже).
  const needsHeliBuffer = profile.interests.some(i => ACTIVITY_CONSTRAINTS[i]?.requiredTransport === 'helicopter');

  // Пары «зона + активность», для которых общий день уже выдан: повторять
  // его нельзя (см. ниже, в цикле дней).
  const genericDays = new Set<string>();

  /** Туры без заполненной длительности: поставлены одним днём, но это догадка. */
  const spanUnknown = new Set<string>();
  /** Туры длиннее, чем дней в зоне: не поставлены и не урезаны. */
  const tooLong = new Set<string>();
  /** Блоки, растянутые под многодневный тур сверх раскладки зон. */
  const extendedForTour: DayPlanResult['extendedForTour'] = [];
  /** Места сверх природоохранного лимита на даты поездки — не предложены. */
  const overLimit = new Set<string>();
  /**
   * Даты выезда туров (волна 3 аудита 07.11, 3.2; lib/planner/tour-day-fit).
   * Тур встаёт только на день, где у него есть выезд: календарь — дата с
   * местами в окне поездки, без календаря — день в сезоне выездов. Пусто —
   * план без дат или «Сам»: проверять нечем, раскладка прежняя.
   */
  const tourDates = new Map<string, TourDates>();
  /** Туры, уже стоящие в плане: тот же тур второй раз не ставится. */
  const placedTours = new Set<string>(excludeTourIds);
  /** Туры с выездами в календаре — кандидаты на пустые дни (23.11). */
  const fillPool: Array<{ tourId: string; title: string; dates: string[]; interest: string; zone: ZoneId }> = [];
  /** Туры, которым в днях своего блока не нашлось выезда. */
  const waitingTours: Array<{ tour: RealTour; interest: string; zone: ZoneId }> = [];
  /** Разнообразие дней: не забивать поездку одной категорией (23.11). */
  const variety: VarietyLedger = emptyLedger();
  const varietySkipped: string[] = [];
  const varietyCapped = new Set<string>();
  const today = kamchatkaToday();
  const planDateOf = (n: number): string | null => (profile.arrivalDate ? dateOfTripDay(profile.arrivalDate, n) : null);
  /**
   * Тур без календаря не ставится, когда на дату есть чем закрыть выезд
   * (кейс владельца 23.11: вертолёт на Толбачик 1 декабря, летняя программа,
   * парк «Ключевской» закрыт, в группе ребёнок 5 лет):
   *   - закрытие парка по сводке и месяц вне ориентира занятия — прежняя
   *     строка;
   *   - закрытие парка и в сезон занятия — тоже не ставится, выезда нет;
   *   - дата вне окна открытия места по карточке места;
   *   - ребёнок младше минимума занятия или фразы «от N лет» в тексте тура
   *     (и у тура с календарём тоже).
   * Сезон `season_start/end` режет `tourFitsDate`. Правило 08.10 остаётся:
   * нет календаря, нет окна места и нет закрытия — месяц открыт.
   * Сводку не прочитали — тур ставится, как раньше, а статус парков на днях
   * плана скажет «проверить не удалось».
   */
  const offSeasonRequest = new Map<string, string>();
  const gated = new Map<string, { reason: TourGate['reason']; clause: string; line: string; type: 'children' | 'season' }>();
  const parkAlertsOfTour = new Map<string, PlanParkAlert[]>();
  const coveringClosures = (tourId: string, date: string) =>
    (parkAlertsOfTour.get(tourId) ?? []).filter((a) => a.alert_type === 'park_closure' && parkNoteForDay(a, date, today) !== null);
  const parkClosedOn = (tourId: string, date: string): boolean => coveringClosures(tourId, date).length > 0;
  const gateOf = (t: RealTour, date: string | null): TourGate | null => {
    const act = interestOfTour.get(t.tourId) ?? t.activityType;
    const months = ACTIVITY_CONSTRAINTS[act]?.months;
    const m = monthOfIsoDate(date);
    const kind = tourDates.get(t.tourId)?.kind;
    const closure = date ? gateClosureFromAlerts(coveringClosures(t.tourId, date)) : { summary: null, operational: false };
    // Карточка места — про сегодняшний сезон. На дату другого сезона она не
    // свидетель: зимнее «закрыто, опасно» не снимает июльский тур без
    // тревоги на этот день. Тревога с окном дат по-прежнему про этот день.
    const cardNow = date !== null && liveCardCoversDate(today, date);
    return tourGate({
      kind: kind === 'dated' || kind === 'request' || kind === 'unread' ? kind : undefined,
      youngest,
      activityMinAge: ACTIVITY_CONSTRAINTS[act]?.minChildAge ?? 0,
      activityName: ACTIVITY_NAMES[act] ?? act,
      placeOpenFrom: t.place?.openFrom ?? null,
      placeOpenTo: t.place?.openTo ?? null,
      offOrientation: Boolean(date && months && m !== null && !months.includes(m)),
      parkClosed: date !== null && parkClosedOn(t.tourId, date),
      operationalClosure: closure.operational,
      placeLevel: cardNow ? (t.place?.level ?? null) : null,
      placeClosed: cardNow ? t.place?.closed === true : false,
      parkSummary: closure.summary ?? (cardNow ? (t.place?.parkSummary ?? null) : null),
      ageText: [t.shortDescription, ...(t.included ?? [])].filter((x): x is string => typeof x === 'string').join('\n'),
      date,
    });
  };
  const rememberGate = (t: RealTour, decision: TourGate): void => {
    if (decision.reason === 'park_and_off_season') {
      offSeasonRequest.set(t.tourId, t.title);
      return;
    }
    if (!gated.has(t.tourId)) {
      gated.set(t.tourId, {
        reason: decision.reason,
        clause: decision.clause,
        line: `Не ставили: «${t.title}» — ${decision.clause}.`,
        type: decision.reason === 'age' ? 'children' : 'season',
      });
    }
  };
  const fitsOn = (t: RealTour, date: string | null): boolean => {
    const decision = gateOf(t, date);
    if (decision) {
      rememberGate(t, decision);
      return false;
    }
    if (date === null) return true;
    return tourFitsDate(tourDates.get(t.tourId), date, today);
  };

  // Insert travel days between different zones
  let prevZone: ZoneId = 'avachinsky';

  // ── Просьба без дня получает оставшиеся дни, а не «свободный день» ──
  //
  // Пруф с прода 06.11: план агента на 10–14.07.2027, «вулканы и рыбалка».
  // Блок Авачинской зоны получил два дня, второй ушёл на отдых после
  // тяжёлого восхождения; рыбалку в Западной зоне связка не вместила — и
  // день 4 стал свободным днём в городе с рыбным рынком, хотя рыбалка в
  // Авачинской зоне есть. Теперь, когда блоки кончились, а дни
  // остались, каждая просьба без единого дня, которую держит текущая зона и
  // сезон, получает свой день — своим блоком из одного интереса (материал
  // ищется по нему, а не по первому интересу чужого блока). Дни на
  // возвращение из дальней зоны и на погодный резерв вертолёта остаются за
  // ними. Хвост пробуется один раз.
  const unservedTailBlocks = (): typeof zoneBlocks => {
    const served = new Set(days.filter((d) => d.type === 'activity').map((d) => d.activityType));
    let room = tripDays - departureDays - (dayNum - 1)
      - (prevZone !== 'avachinsky' ? 1 : 0)
      - (needsHeliBuffer ? 1 : 0);
    const out: typeof zoneBlocks = [];
    for (const i of profile.interests) {
      if (room <= 0) break;
      const c = ACTIVITY_CONSTRAINTS[i];
      if (!c || served.has(i) || !c.bestZones.includes(prevZone) || !inTripSeason(season, i)) continue;
      out.push({ zone: prevZone, interests: [i], activeDays: 1, tail: true });
      room--;
    }
    // Тур, которому в днях своего блока не нашлось выезда, получает день,
    // если его выезд — в следующий свободный день поездки в той же зоне
    // (волна 3 аудита 07.11, 3.2). Пруф с прода: Горелый с выездами 15–16.07
    // стоял днём 2 (11.07) с «мест нет», а день 6 (15.07) оставался свободным.
    //
    // Выезд не обязан прийтись на следующий день (разбор 14.11): тур ждёт
    // своей даты, дни до неё остаются свободными. Пруф: Горелый с выездом
    // 15.07, а следующий свободный день — 14.07; до правки тур не вставал
    // вовсе, если 14.07 не занимал отдых.
    let at = dayNum + out.length;
    const lastTail = at + room - 1;
    const lined = new Set<string>();
    for (const w of waitingTours) {
      if (at > lastTail) break;
      if (placedTours.has(w.tour.tourId) || lined.has(w.tour.tourId) || w.zone !== prevZone) continue;
      // Связка далёкого тура (Bugbot #3722): день дороги, тур, день обратно —
      // три дня, а выезд — во второй из них.
      const isBundle = farBundle.has(w.tour.tourId);
      const need = (tourPlanSpan(w.tour.durationHours, w.tour.multiDayCount) ?? 1) + (isBundle ? 2 : 0);
      const tourOffset = isBundle ? 1 : 0;
      let start = at;
      while (start + need - 1 <= lastTail && !fitsOn(w.tour, planDateOf(start + tourOffset))) start++;
      if (start + need - 1 > lastTail) continue;
      out.push({ zone: prevZone, interests: [w.interest], activeDays: need, tail: true, onlyTour: w.tour, startDay: start });
      lined.add(w.tour.tourId);
      at = start + need;
    }
    return out;
  };
  let tailTried = false;

  /** Дальше по раскладке нет зоны, где у интересов есть тур (запрос — тот же, что у блока, из кэша). */
  const laterBlocksHaveNoTours = async (from: number): Promise<boolean> => {
    for (const b of zoneBlocks.slice(from + 1)) {
      if (b.zone === 'avachinsky' || b.onlyTour || b.tail) return false;
      const lists = await Promise.all([...new Set(b.interests)].map((i) =>
        fetchRealToursForZone(b.zone, i, b.activeDays + 2, cache, tripWindow(profile))));
      // Тур, который в дни своего блока не влезает, туда не повезут
      // (правило ниже: в чужую зону без влезающего тура не едем) — не в счёт.
      if (lists.some((l) => Array.isArray(l) && l.some((t) => (tourPlanSpan(t.durationHours, t.multiDayCount) ?? 1) <= b.activeDays))) return false;
    }
    return true;
  };
  for (let bi = 0; ; bi++) {
    if (bi >= zoneBlocks.length) {
      if (tailTried) break;
      tailTried = true;
      zoneBlocks.push(...unservedTailBlocks());
      if (bi >= zoneBlocks.length) break;
    }
    const block = zoneBlocks[bi];
    // Блок ждавшего тура: его выезд должен прийтись ровно на этот день
    // (дни хвоста могли сдвинуться), и тур ещё не стоит в плане.
    if (block.startDay !== undefined && block.startDay > dayNum) dayNum = block.startDay;
    if (block.onlyTour && (placedTours.has(block.onlyTour.tourId) || !fitsOn(block.onlyTour, planDateOf(dayNum)))) continue;

    // «Сам»: активности, куда без гида нельзя по нашим же данным, из блока
    // убираются — с причиной, которую увидит человек. Блок, где не осталось
    // ничего, не собирается вовсе (и переезд в него не нужен).
    if (style === 'self') {
      const allowed = block.interests.filter((i) => {
        const reason = activitySelfBlocker(i);
        if (reason) selfBlockedActivities.set(i, reason);
        return !reason;
      });
      if (allowed.length === 0) continue;
      block.interests = allowed;
    }

    // Блок, у которого в оставшихся днях нет ни одного дня в сезоне его
    // занятий, не собирается вовсе (разбор 14.11): иначе — «Переезд в
    // Восточную зону → Возвращение» без дня между ними, когда треккинг в
    // поездке с 28.09 кончился с сентябрём.
    if (profile.arrivalDate) {
      const travelIn = block.zone !== prevZone && ZONE_GRAPH[prevZone]?.[block.zone]?.needsTravelDay ? 1 : 0;
      const back = block.zone !== 'avachinsky' && ZONE_GRAPH[block.zone]?.['avachinsky']?.needsTravelDay ? 1 : 0;
      const from = dayNum + travelIn;
      const to = tripDays - departureDays - back;
      let live = false;
      for (let n = from; n <= to && !live; n++) {
        const m = monthOfIsoDate(planDateOf(n));
        live = m !== null && block.interests.some((i) => inSeasonIn(season, i, m));
      }
      // Дней не осталось вовсе — это не сезон, а арифметика связки: её
      // назовёт проверка захода в зону ниже («зона не вошла: нужно N дней»).
      if (from <= to && !live) {
        for (const i of block.interests) missFor(i, 'в оставшиеся дни поездки не сезон');
        continue;
      }
    }

    // Материал собирается ДО решения о заходе в зону (08.11): «с оператором»
    // в зону, где ни у одного интереса нет тура, не едут — а узнать это
    // можно только по материалу.
    // Материал блока — СВОЙ у каждого интереса (независимая проверка 07.11,
    // Б1). До этого туры и маршруты брались только по первому интересу блока,
    // а цикл дней раздавал их по кругу всем интересам: день рыбалки получал
    // «Восхождение на Горелый», тур рыбалки — вид и предупреждения вулкана.
    // Теперь у каждого интереса свой список и свой курсор; блок с одним
    // интересом собирается как раньше.
    const material = new Map<string, { tours: RealTour[]; routes: RouteFromDB[]; routeCursor: number; toursUnread: boolean; deferred: RealTour[] }>();
    for (const interest of new Set(block.interests)) {
      // «Сам» туров не берёт вовсе: ни одного дня с оператором.
      const toursOrNull = style === 'self'
        ? []
        : block.onlyTour ? [block.onlyTour] : await fetchRealToursForZone(block.zone, interest, block.activeDays + 2, cache, tripWindow(profile));
      let tours = toursOrNull ?? [];

      // Дорога до места тура (вопрос владельца 22.11 «не везде есть дороги»):
      // однодневный тур, до которого дальше порога по дороге в одну
      // сторону, одним днём не ставится — и это сказано числом с пометкой
      // «оценка». Пруф: рыбалка ID36/ID5 — база в 410 км, ≈6,3 ч.
      if (block.zone === 'avachinsky' && tours.length > 0) {
        const kept: RealTour[] = [];
        for (const t of tours) {
          const road = await roadFromBase(t);
          if (road?.kind === 'road' && !tooFarForDayTrip(road)) roadOfTour.set(t.tourId, road);
          if (road && tooFarForDayTrip(road)) {
            // Строка — только про тур, чей сезон пересекает поездку: в плане
            // на ноябрь «Летняя рыбалка на кижуча» была бы шумом (прод 22.11).
            if (seasonMeetsTrip(t, profile.arrivalDate, profile.departureDate)) {
              // Ночлег у места в составе тура — тур встаёт связкой (этап 3).
              if (lodgingIncluded(t.included) === true) {
                farBundle.set(t.tourId, road);
                titleOfFar.set(t.tourId, t.title);
                kept.push(t);
                continue;
              }
              const near = await lodgingNearPoint(t.lat, t.lng);
              // Состав пуст — «не указано», а не «нет» (Bugbot #3722).
              const compositionKnown = lodgingIncluded(t.included) === false;
              farTourLines.set(t.tourId, near === null ? farDayTourLine(t.title, road) : farNoNightLine(t.title, road, near, compositionKnown));
              missFor(interest, farDayTourReason(t.title, road));
            }
            continue;
          }
          if (road?.kind === 'no_road') noRoadTours.set(t.tourId, t.title);
          if (road?.kind === 'unread') roadUnreadTours.set(t.tourId, t.title);
          kept.push(t);
        }
        tours = kept;
      }

      // «С оператором»: тур без свободных мест на даты поездки не ставится —
      // честная занятость (lib/planner/data), а не витрина. Туры, где мест
      // хватает на всю группу, идут первыми.
      //
      // «Вперемешку» (и план без выбора стиля — Кузьмич, MCP) тур без мест не
      // снимает, но ставит ПОСЛЕДНИМ: пруф с прода 06.11 — план агента на
      // 10–14.07.2027 поставил Горелый, у которого в эти даты мест нет, хотя
      // выбор вулканов в зоне был. Без мест тур встаёт, только если другого
      // нет, и тогда день говорит «мест нет» и ближайшую дату.
      if ((style === 'operator' || style === 'mixed') && tours.length > 0 && profile.arrivalDate && profile.departureDate) {
        const fits: RealTour[] = [];
        const tight: RealTour[] = [];
        const onRequest: RealTour[] = [];
        const noSeats: RealTour[] = [];
        for (const t of tours) {
          // Занятость не прочиталась — «мест нет» было бы враньём: тур остаётся
          // в плане, но не впереди тех, где места проверены.
          const slots = await fetchAvailabilityForTour(t.tourId, profile.arrivalDate, profile.departureDate, cache)
            .catch(() => null);
          if (slots === null) { tourDates.set(t.tourId, { kind: 'unread' }); tight.push(t); continue; }
          if (slots.length === 0) {
            // Свободных дат нет и у тура без календаря — всегда. «Мест нет» —
            // только у тура с расписанием; без календаря все даты свободны для
            // заявки (решение владельца 08.10), и тур идёт после проверенных.
            // До 08.10 он снимался с плана всегда: одиннадцать туров «Края
            // Вулканов» не попадали ни в один план «с оператором».
            const keeps = await fetchTourKeepsSchedule(t.tourId, cache);
            // Даты выезда (волна 3 аудита 07.11, 3.2): без календаря — сезон
            // выездов тура, с календарём и без мест в окне — ни одной даты.
            tourDates.set(t.tourId, keeps === false
              ? { kind: 'request', seasonStart: t.seasonStart, seasonEnd: t.seasonEnd, days: tourPlanSpan(t.durationHours, t.multiDayCount) ?? 1 }
              : keeps === null ? { kind: 'unread' } : { kind: 'dated', dates: new Set() });
            if (keeps === false) onRequest.push(t);
            else if (keeps === null) tight.push(t);
            else if (style === 'operator') { noSlotTours.add(t.title); missFor(interest, `у «${t.title}» нет свободных мест в ваши даты`); }
            else noSeats.push(t);
            continue;
          }
          tourDates.set(t.tourId, { kind: 'dated', dates: new Set(slots.map((sl) => sl.date)) });
          (slots.some((sl) => sl.remaining >= groupSize(profile)) ? fits : tight).push(t);
        }
        tours = [...fits, ...tight, ...onRequest, ...noSeats];
      }
      for (const t of tours) if (!interestOfTour.has(t.tourId)) interestOfTour.set(t.tourId, interest);
      // Сводка парка нужна и туру с календарём: подтверждённый выезд она не
      // снимает, но если тур и так не ставится по возрасту — закрытие называется.
      const askPark = tours.filter((t) => !parkAlertsOfTour.has(t.tourId)).map((t) => t.tourId);
      if (askPark.length > 0) {
        try {
          const alerts = await loadPlanParkAlerts(
            async <T,>(sql: string, params: unknown[]) => (await pool.query(sql, params)) as unknown as { rows: T[] },
            { routeIds: [], tourIds: askPark },
          );
          for (const id of askPark) parkAlertsOfTour.set(id, (alerts ?? []).filter((a) => a.ref_kind === 'tour' && a.ref_id === id));
        } catch (err) {
          const code = (err as { code?: string } | null)?.code ?? 'нет SQLSTATE';
          console.error('[planner] закрытия парков у туров не прочитались, SQLSTATE', code);
        }
      }
      material.set(interest, { tours, routes: [], routeCursor: 0, toursUnread: toursOrNull === null, deferred: [] });
      for (const t of tours) {
        const info = tourDates.get(t.tourId);
        if (info?.kind === 'dated' && info.dates.size > 0) fillPool.push({ tourId: t.tourId, title: t.title, dates: [...info.dates], interest, zone: block.zone });
      }
    }

    // ── Заход в чужую зону: решается СВЯЗКОЙ, а не одним днём (27.09) ──
    //
    // Раньше проверка «хватает ли дней» стояла ПОСЛЕ того, как день переезда
    // уже добавлен, и отката не было. Отсюда два невыполнимых плана, снятых с
    // живого движка: поездка 5-6 дней получала день переезда в зону, где нет
    // ни одного дня; поездка 7 дней уезжала в Западную зону и вылетала из
    // Петропавловска, не возвращаясь. Правило и причина отказа —
    // lib/planner/zone-leg.ts.
    if (block.zone !== prevZone) {
      const daysLeft = tripDays - departureDays - (dayNum - 1);
      const cost = zoneLegCost(prevZone, block.zone);
      if (!legFits(cost, daysLeft)) {
        // Зона не берётся ВОВСЕ — ни дня переезда, ни дня в ней. Молчать
        // нельзя: интерес человека иначе исчезает из плана без объяснения
        // (§4.0). Причину собираем и отдаём предупреждением ниже.
        skippedLegs.push({
          zone: block.zone,
          cost,
          daysLeft,
          interests: block.interests.slice(),
        });
        continue;
      }
      // «С оператором» (разбор 08.11): ни у одного интереса блока нет тура
      // этой зоны — ехать туда не за чем. День без тура дома — свободный день
      // рядом с жильём; в чужой зоне — день дороги туда и день обратно ради
      // него (пруф: «Переезд → Треккинг без тура → Возвращение»).
      // Кейс владельца 21.11: 7 ч внедорожником в Западную и вертолёт на
      // 600 км в Северную — ради «идеи без тура». В чужую зону без тура
      // оператора не едут в любом стиле; дома — по правилу стиля, как было.
      // Кейс владельца с /planner (22.11): в Западной зоне есть только
      // трёхдневный тур, а блоку раскладка дала один день на месте — план
      // ехал туда ради «Подходящего тура на эти даты нет», а дома оставались
      // пустые дни. Тур длиннее дней блока в чужой зоне не встанет никогда
      // (растяжки там нет) — зона не берётся, тур назван «не поместились».
      const fitsBlock = (t: RealTour) => (tourPlanSpan(t.durationHours, t.multiDayCount) ?? 1) <= block.activeDays;
      if (block.zone !== 'avachinsky' && !block.onlyTour && style !== 'self'
        && [...material.values()].some((mt) => mt.tours.length > 0)
        && [...material.values()].every((mt) => mt.tours.every((t) => !fitsBlock(t)))) {
        for (const mt of material.values()) {
          for (const t of mt.tours) tooLong.add(`${t.title} (${tourPlanSpan(t.durationHours, t.multiDayCount)} дн.)`);
        }
        continue;
      }
      if ((style === 'operator' || block.zone !== 'avachinsky') && !block.onlyTour && [...material.values()].every((mt) => mt.tours.length === 0)) {
        skippedNoTour.push({ zone: block.zone, interests: block.interests.slice() });
        continue;
      }
      const edge = ZONE_GRAPH[prevZone]?.[block.zone];
      if (edge?.needsTravelDay) {
        const transportLabel = edge.transports.includes('jeep')
          ? `Переезд на внедорожнике (~${edge.travelHours ?? '?'}ч, ${edge.distanceKm} км)`
          : `Перелёт на вертолёте (${edge.distanceKm} км)`;
        days.push({
          day: dayNum++, type: 'travel', zone: prevZone,
          title: `Переезд: ${ZONE_NAMES[prevZone]} → ${ZONE_NAMES[block.zone]}`,
          description: transportLabel,
          activityType: 'travel', priceFrom: 0, priceTo: 0,
          coords: ZONE_COORDS[block.zone], defaultTransport: edge.transports[0],
          allowedTransports: edge.transports, difficulty: 'easy',
          childFriendly: true, minChildAge: 0,
          dayWarnings: notesForPlanDay(
            `${ZONE_NAMES[prevZone]} ${ZONE_NAMES[block.zone]} ${transportLabel}`,
            [prevZone, block.zone],
            mchsWarnings,
          ),
        });
      }
    }


    // День на возвращение из дальней зоны (разбор 14.11, движок-3). Связка
    // при входе в зону его считала (zone-leg), а дни блока — нет: блок,
    // растяжка под тур, отдых и многодневный тур доходили до дня отъезда, и
    // план кончался в Западной зоне с вылетом из Петропавловска. Теперь
    // последний день блока — за день до возвращения.
    const backReserve = block.zone !== 'avachinsky' && ZONE_GRAPH[block.zone]?.['avachinsky']?.needsTravelDay ? 1 : 0;
    const lastDay = tripDays - departureDays - backReserve;

    // Тур длиннее блока своей зоны (08.10). Блоки делятся между зонами
    // заранее, по весу зоны, и многодневный тур оператора (у «Края Вулканов»
    // 4–14 дней) в блок одной зоны не влезал никогда — даже в поездке,
    // которая вмещает его целиком: 14 дней «вулканы, октябрь» давали «туров
    // не нашли» и пустые дни 9–13. Резать тур нельзя — его продают целиком.
    // Поэтому если в блок не влезает НИ ОДИН тур зоны, блок растягивается
    // под самый короткий тур, который вмещает остаток поездки, и это
    // называется: дни ушли туру, следующим зонам их осталось меньше.
    // Хвостовой блок не растягивается: его день — остаток поездки, и
    // растяжка съела бы день возвращения или резерв. Решает, как и прежде,
    // первый интерес блока — по своим турам.
    const lead = material.get(block.interests[0]);
    if (style !== 'self' && lead && lead.tours.length > 0 && !block.tail) {
      const room = lastDay - (dayNum - 1);
      const spans = lead.tours.map((t) => tourPlanSpan(t.durationHours, t.multiDayCount) ?? 1);
      if (!spans.some((sp) => sp <= block.activeDays)) {
        // Растягиваем только под тур, у которого есть выезд в первый день
        // блока (#3347, 14.11): дни отдаются туру целиком, и он обязан
        // начаться в этот день. Раньше дату выезда здесь не спрашивали: блок
        // растягивался под тур, тур в план не вставал, и человек читал рядом
        // «под него отданы 3 дн.» и «у тура нет выездов».
        const startDate = planDateOf(dayNum);
        const pick = lead.tours
          .map((t, i) => ({ t, sp: spans[i] }))
          .filter((x) => {
            if (!(x.sp <= room && fitsOn(x.t, startDate))) return false;
            const key = varietyKey(x.t.activityType || block.interests[0]);
            return varietyAdmit(
              variety.counts.get(key) ?? 0, variety.previous, key, x.sp, tripDays, variety.previousPlace, x.t.place?.name ?? x.t.tourId,
            ).ok;
          })
          .sort((a, b) => a.sp - b.sp)[0];
        if (pick) {
          extendedForTour.push({ title: pick.t.title, span: pick.sp, zone: block.zone, planned: block.activeDays });
          block.activeDays = pick.sp;
          lead.tours = [pick.t, ...lead.tours.filter((t) => t !== pick.t)];
        }
      }
    }

    // Кандидатов в самостоятельный день берём с запасом: часть отсеет
    // проверка безопасности ниже. Нужно их столько, сколько дней блока
    // приходится на интерес.
    const routeSpare = 6;
    const share = Math.ceil(block.activeDays / Math.max(1, material.size));
    for (const [interest, m] of material) {
      const selfOutOfSeason = onRequestOnlyEverywhere(season, interest);
      // Вертолёт, катер, разрешение — без оператора нельзя в любой сезон:
      // «вертолётные экскурсии без оператора — не сезон» читалось шумом при
      // вертолёте с оператором в плане (кейс владельца с /planner, 22.11).
      if (selfOutOfSeason && m.tours.length < share && !activitySelfBlocker(interest)) {
        selfSkipped.add(`${ACTIVITY_NAMES[interest] ?? interest} без оператора — по нашему сезонному ориентиру не сезон`);
      }
      const routesOrNull = m.tours.length >= share || selfOutOfSeason
        ? []
        : await fetchRoutesForZone(block.zone, interest, share - m.tours.length + routeSpare);
      let routes = routesOrNull ?? [];

      // Самостоятельный день ставится только там, где наши данные это
      // позволяют (lib/planner/travel-style) — в любом стиле. До 26.09
      // «Вперемешку» (и план без выбора: Кузьмич, MCP) ставил днём «сам»
      // маршрут с обязательной регистрацией МЧС; решение владельца — та же
      // проверка, что у «Сам». Туры операторов она не трогает.
      if (routes.length > 0) {
        const activityReason = activitySelfBlocker(interest);
        const safety = activityReason ? new Map() : await fetchSelfSafety(routes.map((r) => r.id), cache);
        if (safety === null) selfSafetyUnchecked = true;
        routes = routes.filter((r) => {
          const reason = activityReason
            ?? (safety === null ? SELF_SAFETY_UNKNOWN : routeSelfBlocker(safety.get(r.id)));
          if (reason) selfSkipped.add(`${r.title} — ${reason}`);
          return !reason;
        });
      }
      // Дорога до самостоятельного маршрута (этап 3 аудита дорог, п. 2): то же
      // правило DAY_TRIP_MAX_ROAD_HOURS, что у однодневного тура. Пример с
      // прода 22.11 — «Мутновско-Гореловская группа» днём «сам» без слова о
      // дороге. Дальше порога — днём не ставится, строка с числом; ближе —
      // на дне строка км/ч с «оценкой».
      if (routes.length > 0 && block.zone === 'avachinsky') {
        const keptRoutes: RouteFromDB[] = [];
        for (const r of routes) {
          const lat = Number(r.lat);
          const lng = Number(r.lng);
          const far = Number.isFinite(lat) && Number.isFinite(lng)
            && straightKm({ lat: PKC_COORDS[0], lng: PKC_COORDS[1] }, { lat, lng }) >= ROAD_CHECK_MIN_KM;
          const road = far ? await roadEstimate(PKC_COORDS, [lat, lng]) : null;
          if (road?.kind === 'road' && !tooFarForDayTrip(road)) roadOfRoute.set(r.id, road);
          if (road && tooFarForDayTrip(road)) {
            farTourLines.set(`route:${r.id}`, farSelfRouteLine(r.title, road));
            missFor(interest, farDayTourReason(r.title, road));
            continue;
          }
          if (road?.kind === 'unread') roadUnreadTours.set(`route:${r.id}`, r.title);
          if (road?.kind === 'no_road') noRoadRoutes.add(r.id);
          keptRoutes.push(r);
        }
        routes = keptRoutes;
      }
      m.routes = routes;

      // Отказ запроса запоминается ИМЕННО как отказ. День при этом собирается
      // как прежде — общий день по паре «зона + активность» не лжёт: активность
      // в сезоне и зона её держит. Лгало бы ОБЪЯСНЕНИЕ недобора: сказать «вне
      // сезона» там, где мы просто не смогли посмотреть каталог, — выдать
      // «не знаю» за знание (§4.0).
      if (m.toursUnread || routesOrNull === null) {
        unchecked.add(`${ZONE_NAMES[block.zone]} / ${ACTIVITY_NAMES[interest] ?? interest}`);
      }
    }

    // Распределение потока (владелец 25.09: «всех туристов нельзя в один
    // поток — 500 человек на одну локацию с природоохранными
    // ограничениями»). Окно — дни поездки в этой зоне. Без дат прилёта
    // загрузку не к чему привязать: порядок не трогается (lib/planner/flow-balance).
    const windowFrom = profile.arrivalDate ? dateOfTripDay(profile.arrivalDate, dayNum) : null;
    const windowTo = profile.arrivalDate ? dateOfTripDay(profile.arrivalDate, dayNum + block.activeDays - 1) : null;
    const group = groupSize(profile);
    let tourLoads: Map<string, PlaceLoad[]> | null = null;
    if (windowFrom && windowTo) {
      for (const m of material.values()) {
        if (m.routes.length === 0) continue;
        const { ranked, blocked } = rankByLoad(m.routes, await fetchCandidateLoads(m.routes.map(r => r.id), windowFrom, windowTo), group);
        m.routes = ranked;
        for (const b of blocked) overLimit.add(`${b.candidate.title} — ${overLimitText(b.place)}`);
      }
      // Тур — продукт оператора и его слоты: из плана не убирается, но
      // упор места в лимит называется на самом дне.
      const tourIds = [...material.values()].flatMap((m) => m.tours.map((t) => t.tourId));
      if (tourIds.length > 0) tourLoads = await fetchTourLoads(tourIds, windowFrom, windowTo);
    }

    // Сборка дней зоны.
    //
    // `d` — индекс МАТЕРИАЛА (какой по счёту тур или маршрут берём),
    // `used` — сколько дней поездки этим материалом уже занято. До 20.09 это
    // было одно число, и потому многодневный тур занимал ровно один день:
    // «Многодневный летний тур (5 дней)» за 140 000 ₽ стоял в плане как
    // однодневная активность. Главный продукт оператора план не мог
    // представить в принципе.
    let d = 0;
    let used = 0;
    // Сколько раз подряд итерация не дала дня. Полный оборот по интересам
    // без единого дня значит, что материала больше нет, — и цикл обязан
    // остановиться сам. С `for (...; d++)` от зацикливания спасал заголовок;
    // у `while` эту работу делает счётчик, иначе `continue` крутится вечно.
    let barren = 0;
    while (used < block.activeDays && dayNum <= lastDay) {
      if (barren >= block.interests.length) break;

      // Сезон — по дате ЭТОГО дня (разбор 14.11, движок-1/2). Дат нет —
      // единственный месяц сезона поездки (текущий), как раньше.
      const planDate = planDateOf(dayNum);
      const dayMonth = monthOfIsoDate(planDate) ?? season.months[0];
      if (planDate && !block.interests.some((i) => inSeasonIn(season, i, dayMonth))) {
        // Ни одно занятие блока в этот день не в сезоне. Сезон впереди (поездка
        // началась до него) — день остаётся пустым, блок ждёт; позади — блок
        // кончился, дни идут следующим.
        let ahead = false;
        for (let n = dayNum + 1; n <= lastDay && !ahead; n++) {
          const m = monthOfIsoDate(planDateOf(n));
          ahead = m !== null && block.interests.some((i) => inSeasonIn(season, i, m));
        }
        if (!ahead) break;
        dayNum++;
        continue;
      }

      const interestIdx = d % block.interests.length;
      const interest = block.interests[interestIdx];
      const c = ACTIVITY_CONSTRAINTS[interest];
      if (!c) { d++; barren++; continue; }
      // Это занятие в месяц дня вне сезона — день отдаётся другому занятию
      // блока (ни маршрута, ни общего дня, ни тура вне его сезона).
      if (!inSeasonIn(season, interest, dayMonth)) {
        missFor(interest, `в ${monthsInWords([dayMonth])} не сезон`);
        d++; barren++; continue;
      }
      /** Открыто в месяц дня только турами без календаря: без тура — не идём. */
      const requestOnlyToday = season.onRequestOnlyIn(dayMonth).has(interest);

      // Reality layer: try real tour first, then DB route — этого интереса.
      const m = material.get(interest) ?? { tours: [], routes: [], routeCursor: 0, toursUnread: false, deferred: [] };
      // Тур — только на день, где у него есть выезд (волна 3 аудита 07.11,
      // 3.2): без выезда в этот день он ждёт своего дня, а не встаёт с «мест
      // нет». Дат у плана нет — раскладка прежняя. Голова очереди —
      // следующий тур; у маршрутов свой счёт: курсор на двоих сбивался,
      // когда тур возвращался в очередь после общего дня.
      // Далёкий тур связкой: его выезд — на день ПОСЛЕ дороги туда.
      lineUpForDate(m, (t) => fitsOn(t, farBundle.has(t.tourId) ? planDateOf(dayNum + 1) : planDate), placedTours);
      // Кейс владельца 24.11–04.12 (22.11): в чужие зоны план не едет (туров
      // там нет), а у интереса есть многодневный тур, который поездка
      // вмещает вместе с днём на каждое ещё не поставленное занятие и
      // резервом под вертолёт, — он идёт первым, пока дни есть: иначе
      // однодневные туры съедали дни, и «термальный маршрут» на 5 дней
      // «не помещался» в 11-дневную поездку при свободных днях в конце.
      const servedNow = new Set(days.filter((x) => x.type === 'activity').map((x) => x.activityType));
      const othersWaiting = new Set(block.interests.filter((i) => i !== interest && !servedNow.has(i))).size;
      const heliReserve = needsHeliBuffer && !days.some((x) => x.type === 'buffer') ? 1 : 0;
      const longFits = (t: RealTour): boolean => {
        const sp = tourPlanSpan(t.durationHours, t.multiDayCount) ?? 1;
        return sp > 1 && sp + othersWaiting + heliReserve <= lastDay - dayNum + 1 && fitsOn(t, planDate) && !placedTours.has(t.tourId);
      };
      if (style !== 'self' && block.zone === 'avachinsky' && !block.tail && m.tours.length > 1) {
        const head = m.tours[0];
        const long = m.tours.find(longFits);
        if (long && head && (tourPlanSpan(head.durationHours, head.multiDayCount) ?? 1) === 1 && await laterBlocksHaveNoTours(bi)) {
          m.tours = [long, ...m.tours.filter((t) => t !== long)];
        }
      }
      const realTour: RealTour | null = m.tours[0] ?? null;
      const route = realTour || requestOnlyToday ? null : m.routes[m.routeCursor] ?? null;

      // Ни тура, ни маршрута — день собирается из одного сезонного окна, и
      // второй такой день был бы КОПИЕЙ первого. Замер с прода 19.09: десять
      // дней без интересов в октябре давали восемь одинаковых строк
      // «thermal — Авачинская зона — от 1 500 ₽». Восемь копий одного дня
      // выглядят планом, планом не являясь: место, где нельзя сказать «нечем
      // наполнить», заполнилось повтором (§4.0). Теперь общий день по паре
      // «зона + активность» выдаётся ОДИН раз, а недобор называется словами
      // в предупреждении.
      if (!realTour && !route) {
        const genericKey = `${block.zone}:${interest}`;
        if (genericDays.has(genericKey)) { d++; barren++; continue; }
        genericDays.add(genericKey);
      }

      // Сколько дней поездки занимает этот тур. `null` — длительность не
      // заполнена: ставим одним днём, как раньше, но запоминаем — под таким
      // полем может лежать пятидневка (§4.0).
      const declaredSpan = realTour ? tourPlanSpan(realTour.durationHours, realTour.multiDayCount) : 1;
      if (realTour && declaredSpan === null) {
        spanUnknown.add(realTour.title);
      }
      const span = declaredSpan ?? 1;
      const vKey = realTour
        ? outingVarietyKey({
          interest,
          activityType: realTour.activityType,
          title: realTour.title,
          description: realTour.shortDescription,
          included: realTour.included,
        })
        : varietyKey(interest);
      const placeId = realTour?.place?.name ?? realTour?.tourId ?? null;
      // Разнообразие (23.11, разбор программ): одну тему не ставят подряд,
      // полный день на источниках — один, многодневный тур на источниках в
      // основу не ставят. Тур длиннее самой поездки сюда не попадает — его
      // называет «не поместились в срок» ниже.
      const tripLeft = Math.max(0, lastDay - dayNum + 1);
      if ((realTour || route) && span <= tripLeft) {
        const admit = varietyAdmit(
          variety.counts.get(vKey) ?? 0, variety.previous, vKey, realTour ? span : 1, tripDays, variety.previousPlace, placeId,
        );
        if (!admit.ok) {
          const sayLong = (): void => {
            if (!realTour || span <= 1) return;
            const line = longTourSkippedLine(realTour.title, span, vKey);
            if (!varietySkipped.includes(line)) varietySkipped.push(line);
          };
          if (realTour && span > 1 && admit.kind !== 'row') {
            sayLong();
            if (m.tours.indexOf(realTour) < 0) { d++; barren++; continue; }
            m.tours.splice(m.tours.indexOf(realTour), 1);
            continue;
          }
          if (admit.kind === 'cap') {
            if (span > 1) sayLong();
            else if (!varietyCapped.has(vKey)) {
              varietySkipped.push(capSkippedLine(vKey));
              varietyCapped.add(vKey);
            }
            if (realTour && m.tours.indexOf(realTour) < 0) { d++; barren++; continue; }
            if (realTour) {
              m.tours.splice(m.tours.indexOf(realTour), 1);
              continue;
            }
            m.routeCursor++;
            d++;
            barren++;
            continue;
          }
          const others = block.interests.some((i) => varietyKey(i) !== vKey);
          if (!others) {
            days.push(noTourDay(dayNum, block.zone, ZONE_COORDS[block.zone], style === 'self'));
            used += 1;
            noteGap(variety);
            barren = 0;
            dayNum++;
            continue;
          }
          d++;
          barren++;
          continue;
        }
      }
      // Связка далёкого тура: день дороги туда и день обратно (этап 3, п. 1).
      const bundle = realTour ? farBundle.get(realTour.tourId) : undefined;
      const legDays = bundle ? 2 : 0;

      // Тур длиннее, чем дней осталось. НЕ режем: «три дня из
      // пятидневного тура» — не продукт, его нельзя купить. Пропускаем и
      // говорим об этом словами. Сравнивается с ОСТАТКОМ блока и поездки, а
      // не с блоком целиком (аудит 07.11, E1): тур на три дня, вставший на
      // последние два дня блока, резался — третьего дня не было, а цена в
      // смете оставалась полной.
      const room = tourRoom({ blockDays: block.activeDays, used, tripDays, departureDays: departureDays + backReserve, dayNum });
      // Кейс владельца 24.11–04.12 (22.11): пятидневный «Камчатка: термальный
      // маршрут» «не помещался» в 11 дней. Блок Авачинской зоны был урезан
      // раскладкой под Западную и Северную, а туда план не едет (туров нет,
      // правило 21.11), и их дни становились свободными. Если дальше нет ни
      // одной зоны с туром, а поездка тур вмещает, — блок растягивается под
      // тур, как растяжка в начале блока (08.10), и это сказано.
      // Растяжка не вытесняет другие просьбы: после тура остаётся хотя бы по
      // дню на каждое ещё не поставленное занятие блока (иначе 12-дневная
      // Ключевская съела бы треккинг двухнедельной поездки — тест 08.10).
      let rescued = false;
      if (span > room && !bundle && realTour && style !== 'self' && block.zone === 'avachinsky' && !block.tail
        && span + othersWaiting + heliReserve <= lastDay - dayNum + 1 && await laterBlocksHaveNoTours(bi)) {
        extendedForTour.push({ title: realTour.title, span, zone: block.zone, planned: block.activeDays });
        block.activeDays = used + span;
        rescued = true;
      }
      // Связке не хватает дней блока, а поездка её вмещает и дальше нет зоны
      // с туром — блок растягивается под связку, как под многодневный тур.
      // Связке не хватает дней блока (в том числе хвостового), а поездка её
      // вмещает вместе с днями следующих блоков — блок растягивается под
      // связку, как под многодневный тур. Дни следующих блоков не отнимаются.
      if (bundle && realTour && span + legDays > room) {
        const laterDays = zoneBlocks.slice(bi + 1).reduce((n, b) => n + b.activeDays, 0);
        if (span + legDays + othersWaiting + heliReserve + laterDays <= lastDay - dayNum + 1) {
          block.activeDays = used + span + legDays;
        }
      }
      if (bundle && realTour && span + legDays > tourRoom({ blockDays: block.activeDays, used, tripDays, departureDays: departureDays + backReserve, dayNum })) {
        farTourLines.set(realTour.tourId, farBundleNoRoomLine(realTour.title, bundle, span + legDays));
        missFor(interest, farDayTourReason(realTour.title, bundle));
        // Не «дней не осталось» навсегда: блоки дальше могут не состояться
        // (прод 22.11, лето: ID5 снят, а дни 4–5 и 7–11 остались без тура) —
        // связка ждёт хвоста, как тур без выезда в днях блока. Встанет —
        // строка отказа снимается (placedTours).
        waitingTours.push({ tour: realTour, interest, zone: block.zone });
        m.tours.splice(m.tours.indexOf(realTour), 1);
        continue;
      }
      if (span > room && !rescued) {
        if (realTour) {
          tooLong.add(`${realTour.title} (${span} дн.)`);
          missFor(interest, `«${realTour.title}» — ${span} дн., длиннее оставшихся дней поездки`);
          // Тур снят из очереди — материал продвинулся, и оборот не бесплодный
          // (разбор 08.11): два длинных тура подряд закрывали блок, не дойдя
          // до «Восхождения на Авачинский», который в этот день проходил.
          // Очередь конечна, поэтому цикл кончится сам.
          m.tours.splice(m.tours.indexOf(realTour), 1);
          continue;
        }
        if (route) m.routeCursor++;
        d++; barren++;
        continue;
      }

      barren = 0;

      // Связка далёкого тура (этап 3, п. 1): сначала день дороги к месту.
      // Тип `travel`: цены у дороги нет (её называет перевозчик), ночь — у
      // места (roadLeg.nightOnSite, lib/planner/lodging-included).
      if (bundle && realTour) {
        days.push({
          day: dayNum++, type: 'travel', zone: block.zone,
          title: `Дорога к месту тура «${realTour.title}»`,
          description: roadToTourText(realTour.title, bundle),
          activityType: 'travel', priceFrom: 0, priceTo: 0,
          coords: [realTour.lat, realTour.lng], defaultTransport: 'jeep', allowedTransports: ['jeep'],
          difficulty: 'easy', childFriendly: true, minChildAge: 0, dayWarnings: [],
          roadLeg: { tourId: realTour.tourId, direction: 'to', km: bundle.km, hours: bundle.hours, nightOnSite: 'tour' },
        });
      }

      const atPlace = realTour ? placeZoneOfTour(realTour) : null;
      const placeView: { zoneShown?: ZoneId; weatherPoint?: [number, number] } = {};
      if (atPlace?.zone && atPlace.zone !== block.zone) {
        placeView.zoneShown = atPlace.zone;
        placeView.weatherPoint = atPlace.point;
      } else if (atPlace?.fromCoords) {
        placeView.weatherPoint = atPlace.point;
      }
      const coords: [number, number] = realTour
        ? [realTour.lat, realTour.lng]
        : route ? [route.lat, route.lng] : ZONE_COORDS[block.zone];
      // Заголовок дня без тура и маршрута — с заглавной (#3338: «вулканы —
      // Авачинская зона» стоял заголовком карточки со строчной).
      const title = realTour?.title ?? route?.title
        ?? `${upperFirst(ACTIVITY_NAMES[interest] ?? interest)} — ${ZONE_NAMES[block.zone]}`;

      // Занятие не по возрасту сюда не доходит: его убирает splitByChildAge
      // до раскладки (08.10). childOk остаётся признаком дня, а не фильтром.
      const childOk = youngest === null || youngest >= c.minChildAge;
      const dayWarnings: string[] = [];
      dayWarnings.push(...activityDayNotes(c, dayMonth));
      const tourOver = realTour && tourLoads ? firstOverLimit(tourLoads.get(realTour.tourId) ?? [], group) : null;
      if (tourOver) {
        dayWarnings.unshift(`Природоохранный лимит в ваши даты: ${overLimitText(tourOver)}. Уточните у оператора другую дату.`);
      }
      // «С оператором», а тура на день нет — говорим на самом дне, а не
      // подменяем молча самостоятельным выходом.
      if (style === 'operator' && !realTour) dayWarnings.unshift(NO_OPERATOR_TOUR_NOTE);
      // Общий день (ни тура, ни маршрута) по активности, куда без гида
      // нельзя, — не приглашение идти самому: говорим это на самом дне.
      if (style === 'mixed' && !realTour && !route) {
        const guideOnly = activitySelfBlocker(interest);
        if (guideOnly) dayWarnings.unshift(`Только с гидом: ${guideOnly}. Ищите тур оператора.`);
        // Вне сезона по ориентиру — говорится и у занятия «только с гидом»
        // (разбор 14.11, движок-10): в феврале у вулкана стояло одно «Только с
        // гидом», и общий день читался как обычный сезонный выход.
        if (requestOnlyToday) dayWarnings.unshift(OUT_OF_SEASON_DAY_NOTE);
      }

      // Health compatibility check
      const healthCheck = assessHealthCompatibility(
        interest, profile.seasickness ?? false, profile.healthNotes, profile.mobilityLevel
      );
      dayWarnings.push(...healthCheck.warnings);

      // Allowed transports = intersection of zone + activity
      const zoneTransports = ZONE_ALLOWED_TRANSPORT[block.zone];
      let allowed = c.allowedTransports.filter(t => zoneTransports.includes(t));

      // Seasickness: replace boat with best non-boat alternative
      if (profile.seasickness && allowed.includes('boat')) {
        const noBoat = allowed.filter(t => t !== 'boat');
        if (c.requiredTransport === 'boat') {
          dayWarnings.unshift('Морская болезнь: этот выход на воду. Примите таблетки от укачивания заранее. Уточните у оператора береговую альтернативу.');
        } else {
          allowed = noBoat.length > 0 ? noBoat : allowed;
          dayWarnings.unshift('Маршрут скорректирован: береговой / джип-вариант вместо катера.');
        }
      }

      const transport = c.requiredTransport && !(profile.seasickness && c.requiredTransport === 'boat')
        ? c.requiredTransport
        : (allowed.includes(c.defaultTransport) ? c.defaultTransport : allowed[0] ?? 'walking');

      // Seasickness alternative for boat_required activities
      let dayTitle = title;
      // Только день без тура (разбор 14.11, движок-6): у тура на катере
      // название тура, его цена и выход на воду — «береговой маршрут» над
      // ним выдавал катер за берег человеку, которого укачивает.
      if (profile.seasickness && c.requiredTransport === 'boat' && interest === 'boat_trip' && !realTour) {
        dayTitle = 'Прогулка вдоль Авачинской бухты (береговой маршрут)';
      }
      for (const note of notesForPlanDay(
        `${dayTitle} ${realTour?.shortDescription ?? ''} ${route?.title ?? ''}`,
        [block.zone],
        mchsWarnings,
      )) {
        if (!dayWarnings.includes(note)) dayWarnings.push(note);
      }

      // Build reality-enriched DayPlan fields
      let realTourData: DayPlan['realTour'];
      let realPrice: number | undefined;
      let priceMissing: string | undefined;
      let availableDate: string | undefined;
      let slotsRemaining: number | undefined;
      let vedarSeats: true | undefined;
      let availability: DayPlan['availability'];
      let availabilityCheckedAt: string | undefined;
      let capacityWarning: string | undefined;
      let alternatives: DayPlan['alternatives'];
      let qualityScore: number | undefined;

      if (realTour) {
        realTourData = {
          tourId: realTour.tourId,
          operatorName: realTour.operatorName,
          operatorSlug: realTour.operatorSlug,
          operatorRating: realTour.operatorRating,
          tourRating: realTour.tourRating,
          reviewCount: realTour.tourReviewCount,
          verified: realTour.operatorVerified,
          ...(realTour.maxParticipants !== null ? { maxParticipants: realTour.maxParticipants } : {}),
          ...(realTour.minParticipants !== null ? { minParticipants: realTour.minParticipants } : {}),
          weatherDependent: realTour.weatherDependent,
          activityType: realTour.activityType,
          title: realTour.title,
          shortDescription: realTour.shortDescription,
          included: realTour.included,
          durationHours: realTour.durationHours,
          priceUnit: realTour.priceUnit,
          durationDays: tourDurationDays({
            multi_day_count: realTour.multiDayCount,
            duration_hours: realTour.durationHours === null ? null : Number(realTour.durationHours),
          }),
          lodgingIncluded: lodgingIncluded(realTour.included),
          ...(realTour.slug ? { slug: realTour.slug } : {}),
        };

        // Check availability for this tour — на дату именно этого дня, а не
        // первым слотом диапазона поездки: остаток соседней даты дню не принадлежит.
        const dayDate = profile.arrivalDate ? dateOfTripDay(profile.arrivalDate, dayNum) : null;
        if (profile.arrivalDate && profile.departureDate) {
          // Отказ чтения — даты и остатка не называем вовсе (не «0 мест»).
          const slots = await fetchAvailabilityForTour(
            realTour.tourId, profile.arrivalDate, profile.departureDate, cache
          ).catch(availabilityUnread(realTour.tourId));
          const daySlot = slots === null ? null : slotOnTripDay(slots, profile.arrivalDate, dayNum);
          availability = slots === null ? 'unread' : daySlot ? 'open' : 'none';
          availabilityCheckedAt = new Date().toISOString();
          if (daySlot) {
            availableDate = daySlot.date;
            // Дата с меткой Ведара — без числа мест (пункт 0.8 плана броней).
            if (daySlot.vedarSeats === true) vedarSeats = true;
            else slotsRemaining = daySlot.remaining;
            // Строка о местах — одним правилом с правкой плана (tour-day-reread).
            capacityWarning = capacityWarningFor(daySlot.remaining, realTour.maxParticipants, groupSize(profile), daySlot.vedarSeats === true);
          }
        }

        // Тур без календаря, записанный сезон которого кончился (#3347):
        // заявку он принимает на любую дату (правило 08.10), и день плана
        // говорит, что о следующем сезоне в данных нет ни слова.
        const dateInfo = tourDates.get(realTour.tourId);
        if (dateInfo?.kind === 'request' || dateInfo?.kind === 'dated') {
          realTourData.calendar = dateInfo.kind;
        }
        if (dateInfo?.kind === 'request') {
          const seasonNote = pastSeasonNote({
            season_start: dateInfo.seasonStart, season_end: dateInfo.seasonEnd,
            duration_type: dateInfo.days > 1 ? 'multi_day' : null, multi_day_count: dateInfo.days, duration_hours: null,
          }, today);
          if (seasonNote && !dayWarnings.includes(seasonNote)) dayWarnings.push(seasonNote);
        }

        // Цена — по правилу брони, для этой группы и на дату этого дня
        // (#2304): ступени по размеру группы и правила цены на дату. Группе
        // вне ступеней цену называет оператор — у дня цены нет, и это сказано,
        // а не подставлена заголовочная.
        const priced = await planTourPrice({
          tourId: realTour.tourId, basePrice: realTour.basePrice, priceUnit: realTour.priceUnit,
          participants: groupSize(profile),
          multiDayCount: realTour.multiDayCount,
          durationHours: realTour.durationHours === null ? null : Number(realTour.durationHours),
          tourDate: dayDate,
        });
        if (priced.kind === 'priced' && priced.unitPrice > 0) {
          realPrice = priced.unitPrice;
          if (priced.label) realTourData.priceLabel = priced.label;
        } else {
          priceMissing = missingPriceText(priced);
        }

        // Contingency alternatives
        const alts = await fetchContingencyAlternatives(realTour.tourId, cache);
        if (alts.length > 0) {
          alternatives = alts.map(a => ({
            tourId: a.tourId,
            title: a.title,
            price: a.basePrice,
            discountPercent: a.discountPercent,
          }));
        }

        // Quality score
        const revSignals = await fetchReviewSignals(realTour.tourId, cache);
        qualityScore = computeQualityScore({
          tourRating: realTour.tourRating,
          tourReviewCount: realTour.tourReviewCount,
          operatorRating: realTour.operatorRating,
          operatorReviewCount: realTour.operatorReviewCount,
          operatorVerified: realTour.operatorVerified,
          recentPositivePercent: revSignals?.recentPositivePercent ?? 0,
          verifiedReviewCount: revSignals?.verifiedReviews ?? 0,
        });
      }

      days.push({
        day: dayNum++, type: 'activity', zone: block.zone,
        title: dayTitle,
        // Справка вида (seasonNote) — только когда тура нет: у тура без
        // короткого описания она подписывала чужой тур — в плане июня день с
        // туром на Горелый шёл под «Восхождение на Авачинский…», а сезон
        // Авачинского в базе — с 1 июля (Сыщик 20.11).
        description: realTour ? (realTour.shortDescription ?? '') : (c.seasonNote ?? ''),
        activityType: realTour && vKey === 'hot_spring' && varietyKey(interest) !== 'hot_spring' ? 'hot_spring' : interest,
        // Цена дня — только цена тура оператора (слово владельца 14.11
        // «5 -1»): справочной вилки вида активности больше нет, её числа были
        // зашиты в код. Тура нет — цену называет исполнитель (смета).
        priceFrom: realPrice ?? 0,
        priceTo: realPrice ?? 0,
        coords,
        defaultTransport: transport,
        allowedTransports: allowed.length > 0 ? allowed : [transport],
        difficulty: (realTour?.difficulty as DayPlan['difficulty']) ?? c.difficulty,
        childFriendly: childOk,
        minChildAge: c.minChildAge,
        // Минимум группы тура (E3): группа меньше — «нужен набор группы».
        dayWarnings: withGroupMinimum(
          realTour && roadOfTour.has(realTour.tourId) ? [...dayWarnings, roadDayLine(roadOfTour.get(realTour.tourId)!)]
            : !realTour && route && roadOfRoute.has(route.id) ? [...dayWarnings, roadDayLine(roadOfRoute.get(route.id)!, true)]
              : !realTour && route && noRoadRoutes.has(route.id) ? [...dayWarnings, selfNoRoadDayLine()]
                : dayWarnings,
          realTour?.minParticipants, groupSize(profile)),
        activityMode: activityMode({ realTour, route }),
        ...(route ? { routeId: route.id } : {}),
        ...(realTour && realTour.coordsKnown === false ? { pointUnknown: true } : {}),
        ...placeView,
        realTour: realTourData,
        realPrice,
        priceMissing,
        availableDate,
        slotsRemaining,
        availability,
        availabilityCheckedAt,
        capacityWarning,
        ...(vedarSeats ? { vedarSeats } : {}),
        alternatives,
        qualityScore,
      });

      // Продолжение многодневного тура: те же дни поездки, но БЕЗ повторной
      // цены и без второй карточки тура. Цена многодневного тура — за весь
      // тур, а не за сутки; посчитать её N раз значило бы умножить счёт.
      for (let extra = 1; extra < span && used + extra <= block.activeDays && dayNum <= lastDay; extra++) {
        const continuedWarnings = notesForPlanDay(
          `${dayTitle} ${realTour?.shortDescription ?? ''}`,
          [block.zone],
          mchsWarnings,
        );
        days.push({
          day: dayNum++, type: 'activity', zone: block.zone,
          title: `${dayTitle} — день ${extra + 1} из ${span}`,
          description: 'Продолжение многодневного тура. Цена учтена в первом дне.',
          activityType: interest,
          priceFrom: 0, priceTo: 0,
          coords, defaultTransport: transport,
          allowedTransports: allowed.length > 0 ? allowed : [transport],
          difficulty: (realTour?.difficulty as DayPlan['difficulty']) ?? c.difficulty,
          childFriendly: childOk, minChildAge: c.minChildAge,
          dayWarnings: continuedWarnings,
          activityMode: activityMode({ realTour, route }),
          // Тот же тур — значит и ночь его, и смета её не считает отдельно.
          realTour: realTourData,
          ...(realTour && realTour.coordsKnown === false ? { pointUnknown: true } : {}),
          ...placeView,
        });
      }

      // …и день дороги обратно в Петропавловск.
      if (bundle && realTour) {
        days.push({
          day: dayNum++, type: 'travel', zone: block.zone,
          title: `Дорога обратно от тура «${realTour.title}»`,
          description: roadBackText(realTour.title, bundle),
          activityType: 'travel', priceFrom: 0, priceTo: 0,
          coords: PKC_COORDS, defaultTransport: 'jeep', allowedTransports: ['jeep'],
          difficulty: 'easy', childFriendly: true, minChildAge: 0, dayWarnings: [],
          roadLeg: { tourId: realTour.tourId, direction: 'back', km: bundle.km, hours: bundle.hours, nightOnSite: 'tour' },
        });
        bundledLines.set(realTour.tourId, farBundleLine(realTour.title, bundle));
      }

      used += span;
      used += legDays;
      if (realTour || route) noteVariety(variety, vKey, realTour ? span : 1, realTour?.place?.name ?? realTour?.tourId ?? null);
      if (legDays > 0) noteGap(variety);
      d++;
      // Взятый тур уходит из очереди и больше не встаёт; маршрут — свой счёт.
      if (realTour) {
        m.tours.splice(m.tours.indexOf(realTour), 1);
        placedTours.add(realTour.tourId);
      } else if (route) m.routeCursor++;
      activeSinceRest += span;

      // Insert rest day after hard activities (if budget allows)
      // Только после настоящего тяжёлого дня — тура или маршрута (разбор
      // 14.11, движок-8): общий день «Вулканы — на выбор» восхождением не
      // является, а отдых за ним занимал дату единственного выезда тура.
      if (c.difficulty === 'hard' && (realTour || route) && used < block.activeDays && dayNum <= lastDay - 1) {
        days.push({
          day: dayNum++, type: 'rest', zone: block.zone,
          title: 'День отдыха. Термальные источники',
          description: 'Восстановление после сложной активности. Горячие источники, прогулки.',
          activityType: 'hot_spring',
          priceFrom: 0, priceTo: 0,
          coords: block.zone === 'avachinsky' ? PKC_COORDS : ZONE_COORDS[block.zone],
          defaultTransport: 'walking', allowedTransports: ['walking'],
          difficulty: 'easy', childFriendly: true, minChildAge: 0, dayWarnings: [],
        });
        // Отдых после тяжёлого дня засчитывается в просьбу человека: он
        // просил дни отдыха, а не отдых сверх необходимого восстановления.
        if (restLeft > 0) { restLeft--; activeSinceRest = 0; }
        else used += 1;
        // День отдыха разрывает подряд идущую тему: следующий выезд той же
        // категории уже не «день за днём».
        noteGap(variety);
      }

      // Отдых по просьбе — ровно между активными днями, а не хвостом.
      if (restLeft > 0 && activeSinceRest >= restEvery && dayNum <= lastDay) {
        days.push(requestedRestDay(dayNum++, block.zone));
        restLeft--;
        activeSinceRest = 0;
        noteGap(variety);
      }
    }

    // Туры, не дождавшиеся выезда в днях блока, — в хвост (вдруг их дата —
    // свободный день поездки) и в «Важно», если дня так и не нашлось.
    for (const [interest, m] of material) {
      for (const t of m.deferred) waitingTours.push({ tour: t, interest, zone: block.zone });
    }

    prevZone = block.zone;
  }

  // ── Возвращение в Авачинскую зону, если последняя зона не она ──
  //
  // День возвращения зарезервирован ещё при входе в зону (zone-leg.ts), так что
  // место под него есть по построению. Самопроверка ниже всё равно стоит: если
  // резерв когда-нибудь разойдётся с раскладкой, план не должен УМОЛЧАТЬ об
  // этом — до 27.09 он именно умалчивал, и человек улетал из Петропавловска,
  // ночуя в Западной зоне.
  let returnLegMissing: ZoneId | null = null;
  const backEdge = prevZone !== 'avachinsky' ? ZONE_GRAPH[prevZone]?.['avachinsky'] : undefined;
  if (backEdge && !backEdge.needsTravelDay) {
    // Ребро возвращения дня не требует (аудит 07.11, E9): вертолётный выезд в
    // Северную зону — из города и обратно в тот же день, ночь в городе
    // (ZONE_SLEEPS_IN). Ни пустого «дня возвращения», ни тревоги «дня на
    // возвращение нет»: до 07.11 проба «7 дней, гейзеры» кончалась ложной
    // критической тревогой. Тем же ребром мерит и вход в зону (needsTravelDay).
    prevZone = 'avachinsky';
  } else if (prevZone !== 'avachinsky' && dayNum <= tripDays - departureDays) {
    if (backEdge) {
      days.push({
        day: dayNum++, type: 'travel', zone: 'avachinsky',
        title: `Возвращение: ${ZONE_NAMES[prevZone]} → Петропавловск`,
        description: backEdge.transports.includes('jeep')
          ? `Переезд ~${backEdge.travelHours ?? '?'}ч`
          : 'Перелёт на вертолёте',
        activityType: 'travel', priceFrom: 0, priceTo: 0,
        coords: PKC_COORDS, defaultTransport: backEdge.transports[0],
        allowedTransports: backEdge.transports, difficulty: 'easy',
        childFriendly: true, minChildAge: 0,
        dayWarnings: notesForPlanDay(
          `Возвращение: ${ZONE_NAMES[prevZone]} Петропавловск`,
          [prevZone, 'avachinsky'],
          mchsWarnings,
        ),
      });
      prevZone = 'avachinsky';
    } else {
      returnLegMissing = prevZone;
    }
  } else if (prevZone !== 'avachinsky') {
    returnLegMissing = prevZone;
  }

  // ── Резерв на нелётную погоду — после возвращения, перед отъездом ──
  //
  // Разбор 14.11 (движок-4/7): резерв стоял в Петропавловске РАНЬШЕ дня
  // возвращения из Западной зоны и ставился по просьбе, а не по плану — при
  // вертолёте вне сезона, в «Сам» (вертолёт не ставится) и при убранных по
  // возрасту гейзерах. Теперь — только если вертолётный день в плане есть.
  const heliDayPlanned = days.some((d) => d.type === 'activity' && d.defaultTransport === 'helicopter');
  // Резерву день оставлен первым, а встаёт он последним — перед вылетом
  // (21.11: свободный день вставал после резерва, когда дальняя зона без
  // тура перестала съедать дни).
  const bufferWanted = needsHeliBuffer && heliDayPlanned && dayNum <= tripDays - departureDays ? 1 : 0;

  // ── Отдых по просьбе, не вставший между активными днями ──
  // (блоки кончились раньше, чем подошла его очередь). Сверх срока — нет.
  while (restLeft > 0 && dayNum <= tripDays - departureDays - bufferWanted) {
    days.push(requestedRestDay(dayNum++, 'avachinsky'));
    restLeft--;
  }

  // ── Один свободный день, если бюджет остался ──
  //
  // Раньше здесь стоял `while`, добивавший остаток поездки копиями одной и
  // той же строки про рыбный рынок. Свободный день в поездке — норма, восемь
  // одинаковых свободных дней — не план, а заполненная пустота. Один день
  // выдаётся, остаток честно остаётся незаполненным: о нём говорит
  // предупреждение в `recommendTrip`.
  if (dayNum <= tripDays - departureDays - bufferWanted) {
    days.push({
      day: dayNum++, type: 'activity', zone: 'avachinsky',
      title: 'Свободный день. Город, сувениры, рыбный рынок',
      description: 'Прогулка по Петропавловску, смотровые площадки, кафе.',
      activityType: 'city', priceFrom: 0, priceTo: 0,
      coords: PKC_COORDS, defaultTransport: 'walking',
      allowedTransports: ['walking', 'jeep'], difficulty: 'easy',
      childFriendly: true, minChildAge: 0,
      dayWarnings: style === 'operator' ? ['Свободный день: тур оператора на него не ставили.'] : [],
      // Город пешком — самостоятельный день, тура за ним нет.
      activityMode: 'self',
    });
  }

  if (bufferWanted > 0) {
    days.push({
      day: dayNum++, type: 'buffer', zone: 'avachinsky',
      title: 'Резервный день (нелётная погода)',
      description: 'Если все вертолётные экскурсии состоялись — свободный день: термальные источники, город, сувениры.',
      activityType: 'hot_spring',
      priceFrom: 0, priceTo: 0,
      coords: PKC_COORDS, defaultTransport: 'walking',
      allowedTransports: ['walking', 'jeep'], difficulty: 'easy',
      childFriendly: true, minChildAge: 0,
      dayWarnings: ['Резерв на случай отмены вертолётных рейсов из-за погоды'],
    });
  }

  // Поездка от семи дней — один день на погоду, обычно предпоследний
  // (разбор программ операторов). Вертолётный резерв выше уже занял это
  // место: второй не добавляем. День с туром и день восстановления после
  // тяжёлого выхода не отнимаем. Дыры в нумерации — незаполненные даты:
  // предпоследнюю из них называем резервом, программу на неё не выдумываем.
  const weatherReserveTitle = 'Резервный день на погоду';
  if (tripDays >= 7 && !days.some((d) => d.type === 'buffer' || d.title === weatherReserveTitle)) {
    const reserveBody = {
      title: weatherReserveTitle,
      description: 'В поездке от семи дней один день оставлен на погоду. Чем его занять — по тому, что уже стоит в плане; отдельную программу на этот день не выдумываем.',
      activityType: 'rest' as const,
      priceFrom: 0,
      priceTo: 0,
      dayWarnings: ['Резерв на погоду. Это не тур и не обещание, что выезд перенесётся.'],
    };
    const taken = new Set(days.map((d) => d.day));
    const lastOpen = departureDays > 0 ? tripDays - 1 : tripDays;
    let reserveDay = 0;
    for (let n = lastOpen; n >= 2; n--) {
      if (!taken.has(n)) { reserveDay = n; break; }
    }
    if (reserveDay > 0) {
      const reserve: DayPlan = {
        day: reserveDay, type: 'rest', zone: 'avachinsky',
        ...reserveBody,
        coords: PKC_COORDS, defaultTransport: 'walking',
        allowedTransports: ['walking', 'jeep'], difficulty: 'easy',
        childFriendly: true, minChildAge: 0,
      };
      // Дыра может быть раньше уже поставленного дня (сезон начался позже).
      // В конец списка такой день вставать нельзя: ночь и соседство читают
      // массив по порядку, а не по номеру.
      const at = days.findIndex((d) => d.day > reserveDay);
      if (at < 0) days.push(reserve);
      else days.splice(at, 0, reserve);
    } else {
      const freeTitle = new Set([NO_TOUR_DAY_TITLE, NO_SELF_ROUTE_DAY_TITLE, 'Свободный день. Город, сувениры, рыбный рынок']);
      let reserveAt = -1;
      for (let i = days.length - 1; i >= 0; i--) {
        const d = days[i]!;
        if (d.realTour || !freeTitle.has(d.title)) continue;
        reserveAt = i;
        break;
      }
      if (reserveAt >= 0) {
        const d = days[reserveAt]!;
        days[reserveAt] = { ...d, ...reserveBody };
      }
    }
  }

  // ── Последний день: вылет ──
  //
  // Номер дня вылета — ДАТА ОТЪЕЗДА, а не счётчик заполненных дней (правка
  // 27.09). Раньше день вылета получал `dayNum`, то есть съезжал вперёд ровно
  // на столько, сколько дней движок не смог наполнить: поездка 10.07-17.07
  // показывала «Сборы утром. Трансфер в аэропорт» шестым днём из семи. Человек
  // читает последнюю строку плана как день своего рейса — и получал не ту дату.
  // Про сам недобор говорит отдельное предупреждение «наполнили N из M», и
  // разрыв в нумерации теперь ему соответствует.
  //
  // У жителя края этого дня нет: `departureDayText` возвращает `null`, и
  // последний день поездки остаётся рабочим. Раньше он получал «Сборы утром.
  // Трансфер в аэропорт» — строку про рейс, которого нет.
  const departureDay = departureDayText(origin, profile.flightDepartureTime);
  if (departureDay && dayNum <= tripDays) {
    days.push({
      day: tripDays, type: 'departure', zone: 'avachinsky',
      title: departureDay.title,
      description: departureDay.description,
      activityType: 'departure', priceFrom: 0, priceTo: 0,
      coords: PKC_COORDS, defaultTransport: 'walking',
      allowedTransports: ['walking'], difficulty: 'easy',
      childFriendly: true, minChildAge: 0, dayWarnings: [],
    });
  }

  const preferenceNotes = describePreferences({
    style, restRequested, days, tripDays, origin,
    selfBlockedActivities, selfSkipped, selfSafetyUnchecked, noSlotTours,
  });

  // Туры, которым так и не нашлось дня с выездом: в плане их нет, в смете
  // тоже, а в «Важно» они названы с датами выезда (волна 3 аудита 07.11, 3.2).
  const offDays: DayPlanResult['offDays'] = [];
  const named = new Set<string>();
  for (const w of waitingTours) {
    if (placedTours.has(w.tour.tourId) || named.has(w.tour.tourId)) continue;
    // Связка далёкого тура названа своей строкой (farTours) — «нет выезда»
    // о ней было бы догадкой: выезд может быть, не нашлось трёх дней подряд.
    if (farBundle.has(w.tour.tourId)) continue;
    named.add(w.tour.tourId);
    if (offSeasonRequest.has(w.tour.tourId)) {
      missFor(interestOfTour.get(w.tour.tourId), `у «${w.tour.title}» нет подтверждённого выезда, по нашему ориентиру не сезон, а парк у места тура закрыт по сводке`);
      continue;
    }
    const gate = gated.get(w.tour.tourId);
    if (gate) {
      missFor(interestOfTour.get(w.tour.tourId), `у «${w.tour.title}» ${gate.clause}`);
      continue;
    }
    const info = tourDates.get(w.tour.tourId);
    offDays.push({ title: w.tour.title, dates: info?.kind === 'dated' ? [...info.dates] : [], interest: interestOfTour.get(w.tour.tourId) ?? w.interest, zone: w.zone });
    missFor(interestOfTour.get(w.tour.tourId), `у «${w.tour.title}» нет выезда в дни поездки`);
  }
  const offSeasonSkipped = [...offSeasonRequest.entries()].filter(([id]) => !placedTours.has(id)).map(([, title]) => title);
  const gateNotes = [...gated.entries()]
    .filter(([id]) => !placedTours.has(id))
    .map(([, g]) => ({ type: g.type, message: g.line }));

  return {
    days, unchecked: [...unchecked], spanUnknown: [...spanUnknown], tooLong: [...tooLong], extendedForTour, overLimit: [...overLimit], preferenceNotes,
    selfSkipped: [...selfSkipped], selfSafetyUnchecked, skippedLegs, returnLegMissing, offDays, offSeasonSkipped, gateNotes,
    varietySkipped,
    fillPool: fillPool.filter((c) => !placedTours.has(c.tourId)),
    missReasons: Object.fromEntries([...missReasons].map(([k, v]) => [k, [...v]])),
    skippedNoTour,
    // Строки — только про туры, что в плане стоят (noRoad, unread), и про
    // снятые (farTours): снятый тур строкой «нет дороги» не дублируется.
    roadNotes: {
      farTours: [
        // «Не поместился» не стоит рядом с «стоит связкой»: тур, что встал
        // позже (хвост), строки отказа не несёт (Bugbot #3722).
        ...[...farTourLines].filter(([id]) => !placedTours.has(id)).map(([, l]) => l),
        ...bundledLines.values(),
        // Связка была возможна, но тур так и не встал (нет выезда в нужный
        // день) — молчать нельзя; причина — даты, а не «одним днём».
        ...[...farBundle].filter(([id]) => !placedTours.has(id) && !farTourLines.has(id))
          .map(([id, e]) => farBundleNoDateLine(titleOfFar.get(id) ?? id, e)),
      ],
      noRoad: [...noRoadTours].filter(([id]) => placedTours.has(id)).map(([, t]) => t),
      unread: [...roadUnreadTours].filter(([id]) => placedTours.has(id)
        || (id.startsWith('route:') && days.some((d) => d.routeId === id.slice(6)))).map(([, t]) => t),
    },
  };
}

/** Короткий список: до трёх пунктов и «ещё N». */
function listShort(items: string[]): string {
  return items.slice(0, 3).join('; ') + (items.length > 3 ? ` и ещё ${items.length - 3}` : '');
}

/** Список коротких названий по-русски: «а», «а и б», «а, б и в», «а, б, в и ещё N». */
function listShortRu(items: string[]): string {
  const shown = items.slice(0, 3);
  if (items.length > 3) return `${shown.join(', ')} и ещё ${items.length - 3}`;
  if (shown.length <= 1) return shown[0] ?? '';
  if (shown.length === 2) return `${shown[0]} и ${shown[1]}`;
  return `${shown.slice(0, -1).join(', ')} и ${shown[shown.length - 1]}`;
}

/**
 * Заметки «что попросили — что вышло». Просьба не выполнена — говорится
 * словами и с причиной; молча выполненная наполовину просьба читалась бы как
 * выполненная целиком (§4.0).
 */
function describePreferences(input: {
  style: TravelStyle;
  restRequested: number;
  days: DayPlan[];
  tripDays: number;
  selfBlockedActivities: Map<string, string>;
  selfSkipped: Set<string>;
  selfSafetyUnchecked: boolean;
  noSlotTours: Set<string>;
  /** Прилетает или живёт в крае: у местного служебных дней нет. */
  origin: TripOrigin;
}): PreferenceNote[] {
  const notes: PreferenceNote[] = [];
  const { style, days } = input;
  const active = days.filter((d) => d.type === 'activity');

  if (style === 'self') {
    const blocked = [...input.selfBlockedActivities.values()];
    const skipped = [...input.selfSkipped];
    if (blocked.length > 0) {
      notes.push({
        topic: 'travel_style', status: 'partial',
        message: `Самостоятельно не ставим: ${listShort(blocked)}. Эти дни — только с гидом: выберите «С оператором» или «Вперемешку».`,
      });
    }
    if (input.selfSafetyUnchecked) {
      notes.push({
        topic: 'travel_style', status: 'partial',
        message: 'Не удалось проверить безопасность мест — самостоятельные выходы по ним не ставили. Попробуйте собрать маршрут ещё раз.',
      });
    } else if (skipped.length > 0) {
      notes.push({
        topic: 'travel_style', status: 'partial',
        message: `Не ставим без гида: ${listShort(skipped)}.`,
      });
    }
    if (notes.length === 0 && active.length === 0) {
      // Пустой план — не «исполнено»: исполнять было нечем.
      notes.push({
        topic: 'travel_style', status: 'not_honoured',
        message: 'Самостоятельных дней под ваши интересы и даты не нашлось.',
      });
    } else if (notes.length === 0) {
      notes.push({
        topic: 'travel_style', status: 'honoured',
        message: 'Все активные дни — самостоятельные: туры операторов не ставили.',
      });
    }
  }

  if (style === 'operator') {
    const withTour = active.filter((d) => d.activityMode === 'operator').length;
    const without = active.length - withTour;
    if (input.noSlotTours.size > 0) {
      notes.push({
        topic: 'travel_style', status: 'partial',
        message: `В ваши даты нет свободных мест: ${listShort([...input.noSlotTours])} — эти туры не ставили.`,
      });
    }
    if (withTour === 0) {
      notes.push({
        topic: 'travel_style', status: 'not_honoured',
        message: 'Туров операторов под ваши даты и интересы не нашли. Дни плана — без тура; сдвиньте даты или добавьте интересы.',
      });
    } else if (without > 0) {
      notes.push({
        topic: 'travel_style', status: 'partial',
        message: `С оператором — ${withTour} ${pluralDays(withTour)} из ${active.length}. На остальные тура в ваши даты нет — это отмечено на самих днях.`,
      });
    } else {
      // «Со свободными местами» — только когда группа и правда входит (разбор
      // 14.11, движок-9): у тура с потолком 10 при группе 12 день говорил
      // «вся группа не войдёт», а сводка — «со свободными местами».
      const crowded = active.filter((d) => d.activityMode === 'operator' && d.capacityWarning).length;
      // «Со свободными местами» — слово оператора; даты, которые открыл
      // Ведар, он не подтверждал (пункт 0.8 плана броней). Считаются первые
      // дни туров — у них есть проверка дат; продолжение многодневного тура
      // её не несёт, и «всех» с ним иначе не сказать никогда (ревью #4207).
      const tourStarts = active.filter((d) => d.activityMode === 'operator' && d.availability !== undefined).length;
      const vedarDays = active.filter((d) => d.activityMode === 'operator' && d.vedarSeats === true).length;
      const vedarWords = vedarDays === 0 ? ''
        : `${vedarDays >= tourStarts ? 'Даты всех туров плана' : `Даты части туров (таких дней ${vedarDays})`} открыл Ведар, а не оператор: места на них оператор не подтверждал.`;
      notes.push(crowded > 0
        ? {
          topic: 'travel_style', status: 'partial',
          message: `Все активные дни — туры операторов, но вся группа войдёт не везде: таких дней ${crowded}.${vedarWords ? ` ${vedarWords}` : ''} Это отмечено на самих днях.`,
        }
        : vedarDays > 0
          ? {
            topic: 'travel_style', status: 'honoured',
            message: `Все активные дни — туры операторов. ${vedarWords} Это отмечено на самих днях.`,
          }
          : {
            topic: 'travel_style', status: 'honoured',
            message: `Все активные дни — туры операторов со свободными местами на ваши даты.`,
          });
    }
  }

  if (input.restRequested > 0) {
    const planned = days.filter((d) => d.type === 'rest').length;
    if (planned >= input.restRequested) {
      notes.push({
        topic: 'rest_days', status: 'honoured',
        message: `Дней отдыха в плане: ${planned}.`,
      });
    } else {
      notes.push({
        topic: 'rest_days', status: planned > 0 ? 'partial' : 'not_honoured',
        message: `Отдыха поместилось ${planned} ${pluralDays(planned)} из ${input.restRequested}: в поездке ${input.tripDays} ${pluralDays(input.tripDays)}, `
          + (input.origin === 'local'
            ? 'и место нужно хотя бы одному активному дню. Добавьте дней, и отдыха станет больше.'
            : 'и место нужно прилёту, вылету и хотя бы одному активному дню. Добавьте дней, и отдыха станет больше.'),
      });
    }
  }

  return notes;
}

// ── Price breakdown ─────────────────────────────────────────────────────────
//
// Смета — lib/planner/estimate.ts (#2304): одна формула для движка, экрана и
// Кузьмича. Здесь — реэкспорт для прежних вызывающих.
export { calculatePriceBreakdown };


// ── AI itinerary ────────────────────────────────────────────────────────────

/** Первая буква — заглавная: заголовок дня из слова словаря (#3338). */
function upperFirst(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function buildAIPrompt(profile: TripProfile, zones: ZoneRecommendation[], days: DayPlan[], warnings: TripWarning[]): string {
  const groupDesc = [`${profile.adults} взрослых`];
  if (profile.children.length > 0) {
    groupDesc.push(`дети: ${profile.children.map(a => `${a} лет`).join(', ')}`);
  }

  const daysSummary = days.map(d => {
    let line = `День ${d.day} (${d.type}): ${d.title} [${d.zone}]`;
    if (d.realTour) {
      // Только имя (#3199, Б30): рейтинг неоценённого оператора — 0, и модель
      // называла туристу «0.0» или сочиняла оценку. Оценок модель не называет.
      line += ` — оператор: ${d.realTour.operatorName}`;
    }
    // Цена — с единицей тура: «за группу» без подписи модель пересказала бы
    // как цену с человека (#2304).
    if (d.realPrice) {
      line += ` — ${priceWithUnitWords(d.realPrice, d.realTour?.priceUnit)}`;
    } else if (d.priceMissing) {
      line += ' — цену для этой группы называет оператор';
    }
    if (d.weatherForecast) {
      line += ` | ${d.weatherForecast.description}, ${d.weatherForecast.tempMin}..${d.weatherForecast.tempMax} C`;
    }
    return line;
  }).join('\n');

  const warningsSummary = warnings
    .filter(w => !isHealthDerivedWarning(w))
    .filter(w => w.severity === 'critical' || w.severity === 'important')
    .map(w => `- ${w.message}`)
    .join('\n');

  return `Ты помощник туристического планирования на Камчатке. Создай вдохновляющее описание маршрута (5-8 предложений).

Группа: ${groupDesc.join(', ')}
Уровень: ${profile.fitnessLevel}
Бюджет: ${profile.budgetTier}
Даты: ${profile.arrivalDate ?? 'не указаны'} — ${profile.departureDate ?? 'не указаны'}

Зоны: ${zones.map(z => `${ZONE_NAMES[z.zone]} (${z.score}%)`).join(', ')}

План по дням:
${daysSummary}

${warningsSummary ? `Предупреждения:\n${warningsSummary}` : ''}

Опиши маршрут на русском, учитывая:
- Дни переезда и отдыха — это норма, не извиняйся за них
- Если есть дети — не пиши, что программа подобрана или адаптирована под детей: план этого не проверяет. О занятиях, не вошедших по возрасту, говори, только если они есть в предупреждениях
- Упомяни ключевые впечатления: что увидят, что почувствуют
- Если есть реальные операторы — называй их по имени; оценок и рейтингов не называй
- Если есть прогноз погоды — кратко упомяни что ожидать
- Если среди предупреждений есть МЧС или предупреждения о безопасности, не называй места и дни безопасными или без риска
- Не нумеруй дни, пиши связным текстом`;
}

/**
 * «Подробная программа» — текст модели по готовому плану. С 23.11 (фича 7)
 * веб-планер зовёт его по кнопке (/api/planner/itinerary), а не на каждую
 * сборку: план показывается сразу. Нет ответа — `null`, отказ назван в логе.
 */
export async function aiItineraryText(
  profile: TripProfile, zones: ZoneRecommendation[], days: DayPlan[], warnings: TripWarning[],
): Promise<string | null> {
  try {
    const messages: ChatMessage[] = [
      { role: 'system', content: 'Ты ассистент по туристическому планированию Камчатки.' },
      { role: 'user', content: buildAIPrompt(profile, zones, days, warnings) },
    ];
    const aiResponse = await callAIWithModelDirect(messages, getModelForAgent('planner'));
    return aiResponse?.trim() ? aiResponse : null;
  } catch (err) {
    // Запасной текст уже стоит; отказ модели называется в логе (§4.0).
    console.error('[planner] AI-маршрут не получен:', err instanceof Error ? err.message : String(err));
    return null;
  }
}

// ─── Main export ─────────────────────────────────────────────────────────────

/**
 * `itinerary: 'plain'` — без AI-пересказа маршрута. Его зовёт make_trip_plan
 * Кузьмича и публичного MCP, который поле itinerary не читает вовсе: каждый
 * анонимный вызов платил флагманскую модель и ждал до 15 с ради строки,
 * выброшенной следом (проверка MCP 29.09). Веб-планер и агентство — как были.
 */
export interface RecommendTripOptions {
  itinerary?: 'ai' | 'plain';
  /**
   * Замер этапов сборки (фича 7, 23.11): имя этапа и сколько он занял, мс.
   * Только числа — без данных плана; зовущий кладёт их в Server-Timing/лог.
   */
  onStage?: (stage: string, ms: number) => void;
  /**
   * Мини-план одного дня для заполнения пустого дня (23.11): без второго
   * заполнения внутри (иначе рекурсия) и без туров, уже стоящих в плане.
   */
  fillFor?: { excludeTourIds: ReadonlySet<string> };
}

/** Секундомер этапов: каждый `mark` — время с прошлого `mark`. */
function stageClock(onStage?: (stage: string, ms: number) => void): (stage: string) => void {
  let last = performance.now();
  return (stage) => {
    const now = performance.now();
    onStage?.(stage, Math.round(now - last));
    last = now;
  };
}

/**
 * Жильё платформы рядом с точкой (этап 3): до двух объектов в 30 км по
 * прямой, живым запросом (наличие не кэшируется). `null` — не прочиталось.
 */
async function lodgingNearPoint(lat: number, lng: number): Promise<Array<{ name: string; km: number }> | null> {
  try {
    const { rows } = await pool.query<{ name: string; dist_km: string }>(
      `SELECT x.name, x.dist_km FROM (
         SELECT a.name,
                6371 * 2 * asin(sqrt(
                  power(sin(radians(((a.coordinates->>'lat')::float8 - $1) / 2)), 2)
                  + cos(radians($1)) * cos(radians((a.coordinates->>'lat')::float8))
                  * power(sin(radians(((a.coordinates->>'lng')::float8 - $2) / 2)), 2))) AS dist_km
           FROM accommodations a
          WHERE ${publicAccommodationSql('a')}
            AND (a.coordinates->>'lat') ~ '^-?[0-9]+(\\.[0-9]+)?$'
            AND (a.coordinates->>'lng') ~ '^-?[0-9]+(\\.[0-9]+)?$'
       ) x WHERE x.dist_km <= 30 ORDER BY x.dist_km LIMIT 2`,
      [lat, lng],
    );
    return rows.map((r) => ({ name: r.name, km: Number(r.dist_km) }));
  } catch (err) {
    console.error('[planner] жильё у места тура не прочиталось:', err instanceof Error ? err.message : String(err));
    return null;
  }
}

/** Сезон тура (как записал оператор) пересекает даты поездки; нет записи — пересекает. */
function seasonMeetsTrip(t: { seasonStart: string | null; seasonEnd: string | null }, from?: string, to?: string): boolean {
  if (!from || !to) return true;
  if (t.seasonEnd && t.seasonEnd.slice(0, 10) < from) return false;
  if (t.seasonStart && t.seasonStart.slice(0, 10) > to) return false;
  return true;
}

/**
 * Соседние дни с РАЗНЫМИ турами (аудит дорог 22.11, п. 5): накануне ночь у
 * места тура (проживание в туре или многодневный тур), а до места сегодняшнего
 * тура дальше порога по дороге — утром к началу не успеть. День не снимается
 * (оба тура продаёт оператор, трансфер может быть его), а говорит это числом.
 * Точки без данных (`pointUnknown`) не сравниваются: «не знаем» не «далеко».
 */
async function markFarAdjacentTours(days: DayPlan[]): Promise<void> {
  for (let i = 1; i < days.length; i++) {
    const prev = days[i - 1];
    const cur = days[i];
    if (!prev.realTour || !cur.realTour || prev.realTour.tourId === cur.realTour.tourId) continue;
    if (prev.pointUnknown || cur.pointUnknown) continue;
    // Многодневный тур — по дням брони (`durationDays`, multi_day_count) или
    // по часам: у тура «5 дней» часы бывают пустыми (Bugbot #3713).
    const nightOnSite = prev.realTour.lodgingIncluded === true
      || (prev.realTour.durationDays ?? 0) > 1 || (prev.realTour.durationHours ?? 0) > 24;
    if (!nightOnSite) continue;
    if (straightKm({ lat: prev.coords[0], lng: prev.coords[1] }, { lat: cur.coords[0], lng: cur.coords[1] }) < ROAD_CHECK_MIN_KM) continue;
    const road = await roadEstimate(prev.coords, cur.coords);
    if (tooFarForDayTrip(road)) {
      cur.dayWarnings = [...cur.dayWarnings, adjacentToursLine(prev.title.replace(/ — день \d+ из \d+$/, ''), road)];
    }
  }
}

/** Дни «на своё усмотрение» в Авачинской зоне — местом из каталога, если база ответила. */
async function withCatalogFreeDays(days: DayPlan[], profile: TripProfile): Promise<DayPlan[]> {
  const need = days.some((d) => d.title === NO_TOUR_DAY_TITLE || d.title === NO_SELF_ROUTE_DAY_TITLE);
  if (!need) return days;
  const month = monthOfIsoDate(profile.arrivalDate) ?? monthOfIsoDate(kamchatkaToday()) ?? 1;
  const places = await fetchSelfFillPlaces(month);
  return assignCatalogFreeDays(days, places, '');
}

/**
 * Зона и точка главного места тура (23.11). Записанная зона места, широта
 * южнее порога — южная. Точка далеко от Авачи при подписи «avachinsky» или
 * без зоны — север/восток по `placePoint` (Толбачик). Координат нет — не
 * угадываем. `fromCoords` — точка настоящая, по ней и прогноз, а не центр зоны.
 */
export function placeZoneOfTour(t: Pick<RealTour, 'place' | 'lat' | 'lng' | 'coordsKnown'>): { zone: ZoneId | null; point: [number, number]; fromCoords: boolean } | null {
  const p = t.place;
  const placeLat = p && typeof p.lat === 'number' && Number.isFinite(p.lat) ? p.lat : null;
  const placeLng = p && typeof p.lng === 'number' && Number.isFinite(p.lng) ? p.lng : null;
  const tourKnown = t.coordsKnown !== false && typeof t.lat === 'number' && typeof t.lng === 'number'
    && Number.isFinite(t.lat) && Number.isFinite(t.lng) && t.lat !== 0 && t.lng !== 0;
  const lat = placeLat ?? (tourKnown ? t.lat : null);
  const lng = placeLng ?? (tourKnown ? t.lng : null);
  const view = placePoint({ recordedZone: p?.zone ?? null, lat, lng });
  if (!view) return null;
  const zone = view.zone;
  if (!zone) {
    if (!view.point) return null;
    return { zone: null, point: view.point, fromCoords: true };
  }
  if (!(zone in ZONE_COORDS)) return null;
  return { zone, point: view.point ?? ZONE_COORDS[zone], fromCoords: view.fromCoords && view.point !== null };
}

/** Дата ± n дней (YYYY-MM-DD, UTC-полночь). */
function shiftDay(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Пустой день, который можно занять туром: «тура на эту дату нет» и городской свободный день. */
function isFillableDay(d: DayPlan): boolean {
  if (d.title === NO_TOUR_DAY_TITLE) return true;
  return d.type === 'activity' && !d.realTour && d.activityMode === 'self' && d.title === 'Свободный день. Город, сувениры, рыбный рынок';
}

/**
 * Пустые дни плана — турами с ВЫЕЗДОМ в календаре на дату дня (23.11). Тур
 * подбирает движок мини-планом на эту дату (как replace_day), тот же тур
 * второй раз не ставится, зона дня не меняется. Наличие — живое чтение
 * мини-плана, не кэш. Без дат — ничего не делаем.
 */
async function fillEmptyDays(
  days: DayPlan[], offDays: ReadonlyArray<{ title: string; dates: readonly string[]; interest?: string; zone?: ZoneId }>, profile: TripProfile,
): Promise<{ days: DayPlan[]; titles: string[]; skipped: string[] }> {
  const arrival = profile.arrivalDate;
  if (!arrival || !profile.departureDate || (profile.travelStyle ?? 'mixed') === 'self') return { days, titles: [], skipped: [] };
  const out = days.slice();
  const titles: string[] = [];
  const skipped: string[] = [];
  const tripDays = getTripDays(profile);
  const placed = new Set(out.map((d) => d.realTour?.tourId).filter((id): id is string => Boolean(id)));
  const dateOf = (n: number): string => dateOfTripDay(arrival, n) ?? '';
  const rememberSkip = (key: string, kind: string): void => {
    if (key !== 'hot_spring' || (kind !== 'cap' && kind !== 'row')) return;
    const line = capSkippedLine(key);
    if (!skipped.includes(line)) skipped.push(line);
  };
  /**
   * Тур с выездом на дату дня — мини-планом движка. Мини-план не видит
   * уже стоящие дни большого плана, поэтому второй полный день на
   * источниках (и соседний с уже стоящим) сюда не ставится: категория
   * берётся из типа, описания и тегов самого тура.
   */
  const tourOn = async (target: DayPlan): Promise<DayPlan | null> => {
    const date = dateOf(target.day);
    const interests = [...new Set(offDays.filter((o) => o.interest && o.dates.includes(date) && (!o.zone || o.zone === target.zone)).map((o) => o.interest as string))];
    for (const interest of interests) {
      const mini = await recommendTrip({
        ...profile, interests: [interest], restDays: 0, tripOrigin: 'visitor',
        arrivalDate: shiftDay(date, -1), departureDate: shiftDay(date, 1),
      }, { itinerary: 'plain', fillFor: { excludeTourIds: placed } });
      const pick = mini.days.find((x) => x.day === 2 && x.type === 'activity' && x.realTour
        && x.realTour.calendar === 'dated' && !placed.has(x.realTour.tourId) && x.zone === target.zone
        && mini.days.filter((y) => y.realTour?.tourId === x.realTour?.tourId).length === 1);
      if (!pick?.realTour) continue;
      const key = outingVarietyKey({
        activityType: pick.realTour.activityType,
        title: pick.realTour.title,
        description: pick.realTour.shortDescription,
        included: pick.realTour.included,
      });
      const admit = admitsAt(out, target.day, key, pick.realTour.tourId, 1, tripDays);
      if (!admit.ok) {
        rememberSkip(key, admit.kind);
        continue;
      }
      return { ...pick, day: target.day };
    }
    return null;
  };
  for (let i = 0; i < out.length; i++) {
    if (!isFillableDay(out[i])) continue;
    const here = await tourOn(out[i]);
    if (here?.realTour) {
      out[i] = here; placed.add(here.realTour.tourId); titles.push(here.title);
      continue;
    }
    // Выезда на эту дату нет, а на дату дня отдыха по просьбе — есть: отдых
    // переезжает на пустой день, тур встаёт на дату выезда. Дней отдыха
    // столько же, сколько просили.
    for (let j = 0; j < out.length; j++) {
      const r = out[j];
      if (r.type !== 'rest' || !isRequestedRestDay(r)) continue;
      const there = await tourOn(r);
      if (!there?.realTour) continue;
      const emptyDay = out[i].day;
      out[j] = there;
      out[i] = { ...r, day: emptyDay };
      placed.add(there.realTour.tourId); titles.push(there.title);
      break;
    }
  }
  return { days: out, titles, skipped };
}

export async function recommendTrip(profile: TripProfile, opts: RecommendTripOptions = {}): Promise<TripRecommendation> {
  if (!profile.interests || profile.interests.length === 0) {
    return {
      zones: [], days: [], warnings: [],
      priceBreakdown: { tours: [0, 0], activityPricing: { tourPriced: 0, open: 0, excluded: 0, unpriced: 0 } },
      itinerary: 'Выберите интересы для рекомендации.',
      // Каталог не спрашивали вовсе — это «не знаем», а не «пусто».
      catalogueOpen: null,
    };
  }

  const tripDays = getTripDays(profile);
  const cache = createPlannerCache();
  const mark = stageClock(opts.onStage);

  // Fetch context data in parallel
  const [alertsRead, mchs] = await Promise.all([
    fetchSafetyAlerts(profile.arrivalDate, profile.departureDate),
    loadActiveWarnings(),
  ]);
  mark('alerts');
  const alerts = alertsRead ?? [];

  // Каталог спрашивается ОДИН раз и кормит все три места, где решает
  // сезон: иначе они разошлись бы между собой (§10.09).
  // Сезон — по месяцу каждого дня поездки (разбор 14.11, lib/planner/trip-season):
  // записи операторов спрашиваются за каждый месяц, который поездка задевает.
  const months = tripMonths(profile.arrivalDate, tripDays, getMonth(profile));
  const scheduled = new Map<number, Set<string> | null>();
  for (const m of months) scheduled.set(m, await fetchActivitiesBookableInMonth(m, cache));
  // Туры без календаря (08.10): их даты свободны для заявки в любом месяце,
  // и месяц они открывают — но только турам оператора. «Сам» туров не берёт,
  // ему месяц открывает лишь наш сезонный ориентир.
  // По месяцам (21.11): тур без календаря открывает занятие только в месяцы
  // своего сезона — иначе «Медведи, Курильское озеро» вставали в январь.
  const selfOnly = (profile.travelStyle ?? 'mixed') === 'self';
  const onRequestByMonth = new Map<number, Set<string> | null>();
  for (const m of months) onRequestByMonth.set(m, selfOnly ? new Set<string>() : await fetchActivitiesOnRequest(cache, m));
  const onRequest: Set<string> | null = [...onRequestByMonth.values()].some((v) => v === null)
    ? null
    : new Set([...onRequestByMonth.values()].flatMap((v) => [...(v ?? [])]));
  const season = buildTripSeason(months, scheduled, onRequestByMonth);
  mark('season');
  /** Открытое каталогом хотя бы в одном месяце поездки; `null` — ни один месяц не прочитался. */
  const catalogueOpen = months.every((m) => season.openIn(m) === null)
    ? null
    : new Set(months.flatMap((m) => [...(season.openIn(m) ?? [])]));

  // Занятия не по возрасту младшего ребёнка в план не идут (08.10): зоны и
  // дни считаются по оставшимся интересам, предупреждения — по всем, чтобы
  // убранное было названо, а не пропало молча.
  const { allowed: plannable, blocked: childBlocked } = splitByChildAge(profile.interests, youngestChild(profile));
  const planProfile: TripProfile = childBlocked.length > 0 ? { ...profile, interests: plannable } : profile;

  const zones = await scoreZones(planProfile, cache, season);
  mark('zones');
  // Дни собираются ДО предупреждений (27.09): предупреждения о разрешениях и
  // удалённых зонах должны считаться по зонам ГОТОВОГО плана, а не по
  // зонам-кандидатам. До этой правки человек с планом по Авачинской и
  // Западной читал два КРИТИЧЕСКИХ требования про Восточную зону (заказник
  // за 14 дней, погранзона ФСБ за 30) — про поездку, которой нет. Шум в
  // предупреждениях учит не читать предупреждения (тот же урок 15.09 про
  // «Раздолье»).
  // Сводка МЧС говорит о сегодняшнем дне и своём сроке. Строка, срок
  // которой кончается до начала поездки, к поездке не относится: сводка
  // 06.11 о перекрытой на сутки дороге стояла в плане на июль следующего
  // года фактом дня (разбор 06.11). Такие строки не красят дни и общую
  // сводку плана; вместо них — одна строка «проверьте ближе к выезду».
  const mchsTrip = mchs.ok
    ? splitWarningsForTrip(mchs.warnings, profile.arrivalDate ?? null)
    : { forTrip: [] as ActiveWarning[], endedBefore: [] as ActiveWarning[] };
  const generated = await generateDayPlans(planProfile, zones, tripDays, cache, season, mchsTrip.forTrip, opts.fillFor?.excludeTourIds);
  const { unchecked, spanUnknown, tooLong, extendedForTour, overLimit, preferenceNotes, selfSkipped, selfSafetyUnchecked, skippedLegs, returnLegMissing, offDays, missReasons, skippedNoTour, roadNotes } = generated;
  // День без тура и без маршрута — честный пустой слот, а не «идея» (21.11);
  // в стиле «сам» — со своей причиной: туров там нет по определению (22.11).
  const honest = replaceIdeaDays(generated.days, (profile.travelStyle ?? 'mixed') === 'self');
  // Пустые дни — турами с выездом на ЭТУ дату, которым в своём блоке дня не
  // нашлось (кейс владельца 23.11: облёты Мутновского и Авачи с выездами 29–30.11
  // стояли в «не встали», а дни 7 и 10 были пустыми).
  const filled = opts.fillFor ? { days: honest.days, titles: [] as string[], skipped: [] as string[] }
    : await fillEmptyDays(honest.days, [...generated.offDays, ...(generated.fillPool ?? [])], profile);
  for (const line of filled.skipped) {
    if (!generated.varietySkipped?.includes(line)) (generated.varietySkipped ??= []).push(line);
  }
  // Оставшиеся дни «на своё усмотрение» — местами из каталога рядом с городом
  // (музей, смотровая, источник). Живой запрос, без кэша. База не ответила
  // или мест нет — день остаётся свободным, выдуманной прогулки нет.
  const days = opts.fillFor ? filled.days : await withCatalogFreeDays(filled.days, profile);
  if (filled.titles.length > 0) {
    const placed = new Set(filled.titles);
    generated.offDays.splice(0, generated.offDays.length, ...generated.offDays.filter((o) => !placed.has(o.title)));
  }
  mark('days');
  // Соседние туры далеко друг от друга (аудит дорог 22.11, п. 5).
  await markFarAdjacentTours(days);
  // Ночь вне Авачинской зоны без тура с проживанием — только там, где на
  // платформе есть жильё зоны (аудит дорог 22.11, п. 3). Живой счёт.
  const nightGaps = await checkNights(days, async (zone) => {
    try {
      const { rows } = await pool.query<{ n: number }>(zoneLodgingCountSql(publicAccommodationSql('a')), [zone]);
      return Number(rows[0]?.n ?? 0);
    } catch (err) {
      console.error('[planner] жильё зоны не прочиталось:', err instanceof Error ? err.message : String(err));
      return null;
    }
  }, profile.arrivalDate ?? null);
  mark('roads_nights');
  const plannedZones = new Set<ZoneId>(days.map((d) => d.zone));
  const warnings = collectWarnings(profile, zones, tripDays, alerts, season, plannedZones, days.some((d) => d.type === 'buffer'),
    days.some((d) => d.type === 'activity' && d.defaultTransport === 'helicopter'),
    new Set(days.filter((d) => d.type === 'activity').map((d) => d.activityType)));
  if (alertsRead === null) {
    warnings.push({ type: 'safety', severity: 'important', message: SAFETY_ALERTS_UNREAD_NOTE });
  }
  // Закрытие парка и «статус парка не известен» (разбор 06.11): до этой правки
  // план читал из тревог только извержение и дорогу, и день в закрытом парке
  // собирался как обычный. Привязка — тем же предикатом, что красит места.
  const parkStatus = await applyPlanParkStatus(
    days,
    (dayNum) => (profile.arrivalDate ? dateOfTripDay(profile.arrivalDate, dayNum) : null),
    async <T,>(sql: string, params: unknown[]) => (await pool.query(sql, params)) as unknown as { rows: T[] },
  );
  warnings.unshift(...parkStatus.warnings.map((w) => ({ type: 'safety' as const, severity: w.severity, message: w.message })));
  // Штормовые, паводок, лавины, оползни, цунами (#2930): тем же правилом
  // охвата, что «перед выездом» (matchOfficialAlerts), на даты дней. До этой
  // правки план их не получал вовсе, хотя лента их держит.
  const official = await applyPlanOfficialAlerts(
    days,
    (dayNum) => (profile.arrivalDate ? dateOfTripDay(profile.arrivalDate, dayNum) : null),
    async <T,>(sql: string, params: unknown[]) => (await pool.query(sql, params)) as unknown as { rows: T[] },
  );
  if (official.unread) {
    warnings.push({ type: 'safety', severity: 'important', message: OFFICIAL_ALERTS_UNREAD_NOTE });
  } else {
    const touched = officialAlertsPlanWarning(official.days);
    if (touched) warnings.unshift({ type: 'safety', severity: 'important', message: touched });
  }
  if (!mchs.ok) {
    warnings.push({ type: 'mchs', severity: 'important', message: MCHS_UNREAD_NOTE });
  } else {
    // Только сводки о зонах плана (слово владельца 22.11): Ключевской и
    // Шивелуч не пишутся плану, где Северной зоны нет. Зону сводки называет
    // лента (`affected_zones`), а не догадка по имени (ревью #3690).
    const { zones: planZones, texts: dayNotes } = planSafetyScope(days);
    const digest = warningDigest(warningsForPlanZones(mchsTrip.forTrip, planZones, dayNotes));
    if (digest) warnings.push({ type: 'mchs', severity: 'important', message: digest });
    const endedHere = warningsForPlanZones(mchsTrip.endedBefore, planZones, dayNotes);
    if (endedHere.length > 0 && profile.arrivalDate) {
      warnings.push({ type: 'safety', severity: 'info', message: mchsBeforeTripNote(endedHere, profile.arrivalDate) });
    }
  }

  // Каталог открыл то, что зашитая таблица считает закрытым. Промолчать
  // нельзя ни в одну сторону: отказать — значит не продать то, что оператор
  // продаёт (замер 20.09: семь туров из восьми рыболовные, и один из них
  // «Осенняя рыбалка (октябрь-ноябрь)» при `fishing.months` = [6,7,8,9]);
  // согласиться молча — скрыть, что наш сезонный ориентир говорит другое, а
  // он несёт и безопасность, не только коммерцию.
  // Записью оператора — по строкам расписания этого месяца; туры без
  // календаря называются отдельно ниже, другими словами.
  // «Не сезон, но оператор открыл запись» — только при реальном туре этого
  // занятия в плане (21.11): без тура строка обещала то, чего в плане нет.
  const catalogueOnly = [...new Set(months.flatMap((m) => openedByCatalogueOnly(profile.interests, m, scheduled.get(m) ?? null)))]
    .filter((i) => days.some((d) => d.realTour && d.activityType === i));
  if (catalogueOnly.length > 0) {
    const names = catalogueOnly.map(i => ACTIVITY_NAMES[i] ?? i).join(', ');
    warnings.push({
      type: 'season',
      severity: 'important',
      message: `${upperFirst(names)}: по нашему сезонному ориентиру это уже не сезон, но оператор открыл запись на этот месяц. `
        + 'Взяли по записи оператора — он отвечает за выход; погоду и снаряжение уточните у него отдельно.',
    });
  }

  // Открыто только турами без календаря: оператор принимает заявку на любую
  // дату, но идёт ли тур в эти дни — он и скажет. Промолчать о том, что наш
  // ориентир говорит «не сезон», нельзя: он несёт и безопасность.
  const onRequestAsked = profile.interests.filter((i) => onRequestOnlySomewhere(season, i));
  if (onRequestAsked.length > 0) {
    const names = onRequestAsked.map(i => ACTIVITY_NAMES[i] ?? i).join(', ');
    warnings.push({
      type: 'season',
      severity: 'important',
      message: `${upperFirst(names)}: по нашему сезонному ориентиру это уже не сезон. Месяц открывают туры операторов без календаря: `
        + 'заявку на любую дату они принимают, а идёт ли тур в эти дни, оператор подтвердит по заявке. '
        + 'Он отвечает за выход; погоду и снаряжение уточните у него отдельно.',
    });
  }
  if (onRequest === null) {
    warnings.push({
      type: 'season',
      severity: 'important',
      message: 'Не удалось проверить туры операторов без календаря — то, что они принимают по заявке, в план могло не попасть.',
    });
  }

  // Каталог не прочитался — сезон судит один зашитый список, и это надо
  // сказать: «не знаем» не равно «в каталоге ничего нет».
  if (months.some((m) => scheduled.get(m) === null)) {
    warnings.push({
      type: 'season',
      severity: 'important',
      message: 'Не удалось свериться с записью операторов на этот месяц — сезон определён по нашему ориентиру. '
        + 'Что-то из закрытого им могло быть в продаже; уточните у оператора.',
    });
  }

  // ── Просьба, которой в плане не досталось ни дня (разбор 06.11) ──
  //
  // Человек или агент просил «вулканы и рыбалку», а рыбалки в плане нет —
  // это не справка, а неисполненная просьба: агент обязан её увидеть. До
  // этой правки объяснение шло уровнем info, а info в «Важно» агента не
  // проходит (planWarningLines): план молчал о рыбалке вовсе. Сезон,
  // возраст детей и «только с гидом» в «Сам» говорят свои предупреждения —
  // их здесь не повторяем.
  const servedInterests = new Set(days.filter((d) => d.type === 'activity').map((d) => d.activityType));
  const unservedInterests = planProfile.interests.filter((i) => ACTIVITY_CONSTRAINTS[i] !== undefined
    && !servedInterests.has(i)
    && inTripSeason(season, i)
    && !((profile.travelStyle ?? 'mixed') === 'self' && activitySelfBlocker(i) !== null));

  // ── Зона, на которую не хватило дней, называется словами (27.09) ──
  //
  // Решение владельца: не ездить и сказать. Молчание читалось бы как «этого
  // интереса у нас нет», хотя причина — арифметика календаря (§4.0). Если
  // из-за этого просьба осталась без дня вовсе — строка важная.
  const explainedByLeg = new Set<string>();
  for (const leg of skippedLegs) {
    const dropsRequest = leg.interests.some((i) => unservedInterests.includes(i));
    for (const i of leg.interests) explainedByLeg.add(i);
    warnings.push({
      type: 'zone_days',
      severity: dropsRequest ? 'important' : 'info',
      message: legShortfallMessage(
        leg.zone,
        leg.cost,
        leg.daysLeft,
        leg.interests.map((i) => ACTIVITY_NAMES[i] ?? i),
        // Занятие, у которого день в плане есть — в другой зоне (#3347):
        // без этих слов «рыбалка — Западная зона в план не вошла» читалось
        // как «рыбалки в плане нет», хотя рыболовный тур стоял.
        leg.interests.filter((i) => !unservedInterests.includes(i)).map((i) => ACTIVITY_NAMES[i] ?? i),
      ),
    });
  }
  // Зона без единого тура «с оператором» (08.11): туда не едут — и это
  // называется, а не выдаётся за нехватку дней.
  for (const z of skippedNoTour) {
    const dropsRequest = z.interests.some((i) => unservedInterests.includes(i));
    for (const i of z.interests) explainedByLeg.add(i);
    const interestNames = z.interests.map((i) => `«${ACTIVITY_NAMES[i] ?? i}»`);
    const requestWord = interestNames.length === 1 ? 'запрос' : 'запросы';
    warnings.push({
      type: 'zone_days',
      severity: dropsRequest ? 'important' : 'info',
      message: `${ZONE_NAMES[z.zone]} в план не вошла: туров операторов там под ${requestWord} ${listShortRu(interestNames)} в ваши даты нет, `
        + 'а ехать туда ради дня без тура план не ставит.',
    });
  }
  // Дорога до места тура (аудит дорог 22.11): снятые однодневные туры —
  // с числом и пометкой «оценка»; туры без дороги в графе, без ответа графа
  // и без точки места — названы, а не выданы за проверенные.
  for (const line of roadNotes?.farTours ?? []) {
    warnings.push({ type: 'zone_days', severity: 'important', message: line });
  }
  for (const title of roadNotes?.noRoad ?? []) {
    warnings.push({ type: 'zone_days', severity: 'important', message: noRoadLine(title) });
  }
  if ((roadNotes?.unread ?? []).length > 0) {
    warnings.push({ type: 'zone_days', severity: 'important', message: roadUnreadLine(roadNotes!.unread) });
  }
  for (const g of nightGaps) {
    warnings.push({ type: 'zone_days', severity: 'important', message: nightGapLine(g, profile.arrivalDate ?? null) });
  }
  const pointless = [...new Set(days.filter((d) => d.pointUnknown && d.realTour).map((d) => d.title.replace(/ — день \d+ из \d+$/, '')))];
  if (pointless.length > 0) {
    warnings.push({ type: 'zone_days', severity: 'important', message: pointUnknownLine(pointless) });
  }
  // Причина — настоящая (разбор 08.11): «дня не нашлось» печаталось при
  // свободном дне в плане, а интерес на деле выпадал из-за туров длиннее
  // поездки, без мест или без выезда в эти дни.
  const hasFreeDay = days.some((d) => d.title.startsWith('Свободный день'));
  for (const i of unservedInterests) {
    if (explainedByLeg.has(i)) continue;
    warnings.push({
      type: 'zone_days',
      severity: 'important',
      message: unservedInterestMessage(ACTIVITY_NAMES[i] ?? i, missReasons[i] ?? [], hasFreeDay),
    });
  }
  // Путёвка нужна рыбалке, а не плану без неё: строка о путёвке при плане
  // без рыбалки читалась как «рыбалка в плане есть» (пруф 06.11).
  if (!servedInterests.has('fishing')) {
    for (let k = warnings.length - 1; k >= 0; k--) {
      if (warnings[k].type === 'license') warnings.splice(k, 1);
    }
  }

  // Допущение о доме местного — словами рядом со счётом, а не молча в цифре.
  // Условие узкое намеренно: если план вообще не ночует в Авачинской зоне,
  // допущение ни на что не повлияло, и говорить о нём нечего.
  // Без единой ночи (однодневный выход) допущению не на что влиять (#3199,
  // сценарий 10 аудита): «проживания в смете нет» у плана без ночей — лишнее слово.
  const lastPlanDay = Math.max(0, ...days.map((d) => d.day));
  const hasNight = (d: { day: number; type: string }) => d.type !== 'departure' && d.day < lastPlanDay;
  if (asTripOrigin(profile.tripOrigin) === 'local' && plannedZones.has(LOCAL_HOME_ZONE) && days.some(hasNight)) {
    warnings.push({ type: 'home_nights', severity: 'info', message: HOME_NIGHTS_ASSUMPTION });
  }

  // Самопроверка: план кончился в чужой зоне без дня на возвращение. По
  // построению невозможно — поэтому если это случилось, говорим громко, а не
  // отдаём человеку невыполнимый план, как было до 27.09.
  if (returnLegMissing) {
    warnings.push({
      type: 'zone_days',
      severity: 'critical',
      // Слова — одни с ответом правки плана (#3199, M10).
      message: returnLegMissingMessage(returnLegMissing, asTripOrigin(profile.tripOrigin)),
    });
  }

  // «Вперемешку» и план без выбора стиля (Кузьмич, MCP): что не поставлено
  // самостоятельным днём и почему — предупреждением, которое доходит до
  // всех поверхностей. У «Сам» и «С оператором» это говорят заметки
  // пожеланий, второй раз не повторяем.
  if ((profile.travelStyle ?? 'mixed') === 'mixed') {
    if (selfSafetyUnchecked) {
      warnings.push({
        type: 'safety', severity: 'important',
        message: 'Не удалось проверить безопасность мест — самостоятельные выходы по ним в план не ставили. Попробуйте собрать маршрут ещё раз.',
      });
    } else if (selfSkipped.length > 0) {
      warnings.push({
        type: 'safety', severity: 'important',
        message: `Без гида не ставим: ${selfSkipped.slice(0, 3).join('; ')}`
          + (selfSkipped.length > 3 ? ` и ещё ${selfSkipped.length - 3}` : '')
          + '. Туда — только с оператором.',
      });
    }
  }

  // Место не предложено из-за природоохранного лимита — говорим, какое и
  // чья норма. Молча подменить место другим значило бы спрятать причину.
  if (overLimit.length > 0) {
    warnings.push({
      type: 'crowd',
      severity: 'important',
      message: `В ваши даты заполнено по норме и потому не предложено: ${overLimit.slice(0, 3).join('; ')}`
        + (overLimit.length > 3 ? ` и ещё ${overLimit.length - 3}` : '')
        + '. Поток распределяется, чтобы не превышать ограничения мест.',
    });
  }

  // «Не смогли посмотреть каталог» — отдельное предупреждение и отдельными
  // словами. Раньше отказ запроса возвращался пустым списком и был
  // неотличим от «туров нет»: план собирался из общих дней, а недобор
  // объяснялся сезоном — то есть причина НАЗЫВАЛАСЬ там, где её не знали.
  if (unchecked.length > 0) {
    warnings.push({
      type: 'duration',
      severity: 'important',
      message: `Не удалось проверить наличие туров: ${unchecked.slice(0, 3).join('; ')}`
        + (unchecked.length > 3 ? ` и ещё ${unchecked.length - 3}` : '')
        + '. Это «не знаем», а не «туров нет» — план по этим дням может быть беднее реального.',
    });
  }

  // Тур не поместился в срок — и НЕ урезан. «Три дня из пятидневного тура»
  // не продукт, его нельзя купить; поставить его усечённым значило бы
  // показать расписание, которое не состоится.
  // Тур без выезда в дни своего занятия в план не встал (волна 3 аудита
  // 07.11, 3.2) — называется с датами выезда, чтобы человек мог передвинуть день.
  const edgeFraming = framingDays(asTripOrigin(profile.tripOrigin));
  const offDaysLine = offDaysWarning(offDays, {
    arrival: profile.arrivalDate && edgeFraming.arrival > 0 ? profile.arrivalDate : null,
    departure: profile.departureDate && edgeFraming.departure > 0 ? profile.departureDate : null,
  });
  if (offDaysLine) warnings.push({ type: 'tour_dates', severity: 'important', message: offDaysLine });
  for (const note of generated.gateNotes ?? []) {
    warnings.push({ type: note.type, severity: 'important', message: note.message });
  }
  if (generated.offSeasonSkipped && generated.offSeasonSkipped.length > 0) {
    const t = generated.offSeasonSkipped;
    warnings.push({
      type: 'season', severity: 'important',
      message: `Не ставили: ${t.slice(0, 3).map((x) => `«${x}»`).join(', ')}${t.length > 3 ? ` и ещё ${t.length - 3}` : ''} — `
        + 'по нашему сезонному ориентиру в ваши даты не сезон, парк у места тура закрыт по сводке, а подтверждённого выезда у тура нет '
        + '(календаря нет, дату подтвердил бы оператор). Хотите — спросите оператора, ходит ли тур в эти даты; выезд появится в календаре — тур встанет в план.',
    });
  }

  if (tooLong.length > 0) {
    warnings.push({
      type: 'duration',
      severity: 'important',
      message: `Не поместились в срок поездки и потому не вошли в план: ${tooLong.slice(0, 3).join('; ')}`
        + (tooLong.length > 3 ? ` и ещё ${tooLong.length - 3}` : '')
        + '. Резать тур по границе поездки нельзя — его продают целиком. Добавьте дней, и они войдут.',
    });
  }
  for (const line of generated.varietySkipped ?? []) {
    warnings.push({ type: 'duration', severity: 'important', message: line });
  }

  // Блок зоны растянут под тур: план показывает тур целиком, но другим
  // зонам досталось меньше дней, чем по раскладке, — это говорится, а не
  // прячется в том, что какая-то зона «не влезла».
  for (const e of extendedForTour) {
    // important, а не info: info до Кузьмича и MCP не доходит
    // (trip-plan-tool), а без этой строки «другая зона не влезла» читается
    // как недосмотр.
    warnings.push({
      type: 'duration',
      severity: 'important',
      // Зона в тексте не называется: «в зоне «Авачинская зона»» повторяло
      // слово, а тур на Ключевскую в Авачинской зоне путал (живой ответ 08.10).
      message: `«${e.title}» — ${e.span} дн.: тур продают целиком, поэтому под него отданы ${e.span} дн. плана `
        + `вместо ${e.planned} по раскладке; на другие зоны дней осталось меньше.`,
    });
  }

  // Длительность не заполнена — тур поставлен одним днём, и это догадка.
  //
  // Молчать нельзя: под незаполненным полем может лежать пятидневка, и
  // тогда неверен весь порядок дней, а не одна строка. Именно так
  // «Многодневный летний тур (5 дней)» и стоял в плане однодневным.
  if (spanUnknown.length > 0) {
    warnings.push({
      type: 'duration',
      severity: 'important',
      message: `Длительность не указана у ${spanUnknown.slice(0, 3).join('; ')}`
        + (spanUnknown.length > 3 ? ` и ещё ${spanUnknown.length - 3}` : '')
        + ' — поставили одним днём. Если тур многодневный, порядок дней в плане сдвинется; уточните у оператора.',
    });
  }

  // Состав тура не разобрался — ночь стоит в смете строкой проживания, и об
  // этом говорится.
  //
  // До 14.11 ночь считалась ценой из констант, и ошибка шла В СТОРОНУ
  // ЗАВЫШЕНИЯ: по такой смете отказываются от поездки. Цены ночи в смете
  // больше нет (слово владельца «5 -1»), но строка «проживание, N ночей»
  // по-прежнему зовёт искать жильё, которое, может быть, уже в туре.
  // Туры, а не дни: дни продолжения многодневного тура несут тот же тур, и
  // двухдневный тур считался бы двумя (аудит 07.11, рядом с E1).
  // Только туры, у дней которых смета ставит ночь: у тура в последний день
  // и у местного дома ночёвки в смете нет вовсе, и слова о ней были бы
  // неправдой (#3199, сценарий 10 аудита).
  const origin = asTripOrigin(profile.tripOrigin);
  const countedNight = (d: DayPlan, i: number) => hasNight(d) && !nightIsAtHome(origin, nightZoneOf(d, days[i + 1]));
  const unknownLodging = new Set(days.filter((d, i) => d.realTour && d.realTour.lodgingIncluded === null && countedNight(d, i)).map(d => String(d.realTour!.tourId)));
  if (unknownLodging.size > 0) {
    warnings.push({
      type: 'duration',
      severity: 'important',
      message: `Состав ${unknownLodging.size === 1 ? 'одного тура' : `${unknownLodging.size} туров`} в плане не заполнен: `
        + `входит ли в ${unknownLodging.size === 1 ? 'него' : 'них'} проживание, неизвестно. Ночи этих дней стоят в смете `
        + 'строкой проживания — если жильё уже в туре, искать его на эти ночи не нужно; уточните у оператора.',
    });
  }

  // ── План короче запрошенного — это факт, и он говорится словами ──────────
  //
  // Добивать остаток копиями движок больше не умеет (19.09), значит разница
  // между «просили 10 дней» и «наполнили 4» стала видимой. Видимой она и
  // должна быть: молчание здесь читается как «вот ваши четыре дня», то есть
  // как обещание, что больше на Камчатке в этот месяц делать нечего.
  if (days.length > 0 && days.length < tripDays) {
    const offSeason = profile.interests
      .filter(i => ACTIVITY_CONSTRAINTS[i] && !months.every((m) => ACTIVITY_CONSTRAINTS[i].months.includes(m)))
      .map(i => ACTIVITY_NAMES[i] ?? i);
    // Причина называется ТОЛЬКО когда она известна. Если хоть одна проверка
    // каталога не выполнилась, «вне сезона» — уже не факт, а догадка: там
    // могли быть туры, которых мы не увидели.
    const reason = unchecked.length > 0
      ? ': часть проверок наличия туров не выполнилась, поэтому причину недобора назвать не берёмся'
      : offSeason.length > 0
        ? `: в эти даты вне сезона ${offSeason.join(', ')}`
        : ': подтверждённых выходов на остальные дни у нас нет';

    warnings.push({
      type: 'duration',
      severity: 'important',
      message: `Наполнили ${days.length} ${pluralDays(days.length)} из ${tripDays}${reason}`
        + '. Остальные дни не придумываем — сдвиньте даты или добавьте интересы, и план соберётся полнее.',
    });
  }

  // ── Пустой план — что доступно в эти даты (аудит 07.11, E8) ─────────────
  //
  // Январь с вулканами, рыбалкой и треккингом даёт план без единого дня. До
  // 07.11 человек видел пустоту и по строке «недоступно» на каждую просьбу,
  // но не то, что в эти даты можно. Список — тем же правилом сезона, что у
  // раскладки (`inTripSeason`: сезонный ориентир движка и открытый каталог
  // месяца), а не догадкой. Строка — только когда все просьбы вне сезона:
  // у пустого плана по другой причине (даты наоборот) она соврала бы.
  if (days.length === 0 && tripDays > 0) {
    const asked = profile.interests.filter((i) => ACTIVITY_CONSTRAINTS[i]);
    if (asked.length > 0 && asked.every((i) => !inTripSeason(season, i))) {
      const open = Object.keys(ACTIVITY_CONSTRAINTS)
        .filter((a) => inTripSeason(season, a))
        .map((a) => ACTIVITY_NAMES[a] ?? a);
      warnings.push({
        type: 'season',
        severity: 'important',
        message: open.length > 0
          ? `В эти даты план не собрался: все просьбы вне сезона. В этом месяце по нашему сезонному ориентиру доступны: ${open.join(', ')} — выберите их или сдвиньте даты.`
          : 'В эти даты план не собрался: все просьбы вне сезона, а других занятий в этом месяце по нашему сезонному ориентиру нет. Сдвиньте даты.',
      });
    }
  }

  mark('safety');
  // Прогноз к дням плана — по ДАТЕ дня, от даты приезда. До 25.09 прогноз
  // брался от сегодня и раскладывался по номеру дня: при приезде через неделю
  // первый день плана получал сегодняшнюю погоду, и она же уходила в промпт.
  // Поездка за горизонтом прогноза или неполный день — погоды у дня нет.
  // Прогноз — по зоне САМОГО дня, а не первой зоны поездки (#3394, п.6):
  // день на Курильском озере не должен получать погоду Петропавловска.
  if (profile.arrivalDate && days.length > 0) {
    const window = tripForecastWindow(profile.arrivalDate, Math.max(...days.map((d) => d.day)));
    if (window) {
      // День у места тура в другой зоне — прогноз по точке места (23.11).
      const pointOf = (d: DayPlan): [number, number] => d.weatherPoint ?? ZONE_COORDS[d.zone];
      const byPoint = new Map<string, Awaited<ReturnType<typeof fetchForecastDays>>>();
      for (const d of days) {
        const [lat, lng] = pointOf(d);
        const key = `${lat},${lng}`;
        if (!byPoint.has(key)) byPoint.set(key, await fetchForecastDays(lat, lng, window.horizon));
      }
      for (const day of days) {
        const forecast = byPoint.get(pointOf(day).join(','));
        if (!forecast?.ok) continue;
        const date = window.dates[day.day - 1];
        const fc = date ? forecast.days.find((f) => f.date === date) : undefined;
        if (!fc || fc.tempMax === null || fc.tempMin === null || fc.precipMm === null
          || fc.windKmh === null || fc.weatherCode === null || fc.description === null) continue;
        day.weatherForecast = {
          tempMax: fc.tempMax,
          tempMin: fc.tempMin,
          precipMm: fc.precipMm,
          windKmh: fc.windKmh,
          code: fc.weatherCode,
          description: fc.description,
        };
        const kit = weatherKitLine(day.weatherForecast, day.type === 'activity' ? day.activityType : null);
        if (kit) day.weatherKit = kit;
      }
    }
  }

  // Плохой день (тот же порог, что у страницы плана: ветер ≥ 40 км/ч или
  // осадки ≥ 10 мм) не получает выезд, если есть резервный день, у которого
  // прогноз этого порога не достигает. Прогноза у резерва нет — он всё равно
  // принимается: выезд на известном плохом дне не оставляем. Прогноз остаётся у даты.
  const plannedDays = shelterBadOutings(days);

  const priceBreakdown = calculatePriceBreakdown(plannedDays);
  mark('weather');

  // AI itinerary — include seasickness context
  let itinerary = `Маршрут на ${tripDays} дней по Камчатке: ${zones.map(z => ZONE_NAMES[z.zone]).join(', ')}.`;

  if (opts.itinerary !== 'plain') {
    const aiResponse = await aiItineraryText(profile, zones, plannedDays, warnings);
    if (aiResponse) itinerary = aiResponse;
  }
  mark('ai_itinerary');
  itinerary = mchs.ok
    ? appendOfferingFlags(itinerary, mchsTrip.forTrip)
    : appendUnreadSafety(itinerary, true);

  // Просьба была — ответ о ней обязателен, даже если заметок нет. Просьбы
  // не было — ответ движка прежний, без нового поля.
  const preferences: TripPreferences | undefined =
    profile.travelStyle !== undefined || profile.restDays !== undefined
      ? {
        travelStyle: profile.travelStyle ?? 'mixed',
        restDaysRequested: Math.max(0, Math.floor(profile.restDays ?? 0)),
        restDaysPlanned: plannedDays.filter((d) => d.type === 'rest').length,
        notes: preferenceNotes,
      }
      : undefined;

  return {
    zones, days: plannedDays, warnings, priceBreakdown, itinerary,
    catalogueOpen: catalogueOpen ? [...catalogueOpen] : null,
    ...(preferences ? { preferences } : {}),
    ...(childBlocked.length > 0 ? { childBlocked } : {}),
  };
}


/**
 * Fire-and-forget AI reasoning для каждого дня маршрута.
 * Объясняет туристу почему именно эта активность рекомендуется.
 */
async function generateDayReasoning(days: DayPlan[], profile: TripProfile): Promise<void> {
  if (days.length === 0) return;

  const interestStr = profile.interests.join(', ') || 'разнообразный отдых';
  const childAges = profile.children.length > 0 ? `дети: ${profile.children.join(', ')} лет` : 'без детей';

  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: `Ты эксперт по туризму на Камчатке. Для каждого дня маршрута напиши 1 короткое предложение (макс 15 слов) на русском: ПОЧЕМУ именно эта активность подходит данному туристу. Учитывай интересы, уровень физической подготовки, детей, бюджет. Будь конкретным. Без emoji, без markdown.`,
    },
    {
      role: 'user',
      content: `Турист: интересы — ${interestStr}, уровень — ${profile.fitnessLevel}, бюджет — ${profile.budgetTier}, ${childAges}.\n\nМаршрут:\n${days.map((d, i) => `${i + 1}. День ${d.day}: ${d.title} (${d.type}, ${d.difficulty})`).join('\n')}\n\nФормат: 1: <объяснение>\n2: <объяснение>...`,
    },
  ];

  try {
    const result = await callAIWithModelDirect(messages, getModelForAgent('planner'));
    if (!result) return;

    const lines = result.split('\n').filter(l => l.trim());
    for (const line of lines) {
      const match = line.match(/^(\d+)\s*[:.)]\s*(.+)$/);
      if (match) {
        const idx = parseInt(match[1]) - 1;
        const reasoning = match[2].trim();
        if (idx >= 0 && idx < days.length && reasoning.length > 5) {
          days[idx].reasoning = reasoning;
        }
      }
    }
  } catch {
    // AI недоступен — не критично
  }
}
