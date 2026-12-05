/**
 * `WebPage.dateModified` живых страниц — время СНИМКА данных (Сыщик, 05.12;
 * слово владельца «да на невидимые правки»). Образец — /flights
 * (lib/seo/flights-about: `board.fetchedAt`).
 *
 * Повод. Живые страницы /safety, /weather, /svodka, /safety/incidents не
 * говорили поисковикам и ИИ, когда обновлялись их данные: у /safety в разметке
 * стояло 2026-11-23 (дата ТЕКСТА статьи, а лента живая), у остальных даты не
 * было вовсе.
 *
 * Правила (они же правила тестов):
 *  1. Дата — только из поля самих данных: время опроса источника, снимка,
 *     пересчёта. Время запроса и сборки страницы (`new Date()`, `Date.now()`,
 *     `generatedAt`, `updatedAt` сейсмоленты — он «равен моменту сборки
 *     ответа») сюда не попадает никогда.
 *  2. Снимка нет, источник не ответил или данные устарели — узла и поля нет.
 *     «Не знаем» честнее, чем «обновлено сейчас» (§4.0).
 *  3. Только разметка: ни видимого текста, ни `<time>`, ни вёрстки (видимое
 *     абсолютное время — отдельная задача дизайнера).
 *
 * Модуль чистый: ни базы, ни сети, ни часов.
 */

import { webPageModifiedJsonLd } from '@/lib/seo/record-modified';
import type { PlaceWeather } from '@/lib/weather/weather-page';
import type { SafetyLiveData } from '@/app/_home/data';

const PG_TZ = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)([+-]\d{2})(?::?(\d{2}))?$/;

/**
 * Момент из ISO-строки, Date или текста timestamptz из PostgreSQL
 * («2026-12-05 16:00:00.123+03»). Последний приводится к ISO вручную: не
 * всякий движок разбирает смещение из двух цифр. Строка без пояса — не момент
 * (стенное время без зоны мы не угадываем): null.
 */
export function parseSnapshot(v: string | Date | null | undefined): Date | null {
  if (v == null || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  const m = PG_TZ.exec(v.trim());
  const iso = m ? `${m[1]}T${m[2]}${m[3]}:${m[4] ?? '00'}` : v.trim();
  if (!m && !/(Z|[+-]\d{2}:?\d{2})$/i.test(iso)) return null; // без пояса — не момент
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Самое позднее из времён снимков в ISO UTC; нет ни одного — null. */
export function latestSnapshotIso(...values: Array<string | Date | null | undefined>): string | null {
  let max: number | null = null;
  for (const v of values) {
    const d = parseSnapshot(v);
    if (d && (max === null || d.getTime() > max)) max = d.getTime();
  }
  return max === null ? null : new Date(max).toISOString();
}

export interface LiveWebPageInput {
  url: string;
  name: string;
  /** Время снимка (ISO); null — снимка нет. */
  snapshotAt: string | null;
  /** Свой `@id`, если на WebPage уже ссылается другой узел (см. WebPageModifiedInput.id). */
  id?: string | null;
  mainEntityId?: string | null;
}

/** Узел WebPage со временем снимка; null — снимка нет, узел не нужен. */
export function liveWebPageJsonLd(input: LiveWebPageInput): Record<string, unknown> | null {
  const at = parseSnapshot(input.snapshotAt);
  if (!at) return null;
  return webPageModifiedJsonLd({
    url: input.url,
    name: input.name,
    dateModified: at,
    id: input.id,
    mainEntityId: input.mainEntityId,
  });
}

/**
 * /weather: время получения прогноза (на странице — «Прогноз получен … по
 * Камчатке»). Запасной прогноз при отказе Open-Meteo (`staleSince`) и отказ —
 * не снимок: страница сама не называет их временем получения.
 */
export function weatherSnapshotIso(selected: PlaceWeather): string | null {
  return selected.kind === 'ok' && !selected.staleSince ? latestSnapshotIso(selected.fetchedAt) : null;
}

/**
 * /safety: когда мы последний раз спрашивали источники — те же два времени,
 * что страница печатает у вулканов («спросили …») и у сейсмики («обновлено …»).
 * `seismic.updatedAt` не берём: он равен моменту сборки ответа.
 */
export function safetySnapshotIso(live: SafetyLiveData | null | undefined): string | null {
  if (!live) return null;
  return latestSnapshotIso(live.volcanoes?.checkedAt, live.seismic?.checkedAt);
}
