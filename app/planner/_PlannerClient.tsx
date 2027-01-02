'use client';

import { hidePlanCapacity } from '@/lib/planner/hide-plan-capacity';
import { isImeKeyEvent } from '@/lib/ui/ime';
import { leadPhoneProblem } from '@/lib/leads/lead-phone';
import { useModalDialog } from '@/hooks/use-modal-dialog';
import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { PdConsentCheckbox } from '@/components/legal/PdConsentCheckbox';
// Глубокий путь, а не бочка '@/lib/planner': бочка тянет движок вместе с
// пулом PostgreSQL, и он уехал бы в клиентский бандл.
import { parseInterestWords } from '@/lib/planner/interest-words';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { OperatorNameLink } from '@/components/operators/OperatorNameLink';
import { DaysWaiting, useDayDragKit, type DayDragKit } from '@/components/planner/day-drag-kit';
import {
  Check, AlertTriangle, Sparkles, Loader,
  Wind, GripVertical,
  MapPin, Users, Trash2, Plus, Star, Phone,
  X, ChevronDown, ChevronUp, Truck,
  ArrowRight, ExternalLink, Map as MapIcon, List, Pencil,
  Save, BookmarkCheck, PlaneLanding, PlaneTakeoff, Lock,
  Send, ShieldAlert, Baby, Dumbbell, Wallet,
  ArrowLeftRight, Coffee, CloudOff, Home,
  CheckCircle, Download, MessageCircle, Eye,
  Share2, Copy, Compass,
  ArrowLeft, Minus, CalendarDays, Accessibility, HeartPulse,
  BedDouble, Bus, Car, CloudSun, Sunset, WifiOff,
} from 'lucide-react';
import { planItemStatus, PLAN_ITEM_STATUS } from '@/lib/planner/item-status';
import { PlanItemBadge } from '@/components/planner/PlanItemBadge';
import { activityIcon, locationIcon } from '@/lib/tours/activity-icons';
import { frameReason, tourGroup, orderProblem, replaceRefusal, replaceRefusalShort } from '@/lib/planner/plan-ops';
import {
  fillCalendarGaps, freeDay, freeDaysInstead, renumberByPosition, extendTrip, firstFreeDay, isFreeDay,
  inCalendarOrder, followDays, followDaySet, tripLengthWords, tripDatesProblem, kamchatkaToday,
  type NewNumbers,
} from '@/lib/planner/calendar-days';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { FORM_DRAFT_KEY, DRAFT_SIGNOUT_KEY, EMPTY_FORM_DRAFT, draftSignOutGeneration, linkCarriesForm, parseFormDraft, serializeFormDraft, type PlannerFormDraft } from '@/lib/planner/form-draft';
import { plannerLoginHref } from '@/lib/planner/login-gate';
import { tripCalendarDays, dateOfTripDay } from '@/lib/planner/flow-balance';
import { TRAVEL_STYLES, TRAVEL_STYLE_LABEL, REST_EVERY_DAYS, suggestRestDays, type TravelStyle } from '@/lib/planner/travel-style';
import { TRIP_ORIGINS, TRIP_ORIGIN_LABEL, activeBudget, type TripOrigin } from '@/lib/planner/trip-origin';
import { PLANNER_HEADER_OFFSET, CONTENT_BOTTOM_CLEARANCE, PAGE_ACTION_BAR_VAR } from './planner-layout';
import { buildPlannerMarkers, plannerLegend, ROUTE_LINE_ID, parseDayPinId, nextDayOnPin, sameZoneCount, planFocusPoints } from '@/lib/planner/map-markers';
import { usePlannerMapDays } from '@/components/planner/usePlannerMapDays';
import { PlannerDayStrip } from '@/components/planner/PlannerDayStrip';
import { usePlannerDayCards } from '@/components/planner/usePlannerDayCards';
import { DayPlaceCard } from '@/components/planner/DayPlaceCard';
import type { DayPlaceCard as DayPlaceCardData } from '@/lib/planner/day-place-cards';
import { loadBackgroundRoutes, BG_DEFAULT_TYPES, type BgRoutesResult } from '@/lib/planner/bg-routes';
import { zoneName, zoneHex, planDayHex } from '@/lib/planner/zone-style';
import { placeTypeLabel } from '@/lib/places/type-label';
import { PlannerMapOverlay, editingDayTitle, type PlannerMapStatus, type PlannerMapSearch } from '@/components/planner/PlannerMapOverlay';
import { useInsetBelow } from '@/hooks/useInsetBelow';
import { funnelBeacon } from '@/lib/funnel/beacon';
import { useMyReferralCode } from '@/hooks/useMyReferralCode';
import { withReferral } from '@/lib/referral/link';
import { extractContacts } from '@/lib/operators/profile-parse';
import { TripExtrasSection, type ExtrasLoad } from './TripExtrasSection';
import { PlannerLodgingProvider, DayLodgingNearby } from './DayLodgingNearby';
import { GroupEstimateBlock } from '@/components/planner/GroupEstimate';
import { dayPrice, dayPriceLine } from '@/lib/planner/day-price';
import { estimateGroup, type EstimateProfile } from '@/lib/planner/estimate';
import { planForLead } from '@/lib/planner/plan-for-lead';
import { plannerLeadSource, tripFactsOf, tripRequestLines } from '@/lib/planner/trip-request-lines';
import { RequestNotBooking, RequestSummary } from '@/components/planner/RequestSummary';
import { PlanZones } from '@/components/planner/PlanZones';
import { platformAcceptsPayments } from '@/lib/payments/accepting';
import { EMPTY_SELECTION, resolveChoices, toggleLodging, type ChoiceSelection } from '@/lib/planner/plan-choices';
import { buildPlanPrintHtml } from '@/lib/planner/print-html';
import { loadPrintPhotos } from '@/lib/planner/print-photos';
import { resolvingTourPath } from '@/lib/tours/tour-url';
import type {
  TransportType, DayType, FitnessLevel, BudgetTier,
  SelectItem, DayPlan, TripWarning, Recommendation,
  RoutePoint, Partner, TourPreview, ValidationResult, MobileTab, TripExtrasData,
} from './planner-types';
import { planStaleReasons, planStaleText, type PlanSnapshot } from '@/lib/planner/plan-stale';
import { PhraseEdit, type PhraseApplied } from './PhraseEdit';
import { PlanRefineChips } from './PlanRefineChips';
import { DayRegenerate, fetchRegenerateCandidates } from './DayRegenerate';
import { PlanRealismStrip, DayRealismBadges } from './PlanRealismStrip';
import { buildIcsFilename, buildPlanIcs, downloadIcsFile } from '@/lib/planner/export-ics';
import { loadOfflinePlan, saveOfflinePlan, type OfflinePlanSnapshot } from '@/lib/planner/offline-plan';
import { validatePlanRealism } from '@/lib/planner/validate-plan';
import { applyRegenerateCandidate, pickNextCandidate } from '@/lib/planner/regenerate-day';
import {
  buildVoteUrl, DEFAULT_VOTE_HOURS, formatVoteDeadline, formatVoteShareText, parseVoteLinkResponse,
} from '@/lib/planner/vote-share';
import { parseTripRequest, requestDates, PLANNER_PRESETS } from '@/lib/planner/request-phrase';
import { TripToday } from '@/components/planner/TripToday';
import { PlanProgram } from './PlanProgram';
import type { BriefWeather } from '@/lib/planner/day-brief';
import { PlanStaleNotice } from '@/components/planner/PlanStaleNotice';
import { dayFrame } from '@/lib/planner/day-frame';
import { PlanReturnWarning } from '@/components/planner/PlanReturnWarning';
import { applyTourDayRead, awaitsTourReread, parseTourDayRead, type TourDayRead } from '@/lib/planner/tour-day-apply';
import { DayTourChip } from '@/components/planner/DayTourChip';
import { planTourChip } from '@/lib/planner/day-tour-chip';
import { mapDayDetails } from '@/lib/planner/map-day';
import { SeatRequestForm } from '@/components/planner/SeatRequestForm';
import { planDayDate, planDayTourHref } from '@/lib/planner/day-tour-link';
import { maxShareUrl, telegramShareUrl } from '@/lib/trips/share-links';
import { nightLodgingIncluded } from '@/lib/planner/lodging-included';
import { adultsFromParam, MAX_ADULTS } from '@/lib/planner/party-limits';
import { planDayDaylight } from '@/lib/planner/day-daylight';
import { dayCardWarning, planShapeWarnings, runLabel, safetyBlock, shortWeather, tourRuns, type TourRun } from '@/lib/planner/day-card-view';
import { SafetyBlock } from '@/components/planner/SafetyBlock';
import { PLANNER_NAME, PLANNING_MENU } from '@/lib/navigation/tool-names';
import { DayPhoto } from '@/components/planner/DayPhoto';
import { NotInPlan } from '@/components/planner/NotInPlan';
import { PlanOverview } from '@/components/planner/PlanOverview';
import { buildWaitLine, dayDateShort, notInPlanLines, splitPlanShape } from '@/lib/planner/plan-notes';
import { dayWithOption, type DayOption } from '@/lib/planner/day-options';
import { swapDays } from '@/lib/planner/weather-plan-b';
import { DayCompare } from './DayCompare';
import { DayPlanB } from './DayPlanB';
import type { PrintPhoto } from '@/lib/planner/print-html';
import { LeadContactVerify, parseLeadVerify } from '@/components/leads/LeadContactVerify';
import type { LeadVerifyLinks } from '@/lib/leads/contact-verify';
import { PhoneInput } from '@/components/shared/PhoneInput';

const LeafletMap = dynamic(() => import('@/components/shared/LeafletMap'), { ssr: false });

// ─── Constants ────────────────────────────────────────────────────────────────

// Модульная константа: инлайн-литерал center пересоздавал LeafletMap на каждом рендере
const MAP_CENTER: [number, number] = [54.5, 158.5];

/** Пока возраст ребёнка не выбран, плана нет (Б4, 07.11): от возраста зависит, какие дни плана детям можно. */
const CHILD_AGE_MISSING = 'Укажите возраст каждого ребёнка: от него зависит, какие дни плана детям подходят.';

/**
 * Плитка интереса обещает дни под этот интерес, поэтому у каждой обязано быть
 * правило подбора в движке (ACTIVITY_CONSTRAINTS). «Озёра» и «Экотуризм»
 * стояли без правил: движок молча выбрасывал их и из выбора зон, и из сборки
 * дней, и человек получал план без своего интереса и без слова о нём.
 * Сторож: tests/unit/planner-tiles-have-rules.test.ts.
 */
// Значки плиток — из единых словарей (lib/tours/activity-icons), не своя копия.
const PLACES: SelectItem[] = [
  { id: 'volcano',    label: 'Вулканы',    Icon: locationIcon('volcano') },
  { id: 'hot_spring', label: 'Термальные', Icon: locationIcon('hot_spring') },
  { id: 'geyser',     label: 'Гейзеры',    Icon: locationIcon('geyser') },
  { id: 'sea',        label: 'Побережье',  Icon: locationIcon('sea') },
  { id: 'mountain',   label: 'Хребты',     Icon: locationIcon('mountain') },
  { id: 'river',      label: 'Реки',       Icon: locationIcon('river') },
];

const ACTIVITIES: SelectItem[] = [
  { id: 'trekking',   label: 'Треккинг',         Icon: activityIcon('trekking') },
  { id: 'fishing',    label: 'Рыбалка',          Icon: activityIcon('fishing') },
  { id: 'helicopter', label: 'Вертолёт',         Icon: activityIcon('helicopter') },
  { id: 'bears',      label: 'Медведи',          Icon: activityIcon('bears') },
  { id: 'snowmobile', label: 'Снегоходы',        Icon: activityIcon('snowmobile') },
  { id: 'boat_trip',  label: 'Морская прогулка', Icon: activityIcon('boat_trip') },
];

/** Подпись плитки по её id — карта называет искомые виды словами анкеты. */
const TILE_LABEL: Readonly<Record<string, string>> = Object.fromEntries(
  [...PLACES, ...ACTIVITIES].map(t => [t.id, t.label]),
);
const tileLabel = (id: string) => TILE_LABEL[id] ?? id;

// Имена и цвета зон — lib/planner/zone-style (22.10): одно имя с движком и
// один цвет с пином карты. Своих словарей зон здесь больше нет: прежние
// «Мильковская — озёра и рыбалка» и «Тигильская — гейзеры и север» спорили с
// базой, а цвета-токены — с пинами.
//
// Центры зон остались только для логистики нового дня из маршрута, у
// которого зона в базе не записана (routeToDayPlan), — не для цвета точки.
const ZONE_COORDS: Record<string, [number, number]> = {
  avachinsky: [52.80, 158.80],
  western:    [55.33, 157.12],
  eastern:    [55.20, 161.42],
  northern:   [57.73, 158.71],
};

const ACTIVITY_LABEL: Record<string, string> = {
  trekking:   'Треккинг',
  fishing:    'Рыбалка',
  helicopter: 'Вертолёт',
  bears:      'Медведи',
  snowmobile: 'Снегоходы',
  boat_trip:  'Катер',
  volcano:    'Вулканы',
  hot_spring: 'Термальные',
  geyser:     'Гейзеры',
  sea:        'Побережье',
  mountain:   'Горы',
  river:      'Реки',
};

/**
 * Что человек должен знать о ссылке «Поделиться»: она открытая. Закрывается
 * кнопкой «Закрыть ссылку» в карточке поездки (components/trips/TripActions).
 */
export const SHARE_LINK_NOTE =
  'По этой ссылке план увидит любой, у кого она есть. В плане — дни, места и даты поездки; '
  + 'состава группы, рейсов и контактов в нём нет. Закрыть ссылку можно в кабинете, в карточке поездки.';

// Цен у вида транспорта здесь нет намеренно (#3347, 14.11). До этого дня у
// кнопок стояли подсказки «Джип (+3 000 ₽)», «Катер (+8 000 ₽)», «Вертолёт
// (+25 000 ₽)»: числа были вписаны в этот файл, источника у них не было, и в
// смету они не входили. Цену называет оператор.
const TRANSPORT_OPTIONS: Record<TransportType, { label: string; Icon: React.ElementType }> = {
  walking:    { label: 'Пешком',   Icon: activityIcon('hiking') },
  jeep:       { label: 'Джип',     Icon: Truck },
  boat:       { label: 'Катер',    Icon: activityIcon('boat_trip') },
  helicopter: { label: 'Вертолёт', Icon: activityIcon('helicopter') },
};

