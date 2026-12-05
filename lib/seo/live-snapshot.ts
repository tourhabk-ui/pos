/**
 * Время СНИМКА данных у живых страниц — для lastmod в sitemap (Сыщик, 05.12;
 * слово владельца «да на невидимые правки»).
 *
 * Повод. У 18 адресов карты сайта `lastmod` был `new Date()`: на каждом запросе
 * «изменено сейчас». Google берёт lastmod, только если он «последовательно и
 * проверяемо точен», Bing пишет то же самое; постоянное «сейчас» учит поисковик
 * не верить датам всей карты, а это бьёт и по местам, и по турам. Это же
 * противоречило правилу репозитория (lib/seo/record-modified.ts: «время запроса
 * не подставляем»).
 *
 * Правило здесь: lastmod = момент, когда данные страницы последний раз
 * реально получены или изменены. Время запроса не подставляется НИКОГДА. Не
 * знаем времени — `null`, и в карте у адреса нет `<lastmod>`: «не знаю»
 * честнее, чем «изменено сейчас» (§4.0).
 *
 * Откуда время (всё читается из базы или памяти процесса, к чужим сайтам
 * sitemap не ходит):
 *  - приём обстановки — `lastIngestAt` (agent_run_history, последний успешный
 *    прогон `safety-ingest`); тот же момент стоит у сейсмики на /safety;
 *  - опрос KVERT — `MAX(volcano_status.updated_at)`; тот же момент на /safety
 *    называется «спросили»;
 *  - статус мест — `MAX(location_real_time_status.updated_at)`; это «обновлено»
 *    на главной и время пересчёта на /safety/incidents;
 *  - прогноз погоды — `MAX(weather_forecast_last_good.fetched_at)` по ключам
 *    семидневного горизонта (его пишет каждый удачный запрос к Open-Meteo);
 *  - табло Елизово — снимок из памяти процесса (`peekPkcBoardFetchedAt`).
 */

import { pool } from '@/lib/db-pool';
import { lastIngestAt } from '@/lib/safety/ingest-run';
import { isoUtcSql } from '@/lib/db/timestamp-iso';
import { peekPkcBoardFetchedAt } from '@/lib/flights/pkc-board';
import { WEATHER_PAGE_DAYS } from '@/lib/weather/weather-page';
import { BLOG_DIGEST_SCOPE_SQL } from '@/lib/blog/digest-scope';
import { PERMIT_GUIDE_DATE } from '@/lib/seo/permit-guide';

export interface LiveSnapshotTimes {
  /** Последний успешный прогон приёма обстановки. */
  alertsIntake: Date | null;
  /** Последний опрос KVERT. */
  volcanoPoll: Date | null;
  /** Последний пересчёт статуса мест. */
  placeStatus: Date | null;
  /** Последний удачный прогноз Open-Meteo для страницы погоды. */
  forecast: Date | null;
  /** Последний снимок табло аэропорта. */
  board: Date | null;
  /** Самый свежий материал блога. */
  blogDigest: Date | null;
}

const EMPTY: LiveSnapshotTimes = {
  alertsIntake: null, volcanoPoll: null, placeStatus: null, forecast: null, board: null, blogDigest: null,
};

