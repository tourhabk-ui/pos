/**
 * lib/planner/validate-plan.ts — детерминированная автопроверка реалистичности плана
 * (Планер Ведара 2.0, этап 2).
 *
 * Проверяет живой план без задержки на сеть по данным Ведара:
 *  1) Время в пути между зонами и точками (ZONE_GRAPH + расстояние > 180 км без вертолёта);
 *  2) Закрытия вулканов, предупреждения МЧС и ограничения безопасности;
 *  3) Сезонность и плотный риск по погоде (несколько погодозависимых дней подряд);
 *  4) Дубли туров и мест в разных днях;
 *  5) Дни операторов без указанной цены.
 */
import { ZONE_GRAPH } from './zone-graph';
import { ZONE_NAMES, normalizeActivity, type ZoneId } from './constants';
import { weatherDayKind } from './weather-plan-b';
import { isMultiDayTourDay } from './day-options';

export type RealismSeverity = 'critical' | 'warning' | 'info';
export type RealismIssueCode =
  | 'safety_closure'
  | 'drive_time'
  | 'season_weather'
  | 'duplicate'
  | 'unpriced';

export interface RealismIssue {
  id: string;
  code: RealismIssueCode;
  severity: RealismSeverity;
  day?: number;
  title: string;
  detail: string;
  /** Можно предложить замену дня в один тап. */
  canSwapDay: boolean;
}

export interface RealismDayInput {
  day: number;
  type: string;
  zone: string;
  title: string;
  activityType: string;
  coords?: [number, number] | null;
  defaultTransport?: string;
  priceFrom?: number;
  priceTo?: number;
  realPrice?: number;
  priceMissing?: string;
  activityMode?: 'operator' | 'self' | 'open';
  placeHref?: string | null;
  dayWarnings?: readonly string[];
  realTour?: {
    tourId: string;
    weatherDependent?: boolean;
  } | null;
}

export interface PlanRealismReport {
  status: 'ok' | 'warning' | 'critical';
  issues: RealismIssue[];
  counts: { critical: number; warning: number; info: number; total: number };
  byDay: Record<number, RealismIssue[]>;
}

const CLOSURE_RE = /закрыт|запрещ|опасн|мчс|извержен|пепел|пеплопад|лавин|шторм|эвакуац/i;
const SUMMER_ONLY_ACTIVITIES = new Set(['boat_trip', 'sea', 'surfing', 'rafting', 'kayaking']);
const VOLCANO_CLIMB_RE = /восхожден|вулкан|мутновск|горел|авачинск|ключевск|толбачик/i;
const OFF_SEASON_MONTHS = new Set([11, 12, 1, 2, 3, 4]);

function isZoneId(z: string): z is ZoneId {
  return z in ZONE_GRAPH;
}

function validCoords(c: [number, number] | null | undefined): c is [number, number] {
  return Array.isArray(c) && c.length === 2
    && Number.isFinite(c[0]) && Number.isFinite(c[1])
    && c[0] >= 50 && c[0] <= 62 && c[1] >= 154 && c[1] <= 166;
}

