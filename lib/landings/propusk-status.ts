/**
 * Живой статус для /propusk-ustoj-m-vilyuchinskij-pereval (19.12.2026,
 * объединённый бриф Сыщика и Эскиза):
 *  - режим проезда через п. Термальный по пропускам «Устой-М» (без выдуманного
 *    статуса самой дороги);
 *  - статус маршрутов парка «Вилючинский» и МЧС из серверных слоёв платформы;
 *  - погода в районе перевала (/weather/mutnovsky — ближайшая горная точка);
 *  - HowTo JSON-LD по 4 подтверждённым шагам оформления.
 */
import { loadPlaceWeather, type PlaceWeather } from '@/lib/weather/weather-page';
import { weatherPlaceBySlug } from '@/lib/weather/places';
import { getCurrentSafetyStatus, type CurrentSafetyStatus } from '@/lib/safety/current-status';
import { placeClosure, routeClosure, type RouteClosure } from '@/lib/routes/closures';
import { latestSnapshotIso } from '@/lib/seo/live-page-jsonld';
import { liveDataNote, type LandingLiveData } from '@/lib/landings/live-data-note';
import { recordDateIso } from '@/lib/seo/record-modified';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

export const PROPUKS_FALLBACK_DATE = '2026-12-19';
export const PROPUKS_USTOY_URL = 'https://www.ustoym.ru/ustoy-m';

export type PropuskAlertTone = 'calm' | 'warning' | 'danger' | 'unknown';

export interface PropuskWeatherSummary {
  summary: string | null;
  elevationM: number | null;
  fetchedAt: string | null;
  staleSince: string | null;
}

export interface PropuskParkSafetySummary {
  tone: PropuskAlertTone;
  label: string;
  detail: string | null;
}

export interface PropuskStatus {
  roadPermitLabel: string;
  roadPermitSource: string;
  parkSafety: PropuskParkSafetySummary;
  weather: PropuskWeatherSummary;
  dateModified: string;
  /** Живые источники, которые ответили, и их время; null — ни один. */
  liveData: LandingLiveData | null;
}

function formatTemp(n: number): string {
  const r = Math.round(n);
  if (r < 0) return `−${Math.abs(r)}`;
  if (r > 0) return `+${r}`;
  return '0';
}

function summarizeWeather(w: PlaceWeather | null): PropuskWeatherSummary {
  if (!w || w.kind !== 'ok') {
    return { summary: null, elevationM: null, fetchedAt: null, staleSince: null };
  }
  const today = w.days[0];
  const parts: string[] = [];
  if (w.now && typeof w.now.temp === 'number' && Number.isFinite(w.now.temp)) {
    parts.push(`${formatTemp(w.now.temp)} °C`);
  } else if (
    today
    && typeof today.tempMin === 'number'
    && typeof today.tempMax === 'number'
    && Number.isFinite(today.tempMin)
    && Number.isFinite(today.tempMax)
  ) {
    parts.push(`${formatTemp(today.tempMin)}…${formatTemp(today.tempMax)} °C`);
  }
  if (today?.description) {
    parts.push(today.description.toLowerCase());
  }
  return {
    summary: parts.length > 0 ? parts.join(', ') : null,
    elevationM: w.elevationM ?? null,
    fetchedAt: w.fetchedAt,
    staleSince: w.staleSince ?? null,
  };
}

function summarizeParkSafety(
  safety: CurrentSafetyStatus | null,
  closure: RouteClosure | null,
): PropuskParkSafetySummary {
  if (closure) {
    return {
      tone: 'danger',
      label: 'Маршрут парка закрыт',
      detail: closure.text.slice(0, 140),
    };
  }
  if (!safety) {
    return {
      tone: 'warning',
      label: 'Маршруты парка «Вилючинский» закрыты на межсезонье (новость парка от 02.11.2026)',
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
      label: count > 1 ? `МЧС: ${count} предупреждений · парк закрыт на межсезонье (02.11.2026)` : 'Предупреждение МЧС · парк закрыт на межсезонье (02.11.2026)',
      detail: feedTitles[0] ?? safety.topTitle ?? null,
    };
  }
  return {
    tone: 'calm',
    label: 'Маршруты парка «Вилючинский» закрыты на межсезонье (02.11.2026) · тревог МЧС нет',
    detail: null,
  };
}

