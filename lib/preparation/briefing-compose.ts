/**
 * Снимок брифинга собирает СЕРВЕР (проверка пишущих маршрутов 02.12).
 *
 * До этого дня снимок целиком присылало устройство, и сервер писал его в базу
 * как есть: название маршрута, род линии, список «не закрыто» и пять строк
 * без предела длины. Ссылка публичная и создаётся без входа — на странице
 * Ведара с кнопкой 112 можно было показать любой текст («срочно позвоните по
 * номеру…») под видом названия маршрута.
 *
 * Правило: текст на странице брифинга пишет только платформа.
 *  - название и редакция маршрута — из записи маршрута в базе;
 *  - род линии — одно из слов паспорта маршрута; незнакомое слово — «Линия не
 *    проверена»: это и есть «не знаю» этого словаря (§4.0);
 *  - «не закрыто» — только заголовки, которые умеет писать движок подготовки
 *    для этого маршрута; остальное отбрасывается, и вызывающий знает сколько;
 *  - время выхода и возврата, длительность и состав — из проверенных полей
 *    запроса, а не из их копии в снимке;
 *  - время снимка ставит сервер.
 * От устройства остаётся только то, что знает оно одно: состояние полевого
 * пакета, число точек и счёт подготовки — перечислением и числами, не текстом.
 *
 * Тем же правилом снимок собирается и при ЧТЕНИИ ссылки: в базе лежат ссылки,
 * созданные до этого дня, с текстом устройства. Страница получает не то, что
 * записано, а то, что прошло через словари платформы, — название из записи
 * маршрута, длительность и состав из записи плана.
 *
 * Сторож: tests/unit/briefing-share-server-snapshot.test.ts.
 */
import { z } from 'zod';
import { PASSPORT_GRADES, passportGradeLabel } from '@/lib/routes/passport';
import { possibleItemTitles } from './engine';
import { PREP_DOMAINS, type PrepAnswers } from './types';
import { briefingIso, type BriefingSnapshot } from './briefing';

const GRADE_LABELS: ReadonlySet<string> = new Set(PASSPORT_GRADES.map(passportGradeLabel));

/**
 * Больше точек у маршрута не бывает. Предел один на запись и на чтение: в
 * старых снимках число лежит без предела, и страница не должна печатать
 * «1e+21 точек» (находка читателя диффа, 02.12).
 */
export const BRIEFING_MAX_WAYPOINTS = 10_000;

/** То, что знает только устройство. Слова отсюда на страницу попадают лишь через словари платформы. */
export interface DeviceBriefingFacts {
  routeGrade: string;
  waypointsCount: number;
  packReadiness: BriefingSnapshot['packReadiness'];
  preparedDomains: number;
  totalDomains: number;
  openActions: string[];
}

/** Маршрут — из базы. */
export interface RouteBriefingFacts {
  title: string;
  version: number;
  parkName: string | null;
}

/** Поход — из проверенных полей запроса. */
export interface TripBriefingFacts {
  departureAt: string | null;
  returnBy: string | null;
  answers: PrepAnswers;
}

export function composeBriefingSnapshot(
  device: DeviceBriefingFacts,
  route: RouteBriefingFacts,
  trip: TripBriefingFacts,
  now: number = Date.now(),
): { snapshot: BriefingSnapshot; droppedActions: number } {
  const known = possibleItemTitles(route.parkName);
  const openActions = [...new Set(device.openActions.filter((title) => known.has(title)))];
  const totalDomains = Math.min(device.totalDomains, PREP_DOMAINS.length);
  return {
    snapshot: {
      routeTitle: route.title,
      routeVersion: route.version,
      routeGrade: GRADE_LABELS.has(device.routeGrade) ? device.routeGrade : passportGradeLabel('unknown'),
      waypointsCount: Math.min(device.waypointsCount, BRIEFING_MAX_WAYPOINTS),
      departureAt: trip.departureAt,
      // Момент в одном виде: строка, которую прислали, в снимок не идёт.
      returnBy: briefingIso(trip.returnBy),
      duration: trip.answers.duration ?? null,
      party: trip.answers.party ?? null,
      packReadiness: device.packReadiness,
      preparedDomains: Math.min(device.preparedDomains, totalDomains),
      totalDomains,
      openActions,
      takenAt: new Date(now).toISOString(),
    },
    droppedActions: new Set(device.openActions.filter((title) => !known.has(title))).size,
  };
}

const PACK_READINESS = ['ready', 'partial', 'not_ready', 'unknown'] as const;

/**
 * Что сервер берёт из записанного снимка при чтении ссылки: числа,
 * перечисление, слова для словарей и время возврата. Остальные поля снимка
 * (название, длительность, состав, время снимка) не читаются вовсе — у них
 * есть источник надёжнее.
 */
const StoredDeviceSchema = z.object({
  routeGrade: z.string(),
  waypointsCount: z.number().int().min(0),
  packReadiness: z.enum(PACK_READINESS),
  preparedDomains: z.number().int().min(0),
  totalDomains: z.number().int().min(0),
  openActions: z.array(z.string()),
  returnBy: z.string().nullable().optional(),
});

/**
 * Снимок из базы → факты устройства и время возврата как записано; null —
 * снимок не той формы. К моменту время приводит сборщик: старое время без
 * пояса он читает как камчатское, нечитаемое превращает в «не указано».
 */
export function readStoredSnapshot(stored: unknown): { device: DeviceBriefingFacts; returnBy: string | null } | null {
  const parsed = StoredDeviceSchema.safeParse(stored);
  if (!parsed.success) return null;
  const { returnBy, ...device } = parsed.data;
  return { device, returnBy: returnBy ?? null };
}

const DURATIONS = ['under_4h', 'day', 'overnight', 'multi_day'] as const;
const PARTIES = ['solo', 'group', 'guided'] as const;

/** Длительность и состав из записи плана: только известные значения, иное — «не указано». */
export function planAnswers(durationType: string | null, partySize: string | null): PrepAnswers {
  return {
    duration: DURATIONS.find((d) => d === durationType),
    party: PARTIES.find((x) => x === partySize),
  };
}