const ACTIVITY_DEFAULT_TRANSPORT: Record<string, TransportType> = {
  trekking: 'walking', fishing: 'boat', bears: 'helicopter',
  helicopter: 'helicopter', thermal: 'walking', hot_spring: 'walking',
  boat_trip: 'boat', snowmobile: 'jeep', volcano: 'jeep',
  geyser: 'helicopter', mountain: 'walking', sea: 'boat', river: 'boat',
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Сегодня по Камчатке: утром по местному времени по UTC ещё вчера (H5). */
function today(): string { return kamchatkaToday(); }
function maxDate(): string {
  const d = new Date(); d.setFullYear(d.getFullYear() + 2); return d.toISOString().split('T')[0];
}
/**
 * Дни поездки по календарю — тем же правилом, что у движка (tripCalendarDays):
 * 10→14 июля — пять дней. До 07.11 здесь считались ночи, и форма говорила
 * «4 дня» про план на пять, а в заявку уходило 4 (H3). Равные даты — один
 * день (житель края, H4).
 */
function calcDays(from: string, to: string): number | null {
  if (!from || !to || to < from) return null;
  return tripCalendarDays(from, to) || null;
}
function fmt(n: number): string { return n.toLocaleString('ru-RU'); }
function trunc(s: string | null | undefined, len: number): string {
  if (!s) return '';
  return s.length > len ? s.slice(0, len).trimEnd() + '...' : s;
}

/**
 * Дата дня плана: прилёт + номер дня − 1; прилёт не задан — пусто, турист
 * выберет сам. Номер дня — календарный (lib/planner/calendar-days), одно
 * правило с сметой, заявкой и сохранением.
 */
function dayDateFrom(arrival: string, day: Pick<DayPlan, 'day'>): string {
  return planDayDate(arrival, day.day - 1);
}

/** Ключ тура дня: вид занятия, зона и дата — тур подбирается под этот день (#3338). */
function dayTourKey(day: Pick<DayPlan, 'day' | 'activityType' | 'zone'>, arrival: string): string {
  return `${day.activityType}|${day.zone ?? ''}|${dayDateFrom(arrival, day)}`;
}

/**
 * Ключ карточки дня на экране. Номер дня — календарный и после перестановки
 * меняется; будь он ключом React, карточки пересоздавались бы и
 * перепрыгивали анимацией под пальцем.
 */
let uiKeySeq = 0;
function withUiKeys(list: DayPlan[]): DayPlan[] {
  return list.map(d => (d.uiKey ? d : { ...d, uiKey: `day-${++uiKeySeq}` }));
}

/**
 * Ключ повтора сохранения (аудит 07.11, H12): один на сессию плана. Ответ на
 * «Сохранить» потерялся в сети, человек нажал ещё раз — тот же ключ, та же
 * поездка, а не вторая (/api/trips, lib/trips/trip-write). Браузеру без
 * криптографии ключ не выдумывается: null — сохранение без ключа, как до 07.11.
 */
function newSaveKey(): string | null {
  const c = typeof globalThis.crypto === 'object' ? globalThis.crypto : undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  if (!c || typeof c.getRandomValues !== 'function') return null;
  const b = new Uint8Array(16);
  c.getRandomValues(b);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function guessZone(lat: number, lng: number): DayPlan['zone'] {
  const entries = Object.entries(ZONE_COORDS) as [string, [number, number]][];
  let best = 'avachinsky';
  let bestDist = Infinity;
  for (const [zone, coords] of entries) {
    const dist = Math.abs(lat - coords[0]) + Math.abs(lng - coords[1]);
    if (dist < bestDist) { bestDist = dist; best = zone; }
  }
  return best as DayPlan['zone'];
}

/** Зона дня словами и цветом — записанная, а не угаданная (см. DayPlan.zoneShown). */
function shownZone(day: Pick<DayPlan, 'zone' | 'zoneShown'>): string | null {
  return day.zoneShown !== undefined ? day.zoneShown : day.zone;
}

/** День, поставленный с карты; что о нём известно — lib/planner/map-day. */
function routeToDayPlan(route: RoutePoint, dayNum: number): DayPlan {
  const details = mapDayDetails(route.activity_type);
  const activity = route.activity_type ?? 'trekking';
  const transport = ACTIVITY_DEFAULT_TRANSPORT[activity] ?? 'walking';
  // Зона дня для логистики — записанная в базе; нет её среди четырёх —
  // угадывается по расстоянию. Догадка нужна транспорту, человеку же
  // показывается зона маршрута как записана (zoneShown, §4.0).
  const zone = route.plannerZone ?? guessZone(route.lat, route.lng);
  const zoneTransports = ZONE_TRANSPORTS[zone] ?? ['walking', 'jeep'];
  return {
    day: dayNum,
    type: 'activity',
    zone,
    title: route.title,
    description: '',
    activityType: activity,
    coords: [route.lat, route.lng],
    ...(route.plannerZone ? {} : { zoneShown: route.zone }),
    defaultTransport: transport,
    allowedTransports: zoneTransports.filter(t => t === transport || ['walking', 'jeep'].includes(t)) as TransportType[],
    ...details,
    dayWarnings: [],
  };
}

// ─── Анкета по шагам ──────────────────────────────────────────────────────────

type PlannerStep = 1 | 2 | 3 | 4;

/** Порядок шагов — решение владельца 26.09; сторож tests/unit/planner-steps.test.ts. */
const PLANNER_STEPS: ReadonlyArray<{ n: PlannerStep; title: string; lead: string }> = [
  // «Время рейсов» ушло из подписи 27.09: у жителя края рейса нет, а даты те
  // же самые (lib/planner/trip-origin).
  { n: 1, title: 'Когда', lead: 'Откуда едете и даты — от них считаются дни на Камчатке.' },
  { n: 2, title: 'Кто едет', lead: 'Состав группы и то, что важно учесть в пути.' },
  { n: 3, title: 'Как хотите ехать', lead: 'Сами, с оператором или вперемешку, и сколько дней отдыхать.' },
  { n: 4, title: 'Что интересно', lead: 'Места и занятия — из них соберём дни.' },
];

/** Потолок заметки о здоровье — тот же, что проверяет /api/planner/recommend. */
const HEALTH_NOTES_MAX = 300;

/** «5 авг.» — дата сводки анкеты. */
function shortDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

/** «1 день / 2 дня / 5 дней». */
function pluralDaysRu(n: number): string {
  const m100 = n % 100;
  if (m100 >= 11 && m100 <= 14) return 'дней';
  const m10 = n % 10;
  if (m10 === 1) return 'день';
  if (m10 >= 2 && m10 <= 4) return 'дня';
  return 'дней';
}

/** Сегментированный выбор: одна строка, крупные цели касания. */
function Segmented<T extends string>({ label, value, onChange, options }: {
  label: string; value: T; onChange: (v: T) => void; options: ReadonlyArray<{ value: T; label: string }>;
}) {
  return (
    <div role="radiogroup" aria-label={label}
      className="grid gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-1"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={active} onClick={() => onChange(o.value)}
            className={`min-h-[44px] rounded-md px-2 text-sm font-medium leading-tight transition-colors duration-200 motion-reduce:transition-none ${
              active
                ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function SelectGroup({ title, items, selected, onToggle }: {
  title: string; items: SelectItem[]; selected: string[]; onToggle: (id: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <p className="text-[10px] font-bold uppercase tracking-widest text-[var(--text-muted)]">{title}</p>
      <div className="flex flex-wrap gap-2">
        {items.map(({ id, label, Icon }) => {
          const active = selected.includes(id);
          return (
            <button key={id} type="button" onClick={() => onToggle(id)}
              className={`flex items-center gap-2 px-3 py-2.5 rounded-xl transition-all border text-xs font-medium select-none min-h-[44px] ${
                active
                  ? 'bg-[var(--accent)] border-[var(--accent)] text-white shadow-sm'
                  : 'border-[var(--border)] text-[var(--text-secondary)] bg-[var(--bg-card)] active:bg-[var(--bg-hover)]'
              }`}>
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// Boat only makes sense for coastal/river zones; helicopter not for sea crossings only
const ZONE_TRANSPORTS: Record<string, TransportType[]> = {
  avachinsky: ['walking', 'jeep', 'helicopter'],
  northern:   ['walking', 'jeep', 'helicopter'],
  eastern:    ['walking', 'jeep', 'helicopter', 'boat'],
  western:    ['walking', 'jeep', 'boat'],
  southern:   ['jeep', 'helicopter'],
};

/**
 * Есть ли у дня выбор транспорта. У дня с туром его нет: транспорт — часть
 * тура, и «вертолёт» у снегоходного тура уходил в заявку бессмыслицей (#3347).
 */
export function dayOffersTransportChoice(
  day: Pick<DayPlan, 'type' | 'realTour' | 'allowedTransports'>,
  isConfirmed: boolean | undefined,
): boolean {
  return day.type === 'activity' && !isConfirmed && !day.realTour && day.allowedTransports.length > 1;
}

/**
 * Чем добираться в день без тура. Выбор — из того, что движок разрешил этому
 * дню (`allowedTransports`: занятие и зона вместе), а не из всего, что бывает
 * в зоне: иначе у свободного дня в городе предлагался вертолёт (#3347).
 * Выбирать не из чего — селектора нет.
 */
export function TransportSelector({ selected, onChange, allowed }: {
  selected: TransportType; onChange: (t: TransportType) => void; allowed: readonly TransportType[];
}) {
  if (allowed.length < 2) return null;
  // if currently selected transport is not allowed for this day, use first allowed
  const effective = allowed.includes(selected) ? selected : allowed[0];
  return (
    <div className="flex gap-1" role="group" aria-label="Чем добираться">
      {allowed.map(key => {
        const { label, Icon } = TRANSPORT_OPTIONS[key];
        const active = effective === key;
        return (
          <button key={key} type="button"
            title={label}
            aria-label={label}
            aria-pressed={active}
            onClick={() => onChange(key)}
            className={`flex items-center justify-center w-8 h-8 rounded-md transition-all border text-xs ${
              active
                ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                : 'border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)] bg-[var(--bg-hover)]'
            }`}>
            <Icon className="w-3.5 h-3.5" />
          </button>
        );
      })}
    </div>
  );
}

const DIFFICULTY_LABEL: Record<string, string> = {
  easy: 'Легкий', moderate: 'Средний', hard: 'Сложный',
};

// ─── Day card (DnD-aware) ─────────────────────────────────────────────────────

interface DayCardProps {
  day: DayPlan;
  /** Под карточкой дня: «Сравнить и заменить» и «План Б» (DayCompare, DayPlanB). */
  extra?: React.ReactNode;
  /** Кадр тура с подписью автора (lib/planner/print-photos) — «день как журнал». */
  photo?: PrintPhoto | null;
  /** «ср, 26 ноя» — дата дня по началу поездки; дат нет — пусто. */
  dateLabel?: string;
  /** «Светло с 9:38 до 17:17» (#5036). */
  daylight?: string | null;
  /** Карточка места/маршрута дня (lib/planner/day-place-cards); нет — null. */
  placeCard?: DayPlaceCardData | null;
  idx: number;
  isEditing: boolean;
  transport: TransportType;
  flightBadge?: string;
  isLocked?: boolean;
  isConfirmed?: boolean;
  topTour?: TourPreview;
  onToggleEdit: (dayId: number) => void;
  onTransportChange: (dayNum: number, t: TransportType) => void;
  onShowPartners: (activityType: string) => void;
  onDelete: (dayNum: number) => void;
  onShowMap: () => void;
  onConfirm: (dayNum: number) => void;
  onRef: (el: HTMLElement | null) => void;
  /** Запрос свободных мест у оператора по туру дня (29.09). */
  onAskSeats?: (tour: TourPreview) => void;
  /**
   * Дата этого дня и вся группа — в форму тура по ссылке «оставить заявку»
   * (07.11: форма открывалась с одним участником и без даты).
   */
  requestArrival?: string;
  requestGuests?: number;
  /**
   * Открытый день не заменяют — почему, коротко (plan-ops,
   * replaceRefusalShort); null — заменяют, и строка дня говорит
   * «редактирование».
   */
  editRefusal?: string | null;
  /**
   * Перетаскивание кончилось: номера дней встают по местам. Во время
   * перетаскивания номер — ключ карточки и не меняется, иначе карточка
   * пересоздалась бы под пальцем.
   */
  onDragDone?: () => void;
  /** Чем рисуется карточка в списке: с перетаскиванием или без. */
  kit: DayDragKit;
  /** Многодневный тур одним блоком (21.11): дни отрезка и первый ли это день. */
  run?: TourRun;
}

/**
 * Цена дня на карточке (#2304): у тура — с единицей, как в каталоге, а не
 * «на человека» у всех; цены для группы нет — так и сказано.
 */
function DayPriceTag({ day }: { day: DayPlan }) {
  const p = dayPrice(day);
  if (p.kind === 'none') return null;
  return (
    <div className="text-right shrink-0" data-testid="day-price">
      <p className={`text-xs font-semibold ${p.kind === 'missing' ? 'text-[var(--warning)]' : 'text-[var(--accent)]'}`}>{p.main}</p>
      <p className="text-[10px] text-[var(--text-muted)]">{p.kind === 'missing' ? 'для вашей группы' : p.unit}</p>
      {p.kind === 'tour' && p.label && <p className="text-[10px] text-[var(--success)]">{p.label}</p>}
    </div>
  );
}

function DayCard({
  day, idx, isEditing, transport, flightBadge, isLocked, isConfirmed, topTour, requestArrival, requestGuests,
  onToggleEdit, onTransportChange, onShowPartners, onDelete, onShowMap, onConfirm, onRef, onAskSeats,
  editRefusal = null, onDragDone, run, photo = null, dateLabel = '', daylight = null, placeCard = null, extra = null, kit,
}: DayCardProps) {
  // Продолжение многодневного тура — в блоке его первого дня (21.11).
  const continuation = run !== undefined && run.first !== day.day;
  const cardWarning = dayCardWarning(day);
  const weatherShort = shortWeather(day);
  // Свободный день (lib/planner/calendar-days): убирать нечего, операторов
  // под «ничего» нет — только заменить маршрутом с карты.
  const free = isFreeDay(day);
  const DayItem = kit.Item;
  const { Icon: TransIcon } = TRANSPORT_OPTIONS[transport];
  const FlightIcon = day.type === 'arrival' ? PlaneLanding : PlaneTakeoff;
  const [showDetail, setShowDetail] = useState(false);

  // Day type styling
  const isSpecialDay = day.type !== 'activity';
  const dayTypeConfig: Record<DayType, { label: string; Icon: React.ElementType; color: string }> = {
    arrival:   { label: 'Прилёт',    Icon: PlaneLanding,  color: 'var(--ocean)' },
    departure: { label: 'Вылет',     Icon: PlaneTakeoff,  color: 'var(--ocean)' },
    travel:    { label: 'Переезд',   Icon: ArrowLeftRight, color: 'var(--warning)' },
    rest:      { label: 'Отдых',     Icon: Coffee,         color: 'var(--success)' },
    buffer:    { label: 'Резерв',    Icon: CloudOff,       color: 'var(--text-muted)' },
    activity:  { label: '',          Icon: Sparkles,       color: 'var(--accent)' },
  };
  const typeConf = dayTypeConfig[day.type] ?? dayTypeConfig.activity;

  return (
    <DayItem
      value={day}
      onDragEnd={onDragDone}
      className={`rounded-lg select-none transition-all ${
        isConfirmed
          ? 'bg-[var(--bg-card)] border-2 border-[var(--success)]/40 ring-1 ring-[var(--success)]/10'
          : isEditing
          ? 'bg-[var(--bg-card)] border-2 border-[var(--accent)] ring-2 ring-[var(--accent)]/20'
          : 'bg-[var(--bg-card)] border border-[var(--border)]'
      }`}
      style={{ listStyle: 'none', ...(continuation ? { display: 'none' } : {}) }}
      data-day-continuation={continuation ? 'true' : undefined}
    >
      {(startDrag) => (
      <div ref={onRef}>
        {/* День как журнал (22.11): кадр тура с подписью автора — сверху. */}
        {photo && day.type === 'activity' && <DayPhoto photo={photo} />}
        {/* Row 1 — clickable to toggle edit */}
        {/* С клавиатуры день тоже открывается (разбор 14.11, экран-14). */}
        <div
          role="button"
          tabIndex={0}
          aria-expanded={isEditing}
          aria-label={`День ${day.day}: ${day.title} — ${isEditing ? 'закрыть правку' : 'открыть правку'}`}
          className="flex items-center gap-2 px-3 pt-3 pb-1.5 cursor-pointer"
          onClick={() => onToggleEdit(day.day)}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget || isImeKeyEvent(e.nativeEvent)) return;
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggleEdit(day.day); }
          }}
        >
          {isConfirmed
            ? <CheckCircle className="w-3.5 h-3.5 text-[var(--success)] shrink-0" />
            : isLocked
            ? <Lock className="w-3.5 h-3.5 text-[var(--text-muted)]/40 shrink-0" />
            : startDrag && <GripVertical
                className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 cursor-grab active:cursor-grabbing touch-none"
                onPointerDown={(e) => { e.stopPropagation(); startDrag(e); }}
              />
          }
          <div
            className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white shrink-0 transition-all ${
              isEditing ? 'ring-2 ring-[var(--accent)]/40' : ''
            }`}
            // Кружок дня — тем же цветом, что его пин с номером на карте.
            style={{ background: planDayHex() }}
          >
            {/* Номер дня — календарный: тот же, что в смете, заявке и дате дня. */}
            {day.day}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-start gap-1.5 min-w-0">
              {run && (
                <span className="mt-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold shrink-0 whitespace-nowrap bg-[var(--accent)]/15 text-[var(--accent)]" data-tour-run>
                  {runLabel(run)}
                </span>
              )}
              <p data-day-title className="text-sm font-semibold leading-snug text-[var(--text-primary)] min-w-0 line-clamp-2 break-words" title={day.title}>{day.title}</p>
            </div>
            {/* Метки — под названием (22.11): название читается целиком, а не
                «Зимняя рыбалка:…» рядом с плашками. */}
            <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-[var(--text-muted)]">
              {isSpecialDay && (
                <span className="flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold shrink-0 whitespace-nowrap"
                  style={{ background: `color-mix(in srgb, ${typeConf.color} 15%, transparent)`, color: typeConf.color }}>
                  <typeConf.Icon className="w-2.5 h-2.5" />
                  {typeConf.label}
                </span>
              )}
              {/* Метка пункта (#3399, п. 7): что за пункт и проверено ли, что он
                  состоится — словарь один с печатью, Кузьмичом и MCP. */}
              <PlanItemBadge day={day} />
              {flightBadge && !isSpecialDay && (
                <span className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[var(--ocean)]/15 text-[var(--ocean)] text-[9px] font-bold shrink-0 whitespace-nowrap">
                  <FlightIcon className="w-2.5 h-2.5" />
                  {flightBadge}
                </span>
              )}
              {dateLabel && <span className="font-medium text-[var(--text-secondary)] whitespace-nowrap" data-day-date>{dateLabel}</span>}
              <span className="whitespace-nowrap">
                <span aria-hidden className="inline-block w-1.5 h-1.5 rounded-full mr-1 align-middle" style={{ background: zoneHex(shownZone(day)) }} />
                {zoneName(shownZone(day))}
              </span>
              {/* Погода — в той же строке, что дата и зона (22.11); совет по
                  одежде — в общем блоке. */}
              {weatherShort && (
                <span className="inline-flex items-center gap-1 whitespace-nowrap" data-day-weather>
                  <CloudSun className="w-3 h-3 shrink-0" aria-hidden="true" />{weatherShort}
                </span>
              )}
              {daylight && (
                <span className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums" data-day-daylight>
                  <Sunset className="w-3 h-3 shrink-0" aria-hidden="true" />{daylight}
                </span>
              )}
              {isEditing && (editRefusal
                ? <span className="text-[var(--text-secondary)] font-medium">— {editRefusal}</span>
                : <span className="text-[var(--accent)] font-medium">— редактирование</span>)}
            </div>
          </div>
          <DayPriceTag day={day} />
        </div>
        {/* Что в этот день — двумя строками, без «глаза» (22.11): программа
            видна сразу; полный текст — в «Подробнее». */}
        {day.description && !showDetail && (
          <p className="px-3 pb-1 text-[12.5px] leading-snug text-[var(--text-secondary)] line-clamp-2" data-day-desc>{day.description}</p>
        )}
        {/* Место или маршрут дня — миниатюрой со ссылкой на его страницу (22.11). */}
        {placeCard ? <DayPlaceCard card={placeCard} /> : (
          day.placeHref && /^(https:\/\/[^/\s]+)?\/places\/[^\s]+$/.test(day.placeHref) && (
            <div className="px-3 pb-1.5">
              <a
                href={day.placeHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--accent)] hover:underline"
                data-day-place-link
              >
                Страница места на vedarai.ru
                <ExternalLink className="w-3 h-3" aria-hidden />
              </a>
            </div>
          )
        )}
        {/* Row 2 — transport + actions */}
        <div className="flex items-center gap-2 px-3 pb-2.5 pt-0.5">
          {/* У дня с туром транспорт — часть тура: выбирать нечего (#3347). */}
          {dayOffersTransportChoice(day, isConfirmed) && (
            <TransportSelector selected={transport} onChange={t => onTransportChange(day.day, t)} allowed={day.allowedTransports} />
          )}
          <div className="flex-1" />
          {/* Detail toggle */}
          <button type="button" title="Подробнее" onClick={(e) => { e.stopPropagation(); setShowDetail(v => !v); }}
            className={`w-7 h-7 flex items-center justify-center rounded-md border transition-colors bg-[var(--bg-hover)] ${
              showDetail
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--accent)] hover:border-[var(--accent)]'
            }`}>
            <Eye className="w-3.5 h-3.5" />
          </button>
          {isEditing && (
            <button type="button" title="Показать на карте" onClick={onShowMap}
              className="lg:hidden w-7 h-7 flex items-center justify-center rounded-md border border-[var(--accent)] text-[var(--accent)] bg-[var(--accent)]/10 transition-colors">
              <MapIcon className="w-3.5 h-3.5" />
            </button>
          )}
          {/* У переезда и отъезда операторов вида занятия нет — кнопка отвечала
              «Некорректный тип активности» (разбор 14.11, экран-10). */}
          {!free && day.type !== 'travel' && day.type !== 'departure' && (
            <button type="button" title="Операторы" onClick={() => onShowPartners(day.activityType)}
              className="w-7 h-7 flex items-center justify-center rounded-md border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--ocean)] hover:border-[var(--ocean)] transition-colors bg-[var(--bg-hover)]">
              <Users className="w-3.5 h-3.5" />
            </button>
          )}
          {!isLocked && !isConfirmed && !free && (
            <button type="button" title="Удалить день" onClick={() => onDelete(day.day)}
              className="w-7 h-7 flex items-center justify-center rounded-md border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--danger)] hover:border-[var(--danger)] transition-colors bg-[var(--bg-hover)]">
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        {/* Top matching tour — ведёт на КАРТОЧКУ ТУРА с бронью, не на страницу
            оператора: id тура в руках, а «план, который бронирует» — наше
            отличие от 84 планировщиков TAAFT, которые только планируют
            (разведка 08.08). Оператор виден на самой карточке. */}
        {topTour && day.type === 'activity' && (() => {
          const href = planDayTourHref(topTour, requestArrival ?? '', day.day - 1, requestGuests ?? 0);
          return href ? <DayTourChip chip={topTour} href={href} /> : null;
        })()}
        {/* Свободные места — спросить у оператора (29.09): расписание в базе
            ведут не все, а оператор отвечает одним нажатием в мессенджере. */}
        {topTour && day.type === 'activity' && onAskSeats && (
          <button
            type="button"
            onClick={() => onAskSeats(topTour)}
            className="mx-3 mb-2.5 -mt-1 min-h-8 px-1 inline-flex items-center text-xs font-semibold text-[var(--accent)] hover:underline"
          >
            Уточнить места у оператора
          </button>
        )}
        {/* Не больше одной строки-предупреждения — и только о месте из программы
            дня (21.11). Остальное — в блоке «Безопасность и разрешения» под планом. */}
        {cardWarning && (
          <div className="mx-3 mb-2 flex items-start gap-1.5 px-2 py-1 rounded bg-[var(--warning)]/8 text-[10px] text-[var(--warning)]" data-day-warning>
            <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
            <span>{cardWarning}</span>
          </div>
        )}
        {extra}
        {/* Expandable detail panel */}
        {showDetail && (
          <div className="mx-3 mb-2.5 p-3 rounded-lg bg-[var(--bg-hover)] border border-[var(--border)] space-y-2.5">
            {day.description && (
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{day.description}</p>
            )}
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              <div className="flex items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
                <MapPin className="w-3 h-3" />
                <span>{zoneName(shownZone(day))}</span>
              </div>
              {day.type === 'activity' && (
                <div className="flex items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
                  <Dumbbell className="w-3 h-3" />
                  <span>{day.detailsUnknown ? 'сложность и возраст не записаны' : DIFFICULTY_LABEL[day.difficulty] ?? day.difficulty}</span>
                </div>
              )}
              {!day.detailsUnknown && day.minChildAge > 0 && (
                <div className="flex items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
                  <Baby className="w-3 h-3" />
                  <span>от {day.minChildAge} лет</span>
                </div>
              )}
              {!day.detailsUnknown && day.childFriendly && day.minChildAge === 0 && (
                <div className="flex items-center gap-1.5 text-[10px] text-[var(--success)]">
                  <Baby className="w-3 h-3" />
                  <span>для всех возрастов</span>
                </div>
              )}
              {day.allowedTransports.length > 1 && (
                <div className="flex items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
                  <Truck className="w-3 h-3" />
                  <span>{day.allowedTransports.map(t => TRANSPORT_OPTIONS[t].label).join(', ')}</span>
                </div>
              )}
            </div>
            {day.type === 'activity' && dayPriceLine(day) && (
              <div className="flex items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
                <Wallet className="w-3 h-3" />
                <span>{dayPriceLine(day)}</span>
              </div>
            )}
            {day.coords[0] !== 53.01 && (
              <div className="text-[10px] text-[var(--text-muted)]">
                {day.coords[0].toFixed(4)}, {day.coords[1].toFixed(4)}
              </div>
            )}
            {/* Личная отметка «этот день посмотрел» (разбор 14.11, экран-13): не
                подтверждение — ни брони, ни мест, в заявку не уходит. */}
            {!isConfirmed && (
              <button type="button" onClick={(e) => { e.stopPropagation(); onConfirm(day.day); }}
                className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg bg-[var(--success)]/10 border border-[var(--success)]/30 text-[var(--success)] text-xs font-medium hover:bg-[var(--success)]/20 transition-colors">
                <CheckCircle className="w-3.5 h-3.5" />
                Отметить день как просмотренный
              </button>
            )}
            {isConfirmed && (
              <div className="flex items-center gap-1.5 py-1.5 text-xs text-[var(--success)] font-medium">
                <CheckCircle className="w-3.5 h-3.5" />
                Отмечен вами — это не бронь
              </div>
            )}
          </div>
        )}
      </div>
      )}
    </DayItem>
  );
}

// Route detail card — shown over the map when a suggestion marker is clicked
function RouteDetailCard({ route, days, editingDayId, onReplace, onAddDay, onClose }: {
  route: RoutePoint;
  days: DayPlan[];
  editingDayId: number | null;
  onReplace: (dayNum: number) => void;
  onAddDay: () => void;
  onClose: () => void;
}) {
  // Заменить точкой можно не всякий день: каркас поездки и день
  // многодневного тура не заменяют (lib/planner/plan-ops). Кнопка «Заменить»
  // предлагает только те дни, где замена сработает, — иначе нажатие уходило
  // в отказ на скрытой вкладке «План», и на карте «ничего не происходило».
  const replaceable = days.filter(d => replaceRefusal(days, d) === null);
  const editingIdx = days.findIndex(d => d.day === editingDayId);
  const editingReplaceable = editingIdx >= 0 && replaceRefusal(days, days[editingIdx]) === null;
  // Выбор человека в списке — только среди заменяемых дней. Открытый день,
  // который не заменяют (прилёт, отъезд), выбором не становится.
  const [chosenDay, setChosenDay] = useState<number | null>(editingReplaceable ? editingDayId : null);
  useEffect(() => {
    if (editingDayId !== null && editingReplaceable) setChosenDay(editingDayId);
  }, [editingDayId, editingReplaceable]);
  // День замены — тот, что СЕЙЧАС показан в списке, а не застывшее состояние
  // (ревью 22.10, третий круг): выбранного дня в списке нет (не заменяют,
  // удалён) — браузер показывает первый пункт, и заменяется именно он.
  // Раньше кнопка слала прежний день: прилёт уходил в отказ на скрытой
  // вкладке «План», удалённый — молча закрывал карточку.
  const targetDay = chosenDay !== null && replaceable.some(d => d.day === chosenDay)
    ? chosenDay
    : (replaceable[0]?.day ?? null);
  const actLabel = route.activity_type ? (ACTIVITY_LABEL[route.activity_type] ?? route.activity_type) : null;
  const typeLabel = placeTypeLabel(route.location_type);
  // Плана ещё нет (идут шаги анкеты): день, добавленный сейчас, сборка плана
  // перезапишет, а на экране шагов его не видно вовсе. Предлагать
  // «Добавить в план» тут — обещать то, что не случится.
  const hasPlan = days.length > 0;

  return (
    <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg shadow-lg overflow-hidden">
      <div className="flex items-start gap-2 px-3 pt-3 pb-2">
        <MapPin className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-[var(--text-primary)] leading-tight">{route.title}</p>
          <div className="flex flex-wrap gap-1 mt-1">
            {actLabel && (
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[var(--accent)]/10 text-[var(--accent)]">
                {actLabel}
              </span>
            )}
            {typeLabel && (
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[var(--ocean)]/10 text-[var(--ocean)]">
                {typeLabel}
              </span>
            )}
          </div>
        </div>
        <button onClick={onClose} aria-label="Закрыть карточку маршрута"
          className="w-6 h-6 flex items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors shrink-0">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {route.description && (
        <p className="px-3 pb-2 text-xs text-[var(--text-secondary)] leading-relaxed">
          {trunc(route.description, 140)}
        </p>
      )}

      <div className="px-3 pb-3 space-y-2 border-t border-[var(--border)] pt-2">
        {/* In edit mode: direct replace for the editing day */}
        {editingDayId !== null && editingReplaceable && (
          <button
            onClick={() => onReplace(editingDayId)}
            className="w-full ds-btn ds-btn-primary py-2 text-xs font-medium flex items-center justify-center gap-1.5"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            {/* Те же слова, что в плашке карты (editActionText). */}
            Заменить день {editingDayId}
          </button>
        )}

        {/* Select a different day to replace */}
        {targetDay !== null && editingDayId === null && (
          <div className="flex items-center gap-2">
            <select
              value={targetDay}
              onChange={e => setChosenDay(Number(e.target.value))}
              aria-label="Какой день заменить"
              // min-w-0: без него ширина длинного названия дня выталкивала
              // «Заменить» за край карточки (на 360 px виднелось «Заме»).
              className="ds-input flex-1 min-w-0 text-xs py-1.5"
            >
              {replaceable.map(d => (
                <option key={d.day} value={d.day}>День {d.day}: {trunc(d.title, 22)}</option>
              ))}
            </select>
            <button
              onClick={() => onReplace(targetDay)}
              className="ds-btn ds-btn-primary px-3 py-1.5 text-xs font-medium flex items-center gap-1 shrink-0"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              Заменить
            </button>
          </div>
        )}

        {!hasPlan && (
          <p className="text-[11px] leading-snug text-[var(--text-secondary)]">
            Сначала соберите план поездки — потом эту точку можно поставить в день плана.
          </p>
        )}

        <div className="flex items-center gap-2">
          {hasPlan && (
            <button onClick={onAddDay}
              className="ds-btn ds-btn-secondary flex-1 py-1.5 text-xs font-medium flex items-center justify-center gap-1">
              <Plus className="w-3.5 h-3.5" />
              Добавить в план
            </button>
          )}
          <a href={`/routes/${route.id}`} target="_blank" rel="noopener noreferrer"
            aria-label="Открыть страницу маршрута"
            className={`ds-btn ds-btn-secondary py-1.5 px-2 text-xs flex items-center justify-center gap-1 ${hasPlan ? '' : 'flex-1'}`}>
            <ExternalLink className="w-3.5 h-3.5" />
            {!hasPlan && 'Открыть маршрут'}
          </a>
        </div>
      </div>
    </div>
  );
}

// Partners mini-modal
function PartnersModal({ activityType, onClose }: {
  activityType: string; onClose: () => void;
}) {
  const [partners, setPartners] = useState<Partner[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch(`/api/planner/partners?activity_type=${encodeURIComponent(activityType)}`)
      .then(r => r.json())
      .then(data => {
        if (data.success) setPartners(data.data as Partner[]);
        else setError(data.error ?? 'Ошибка');
      })
      .catch(() => setError('Нет соединения'))
      .finally(() => setLoading(false));
  }, [activityType]);

  const label = [...ACTIVITIES, ...PLACES].find(a => a.id === activityType)?.label ?? activityType;

  // Окно по общему правилу слоёв (разбор 14.11, экран-14): Escape закрывает
  // только его, фокус внутри, после закрытия — на кнопке, что его открыла.
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalDialog(dialogRef, onClose);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={`Операторы: ${label}`} className="relative bg-[var(--bg-card)] rounded-lg border border-[var(--border)] w-full max-w-md max-h-[80vh] flex flex-col">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)]">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-[var(--text-muted)]">Операторы</p>
            <p className="text-sm font-semibold text-[var(--text-primary)]">{label}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Закрыть" autoFocus
            className="w-7 h-7 flex items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="overflow-y-auto flex-1 p-3 space-y-2">
          {loading && (
            <div className="flex items-center justify-center py-8 gap-2 text-[var(--text-muted)]">
              <Loader className="w-4 h-4 animate-spin" />
              <span className="text-sm">Загружаем операторов...</span>
            </div>
          )}
          {!loading && error && (
            <p className="text-sm text-[var(--danger)] p-3">{error}</p>
          )}
          {!loading && !error && partners.length === 0 && (
            <div className="text-center py-8">
              <Users className="w-8 h-8 text-[var(--text-muted)] mx-auto mb-2" />
              <p className="text-sm text-[var(--text-secondary)]">Операторы появятся скоро</p>
            </div>
          )}
          {!loading && partners.map(p => {
            // Контакты партнёра — массив людей ИЛИ объект каналов; разбор общий
            // со страницей оператора (у «Камчатской рыбалки» с 1106 — объект).
            const phone = extractContacts(p.contacts).find(c => c.phone)?.phone ?? null;
            return (
              <div key={p.id} className="bg-[var(--bg-hover)] border border-[var(--border)] rounded-lg p-3 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-semibold text-[var(--text-primary)]"><OperatorNameLink name={p.name} slug={p.slug} isPublic={p.is_public} /></p>
                  {/* Нет отзывов — нет рейтинга (§0, разбор 14.11, экран-16). */}
                  {Number(p.rating) > 0 && Number(p.review_count) > 0 && (
                    <div className="flex items-center gap-1 shrink-0">
                      <Star className="w-3 h-3 text-[var(--warning)] fill-current" />
                      <span className="text-xs font-medium text-[var(--text-primary)]">{Number(p.rating).toFixed(1)}</span>
                    </div>
                  )}
                </div>
                {p.short_description && (
                  <p className="text-xs text-[var(--text-secondary)] line-clamp-2">{p.short_description}</p>
                )}
                {p.has_matching_tours && (
                  <span className="inline-block text-[10px] font-medium px-1.5 py-0.5 rounded bg-[var(--success)]/15 text-[var(--success)]">
                    Туры для этой активности
                  </span>
                )}
                {phone && (
                  <a
                    href={`tel:${phone}`}
                    className="flex items-center gap-1.5 text-xs text-[var(--ocean)] hover:underline"
                    /* Открытый контакт исполнителя — действие исполнения
                       (стратегия 14.08, шаг словаря lib/funnel/steps). */
                    onClick={() => funnelBeacon('partner_contact', p.id, 'phone')}
                  >
                    <Phone className="w-3 h-3" />{phone}
                  </a>
                )}
              </div>
            );
          })}
        </div>
        <div className="px-4 py-3 border-t border-[var(--border)]">
          <button onClick={onClose} className="w-full ds-btn ds-btn-secondary py-2 text-sm">Закрыть</button>
        </div>
      </div>
    </div>
  );
}