export function buildPropuskStatus(opts: {
  weather: PlaceWeather | null;
  safety: CurrentSafetyStatus | null;
  closure: RouteClosure | null;
}): PropuskStatus {
  const weather = summarizeWeather(opts.weather);
  const parkSafety = summarizeParkSafety(opts.safety, opts.closure);

  const fallbackIso = recordDateIso(PROPUKS_FALLBACK_DATE);
  const dateModified =
    latestSnapshotIso(
      fallbackIso,
      weather.fetchedAt,
      opts.safety?.dataUpdatedAt ?? null,
    ) ?? PROPUKS_FALLBACK_DATE;

  return {
    roadPermitLabel: 'Проезд от п. Термальный к перевалу — по пропускам «Устой-М» с 15.07.2026',
    roadPermitSource: 'Кам 24 · ustoym.ru, проверено 19.12.2026',
    parkSafety,
    weather,
    dateModified,
    liveData: liveDataNote([
      { name: 'погода', at: weather.fetchedAt },
      { name: 'сводка МЧС', at: opts.safety?.dataUpdatedAt ?? null },
    ]),
  };
}

export async function loadPropuskStatus(): Promise<PropuskStatus> {
  const mutnovsky = weatherPlaceBySlug('mutnovsky');
  const closure =
    routeClosure('vilyuchinskij-pereval-marshrut') ??
    placeClosure('vilyuchinskij-pereval') ??
    null;
  const [weather, safety] = await Promise.all([
    mutnovsky
      ? loadPlaceWeather(mutnovsky).catch((err: unknown) => {
          logSwallowedFailure('propusk-status', 'weather', err);
          return null;
        })
      : Promise.resolve(null),
    getCurrentSafetyStatus().catch((err: unknown) => {
      logSwallowedFailure('propusk-status', 'safety', err);
      return null;
    }),
  ]);

  return buildPropuskStatus({
    weather,
    safety,
    closure,
  });
}

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vedarai.ru';

/** HowTo JSON-LD по 4 подтверждённым шагам оформления пропуска «Устой-М». */
export function propuskHowToJsonLd(): Record<string, unknown> {
  const pageUrl = `${SITE}/propusk-ustoj-m-vilyuchinskij-pereval`;
  return {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name: 'Как оформить пропуск «Устой-М» на Вилючинский перевал',
    description: 'Пошаговый порядок получения пропуска ООО «Устой-М» для проезда от посёлка Термальный к Вилючинскому перевалу.',
    inLanguage: 'ru',
    step: [
      {
        '@type': 'HowToStep',
        position: 1,
        name: 'Скачайте бланки на сайте «Устой-М»',
        text: 'Откройте на сайте ustoym.ru раздел документов для проезда по дороге «п. Термальный — Вилючинский перевал» и скачайте пакет: «Расписка 2026», «Регламент» и «Обязательство».',
        url: PROPUKS_USTOY_URL,
      },
      {
        '@type': 'HowToStep',
        position: 2,
        name: 'Заполните бланки и соберите копии документов',
        text: 'Заполните заявку/расписку и обязательство, приложите документ, удостоверяющий личность, и заверенную копию документа о праве пользоваться транспортным средством (для туроператоров — копию лицензии на перевозку пассажиров).',
        url: `${pageUrl}#kak-oformit-propusk`,
      },
      {
        '@type': 'HowToStep',
        position: 3,
        name: 'Отправьте пакет документов на почту подрядчика',
        text: 'Отправьте заполненный пакет на электронную почту Propusk@ustoy-m.ru (на сайте также указан общий адрес ustoym@yandex.ru). При неполном пакете по пункту 2.9 регламента заявку могут оставить без рассмотрения.',
        url: `${pageUrl}#kak-oformit-propusk`,
      },
      {
        '@type': 'HowToStep',
        position: 4,
        name: 'Подайте документы заранее и уточните режим проезда',
        text: 'По регламенту 2023 года документы подавали за 2 рабочих дня до поездки. Перед выездом уточните действующие сроки, окна проезда и сезонный режим по телефону «Устой-М» +7 (4152) 305-307.',
        url: `${pageUrl}#v-kakoe-vremya-mozhno-proehat`,
      },
    ],
  };
}