/** Дата из строки или Date; мусор и пусто — null. */
export function toDateOrNull(v: string | Date | null | undefined): Date | null {
  if (v == null || v === '') return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Самая поздняя из дат; все пусты — null. Времени запроса здесь нет. */
export function latestOf(...dates: Array<Date | null | undefined>): Date | null {
  let max: number | null = null;
  for (const d of dates) {
    if (!d) continue;
    const t = d.getTime();
    if (!Number.isNaN(t) && (max === null || t > max)) max = t;
  }
  return max === null ? null : new Date(max);
}

async function readOne<T>(name: string, run: () => Promise<T | null>): Promise<T | null> {
  try {
    return await run();
  } catch (err) {
    // Ловить можно, молчать нельзя (§4.0): имя чтения — в лог, времени нет.
    console.error('[sitemap] время снимка не прочитано:', name, err instanceof Error ? err.message : err);
    return null;
  }
}

/** Все времена снимков одним проходом; каждое читается отдельно, отказ одного не гасит остальные. */
export async function loadLiveSnapshotTimes(): Promise<LiveSnapshotTimes> {
  const [alertsIntake, volcanoPoll, placeStatus, forecast, blogDigest] = await Promise.all([
    readOne('приём обстановки', async () => toDateOrNull(await lastIngestAt())),
    readOne('опрос KVERT', async () => {
      const { rows } = await pool.query<{ at: Date | string | null }>(`SELECT MAX(updated_at) AS at FROM volcano_status`);
      return toDateOrNull(rows?.[0]?.at);
    }),
    readOne('статус мест', async () => {
      const { rows } = await pool.query<{ at: string | null }>(
        `SELECT ${isoUtcSql('MAX(updated_at)')} AS at FROM location_real_time_status`,
      );
      return toDateOrNull(rows?.[0]?.at);
    }),
    readOne('прогноз погоды', async () => {
      // Ключ — «широта,долгота,горизонт» (lib/planner/intelligence); у страницы
      // погоды горизонт WEATHER_PAGE_DAYS. Запас живёт сутки, старее его
      // удаляет уборка, поэтому «нет строк» — это «давно не получали».
      const { rows } = await pool.query<{ at: Date | string | null }>(
        `SELECT MAX(fetched_at) AS at FROM weather_forecast_last_good WHERE cache_key LIKE $1`,
        [`%,${WEATHER_PAGE_DAYS}`],
      );
      return toDateOrNull(rows?.[0]?.at);
    }),
    readOne('материалы блога', async () => {
      const { rows } = await pool.query<{ at: Date | string | null }>(
        `SELECT MAX(created_at) AS at FROM agent_knowledge WHERE ${BLOG_DIGEST_SCOPE_SQL}`,
      );
      return toDateOrNull(rows?.[0]?.at);
    }),
  ]);
  return { ...EMPTY, alertsIntake, volcanoPoll, placeStatus, forecast, blogDigest, board: toDateOrNull(peekPkcBoardFetchedAt()) };
}

/** Что известно о датах записей, из которых страницы считаются (из секций sitemap). */
export interface ContentDates {
  /** Самое позднее изменение витринных туров. */
  tours: Date | null;
  /** Самое позднее изменение опубликованного жилья. */
  stays: Date | null;
}

/** Живые адреса sitemap и их lastmod; `null` — даты нет, `<lastmod>` не печатается. */
export function liveLastmods(t: LiveSnapshotTimes, c: ContentDates, base: string): Map<string, Date | null> {
  const safety = latestOf(t.alertsIntake, t.volcanoPoll);
  const m = new Map<string, Date | null>([
    // Главная: статус мест («Статус мест: обновлено …») и витрина туров.
    [base, latestOf(t.placeStatus, c.tours)],
    [`${base}/safety`, safety],
    [`${base}/safety/incidents`, t.placeStatus],
    [`${base}/svodka`, safety],
    [`${base}/weather`, t.forecast],
    [`${base}/flights`, t.board],
    // Дайджесты блога — дата самого свежего материала.
    [`${base}/blog`, t.blogDigest],
    // Популярное считается по счётчику просмотров: даты правки у списка нет.
    [`${base}/trending`, null],
    // Цены считаются из туров и жилья: дата — позднейшая правка этих записей.
    [`${base}/skolko-stoit-poezdka-na-kamchatku`, latestOf(c.tours, c.stays)],
    // Статическая справка: дата ревизии текста, та же, что Article.dateModified на странице.
    [`${base}/razreshenie-na-poseshchenie`, toDateOrNull(`${PERMIT_GUIDE_DATE}T00:00:00Z`)],
  ]);
  return m;
}
