/**
 * Погода МЕСТА или ТОЧКИ — одно правило для Кузьмича и MCP (25.09).
 *
 * До этого дня инструмент `get_weather`, который видят Кузьмич и внешние
 * агенты через MCP, не принимал аргументов вовсе: схема пустая, описание
 * «текущая погода в Петропавловске-Камчатском». Английское описание в
 * реестре MCP при этом обещало «place or coordinates» — обещание без
 * исполнения (правило 10.09). Человек на перевале получал город: между
 * Петропавловском и Мутновским тридцать километров по прямой и километр по
 * высоте, и решение «идти сегодня» принимается по погоде там, а не тут.
 *
 * Источник прогноза на платформе один — Open-Meteo через
 * `lib/planner/intelligence` (тот же, что у планера и SDK-инструмента);
 * второго здесь не заводится.
 *
 * Исходы названы словами (§4.0): место не найдено, координаты не разобраны,
 * прогноз не пришёл — это разные ответы, и ни один не выдаётся за погоду.
 */
import { pool } from '@/lib/db-pool';
import { fetchForecastDays, type ForecastDay, type ForecastResult } from '@/lib/planner/intelligence';
import { insideKrai } from '@/lib/geo/krai-envelope';
import { coarseDegrees } from '@/lib/geo/kamchatka';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { exactNameKey, placeNameOrAliasSearchSql, placeRankOrderSql } from '@/lib/places/name-match';
import { dayPartsPhrase, keepDailyDescription } from '@/lib/weather/day-parts';
import { METEOALERT_PREFIX } from '@/lib/services/safety/meteoalert';
import { kamchatkaDate } from '@/lib/analytics/kamchatka-day';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import { decodeAlertText, decodeAlertTextOpt } from '@/lib/safety/alert-text';
import { KURIL_NORTH_NOTE, inKurilNorthBox } from '@/lib/safety/kuril-north';
import { loadUgmsForecast, ugmsLinesForKuzmich, type UgmsRead } from '@/lib/weather/ugms-forecast';
import type { LiveStamp } from '@/lib/kuzmich/live-source-line';
import { feedReadStamps, weatherStamp } from '@/lib/kuzmich/live-stamp-facts';
import { loadSourceRuns } from '@/lib/safety/source-freshness';
import { fetchSummitForecast, summitHeight, summitLines } from '@/lib/weather/summit-forecast';

export const DEFAULT_WEATHER_PLACE = { name: 'Петропавловск-Камчатский', lat: 53.02, lng: 158.65 } as const;
export const WEATHER_DAYS_DEFAULT = 3;
export const WEATHER_DAYS_MAX = 7;

/**
 * Посёлки, которых нет в каталоге мест (`places` — это объекты маршрутов, а не
 * населённые пункты): по ним погоду спрашивают, а поиск по имени находил
 * ничего или «Вид на …». Координаты — центр посёлка, из задачи #2249 (08.10).
 */
export const WEATHER_SETTLEMENTS: ReadonlyArray<{ name: string; lat: number; lng: number }> = [
  // Эссо (08.10): в каталоге есть, но поиск по имени находил «Вид на Эссо» —
  // смотровую на ~1430 м в шести километрах от села, и прогноз села был
  // прогнозом горы (−11…−5° при +3…+7° в Ключах, проба 724). Точка — центр
  // села по OpenStreetMap: way 41677471, place=village (проба 725).
  { name: 'Эссо', lat: 55.93, lng: 158.70 },
  { name: 'Ключи', lat: 56.32, lng: 160.85 },
  { name: 'Усть-Камчатск', lat: 56.22, lng: 162.48 },
  { name: 'Соболево', lat: 54.30, lng: 155.95 },
  { name: 'Палана', lat: 59.08, lng: 159.95 },
];

/** «п. Ключи», «Ключах», «пгт Палана» — посёлок из списка выше; null — не он. */
export function settlementByName(name: string): { name: string; lat: number; lng: number } | null {
  const q = name.trim().toLowerCase().replace(/ё/g, 'е')
    .replace(/^(пгт|пос(елок)?|п|с(ело)?)\.?\s+/, '');
  return WEATHER_SETTLEMENTS.find((s) => {
    const n = s.name.toLowerCase();
    // Основа без последней буквы — «Ключи/Ключах», «Палана/Палане», «Соболево/Соболеве».
    return q === n || (q.length >= 4 && q.startsWith(n.slice(0, -1)) && q.length <= n.length + 2);
  }) ?? null;
}

