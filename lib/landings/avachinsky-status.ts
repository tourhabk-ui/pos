/**
 * Живой статус Авачинского вулкана для /voshozhdenie-na-avachinskij-vulkan
 * (объединённый бриф Сыщика и Эскиза, 19.12.2026).
 *
 * Источники — те же серверные слои платформы, что работают на /weather/avachinsky,
 * /svodka и карточках туров:
 *  - погода: loadPlaceWeather(weatherPlaceBySlug('avachinsky'))
 *  - KVERT:  loadVolcanoInput()
 *  - МЧС и закрытия: getCurrentSafetyStatus() + placeClosure / routeClosure
 */
import { loadVolcanoInput, type KvertRow, type VolcanoInput } from '@/lib/kuzmich/volcano-tool';
import { ACC_META, volcanoObservationDate, type AccColor } from '@/lib/services/safety/kvert-vona';
import { loadPlaceWeather, type PlaceWeather } from '@/lib/weather/weather-page';
import { weatherPlaceBySlug } from '@/lib/weather/places';
import { getCurrentSafetyStatus, type CurrentSafetyStatus } from '@/lib/safety/current-status';
import { placeClosure, routeClosure, type RouteClosure } from '@/lib/routes/closures';
import { latestSnapshotIso } from '@/lib/seo/live-page-jsonld';
import { liveDataNote, type LandingLiveData } from '@/lib/landings/live-data-note';
import { recordDateIso } from '@/lib/seo/record-modified';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

export const AVACHINSKY_FALLBACK_DATE = '2026-12-19';
export const AVACHINSKY_KVERT_URL = 'http://kvert.febras.net/volc?lang=ru&name=Avachinsky';

export type AvachinskyKvertColor = 'green' | 'yellow' | 'orange' | 'red' | 'unassigned';
export type AvachinskyAlertTone = 'calm' | 'warning' | 'danger' | 'unknown';

export interface AvachinskyWeatherSummary {
  /** Краткая строка температуры/описания на сегодня, напр. «−12…−7 °C, облачно». */
  summary: string | null;
  /** Высота модели, м (около 2710 м). */
  elevationM: number | null;
  fetchedAt: string | null;
}

export interface AvachinskySafetySummary {
  tone: AvachinskyAlertTone;
  label: string;
  detail: string | null;
}

export interface AvachinskyStatus {
  kvertCode: AvachinskyKvertColor;
  kvertLabel: string;
  kvertObservedDate: string | null;
  hasLiveKvert: boolean;
  weather: AvachinskyWeatherSummary;
  safety: AvachinskySafetySummary;
  dateModified: string;
  /** Живые источники, которые ответили, и их время; null — ни один. */
  liveData: LandingLiveData | null;
}

const AVACHINSKY_RE = /авачинск|avachinsk/i;

function toKvertColor(acc: string | undefined): AvachinskyKvertColor {
  if (acc === 'green' || acc === 'yellow' || acc === 'orange' || acc === 'red') return acc;
  return 'unassigned';
}

function kvertLabelRu(code: AvachinskyKvertColor): string {
  if (code === 'unassigned') return 'код не назначен';
  const meta = ACC_META[code as AccColor];
  return meta ? `${meta.short.toLowerCase()} код` : 'код не назначен';
}

function findAvachinsky(rows: KvertRow[] | null | undefined): KvertRow | null {
  if (!rows || rows.length === 0) return null;
  return rows.find((r) => AVACHINSKY_RE.test(r.place_name ?? '') || AVACHINSKY_RE.test(r.name)) ?? null;
}

function formatTemp(n: number): string {
  const r = Math.round(n);
  if (r < 0) return `−${Math.abs(r)}`;
  if (r > 0) return `+${r}`;
  return '0';
}

function summarizeWeather(w: PlaceWeather | null): AvachinskyWeatherSummary {
  if (!w || w.kind !== 'ok') {
    return { summary: null, elevationM: null, fetchedAt: null };
  }
  const today = w.days[0];
  const parts: string[] = [];
  if (w.now && typeof w.now.temp === 'number' && Number.isFinite(w.now.temp)) {
    parts.push(`${formatTemp(w.now.temp)} °C`);
  } else if (today && typeof today.tempMin === 'number' && typeof today.tempMax === 'number' && Number.isFinite(today.tempMin) && Number.isFinite(today.tempMax)) {
    parts.push(`${formatTemp(today.tempMin)}…${formatTemp(today.tempMax)} °C`);
  }
  if (today?.description) {
    parts.push(today.description.toLowerCase());
  }
  return {
    summary: parts.length > 0 ? parts.join(', ') : null,
    elevationM: w.elevationM ?? 2710,
    fetchedAt: w.fetchedAt,
  };
}