// ─── Mobile Tab Switcher ─────────────────────────────────────────────────────

function MobileTabBar({ active, onChange, editingDay }: {
  active: MobileTab;
  onChange: (tab: MobileTab) => void;
  editingDay: { number: number; title: string; refusal: string | null } | null;
}) {
  return (
    <div className="lg:hidden border-b border-[var(--border)] bg-[var(--bg-primary)]">
      {editingDay && (
        <div className="px-4 py-2 bg-[var(--accent)]/10 border-b border-[var(--accent)]/20 flex items-center gap-2">
          <Pencil className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
          <p className="text-xs text-[var(--accent)] font-medium truncate">
            {editingDayTitle(editingDay.number, editingDay.refusal === null)}: {editingDay.title}
          </p>
        </div>
      )}
      <div className="flex">
        <button
          onClick={() => onChange('plan')}
          className={`flex-1 flex items-center justify-center gap-2 py-3 text-sm font-medium transition-colors ${
            active === 'plan'
              ? 'text-[var(--accent)] border-b-2 border-[var(--accent)]'
              : 'text-[var(--text-muted)]'
          }`}
        >
          <List className="w-4 h-4" />
          План
        </button>
        <button
          onClick={() => onChange('map')}
          className={`flex-1 flex items-center justify-center gap-2 py-3 text-sm font-medium transition-colors ${
            active === 'map'
              ? 'text-[var(--accent)] border-b-2 border-[var(--accent)]'
              : 'text-[var(--text-muted)]'
          }`}
        >
          <MapIcon className="w-4 h-4" />
          Карта
        </button>
      </div>
    </div>
  );
}

// ─── Companion widget (trip helper) ──────────────────────────────────────────