/** Расстояние по прямой между двумя точками Камчатки, км. */
export function haversineKm(a: [number, number], b: [number, number]): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const lat1 = toRad(a[0]);
  const lat2 = toRad(b[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function monthOfDay(arrivalDate: string | null | undefined, dayNum: number): number | null {
  if (!arrivalDate || !/^\d{4}-\d{2}-\d{2}/.test(arrivalDate)) return null;
  const ms = Date.parse(`${arrivalDate.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  const dt = new Date(ms + Math.max(0, dayNum - 1) * 86_400_000);
  return dt.getUTCMonth() + 1;
}

function normTitle(s: string): string {
  return s.toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z0-9]+/gi, ' ').trim();
}

export function validatePlanRealism(input: {
  days: readonly RealismDayInput[];
  arrivalDate?: string | null;
  planWarnings?: readonly { message: string; severity?: string }[];
  transportByDay?: Readonly<Record<number, string>>;
}): PlanRealismReport {
  const { days, arrivalDate, planWarnings = [], transportByDay = {} } = input;
  const issues: RealismIssue[] = [];
  const seenIds = new Set<string>();

  const push = (issue: RealismIssue) => {
    if (seenIds.has(issue.id)) return;
    seenIds.add(issue.id);
    issues.push(issue);
  };

  // Предвычисление продолжений многодневных туров, чтобы не считать их дублями.
  const multiDayFirstByTour = new Map<string, number>();
  for (const d of days) {
    if (d.realTour?.tourId && !multiDayFirstByTour.has(d.realTour.tourId)) {
      multiDayFirstByTour.set(d.realTour.tourId, d.day);
    }
  }

  // 1. Проверка каждого дня: закрытия/МЧС, сезонность, отсутствие цены.
  const seenTourDay = new Map<string, number>();
  const seenHrefDay = new Map<string, number>();
  const seenTitleDay = new Map<string, number>();
  let weatherStreak = 0;

  for (let i = 0; i < days.length; i++) {
    const d = days[i]!;
    const prev = i > 0 ? days[i - 1]! : null;
    const isLocked = d.type === 'arrival' || d.type === 'departure';
    const isMultiContinuation = Boolean(
      d.realTour?.tourId && prev?.realTour?.tourId === d.realTour.tourId,
    );
    const canSwap = !isLocked && d.type === 'activity' && !isMultiDayTourDay(days as never[], d as never);

    // 1a. Закрытия вулканов и предупреждения МЧС.
    const closureWarn = (d.dayWarnings ?? []).find((w) => CLOSURE_RE.test(w));
    if (closureWarn) {
      push({
        id: `closure-day-${d.day}`,
        code: 'safety_closure',
        severity: 'critical',
        day: d.day,
        title: `День ${d.day}: ограничение или закрытие`,
        detail: closureWarn,
        canSwapDay: canSwap,
      });
    }

    // 1b. Время в пути между соседними днями.
    if (prev && d.type !== 'travel' && prev.type !== 'travel' && !isMultiContinuation) {
      const transport = transportByDay[d.day] ?? d.defaultTransport ?? 'jeep';
      if (d.zone !== prev.zone && isZoneId(prev.zone) && isZoneId(d.zone)) {
        const edge = ZONE_GRAPH[prev.zone]?.[d.zone];
        if (edge && transport !== 'helicopter') {
          if (edge.travelHours !== null && edge.travelHours >= 5) {
            push({
              id: `drive-zone-${d.day}`,
              code: 'drive_time',
              severity: 'warning',
              day: d.day,
              title: `День ${d.day}: долгий переезд (~${edge.travelHours} ч)`,
              detail: `Переход «${ZONE_NAMES[prev.zone]} → ${ZONE_NAMES[d.zone]}» занимает около ${edge.travelHours} ч на дороге (${edge.distanceKm} км) без отдельного дня переезда.`,
              canSwapDay: canSwap,
            });
          } else if (edge.travelHours === null && edge.needsTravelDay) {
            push({
              id: `drive-noroad-${d.day}`,
              code: 'drive_time',
              severity: 'warning',
              day: d.day,
              title: `День ${d.day}: нет прямой автодороги между зонами`,
              detail: `Между «${ZONE_NAMES[prev.zone]}» и «${ZONE_NAMES[d.zone]}» (${edge.distanceKm} км) обычно нужен вертолёт или отдельный день логистики.`,
              canSwapDay: canSwap,
            });
          }
        }
      } else if (transport !== 'helicopter' && validCoords(prev.coords) && validCoords(d.coords)) {
        const distKm = Math.round(haversineKm(prev.coords, d.coords));
        if (distKm >= 180) {
          const estHours = Math.max(5, Math.round(distKm / 45));
          push({
            id: `drive-dist-${d.day}`,
            code: 'drive_time',
            severity: 'warning',
            day: d.day,
            title: `День ${d.day}: большой перегон (~${estHours} ч в пути)`,
            detail: `Расстояние от точки дня ${prev.day} — около ${distKm} км по прямой; дорога съест большую часть дня.`,
            canSwapDay: canSwap,
          });
        }
      }
    }

    // 1c. Сезонность и погодный риск.
    const month = monthOfDay(arrivalDate, d.day);
    const normAct = normalizeActivity(d.activityType);
    if (d.type === 'activity' && month !== null && OFF_SEASON_MONTHS.has(month)) {
      if (SUMMER_ONLY_ACTIVITIES.has(normAct)) {
        push({
          id: `season-summer-${d.day}`,
          code: 'season_weather',
          severity: 'warning',
          day: d.day,
          title: `День ${d.day}: сезонный риск (месяц ${month})`,
          detail: `Активность «${d.title}» обычно проводится в тёплый сезон; зимой и в межсезонье возможны отмены.`,
          canSwapDay: canSwap,
        });
      } else if (VOLCANO_CLIMB_RE.test(d.title) && normAct === 'volcano' && (month === 12 || month === 1 || month === 2 || month === 3)) {
        push({
          id: `season-volcano-${d.day}`,
          code: 'season_weather',
          severity: 'warning',
          day: d.day,
          title: `День ${d.day}: зимний склон вулкана`,
          detail: `В зимние месяцы восхождения зависят от лавинной обстановки и погоды — держите запасной день или замените на зимний вариант.`,
          canSwapDay: canSwap,
        });
      }
    }

    const wKind = weatherDayKind({ type: d.type, activityType: d.activityType, title: d.title });
    const weatherSensitive = Boolean(wKind || d.realTour?.weatherDependent);
    if (weatherSensitive) {
      weatherStreak += 1;
      if (weatherStreak === 3) {
        push({
          id: `weather-streak-${d.day}`,
          code: 'season_weather',
          severity: 'info',
          day: d.day,
          title: `Дни ${d.day - 2}–${d.day}: три погодозависимых дня подряд`,
          detail: 'При непогоде выезды могут сдвинуться — добавьте резервный день или План Б.',
          canSwapDay: canSwap,
        });
      }
    } else {
      weatherStreak = 0;
    }

    // 1d. Дубли туров, мест и названий.
    if (d.type === 'activity' && !isMultiContinuation) {
      if (d.realTour?.tourId) {
        const firstDay = seenTourDay.get(d.realTour.tourId);
        if (firstDay !== undefined) {
          push({
            id: `dup-tour-${d.day}`,
            code: 'duplicate',
            severity: 'warning',
            day: d.day,
            title: `День ${d.day}: повтор тура из дня ${firstDay}`,
            detail: `Тур «${d.title}» уже стоит в дне ${firstDay}. Лучше заменить один из дней.`,
            canSwapDay: canSwap,
          });
        } else {
          seenTourDay.set(d.realTour.tourId, d.day);
        }
      } else if (d.placeHref) {
        const key = d.placeHref.trim();
        const firstDay = seenHrefDay.get(key);
        if (firstDay !== undefined) {
          push({
            id: `dup-place-${d.day}`,
            code: 'duplicate',
            severity: 'warning',
            day: d.day,
            title: `День ${d.day}: повтор места из дня ${firstDay}`,
            detail: `Место «${d.title}» уже есть в дне ${firstDay}.`,
            canSwapDay: canSwap,
          });
        } else {
          seenHrefDay.set(key, d.day);
        }
      } else {
        const tn = normTitle(d.title);
        if (tn && !/свободный день|отдых|прил[её]т|вылет/.test(tn)) {
          const firstDay = seenTitleDay.get(tn);
          if (firstDay !== undefined) {
            push({
              id: `dup-title-${d.day}`,
              code: 'duplicate',
              severity: 'warning',
              day: d.day,
              title: `День ${d.day}: повтор программы из дня ${firstDay}`,
              detail: `«${d.title}» уже запланировано в дне ${firstDay}.`,
              canSwapDay: canSwap,
            });
          } else {
            seenTitleDay.set(tn, d.day);
          }
        }
      }
    }

    // 1e. Позиции операторов без цены.
    const isOperatorDay = d.type === 'activity' && (d.activityMode === 'operator' || Boolean(d.realTour));
    const hasPrice = (typeof d.realPrice === 'number' && d.realPrice > 0)
      || (typeof d.priceFrom === 'number' && d.priceFrom > 0)
      || (typeof d.priceTo === 'number' && d.priceTo > 0);
    if (isOperatorDay && !isMultiContinuation && (Boolean(d.priceMissing) || !hasPrice)) {
      push({
        id: `unpriced-day-${d.day}`,
        code: 'unpriced',
        severity: 'info',
        day: d.day,
        title: `День ${d.day}: цена не указана`,
        detail: d.priceMissing || `Для «${d.title}» нет расчётной цены — точную стоимость подтвердит оператор.`,
        canSwapDay: false,
      });
    }
  }

  // 2. Общие предупреждения плана о закрытиях/МЧС.
  for (let i = 0; i < planWarnings.length; i++) {
    const w = planWarnings[i]!;
    if (CLOSURE_RE.test(w.message)) {
      push({
        id: `plan-closure-${i}`,
        code: 'safety_closure',
        severity: w.severity === 'critical' ? 'critical' : 'warning',
        title: 'Ограничение по безопасности на маршруте',
        detail: w.message,
        canSwapDay: false,
      });
    }
  }

  // Сортировка: critical → warning → info.
  const rank: Record<RealismSeverity, number> = { critical: 0, warning: 1, info: 2 };
  issues.sort((a, b) => rank[a.severity] - rank[b.severity] || (a.day ?? 999) - (b.day ?? 999));

  const byDay: Record<number, RealismIssue[]> = {};
  let critical = 0;
  let warning = 0;
  let info = 0;

  for (const issue of issues) {
    if (issue.severity === 'critical') critical += 1;
    else if (issue.severity === 'warning') warning += 1;
    else info += 1;
    if (typeof issue.day === 'number') {
      (byDay[issue.day] ??= []).push(issue);
    }
  }

  const status: PlanRealismReport['status'] = critical > 0
    ? 'critical'
    : warning > 0
    ? 'warning'
    : 'ok';

  return {
    status,
    issues,
    counts: { critical, warning, info, total: issues.length },
    byDay,
  };
}
