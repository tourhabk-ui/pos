/**
 * Сводка дня для гидов и операторов — `/svodka`.
 *
 * Решение владельца 30.09: входить в индустрию не с «разместитесь у нас», а с
 * пользой, которую операторам не даёт никто, — утренней обстановкой по их
 * маршрутам. Владелец открывает страницу, копирует текст и рассылает сам;
 * автоматической рассылки чужим людям здесь нет (их номера и согласие — отдельный
 * шаг, 152-ФЗ).
 *
 * ── Источник один с Кузьмичом ──────────────────────────────────────────────
 *
 * Сводка не считает ничего своего. Обстановка — `getCurrentSafetyStatus` (то
 * же, что MCP `safety_status` и плитка главной), вулканы — `elevatedVolcanoes`
 * (тот же отбор и порядок, что `get_volcano_status`), погода —
 * `fetchForecastDays` и `resolvePlaceCoords` (как `get_weather`). Иначе
 * оператор прочёл бы утром одно, а турист спросил бы Кузьмича и услышал другое.
 *
 * ── Третий исход (§4.0) ────────────────────────────────────────────────────
 *
 * Источник не ответил — строка говорит «не удалось получить», а не молчит и не
 * пишет «всё спокойно». Для гида в поле разница между «тревог нет» и «мы не
 * знаем» — это решение, выходить ли группе.
 */

import { getCurrentSafetyStatus, type CurrentSafetyStatus } from '@/lib/safety/current-status';
import { emptyPlanNote, svodkaPlanLines } from '@/lib/svodka/plan-lines';
import { REOPENED_LATER_NOTE } from '@/lib/safety/reopened-later';
import { elevatedVolcanoes, loadVolcanoInput, type MergedVolcano } from '@/lib/kuzmich/volcano-tool';
import { DEFAULT_WEATHER_PLACE, resolvePlaceCoords } from '@/lib/kuzmich/weather-tool';
import { fetchForecastDays, type ForecastDay } from '@/lib/planner/intelligence';
import { dayPartsPhrase, keepDailyDescription } from '@/lib/weather/day-parts';
import { ACC_META, type AccColor } from '@/lib/services/safety/kvert-vona';
import { scaleColorWord } from '@/lib/services/safety/volcano-scales';
import { lastIngestAt } from '@/lib/safety/ingest-run';
import { latestSnapshotIso } from '@/lib/seo/live-page-jsonld';

/** Точки погоды: город и три места, куда ходят чаще всего. Имена — как в каталоге. */
export const SVODKA_WEATHER_PLACES = ['Авачинский', 'Мутновский', 'Эссо'] as const;
const WEATHER_DAYS = 2;
const VOLCANO_LIMIT = 8;

export interface VolcanoLine {
  name: string;
  /** Пепел по KVERT словом («оранжевый»), null — кода нет. */
  ash: string | null;
  ashKm: number | null;
  /**
   * Цвет КФ ЕГС словом — общая шкала сводки (сейсмичность, газ, термоаномалии,
   * пепел), а не одна сейсмичность (#3138); null — вулкан не в сводке или
   * сводка не свежая.
   */
  tremor: string | null;
  /** Цвет строки: самый тревожный из двух. */
  level: 'red' | 'orange' | 'yellow';
  /** Коды шкал как есть (green|yellow|orange|red), null — кода нет. Для табло с точками. */
  ashCode: string | null;
  tremorCode: string | null;
}

export interface WeatherLine {
  name: string;
  /** null — прогноз не получили; `reason` говорит почему. */
  days: ForecastDay[] | null;
  reason: string | null;
}

export interface Svodka {
  /** Дата сводки по Камчатке, «30 сентября». */
  dateLabel: string;
  generatedAt: string;
  /**
   * Время СНИМКА данных сводки: позднее из «последний успешный прогон приёма
   * обстановки» и «последний опрос KVERT» (ISO UTC). Идёт в
   * `WebPage.dateModified` на /svodka. Это не `generatedAt` (время сборки
   * страницы, то есть время запроса): null — снимка нет, дата не ставится.
   * Optional: старые места, собирающие Svodka руками, его не знают.
   */
  snapshotAt?: string | null;
  /** null — обстановку прочитать не смогли (это не «тревог нет»). */
  safety: CurrentSafetyStatus | null;
  volcanoes: { sources: string; complete: boolean; items: VolcanoLine[]; more: number } | null;
  weather: WeatherLine[];
}