function CompanionWidget({ days, arrival, departure }: {
  days: DayPlan[];
  arrival: string;
  departure: string;
}) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [messages, setMessages] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([]);
  const [loading, setLoading] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  async function sendMessage() {
    const text = message.trim();
    if (!text || loading) return;
    setMessage('');
    setMessages(prev => [...prev, { role: 'user', text }]);
    setLoading(true);

    const daysSummary = days.map((d) =>
      `День ${d.day}: ${d.title} (${d.zone}, ${d.activityType})`
    ).join('\n');

    try {
      const res = await fetch('/api/planner/companion', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          context: `Маршрут: ${arrival || '?'} — ${departure || '?'}, ${days.length} дней.\n${daysSummary}`,
        }),
      });
      const data = await res.json();
      setMessages(prev => [...prev, {
        role: 'assistant',
        text: data.success ? data.reply : (data.error ?? 'Ошибка'),
      }]);
    } catch {
      setMessages(prev => [...prev, { role: 'assistant', text: 'Ошибка соединения' }]);
    } finally {
      setLoading(false);
    }
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="fixed bottom-6 right-6 z-40 w-12 h-12 rounded-full bg-[var(--accent)] text-white shadow-lg flex items-center justify-center hover:scale-105 transition-transform"
        title="Помощник путешественника"
      >
        <MessageCircle className="w-5 h-5" />
      </button>
    );
  }

  return (
    <div className="fixed bottom-6 right-6 z-40 w-80 max-h-[70vh] bg-[var(--bg-card)] border border-[var(--border)] rounded-xl shadow-xl flex flex-col overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)] bg-[var(--bg-hover)]">
        <div className="flex items-center gap-2">
          <MessageCircle className="w-4 h-4 text-[var(--accent)]" />
          <span className="text-sm font-semibold text-[var(--text-primary)]">Помощник</span>
        </div>
        <button onClick={() => setOpen(false)}
          className="w-6 h-6 flex items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2 min-h-[200px] max-h-[400px]">
        {messages.length === 0 && (
          <div className="text-center py-8 space-y-2">
            <MessageCircle className="w-8 h-8 text-[var(--text-muted)]/30 mx-auto" />
            <p className="text-xs text-[var(--text-muted)]">
              Задайте любой вопрос о маршруте, локациях, погоде, экипировке или безопасности
            </p>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[85%] px-3 py-2 rounded-lg text-xs leading-relaxed ${
              m.role === 'user'
                ? 'bg-[var(--accent)] text-white'
                : 'bg-[var(--bg-hover)] text-[var(--text-secondary)] border border-[var(--border)]'
            }`}>
              {m.text}
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex justify-start">
            <div className="px-3 py-2 rounded-lg bg-[var(--bg-hover)] border border-[var(--border)]">
              <Loader className="w-3.5 h-3.5 animate-spin text-[var(--text-muted)]" />
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      <div className="border-t border-[var(--border)] p-2 flex gap-2">
        <input
          type="text"
          value={message}
          onChange={e => setMessage(e.target.value)}
          onKeyDown={e => { if (!isImeKeyEvent(e.nativeEvent) && e.key === 'Enter') sendMessage(); }}
          placeholder="Ваш вопрос..."
          className="flex-1 ds-input text-xs py-2"
        />
        <button
          onClick={sendMessage}
          disabled={loading || !message.trim()}
          className="w-8 h-8 flex items-center justify-center rounded-lg bg-[var(--accent)] text-white disabled:opacity-40 transition-opacity shrink-0"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

const MOOD_PRESETS: Record<string, { activities: string[]; places: string[] }> = {
  extreme:  { activities: ['trekking'],          places: ['volcano'] },
  relax:    { activities: [],                    places: ['hot_spring', 'sea'] },
  family:   { activities: ['bears', 'helicopter'], places: ['geyser'] },
  photo:    { activities: ['bears'],             places: ['volcano', 'geyser'] },
  first:    { activities: ['trekking'],          places: ['hot_spring', 'volcano'] },
};

/**
 * Ключ движка → id плитки на этом экране.
 *
 * Совпадают почти все, поэтому карта только для расхождений: у движка
 * активность зовётся `thermal`, а плитка здесь — `hot_spring`. Без этой
 * строки «хотим термальные» приходило бы ключом, которого нет ни в
 * `PLACES`, ни в `ACTIVITIES`, и молча пропадало.
 */
const ENGINE_KEY_TO_TILE: Record<string, string> = {
  thermal: 'hot_spring',
};

const PLACE_IDS = new Set(PLACES.map((p) => p.id));
const ACTIVITY_IDS = new Set(ACTIVITIES.map((a) => a.id));

/**
 * Интересы из ссылки → две группы плиток этого экрана.
 *
 * ── Зачем (замер 19.09, починка 20.09) ──────────────────────────────────
 *
 * `lib/mcp/handoff-targets.ts` отдаёт туриста внешней модели по адресу
 * `/planner?days=7&interests=вулканы и медведи`, карточка тура — по
 * `/planner?hint=fishing`. Экран читал из URL ТОЛЬКО `mood` и оба набора
 * выбрасывал: человек приходил на пустую форму и заполнял её заново. Два
 * производителя, ноль потребителей — провод в никуда (§10.09).
 *
 * Разбор словарём, а не выдумкой: слово, которого в словаре нет, не
 * подменяется похожим — оно просто не даёт плитки.
 */
function tilesFromLink(interestsText: string | null, hint: string | null): {
  places: string[]; activities: string[];
} {
  const keys = new Set<string>();
  if (interestsText) for (const k of parseInterestWords(interestsText)) keys.add(k);
  // `hint` — уже ключи, а не свободный текст: activity_type тура или id плиток
  // сохранённой поездки через запятую («Собрать заново», H17).
  if (hint) {
    for (const part of hint.split(',')) {
      const key = part.trim().toLowerCase();
      if (key) keys.add(key);
    }
  }

  const places: string[] = [];
  const activities: string[] = [];
  for (const key of keys) {
    const tile = ENGINE_KEY_TO_TILE[key] ?? key;
    if (PLACE_IDS.has(tile)) places.push(tile);
    else if (ACTIVITY_IDS.has(tile)) activities.push(tile);
    // Ключ, которому нет плитки, молча пропадает — и это правильно: рисовать
    // выбор, которого на экране нет, значило бы обещать несуществующий фильтр.
  }
  return { places, activities };
}

/** Дата через N дней от сегодня, YYYY-MM-DD. */
function isoInDays(offset: number): string {
  return new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
}

export function PlannerClient({ initialUserId }: { initialUserId?: string | null }) {
  const searchParams = useSearchParams();
  const router = useRouter();

  // Interest + date
  //
  // Приход по ссылке: `mood` — плитка намерения с главной; `interests` и
  // `hint` — то, что турист уже назвал в чате или на карточке тура. Второе
  // приоритетнее первого: это его собственные слова, а не выбранный за него
  // пресет настроения.
  const fromLink = useMemo(
    () => tilesFromLink(searchParams.get('interests'), searchParams.get('hint')),
    [searchParams],
  );

  const [places, setPlaces]         = useState<string[]>(() => {
    if (fromLink.places.length > 0) return fromLink.places;
    const mood = searchParams.get('mood');
    return mood && MOOD_PRESETS[mood] ? MOOD_PRESETS[mood].places : [];
  });
  const [activities, setActivities] = useState<string[]>(() => {
    if (fromLink.activities.length > 0) return fromLink.activities;
    const mood = searchParams.get('mood');
    return mood && MOOD_PRESETS[mood] ? MOOD_PRESETS[mood].activities : [];
  });

  // `days` из ссылки заполняет ОБА поля дат и остаётся видимым: турист
  // называл длительность, а не даты, поэтому старт берётся «через месяц» —
  // тот же, на который считает Кузьмич. Поля обычные, правятся руками;
  // подставить длительность молча, не показав дат, значило бы решить за
  // человека и не сказать об этом.
  const linkDays = useMemo(() => {
    const raw = searchParams.get('days');
    const n = raw && /^\d{1,2}$/.test(raw) ? Number(raw) : 0;
    return n >= 3 && n <= 21 ? n : 0;
  }, [searchParams]);

  // `from` — дата старта, на которую посчитан план в ответе Кузьмича/MCP;
  // прошедшая или битая не принимается. Отъезд — `days` КАЛЕНДАРНЫХ дней
  // включительно, как считает движок (с 27.09): прежнее «+ days» давало
  // восьмидневный план из «7 дней» (проверка MCP 29.09).
  const linkFrom = useMemo(() => {
    const raw = searchParams.get('from');
    return raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) && !Number.isNaN(Date.parse(raw)) && raw >= isoInDays(0) ? raw : null;
  }, [searchParams]);

  const [arrival, setArrival]       = useState(() => (linkDays > 0 ? (linkFrom ?? isoInDays(30)) : ''));
  const [departure, setDeparture]   = useState(() => {
    if (linkDays <= 0) return '';
    const start = linkFrom ? Date.parse(`${linkFrom}T00:00:00Z`) : Date.parse(`${isoInDays(30)}T00:00:00Z`);
    return new Date(start + (linkDays - 1) * 86400000).toISOString().slice(0, 10);
  });
  const [flightArrival, setFlightArrival]     = useState('');
  const [flightDeparture, setFlightDeparture] = useState('');
  const [flightArrivalTime, setFlightArrivalTime]       = useState('');
  const [flightDepartureTime, setFlightDepartureTime]   = useState('');
  // «Что ещё нужно» (шаг 3, решение владельца 26.09). Трансфер — тот же
  // флаг, что уходит в сохранённую поездку и заявку: один переключатель на
  // одно желание, а не два расходящихся.
  const [needsAirportTransfer, setNeedsAirportTransfer] = useState(false);
  const [needsLodging, setNeedsLodging] = useState(false);
  const [needsCar, setNeedsCar] = useState(false);

  // Group profile
  // Состав из ссылки «Собрать заново» (H17): взрослых 1–MAX_ADULTS, как в
  // списке шага «Кто едет», в чате и в сохранённой поездке (разбор 14.11,
  // Кузьмич-9); битое значение не принимается — остаётся обычное «двое».
  const [adults, setAdults] = useState(() => adultsFromParam(searchParams.get('adults')) ?? 2);
  // Возраст ребёнка не подставляется: пока он не выбран — null, и плана нет
  // (независимая проверка 07.11, Б4). До этого новый ребёнок молча получал
  // 10 лет, и с четырёхлетним, не поправившим цифру, план давал треккинг,
  // сплав и медведей. MCP и чат на неразобранный возраст тоже отказывают.
  // Из ссылки «Собрать заново» (H17) возрасты приходят через запятую: 0–17,
  // не больше четырёх — как в списке шага. Иное отбрасывается целиком, и детей
  // в форме нет, как без ссылки: частично принятый состав хуже пустого.
  const [childAges, setChildAges] = useState<Array<number | null>>(() => {
    const raw = searchParams.get('children') ?? '';
    if (!/^\d{1,2}(,\d{1,2}){0,3}$/.test(raw)) return [];
    const ages = raw.split(',').map(Number);
    return ages.every((a) => a <= 17) ? ages : [];
  });
  const knownChildAges = useMemo(() => childAges.filter((a): a is number => a !== null), [childAges]);
  const childAgeMissing = knownChildAges.length < childAges.length;
  const [fitnessLevel, setFitnessLevel] = useState<FitnessLevel>('moderate');
  const [budgetTier, setBudgetTier] = useState<BudgetTier>('comfort');
  const [seasickness, setSeasickness] = useState(false);
  // Здоровье — только в /api/planner/recommend (наш движок). Не в чат, не в
  // заявку, не в сохранённый маршрут, не в модель — сторож planner-health-stays-local.
  const [healthNotes, setHealthNotes] = useState('');
  const [mobilityLevel, setMobilityLevel] = useState<'full' | 'limited' | 'wheelchair'>('full');
  const [travelStyle, setTravelStyle] = useState<TravelStyle>('mixed');
  /**
   * Прилетает человек или живёт в крае (владелец 27.09: «есть же туристы,
   * живущие на Камчатке, им не нужна привязка к рейсу»). Спрашивается явно —
   * догадка по часовому поясу отняла бы у местного два дня молча.
   */
  const [tripOrigin, setTripOrigin] = useState<TripOrigin>('visitor');
  const isLocal = tripOrigin === 'local';
  const [restDays, setRestDays] = useState(0);
  // Пока человек не трогал счётчик, дни отдыха считаются от дат (suggestRestDays).
  const [restManual, setRestManual] = useState(false);
  // Планер 2.0, этап 1 (слово владельца «го», 18.12): спокойный темп —
  // по слову человека («спокойно») или когда он сам поставил дни отдыха.
  // Иначе пустые дни заполняются местами из базы.
  const [relaxedPace, setRelaxedPace] = useState(false);

  // Черновик анкеты на этом устройстве (#3347; слово владельца 15.11: «Да, без
  // заметок о здоровье»): возвращается при открытии, если ссылка сама ничего
  // не назвала, и записывается при каждой правке. Заметок о здоровье и
  // контактов в черновике нет по построению (lib/planner/form-draft).
  const [draftReady, setDraftReady] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);
  const applyDraft = useCallback((d: PlannerFormDraft) => {
    setPlaces(d.places); setActivities(d.activities);
    setArrival(d.arrival); setDeparture(d.departure);
    setFlightArrival(d.flightArrival); setFlightDeparture(d.flightDeparture);
    setFlightArrivalTime(d.flightArrivalTime); setFlightDepartureTime(d.flightDepartureTime);
    setNeedsAirportTransfer(d.needsAirportTransfer); setNeedsLodging(d.needsLodging); setNeedsCar(d.needsCar);
    setAdults(d.adults); setChildAges(d.childAges);
    setFitnessLevel(d.fitnessLevel); setBudgetTier(d.budgetTier); setSeasickness(d.seasickness);
    setMobilityLevel(d.mobilityLevel); setTravelStyle(d.travelStyle); setTripOrigin(d.tripOrigin);
    setRestDays(d.restDays); setRestManual(d.restManual);
  }, []);
  // Черновик принадлежит вошедшему (initialUserId): чужой на общем устройстве
  // не возвращается, а без известного вошедшего не пишется и не читается.
  useEffect(() => {
    if (initialUserId && !linkCarriesForm(searchParams)) {
      let raw: string | null = null;
      try { raw = localStorage.getItem(FORM_DRAFT_KEY); } catch (err) { logSwallowedFailure('planner-form-draft', 'чтение черновика анкеты', err); }
      const d = parseFormDraft(raw, kamchatkaToday(), initialUserId);
      if (d) { applyDraft(d); setDraftRestored(true); }
    }
    setDraftReady(true);
    // Только при открытии: дальше анкету ведёт человек.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // После «Выйти» — в этой вкладке или в другой — открытый планер черновик не
  // пишет: проп initialUserId остаётся от старого входа до перезагрузки.
  const signOutGenAtOpen = useRef(draftSignOutGeneration());
  const [draftStopped, setDraftStopped] = useState(false);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === DRAFT_SIGNOUT_KEY) setDraftStopped(true);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  useEffect(() => {
    if (!draftReady || !initialUserId || draftStopped) return;
    if (draftSignOutGeneration() !== signOutGenAtOpen.current) return;
    try {
      localStorage.setItem(FORM_DRAFT_KEY, serializeFormDraft({
        places, activities, arrival, departure, flightArrival, flightDeparture, flightArrivalTime, flightDepartureTime,
        needsAirportTransfer, needsLodging, needsCar, adults, childAges, fitnessLevel, budgetTier, seasickness,
        mobilityLevel, travelStyle, tripOrigin, restDays, restManual,
      }, initialUserId));
    } catch (err) { logSwallowedFailure('planner-form-draft', 'запись черновика анкеты', err); }
  }, [draftReady, initialUserId, draftStopped, places, activities, arrival, departure, flightArrival, flightDeparture, flightArrivalTime, flightDepartureTime,
    needsAirportTransfer, needsLodging, needsCar, adults, childAges, fitnessLevel, budgetTier, seasickness,
    mobilityLevel, travelStyle, tripOrigin, restDays, restManual]);
  const startOver = useCallback(() => {
    try { localStorage.removeItem(FORM_DRAFT_KEY); } catch (err) { logSwallowedFailure('planner-form-draft', 'стирание черновика анкеты', err); }
    applyDraft(EMPTY_FORM_DRAFT);
    setHealthNotes('');
    setDraftRestored(false);
  }, [applyDraft]);

  // Анкета по шагам
  const [step, setStep] = useState<PlannerStep>(1);
  const [formOpen, setFormOpen] = useState(true);
  const [stepError, setStepError] = useState('');
  const [chatNote, setChatNote] = useState('');
  const stepBarRef = useRef<HTMLDivElement>(null);
  const planScrollRef = useRef<HTMLDivElement>(null);

  // Trip persistence
  const [tripId, setTripId]         = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [shareUrl, setShareUrl]     = useState<string | null>(null);
  const [shareStatus, setShareStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  /** `failed` — буфер обмена отказал (нет разрешения, не https): ссылка видна, её выделяют руками. */
  const [shareCopied, setShareCopied] = useState<false | true | 'failed'>(false);
  const [voteStatus, setVoteStatus]   = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [voteUrl, setVoteUrl]         = useState<string | null>(null);
  const [voteDeadline, setVoteDeadline] = useState<string>('');
  const [voteCopied, setVoteCopied]   = useState<boolean | 'failed'>(false);
  const [voteError, setVoteError]     = useState<string | null>(null);
  const [offlineSaved, setOfflineSaved] = useState(false);
  const [offlineSnapshot, setOfflineSnapshot] = useState<OfflinePlanSnapshot | null>(null);
  const [realismSwappingDay, setRealismSwappingDay] = useState<number | null>(null);
  // «Отправь группе свой план» (стратегия 14.08): ссылка залогиненного несёт
  // его реферальную метку. Код спрашивается заранее — к нажатию ссылка готова.
  const myReferralCode = useMyReferralCode(!!initialUserId);

  // Plan
  const [recommendation, setRecommendation] = useState<Recommendation | null>(null);
  // Сколько секунд идёт сборка — для честной строки ожидания (22.11).
  const [waitSec, setWaitSec] = useState(0);
  // Кадры туров плана с подписью автора — для карточек дней и PDF (22.11).
  const [dayPhotos, setDayPhotos] = useState<Record<string, PrintPhoto>>({});
  /**
   * Состав и уровень, на которые собран план (#2304). Смета считается по ним,
   * а не по форме: поменял человек форму и не пересобрал — план прежний, и
   * смета прежнего состава.
   */
  const [planProfile, setPlanProfile] = useState<EstimateProfile | null>(null);
  /** На что собран план (lib/planner/plan-stale): анкету поправили — план устарел. */
  const [builtFor, setBuiltFor] = useState<PlanSnapshot | null>(null);
  const [days, setDays]   = useState<DayPlan[]>([]);
  const [loading, setLoading] = useState(false);
  // Просится с началом сборки — к готовому плану перетаскивание уже здесь.
  const dayKit = useDayDragKit(loading || offlineSnapshot !== null, days.length > 0);
  const [error, setError]   = useState('');
  // Отказ правки дня (plan-ops): показывается под списком дней — баннер
  // error живёт в панели шагов анкеты, на экране плана его не видно.
  const [editNote, setEditNote] = useState<string | null>(null);

  // Level 2
  const [transportByDay, setTransportByDay] = useState<Record<number, TransportType>>({});
  const [partnersModal, setPartnersModal]   = useState<{ activityType: string } | null>(null);
  // Запрос мест у оператора (29.09): тур дня и дата дня, если прилёт известен.
  const [seatModal, setSeatModal] = useState<{ tour: TourPreview; date: string } | null>(null);

  // Фоновые маршруты карты — три исхода (lib/planner/bg-routes): null — ещё
  // не загружали. Пока идёт перезагрузка, на карте остаются прежние точки.
  const [bgResult, setBgResult] = useState<BgRoutesResult | null>(null);
  // На какие интересы получен ответ: по умолчанию (интересы не выбраны) карта
  // называет показанные маршруты подписями плиток, а не «по вашим интересам».
  const [bgAsked, setBgAsked] = useState<{ types: readonly string[]; byDefault: boolean }>({ types: [], byDefault: false });
  const [bgLoading, setBgLoading] = useState(false);
  const [bgRetry, setBgRetry] = useState(0);
  const bgRoutes = useMemo<RoutePoint[]>(() => (bgResult?.state === 'ok' ? bgResult.routes : []), [bgResult]);

  // Selected route on map (clicked suggestion)
  const [selectedRoute, setSelectedRoute] = useState<RoutePoint | null>(null);

  // Edit mode: which day is being edited (null = overview)
  const [editingDayId, setEditingDayId] = useState<number | null>(null);

  // Mobile tab
  const [mobileTab, setMobileTab] = useState<MobileTab>('plan');

  // Lead form
  const [showContact, setShowContact] = useState(false);
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactComment, setContactComment] = useState('');
  const [pdConsent, setPdConsent] = useState(false);
  const [contactError, setContactError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  // Подтверждение контакта (1551): до него заявка только у менеджера Ведара.
  const [leadVerify, setLeadVerify] = useState<LeadVerifyLinks | null>(null);

  // Refs for scrolling to day card
  const dayRefs = useRef<Map<number, HTMLElement>>(new Map());
  /** Колонка плашек поверх карты — подгонка вида оставляет её низ над точками. */
  const mapOverlayRef = useRef<HTMLDivElement>(null);
  // Низ той же колонки — верхняя граница карточки точки (шестой круг, 22.10):
  // на телефоне 360×640 карточка, прижатая к низу, закрывала плашку «Не
  // загрузились … «Повторить»» при замене дня. Колонка растёт с текстом и
  // шрифтом — меряется ResizeObserver'ом (hooks/useInsetBelow), не числом.
  const [setOverlayInsetEl, overlayBottom] = useInsetBelow(8);
  const overlayColumnRef = useCallback((el: HTMLDivElement | null) => {
    mapOverlayRef.current = el;
    setOverlayInsetEl(el);
  }, [setOverlayInsetEl]);

  // TripBuilder v2: AI chat fill
  const [chatInput, setChatInput]   = useState('');
  const [chatLoading, setChatLoading] = useState(false);

  // Тур дня в карточке — свой у каждого дня: вид, зона и дата (#3338).
  const [toursPerDay, setToursPerDay] = useState<Record<string, TourPreview>>({});
  const loadedDayToursRef = useRef<Set<string>>(new Set());

  // TripBuilder v2: AI route validation after DnD
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const validationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Таймеры «вернуть подпись кнопки» (сохранено, ссылка, скопировано) снимаются,
  // когда экран закрывается: иначе они срабатывают после размонтирования, а в
  // тестах — уже без window (ci на #4045, planner-calendar-days-ui).
  const statusTimersRef = useRef(new Set<ReturnType<typeof setTimeout>>());
  const resetLater = useCallback((reset: () => void, ms: number) => {
    const timer = setTimeout(() => { statusTimersRef.current.delete(timer); reset(); }, ms);
    statusTimersRef.current.add(timer);
  }, []);
  useEffect(() => {
    const timers = statusTimersRef.current;
    return () => { for (const timer of timers) clearTimeout(timer); timers.clear(); };
  }, []);
  /** Номер последнего запроса проверки: ответ прежнего не затирает новый. */
  const validationSeqRef = useRef(0);
  // Последний порядок дней, который видел onReorder: перетаскивание кончается
  // отпусканием, и состояние React к нему может ещё не обновиться.
  const daysRef = useRef<DayPlan[]>(days);
  useEffect(() => { daysRef.current = days; }, [days]);
  /** Номер последней перестановки: ответ о цене прежней не ложится на новую. */
  const tourRereadSeqRef = useRef(0);
  /** Номер последней сборки плана: ответ прежней не ложится на новую. */
  const recommendSeqRef = useRef(0);

  // Day confirmation
  const [confirmedDays, setConfirmedDays] = useState<Set<number>>(new Set());

  const allInterests = [...new Set([...places, ...activities])];
  // Анкета и план расходятся — сказано и заявка не уходит (разбор 14.11, экран-1).
  const staleReasons = builtFor && recommendation
    ? planStaleReasons(builtFor, { arrival, departure, adults, children: knownChildAges, tripOrigin, interests: allInterests, budgetTier })
    : [];

  // «Что ещё нужно» — настоящие варианты к ТЕКУЩЕМУ плану. Отдельный запрос
  // после плана, а не поле recommend: дни на экране переставляют и удаляют,
  // и жильё обязано считаться по тем ночам, что видит человек. Номер дня —
  // позиция в плане (после перестановки `day` у карточки прежний).
  const extrasBody = useMemo(() => {
    if (!recommendation || !(needsLodging || needsAirportTransfer || needsCar)) return null;
    return JSON.stringify({
      needs: { lodging: needsLodging, transfer: needsAirportTransfer, car: needsCar },
      arrivalDate: arrival || undefined,
      departureDate: departure || undefined,
      // Состав и «откуда едут» — плана, а не формы: цена стоянки на группу
      // обязана совпасть со сметой (#2304, шаг 3).
      adults: planProfile?.adults ?? adults,
      children: planProfile?.children ?? knownChildAges,
      tripOrigin: planProfile?.tripOrigin ?? tripOrigin,
      // «Эконом» — жильё сначала дешевле на группу (#3394 п.1); уровень — плана.
      budgetTier: planProfile?.budgetTier ?? budgetTier,
      // Флаг — про ночь ПОСЛЕ дня: последний день тура её не покрывает (Б32).
      days: days.map((d, i) => ({
        day: d.day, type: d.type, zone: d.zone,
        lodgingIncluded: nightLodgingIncluded(d, days[i + 1]),
      })),
    });
  }, [recommendation, needsLodging, needsAirportTransfer, needsCar, arrival, departure, adults, knownChildAges, tripOrigin, budgetTier, planProfile, days]);
  // Ответ привязан к телу запроса: пока ответа на ТЕКУЩЕЕ тело нет — «ищем»,
  // без синхронного setState в эффекте.
  const [extrasResult, setExtrasResult] = useState<{ key: string; load: ExtrasLoad } | null>(null);
  const extras: ExtrasLoad | null = extrasBody === null
    ? null
    : extrasResult?.key === extrasBody ? extrasResult.load : { status: 'loading' };
  useEffect(() => {
    if (!extrasBody) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      fetch('/api/planner/trip-extras', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: extrasBody,
      })
        .then(async (res) => {
          const j = await res.json() as { success?: boolean; data?: TripExtrasData };
          if (cancelled) return;
          // Отказ сервера — «не смогли проверить», а не «вариантов нет».
          setExtrasResult({
            key: extrasBody,
            load: res.ok && j.success && j.data ? { status: 'ready', data: j.data } : { status: 'error' },
          });
        })
        .catch(() => { if (!cancelled) setExtrasResult({ key: extrasBody, load: { status: 'error' } }); });
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [extrasBody]);
  // Выбранное жильё (#2304, шаг 3): храним только ключи, пункты
  // плана — из ТЕКУЩЕГО ответа (lib/planner/plan-choices). Объект, которого
  // в новом ответе нет, из сметы выходит сам: цена прежних ночей — не его.
  const [choiceSel, setChoiceSel] = useState<ChoiceSelection>(EMPTY_SELECTION);
  const planChoices = useMemo(
    () => resolveChoices(extras?.status === 'ready' ? extras.data : null, choiceSel),
    [extras, choiceSel],
  );
  // Смета текущего плана — из дней, какими они стали после правок (#2304).
  // До 09.10 «Оценка стоимости» приходила с сервера один раз и после
  // перестановки, удаления или добавления дней показывала цену прежнего плана.
  // Машина напрокат (аудит 07.11, E7): за рулём трансфер аэропорта не нужен,
  // если его не отметили отдельно, — смета и заявка считают одинаково.
  useEffect(() => {
    if (!loading) return;
    const t0 = Date.now();
    const id = setInterval(() => setWaitSec(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, [loading]);

  // Кадры туров с подписью автора: один раз на набор туров плана; не пришли —
  // карточки без снимков (как и PDF).
  const photoTourKey = useMemo(
    () => [...new Set(days.filter((d) => d.type === 'activity' && d.realTour).map((d) => d.realTour!.tourId))].join(','),
    [days],
  );
  useEffect(() => {
    if (!photoTourKey) return;
    let alive = true;
    void loadPrintPhotos(photoTourKey.split(',')).then((p) => { if (alive) setDayPhotos(p); })
      .catch((err) => { logSwallowedFailure('planner-photos', 'загрузка кадров туров плана', err); });
    return () => { alive = false; };
  }, [photoTourKey]);

  const estimate = useMemo(
    () => (planProfile && days.length > 0
      ? estimateGroup(days, { ...planProfile, arrivalDate: arrival || null, needs: { car: needsCar, transfer: needsAirportTransfer } }, planChoices)
      : null),
    [days, planProfile, arrival, planChoices, needsCar, needsAirportTransfer],
  );
  const tripDays = useMemo(() => calcDays(arrival, departure), [arrival, departure]);

  // Что уйдёт в заявке (проверка сценариев 07.11): тело и сводка над
  // контактами — из одного объекта, поэтому человек видит ровно отправляемое.
  // Состав и пожелания — всегда, не только с планом; заметки о здоровье нет.
  const leadSource = useMemo(() => plannerLeadSource({
    interests: [...new Set([...places, ...activities])],
    arrival, departure, flightArrival, flightDeparture, flightArrivalTime, flightDepartureTime,
    tripDays: tripDays ?? null,
    transportByDay,
    adults, childAges, seasickness,
    plan: planProfile && days.length > 0
      ? planForLead(days, { ...planProfile, arrivalDate: arrival || null }, planChoices,
        { lodging: needsLodging, transfer: needsAirportTransfer, car: needsCar })
      : null,
  }), [places, activities, arrival, departure, flightArrival, flightDeparture, flightArrivalTime, flightDepartureTime,
    tripDays, transportByDay, adults, childAges, seasickness, planProfile, days, planChoices,
    needsLodging, needsAirportTransfer, needsCar]);
  const requestLines = useMemo(() => tripRequestLines(tripFactsOf(leadSource)), [leadSource]);

  // planner_started — первое осмысленное действие в анкете, один раз за сессию
  // компонента (стратегия 14.08). Приход с плиткой намерения (?mood=...) — тоже
  // старт: плитки на главной и есть быстрый старт формы. Просто открыть пустую
  // страницу — ещё не старт: это уже пишет page_views.
  const plannerStartedRef = useRef(false);
  useEffect(() => {
    if (plannerStartedRef.current) return;
    if (places.length === 0 && activities.length === 0 && !arrival && !departure) return;
    plannerStartedRef.current = true;
    funnelBeacon('planner_started');
  }, [places, activities, arrival, departure]);

  // Нижняя панель шагов публикует свою высоту (--page-action-bar-h):
  // плавающие элементы страницы учитывают её, а не ложатся на «Дальше».
  const stepBarShown = formOpen || !recommendation;
  useEffect(() => {
    const el = stepBarRef.current;
    const root = document.documentElement;
    if (!el) { root.style.removeProperty(PAGE_ACTION_BAR_VAR); return; }
    const publish = () => root.style.setProperty(PAGE_ACTION_BAR_VAR, `${el.offsetHeight}px`);
    publish();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(publish) : null;
    ro?.observe(el);
    window.addEventListener('resize', publish);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', publish);
      root.style.removeProperty(PAGE_ACTION_BAR_VAR);
    };
  }, [stepBarShown, mobileTab]);

  // Новый шаг и переход к результату начинаются сверху, а не с середины
  // прежнего экрана.
  useEffect(() => {
    if (planScrollRef.current) planScrollRef.current.scrollTop = 0;
  }, [step, formOpen]);

  // Editing day info for banner
  const editingDayInfo = useMemo(() => {
    if (editingDayId === null) return null;
    const idx = days.findIndex(d => d.day === editingDayId);
    if (idx < 0) return null;
    // Зона — показанная человеку (записанная у маршрута), а не угаданная для
    // логистики: по ней карта красит «ту же зону» (lib/planner/map-markers).
    return {
      idx, number: days[idx].day, title: days[idx].title, zone: shownZone(days[idx]),
      refusal: replaceRefusal(days, days[idx]),
      refusalShort: replaceRefusalShort(days, days[idx]),
    };
  }, [editingDayId, days]);

  // Transport helpers
  const getTransport = useCallback((day: DayPlan): TransportType =>
    transportByDay[day.day] ?? day.defaultTransport, [transportByDay]);
  const setTransport = useCallback((dayNum: number, t: TransportType) =>
    setTransportByDay(prev => ({ ...prev, [dayNum]: t })), []);

  // Тур дня — с выездом в ЭТОТ день (#3338). Прогон 13.11: на 21.11 карточка
  // звала на Горелый с сезоном 15.07–15.10 — тур брался один на вид занятия,
  // без даты. Теперь запрос несёт дату дня, и подходящего нет — ссылки нет.
  useEffect(() => {
    // День с туром плана ссылку не ищет: его тур — тот, что стоит в плане
    // (разбор планера 14.11, lib/planner/day-tour-chip).
    const wanted = days
      .filter((d) => d.type === 'activity' && !d.realTour)
      .map((d) => ({ key: dayTourKey(d, arrival), day: d }))
      .filter(({ key }) => !loadedDayToursRef.current.has(key));
    if (wanted.length === 0) return;
    wanted.forEach(({ key }) => loadedDayToursRef.current.add(key));
    void Promise.all(wanted.map(async ({ key, day }) => {
      try {
        const params = new URLSearchParams({ activity_type: day.activityType, limit: '1' });
        if (day.zone) params.set('zone', day.zone);
        const date = dayDateFrom(arrival, day);
        if (date) params.set('date', date);
        const res = await fetch(`/api/planner/tours-for-day?${params.toString()}`);
        const data: { success: boolean; tours?: TourPreview[]; error?: string } = await res.json();
        if (!data.success) {
          // Отказ — не «тура нет» (разбор 14.11, экран-15): ключ снят, и
          // следующая правка плана спросит снова.
          loadedDayToursRef.current.delete(key);
          console.error('[planner] тур дня не загрузился', data.error ?? `HTTP ${res.status}`);
          return;
        }
        if (data.tours && data.tours.length > 0) {
          const first = data.tours[0]!;
          setToursPerDay(prev => ({ ...prev, [key]: first }));
        }
      } catch (err) {
        // Ссылка на тур необязательна: без неё день остаётся, отказ — в консоль,
        // ключ снят — следующая правка плана спросит снова.
        loadedDayToursRef.current.delete(key);
        console.error('[planner] тур дня не загрузился', err instanceof Error ? err.message : String(err));
      }
    }));
  }, [days, arrival]);

  // Toggle edit mode on a day
  const toggleEditDay = useCallback((dayId: number) => {
    setEditingDayId(prev => prev === dayId ? null : dayId);
    setSelectedRoute(null);
  }, []);

  // Ключ повтора сохранения — один на сессию плана (newSaveKey, H12).
  const saveKeyRef = useRef<string | null>(null);

  // Save / update trip in DB (requires auth). Возвращает id поездки — его
  // ждёт «Поделиться»: ссылка — на то, что сейчас на экране (H10).
  const saveTrip = useCallback(async (): Promise<string | null> => {
    if (!initialUserId) {
      router.push(plannerLoginHref());
      return null;
    }
    if (days.length === 0) return null;

    setSaveStatus('saving');
    try {
      const payload = {
        title: recommendation ? `Маршрут ${arrival || 'Камчатка'}` : 'Мой маршрут',
        arrivalDate: arrival || null,
        departureDate: departure || null,
        places,
        activities,
        days,
        transportByDay,
        flightArrival: flightArrival || null,
        flightDeparture: flightDeparture || null,
        flightArrivalTime: flightArrivalTime || null,
        flightDepartureTime: flightDepartureTime || null,
        needsAirportTransfer,
        // Что ещё человек отметил и о чём план предупреждал (аудит 07.11,
        // H6, H7): до этого в поездку уходил только трансфер, а предупреждения
        // и предупреждения дней срезались.
        needsLodging,
        needsCar,
        warnings: recommendation?.warnings ?? null,
        // Состав и уровень, на которые собран план (#2304, шаг 2): без них
        // страница поездки не посчитает смету, а заявка уйдёт без состава.
        ...(planProfile ? {
          party: {
            adults: planProfile.adults, children: planProfile.children,
            budgetTier: planProfile.budgetTier, tripOrigin: planProfile.tripOrigin,
          },
        } : {}),
        // Выбранные жильё и трансфер (#2304, шаг 3б) — снимок на день
        // сохранения; пустые списки снимают прежний выбор.
        choices: planChoices,
      };

      let res: Response;
      if (tripId) {
        res = await fetch(`/api/trips/${tripId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      } else {
        saveKeyRef.current ??= newSaveKey();
        res = await fetch('/api/trips', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(saveKeyRef.current ? { ...payload, saveKey: saveKeyRef.current } : payload),
        });
      }

      const data: { success: boolean; data?: { id: string } } = await res.json();
      if (!data.success) throw new Error('save failed');

      const savedId = data.data?.id ?? tripId;
      if (!tripId && data.data?.id) setTripId(data.data.id);
      setSaveStatus('saved');
      // Сохранённый план — первое действие исполнения «активированной поездки».
      funnelBeacon('plan_saved', savedId ?? undefined);
      resetLater(() => setSaveStatus('idle'), 3000);
      return savedId ?? null;
    } catch {
      setSaveStatus('error');
      resetLater(() => setSaveStatus('idle'), 3000);
      return null;
    }
  }, [router, initialUserId, days, arrival, departure, places, activities, transportByDay, flightArrival, flightDeparture, flightArrivalTime, flightDepartureTime, needsAirportTransfer, needsLodging, needsCar, recommendation, tripId, planProfile, planChoices, resetLater]);

  // План хранится в личном кабинете (слово владельца 14.11: «6 хранить в
  // лк»): собранный план сохраняется сам, сразу после сборки. Правки дней
  // сохраняет кнопка «Обновить маршрут» — тихая запись на каждое
  // перетаскивание переписала бы поездку незаметно для человека.
  const autosavedFor = useRef<unknown>(null);
  useEffect(() => {
    if (!initialUserId || !recommendation || days.length === 0) return;
    if (autosavedFor.current === recommendation) return;
    autosavedFor.current = recommendation;
    void saveTrip();
  }, [initialUserId, recommendation, days.length, saveTrip]);

  // Подпись к ссылке плана — одна для Telegram и MAX.
  const planShareText = `${(recommendation as { title?: string } | null)?.title ?? 'Маршрут'} — ${days.length} ${pluralDaysRu(days.length)} по Камчатке`;

  // «Поделиться» сначала сохраняет (аудит 07.11, H10): ссылка — на план,
  // который сейчас на экране, а не на последнюю сохранённую версию. До этого
  // без сохранённой поездки первое нажатие только сохраняло, и ссылки не было.
  const shareTrip = useCallback(async () => {
    if (!initialUserId) { router.push(plannerLoginHref()); return; }
    setShareStatus('loading');
    const savedId = await saveTrip();
    if (!savedId) {
      setShareStatus('error');
      resetLater(() => setShareStatus('idle'), 3000);
      return;
    }
    try {
      const res = await fetch(`/api/trips/${savedId}/share`, { method: 'POST' });
      const data: { success: boolean; shareUrl?: string } = await res.json();
      if (!data.success || !data.shareUrl) throw new Error('share failed');
      setShareUrl(data.shareUrl);
      setShareStatus('done');
    } catch {
      setShareStatus('error');
      resetLater(() => setShareStatus('idle'), 3000);
    }
  }, [router, initialUserId, saveTrip, resetLater]);

  // Отказ буфера обмена — не молчание (разбор 14.11, экран-15): человек
  // нажимал «Копировать», ничего не происходило, а в консоли висело
  // необработанное отклонение.
  const handleShareCopy = useCallback(async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setShareCopied(true);
    } catch (err) {
      console.error('[planner] ссылка не скопировалась:', err instanceof Error ? err.message : String(err));
      setShareCopied('failed');
    }
    resetLater(() => setShareCopied(false), 4000);
  }, [shareUrl, resetLater]);

  // Карта: фоновые точки цветом своей зоны, дни плана — кружками с номером,
  // линия между зонами — построение. Правило — lib/planner/map-markers.
  // Дни с туром без своей точки — в место тура по каталогу (map-tour-points).
  const mapDays = usePlannerMapDays(days);
  // Карточки мест/маршрутов у дней (day-place-cards) — в списке и в полосе карты.
  const dayCards = usePlannerDayCards(days);
  const mapMarkers = useMemo(
    () => buildPlannerMarkers({
      routes: bgRoutes, days: mapDays, editingDayId,
      editingReplaceable: editingDayInfo?.refusal === null,
    }),
    [mapDays, bgRoutes, editingDayId, editingDayInfo],
  );
  // Открыли день — карта едет к его пину; закрыли — показывает весь план.
  const mapFocus = useMemo(() => {
    const points = planFocusPoints(mapDays, editingDayId);
    if (points.length === 0) return null;
    return { key: editingDayId !== null ? `day_${editingDayId}` : `plan_${points.flat().join(',')}`, points };
  }, [mapDays, editingDayId]);
  const stripDays = useMemo(
    () => mapDays.map(d => ({ ...d, dateLabel: arrival ? dayDateShort(dayDateFrom(arrival, d)) : '', place: dayCards[d.day] ?? null })),
    [mapDays, arrival, dayCards],
  );
  // Полоса дней: день открывается/закрывается, карта едет к пину (mapFocus).
  const pickDayFromStrip = useCallback((key: number) => {
    setSelectedRoute(null);
    setEditingDayId(prev => (prev === key ? null : key));
    if (typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches) {
      dayRefs.current.get(key)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, []);
  const openDayFromStrip = useCallback((key: number) => {
    setEditingDayId(key);
    setMobileTab('plan');
    requestAnimationFrame(() => dayRefs.current.get(key)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }, []);
  const mapLegend = useMemo(() => plannerLegend(bgRoutes), [bgRoutes]);
  // Что карта искала — подписями плиток (lib/planner/bg-routes): плитка
  // места — маршруты через место этого вида, занятие — маршруты этого вида.
  // Интерес без маршрутов назван словами; отказ — не «нет» (он в partial).
  const mapSearch = useMemo<PlannerMapSearch>(() => {
    const { types, byDefault } = bgAsked;
    if (bgResult === null || bgResult.state === 'failed') return { byDefault, shown: [], empty: [] };
    const empty = bgResult.emptyTypes;
    const failed = bgResult.state === 'ok' ? bgResult.failedTypes : [];
    return {
      byDefault,
      shown: [...new Set(types)].filter(t => !empty.includes(t) && !failed.includes(t)).map(tileLabel),
      // «Нет» — только то, на что каталог ответил пусто (bg-routes: отказ и
      // пустота не пересекаются); не ответил — подпись идёт в плашку «Не
      // загрузились», а не в «На карте нет маршрутов».
      empty: empty.map(tileLabel),
      failed: failed.map(tileLabel),
      truncated: bgResult.state === 'ok'
        ? bgResult.truncated.map(t => ({ label: tileLabel(t.type), shown: t.shown, total: t.total }))
        : [],
    };
  }, [bgResult, bgAsked]);
  // Перезагрузка после отказа или пустоты — снова «загружаем», а не прежний
  // отказ; после успеха прежние точки остаются, пока не придут новые.
  const mapStatus: PlannerMapStatus = bgResult === null || (bgLoading && bgResult.state !== 'ok')
    ? 'loading'
    : bgResult.state;

  // Handle map marker click
  const handleMarkerClick = useCallback((id: string) => {
    // Пин дней: день откроется в плане. Несколько дней в одной точке
    // (прилёт и отъезд в Петропавловске) — по кругу: первый, следующий,
    // после последнего — закрыть (lib/planner/map-markers, nextDayOnPin).
    const pinDays = parseDayPinId(id);
    if (pinDays) {
      const next = nextDayOnPin(pinDays, editingDayId);
      setSelectedRoute(null);
      setEditingDayId(next);
      if (next !== null) {
        // На телефоне — вкладка «План», где этот день виден. Прокрутка — после
        // показа вкладки: в скрытой колонке scrollIntoView не двигал ничего.
        setMobileTab('plan');
        requestAnimationFrame(() => dayRefs.current.get(next)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      }
      return;
    }
    if (id === ROUTE_LINE_ID) return;
    // Click on suggestion route
    const route = bgRoutes.find(r => r.id === id);
    if (route) setSelectedRoute(route);
  }, [bgRoutes, editingDayId]);


  // Фоновые маршруты по интересам (по умолчанию — те, что дают точки,
  // BG_DEFAULT_TYPES). Отказ — это отказ, а не «маршрутов нет»
  // (lib/planner/bg-routes).
  useEffect(() => {
    const byDefault = allInterests.length === 0;
    const types = byDefault ? [...BG_DEFAULT_TYPES] : allInterests;
    let cancelled = false;
    setBgLoading(true);
    void loadBackgroundRoutes(types).then(result => {
      if (cancelled) return;
      setBgResult(result);
      setBgAsked({ types, byDefault });
      setBgLoading(false);
    });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [places.join(','), activities.join(','), bgRetry])

  // Clear edit mode when days change (e.g. day deleted)
  useEffect(() => {
    if (editingDayId !== null && !days.find(d => d.day === editingDayId)) {
      setEditingDayId(null);
    }
  }, [days, editingDayId]);

  // Правила правки — общие с диалогом Кузьмича и MCP (lib/planner/plan-ops,
  // #2224): каркас поездки не трогается, многодневный тур убирается целиком,
  // новый день встаёт перед отъездом. Номер дня — календарный день поездки
  // (lib/planner/calendar-days, волна 2 аудита 07.11): удалённый день
  // становится свободным, а не сжимает поездку; перестановка меняет
  // содержимое дней, а не их даты.
  function deleteDay(dayNum: number) {
    const target = days.find(d => d.day === dayNum);
    if (!target || isFreeDay(target)) return;
    const frame = frameReason(target);
    if (frame) { setEditNote(`Это ${frame} — без него поездка не сходится, его не убирают.`); return; }
    const gone = new Set(tourGroup(days, target).map(d => d.day));
    setEditNote(null);
    setDays(prev => withUiKeys(freeDaysInstead(prev, gone)));
    setTransportByDay(prev => { const n = { ...prev }; for (const g of gone) delete n[g]; return n; });
    setConfirmedDays(prev => { const n = new Set(prev); for (const g of gone) n.delete(g); return n; });
    if (editingDayId !== null && gone.has(editingDayId)) setEditingDayId(null);
  }

  /**
   * Номера дней сменились (перестановка, день вставлен перед отъездом):
   * транспорт дня, отметки и открытый день уходят вслед за днём.
   */
  function followNewNumbers(newNumbers: NewNumbers) {
    setTransportByDay(prev => followDays(prev, newNumbers));
    setConfirmedDays(prev => followDaySet(prev, newNumbers));
    setEditingDayId(prev => (prev === null ? null : (newNumbers.get(prev) ?? null)));
  }

  /**
   * Карточку отпустили: номера дней встают по местам — содержимое, сменившее
   * место, сменило и дату (lib/planner/calendar-days). Проверка порядка
   * получает уже календарные номера.
   */
  function finishReorder() {
    const current = daysRef.current;
    if (inCalendarOrder(current)) return;
    const { days: next, newNumbers } = renumberByPosition(current);
    daysRef.current = next;
    setDays(next);
    followNewNumbers(newNumbers);
    scheduleValidation(next);
    rereadMovedTours(next);
  }

  /**
   * Тур, сменивший дату, перечитывает места и цену на новую дату (разбор
   * 14.11, смета-5): цена по правилу брони зависит от дня выезда. Пока ответа
   * нет — «цену ещё не перечитали», смета её не складывает. Ответ прежней
   * перестановки не ложится на новую.
   */
  function rereadMovedTours(list: DayPlan[]) {
    const pending = list.filter(awaitsTourReread);
    const seq = ++tourRereadSeqRef.current;
    if (pending.length === 0) return;
    const planArrival = builtFor?.arrival ?? arrival;
    const people = builtFor ? builtFor.adults + builtFor.children.length : adults + knownChildAges.length;
    for (const d of pending) {
      const tour = d.realTour!;
      const apply = (read: TourDayRead | null) => {
        if (seq !== tourRereadSeqRef.current) return;
        setDays((cur) => cur.map((x) => (x.day === d.day ? applyTourDayRead(x, tour.tourId, read) : x)));
      };
      const date = planArrival ? dateOfTripDay(planArrival, d.day) : null;
      if (!date) { apply(null); continue; }
      const q = new URLSearchParams({ tour_id: tour.tourId, date, participants: String(people) });
      if (tour.maxParticipants) q.set('max', String(tour.maxParticipants));
      void fetch(`/api/planner/tours-for-day?${q.toString()}`)
        .then((r) => r.json())
        .then((body: unknown) => {
          const read = parseTourDayRead(body);
          if (!read) console.error('[planner] цена тура на новую дату не перечитана: ответ без данных');
          apply(read);
        })
        .catch((err: unknown) => {
          console.error('[planner] цена тура на новую дату не перечитана:', err instanceof Error ? err.message : String(err));
          apply(null);
        });
    }
  }

  /** Сколько едет и с какой даты — как у перечитки цены (rereadMovedTours). */
  const planPeople = builtFor ? builtFor.adults + builtFor.children.length : adults + knownChildAges.length;
  const planStart = builtFor?.arrival ?? arrival;

  // Офлайн-копия активного плана в localStorage (Планер 2.0, этап 2).
  useEffect(() => {
    const snap = loadOfflinePlan();
    if (snap) queueMicrotask(() => setOfflineSnapshot(snap));
  }, []);

  useEffect(() => {
    if (days.length === 0) return;
    const saved = saveOfflinePlan({
      version: 1,
      savedAt: new Date().toISOString(),
      tripId,
      title: (recommendation as { title?: string } | null)?.title ?? 'Маршрут по Камчатке',
      arrival: planStart || arrival,
      departure,
      adults: planProfile?.adults ?? adults,
      childAges: planProfile?.children ?? knownChildAges,
      budgetTier: (planProfile?.budgetTier ?? budgetTier) as BudgetTier,
      days,
      warnings: recommendation?.warnings ?? [],
    });
    queueMicrotask(() => {
      setOfflineSaved(saved);
      if (saved) setOfflineSnapshot(loadOfflinePlan());
    });
  }, [days, tripId, recommendation, planStart, arrival, departure, planProfile, adults, knownChildAges, budgetTier]);

  const restoreOfflinePlan = useCallback(() => {
    const snap = offlineSnapshot ?? loadOfflinePlan();
    if (!snap || snap.days.length === 0) return;
    const restoredDays = withUiKeys(snap.days);
    daysRef.current = restoredDays;
    setDays(restoredDays);
    if (snap.arrival) setArrival(snap.arrival);
    if (snap.departure) setDeparture(snap.departure);
    setAdults(snap.adults);
    setChildAges(snap.childAges);
    setBudgetTier(snap.budgetTier);
    if (snap.tripId) setTripId(snap.tripId);
    setRecommendation({
      zones: [],
      days: restoredDays,
      warnings: snap.warnings,
      priceBreakdown: {
        tours: [0, 0],
        activityPricing: { tourPriced: 0, open: 0, excluded: 0, unpriced: 0 },
      },
      itinerary: '',
    });
    setBuiltFor({
      arrival: snap.arrival,
      departure: snap.departure,
      adults: snap.adults,
      children: snap.childAges,
      budgetTier: snap.budgetTier,
      tripOrigin,
      interests: [],
    });
    setPlanProfile({
      adults: snap.adults,
      children: snap.childAges,
      budgetTier: snap.budgetTier,
      tripOrigin,
    });
    setFormOpen(false);
    setEditNote('Открыта сохранённая офлайн-копия плана.');
  }, [offlineSnapshot, tripOrigin]);

  // Автопроверка реалистичности плана на экране без задержки на сеть.
  const realismReport = useMemo(
    () => validatePlanRealism({
      days,
      arrivalDate: planStart || arrival,
      planWarnings: recommendation?.warnings ?? [],
      transportByDay,
    }),
    [days, planStart, arrival, recommendation, transportByDay],
  );

  // Замена одного дня («Пересобрать 1 день» и кнопка замены в проверке реалистичности).
  function replaceSingleDay(dayNum: number, nextDay: DayPlan) {
    const nextList = withUiKeys(daysRef.current.map((d) => (d.day === dayNum ? nextDay : d)));
    daysRef.current = nextList;
    setDays(nextList);
    setEditNote(null);
    scheduleValidation(nextList);
    rereadMovedTours(nextList);
  }

  async function handleRealismSwapDay(dayNum: number) {
    const target = daysRef.current.find((d) => d.day === dayNum);
    if (!target || realismSwappingDay !== null) return;
    setRealismSwappingDay(dayNum);
    try {
      const date = planStart ? (dateOfTripDay(planStart, dayNum) ?? '') : '';
      const youngestChild = builtFor && builtFor.children.length > 0 ? Math.min(...builtFor.children) : null;
      const { pool } = await fetchRegenerateCandidates({
        day: target,
        days: daysRef.current,
        date,
        people: planPeople,
      });
      const pick = pickNextCandidate(pool, []);
      if (!pick.candidate) {
        setEditNote(`Для дня ${dayNum} других свободных вариантов не нашлось.`);
        return;
      }
      const nextDay = applyRegenerateCandidate(target, pick.candidate, { people: planPeople, youngestChild });
      replaceSingleDay(dayNum, nextDay);
      setEditNote(`День ${dayNum} заменён на «${pick.candidate.label}».`);
    } finally {
      setRealismSwappingDay(null);
    }
  }

  const exportIcs = useCallback(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://vedarai.ru';
    const ics = buildPlanIcs({
      tripTitle: (recommendation as { title?: string } | null)?.title ?? 'Маршрут по Камчатке — Ведар',
      tripId,
      arrivalDate: planStart || arrival,
      days,
      origin,
    });
    downloadIcsFile(ics, buildIcsFilename(planStart || arrival));
  }, [recommendation, tripId, planStart, arrival, days]);

  // «Голосование друзей» — сохраняет актуальные дни и создаёт /vote/[token] поверх /api/trips/[id]/vote-link.
  const createVoteLink = useCallback(async () => {
    if (!initialUserId) { router.push(plannerLoginHref()); return; }
    setVoteStatus('loading');
    setVoteError(null);
    const savedId = await saveTrip();
    if (!savedId) {
      setVoteStatus('error');
      setVoteError('Сначала нужно сохранить маршрут — попробуйте ещё раз.');
      return;
    }
    try {
      const res = await fetch(`/api/trips/${savedId}/vote-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hours: DEFAULT_VOTE_HOURS }),
      });
      const body: unknown = await res.json().catch(() => null);
      const parsed = parseVoteLinkResponse(body);
      if (!parsed.ok) {
        setVoteStatus('error');
        setVoteError(parsed.error);
        return;
      }
      const origin = typeof window !== 'undefined' ? window.location.origin : 'https://vedarai.ru';
      setVoteUrl(buildVoteUrl(origin, parsed.path));
      setVoteDeadline(formatVoteDeadline(parsed.deadlineAt));
      setVoteCopied(false);
      setVoteStatus('done');
    } catch {
      setVoteStatus('error');
      setVoteError('Сервер не ответил — ссылка для голосования не создалась.');
    }
  }, [router, initialUserId, saveTrip]);

  const handleVoteCopy = useCallback(async () => {
    if (!voteUrl) return;
    try {
      await navigator.clipboard.writeText(voteUrl);
      setVoteCopied(true);
    } catch {
      setVoteCopied('failed');
    }
    resetLater(() => setVoteCopied(false), 4000);
  }, [voteUrl, resetLater]);


  /**
   * «Поставить» из «Сравнить и заменить» и «Плана Б» (супер-планер, 22.11):
   * тур встаёт в день, цена и места на дату перечитываются, смета следом.
   */
  function putOptionOnDay(dayNum: number, option: DayOption) {
    const ages = builtFor ? builtFor.children : knownChildAges;
    const youngest = ages.length > 0 ? Math.min(...ages) : null;
    const next = daysRef.current.map((d) => (d.day === dayNum ? dayWithOption(d, option, planPeople, youngest) : d));
    daysRef.current = next;
    setDays(next);
    setEditNote(null);
    // Выбор транспорта и отметка были о прежнем туре — новый их не наследует (как replaceDay).
    setTransportByDay((prev) => { const n = { ...prev }; delete n[dayNum]; return n; });
    setConfirmedDays((prev) => { if (!prev.has(dayNum)) return prev; const n = new Set(prev); n.delete(dayNum); return n; });
    scheduleValidation(next);
    rereadMovedTours(next);
  }

  /** «Поменять местами» из «Плана Б»: прогноз остаётся у своей даты. */
  function swapPlanDays(a: number, b: number) {
    const { days: next, newNumbers } = swapDays(daysRef.current, a, b);
    daysRef.current = next;
    setDays(next);
    setEditNote(null);
    followNewNumbers(newNumbers);
    scheduleValidation(next);
    rereadMovedTours(next);
  }

  // Правка фразой (фича 5): сервер правит тем же путём, что MCP edit_trip_plan;
  // прежний план — в ref, «Отменить» возвращает его одним нажатием.
  const phraseUndoRef = useRef<null | {
    days: DayPlan[]; arrival: string; departure: string; adults: number; budgetTier: BudgetTier;
    builtFor: PlanSnapshot | null; planProfile: EstimateProfile | null;
  }>(null);
  function phraseCurrent(): PhraseApplied<DayPlan> | null {
    if (!builtFor) return null;
    return {
      params: {
        interests: [...builtFor.interests], arrivalDate: builtFor.arrival, departureDate: builtFor.departure,
        adults: builtFor.adults, children: [...builtFor.children], budgetTier: builtFor.budgetTier as BudgetTier,
        travelStyle, restDays,
      },
      days: daysRef.current,
    };
  }
  function restorePhraseState(list: DayPlan[], arr: string, dep: string, ad: number, tier: BudgetTier) {
    daysRef.current = list;
    setDays(list);
    setArrival(arr);
    setDeparture(dep);
    setAdults(ad);
    setBudgetTier(tier);
    setEditNote(null);
    setTransportByDay({});
    setConfirmedDays(new Set());
    scheduleValidation(list);
  }
  function applyPhrase(next: PhraseApplied<DayPlan>) {
    phraseUndoRef.current = { days: daysRef.current, arrival, departure, adults, budgetTier, builtFor, planProfile };
    const p = next.params;
    setBuiltFor((b) => (b ? { ...b, arrival: p.arrivalDate, departure: p.departureDate, adults: p.adults, budgetTier: p.budgetTier } : b));
    setPlanProfile((pp) => (pp ? { ...pp, adults: p.adults, budgetTier: p.budgetTier } : pp));
    restorePhraseState(withUiKeys(next.days), p.arrivalDate, p.departureDate, p.adults, p.budgetTier);
  }
  function undoPhrase() {
    const u = phraseUndoRef.current;
    if (!u) return;
    phraseUndoRef.current = null;
    setBuiltFor(u.builtFor);
    setPlanProfile(u.planProfile);
    restorePhraseState(u.days, u.arrival, u.departure, u.adults, u.budgetTier);
  }

  function scheduleValidation(list: DayPlan[]) {
    if (validationTimerRef.current) clearTimeout(validationTimerRef.current);
    if (list.length < 2) return;
    // Ответ прежнего запроса не затирает новый (разбор 14.11, экран-6).
    const seq = ++validationSeqRef.current;
    validationTimerRef.current = setTimeout(() => {
      void fetch('/api/planner/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          days: list.map(d => ({
            day: d.day,
            type: d.type,
            zone: d.zone,
            title: d.title,
            activityType: d.activityType,
            defaultTransport: d.defaultTransport,
          })),
          arrivalDate: arrival || undefined,
          fitnessLevel,
          seasickness,
          children: knownChildAges.length > 0 ? knownChildAges : undefined,
        }),
      }).then(r => r.json()).then((data: { success: boolean; valid?: boolean; message?: string; error?: string; issues?: Array<{ type: string; severity: string; message: string; day?: number }> }) => {
        if (seq !== validationSeqRef.current) return;
        if (data.success && data.message) {
          const issueText = data.issues && data.issues.length > 0
            ? `${data.message}\n${data.issues.map(i => `- ${i.message}`).join('\n')}`
            : data.message;
          setValidation({ valid: data.valid ?? true, message: issueText });
        } else {
          // Проверка не выполнилась — прежний вердикт о другом плане не висит.
          console.error('[planner] проверка плана отказала:', data.error ?? 'нет ответа');
          setValidation(null);
        }
      }).catch((err: unknown) => {
        if (seq !== validationSeqRef.current) return;
        console.error('[planner] проверка плана не выполнилась:', err instanceof Error ? err.message : String(err));
        setValidation(null);
      });
    }, 800);
  }

  // Вердикт проверки — о текущих днях: после удаления, замены и добавления
  // дня он перечитывается, а не висит от прошлой перестановки (разбор 14.11,
  // экран-6). Проверки ещё не было — её и не начинаем.
  const validationShown = validation !== null;
  useEffect(() => {
    if (validationShown) scheduleValidation(days);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- только по смене дней
  }, [days]);

  /**
   * Поездка стала на день длиннее: дата отъезда — на день позже, и это
   * сказано. Без сдвига отъезда план на день длиннее дат: последний день
   * пришёлся бы на дату после рейса.
   */
  function lengthenTrip(added: number) {
    const nextDeparture = departure ? dateOfTripDay(departure, 2) : null;
    if (nextDeparture) setDeparture(nextDeparture);
    setEditNote(nextDeparture
      // «6 авг.» уже с точкой — второй не ставим (разбор 14.11, экран-18).
      ? `Поездка стала на день длиннее: новый день ${added}, отъезд — ${shortDate(nextDeparture).replace(/\.?$/, '.')}`
      : `Поездка стала на день длиннее: новый день ${added}.`);
  }

  function confirmDay(dayNum: number) {
    setConfirmedDays(prev => new Set(prev).add(dayNum));
    if (editingDayId === dayNum) setEditingDayId(null);
  }

  function exportPDF() {
    const dayTypeLabels: Record<string, string> = {
      arrival: 'Прилёт', departure: 'Вылет', travel: 'Переезд',
      rest: 'Отдых', buffer: 'Резерв', activity: 'Активность',
    };

    // Сборка документа — чистой функцией, и каждое значение экранирует она
    // сама (lib/planner/print-html): название и описание тура пишет оператор,
    // а документ открывается в окне того же источника, что сайт (разбор 06.11).
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://vedarai.ru';
    const printInput = {
      origin,
      dateRange: arrival && departure ? `${arrival} — ${departure}` : '',
      adults,
      childAges: knownChildAges,
      days: days.map((d) => ({
        num: d.day,
        confirmed: confirmedDays.has(d.day),
        title: d.title,
        badge: d.type !== 'activity'
          ? (dayTypeLabels[d.type] ?? d.type)
          : (() => { const st = planItemStatus(d); return st ? PLAN_ITEM_STATUS[st].label : null; })(),
        priceLine: dayPriceLine(d),
        description: d.description ?? '',
        meta: `${zoneName(shownZone(d))}${d.type === 'activity' ? ` | ${d.detailsUnknown ? 'сложность не записана' : DIFFICULTY_LABEL[d.difficulty] ?? d.difficulty}` : ''}`,
        warnings: (d.dayWarnings ?? []).map(hidePlanCapacity),
        weatherKit: d.weatherKit ?? null,
        place: dayCards[d.day] ? { kind: dayCards[d.day].kind, title: dayCards[d.day].title, href: dayCards[d.day].href } : null,
        // Макет 21.11: многодневный тур — одним блоком, ссылка и QR на тур.
        dayType: d.type,
        tourId: d.type === 'activity' ? d.realTour?.tourId ?? null : null,
        tourTitle: d.type === 'activity' && d.realTour ? d.title : null,
        tourHref: d.type === 'activity' && d.realTour
          ? (() => {
            const path = resolvingTourPath({ id: d.realTour.tourId, slug: d.realTour.slug });
            return path ? `${origin}${path}` : null;
          })()
          : null,
      })),
      estimate: estimate ?? null,
      warnings: recommendation?.warnings ?? [],
      fmt,
    };
    // Кадры уже пришли для карточек — документ сразу с ними (обложка — кадр
    // первого тура), без второй загрузки.
    const known = printInput.days.map((d) => (d.tourId ? dayPhotos[d.tourId] : undefined)).filter((p): p is PrintPhoto => Boolean(p));
    const html = buildPlanPrintHtml(known.length > 0 ? { ...printInput, photos: dayPhotos, cover: known[0] } : printInput);

    const win = window.open('', '_blank');
    if (!win) return;
    win.document.write(html);
    win.document.close();
    if (known.length > 0) {
      // Печать — когда кадры догрузились (или через 3 с), иначе обложка пустая.
      const imgs = Array.from(win.document.images);
      const ready = Promise.all(imgs.map((im) => (im.complete ? null : new Promise((r) => { im.onload = r; im.onerror = r; }))));
      void Promise.race([ready, new Promise((r) => setTimeout(r, 3000))]).then(() => { win.print(); });
      return;
    }
    // Снимки туров с подписью автора (обложка и превью) — догружаются: окно
    // открыто сразу (блокировщик окон), документ переписывается, когда кадры
    // пришли; не пришли — печатается без них.
    const tourIds = printInput.days.map((d) => d.tourId).filter((x): x is string => Boolean(x));
    if (tourIds.length === 0) {
      setTimeout(() => { win.print(); }, 400);
      return;
    }
    void loadPrintPhotos(tourIds).then((photos) => {
      const first = Object.values(photos)[0] ?? null;
      if (!first) return;
      win.document.open();
      win.document.write(buildPlanPrintHtml({ ...printInput, photos, cover: first }));
      win.document.close();
    }).finally(() => { setTimeout(() => { win.print(); }, 600); });
  }

  /**
   * «Добавить день»: свободный день уже есть — он и открывается для замены
   * маршрутом с карты; нет — поездка становится на день длиннее (новый день
   * перед отъездом, общим правилом plan-ops), и отъезд сдвигается.
   */
  function addDay() {
    if (days.length === 0) return;
    const free = firstFreeDay(days);
    if (free) {
      setEditNote(null);
      setEditingDayId(free.day);
      setMobileTab('map');
      return;
    }
    const { days: next, added, newNumbers } = extendTrip(days, freeDay);
    setDays(withUiKeys(next));
    followNewNumbers(newNumbers);
    lengthenTrip(added);
    setEditingDayId(added);
    setMobileTab('map');
  }

  function replaceDay(dayNum: number, route: RoutePoint) {
    const target = days.find(d => d.day === dayNum);
    const refusal = target ? replaceRefusal(days, target) : null;
    if (refusal) { setEditNote(refusal); return; }
    setEditNote(null);
    setDays(prev => withUiKeys(prev.map(d => d.day === dayNum ? routeToDayPlan(route, dayNum) : d)));
    setTransportByDay(prev => { const n = { ...prev }; delete n[dayNum]; return n; });
    // Отметка была о прежнем дне: новый день её не наследует (экран-13).
    setConfirmedDays(prev => { if (!prev.has(dayNum)) return prev; const n = new Set(prev); n.delete(dayNum); return n; });
    setSelectedRoute(null);
    setEditingDayId(null);
  }

  /**
   * Маршрут с карты — в план: в свободный день той же зоны, а если такого
   * нет — новым днём перед отъездом (поездка на день длиннее). До #2224
   * маршрут вставал в конец — после дня отъезда.
   */
  function addRouteAsDay(route: RoutePoint) {
    if (days.length === 0) return;
    const free = firstFreeDay(days, routeToDayPlan(route, 0).zone);
    if (free) {
      setDays(prev => withUiKeys(prev.map(d => (d.day === free.day ? routeToDayPlan(route, free.day) : d))));
      setTransportByDay(prev => { const n = { ...prev }; delete n[free.day]; return n; });
      setConfirmedDays(prev => { if (!prev.has(free.day)) return prev; const n = new Set(prev); n.delete(free.day); return n; });
      setEditNote(`Маршрут встал в свободный день ${free.day}.`);
    } else {
      const { days: next, added, newNumbers } = extendTrip(days, (num) => routeToDayPlan(route, num));
      setDays(withUiKeys(next));
      followNewNumbers(newNumbers);
      lengthenTrip(added);
    }
    setSelectedRoute(null);
  }

  /**
   * Сборка маршрута. `over` — значения, только что разобранные из фразы:
   * состояние React к этому моменту ещё не обновилось, и без них сборка
   * видела бы прежние интересы и даты (так и было до 26.09 — setTimeout на
   * старом замыкании собирал пустой выбор).
   */
  async function getRecommendation(over: {
    interests?: string[]; arrival?: string; departure?: string;
    travelStyle?: TravelStyle; restDays?: number;
    keepFreeDays?: boolean; tripOrigin?: TripOrigin; budgetTier?: BudgetTier;
    adults?: number; children?: number[];
  } = {}) {
    const interests = over.interests ?? allInterests;
    const arr = over.arrival ?? arrival;
    const dep = over.departure ?? departure;
    const span = calcDays(arr, dep);
    // Потолок отдыха — из того же правила, что и бюджет дней у движка: у
    // прилетающего два дня уходят на самолёт, у местного ни одного.
    const origin = over.tripOrigin ?? tripOrigin;
    const restCap = span != null && span > 0 ? Math.max(0, activeBudget(span, tripOrigin) - 1) : 0;
    const rest = Math.min(over.restDays ?? (restManual ? restDays : suggestRestDays(span)), restCap);
    if (interests.length === 0) { setError('Выберите место или активность'); return; }
    if (childAgeMissing) { setError(CHILD_AGE_MISSING); return; }
    setError('');
    setWaitSec(0);
    setLoading(true);
    // Номер сборки: ответ прежней сборки не ложится поверх новой (разбор
    // 14.11, экран-15: вторая быстрая фраза во время сборки запускала
    // параллельную, и на экране оставался тот ответ, что пришёл последним).
    const seq = ++recommendSeqRef.current;
    try {
      const res = await fetch('/api/planner/recommend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          interests,
          arrivalDate: arr || undefined,
          departureDate: dep || undefined,
          flightArrivalTime: flightArrivalTime || undefined,
          flightDepartureTime: flightDepartureTime || undefined,
          adults: over.adults ?? adults,
          children: over.children ?? knownChildAges,
          fitnessLevel,
          budgetTier: over.budgetTier ?? budgetTier,
          seasickness,
          healthNotes: healthNotes.trim() || undefined,
          mobilityLevel,
          travelStyle: over.travelStyle ?? travelStyle,
          tripOrigin: origin,
          restDays: rest,
          keepFreeDays: over.keepFreeDays ?? (relaxedPace || (restManual && rest > 0)),
        }),
      });
      const data = await res.json();
      if (seq !== recommendSeqRef.current) return;
      if (data.success) {
        setFormOpen(false);
        setStepError('');
        setRecommendation(data.data);
        setPlanProfile({ adults: over.adults ?? adults, children: over.children ?? knownChildAges, budgetTier: over.budgetTier ?? budgetTier, tripOrigin: origin });
        setBuiltFor({ arrival: arr, departure: dep, adults: over.adults ?? adults, children: over.children ?? knownChildAges, tripOrigin: origin, interests, budgetTier: over.budgetTier ?? budgetTier });
        // Номер дня — календарный (lib/planner/calendar-days): недобор движка
        // — свободными днями, а не дырой в номерах, по которой день отъезда
        // съезжал на дату раньше рейса. Конец поездки прилетающего — день
        // отъезда движка; у местного его нет, и незаполненный хвост — тоже
        // свободные дни, до последнего дня по датам.
        setDays(withUiKeys(fillCalendarGaps(data.data.days ?? [], origin === 'local' ? span : null)));
        setTransportByDay({});
        setConfirmedDays(new Set());
        setSelectedRoute(null);
        setEditingDayId(null);
        // Результат получен и показан — вторая ступень воронки. Дедуп на
        // приёмнике (60 минут), повторные пересборки план не задваивают.
        funnelBeacon('planner_result_viewed');
      } else {
        setError(data.error || 'Ошибка при получении рекомендации');
      }
    } catch (err) {
      if (seq !== recommendSeqRef.current) return;
      console.error('[planner] сборка плана не выполнилась:', err instanceof Error ? err.message : String(err));
      setError('Нет соединения. Попробуйте снова.');
    } finally {
      if (seq === recommendSeqRef.current) setLoading(false);
    }
  }

  async function submitLead() {
    setContactError('');
    if (staleReasons.length > 0) { setContactError(planStaleText(staleReasons)); return; }
    const name  = contactName.trim();
    const phone = contactPhone.trim();
    if (name.length < 2)   { setContactError('Введите имя'); return; }
    if (phone.length < 10) { setContactError('Введите телефон'); return; }
    { const p = leadPhoneProblem(phone); if (p) { setContactError(p); return; } }
    if (!pdConsent)        { setContactError('Необходимо согласие на обработку персональных данных'); return; }
    setSubmitting(true);
    try {
      const res = await fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name, phone,
          comment: contactComment.trim() || undefined,
          source_url: typeof window !== 'undefined' ? window.location.href : '/planner',
          source_data: leadSource,
          pd_consent: true,
          pd_consent_purpose: 'operators',
        }),
      });
      const data = await res.json();
      if (data.success) { setLeadVerify(parseLeadVerify(data)); setDone(true); }
      else setContactError(data.error ?? 'Ошибка');
    } catch { setContactError('Нет соединения'); }
    finally { setSubmitting(false); }
  }

  /**
   * Фраза о поездке. Сначала — разбор правилами на экране (Планер 2.0,
   * этап 1): длительность, месяц, состав, местный житель, интересы, бюджет,
   * темп. Модель /api/planner/chat дополняет только то, чего правила не
   * нашли, и её отказ разбору не мешает.
   */
  async function handleChatFill(rawText?: string) {
    const text = (rawText ?? chatInput).trim();
    if (!text) return;
    setChatLoading(true);
    const local = parseTripRequest(text);
    const localDates = requestDates(local, kamchatkaToday());
    try {
      let data: {
        success: boolean;
        places?: string[];
        activities?: string[];
        arrival?: string | null;
        departure?: string | null;
        auto_recommend?: boolean;
        travel_style?: TravelStyle | null;
        rest_days?: number | null;
        error?: string;
      } = { success: false };
      try {
        const res = await fetch('/api/planner/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: text }),
        });
        data = await res.json();
      } catch {
        data = { success: false };
      }
      const localTiles = local.interests;
      const localPlaces = localTiles.filter((k) => PLACE_IDS.has(k));
      const localActs = localTiles.filter((k) => ACTIVITY_IDS.has(k));
      if (!data.success && localTiles.length === 0 && !localDates && !(arrival && departure)) {
        setChatNote(data.error ?? 'Не получилось разобрать описание — заполните шаги ниже.');
        return;
      }
      if (!data.success) data = { success: true };
      // Пресеты и фраза с интересами задают интересы сами; иначе — как разобрала модель.
      const nextPlaces = localPlaces.length > 0 ? localPlaces : data.places && data.places.length > 0 ? data.places : places;
      const nextActivities = localActs.length > 0 || localPlaces.length > 0 ? localActs : data.activities && data.activities.length > 0 ? data.activities : activities;
      setPlaces(nextPlaces);
      setActivities(nextActivities);
      const chatArrival = localDates ? localDates.arrival : data.arrival;
      const chatDeparture = localDates ? localDates.departure : data.departure;
      if (chatArrival)   setArrival(chatArrival);
      if (chatDeparture) setDeparture(chatDeparture);
      const style = local.travelStyle ?? data.travel_style ?? undefined;
      if (style) setTravelStyle(style);
      const restFromText = local.restDays ?? (typeof data.rest_days === 'number' ? data.rest_days : null);
      if (restFromText != null) { setRestDays(restFromText); setRestManual(true); }
      if (local.adults != null) setAdults(Math.min(local.adults, MAX_ADULTS));
      if (local.childAges.length > 0) setChildAges(local.childAges);
      if (local.local) setTripOrigin('local');
      if (local.budgetTier) setBudgetTier(local.budgetTier);
      const relaxed = local.relaxed || (restFromText != null && restFromText > 0);
      setRelaxedPace(relaxed);
      setChatInput('');
      const nextArrival = chatArrival || arrival;
      const nextDeparture = chatDeparture || departure;
      const hasDates = Boolean(nextArrival && nextDeparture && (nextDeparture > nextArrival || (local.local && nextDeparture >= nextArrival)));
      const kidAgeMissing = local.childAges.some((a) => a === null);
      let interestsNext = [...new Set([...nextPlaces, ...nextActivities])];
      // Длительность или месяц названы, а интересы — нет («5 дней с ребёнком»,
      // «живу на Камчатке, выходные»): берём спокойные занятия рядом с
      // городом и говорим об этом. Без дат интересы за человека не выбираем.
      let defaultedInterests = false;
      if (interestsNext.length === 0 && localDates) {
        const fallback = local.childAges.length > 0 || local.relaxed || local.local ? ['hot_spring', 'sea'] : ['volcano'];
        interestsNext = fallback;
        setPlaces(fallback.filter((k) => PLACE_IDS.has(k)));
        setActivities(fallback.filter((k) => ACTIVITY_IDS.has(k)));
        defaultedInterests = true;
      }
      if (hasDates && interestsNext.length > 0 && !kidAgeMissing && (data.auto_recommend || localTiles.length > 0 || rawText !== undefined)) {
        setChatNote(defaultedInterests ? 'Интересы во фразе не названы — ' + (interestsNext.includes('volcano') ? 'взяли вулканы; ' : 'взяли спокойные занятия рядом с городом; ') + 'Поменять можно в шаге «Что интересно».' : '');
        void getRecommendation({
          interests: interestsNext,
          arrival: nextArrival,
          departure: nextDeparture,
          travelStyle: style,
          restDays: restFromText ?? undefined,
          keepFreeDays: relaxed,
          tripOrigin: local.local ? 'local' : undefined,
          budgetTier: local.budgetTier ?? undefined,
          adults: local.adults ?? undefined,
          children: local.childAges.length > 0 ? local.childAges.filter((a): a is number => a !== null) : undefined,
        });
      } else if (!hasDates) {
        // Даты не названы — их не выдумываем: остаёмся на шаге «Когда».
        setChatNote('Поняли, что вам интересно. Осталось выбрать даты прилёта и отъезда.');
        setStep(1);
      } else if (kidAgeMissing) {
        setChatNote('Укажите возраст ребёнка — от него зависит, какие туры подойдут.');
        setStep(2);
      } else if (interestsNext.length === 0) {
        setChatNote('Даты поставили. Выберите, что интересно, — или допишите это во фразе.');
        setStep(4);
      } else {
        // Разобрали, но собирать рано — показываем заполненный выбор.
        setChatNote('');
        setStep(4);
      }
    } catch {
      setChatNote('Нет соединения — заполните шаги вручную.');
    }
    finally { setChatLoading(false); }
  }

  // ── Plan panel content ─────────────────────────────────────────────────────

  // Заявка на подробное предложение — одна форма для результата и для
  // «не знаю, что выбрать» на шаге 4 (раньше там кнопка открывала форму,
  // которая рисовалась только под готовым маршрутом, то есть нигде).
  const contactBlock = (
    <>
    {done ? (
      // Заявка ушла — план остаётся на экране (разбор 14.11, экран-19): раньше
      // «Готово!» заменяло весь планер, и сохранить или отправить план было
      // уже нельзя.
      <div role="status" className="flex items-start gap-2 rounded-lg p-3 border border-[var(--border)] bg-[var(--bg-card)]">
        <Check className="w-4 h-4 mt-0.5 text-[var(--success)] shrink-0" />
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-sm text-[var(--text-primary)]">
            {leadVerify ? 'Заявка записана.' : 'Заявка отправлена — менеджер свяжется с вами.'} План остаётся здесь: его можно сохранить или отправить.
          </p>
          <LeadContactVerify verify={leadVerify} to="компаниям-партнёрам Ведара" />
        </div>
      </div>
    ) : !showContact ? (
      <button onClick={() => { setShowContact(true); funnelBeacon('lead_start', 'planner'); }} className="w-full ds-btn ds-btn-primary py-2.5 font-semibold">
        Запросить подробное предложение
      </button>
    ) : (
      <div className="space-y-3 pt-1 border-t border-[var(--border)]">
        <RequestSummary lines={requestLines} healthNoted={healthNotes.trim().length > 0} />
        <p className="text-xs font-bold uppercase tracking-widest text-[var(--text-muted)]">Контакты</p>
        {/* Подпись поля — не только подсказка внутри (разбор 14.11, экран-14). */}
        <input type="text" value={contactName} onChange={e => setContactName(e.target.value)}
          aria-label="Ваше имя" autoComplete="name"
          placeholder="Ваше имя" className="ds-input w-full text-sm" />
        <PhoneInput type="tel" value={contactPhone} onChange={e => setContactPhone(e.target.value)}
          aria-label="Телефон" autoComplete="tel"
          placeholder="+7 900 000-00-00" className="ds-input w-full text-sm" />
        <textarea value={contactComment} onChange={e => setContactComment(e.target.value)}
          aria-label="Пожелания" 
          placeholder="Пожелания, вопросы, особые требования..."
          rows={3}
          className="ds-input w-full text-sm resize-none" />
        {contactError && (
          <div className="flex items-center gap-2 p-2 bg-[var(--danger)]/10 rounded-lg">
            <AlertTriangle className="w-3.5 h-3.5 text-[var(--danger)] shrink-0" />
            <p className="text-xs text-[var(--danger)]">{contactError}</p>
          </div>
        )}
        <PdConsentCheckbox checked={pdConsent} onChange={setPdConsent} id="pd-consent-planner" purpose="operators" />
        <RequestNotBooking acceptsPayments={platformAcceptsPayments()} />
        <button onClick={submitLead} disabled={submitting || !pdConsent}
          className="w-full ds-btn ds-btn-primary py-2.5 font-semibold disabled:opacity-50">
          {submitting ? 'Отправляем...' : 'Отправить заявку'}
        </button>
      </div>
    )}
    </>
  );

  // ── Анкета: четыре коротких шага (решение владельца 26.09) ─────────────────
  //
  // На телефоне — один шаг на экран, прогресс «Шаг N из 4» и нижняя панель
  // «Назад» / «Дальше»; последний шаг — «Собрать маршрут». На компьютере те
  // же шаги в колонке справа: компонент один. Порядок шагов держит сторож
  // tests/unit/planner-steps.test.ts.

  /** Потолок дней отдыха на форме — то же правило, что у движка (fitRestDays). */
  const maxRestDays = tripDays != null && tripDays > 0 ? Math.max(0, tripDays - 3) : 0;
  const restSuggested = suggestRestDays(tripDays);
  const restDaysToSend = Math.min(restManual ? restDays : restSuggested, maxRestDays);

  function goNext() {
    setStepError('');
    if (step === 1) {
      // Без обеих дат движок не может разложить поездку по дням (getTripDays
      // даёт 0) — пускать дальше значило бы собрать пустой план.
      if (!arrival || !departure) {
        setStepError('Укажите даты прилёта и отъезда: без них маршрут по дням не собрать.');
        return;
      }
      // Житель края может уложиться в один день; у прилетающего прилёт и
      // отъезд в один день — не поездка (lib/planner/calendar-days, H4).
      const datesProblem = tripDatesProblem(arrival, departure, isLocal);
      if (datesProblem) {
        setStepError(datesProblem);
        return;
      }
    }
    if (step < 4) { setStep((s) => (s + 1) as PlannerStep); return; }
    buildRoute();
  }

  function goBack() {
    setStepError('');
    if (step > 1) setStep((s) => (s - 1) as PlannerStep);
  }

  function buildRoute() {
    if (allInterests.length === 0) {
      setStepError('Выберите хотя бы одно место или занятие.');
      return;
    }
    if (!arrival || !departure) {
      setStep(1);
      setStepError('Укажите даты прилёта и отъезда: без них маршрут по дням не собрать.');
      return;
    }
    const datesProblem = tripDatesProblem(arrival, departure, isLocal);
    if (datesProblem) {
      setStep(1);
      setStepError(datesProblem);
      return;
    }
    void getRecommendation();
  }

  const stepHeader = (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        {/* H1 страницы — что это за страница, а не название шага: поисковик
            видел H1 «Когда» (аудит 29.09, Н14). Название шага — H2 ниже. */}
        <h1 className="text-xs font-medium text-[var(--text-secondary)]">
          {PLANNER_NAME} · <span aria-live="polite">шаг {step} из 4</span>
        </h1>
        {recommendation && (
          <button type="button" onClick={() => { setFormOpen(false); setStepError(''); }}
            className="text-xs font-medium text-[var(--ocean)] min-h-[44px] px-1 transition-colors duration-200 motion-reduce:transition-none">
            К маршруту
          </button>
        )}
      </div>
      <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
        {PLANNER_STEPS.map((s) => (
          <span key={s.n}
            className={`h-1 rounded-full transition-colors duration-200 motion-reduce:transition-none ${
              s.n <= step ? 'bg-[var(--accent)]' : 'bg-[var(--border-strong)]'
            }`} />
        ))}
      </div>
      <h2 className="font-playfair text-3xl font-bold leading-tight text-[var(--text-primary)] text-balance">
        {PLANNER_STEPS[step - 1].title}
      </h2>
      <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{PLANNER_STEPS[step - 1].lead}</p>
      {step === 1 && (
        // Групповое планирование (#2226): пожелания каждого — по ссылке.
        <Link href="/trip-group" className="inline-flex items-center gap-2 min-h-[44px] text-sm text-[var(--ocean)] hover:underline">
          <Users className="w-4 h-4" /> Едете компанией? Соберите пожелания всех в один план
        </Link>
      )}
    </div>
  );

  const stepWhen = (
    <div className="space-y-6" data-step="when">
      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="flex-1 h-px bg-[var(--border)]" />
        <span className="text-xs text-[var(--text-muted)]">или по шагам</span>
        <span className="flex-1 h-px bg-[var(--border)]" />
      </div>

      {/*
        Откуда человек едет. Спрашивается ДО дат: от ответа зависит и то, нужно
        ли время рейса, и сколько дней поездки останется на дела
        (lib/planner/trip-origin).
      */}
      <div className="space-y-2">
        <p className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
          <Home className="w-4 h-4 text-[var(--ocean)]" />Откуда едете
        </p>
        <div role="radiogroup" aria-label="Откуда едете" className="grid grid-cols-2 gap-2">
          {TRIP_ORIGINS.map((o) => {
            const active = tripOrigin === o;
            return (
              <button key={o} type="button" role="radio" aria-checked={active}
                onClick={() => {
                  setTripOrigin(o);
                  // У жителя края рейсов нет: введённые раньше номер и время не
                  // уходят в заявку и не подписывают день (разбор 14.11, экран-19).
                  if (o === 'local') { setFlightArrival(''); setFlightDeparture(''); setFlightArrivalTime(''); setFlightDepartureTime(''); }
                }}
                className={`text-left rounded-lg border px-4 py-3 min-h-[44px] transition-colors duration-200 motion-reduce:transition-none ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-muted)]'
                    : 'border-[var(--border)] bg-[var(--bg-card)] hover:border-[var(--border-strong)]'
                }`}>
                <span className={`block text-sm font-semibold ${active ? 'text-[var(--accent)]' : 'text-[var(--text-primary)]'}`}>
                  {TRIP_ORIGIN_LABEL[o].label}
                </span>
                <span className="block text-xs text-[var(--text-secondary)] mt-0.5 leading-snug">
                  {TRIP_ORIGIN_LABEL[o].hint}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <fieldset className="space-y-3">
        <legend className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)] mb-2">
          <PlaneLanding className="w-4 h-4 text-[var(--ocean)]" />{isLocal ? 'Первый день' : 'Прилёт'}
        </legend>
        <div className={isLocal ? 'grid gap-2' : 'grid grid-cols-[1.4fr_1fr] gap-2'}>
          <input type="date" aria-label={isLocal ? 'Первый день поездки' : 'Дата прилёта'} value={arrival} min={today()} max={maxDate()}
            onChange={e => { setStepError(''); setArrival(e.target.value); if (departure && tripDatesProblem(e.target.value, departure, isLocal)) setDeparture(''); }}
            className="ds-input w-full text-sm" />
          {!isLocal && (
            <input type="time" aria-label="Время прилёта" value={flightArrivalTime}
              onChange={e => setFlightArrivalTime(e.target.value)}
              className="ds-input w-full text-sm" />
          )}
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)] mb-2">
          <PlaneTakeoff className="w-4 h-4 text-[var(--ocean)]" />{isLocal ? 'Последний день' : 'Отъезд'}
        </legend>
        <div className={isLocal ? 'grid gap-2' : 'grid grid-cols-[1.4fr_1fr] gap-2'}>
          <input type="date" aria-label={isLocal ? 'Последний день поездки' : 'Дата отъезда'} value={departure} min={arrival || today()} max={maxDate()}
            onChange={e => { setStepError(''); setDeparture(e.target.value); }}
            className="ds-input w-full text-sm" />
          {!isLocal && (
            <input type="time" aria-label="Время вылета" value={flightDepartureTime}
              onChange={e => setFlightDepartureTime(e.target.value)}
              className="ds-input w-full text-sm" />
          )}
        </div>
      </fieldset>

      <p className="text-sm font-medium flex items-center gap-2 min-h-[1.5rem]" aria-live="polite">
        {tripDays != null && tripDays > 0 ? (
          <>
            <CalendarDays className="w-4 h-4 text-[var(--success)]" />
            <span className="text-[var(--text-primary)]">
              {tripLengthWords(tripDays)} на Камчатке
            </span>
          </>
        ) : (
          <span className="text-[var(--text-muted)]">Выберите обе даты — посчитаем дни</span>
        )}
      </p>

      {!isLocal && (
      <details className="group rounded-lg border border-[var(--border)] bg-[var(--bg-card)]">
        <summary className="flex items-center justify-between gap-2 px-4 min-h-[44px] cursor-pointer text-sm text-[var(--text-secondary)] list-none">
          Номера рейсов
          <ChevronDown className="w-4 h-4 transition-transform duration-200 motion-reduce:transition-none group-open:rotate-180" />
        </summary>
        <div className="px-4 pb-4 space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <input type="text" aria-label="Рейс прилёта" value={flightArrival}
              onChange={e => setFlightArrival(e.target.value.toUpperCase())}
              placeholder="Рейс прилёта" maxLength={20}
              className="ds-input w-full text-sm" />
            <input type="text" aria-label="Рейс вылета" value={flightDeparture}
              onChange={e => setFlightDeparture(e.target.value.toUpperCase())}
              placeholder="Рейс вылета" maxLength={20}
              className="ds-input w-full text-sm" />
          </div>
        </div>
      </details>
      )}
    </div>
  );

  const stepWho = (
    <div className="space-y-6" data-step="who">
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1.5">
          <span className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
            <Users className="w-4 h-4 text-[var(--ocean)]" />Взрослых
          </span>
          <select value={adults} onChange={e => setAdults(Number(e.target.value))} className="ds-input w-full text-sm">
            {Array.from({ length: MAX_ADULTS }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <label className="space-y-1.5">
          <span className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
            <Baby className="w-4 h-4 text-[var(--ocean)]" />Детей
          </span>
          <select value={childAges.length} onChange={e => {
            const count = Number(e.target.value);
            setChildAges(prev => {
              if (count > prev.length) return [...prev, ...Array<number | null>(count - prev.length).fill(null)];
              return prev.slice(0, count);
            });
          }} className="ds-input w-full text-sm">
            {[0,1,2,3,4].map(n => <option key={n} value={n}>{n === 0 ? 'Нет' : n}</option>)}
          </select>
        </label>
      </div>
      {childAges.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-sm text-[var(--text-secondary)]">Возраст детей</p>
          <div className="flex flex-wrap gap-2">
            {childAges.map((age, i) => (
              <select key={i} aria-label={`Возраст ребёнка ${i + 1}`} value={age ?? ''} aria-invalid={age === null} onChange={e => {
                const newAge = e.target.value === '' ? null : Number(e.target.value);
                setChildAges(prev => prev.map((a, j) => j === i ? newAge : a));
              }} className="ds-input text-sm w-24">
                <option value="" disabled>Возраст?</option>
                {Array.from({ length: 18 }, (_, k) => <option key={k} value={k}>{k === 0 ? 'до года' : `${k} ${k === 1 ? 'год' : k < 5 ? 'года' : 'лет'}`}</option>)}
              </select>
            ))}
          </div>
          {childAgeMissing && <p className="text-xs text-[var(--warning)]">{CHILD_AGE_MISSING}</p>}
        </div>
      )}

      <div className="space-y-2">
        <p className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
          <Dumbbell className="w-4 h-4 text-[var(--ocean)]" />Подготовка
        </p>
        <Segmented
          label="Подготовка"
          value={fitnessLevel}
          onChange={setFitnessLevel}
          options={[
            { value: 'beginner', label: 'Первый раз' },
            { value: 'moderate', label: 'Хожу в походы' },
            { value: 'active', label: 'Опытный' },
          ]}
        />
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
          <Accessibility className="w-4 h-4 text-[var(--ocean)]" />Подвижность
        </p>
        <Segmented
          label="Подвижность"
          value={mobilityLevel}
          onChange={setMobilityLevel}
          options={[
            { value: 'full', label: 'Полная' },
            { value: 'limited', label: 'Ограниченная' },
            { value: 'wheelchair', label: 'На коляске' },
          ]}
        />
      </div>

      <div className="space-y-1.5">
        <label htmlFor="planner-health" className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
          <HeartPulse className="w-4 h-4 text-[var(--ocean)]" />Ограничения по здоровью
          <span className="text-xs font-normal text-[var(--text-muted)]">необязательно</span>
        </label>
        <textarea
          id="planner-health"
          value={healthNotes}
          onChange={e => setHealthNotes(e.target.value.slice(0, HEALTH_NOTES_MAX))}
          placeholder="Например: колено, астма"
          rows={2}
          maxLength={HEALTH_NOTES_MAX}
          className="ds-input w-full text-sm resize-none"
        />
        <p className="text-xs text-[var(--text-secondary)] flex items-start gap-1.5">
          <Lock className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          Только для подбора маршрута: не сохраняем и не отправляем в нейросети.
        </p>
      </div>

      <label className="flex items-center gap-3 min-h-[44px] cursor-pointer select-none">
        <input
          type="checkbox"
          checked={seasickness}
          onChange={e => setSeasickness(e.target.checked)}
          className="w-5 h-5 rounded accent-[var(--accent)]"
        />
        <span className="text-sm text-[var(--text-secondary)]">
          Укачивает на воде — обойтись без катеров, где можно
        </span>
      </label>
    </div>
  );

  const stepHow = (
    <div className="space-y-6" data-step="how">
      <div className="space-y-2">
        <p className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
          <Compass className="w-4 h-4 text-[var(--ocean)]" />Как ехать
        </p>
        <div role="radiogroup" aria-label="Как ехать" className="grid gap-2">
          {TRAVEL_STYLES.map((s) => {
            const active = travelStyle === s;
            return (
              <button key={s} type="button" role="radio" aria-checked={active}
                onClick={() => setTravelStyle(s)}
                className={`text-left rounded-lg border px-4 py-3 min-h-[44px] transition-colors duration-200 motion-reduce:transition-none ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-muted)]'
                    : 'border-[var(--border)] bg-[var(--bg-card)] hover:border-[var(--border-strong)]'
                }`}>
                <span className={`block text-sm font-semibold ${active ? 'text-[var(--accent)]' : 'text-[var(--text-primary)]'}`}>
                  {TRAVEL_STYLE_LABEL[s].label}
                </span>
                <span className="block text-xs text-[var(--text-secondary)] mt-0.5 leading-snug">
                  {TRAVEL_STYLE_LABEL[s].hint}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
          <Coffee className="w-4 h-4 text-[var(--ocean)]" />Дни отдыха
        </p>
        <div className="flex items-center gap-3">
          <button type="button" aria-label="Меньше дней отдыха"
            onClick={() => { setRestManual(true); setRestDays(Math.max(0, restDaysToSend - 1)); }}
            disabled={restDaysToSend <= 0}
            className="ds-btn ds-btn-secondary w-11 h-11 p-0 disabled:opacity-40">
            <Minus className="w-4 h-4" />
          </button>
          <output className="min-w-[3ch] text-center font-playfair text-2xl font-bold text-[var(--text-primary)]" aria-live="polite">
            {restDaysToSend}
          </output>
          <button type="button" aria-label="Больше дней отдыха"
            onClick={() => { setRestManual(true); setRestDays(Math.min(maxRestDays, restDaysToSend + 1)); }}
            disabled={restDaysToSend >= maxRestDays}
            className="ds-btn ds-btn-secondary w-11 h-11 p-0 disabled:opacity-40">
            <Plus className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-[var(--text-secondary)]">
          {maxRestDays > 0
            ? `${restManual ? 'Поставили вы' : `Посчитали по датам: день отдыха на каждые ${REST_EVERY_DAYS} дней поездки`}. До ${maxRestDays} при поездке на ${tripDays} ${pluralDaysRu(tripDays ?? 0)}. Резерв на нелётную погоду добавим сами, если он нужен.`
            : 'Поездка короткая: место нужно прилёту, вылету и хотя бы одному дню на маршруте.'}
        </p>
        {restManual && maxRestDays > 0 && restDaysToSend !== Math.min(restSuggested, maxRestDays) && (
          <button type="button" onClick={() => setRestManual(false)}
            className="text-xs text-[var(--ocean)] underline underline-offset-2 min-h-[44px]">
            Вернуть по датам ({Math.min(restSuggested, maxRestDays)})
          </button>
        )}
      </div>

      <div className="space-y-2">
        {/* Уровень — пожелание исполнителю: уходит с заявкой из плана. До
            14.11 он менял вилку жилья в смете, теперь цены жилья без
            выбранного объекта в плане нет (слово владельца «5 -1»). Подпись
            «Бюджет» обещала дешевле туры (#3199, раздел 4). */}
        <p className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
          <Wallet className="w-4 h-4 text-[var(--ocean)]" />Жильё
        </p>
        <Segmented
          label="Уровень жилья"
          value={budgetTier}
          onChange={setBudgetTier}
          options={[
            { value: 'economy', label: 'Эконом' },
            { value: 'comfort', label: 'Комфорт' },
            { value: 'premium', label: 'Премиум' },
          ]}
        />
        <p className="text-xs text-[var(--text-muted)]">
          Пожелание к жилью — уйдёт исполнителю с заявкой. Цену жилья называет хозяин.
        </p>
      </div>

      {/* Что ещё нужно (решение владельца 26.09): в результате — настоящие
          варианты с платформы, а не оценка. */}
      <div className="space-y-2" data-testid="needs-block">
        <p className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
          <Plus className="w-4 h-4 text-[var(--ocean)]" />Что ещё нужно
        </p>
        <div className="grid gap-2">
          {([
            { key: 'lodging', label: 'Жильё', hint: 'Покажем свободные объекты платформы на ночи плана', Icon: BedDouble, on: needsLodging, set: setNeedsLodging },
            { key: 'transfer', label: 'Трансфер из аэропорта', hint: 'Покажем перевозчиков под заказ: машина целиком, цена за машину, а не за место', Icon: Bus, on: needsAirportTransfer, set: setNeedsAirportTransfer },
            { key: 'car', label: 'Машина напрокат', hint: 'Скажем честно, есть ли прокат на платформе', Icon: Car, on: needsCar, set: setNeedsCar },
          ] as const).map(({ key, label, hint, Icon, on, set }) => (
            <button key={key} type="button" aria-pressed={on} data-need={key}
              onClick={() => set(!on)}
              className={`flex items-start gap-3 text-left rounded-lg border px-4 py-3 min-h-[44px] transition-colors duration-200 motion-reduce:transition-none ${
                on
                  ? 'border-[var(--accent)] bg-[var(--accent-muted)]'
                  : 'border-[var(--border)] bg-[var(--bg-card)] hover:border-[var(--border-strong)]'
              }`}>
              <Icon className={`w-5 h-5 mt-0.5 shrink-0 ${on ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'}`} />
              <span className="min-w-0 flex-1">
                <span className={`block text-sm font-semibold ${on ? 'text-[var(--accent)]' : 'text-[var(--text-primary)]'}`}>{label}</span>
                <span className="block text-xs text-[var(--text-secondary)] mt-0.5 leading-snug">{hint}</span>
              </span>
              <span aria-hidden="true"
                className={`mt-0.5 w-5 h-5 shrink-0 rounded border flex items-center justify-center ${
                  on ? 'border-[var(--accent)] bg-[var(--accent)]' : 'border-[var(--border-strong)]'
                }`}>
                {on && <Check className="w-3.5 h-3.5 text-[var(--bg-card)]" />}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  const stepWhat = (
    <div className="space-y-6" data-step="what">
      <SelectGroup title="Места" items={PLACES} selected={places}
        onToggle={id => setPlaces(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id])} />
      <SelectGroup title="Активности" items={ACTIVITIES} selected={activities}
        onToggle={id => setActivities(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id])} />
      {allInterests.length === 0 && (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-4 space-y-2">
          <p className="text-sm font-semibold text-[var(--text-primary)]">Не знаете, что выбрать?</p>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            Оставьте заявку — подберём готовый пакет под ваши даты и бюджет: размещение, трансфер и программу.
          </p>
          {contactBlock}
        </div>
      )}
    </div>
  );

  const STEP_VIEWS: Record<PlannerStep, React.ReactNode> = { 1: stepWhen, 2: stepWho, 3: stepHow, 4: stepWhat };

  const stepsView = (
    <div className="px-4 pt-5 space-y-6" style={{ paddingBottom: CONTENT_BOTTOM_CLEARANCE }}>
      {/* Офлайн-копия предыдущего плана — восстановление в 1 тап без сети */}
      {days.length === 0 && offlineSnapshot && (
        <div
          className="rounded-xl border border-[var(--border-strong)] bg-[var(--accent-muted)] p-3 flex flex-wrap items-center justify-between gap-2"
          data-offline-restore-banner
        >
          <div className="flex items-center gap-2 min-w-0 text-[var(--accent)]">
            <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-xs font-bold leading-snug">Сохранённая офлайн-копия</p>
              <p className="text-[11px] text-[var(--text-secondary)] truncate">
                {offlineSnapshot.title} · {offlineSnapshot.days.length} {pluralDaysRu(offlineSnapshot.days.length)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={restoreOfflinePlan}
            className="shrink-0 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)] hover:bg-[var(--accent-hover)] transition-colors"
            data-offline-restore-btn
          >
            Открыть офлайн-копию
          </button>
        </div>
      )}

      {/* Планер 2.0, этап 1 (слово владельца «го», 18.12): фраза и три быстрых
          запроса над анкетой; анкета из 4 шагов остаётся запасным путём. */}
      <section aria-label="Расскажите Кузьмичу о поездке" className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-3 space-y-2" data-testid="planner-entry"
        style={{ fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' }}>
        <label htmlFor="planner-quick" className="text-base font-semibold text-[var(--accent)] flex items-center gap-2">
          <Sparkles className="w-4 h-4" aria-hidden="true" />
          Расскажите Кузьмичу о поездке
        </label>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            id="planner-quick"
            type="text"
            value={chatInput}
            onChange={e => setChatInput(e.target.value)}
            onKeyDown={e => { if (!isImeKeyEvent(e.nativeEvent) && e.key === 'Enter' && !chatLoading) void handleChatFill(); }}
            placeholder="7 дней в августе вдвоём, вулканы и океан, бюджет 150к"
            aria-label="Опишите поездку одной фразой"
            maxLength={500}
            className="ds-input flex-1 min-w-0 text-sm min-h-[44px]"
          />
          <button
            type="button"
            onClick={() => void handleChatFill()}
            disabled={chatLoading || !chatInput.trim()}
            aria-label="Разобрать описание"
            className="inline-flex items-center justify-center gap-2 min-h-[44px] rounded-lg px-4 text-sm font-semibold text-[var(--on-accent)] bg-[var(--accent)] disabled:opacity-50"
          >
            {chatLoading ? <Loader className="w-4 h-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : null}
            Собрать план
          </button>
        </div>
        {/* Прежняя кнопка «Разобрать описание» осталась доступным именем для сторожей и чтения с экрана. */}
        <div className="flex flex-wrap gap-2" role="group" aria-label="Быстрые запросы">
          {PLANNER_PRESETS.map((p) => (
            <button key={p.id} type="button" disabled={chatLoading}
              onClick={() => { setChatInput(p.phrase); void handleChatFill(p.phrase); }}
              className="min-h-[44px] rounded-full border border-[var(--accent)] bg-[var(--bg-card)] px-3.5 text-sm font-medium text-[var(--accent)] hover:bg-[var(--bg-hover)] disabled:opacity-60">
              {p.label}
            </button>
          ))}
        </div>
        <p className="text-xs text-[var(--text-secondary)]">Напишите своими словами или выберите готовый запрос. Шаги ниже можно поправить.</p>
        {chatNote && <p className="text-xs text-[var(--text-secondary)]" role="status">{chatNote}</p>}
      </section>

      {stepHeader}
      {STEP_VIEWS[step]}
    </div>
  );

  /** Короткая сводка анкеты над результатом: каждая строка открывает свой шаг. */
  const summaryRows: Array<{ n: PlannerStep; label: string; value: string }> = [
    { n: 1, label: 'Когда', value: tripDays
      ? `${TRIP_ORIGIN_LABEL[tripOrigin].label}, ${shortDate(arrival)} — ${shortDate(departure)}, ${tripLengthWords(tripDays)}`
      : 'даты не выбраны' },
    { n: 2, label: 'Кто едет', value: `${adults} взр.${childAges.length > 0 ? `, детей ${childAges.length}` : ''}` },
    { n: 3, label: 'Как', value: `${TRAVEL_STYLE_LABEL[travelStyle].label}${restDaysToSend > 0 ? `, отдых ${restDaysToSend}` : ''}` },
    // Строка называется как шаг, который открывает: карта отсылает к «Что
    // интересно», и после сборки плана человек видит именно эту строку.
    { n: 4, label: 'Что интересно', value: allInterests.map((i) => ACTIVITY_LABEL[i] ?? i).join(', ') || 'не выбрано' },
  ];

  const summaryCard = (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-card)] divide-y divide-[var(--border)]">
      {summaryRows.map((r) => (
        <button key={r.n} type="button" onClick={() => { setStep(r.n); setFormOpen(true); }}
          className="w-full flex items-center gap-3 px-4 min-h-[44px] py-2 text-left transition-colors duration-200 motion-reduce:transition-none hover:bg-[var(--bg-hover)]">
          <span className="w-24 shrink-0 text-xs text-[var(--text-muted)]">{r.label}</span>
          {/* Значение переносится, а не обрезается: на телефоне «15 фе…» и
              «Снегох…» прятали то, что человек проверяет перед заявкой (#3347). */}
          <span data-summary-value={r.n} className="flex-1 min-w-0 text-sm leading-snug text-[var(--text-primary)] break-words">{r.value}</span>
          <Pencil className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
        </button>
      ))}
    </div>
  );

  /** Что попросили стилем и отдыхом — и что из этого вышло (от движка). */
  const preferenceNotesBlock = recommendation?.preferences && recommendation.preferences.notes.length > 0 ? (
    <section className="space-y-2" aria-label="Ваши пожелания">
      <p className="text-sm font-medium text-[var(--text-primary)]">Ваши пожелания</p>
      <ul className="space-y-1.5">
        {recommendation.preferences.notes.map((n, i) => (
          <li key={`${n.topic}-${i}`}
            className="flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm leading-snug text-[var(--text-primary)]"
            style={{
              background: `color-mix(in srgb, var(${n.status === 'honoured' ? '--success' : '--warning'}) 10%, var(--bg-card))`,
              borderColor: `color-mix(in srgb, var(${n.status === 'honoured' ? '--success' : '--warning'}) 35%, transparent)`,
            }}>
            {n.status === 'honoured'
              ? <Check className="w-4 h-4 mt-0.5 shrink-0 text-[var(--success)]" />
              : <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-[var(--warning)]" />}
            <span>{n.message}</span>
          </li>
        ))}
      </ul>
    </section>
  ) : null;

  const stepBar = (
    <div ref={stepBarRef}
      className="shrink-0 border-t border-[var(--border)] bg-[var(--bg-card)] px-4 pt-3"
      style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)' }}>
      {stepError && (
        <p role="alert" className="mb-2 text-sm text-[var(--danger)] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{stepError}
        </p>
      )}
      {error && !stepError && (
        <p role="alert" className="mb-2 text-sm text-[var(--danger)] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{error}
        </p>
      )}
      {/* Честное ожидание (22.11): что делается и сколько уже идёт, без «за секунды». */}
      {loading && step === 4 && (
        <p role="status" aria-live="polite" data-build-wait className="mb-2 text-xs text-[var(--text-secondary)]">
          {buildWaitLine(waitSec)}
        </p>
      )}
      {draftRestored && (
        <p className="mb-2 text-xs text-[var(--text-secondary)] flex flex-wrap items-center gap-x-2" data-form-draft="restored">
          Анкета восстановлена с этого устройства (без заметок о здоровье).
          <button type="button" onClick={startOver} className="underline text-[var(--ocean)] min-h-[44px]">
            Начать заново
          </button>
        </p>
      )}
      <div className="flex items-center gap-2">
        <button type="button" onClick={goBack} disabled={step === 1}
          className="ds-btn ds-btn-secondary px-4 disabled:opacity-40">
          <ArrowLeft className="w-4 h-4" />Назад
        </button>
        <button type="button" onClick={goNext} disabled={loading}
          className="ds-btn ds-btn-primary flex-1 font-semibold disabled:opacity-60">
          {step < 4 ? (
            <>Дальше<ArrowRight className="w-4 h-4" /></>
          ) : loading ? (
            <><Loader className="w-4 h-4 animate-spin motion-reduce:animate-none" />Собираем маршрут</>
          ) : (
            <><Sparkles className="w-4 h-4" />Собрать маршрут</>
          )}
        </button>
      </div>
    </div>
  );

  // Многодневный тур — одним блоком «Дни 1–5» (21.11).
  const runs = tourRuns(days);
  const resultsView = (
    <div className="p-4 space-y-4" style={{ paddingBottom: CONTENT_BOTTOM_CLEARANCE }}>
      {recommendation && days.length > 0 && (
        <PlanOverview
          title={`${days.length} ${pluralDaysRu(days.length)} на Камчатке`}
          sub={[tripDays ? `${shortDate(arrival)} — ${shortDate(departure)}` : '', `${planProfile?.adults ?? adults} взр.${(planProfile?.children ?? childAges).length > 0 ? `, детей ${(planProfile?.children ?? childAges).length}` : ''}`].filter(Boolean).join(' · ')}
          estimate={estimate ?? null}
          onShowMap={() => setMobileTab('map')}
          estimateAnchor="plan-estimate"
        />
      )}
      {summaryCard}
      {preferenceNotesBlock}

      {/* Results */}
      {recommendation && (
        <>
          {/* Сверху — только критичное о плане («план не собрался»); остальные
              заметки о плане — одним свёрнутым блоком под днями (22.11). */}
          {planShapeWarnings(recommendation.warnings ?? []).some(w => w.severity === 'critical') && (
            <div className="space-y-1.5">
              {planShapeWarnings(recommendation.warnings ?? []).filter(w => w.severity === 'critical').map((w, i) => (
                <div key={`crit-${i}`} className="flex items-start gap-2 p-3 bg-[var(--danger)]/10 border border-[var(--danger)]/30 rounded-lg">
                  <ShieldAlert className="w-4 h-4 text-[var(--danger)] shrink-0 mt-0.5" />
                  <p className="text-xs text-[var(--danger)]">{w.message}</p>
                </div>
              ))}
            </div>
          )}
          {/* В поездке (фича 4): сегодня/завтра — только в дни поездки. */}
          <TripToday arrival={planStart} zoneLabel={zoneName} days={days.map((d) => ({
            day: d.day, title: d.title, zone: d.zone, dayWarnings: d.dayWarnings, kit: d.weatherKit ?? null,
            weatherDependent: d.realTour?.weatherDependent,
            // Прогноз дня движка (engine DayPlan.weatherForecast) — в типе экрана поля нет, в данных есть.
            weather: (d as { weatherForecast?: BriefWeather }).weatherForecast ?? null,
          }))} />

          {/* Что из просьбы не вошло — спокойным списком; остальные оговорки
              о плане — в одном свёрнутом блоке под днями (lib/planner/plan-notes). */}
          <NotInPlan lines={notInPlanLines(recommendation.warnings ?? [], builtFor?.interests ?? allInterests, days, (id) => ACTIVITY_LABEL[id] ?? tileLabel(id))} />

          <PlanStaleNotice reasons={staleReasons} onRebuild={() => { void getRecommendation(); }} busy={loading} />

          {/* Зоны — по дням плана, а не балл совпадения (#3338). */}
          <PlanZones days={days} crowd={recommendation.zones} />

          {/* Дня на возвращение из дальней зоны нет — после правки на экране (экран-4). */}
          <PlanReturnWarning days={days} origin={tripOrigin} shown={recommendation.warnings.map((w) => w.message)} />

          {/* Чипы правок в один тап (Планер 2.0, этап 1). */}
          {days.length > 0 && builtFor && (
            <PlanRefineChips
              days={days}
              tier={(planProfile?.budgetTier ?? budgetTier) as BudgetTier}
              people={planPeople}
              youngestChild={(() => { const ages = builtFor.children; return ages.length > 0 ? Math.min(...ages) : null; })()}
              dateOf={(n) => (planStart ? dateOfTripDay(planStart, n) ?? '' : '')}
              onApply={(next) => {
                phraseUndoRef.current = null;
                const list = withUiKeys(next.days);
                daysRef.current = list;
                setDays(list);
                setBudgetTier(next.tier);
                setBuiltFor((b) => (b ? { ...b, budgetTier: next.tier } : b));
                setPlanProfile((pp) => (pp ? { ...pp, budgetTier: next.tier } : pp));
                setEditNote(null);
                scheduleValidation(list);
                rereadMovedTours(list);
              }}
              onUndo={(prev) => {
                const list = withUiKeys(prev.days);
                daysRef.current = list;
                setDays(list);
                setBudgetTier(prev.tier);
                setBuiltFor((b) => (b ? { ...b, budgetTier: prev.tier } : b));
                setPlanProfile((pp) => (pp ? { ...pp, budgetTier: prev.tier } : pp));
                scheduleValidation(list);
                rereadMovedTours(list);
              }}
            />
          )}

          {/* Автопроверка реалистичности плана (Планер 2.0, этап 2). */}
          {days.length > 0 && (
            <PlanRealismStrip
              report={realismReport}
              swappingDay={realismSwappingDay}
              onSwapDay={(dayNum) => void handleRealismSwapDay(dayNum)}
            />
          )}

          {/* Правка фразой — над днями: что сделано и смета до/после, с отменой. */}
          {days.length > 0 && builtFor && (
            <PhraseEdit<DayPlan> current={phraseCurrent} onApply={applyPhrase} onUndo={undoPhrase} />
          )}

          {/* Days */}
          {days.length > 0 && (
            <div>
              <div className="flex items-center justify-between mb-2">
                <p className="text-[10px] font-bold uppercase tracking-widest text-[var(--text-muted)]">
                  {days.length} {pluralDaysRu(days.length)}
                </p>
                <p className="text-[10px] text-[var(--text-muted)]">
                  {/* Открытый день не заменяют — так и сказано, а не «кликните карту». */}
                  {editingDayId === null
                    ? 'кликните день для редактирования'
                    : (editingDayInfo?.refusalShort ?? 'кликните карту для замены')}
                </p>
              </div>

              <PlannerLodgingProvider days={days} local={(planProfile?.tripOrigin ?? tripOrigin) === 'local'} tier={(planProfile?.budgetTier ?? budgetTier) as 'economy' | 'comfort' | 'premium'}>
              {!dayKit ? <DaysWaiting days={days} /> : <dayKit.List
                values={days}
                onReorder={(newDays) => {
                  const broken = orderProblem(newDays);
                  if (broken) { setEditNote(broken); return; }
                  setEditNote(null);
                  // Пока карточку держат, номер дня — её ключ: номера встанут
                  // по местам, когда карточку отпустят (finishReorder).
                  daysRef.current = newDays;
                  setDays(newDays);
                  setValidation(null);
                  if (validationTimerRef.current) clearTimeout(validationTimerRef.current);
                }}
                className="space-y-1.5"
              >
                {days.map((day, idx) => (
                  <DayCard
                    key={day.uiKey ?? day.day}
                    kit={dayKit}
                    day={day}
                    idx={idx}
                    isEditing={day.day === editingDayId}
                    isConfirmed={confirmedDays.has(day.day)}
                    transport={getTransport(day)}
                    topTour={day.type !== 'activity' ? undefined
                      : day.realTour ? planTourChip(day) ?? undefined : toursPerDay[dayTourKey(day, arrival)]}
                    requestArrival={arrival}
                    requestGuests={(planProfile?.adults ?? adults) + (planProfile?.children ?? childAges).length}
                    flightBadge={dayFrame(day, { arrival: flightArrival, departure: flightDeparture }).badge}
                    isLocked={dayFrame(day).locked}
                    onToggleEdit={toggleEditDay}
                    onTransportChange={setTransport}
                    onShowPartners={(at) => setPartnersModal({ activityType: at })}
                    onAskSeats={(t) => setSeatModal({ tour: t, date: dayDateFrom(arrival, day) })}
                    onDelete={deleteDay}
                    onShowMap={() => setMobileTab('map')}
                    onConfirm={confirmDay}
                    editRefusal={day.day === editingDayId ? (editingDayInfo?.refusalShort ?? null) : null}
                    onDragDone={finishReorder}
                    run={runs.get(day.day)}
                    photo={day.realTour ? dayPhotos[day.realTour.tourId] ?? null : null}
                    placeCard={dayCards[day.day] ?? null}
                    dateLabel={arrival ? dayDateShort(dayDateFrom(arrival, day)) : ''}
                    daylight={planDayDaylight(day, arrival)}
                    extra={(
                      // key по дате: после обмена дней варианты прежней даты не остаются (ревью #3708).
                      <>
                        <DayRealismBadges issues={realismReport.byDay[day.day] ?? []} />
                        <DayRegenerate
                          key={`regen-${day.day}-${planStart ? dayDateFrom(planStart, day) : ''}`}
                          day={day}
                          days={days}
                          date={planStart ? dayDateFrom(planStart, day) : ''}
                          people={planPeople}
                          youngestChild={builtFor && builtFor.children.length > 0 ? Math.min(...builtFor.children) : null}
                          onReplace={replaceSingleDay}
                        />
                        <DayPlanB key={`planb-${planStart ? dayDateFrom(planStart, day) : ''}`} day={day} days={days} people={planPeople}
                          date={planStart ? dayDateFrom(planStart, day) : ''}
                          dateOf={(n) => (planStart ? dayDateShort(planDayDate(planStart, n - 1)) : '')}
                          onPut={putOptionOnDay} onSwap={swapPlanDays} />
                        <DayCompare key={`compare-${planStart ? dayDateFrom(planStart, day) : ''}`} day={day} days={days} people={planPeople}
                          date={planStart ? dayDateFrom(planStart, day) : ''} onPut={putOptionOnDay} />
                        {/* «Где переночевать рядом» — жильё Суточно.ру у мест дня; нет вариантов или выключено — ничего. */}
                        <DayLodgingNearby day={day.day} />
                      </>
                    )}
                    onRef={(el) => {
                      if (el) dayRefs.current.set(day.day, el as HTMLElement);
                      else dayRefs.current.delete(day.day);
                    }}
                  />
                ))}
              </dayKit.List>}
              </PlannerLodgingProvider>

              <SafetyBlock items={safetyBlock(days, recommendation.warnings ?? [])} planItems={splitPlanShape(recommendation.warnings ?? []).aboutPlan.map((w) => w.message)} />

              {editNote && (
                <p role="status" className="px-3 py-2 rounded-lg text-xs font-medium mt-1.5 flex items-start gap-2 bg-[var(--warning)]/10 text-[var(--warning)] border border-[var(--warning)]/20">
                  <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />{editNote}
                </p>
              )}

              {/* AI route validation result */}
              {validation && (
                <div className={`px-3 py-2 rounded-lg text-xs font-medium mt-1.5 ${
                  validation.valid
                    ? 'bg-[var(--success)]/10 text-[var(--success)] border border-[var(--success)]/20'
                    : 'bg-[var(--warning)]/10 text-[var(--warning)] border border-[var(--warning)]/20'
                }`}>
                  <div className="flex items-center gap-2">
                    {validation.valid
                      ? <Check className="w-3.5 h-3.5 shrink-0" />
                      : <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
                    <span>{validation.message.split('\n')[0]}</span>
                  </div>
                  {validation.message.includes('\n') && (
                    <ul className="mt-1.5 ml-5 space-y-0.5 text-[var(--text-secondary)]">
                      {validation.message.split('\n').slice(1).filter(Boolean).map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* Add day */}
              <button type="button" onClick={addDay}
                className="mt-1.5 w-full flex items-center justify-center gap-1.5 py-2 rounded-lg border border-dashed border-[var(--border)] text-[10px] font-medium text-[var(--text-muted)] hover:text-[var(--accent)] hover:border-[var(--accent)] transition-colors">
                <Plus className="w-3.5 h-3.5" />
                Добавить день
              </button>

              {estimate && <div id="plan-estimate" className="scroll-mt-4"><GroupEstimateBlock estimate={estimate} /></div>}
            </div>
          )}

          {extras && (
            <TripExtrasSection load={extras}
              selection={choiceSel}
              onToggleLodging={(key, id) => setChoiceSel((sel) => toggleLodging(sel, key, id))}
              party={{ adults: planProfile?.adults ?? adults, children: planProfile?.children ?? knownChildAges }} />
          )}

          {/* Подробная программа — по кнопке (фича 7): план на экране сразу. */}
          {recommendation.itinerary && (
            <PlanProgram key={recommendation.itinerary + days.length} plain={recommendation.itinerary} body={() => (builtFor ? {
              profile: {
                adults: builtFor.adults, children: [...builtFor.children], fitnessLevel, budgetTier: builtFor.budgetTier,
                ...(builtFor.arrival ? { arrivalDate: builtFor.arrival } : {}), ...(builtFor.departure ? { departureDate: builtFor.departure } : {}),
              },
              zones: recommendation.zones.slice(0, 5).map((z) => ({ zone: z.zone, score: Math.max(0, Math.min(100, Math.round(z.score))) })),
              // Без свободного текста: id тура, типы и числа; названия — из БД на сервере (ревью #3743).
              days: days.slice(0, 40).map((d) => ({
                day: d.day, type: d.type, zone: d.zone,
                ...(/^[a-z_]{1,30}$/.test(d.activityType ?? '') ? { activityType: d.activityType } : {}),
                ...(d.type === 'activity' && d.realTour?.tourId ? { tourId: d.realTour.tourId } : {}),
                ...(d.realPrice ? { realPrice: d.realPrice } : {}),
                ...(d.priceMissing ? { priceMissing: true } : {}),
                ...(() => {
                  const f = (d as { weatherForecast?: { tempMin?: number; tempMax?: number } }).weatherForecast;
                  return f && Number.isFinite(f.tempMin) && Number.isFinite(f.tempMax)
                    ? { temp: { min: f.tempMin as number, max: f.tempMax as number } } : {};
                })(),
              })),
              warnings: (recommendation.warnings ?? []).slice(0, 30).map((w) => ({ type: w.type, severity: w.severity })),
            } : null)} />
          )}

          {/* Confirmation progress + PDF export */}
          {days.length > 0 && (
            <div className="space-y-2">
              {confirmedDays.size > 0 && (
                <div className="flex items-center gap-2 px-1">
                  <div className="flex-1 h-1.5 bg-[var(--border)] rounded-full overflow-hidden">
                    <div className="h-full bg-[var(--success)] rounded-full transition-all duration-300"
                      style={{ width: `${Math.round((confirmedDays.size / days.length) * 100)}%` }} />
                  </div>
                  <span className="text-[10px] font-medium text-[var(--text-muted)] shrink-0">
                    {confirmedDays.size}/{days.length}
                  </span>
                </div>
              )}
              {confirmedDays.size === days.length && days.length > 0 && (
                <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[var(--success)]/10 border border-[var(--success)]/20">
                  <CheckCircle className="w-4 h-4 text-[var(--success)] shrink-0" />
                  <span className="text-xs font-medium text-[var(--success)]">Все дни отмечены вами. Отметки видны только здесь: места и даты подтверждает оператор по заявке.</span>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button type="button" onClick={exportIcs}
                  className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg border border-[var(--border-strong)] text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent-muted)] transition-colors bg-[var(--bg-card)]"
                  data-planner-export-ics>
                  <CalendarDays className="w-4 h-4" />
                  В календарь .ics
                </button>
                <button type="button" onClick={exportPDF}
                  className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg border border-[var(--border)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--accent)] hover:border-[var(--accent)] transition-colors bg-[var(--bg-card)]">
                  <Download className="w-4 h-4" />
                  Скачать PDF маршрута
                </button>
              </div>
              {offlineSaved && (
                <div
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--accent-muted)] px-3 py-1.5 text-[11px] font-semibold text-[var(--text-primary)]"
                  data-planner-offline-badge
                >
                  <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Доступен без сети — копия плана сохранена на этом устройстве
                </div>
              )}
              {/* Взаимная ссылка (22.11): поход — чек-лист и офлайн-карта. */}
              <p className="text-[11px] text-center text-[var(--text-muted)]">
                Идёте в поход сами? <Link href="/planning" className="text-[var(--ocean)] hover:underline">{PLANNING_MENU}</Link>: чек-лист и карта без интернета.
              </p>
            </div>
          )}

          {/* Save trip */}
          {days.length > 0 && (
            <div className="flex gap-2">
              <button
                onClick={saveTrip}
                disabled={saveStatus === 'saving'}
                className={`flex-1 ds-btn py-2.5 font-semibold flex items-center justify-center gap-2 transition-all disabled:opacity-50 ${
                  saveStatus === 'saved'
                    ? 'bg-[var(--success)] border-[var(--success)] text-white'
                    : saveStatus === 'error'
                    ? 'bg-[var(--danger)] border-[var(--danger)] text-[var(--on-danger)]'
                    : 'ds-btn-secondary'
                }`}
              >
                {saveStatus === 'saving' && <Loader className="w-4 h-4 animate-spin" />}
                {saveStatus === 'saved' && <BookmarkCheck className="w-4 h-4" />}
                {saveStatus === 'error' && <AlertTriangle className="w-4 h-4" />}
                {saveStatus === 'idle' && <Save className="w-4 h-4" />}
                {saveStatus === 'saving' ? 'Сохраняем...'
                  : saveStatus === 'saved' ? 'Сохранено'
                  : saveStatus === 'error' ? 'Ошибка'
                  : !initialUserId ? 'Войти и сохранить'
                  : tripId ? 'Обновить маршрут'
                  : 'Сохранить маршрут'}
              </button>
              <button
                onClick={createVoteLink}
                disabled={voteStatus === 'loading'}
                className="ds-btn ds-btn-secondary px-3 py-2.5 flex items-center justify-center gap-1.5 text-xs font-semibold"
                title="Поделиться для голосования компании"
                data-planner-vote-btn
              >
                {voteStatus === 'loading' ? <Loader className="w-4 h-4 animate-spin" /> : <Users className="w-4 h-4" />}
                <span className="hidden sm:inline">Голосование</span>
              </button>
              <button
                onClick={shareTrip}
                disabled={shareStatus === 'loading'}
                className="ds-btn ds-btn-secondary px-3 py-2.5 flex items-center justify-center"
                title="Поделиться маршрутом"
              >
                {shareStatus === 'loading' ? <Loader className="w-4 h-4 animate-spin" /> : <Share2 className="w-4 h-4" />}
              </button>
              {tripId && (
                <a
                  href={`/hub/tourist/trips/${tripId}`}
                  className="ds-btn ds-btn-secondary px-3 py-2.5 flex items-center justify-center"
                  title="Открыть сохранённый маршрут"
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
              )}
            </div>
          )}
          {/* Где лежит план — словами (слово владельца 14.11 «6 хранить в лк»). */}
          {days.length > 0 && tripId && (
            <p className="text-xs text-[var(--text-secondary)]" data-testid="plan-stored-note">
              План лежит в личном кабинете, в «Моих маршрутах». Правки дней сохраняет кнопка «Обновить маршрут».
            </p>
          )}

          {voteStatus === 'error' && voteError && (
            <p role="alert" className="text-xs font-medium text-[#991B1B] bg-[#FEE2E2] border border-[#DC2626] rounded-lg px-3 py-2">
              {voteError}
            </p>
          )}

          {voteStatus === 'done' && voteUrl && (
            <div className="rounded-lg p-4 space-y-2.5 bg-[var(--bg-card)] border border-[var(--border-strong)]" data-planner-vote-card>
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-[var(--accent)] flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" />
                  Голосование друзей
                </p>
                {voteDeadline && (
                  <span className="text-[11px] text-[var(--text-muted)]">до {voteDeadline} (Камчатка)</span>
                )}
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                Отправьте ссылку компании: участники ставят 👍 или 👎 дням без регистрации, а менять план можете только вы.
              </p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={handleVoteCopy}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)]">
                  {voteCopied === true ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {voteCopied === true ? 'Скопировано' : 'Скопировать ссылку'}
                </button>
                <a href={maxShareUrl(voteUrl, formatVoteShareText((recommendation as { title?: string } | null)?.title ?? 'Маршрут по Камчатке', days.length))}
                  target="_blank" rel="noopener noreferrer"
                  className="flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium border border-[var(--border)] bg-[var(--bg-hover)] text-[var(--text-primary)]">
                  <ExternalLink className="w-3.5 h-3.5" />MAX
                </a>
                <a href={telegramShareUrl(voteUrl, formatVoteShareText((recommendation as { title?: string } | null)?.title ?? 'Маршрут по Камчатке', days.length))}
                  target="_blank" rel="noopener noreferrer"
                  className="flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium border border-[var(--border)] bg-[var(--bg-hover)] text-[var(--text-primary)]">
                  <ExternalLink className="w-3.5 h-3.5" />Telegram
                </a>
                {tripId && (
                  <a href={`/hub/tourist/trips/${tripId}`}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium text-[var(--accent)] hover:underline">
                    Итоги голосования →
                  </a>
                )}
              </div>
              <p className="text-[11px] break-all text-[var(--text-muted)] select-all">{voteUrl}</p>
              {voteCopied === 'failed' && (
                <p role="status" className="text-xs text-[#92400E]">Не скопировалось — выделите ссылку выше вручную.</p>
              )}
            </div>
          )}

          {shareStatus === 'done' && shareUrl && (
            <div className="rounded-lg p-4 space-y-3" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
              <p className="text-xs font-bold uppercase tracking-widest" style={{ color: 'var(--text-muted)' }}>Поделиться</p>
              <div className="flex flex-wrap gap-2">
                <button onClick={handleShareCopy}
                  className="flex items-center gap-2 px-3 py-2 rounded-md text-xs font-medium transition-all"
                  style={{ background: 'var(--bg-hover)', color: 'var(--text-primary)', border: '1px solid var(--border)' }}>
                  {shareCopied === true ? <Check className="w-3.5 h-3.5" style={{ color: 'var(--success)' }} /> : <Copy className="w-3.5 h-3.5" />}
                  {shareCopied === true ? 'Скопировано' : 'Копировать ссылку'}
                </button>
                {shareCopied === 'failed' && (
                  <p role="status" className="w-full text-xs" style={{ color: 'var(--warning)' }}>
                    Не скопировалось — выделите ссылку и скопируйте вручную: <span className="break-all select-all" style={{ color: 'var(--text-primary)' }}>{shareUrl}</span>
                  </p>
                )}
                <a href={telegramShareUrl(withReferral(shareUrl, myReferralCode), planShareText)}
                  target="_blank" rel="noopener noreferrer"
                  className="flex items-center gap-2 px-3 py-2 rounded-md text-xs font-medium"
                  style={{ background: 'color-mix(in srgb, var(--ocean) 15%, transparent)', color: 'var(--ocean)', border: '1px solid color-mix(in srgb, var(--ocean) 30%, transparent)' }}
                  /* Отправка плана группе — действие исполнения (словарь steps). */
                  onClick={() => funnelBeacon('plan_sent_to_telegram', tripId ?? undefined)}>
                  <ExternalLink className="w-3.5 h-3.5" />Telegram
                </a>
                <a href={maxShareUrl(withReferral(shareUrl, myReferralCode), planShareText)} target="_blank" rel="noopener noreferrer"
                  className="flex items-center gap-2 px-3 py-2 rounded-md text-xs font-medium"
                  style={{ background: 'color-mix(in srgb, var(--accent) 12%, transparent)', color: 'var(--accent)', border: '1px solid color-mix(in srgb, var(--accent) 25%, transparent)' }}>
                  <ExternalLink className="w-3.5 h-3.5" />MAX
                </a>
              </div>
              <p className="text-xs break-all" style={{ color: 'var(--text-muted)' }}>{shareUrl}</p>
              {/* Ссылка открытая — это сказано словами, а не только видно по
                  адресу (#3347). Что в плане по ссылке есть и чего нет — как
                  отдаёт lib/trips/shared-plan. */}
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                {SHARE_LINK_NOTE}
              </p>
            </div>
          )}

          {contactBlock}
        </>
      )}
    </div>
  );

  const planPanel = (
    <div className="flex flex-col h-full min-h-0">
      <div ref={planScrollRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
        {formOpen || !recommendation ? stepsView : resultsView}
      </div>
      {(formOpen || !recommendation) && stepBar}
    </div>
  );

  // ── Map panel content ──────────────────────────────────────────────────────

  const mapPanel = (
    <div className="relative w-full h-full">
      <LeafletMap
        markers={mapMarkers}
        center={MAP_CENTER}
        zoom={6}
        height="100%"
        className="rounded-none border-0"
        onMarkerClick={handleMarkerClick}
        // Подгонка вида оставляет плашки карты над точками: на телефоне
        // легенда поперёк верха закрывала север края.
        fitClearOf={mapOverlayRef}
        focus={mapFocus}
        bottomInset={days.length > 0 && !selectedRoute ? (editingDayId !== null ? 104 : 72) : 0}
      />

      {/* Дни плана полосой внизу карты (components/planner/PlannerDayStrip). */}
      {days.length > 0 && !selectedRoute && (
        <div className="absolute left-2 right-[4.25rem] bottom-2 lg:left-4 lg:right-4 lg:bottom-3 z-10 pointer-events-none">
          <PlannerDayStrip days={stripDays} activeDay={editingDayId} onPick={pickDayFromStrip} onOpen={openDayFromStrip} />
        </div>
      )}

      {/* Что на карте — словами: замена дня, загрузка/отказ/пусто, легенда зон
          тем же цветом, что пины, и что делать с точкой. */}
      <PlannerMapOverlay
        status={mapStatus}
        refreshing={bgLoading && bgResult?.state === 'ok'}
        legend={mapLegend}
        total={bgRoutes.length}
        partial={bgResult?.state === 'ok' && bgResult.failedTypes.length > 0}
        hasPlan={days.length > 0}
        canReplace={days.some(d => replaceRefusal(days, d) === null)}
        search={mapSearch}
        cardOpen={selectedRoute !== null}
        editing={editingDayInfo ? {
          number: editingDayInfo.number,
          title: editingDayInfo.title,
          refusal: editingDayInfo.refusal,
          sameZone: sameZoneCount(bgRoutes, editingDayInfo.zone),
          dayZone: editingDayInfo.zone,
        } : null}
        onRetry={() => setBgRetry(n => n + 1)}
        onStopEditing={() => setEditingDayId(null)}
        panelRef={overlayColumnRef}
      />

      {/* Карточка маршрута по нажатию на точку. На телефоне — выше подписи
          OpenStreetMap в правом нижнем углу: её закрывать нельзя (лицензия
          тайлов требует, чтобы она была видна). Когда план есть, в том же
          углу висит кнопка чата помощника (CompanionWidget, fixed bottom-6
          right-6, 48 px) — карточка встаёт над ней, иначе кнопка ложилась на
          ссылку «Открыть страницу маршрута».
          Сверху карточку ограничивает низ колонки плашек (overlayBottom):
          прижатая к низу, она на 360×640 закрывала «Повторить». Низ прежний;
          не помещается — карточка прокручивается внутри, а не наезжает. */}
      {selectedRoute && (
        <div
          className={`absolute ${days.length > 0 ? 'bottom-24' : 'bottom-8'} lg:bottom-4 left-4 right-4 lg:right-auto lg:w-80 z-10 flex flex-col justify-end pointer-events-none`}
          style={{ top: overlayBottom }}
        >
          <div className="min-h-0 overflow-y-auto overscroll-contain rounded-lg pointer-events-auto">
            <RouteDetailCard
              route={selectedRoute}
              days={days}
              editingDayId={editingDayId}
              onReplace={dayNum => replaceDay(dayNum, selectedRoute)}
              onAddDay={() => addRouteAsDay(selectedRoute)}
              onClose={() => setSelectedRoute(null)}
            />
          </div>
        </div>
      )}
    </div>
  );

  // ── Layout ──────────────────────────────────────────────────────────────────

  return (
    // Корень экрана начинается ПОД фиксированной шапкой сайта (planner-layout):
    // до 26.09 он стоял с верхнего края окна, и полоса «План / Карта» на
    // телефоне ложилась поверх иконок шапки — поиска, темы, SOS, профиля.
    <div data-planner-root className="flex flex-col"
      style={{ height: '100dvh', minHeight: 500, paddingTop: PLANNER_HEADER_OFFSET, boxSizing: 'border-box' }}>

      {/* Mobile tab bar */}
      <MobileTabBar
        active={mobileTab}
        onChange={setMobileTab}
        editingDay={editingDayInfo}
      />

      {/* Desktop: side-by-side. Mobile: tab-switched */}
      <div className="flex flex-1 min-h-0">

        {/* Map (left on desktop, shown when map tab active on mobile) */}
        <div className={`flex-1 min-h-0 ${mobileTab === 'map' ? 'block' : 'hidden'} lg:block`}>
          {mapPanel}
        </div>

        {/* Plan panel (right on desktop, shown when plan tab active on mobile) */}
        <div className={`w-full lg:w-[460px] xl:w-[500px] shrink-0 min-h-0 flex-col lg:border-l border-[var(--border)] bg-[var(--bg-primary)] ${
          mobileTab === 'plan' ? 'flex' : 'hidden'
        } lg:flex`}>
          {planPanel}
        </div>
      </div>

      {/* Partners modal */}
      {partnersModal && (
        <PartnersModal activityType={partnersModal.activityType} onClose={() => setPartnersModal(null)} />
      )}

      {/* Запрос свободных мест у оператора */}
      {seatModal && (
        <SeatRequestForm
          tour={{ id: seatModal.tour.id, title: seatModal.tour.title }}
          defaultDate={seatModal.date}
          defaultParticipants={adults + childAges.length}
          onClose={() => setSeatModal(null)}
        />
      )}

      {/* Companion widget — available during trip planning */}
      {days.length > 0 && (
        <CompanionWidget days={days} arrival={arrival} departure={departure} />
      )}
    </div>
  );
}
