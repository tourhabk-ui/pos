'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Activity, Flame, Thermometer, RefreshCw, ChevronDown, ChevronUp, Phone, ShieldCheck, BookOpen, CheckCircle2 } from 'lucide-react';
import { EMERGENCY_NUMBERS } from '@/lib/safety/emergency-numbers';
import { zoneName } from '@/lib/safety/zone-names';
import { ZONE_RISK_LABELS } from '@/lib/safety/severity-words';
import { actionLabel } from '@/lib/safety/action-label';
import { plural } from '@/lib/home/data-freshness';
import {
  manualRefreshNote,
  ingestFinishedSince,
  screenIsStale,
  SCREEN_AUTO_CHECK_MS,
  MANUAL_REFRESH_FOLLOWUP_MS,
  MANUAL_REFRESH_FOLLOWUP_TRIES,
  MANUAL_REFRESH_GAVE_UP_NOTE,
  type ManualRefreshOutcome,
} from '@/lib/safety/manual-refresh';
import { PushSafetyOffer } from '@/components/PWA/PushSafetyOffer';
import RescueChat from '@/components/safety/RescueChat';
import { ACC_META, type AccColor, volcanoObservationAgeDays, isVolcanoObservationStale, formatObservationAge } from '@/lib/services/safety/kvert-vona';
import { parseBulletinPeriod, periodEndMs } from '@/lib/safety/bulletin-period';

// ── Типы ──────────────────────────────────────────────────────────

interface ZoneData {
  zone: string;
  zone_name: string;
  risk_score: number;
  risk_level: string;
  recommended_action: string;
  analysis_text: string | null;
  threat_types: string[];
  updated_at: string;
}

interface SeismicEvent {
  id: string;
  magnitude: number;
  place: string;
  time: number;
  depth: number;
}

interface VolcanicEvent {
  id: string;
  title: string;
  description: string | null;
  severity: number;
  affected_zones: string[];
  created_at: string;
  /** Действует сейчас. Роут отдаёт и историю за неделю — её надо отличать. */
  active?: boolean;
}

/**
 * Код KVERT из /api/safety/volcanic (поле statuses.elevated) — «что сейчас»,
 * в отличие от VolcanicEvent («что случилось» по новостям МЧС/СМИ). Роут уже
 * отдаёт оба потока одним ответом с 06.09 (getVolcanoStatuses), но до этой
 * правки секция «Вулканическая активность» читала только events и писала
 * «предупреждений нет» при живом оранжевом коде — тот же класс дефекта,
 * который 06.09 уже чинили для вкладки «Вулканы» на главной (см. шапку
 * lib/services/safety/volcano-status.ts), только здесь он вернулся на другом
 * экране. Форма — VolcanoStatusRow оттуда же, локально, чтобы не тащить
 * серверный модуль (там импорт pool) в клиентский бандл.
 */
interface VolcanoStatusRow {
  name: string;
  color: AccColor;
  summary: string | null;
  ash_height_m: number | null;
  observed_at: string | null;
  source_url: string | null;
}

/** Ответ /api/safety/weather — строки уже собраны сервером (lib/weather/safety-widget). */
interface WeatherData {
  place: string;
  now: { label: string; temp: string | null; precip: string; wind: string } | null;
  today: { temp: string | null; precip: string; wind: string; sky: string | null };
  checked_at: string | null;
  stale: boolean;
}

// ── Вспомогательное ───────────────────────────────────────────────

const RISK_COLORS: Record<string, string> = {
  low:      'var(--success)',
  moderate: 'var(--warning)',
  high:     'var(--level-high)',
  critical: 'var(--danger)',
};

/** Слова оценки — одни с панелью районов на карте (lib/safety/severity-words). */
const RISK_LABELS = ZONE_RISK_LABELS;

/**
 * Что сказать в баннере обстановки.
 *
 * Вынесено из компонента, потому что здесь решается не оформление, а
 * утверждение о мире. До 10.08 баннер брал максимум по пустому списку зон,
 * получал `low` и объявлял обстановку нормальной — при том, что роут зон падал
 * на несуществующей колонке и список ВСЕГДА приходил пустым. Зелёная плашка на
 * странице безопасности, посчитанная из нуля данных, — ровно тот случай,
 * ради которого платформа и существует.
 *
 * `known: false` — оценки нет (запрос не удался). Пустой список при
 * `known: true` — оценок нет в базе. Наружу оба случая честнее показать
 * серым «недоступно», чем зелёным «норма»: и там и там мы про зоны ничего не
 * знаем.
 */
const RISK_ORDER = ['low', 'moderate', 'high', 'critical'];

/** Важность тревоги на язык зон: 3 — критическая, 2 — высокая, 1 — повышенная. */
function severityToLevel(severity: number): string {
  if (severity >= 3) return 'critical';
  if (severity >= 2) return 'high';
  if (severity >= 1) return 'moderate';
  return 'low';
}

/**
 * Заголовки, которые местом не являются, даже если источник поставил их
 * первой строкой поста. Прод 19.10: дорожный алерт из канала автодорог
 * пришёл с title «Доброе утро!» (приветствие поста, место — Октябрьский —
 * только в описании), и баннер напечатал приветствие как место.
 */
const NON_PLACE_HEADS = new Set([
  'доброе утро', 'добрый день', 'добрый вечер', 'привет', 'здравствуйте',
  'внимание', 'срочно', 'важно', 'информация', 'объявление', 'предупреждение',
  'уважаемые', 'дорогие', 'новости', 'сводка',
]);