const RANK: Record<string, number> = { red: 3, orange: 2, yellow: 1 };
/** Все четыре кода шкалы: зелёный в ранг строки не входит, но на табло виден. */
const RANK_ALL: Record<string, number> = { ...RANK, green: 0 };

function kvertWord(acc: string | undefined): string | null {
  if (!acc) return null;
  const meta = (ACC_META as Record<string, { short: string } | undefined>)[acc as AccColor];
  return acc === 'unassigned' || !meta ? null : meta.short.toLowerCase();
}

function toLine(m: MergedVolcano): VolcanoLine {
  const a = m.kvert?.acc ?? null;
  const t = m.kfegs?.color ?? null;
  const top = [a, t].filter((c): c is string => !!c && c in RANK).sort((x, y) => RANK[y] - RANK[x])[0];
  return {
    name: m.name,
    ash: kvertWord(a ?? undefined),
    ashKm: m.kvert?.ash_height_m ? Math.round(m.kvert.ash_height_m / 100) / 10 : null,
    tremor: scaleColorWord(t),
    level: (top ?? 'yellow') as VolcanoLine['level'],
    ashCode: a && a in RANK_ALL ? a : null,
    tremorCode: t && t in RANK_ALL ? t : null,
  };
}

async function loadVolcanoes(nowMs: number): Promise<{ volcanoes: Svodka['volcanoes']; polledAt: string | null }> {
  try {
    const input = await loadVolcanoInput();
    const v = elevatedVolcanoes(input, nowMs);
    return {
      volcanoes: {
        sources: v.sources,
        complete: v.complete,
        items: v.items.slice(0, VOLCANO_LIMIT).map(toLine),
        more: Math.max(0, v.items.length - VOLCANO_LIMIT),
      },
      // Когда наш синк последний раз опрашивал KVERT: `volcano_status.updated_at`
      // самой выборки, а не время сборки страницы.
      polledAt: latestSnapshotIso(...(input.kvert ?? []).map((r) => r.polled_at)),
    };
  } catch (err) {
    console.error('[svodka] вулканы не прочитаны:', err instanceof Error ? err.message : err);
    return { volcanoes: null, polledAt: null };
  }
}

async function loadWeather(): Promise<WeatherLine[]> {
  const points: Array<{ name: string; lat: number; lng: number } | { name: string; missing: true }> = [
    { name: 'Петропавловск-Камчатский', lat: DEFAULT_WEATHER_PLACE.lat, lng: DEFAULT_WEATHER_PLACE.lng },
  ];
  for (const name of SVODKA_WEATHER_PLACES) {
    try {
      const p = await resolvePlaceCoords(name);
      // Подпись — та, что мы спросили, а не имя найденной записи: каталог
      // называет точки по-своему. «Эссо» с 08.10 — село из реестра посёлков
      // get_weather (по OSM), а не «Вид на Эссо», смотровая на ~1430 м.
      points.push(p ? { name, lat: p.lat, lng: p.lng } : { name, missing: true });
    } catch (err) {
      console.error(`[svodka] координаты «${name}» не прочитаны:`, err instanceof Error ? err.message : err);
      points.push({ name, missing: true });
    }
  }
  return Promise.all(points.map(async (p): Promise<WeatherLine> => {
    if ('missing' in p) return { name: p.name, days: null, reason: 'места нет в каталоге' };
    const f = await fetchForecastDays(p.lat, p.lng, WEATHER_DAYS);
    return f.ok ? { name: p.name, days: f.days, reason: null } : { name: p.name, days: null, reason: f.reason };
  }));
}

/** Собрать сводку. Каждый источник — своим путём: отказ одного не гасит остальные. */
export async function loadSvodka(now: Date = new Date()): Promise<Svodka> {
  const [safety, volcanoRead, weather, intakeAt] = await Promise.all([
    getCurrentSafetyStatus().catch((err: unknown) => {
      console.error('[svodka] обстановка не прочитана:', err instanceof Error ? err.message : err);
      return null;
    }),
    loadVolcanoes(now.getTime()),
    loadWeather(),
    lastIngestAt(),
  ]);
  return {
    dateLabel: now.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'Asia/Kamchatka' }),
    generatedAt: now.toISOString(),
    snapshotAt: latestSnapshotIso(intakeAt, volcanoRead.polledAt),
    safety,
    volcanoes: volcanoRead.volcanoes,
    weather,
  };
}