export interface WeatherPoint {
  name: string;
  lat: number;
  lng: number;
  /** Высота из профиля места, м; нет — не записана или точка не из каталога. */
  altitudeM?: number | null;
  locationType?: string | null;
}

/**
 * Координаты живой точки по её имени. Ровно тот предикат живости, что у
 * переписей: скрытые и слитые записи не считаются местом.
 *
 * Имя ищется тем же правилом, что в справке о месте и у стража
 * (lib/places/name-match): слова в любом порядке, псевдоним, точное имя первым.
 * До 02.01 здесь была буквальная подстрока, и «Авачинский вулкан» погоды не
 * получал — каталог зовёт его «Вулкан Авачинский».
 */
export async function resolvePlaceCoords(name: string): Promise<WeatherPoint | null> {
  // Город — центром города, а не первым местом с этим словом в имени (#2249:
  // «Петропавловск» уходил в «Вид на Петропавловск-Камчатский», 12 км к ЮЗ).
  if (isCityQuery(name)) return { ...DEFAULT_WEATHER_PLACE };
  const settlement = settlementByName(name);
  if (settlement) return { ...settlement };
  const match = placeNameOrAliasSearchSql('p', name, 1);
  const { rows } = await pool.query<WeatherPoint>(
    `SELECT p.name, p.lat::float AS lat, p.lng::float AS lng, p.location_type AS "locationType",
            (SELECT MAX(lsp.altitude_m) FROM location_safety_profile lsp
              WHERE lsp.agent_route_id = p.ark_id) AS "altitudeM"
       FROM places p
      WHERE ${match.clause}
        AND p.lat IS NOT NULL AND p.lng IS NOT NULL
        AND p.is_visible = true AND p.merged_into_id IS NULL
      ORDER BY ${placeRankOrderSql('p', match.params.length + 1)}
      LIMIT 1`,
    [...match.params, exactNameKey(name)],
  );
  return rows[0] ?? null;
}

/** «Петропавловск», «Петропавловск-Камчатский», «г. Петропавловск», «ПК» — сам город. */
export function isCityQuery(name: string): boolean {
  const q = name.trim().toLowerCase().replace(/ё/g, 'е').replace(/^г\.?\s*/, '');
  return /^петропавловск(-?\s*камчатск(ий|ом|ого)?)?$/.test(q) || q === 'пк' || q === 'пкк';
}