function summarizeSafety(
  safety: CurrentSafetyStatus | null,
  closure: RouteClosure | null,
): AvachinskySafetySummary {
  if (closure) {
    return {
      tone: 'danger',
      label: 'Маршрут закрыт',
      detail: closure.text.slice(0, 140),
    };
  }
  if (!safety) {
    return {
      tone: 'unknown',
      label: 'Статус МЧС не загрузился',
      detail: null,
    };
  }
  const feedTitles = safety.feedTitles ?? [];
  const count = safety.feedCount ?? feedTitles.length;
  if (safety.hasAlert && safety.maxSeverity >= 4) {
    return {
      tone: 'danger',
      label: 'Тревога МЧС по краю',
      detail: safety.topTitle ?? feedTitles[0] ?? null,
    };
  }
  if (count > 0 || (safety.hasAlert && safety.topTitle)) {
    return {
      tone: 'warning',
      label: count > 1 ? `МЧС: ${count} предупреждений` : 'Предупреждение МЧС',
      detail: feedTitles[0] ?? safety.topTitle ?? null,
    };
  }
  return {
    tone: 'calm',
    label: 'Тревог МЧС нет · парк «Налычево»',
    detail: null,
  };
}

export function buildAvachinskyStatus(opts: {
  volcano: VolcanoInput | null;
  weather: PlaceWeather | null;
  safety: CurrentSafetyStatus | null;
  closure: RouteClosure | null;
}): AvachinskyStatus {
  const row = findAvachinsky(opts.volcano?.kvert);
  const kvertCode: AvachinskyKvertColor = row ? toKvertColor(row.acc) : 'green';
  const kvertObservedDate = row?.observed_at ? volcanoObservationDate(row.observed_at) : null;
  const weather = summarizeWeather(opts.weather);
  const safety = summarizeSafety(opts.safety, opts.closure);

  const anyKvertPoll = opts.volcano?.kvert
    ? latestSnapshotIso(...opts.volcano.kvert.map((r) => r.polled_at))
    : null;
  const fallbackIso = recordDateIso(AVACHINSKY_FALLBACK_DATE);
  const dateModified =
    latestSnapshotIso(
      fallbackIso,
      anyKvertPoll,
      weather.fetchedAt,
      opts.safety?.dataUpdatedAt ?? null,
    ) ?? AVACHINSKY_FALLBACK_DATE;

  return {
    kvertCode,
    kvertLabel: kvertLabelRu(kvertCode),
    kvertObservedDate,
    hasLiveKvert: row !== null,
    weather,
    safety,
    dateModified,
    liveData: liveDataNote([
      { name: 'код KVERT', at: row?.polled_at ?? null },
      { name: 'погода', at: weather.fetchedAt },
      { name: 'сводка МЧС', at: opts.safety?.dataUpdatedAt ?? null },
    ]),
  };
}

export async function loadAvachinskyStatus(): Promise<AvachinskyStatus> {
  const weatherPlace = weatherPlaceBySlug('avachinsky');
  const closure =
    routeClosure('voshozhdenie-na-avachinskij-vulkan') ??
    placeClosure('vulkan-avachinskij') ??
    null;

  const [volcano, weather, safety] = await Promise.all([
    loadVolcanoInput().catch((err: unknown) => {
      logSwallowedFailure('avachinsky-status', 'kvert', err);
      return null;
    }),
    weatherPlace
      ? loadPlaceWeather(weatherPlace).catch((err: unknown) => {
          logSwallowedFailure('avachinsky-status', 'weather', err);
          return null;
        })
      : Promise.resolve(null),
    getCurrentSafetyStatus().catch((err: unknown) => {
      logSwallowedFailure('avachinsky-status', 'safety', err);
      return null;
    }),
  ]);

  return buildAvachinskyStatus({ volcano, weather, safety, closure });
}