/** Роды географических объектов, с которых честно начинается место. */
const GEO_HEAD_PREFIX = /^(вулкан|мыс|перевал|дорога|проезд|река|озеро|бухта|залив|остров|полуостров|долина|хребет|парк|посёлок|поселок|село|город|трасса|маршрут|сопка|вул\.|п\.|г\.)(?=\s|\(|$)/i;

/** Похоже ли слово на имя собственное (Мутновский, Левашова, Октябрьский). */
function isProperWord(word: string): boolean {
  const clean = word.replace(/^[()«»"']+|[()«»"',.]+$/g, '');
  return /^[А-ЯЁA-Z][а-яёa-zА-ЯЁA-Z-]*$/.test(clean) && /[А-ЯЁA-Z]/.test(clean[0] ?? '');
}

/**
 * Место предупреждения — только если оно названо явно и географически.
 *
 * Явное поле места (`location`/`place`, если источник его когда-нибудь
 * отдаст) важнее заголовка. Из заголовка место берётся лишь в форме
 * «Место: что случилось»: часть до двоеточия обязана выглядеть как
 * география — род объекта («Вулкан…», «Мыс…», «Дорога…») или имя
 * собственное. Заголовок без двоеточия, приветствие, восклицание или
 * фраза-предложение местом не являются: такой алерт в баннере не
 * называется никак (честный fallback «по предупреждениям ниже»),
 * а не выдумывается из первой строки поста.
 */
function alertPlace(alert: { title?: string | null; location?: string | null; place?: string | null }): string | null {
  const explicit = (alert.location ?? alert.place)?.trim();
  if (explicit) {
    if (explicit.length <= 60 && !/[!?\n]/.test(explicit) && !NON_PLACE_HEADS.has(explicit.toLowerCase())) return explicit;
    return null;
  }
  const title = alert.title?.trim();
  if (!title) return null;
  const colon = title.indexOf(':');
  if (colon <= 0) return null;
  const rawHead = title.slice(0, colon).trim();
  if (!rawHead || rawHead.length > 60 || /[!?…;\n]/.test(rawHead)) return null;
  if (NON_PLACE_HEADS.has(rawHead.toLowerCase())) return null;
  if (/^(доброе утро|добрый день|добрый вечер|привет|здравствуйте|внимание|срочно)(?=\s|:|!|$)/i.test(rawHead)) return null;
  const words = rawHead.split(/\s+/);
  if (words.length > 5) return null;
  const head = rawHead.replace(/^Вулкан\s+/i, '');
  if (!head) return null;
  if (GEO_HEAD_PREFIX.test(rawHead)) {
    // Род объекта — ещё не место: «Дорога на Октябрьский остаётся закрытой» —
    // предложение с глаголом, а «Дорога к Авачинскому перевалу» — название.
    // В названии после рода стоят только имена, короткие предлоги и
    // родовые существительные (перевалу, сопка, район…), но не глаголы.
    const GENERIC_NOUN = /^(перевал[а-яё]*|сопк[а-яё]*|район[а-яё]*|округ[а-яё]*|пос[её]л[а-яё]*|сел[а-яё]*|дорог[а-яё]*|проезд[а-яё]*|рек[а-яё]*|озер[а-яё]*|бухт[а-яё]*|залив[а-яё]*|остров[а-яё]*|долин[а-яё]*|парк[а-яё]*|трасс[а-яё]*|маршрут[а-яё]*|мыс[а-яё]*|вулкан[а-яё]*)$/i;
    const tailOk = words.every((w) => {
      const clean = w.replace(/^[()«»"']+|[()«»"',.]+$/g, '');
      if (!clean) return true;
      if (isProperWord(w)) return true;
      if (/^(п|пос|г|им)\.?$/i.test(clean)) return true;
      if (clean.length <= 2) return true; // к, на, в, у, до, от
      return GENERIC_NOUN.test(clean);
    });
    if (tailOk) return head;
    return null;
  }
  // Имя собственное: каждое значимое слово — с заглавной («Безымянный»,
  // «Мыс Левашова» покрыт выше, «Южно-Камчатский»). Фразы вида «Дорога на
  // Октябрьский остаётся закрытой» сюда не проходят: в них есть строчные
  // служебные/глагольные слова, и это предложение, а не название.
  const content = words.filter((w) => {
    const clean = w.replace(/^[()«»"']+|[()«»"',]+$/g, '');
    return !/^(п|пос|г|им)\.?$/i.test(clean);
  });
  if (content.length > 0 && content.every(isProperWord)) return head;
  return null;
}

/** Компактный список мест для мобильного баннера: первые два + «и ещё N». */
function compactPlaces(places: string[]): string | null {
  const uniq = [...new Set(places.filter(Boolean))];
  if (uniq.length === 0) return null;
  if (uniq.length <= 2) return uniq.join(', ');
  return `${uniq.slice(0, 2).join(', ')} и ещё ${uniq.length - 2}`;
}

type BannerAlert = {
  severity: number;
  title?: string | null;
  location?: string | null;
  place?: string | null;
  description?: string | null;
  /** Когда запись появилась (ISO). Дата баннера, если сводка не назвала период. */
  at?: string | null;
};

/** Полная дата одного предупреждения: период сводки, иначе день и время записи по Камчатке. */
function alertWhenFull(alert: BannerAlert): string | null {
  const period = parseBulletinPeriod(alert.description ?? '');
  if (period) return period.label;
  if (!alert.at) return null;
  const d = new Date(alert.at);
  if (Number.isNaN(d.getTime())) return null;
  const stamp = new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Asia/Kamchatka',
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  }).format(d);
  return stamp + ' по Камчатке';
}

/**
 * Одно главное предупреждение для баннера: самое свежее среди худшего уровня.
 * Если у него нет географического места (приветствие поста), берём следующее
 * свежее с местом — приветствие в баннер не попадает.
 */
function mainBannerAlert(alerts: BannerAlert[]): BannerAlert | null {
  if (alerts.length === 0) return null;
  const ordered = newestFirst(alerts);
  return ordered.find((a) => alertPlace(a)) ?? ordered[0] ?? null;
}

/**
 * Когда случилось событие — для порядка в баннере. Берём конец периода
 * сводки; если периода нет, дату записи. Год в подписи сводки часто не
 * пишут: тогда его даёт дата записи, а без неё — начало периода в
 * условном 2000-м, чтобы сравнить месяцы, в том числе через новый год.
 */
function periodPublishedFallback(label: string): string | null {
  const m = /(\d{2}):(\d{2}) (\d{2})\.(\d{2})–/.exec(label);
  if (!m) return null;
  return `2000-${m[4]}-${m[3]}T00:00:00+12:00`;
}

function alertRecencyMs(alert: BannerAlert): number {
  const period = parseBulletinPeriod(alert.description ?? '');
  if (period) {
    const end = periodEndMs(period.label, alert.at ?? periodPublishedFallback(period.label));
    if (end != null) return end;
  }
  if (alert.at) {
    const t = Date.parse(alert.at);
    if (!Number.isNaN(t)) return t;
  }
  return Number.NEGATIVE_INFINITY;
}

/** Свежее событие раньше старого. При равном времени порядок ленты не трогаем. */
function newestFirst(alerts: BannerAlert[]): BannerAlert[] {
  return [...alerts].sort((a, b) => alertRecencyMs(b) - alertRecencyMs(a));
}

export function zoneBanner(
  known: boolean,
  levels: string[],
  /**
   * Действующие предупреждения, показанные НА ЭТОЙ ЖЕ странице ниже.
   *
   * Полевой скриншот владельца 10.08: страница безопасности вела зелёной
   * плашкой «Обстановка нормальная», а под ней в ленте лежало предупреждение
   * МЧС о циклоне важности 2 — «Тургруппам воздержаться от выхода на
   * маршруты», на эту же ночь. Два независимых утверждения об одном мире на
   * одном экране, и верхнее спокойнее нижнего.
   *
   * Причина не в ошибке расчёта: баннер считался ТОЛЬКО по оценке зон
   * (`danger_assessments`), а тревоги живут в `external_alerts`. Он честно
   * отвечал за свой источник — и выдавал этот ответ за обстановку целиком.
   *
   * Отсюда правило: заголовок страницы не может быть спокойнее худшего
   * сигнала, который она сама показывает.
   *
   * Скриншот 19.10 — обратная сторона того же правила: локальные запреты у
   * отдельных вулканов (severity 2) поднимали шапку до голого «Опасность:
   * Высокая» на весь полуостров, хотя все зоны были 0–3 Normal. Уровень не
   * занижаем, но баннер обязан называть место худшего сигнала (`scope`):
   * места предупреждений — из их заголовков, зоны — из её имени. Без места
   * в заголовке честный запасной вариант — «по предупреждениям ниже».
   */
  alerts: BannerAlert[] = [],
  /** Имена зон, параллельные `levels` (та же выборка, `zone_name`). */
  zoneNames: string[] = [],
): { state: 'unknown' | 'calm' | 'alarm'; level: string | null; scope: string | null } {
  const worstAlert = alerts.reduce((max, a) => Math.max(max, a.severity ?? 0), 0);
  const alertLevel = alerts.length > 0 ? severityToLevel(worstAlert) : null;
  const atWorst = alertLevel && alertLevel !== 'low'
    ? newestFirst(alerts.filter((a) => severityToLevel(a.severity ?? 0) === alertLevel))
    : [];
  const mainAlert = mainBannerAlert(atWorst);
  const placeScope = mainAlert
    ? (alertPlace(mainAlert) ?? 'по предупреждениям ниже')
    : null;
  const when = mainAlert ? alertWhenFull(mainAlert) : null;
  const alertScope = placeScope
    ? (when ? placeScope + ' · ' + when : placeScope)
    : null;
  // Про зоны не знаем ничего — но про тревоги знаем: молчать нельзя.
  if (!known || levels.length === 0) {
    if (alertLevel && alertLevel !== 'low') return { state: 'alarm', level: alertLevel, scope: alertScope };
    return { state: 'unknown', level: null, scope: null };
  }

  const worstZone = levels.reduce(
    (max, l) => (RISK_ORDER.indexOf(l) > RISK_ORDER.indexOf(max) ? l : max),
    'low',
  );
  const zoneScope = worstZone !== 'low'
    ? compactPlaces(levels.flatMap((l, i) => (l === worstZone && zoneNames[i] ? [zoneNames[i]] : [])))
    : null;
  const worst = alertLevel && RISK_ORDER.indexOf(alertLevel) > RISK_ORDER.indexOf(worstZone)
    ? alertLevel
    : worstZone;
  if (worst === 'low') return { state: 'calm', level: worst, scope: null };
  // Кто поднял баннер, того место и называем; при равенстве — оба места.
  const scope = alertLevel === worstZone && zoneScope && alertScope
    ? `${zoneScope}; ${alertScope}`
    : RISK_ORDER.indexOf(alertLevel ?? 'low') > RISK_ORDER.indexOf(worstZone)
      ? alertScope
      : zoneScope ?? alertScope;
  return { state: 'alarm', level: worst, scope };
}

function magColor(mag: number): string {
  if (mag >= 5.5) return 'var(--danger)';
  if (mag >= 4.0) return 'var(--warning)';
  return 'var(--text-secondary)';
}

function timeAgo(ms: number): string {
  const diff = Date.now() - ms;
  const h = Math.floor(diff / 3600000);
  const m = Math.floor((diff % 3600000) / 60000);
  if (h > 0) return `${h} ч назад`;
  if (m > 0) return `${m} мин назад`;
  return 'только что';
}


// Единый источник номеров (см. lib/safety/emergency-numbers.ts).
const EMERGENCY_CONTACTS = EMERGENCY_NUMBERS.map(c => ({ name: c.name, number: c.phone }));

// ── Компонент ─────────────────────────────────────────────────────

import { RadarScope, AlertsTicker, SeismicPulse, VolcanoPulse, SRC_LABEL, fmtAgo, LIVE_STATUS_CSS } from '@/components/safety/LiveStatus';
import type { SafetyLiveData } from '@/app/_home/data';
import { geolocationOnce } from '@/lib/geo/current-position';

/**
 * Отметка обновления словами. Отсутствие отметки — не повод молчать: «время
 * обновления неизвестно» и «обновлено только что» — разные вещи, и вторую
 * читатель домысливает сам, если первую не сказать (§4.0).
 */
function stampLabel(at: string | null | undefined): string {
  return at ? `обновлено ${fmtAgo(at)}` : 'время обновления неизвестно';
}

export default function SafetyClient({ live, pushConfigured }: {
  live: SafetyLiveData | null;
  /** Серверное знание о ключе VAPID — кнопка push не мигает в SSR при его отсутствии. */
  pushConfigured?: boolean;
}) {
  const [zones, setZones] = useState<ZoneData[]>([]);
  // Отдельно от самого списка: «зон нет» и «оценку не посчитали» — разные
  // сообщения, и второе нельзя показывать зелёным.
  const [zonesKnown, setZonesKnown] = useState(true);
  const [seismic, setSeismic] = useState<SeismicEvent[]>([]);
  const [seismicSource, setSeismicSource] = useState<string>('');
  const [volcanic, setVolcanic] = useState<VolcanicEvent[]>([]);
  const [volcanoCodes, setVolcanoCodes] = useState<VolcanoStatusRow[]>([]);
  const [weather, setWeather] = useState<WeatherData | null>(null);
  // Как у зон: «событий нет» и «источник не ответил» — разные сообщения. До
  // 16.11 отказ сейсмики и вулканов глотался пустым catch, и экран
  // безопасности писал «Нет событий» и «Предупреждений нет» — сбой читался
  // как «всё спокойно» (§4.0).
  const [seismicKnown, setSeismicKnown] = useState(true);
  const [volcanicKnown, setVolcanicKnown] = useState(true);
  const [weatherKnown, setWeatherKnown] = useState(true);
  const [loading, setLoading] = useState(true);

  const [seismicOpen, setSeismicOpen] = useState(false);
  const [volcanicOpen, setVolcanicOpen] = useState(false);
  const [checkinState, setCheckinState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  /**
   * Обновление данных руками.
   *
   * Четыре исхода, а не два: обновили, идёт, не смогли, сети нет. «Не смогли»
   * и «сети нет» разведены намеренно — на маршруте это разные новости: первая
   * значит «источник молчит, данные прежние», вторая «ты вне связи, и это
   * нормально». Молча вернуть старые цифры со свежим временем было бы худшим
   * из вариантов: человек принял бы решение по вчерашней сейсмике.
   */
  const [refreshState, setRefreshState] = useState<'idle' | 'loading' | 'done' | 'failed' | 'offline'>('idle');
  // Время, когда СБОР опрашивал источники (журнал приёма или сама кнопка).
  // Погода сюда не подмешивается (владелец 26.09): она спрашивается отдельно,
  // и её свежее время выдавало «проверено только что» за МЧС и сейсмику.
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [refreshNote, setRefreshNote] = useState<string | null>(null);
  const router = useRouter();
  // Когда экран перечитывался целиком в последний раз (серверный блок тоже).
  // Ставится при монтировании, а не в рендере: рендер обязан быть чистым.
  const lastScreenLoad = useRef<number>(0);
  // Дожидание сбора после «долго»: таймер и номер попытки. Новое нажатие
  // или уход со страницы обрывают прежнее дожидание.
  const followUpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const followUpGen = useRef(0);

  /**
   * Загрузка всех источников. `fresh` — кнопка «обновить»: она просит сервер
   * пропустить кэш и сходить к источникам. Возвращает, удалось ли получить
   * хоть один живой ответ: без этого кнопка не смогла бы отличить «обновили»
   * от «все источники молчат».
   */
  const loadAll = useCallback(async (fresh = false): Promise<boolean> => {
    // Значение подставляется, ПУТЬ остаётся буквальным: сторож публичных
    // вызовов (public-fetch-edge) читает адреса статикой, и `${q}` сразу за
    // именем роута превращало «/api/safety/seismic» в «/api/safety/seismicX» —
    // непубличный путь, которого нет в реестре. Он поймал это сразу.
    const q = fresh ? '1' : '0';
    let any = false;
    const ok = <T,>(p: Promise<T>) => p.then((v) => { any = true; return v; });
    // Ответ не 2xx — отказ, а не пустой список: тело ошибки без `events`
    // иначе превращалось в «событий нет».
    const body = (r: Response) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    };
    await Promise.all([
      ok(fetch(`/api/public/danger-summary?fresh=${q}`).then(r => r.json()))
        .then((d: { ok?: boolean; zones?: ZoneData[] }) => {
          setZones(d.zones ?? []);
          // ok === false — оценка не посчиталась. Это не «зон нет».
          setZonesKnown(d.ok !== false);
        })
        .catch(() => setZonesKnown(false)),
      ok(fetch(`/api/safety/seismic?fresh=${q}`).then(body))
        .then((d: { events?: SeismicEvent[]; source?: string; checkedAt?: string | null }) => {
          setSeismic(d.events ?? []);
          setSeismicSource(d.source ?? '');
          setSeismicKnown(Array.isArray(d.events));
          if (d.checkedAt) setCheckedAt((prev) => Math.max(prev ?? 0, new Date(d.checkedAt as string).getTime()));
        }).catch(() => setSeismicKnown(false)),
      ok(fetch(`/api/safety/volcanic?fresh=${q}`).then(body))
        .then((d: { events?: VolcanicEvent[]; error?: string; statuses?: { elevated?: VolcanoStatusRow[]; total?: number | null } }) => {
          // Роут отвечает 200 и при отказе, чтобы отказ одной ленты не гасил
          // вторую: новости МЧС не прочитались — `error` и пустой `events`,
          // коды KVERT не прочитались — `statuses.total: null`. Пустой список
          // тогда значит «не знаем», а не «тихо»: прежний не затираем, и
          // «предупреждений нет» не пишем (ревью #3461).
          const newsOk = Array.isArray(d.events) && !d.error;
          const codesOk = typeof d.statuses?.total === 'number';
          if (newsOk) setVolcanic(d.events ?? []);
          // КВЕРТ отдельно от новостей МЧС (см. комментарий у VolcanoStatusRow) —
          // без этого секция ниже видела только новости и звала оранжевый код
          // «предупреждений нет».
          if (codesOk) setVolcanoCodes(d.statuses?.elevated ?? []);
          setVolcanicKnown(newsOk && codesOk);
        }).catch(() => setVolcanicKnown(false)),
      // Прогноз, а не опрос источника: кнопка «обновить» к Open-Meteo не ходит,
      // у прогноза свой кэш на три часа (lib/weather/safety-widget).
      ok(fetch('/api/safety/weather').then(body))
        .then((d: Partial<WeatherData>) => {
          setWeather(d.today ? d as WeatherData : null);
          setWeatherKnown(Boolean(d.today));
        }).catch(() => setWeatherKnown(false)),
    ]);
    return any;
  }, []);

  useEffect(() => {
    lastScreenLoad.current = Date.now();
    void loadAll().finally(() => setLoading(false));
  }, [loadAll]);

  /**
   * Перечитать экран ЦЕЛИКОМ.
   *
   * Радар, лента предупреждений и пульсы приходят пропом `live` — серверным
   * рендером страницы (app/safety/page.tsx). loadAll их не касается: он
   * перечитывает только то, что экран берёт сам. До 01.10 кнопка «Обновить
   * данные» звала один loadAll, и верхний блок — ровно тот, над которым
   * кнопка стоит, — оставался таким, каким страница открылась (владелец:
   * «хоть я и нажимал на радаре обновить данные»). Серверный блок
   * перечитывает router.refresh(): состояние экрана при этом не теряется.
   */
  const reloadScreen = useCallback(async (fresh: boolean): Promise<boolean> => {
    lastScreenLoad.current = Date.now();
    router.refresh();
    return loadAll(fresh);
  }, [router, loadAll]);

  /**
   * «Источники отвечают долго — данные обновятся сами»: обеспечение обещания.
   *
   * Сбор после ответа кнопки не отменяется и дописывает базу сам; экран
   * раз в MANUAL_REFRESH_FOLLOWUP_MS спрашивает время последнего сбора и
   * перечитывается, как только оно ушло дальше `before` — сбора до нажатия.
   * Попыток конечное число, по исчерпании — честная строка, а не вечный
   * опрос. Разбор — lib/safety/manual-refresh.ts.
   */
  const followIngest = useCallback(async (before: string | null) => {
    const gen = ++followUpGen.current;
    for (let i = 0; i < MANUAL_REFRESH_FOLLOWUP_TRIES; i++) {
      await new Promise<void>((resolve) => {
        followUpTimer.current = setTimeout(resolve, MANUAL_REFRESH_FOLLOWUP_MS);
      });
      if (gen !== followUpGen.current) return;
      let checked: string | null = null;
      try {
        const r = await fetch('/api/safety/seismic?fresh=0');
        const d = (await r.json()) as { checkedAt?: string | null };
        checked = d.checkedAt ?? null;
      } catch {
        // Сеть пропала посреди ожидания — это «пока не знаем», попытка не
        // считается удачной; следующая спросит снова.
        checked = null;
      }
      if (gen !== followUpGen.current) return;
      if (ingestFinishedSince(before, checked)) {
        setRefreshNote(null);
        await reloadScreen(false);
        return;
      }
    }
    if (gen === followUpGen.current) setRefreshNote(MANUAL_REFRESH_GAVE_UP_NOTE);
  }, [reloadScreen]);

  // Уход со страницы обрывает дожидание: таймер не переживает экран.
  useEffect(() => () => {
    followUpGen.current++;
    if (followUpTimer.current) clearTimeout(followUpTimer.current);
  }, []);

  // Экран перечитывается сам, пока на него смотрят (01.10, владелец: «почему
  // сам перестал обновляться?»). Сбор на сервере идёт каждые 5 минут, а
  // открытая вкладка его не видела вовсе: перечитывали только кнопка и
  // возврат на вкладку. Раз в SCREEN_AUTO_CHECK_MS экран спрашивает себя,
  // не устарел ли он, и перечитывается не чаще раза в SCREEN_STALE_MS.
  // Скрытую вкладку не трогаем (батарея), без сети тоже — на маршруте это
  // норма, и сохранённое лучше пустого. Возврат на вкладку, открытую давно,
  // перечитывает сразу, не дожидаясь следующего тика.
  useEffect(() => {
    const maybeReload = () => {
      if (document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (!screenIsStale(lastScreenLoad.current, Date.now())) return;
      void reloadScreen(false);
    };
    const tick = setInterval(maybeReload, SCREEN_AUTO_CHECK_MS);
    document.addEventListener('visibilitychange', maybeReload);
    return () => {
      clearInterval(tick);
      document.removeEventListener('visibilitychange', maybeReload);
    };
  }, [reloadScreen]);

  const handleRefresh = useCallback(async () => {
    if (refreshState === 'loading') return;
    // Офлайн проверяется ДО запроса: на маршруте это обычное состояние, и
    // крутить спиннер, чтобы через десять секунд сказать «не смогли», значит
    // тратить батарею и время человека.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setRefreshState('offline');
      return;
    }
    setRefreshState('loading');
    setRefreshNote(null);
    // Прежнее дожидание (если было) больше не нужно: идёт новый сбор.
    followUpGen.current++;
    if (followUpTimer.current) clearTimeout(followUpTimer.current);
    // Сначала сбор — тот же, что супервизор зовёт каждые 5 минут (владелец
    // 26.09: кнопка должна правда обходить источники). Потом перечитываем
    // экран: сбор пишет в базу, экран читает из неё.
    let outcome: ManualRefreshOutcome = 'failed';
    // Время последнего сбора ДО нажатия: по нему дожидание узнает, что
    // сбор, запущенный кнопкой, дописал базу.
    let before: string | null = null;
    try {
      const r = await fetch('/api/safety/refresh', { method: 'POST' });
      const d = (await r.json()) as { outcome?: ManualRefreshOutcome; checked_at?: string | null };
      if (d.outcome) outcome = d.outcome;
      before = d.checked_at ?? null;
      if (d.checked_at) setCheckedAt((prev) => Math.max(prev ?? 0, new Date(d.checked_at as string).getTime()));
    } catch {
      outcome = 'failed';
    }
    setRefreshNote(manualRefreshNote(outcome));
    const any = await reloadScreen(true);
    setRefreshState(outcome === 'failed' && !any ? 'failed' : 'done');
    if (outcome === 'timeout') void followIngest(before);
  }, [reloadScreen, followIngest, refreshState]);


  // Тревоги в баннер обязательны: иначе шапка страницы объявляет норму над
  // собственной лентой предупреждений (полевой скриншот 10.08).
  const banner = zoneBanner(zonesKnown, zones.map(z => z.risk_level), live?.safety.alerts ?? [], zones.map(z => z.zone_name));
  // Считаем оба потока (см. комментарий у VolcanoStatusRow): новость МЧС и
  // живой код KVERT — разные сигналы, даже если про один и тот же вулкан.
  // Занижать сумму дедупом по имени значило бы решить за читателя, что один
  // сигнал перекрывает другой — а он не перекрывает: у кода своё «сейчас»,
  // у новости своё «что случилось».
  const volcanicActive = volcanic.filter(ev => ev.active !== false).length + volcanoCodes.length;

  const handleCheckin = useCallback(() => {
    if (checkinState === 'sending') return;
    setCheckinState('sending');

    const submit = (lat: number | null, lng: number | null) => {
      fetch('/api/safety/checkin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lat, lng }),
      })
        .then(res => setCheckinState(res.ok ? 'sent' : 'error'))
        .catch(() => setCheckinState('error'));
    };

    // Геолокация необязательна: отказ или её отсутствие — законное
    // состояние (§4.0), чек-ин всё равно уходит, просто без координат.
    const geo = geolocationOnce();
    if (geo) {
      geo.getCurrentPosition(
        pos => submit(pos.coords.latitude, pos.coords.longitude),
        () => submit(null, null),
        { timeout: 4000 },
      );
    } else {
      submit(null, null);
    }
  }, [checkinState]);


  // Строка «когда опрашивали источники» — одна на оба места, где стоит
  // кнопка (иконка на радаре и запасная карточка без радара).
  const refreshStatus = refreshState === 'offline'
    ? 'Нет сети — показано сохранённое'
    : refreshState === 'failed'
      ? 'Источники не ответили'
      : refreshState === 'loading'
        ? 'Опрашиваем источники...'
        : checkedAt
          ? `Источники опрошены ${fmtAgo(new Date(checkedAt).toISOString())}${refreshNote ? ` · ${refreshNote}` : ''}`
          : refreshNote ?? 'Опрос источников ещё не удавался';
  const refreshTint = refreshState === 'failed' ? 'var(--warning)' : refreshState === 'offline' ? 'var(--text-muted)' : 'var(--ocean)';
  // Иконка в правом верхнем углу радара (владелец 01.10). 44 px — палец в
  // перчатке; вращение — утилитой Tailwind, своих @keyframes нет (§3).
  const refreshIcon = (
    <button
      type="button"
      onClick={handleRefresh}
      disabled={refreshState === 'loading'}
      aria-label="Обновить данные"
      title="Обновить данные"
      style={{
        width: 44, height: 44, display: 'flex', alignItems: 'center', justifyContent: 'center',
        borderRadius: 12, border: '1px solid var(--border)', background: 'var(--bg-card)',
        cursor: refreshState === 'loading' ? 'default' : 'pointer',
      }}
    >
      <RefreshCw className={`w-5 h-5${refreshState === 'loading' ? ' animate-spin' : ''}`} style={{ color: refreshTint }} />
    </button>
  );

  const bannerColor = banner.state === 'unknown'
    ? 'var(--text-muted)'
    : (RISK_COLORS[banner.level ?? 'low'] ?? 'var(--success)');
  const bannerLabel = banner.state === 'unknown'
    ? 'Оценка по зонам сейчас недоступна'
    : banner.state === 'calm'
      ? 'Обстановка нормальная'
      : `Опасность: ${RISK_LABELS[banner.level ?? 'low']}${banner.scope ? ` — ${banner.scope}` : ''}`;

  const pageAlerts = live?.safety.alerts ?? [];
  const alertTotal = pageAlerts.length;
  const worstShown = pageAlerts.reduce((max, a) => Math.max(max, a.severity ?? 0), 0);
  const mainWarning = banner.state === 'alarm'
    ? mainBannerAlert(pageAlerts.filter((a) => (a.severity ?? 0) === worstShown && severityToLevel(a.severity ?? 0) !== 'low'))
    : null;
  const mainWarningTitle = (() => {
    const title = mainWarning?.title?.trim();
    if (!title) return null;
    const head = title.split(':')[0]?.trim().toLowerCase() ?? '';
    if (NON_PLACE_HEADS.has(head) || /^(доброе утро|добрый день|добрый вечер)/i.test(title)) {
      const desc = mainWarning?.description?.trim();
      if (!desc) return null;
      const sentence = desc.split(/[.!?]\s/)[0];
      return sentence || null;
    }
    return title;
  })();

  return (
    // H1, шапка и прямой ответ — в серверном HTML страницы, выше этого
    // блока (Сыщик, 22.11). Здесь остаётся живая обстановка. paddingBottom
    // страницы — под фиксированный таб-бар: без него последняя карточка
    // пряталась за панелью. Таб-бар — ЕДИНЫЙ BottomNav платформы, его рисует page.tsx.
    <div className={live ? 'grid grid-cols-1 lg:grid-cols-2 lg:items-start lg:gap-10' : undefined}>
      {/* Живая обстановка сразу под лидом: на телефоне радар должен быть
          на первом экране (Сыщик, 22.11, слово владельца после #3720).
          Якорь /safety#radar стоит на серверном H2 над этим блоком.
          live=null (сбой сервера) — секции честно нет, остальная страница работает.
          Карточка подписки — ниже радара, не над ним. */}
      {live && (
        <section className="kh-live kh-safety" style={{ marginBottom: 24 }}>
          <style dangerouslySetInnerHTML={{ __html: LIVE_STATUS_CSS }} />
          <RadarScope
            hazards={live.radar.hazards}
            center={live.radar.center}
            degraded={live.radar.degraded}
            action={refreshIcon}
          />
          <p role="status" aria-live="polite" style={{ margin: '8px 4px 0', fontSize: 12, textAlign: 'right', color: refreshState === 'failed' ? 'var(--warning)' : 'var(--text-muted)' }}>
            {refreshStatus}
          </p>
          {/* Промпт подписки на push. Прежде кнопка жила только в
              /hub/tourist/notifications (за логином, глубоко в кабинете) — и
              подписок было 0, а опасные алерты уходили в пустоту (config-check
              02.08). /safety — публичная и ровно про безопасность: здесь опт-ин
              честен и уместен. Кнопка сама скрывается, если push не поддержан или
              уже включён/заблокирован. */}
          <PushSafetyOffer className="mt-4 mb-2" pushConfigured={pushConfigured} />
          {(live.safety.alerts.length > 0 || live.seismic.events.length > 0
            || live.volcanoes.items.length > 0 || live.volcanoes.degraded) && (
            <div className="safety">
              {live.safety.alerts.length > 0 && (
                <div id="safety-alerts">
                  <AlertsTicker alerts={live.safety.alerts} activeOnly />
                </div>
              )}
              {/* Пульс вулканов — выше сейсмики: вулкан, а не толчок, главная
                  опасность полуострова, и он же был невидим до 02.09. */}
              <VolcanoPulse items={live.volcanoes.items} degraded={live.volcanoes.degraded} />
              {live.seismic.events.length > 0 && (
                <SeismicPulse events={live.seismic.events} source={SRC_LABEL[live.seismic.source]} />
              )}
              {/*
                Отметка времени принадлежит ТОМУ источнику, который её выдал.
                До 07.09 здесь стояла одна цифра на четыре источника, и брали
                её из `location_real_time_status` — таблицы о загруженности и
                режиме работы МЕСТ, не имеющей отношения ни к КВЕРТ, ни к
                КБГС, ни к USGS. Владелец увидел итог на экране: сильнейший
                толчок «5 ч назад» под строкой «обновлено 9 ч назад». Данные
                не могут быть новее собственной отметки обновления.

                У вулканов честная отметка — время последнего наблюдения; у
                сейсмики — `checkedAt`, время последнего ОПРОСА ленты (а не
                `updatedAt`, который равен моменту сборки ответа и всегда
                показывал бы «только что»). Нет отметки — так и говорим.
              */}
              {/* fmtAgo считает «N мин назад» от Date.now(): сервер и браузер
                  могут попасть по разные стороны минуты — гасим #418 здесь. */}
              <div className="src" suppressHydrationWarning>
                {/*
                  У вулканов ДВЕ отметки, и они отвечают на разные вопросы.

                  Владелец 15.09 увидел здесь «КВЕРТ (вулканы) — обновлено 4 дн
                  назад» и спросил, что это значит. Одна строка покрывала два
                  несовместимых состояния: «КВЕРТ четвёртый день не публикует
                  новых наблюдений» (тишина на вулканах, данные верные) и «наш
                  синк четвёртый день лежит» (данные протухли, цвет на экране
                  может быть любым). Отличить их было нельзя — при том что
                  прямо под строкой стоит «Опасность: Высокая».

                  Тот же класс, что разбор 07.09 в комментарии выше: одна цифра
                  на несколько источников. Поэтому «наблюдение» и «спросили»
                  печатаются раздельно и называются своими словами.
                */}
                КВЕРТ (вулканы): наблюдение {live.volcanoes.updatedAt ? fmtAgo(live.volcanoes.updatedAt) : 'без даты'}
                {' · '}спросили {live.volcanoes.checkedAt ? fmtAgo(live.volcanoes.checkedAt) : 'неизвестно когда'}
                {live.seismic.events.length > 0
                  ? ` · ${SRC_LABEL[live.seismic.source]} (толчки) — ${stampLabel(live.seismic.checkedAt)}`
                  : ''}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Вторая колонка на компьютере: рядом с радаром, а не под ним (23.12). */}
      <div className="min-w-0">
      {!live && (
        <PushSafetyOffer className="mb-6" pushConfigured={pushConfigured} />
      )}

      {/* Баннер статуса */}
      {!loading && (
        <div style={{
          background: `color-mix(in srgb, ${bannerColor} 12%, var(--bg-card))`,
          border: `1px solid color-mix(in srgb, ${bannerColor} 30%, transparent)`,
          borderRadius: 10,
          padding: '12px 16px',
          marginBottom: 20,
          display: 'flex',
          alignItems: 'center',
          gap: 10,
        }}>
          <span style={{ width: 10, height: 10, borderRadius: '50%', background: bannerColor, flexShrink: 0 }} />
          <span style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
            <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: 14 }}>{bannerLabel}</span>
            {mainWarningTitle && (
              <span style={{ fontSize: 13, color: 'var(--text-primary)', lineHeight: 1.35 }}>{mainWarningTitle}</span>
            )}
            {banner.state === 'alarm' && alertTotal > 1 && (
              <a href={live ? '#safety-alerts' : '/svodka#svodka-alerts'} style={{ fontSize: 13, fontWeight: 600, color: 'var(--ocean)', textDecoration: 'none' }}>
                Все предупреждения ({alertTotal}) →
              </a>
            )}
          </span>
        </div>
      )}

      {/* Регистрация маршрута в МЧС — одно действие, которое спасает жизнь */}
      <Link href="/register" className="ds-card" style={{
        display: 'flex', alignItems: 'center', gap: 12, padding: '14px 16px', marginBottom: 20,
        textDecoration: 'none', border: '1px solid color-mix(in srgb, var(--danger) 28%, transparent)',
        background: 'color-mix(in srgb, var(--danger) 8%, var(--bg-card))',
      }}>
        <ShieldCheck className="w-6 h-6" style={{ color: 'var(--danger)', flexShrink: 0 }} />
        <span style={{ flex: 1 }}>
          <span style={{ display: 'block', fontWeight: 700, color: 'var(--text-primary)', fontSize: 14 }}>Зарегистрируй маршрут в МЧС</span>
          <span style={{ display: 'block', color: 'var(--text-secondary)', fontSize: 12, marginTop: 2 }}>Бесплатно, заранее. С гидом или сам — спасателям это спасает жизни.</span>
        </span>
        <span style={{ color: 'var(--danger)', fontSize: 18, fontWeight: 700 }}>→</span>
      </Link>

      {/* Инструкции выживания — офлайн-протоколы «что делать при…» */}
      <Link href="/safety/offline" className="ds-card" style={{
        display: 'flex', alignItems: 'center', gap: 12, padding: '14px 16px', marginBottom: 20,
        textDecoration: 'none',
      }}>
        <BookOpen className="w-6 h-6" style={{ color: 'var(--ocean)', flexShrink: 0 }} />
        <span style={{ flex: 1 }}>
          <span style={{ display: 'block', fontWeight: 700, color: 'var(--text-primary)', fontSize: 14 }}>Что делать при ЧП</span>
          <span style={{ display: 'block', color: 'var(--text-secondary)', fontSize: 12, marginTop: 2 }}>Медведь · лежбища · холод · вулкан · потерялся. Работает без интернета.</span>
        </span>
        <span style={{ color: 'var(--ocean)', fontSize: 18, fontWeight: 700 }}>→</span>
      </Link>

      {/* Зоны */}
      {loading ? (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 20 }}>
          {[0,1,2,3].map(i => <div key={i} className="ds-skeleton" style={{ height: 80, borderRadius: 10 }} />)}
        </div>
      ) : zones.length > 0 ? (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 20 }}>
          {zones.map(z => {
            const color = RISK_COLORS[z.risk_level] ?? 'var(--text-secondary)';
            const action = actionLabel(z.recommended_action);
            return (
              <div key={z.zone} className="ds-card" style={{ padding: '12px 14px' }}>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 4 }}>{z.zone_name}</div>
                <div style={{ fontSize: 16, fontWeight: 700, color, marginBottom: 2 }}>
                  Риск: {z.risk_score} <span style={{ fontSize: 12, fontWeight: 600 }}>из 100</span>
                </div>
                <div style={{ fontSize: 12, color }}>{RISK_LABELS[z.risk_level] ?? z.risk_level}</div>
                {action && <div style={{ fontSize: 12, color: 'var(--warning)', marginTop: 4 }}>{action}</div>}
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Обновить данные — запасная карточка, ТОЛЬКО когда радара нет (live
          не пришёл с сервера). При радаре кнопка — иконка в его правом
          верхнем углу (владелец 01.10): у того, что она обновляет. Рядом —
          время ПОСЛЕДНЕЙ ПРОВЕРКИ источников, а не возраст события: «41 ч
          назад» нельзя было отличить от «связи нет». */}
      {!live && (
        <button
          onClick={handleRefresh}
          disabled={refreshState === 'loading'}
          className="ds-card"
          style={{
            width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', marginBottom: 12,
            border: 'none', textAlign: 'left', cursor: refreshState === 'loading' ? 'default' : 'pointer',
            opacity: refreshState === 'loading' ? 0.7 : 1,
          }}
        >
          <RefreshCw
            className={`w-5 h-5${refreshState === 'loading' ? ' animate-spin' : ''}`}
            style={{ color: refreshTint, flexShrink: 0 }}
          />
          <span style={{ flex: 1, fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
            Обновить данные
          </span>
          <span style={{ fontSize: 12, color: refreshState === 'failed' ? 'var(--warning)' : 'var(--text-muted)', textAlign: 'right' }}>
            {refreshStatus}
          </span>
        </button>
      )}

      {/* Чек-ин — мягкий сигнал, НЕ SOS. SOS — только EmergencyAction в шапке. */}
      <button
        onClick={handleCheckin}
        disabled={checkinState === 'sending' || checkinState === 'sent'}
        className="ds-card"
        style={{
          width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', marginBottom: 20,
          border: 'none', textAlign: 'left', cursor: checkinState === 'sent' ? 'default' : 'pointer',
          opacity: checkinState === 'sending' ? 0.7 : 1,
        }}
      >
        <CheckCircle2 className="w-5 h-5" style={{ color: checkinState === 'sent' ? 'var(--success)' : 'var(--ocean)', flexShrink: 0 }} />
        <span style={{ flex: 1, fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
          {checkinState === 'sent' ? 'Отметка отправлена' : checkinState === 'sending' ? 'Отправляем...' : 'Отметить: я в порядке'}
        </span>
        {checkinState === 'error' && (
          <span style={{ fontSize: 12, color: 'var(--danger)' }}>Не отправилось, попробуйте ещё раз</span>
        )}
      </button>

      {/* Сейсмика */}
      <div className="ds-card" style={{ marginBottom: 12, overflow: 'hidden' }}>
        <button
          onClick={() => setSeismicOpen(o => !o)}
          style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', background: 'none', border: 'none', cursor: 'pointer' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Activity size={16} color="var(--ocean)" />
            <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: 14 }}>Сейсмика</span>
            {seismic.length > 0 && (
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                {seismic.length} {plural(seismic.length, 'событие', 'события', 'событий')} ({seismicSource === 'kbgsras' ? 'КБГС РАН' : 'USGS'})
              </span>
            )}
            {!seismicKnown && <span style={{ fontSize: 12, color: 'var(--warning)' }}>не загрузилась</span>}
          </div>
          {seismicOpen ? <ChevronUp size={15} color="var(--text-secondary)" /> : <ChevronDown size={15} color="var(--text-secondary)" />}
        </button>
        {seismicOpen && (
          <div style={{ borderTop: '1px solid var(--border)' }}>
            {!seismicKnown && (
              <p style={{ padding: '12px 16px', margin: 0, color: 'var(--warning)', fontSize: 13 }}>
                {seismic.length === 0
                  ? 'Сейсмика не загрузилась. Это не значит, что толчков не было — обновите позже.'
                  : 'Обновить сейсмику не удалось — ниже прежний список.'}
              </p>
            )}
            {seismic.length === 0 ? (
              seismicKnown && <p style={{ padding: '12px 16px', color: 'var(--text-secondary)', fontSize: 13 }}>Нет событий M2.5+ за последние сутки.</p>
            ) : (
              seismic.map(ev => (
                <div key={ev.id} style={{ padding: '10px 16px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                  <div>
                    <span style={{ fontWeight: 700, color: magColor(ev.magnitude), fontSize: 15 }}>M{ev.magnitude.toFixed(1)}</span>
                    <span style={{ color: 'var(--text-secondary)', fontSize: 12, marginLeft: 8 }}>{ev.depth} км глубина</span>
                    <p style={{ margin: '2px 0 0', color: 'var(--text-primary)', fontSize: 12 }}>{ev.place}</p>
                  </div>
                  <span style={{ color: 'var(--text-muted)', fontSize: 12, whiteSpace: 'nowrap' }}>{timeAgo(ev.time)}</span>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Вулканы */}
      <div className="ds-card" style={{ marginBottom: 12, overflow: 'hidden' }}>
        <button
          onClick={() => setVolcanicOpen(o => !o)}
          style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', background: 'none', border: 'none', cursor: 'pointer' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Flame size={16} color="var(--accent)" />
            <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: 14 }}>Вулканическая активность</span>
            {/* Считаем ДЕЙСТВУЮЩИЕ. Роут отдаёт ещё и неделю истории, и счётчик
                по всему списку обещал бы угрозы, которых уже нет. */}
            {volcanicActive > 0 && (
              <span style={{ fontSize: 12, background: 'color-mix(in srgb, var(--accent) 15%, transparent)', color: 'var(--accent)', padding: '2px 6px', borderRadius: 10 }}>{volcanicActive}</span>
            )}
            {!volcanicKnown && <span style={{ fontSize: 12, color: 'var(--warning)' }}>не загрузились</span>}
          </div>
          {volcanicOpen ? <ChevronUp size={15} color="var(--text-secondary)" /> : <ChevronDown size={15} color="var(--text-secondary)" />}
        </button>
        {volcanicOpen && (
          <div style={{ borderTop: '1px solid var(--border)' }}>
            {!volcanicKnown && (
              <p style={{ padding: '12px 16px', margin: 0, color: 'var(--warning)', fontSize: 13 }}>
                {volcanic.length === 0 && volcanoCodes.length === 0
                  ? 'Данные о вулканах не загрузились. Это не значит, что предупреждений нет — обновите позже.'
                  : 'Часть данных о вулканах не загрузилась — список ниже может быть неполным или прежним.'}
              </p>
            )}
            {volcanic.length === 0 && volcanoCodes.length === 0 ? (
              volcanicKnown && <p style={{ padding: '12px 16px', color: 'var(--text-secondary)', fontSize: 13 }}>Активных вулканических предупреждений нет.</p>
            ) : (
              <>
                {/* Коды KVERT — «сейчас», выше новостей МЧС («что случилось»):
                    тот же порядок приоритета, что у «Пульса вулканов» выше на
                    странице (owner 02.09 — вулкан важнее толчка). */}
                {volcanoCodes.map(v => {
                  const meta = ACC_META[v.color] ?? ACC_META.unassigned;
                  const ageDays = volcanoObservationAgeDays(v.observed_at);
                  const stale = isVolcanoObservationStale(v.observed_at);
                  return (
                    <div key={`kvert-${v.name}`} style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                        <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: 13 }}>{v.name}</span>
                        <span style={{ fontSize: 12, color: meta.token }}>КВЕРТ: {meta.short}{v.ash_height_m ? ` · пепел до ${(v.ash_height_m / 1000).toFixed(1)} км` : ''}</span>
                      </div>
                      {v.summary && <p style={{ color: 'var(--text-secondary)', fontSize: 12, margin: 0 }}>{v.summary}</p>}
                      <p style={{ color: stale ? 'var(--warning)' : 'var(--text-muted)', fontSize: 12, margin: '4px 0 0' }}>
                        {ageDays == null ? 'дата наблюдения не передана' : formatObservationAge(ageDays)}
                        {stale ? ' — устарело' : ''}
                      </p>
                    </div>
                  );
                })}
                {volcanic.map(ev => {
                  // Истёкшее показываем как историю недели, а не как угрозу: тем
                  // же кеглем и цветом оно читается как «действует сейчас».
                  const past = ev.active === false;
                  const sevColor = past
                    ? 'var(--text-muted)'
                    : ev.severity >= 3 ? 'var(--danger)' : ev.severity === 2 ? 'var(--warning)' : 'var(--text-secondary)';
                  return (
                  <div key={ev.id} style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)', opacity: past ? 0.6 : 1 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                      <span style={{ fontWeight: 600, color: past ? 'var(--text-secondary)' : 'var(--text-primary)', fontSize: 13 }}>{ev.title}</span>
                      <span style={{ fontSize: 12, color: sevColor }}>{past ? 'Завершено' : `Уровень ${ev.severity}`}</span>
                    </div>
                    {ev.description && <p style={{ color: 'var(--text-secondary)', fontSize: 12, margin: 0 }}>{ev.description}</p>}
                    {ev.affected_zones.length > 0 && (
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 6 }}>
                        {/* Слаг зоны — внутренний ключ, не имя вулкана: «avachinsky» на
                            предупреждении про Мутновский читался как ошибка тегирования,
                            хотя это верная зона. Человеку — русское имя зоны. */}
                        {ev.affected_zones.map(z => (
                          <span key={z} style={{ fontSize: 12, padding: '2px 6px', background: 'var(--bg-hover)', color: 'var(--text-secondary)', borderRadius: 6 }}>{zoneName(z)}</span>
                        ))}
                      </div>
                    )}
                  </div>
                );
                })}
              </>
            )}
          </div>
        )}
      </div>

      {/* Погода — тот же прогноз, что у Кузьмича и на /weather (08.10). «Сейчас»
          — прогноз текущей части дня, так и подписано: это не замер. */}
      {!weather && !weatherKnown && !loading && (
        <div className="ds-card" style={{ padding: '14px 16px', marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Thermometer size={16} color="var(--ocean)" />
          <span style={{ color: 'var(--warning)', fontSize: 13 }}>Прогноз погоды не загрузился.</span>
          <Link href="/weather" style={{ fontSize: 12, fontWeight: 600, color: 'var(--ocean)' }}>Открыть прогноз →</Link>
        </div>
      )}
      {weather && (
        <div className="ds-card" style={{ padding: '14px 16px', marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Thermometer size={16} color="var(--ocean)" />
            <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: 13 }}>Погода в Петропавловске</span>
            {weather.stale && <span style={{ fontSize: 12, color: 'var(--warning)' }}>источник не отвечает, прогноз прежний</span>}
          </div>
          {weather.now && (
            <div>
              <span style={{ fontWeight: 700, fontSize: 18, color: 'var(--text-primary)' }}>{weather.now.temp ?? '—'}</span>
              <span style={{ color: 'var(--text-secondary)', fontSize: 12, marginLeft: 8 }}>
                прогноз на {weather.now.label}: {weather.now.precip}, {weather.now.wind}
              </span>
            </div>
          )}
          <span style={{ color: 'var(--text-secondary)', fontSize: 12 }}>
            Сегодня {weather.today.temp ?? '—'}, {weather.today.precip}, {weather.today.wind}{weather.today.sky ? `, ${weather.today.sky}` : ''}
          </span>
          <Link href="/weather" style={{ fontSize: 12, fontWeight: 600, color: 'var(--ocean)' }}>Прогноз на неделю по местам →</Link>
        </div>
      )}

      {/* Экстренные контакты */}
      <div className="ds-card" style={{ padding: '14px 16px', marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <Phone size={14} color="var(--danger)" />
          <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: 13 }}>Экстренные контакты</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {EMERGENCY_CONTACTS.map(c => (
            <div key={c.number} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              {/* Номер — одной строкой (04.10, владелец: «не на 2 строчки сам
                  номер»): переносится подпись, а не цифры. Разорванный номер
                  читается как два и набирается с ошибкой. */}
              <span style={{ color: 'var(--text-secondary)', fontSize: 12, flex: 1, minWidth: 0 }}>{c.name}</span>
              <a href={`tel:${c.number.replace(/\s/g, '')}`} style={{ fontWeight: 700, color: 'var(--danger)', fontSize: 13, textDecoration: 'none', whiteSpace: 'nowrap', flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>{c.number}</a>
            </div>
          ))}
        </div>
      </div>


      {/* AI Спасатель — общий с /sos (components/safety/RescueChat, 04.10). */}
      <RescueChat style={{ marginBottom: 32 }} />
      </div>

    </div>
  );
}