/** Число из строки агента: «53.26» и «53,26» — одно и то же. null — не число. */
export function parseCoord(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const n = Number(raw.trim().replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

export type WeatherTarget =
  | { kind: 'point'; name: string; lat: number; lng: number; outsideKrai: boolean }
  | { kind: 'place'; query: string }
  | { kind: 'default' }
  | { kind: 'invalid'; message: string };

/**
 * Что спрошено. Координаты главнее имени: их прислали, чтобы не гадать по
 * справочнику. Одна координата без второй — не точка, а ошибка агента, и
 * молча подставлять город вместо неё нельзя.
 */
export function weatherTarget(args: { place?: string; lat?: string; lng?: string }): WeatherTarget {
  const hasLat = args.lat !== undefined;
  const hasLng = args.lng !== undefined;
  if (hasLat || hasLng) {
    if (!hasLat || !hasLng) {
      return { kind: 'invalid', message: 'Нужны обе координаты — lat и lng. По одной точку не найти, погоду не выдаю.' };
    }
    const lat = parseCoord(args.lat);
    const lng = parseCoord(args.lng);
    if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return { kind: 'invalid', message: `Координаты «${args.lat}, ${args.lng}» не разобраны: нужны градусы, широта от -90 до 90, долгота от -180 до 180.` };
    }
    // Огрубление до сотых (~1 км): агент может прислать геопозицию человека,
    // а прогнозу хватает сетки Open-Meteo. Точная координата не уходит ни в
    // зарубежный сервис, ни в лог прода (проверка MCP 29.09).
    const cLat = coarseDegrees(lat);
    const cLng = coarseDegrees(lng);
    return {
      kind: 'point',
      name: `точка ${cLat.toFixed(2)}, ${cLng.toFixed(2)}`,
      lat: cLat, lng: cLng,
      outsideKrai: insideKrai(lat, lng) === false,
    };
  }
  if (args.place) return { kind: 'place', query: args.place };
  return { kind: 'default' };
}


export function parseDays(raw: string | undefined): number {
  const n = raw === undefined ? NaN : Math.round(Number(raw));
  if (!Number.isFinite(n) || n < 1) return WEATHER_DAYS_DEFAULT;
  return Math.min(WEATHER_DAYS_MAX, n);
}

function fmtTemp(v: number | null): string {
  if (v === null) return '?';
  const r = Math.round(v);
  return r > 0 ? `+${r}` : String(r);
}

/**
 * Строка дня. Пропуск в прогнозе — «нет данных», а не ноль: ноль ветра
 * читается штилем, ноль осадков — сухим днём.
 */
export function forecastLine(d: ForecastDay): string {
  const [, m, day] = d.date.split('-');
  const temp = d.tempMin === null && d.tempMax === null ? 'температура — нет данных' : `${fmtTemp(d.tempMin)}…${fmtTemp(d.tempMax)}°C`;
  const precip = d.precipMm === null ? 'осадки — нет данных' : `осадки ${d.precipMm} мм`;
  const wind = d.windKmh === null ? 'ветер — нет данных' : `ветер до ${Math.round(d.windKmh)} км/ч`;
  const parts = d.parts ?? [];
  // Суточная подпись осадков — «худшее за сутки» (#2249): при частях дня она
  // прячется, части говорят, когда и сколько.
  const sky = keepDailyDescription(d.weatherCode, parts.length > 0)
    ? `, ${d.description ?? 'небо — нет данных'}`
    : '';
  const byPart = parts.length > 0 ? `; по частям дня: ${dayPartsPhrase(parts)}` : '';
  return `${day}.${m}: ${temp}, ${precip}, ${wind}${sky}${byPart}`;
}

/**
 * Высота точки прогноза словами (#2249, 07.10). Без неё прогноз вершины
 * читался прогнозом похода: «Авачинский: −15…−9, снег» — это 2700 м, у
 * подножия около нуля. Выше 500 м — прямое предупреждение, что ниже иначе.
 */
export function elevationNote(elevationM: number | null | undefined): string {
  if (elevationM == null) return '';
  const h = Math.round(elevationM / 10) * 10;
  return h >= 500
    ? `, высота точки ~${h} м — прогноз для этой высоты, ниже теплее и обычно тише`
    : `, высота точки ~${h} м`;
}

function kamchatkaTime(iso: string): string {
  return new Date(iso).toLocaleString('ru-RU', { timeZone: 'Asia/Kamchatka', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
}

/**
 * Зоны тревог для точки — по той же границе, что у приёма Росгидромета
 * (lib/services/safety/meteoalert): север края — от 55,5° с. ш. Юг у
 * Росгидромета накрывает все наши зоны, поэтому южной точке годится любая
 * не-северная зона; называем все три, чтобы не зависеть от деления юга.
 */
export function alertZonesForPoint(lat: number): string[] {
  return lat >= 55.5 ? ['northern'] : ['avachinsky', 'eastern', 'western'];
}

/**
 * Действующие предупреждения Росгидромета для района точки (#2289, п. 3).
 *
 * Прогноз модели и официальное предупреждение — разные вещи, и человек
 * должен видеть оба: модель говорит «ветер 11 км/ч», а Росгидромет в тот же
 * день держит оранжевый по ветру на побережье. Предупреждения приходят в
 * external_alerts приёмом safety-ingest (meteoalert); своего запроса к
 * Гидрометцентру здесь нет.
 *
 * Три исхода (§4.0): строки предупреждений; пусто — ничего не добавляем
 * (не «предупреждений нет»: приём мог молчать, и это утверждение было бы
 * без источника); не смогли прочитать — так и сказано.
 */
export async function officialWarningLines(lat: number, lng?: number): Promise<string[]> {
  // Северные Курилы — Сахалинская область: Росгидромет Камчатки о них не
  // говорит, а граница по одной широте отнесла бы Парамушир к «югу края» и
  // подставила чужие предупреждения (16.10, lib/safety/kuril-north.ts).
  // Пустота тоже была бы неправдой — «предупреждений нет» без источника.
  if (lng !== undefined && inKurilNorthBox(lat, lng)) {
    return [`${KURIL_NORTH_NOTE} Предупреждения Росгидромета Камчатки к этой точке не относятся — не утверждай, что предупреждений нет.`];
  }
  try {
    const { rows } = await pool.query<{ title: string; description: string | null }>(
      `SELECT title, description
         FROM external_alerts
        WHERE external_id LIKE $1
          AND expires_at > ${UTC_WALL_NOW_SQL}
          AND affected_zones && $2::text[]
        ORDER BY severity DESC NULLS LAST, created_at DESC
        LIMIT 5`,
      [`${METEOALERT_PREFIX}/%`, alertZonesForPoint(lat)],
    );
    if (rows.length === 0) return [];
    return [
      'ДЕЙСТВУЮЩИЕ ПРЕДУПРЕЖДЕНИЯ РОСГИДРОМЕТА для этого района (официальный источник важнее прогноза модели — назови их):',
      ...rows.map((r) => `- ${decodeAlertText(r.title)}${r.description ? `. ${decodeAlertText(r.description)}` : ''}`),
    ];
  } catch (err) {
    logSwallowedFailure('kuzmich', 'предупреждения Росгидромета для прогноза', err);
    return ['Предупреждения Росгидромета проверить не смог — не утверждай, что их нет.'];
  }
}

/**
 * Прогноз от сегодняшнего дня по Камчатке. Запас, взятый до полуночи, начинается
 * со вчера: вчерашний день не печатается, а недостающий в конце спрашивается
 * горизонтом на день длиннее. Запас старше (источник молчит) отдаётся как есть:
 * о нём ответ говорит отдельной отметкой.
 */
async function forecastFromToday(lat: number, lng: number, days: number): ReturnType<typeof fetchForecastDays> {
  const today = kamchatkaDate(new Date());
  const yesterday = kamchatkaDate(new Date(Date.now() - 86_400_000));
  const ahead = (f: ForecastResult) => (f.ok ? f.days.filter((d) => d.date >= today).slice(0, days) : []);
  const first = await fetchForecastDays(lat, lng, days);
  if (!first.ok || first.days[0]?.date !== yesterday) return first;
  const longer = await fetchForecastDays(lat, lng, days + 1);
  const fresh = (f: ForecastResult) => f.ok && !f.staleSince;
  // Свежий прогноз короче на день лучше старого запаса; старый — только когда впереди больше ничего нет.
  const better = ahead(longer).length > ahead(first).length && (fresh(longer) || !fresh(first) || ahead(first).length === 0);
  const best = better ? longer : first;
  const left = ahead(best);
  if (best.ok && left.length > 0) return { ...best, days: left };
  // Впереди пусто: вчерашний день за прогноз не выдаётся.
  return { ok: false, reason: longer.ok ? 'прогноза на сегодня нет' : longer.reason };
}

/** По метке на каждый показанный день: какое время назвать одно на всех, решает строка источника. */
function ugmsStamps(read: UgmsRead): LiveStamp[] {
  if (read.kind === 'failed') return [weatherStamp({ source: 'Камчатский УГМС', at: null, failed: true })];
  return read.items.map((i) => weatherStamp({ source: 'Камчатский УГМС', at: i.fetchedAt ?? null }));
}

export interface WeatherOutcome {
  text: string;
  live: LiveStamp[];
}

/** Ответ инструмента и метки источника. Текст для модели — как раньше. */
export async function weatherOutcome(
  args: { place?: string; lat?: string; lng?: string; days?: string },
  now: number = Date.now(),
): Promise<WeatherOutcome> {
  const target = weatherTarget(args);
  if (target.kind === 'invalid') return { text: target.message, live: [] };
  const days = parseDays(args.days);

  let point: WeatherPoint;
  let note = '';
  try {
    if (target.kind === 'point') {
      point = target;
      if (target.outsideKrai) note = ' Точка вне Камчатского края — прогноз дан, но это не наш район.';
    } else if (target.kind === 'place') {
      const found = await resolvePlaceCoords(target.query);
      if (!found) {
        return {
          text: `Места «${target.query}» нет в справочнике платформы — прогноз именно для него дать не могу. `
            + 'Можно спросить по координатам (lat, lng). Погоду другого места не выдавай за его погоду.',
          live: [],
        };
      }
      point = found;
    } else {
      point = DEFAULT_WEATHER_PLACE;
      note = ' Место не названо — это Петропавловск-Камчатский, в горах погода другая.';
    }
    const forecast = await forecastFromToday(point.lat, point.lng, days);
    if (!forecast.ok || forecast.days.length === 0) {
      const why = forecast.ok ? 'пустой прогноз' : forecast.reason;
      console.error('[weather-tool] прогноз не получен:', point.name, why);
      return {
        text: `ПОГОДА НЕДОСТУПНА для «${point.name}»: прогноз не пришёл (${why}). Не называй погоду по памяти — скажи, что проверить не смог.`,
        live: [weatherStamp({ source: 'Open-Meteo', at: null, failed: true })],
      };
    }
    const head = `Прогноз Open-Meteo для «${point.name}» (${point.lat.toFixed(2)}, ${point.lng.toFixed(2)})`
      + `${elevationNote(forecast.elevationM)}, дней: ${forecast.days.length}.${note}`
      + `${forecast.staleSince ? ` ВНИМАНИЕ: источник сейчас не отвечает — это последний полученный прогноз, от ${kamchatkaTime(forecast.staleSince)} по Камчатке; так и скажи.` : ''}`;
    const warnings = await officialWarningLines(point.lat, point.lng);
    const top = summitHeight(point, forecast.elevationM);
    const summitRead = top === null ? null : await fetchSummitForecast(point.lat, point.lng, top, forecast.days.length);
    const summit = top === null || !summitRead ? [] : summitLines(point.name, top, summitRead);
    // Прогноз синоптиков Камчатского УГМС по району точки — дословно, рядом с
    // моделью (29.10, владелец: «есть же камчатский гидромет»). Это второй
    // источник, и Кузьмич обязан называть, чей прогноз он пересказывает.
    // Прогноз написан для Камчатского края: точке вне края и Северным Курилам
    // (Сахалинская область, своя записка в officialWarningLines) он не
    // подставляется — иначе «южные районы края» выдавались бы за Парамушир.
    const ugmsApplies = insideKrai(point.lat, point.lng) === true && !inKurilNorthBox(point.lat, point.lng);
    const ugmsRead = ugmsApplies ? await loadUgmsForecast(point.lat, point.lng) : null;
    const ugms = ugmsRead ? ugmsLinesForKuzmich(ugmsRead) : [];
    const live: LiveStamp[] = [
      weatherStamp({
        source: 'Open-Meteo',
        at: forecast.staleSince ?? forecast.fetchedAt ?? null,
        saved: Boolean(forecast.staleSince),
      }),
    ];
    // Прогноз вершины хранится отдельно и бывает старше: строка назовёт более раннее время.
    // Его отказ назван в самом ответе: «проверить не удалось» рядом с прогнозом точки спорило бы с ним.
    if (summitRead?.ok) live.push(weatherStamp({ source: 'Open-Meteo', at: summitRead.fetchedAt }));
    if (ugmsRead) live.push(...ugmsStamps(ugmsRead));
    const warningFailed = warnings.some((l) => l.startsWith('Предупреждения Росгидромета проверить не смог'));
    const warningShown = warnings.some((l) => l.startsWith('ДЕЙСТВУЮЩИЕ ПРЕДУПРЕЖДЕНИЯ'));
    if (warningFailed) {
      live.push({ kind: 'warning', source: 'Росгидромет', verb: 'received', at: null, unavailable: true });
    } else if (warningShown) {
      const hydro = feedReadStamps(await loadSourceRuns(), now).find((s) => s.source === 'Росгидромет');
      if (hydro && !hydro.unavailable) live.push({ ...hydro, kind: 'warning' });
      else live.push({ kind: 'warning', source: 'Росгидромет', verb: 'received', at: null });
    }
    // Экзамен 22.10: для Мутновского (−13…−10 °C, снег) Кузьмич назвал «+1…+4, дождь»
    // и «прогноз на 7 дней» при 3 днях в ответе. Правило едет вместе с цифрами.
    const honesty = `Погоду для «${point.name}» называй ТОЛЬКО по строкам выше, с их датами; `
      + `прогноза дальше ${forecast.days.length} дн. нет — так и скажи. Цифры других мест и блоков сюда не подставляй.`;
    return { text: [head, ...forecast.days.map(forecastLine), ...summit, ...ugms, honesty, ...warnings].join('\n'), live };
  } catch (err) {
    logSwallowedFailure('kuzmich', 'прогноз погоды по месту', err);
    return {
      text: 'ПОГОДА НЕДОСТУПНА: свериться с прогнозом не удалось — не называй погоду по памяти.',
      live: [weatherStamp({ source: 'Open-Meteo', at: null, failed: true })],
    };
  }
}