/** «−11…−10°, снег 30 мм, ветер до 18 км/ч» — без пустых кусков. */
export function weatherPhrase(d: ForecastDay): string {
  const parts: string[] = [];
  if (d.tempMin != null && d.tempMax != null) {
    const r = (n: number) => `${n < 0 ? '−' : ''}${Math.abs(Math.round(n))}`;
    parts.push(`${r(d.tempMin)}…${r(d.tempMax)}°`);
  }
  const dayParts = d.parts ?? [];
  // Суточный код — «худшее за сутки»: 08.10 он подписал ясное утро снегопадом
  // и пост пришлось править (#2249). При частях дня осадки говорят они.
  if (d.description && keepDailyDescription(d.weatherCode, dayParts.length > 0)) parts.push(d.description.toLowerCase());
  if (dayParts.length > 0) parts.push(dayPartsPhrase(dayParts));
  else if (d.precipMm != null && d.precipMm >= 1) parts.push(`осадки ${Math.round(d.precipMm)} мм`);
  if (d.windKmh != null) parts.push(`ветер до ${Math.round(d.windKmh)} км/ч`);
  return parts.join(', ') || 'нет данных';
}

export function volcanoPhrase(v: VolcanoLine): string {
  const ash = v.ash ? `пепел ${v.ash}${v.ashKm ? `, до ${v.ashKm} км` : ''}` : 'пепел: кода нет';
  // Цвет КФ ЕГС — общая шкала сводки, не «сейсмичность» (#3138).
  const tremor = v.tremor ? `КФ ЕГС ${v.tremor}` : 'КФ ЕГС: нет в сводке';
  return `${v.name}: ${ash}; ${tremor}`;
}

function dayLabel(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${d}.${m}`;
}

/** Текст для WhatsApp и Telegram: без разметки, короткими строками. */
export function svodkaText(s: Svodka, siteUrl = 'https://vedarai.ru'): string {
  const out: string[] = [`Сводка Ведара для гидов · ${s.dateLabel}`, ''];

  out.push('Что меняет планы:');
  if (!s.safety) {
    out.push('— обстановку получить не удалось, проверьте МЧС напрямую');
  } else if (s.safety.feedTitles === null) {
    out.push('— список предупреждений получить не удалось');
  } else {
    // Тот же очищенный список, что в блоке «Что меняет планы» (#4591).
    const plan = svodkaPlanLines(s.safety, new Date(s.generatedAt));
    const planTitles = plan.titles ?? [];
    if (planTitles.length === 0) {
      const note = emptyPlanNote(plan, s.safety);
      out.push(`— ${note.charAt(0).toLowerCase()}${note.slice(1).replace(/\.$/, '')}`);
    }
    planTitles.forEach((t, i) => {
      out.push(`— ${t}`);
      if (plan.reopened[i]) out.push(`  ${REOPENED_LATER_NOTE.charAt(0).toLowerCase()}${REOPENED_LATER_NOTE.slice(1)}`);
      const basis = plan.basis?.[i];
      // Основание — документом и со степенью доверия (10.10, lib/safety/alert-basis).
      if (basis) out.push(`  основание: ${basis.title}${basis.recognized ? ' (распознано со снимка)' : ''}${basis.url ? ` ${basis.url}` : ''}`);
    });
    // «И ещё» считается от исходной ленты: убранные строки не выдаются за скрытые ниже.
    const rest = planTitles.length === 0 ? 0 : (s.safety.feedCount ?? 0) - s.safety.feedTitles.length;
    if (rest > 0) out.push(`— и ещё ${rest}`);
  }

  out.push('', 'Вулканы выше фона (KVERT, КФ ЕГС):');
  if (!s.volcanoes) {
    out.push('— сводки вулканов получить не удалось');
  } else if (s.volcanoes.items.length === 0) {
    out.push(s.volcanoes.complete ? '— повышенной активности нет' : '— по доступным данным повышенных нет, но не все источники проверены');
  } else {
    for (const v of s.volcanoes.items) out.push(`— ${volcanoPhrase(v)}`);
    if (s.volcanoes.more > 0) out.push(`— и ещё ${s.volcanoes.more}`);
  }

  out.push('', 'Погода (Open-Meteo):');
  for (const w of s.weather) {
    if (!w.days || w.days.length === 0) { out.push(`— ${w.name}: прогноз не получили`); continue; }
    out.push(`— ${w.name}: ${w.days.map((d) => `${dayLabel(d.date)} ${weatherPhrase(d)}`).join('; ')}`);
  }

  out.push('', 'Коды вулканов — об активности, а не разрешение на выход. Экстренный телефон 112.');
  out.push(`Подробнее: ${siteUrl}/svodka`);
  return out.join('\n');
}
