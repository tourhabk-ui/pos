/**
 * «Безопасность маршрута сегодня» на странице тура — данные для серверного
 * блока (слово владельца 04.12: страница тура — «да»; условия Сыщика и макет
 * Эскиза, PR1).
 *
 * Правила блока, они же правила этого модуля:
 *
 *  1. **Каждая строка — с источником и временем.** Нет данных — так и
 *     говорим: «нет данных: …» и называем, чего не смогли узнать. Ноль
 *     предупреждений и «не смогли спросить» — разные слова (§4.0).
 *  2. **Предупреждения не ослаблены и не выдуманы.** Берутся записанные ленты
 *     платформы (`location_real_time_status.active_alerts` места тура и
 *     `external_alerts`), без своего текста вместо причины. Обстановку «по
 *     всему краю» сюда не тянем: чужое предупреждение на карточке тура
 *     размывает доверие к настоящему (комментарий в `_TourDetailClient`).
 *  3. **Закрытие парка — только при записанной связи «тур → парк».** Связь
 *     одна из двух, обе явные данные: главное место тура
 *     (`operator_tours.main_place_id`) записано в `place_park_links`, либо
 *     маршрут тура (`operator_tours.route_id`) называет парк в
 *     `kamchatka_routes.park_name` по тому же правилу, что страница парка
 *     (`routeInParkSql`). Угадывать парк по имени места или по району здесь
 *     нельзя. Связи нет — строки закрытия нет вовсе (она не «нет данных»:
 *     вопрос туру не задан).
 *  4. **Ничего не кэшируем.** Страница тура рендерится на запрос; закрытия,
 *     тревоги и коды читаются из базы при каждом показе, погода — через
 *     `getZoneWeather` (его собственное окно 30 минут называется в подписи
 *     временем замера).
 *  5. **Размера группы здесь нет** и быть не может: модуль его не читает.
 *
 * Только сервер. Разбор вынесен в чистые функции (`build*`) — их судит
 * `tests/unit/tour-safety-today.test.tsx` без базы.
 */

import { pool } from '@/lib/db-pool';
import { isoUtcSql, utcWallIsoSql, UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import { routeInParkSql } from '@/lib/parks/route-in-park';
import { federalizedPark } from '@/lib/safety/park-permit';
import { alertOrigin, UNKNOWN_ORIGIN_TEXT } from '@/lib/safety/alert-origin';
import { alertLineIsTitle } from '@/lib/safety/alert-line';
import { decodeAlertText } from '@/lib/safety/alert-text';
import { recomputeIsStale } from '@/lib/safety/place-day-status';
import { ACC_META, isVolcanoObservationStale, VOLCANO_STALE_DAYS, type AccColor } from '@/lib/services/safety/kvert-vona';
import { getZoneWeather, nearestZoneKey, ZONES } from '@/lib/services/safety/zone-weather';
import { lastIngestAt } from '@/lib/safety/ingest-run';
import { logText } from '@/lib/log/log-text';

export type SafetyRowKey = 'closure' | 'warning' | 'volcano' | 'weather';

/**
 * Как нарисовать строку:
 *  - `closed`  — закрытие парка (единственная красная метка на экране);
 *  - `warning` — действующее предупреждение;
 *  - `info`    — факт без тревоги (код вулкана, погода, «в сводках нет»);
 *  - `nodata`  — «нет данных»: не смогли узнать или вопрос туру не задан.
 */
export type SafetyTone = 'closed' | 'warning' | 'info' | 'nodata';

export interface SafetyItem {
  text: string;
  /** Кто сообщил — словами. Всегда есть: «источник не записан» тоже слова. */
  source: string;
  href?: string | null;
  /** Момент данных (ISO, UTC); null — времени источник не дал, и подпись это говорит. */
  at: string | null;
  /** Чей это момент: «сводка от», «наблюдение», «замер», «пересчёт». */
  atLabel: string;
  /** Пояснение мельче основного текста (необязательно). */
  note?: string;
  /** Для строки закрытия: чем пункт является — настоящее закрытие, «статус не известен» или спокойное «в сводках нет». */
  kind?: 'closure' | 'unknown' | 'calm';
  /** Для строки закрытия: короткие имена парков пункта («Ключевской»), для свёртки. */
  parks?: string[];
}

export interface SafetyRow {
  key: SafetyRowKey;
  label: string;
  tone: SafetyTone;
  items: SafetyItem[];
}

export interface TourSafetyToday {
  rows: SafetyRow[];
  /** Когда приём лент последний раз отработал (ISO); null — не знаем. */
  checkedAt: string | null;
  /**
   * Участки национального парка «Вулканы Камчатки», в которые идёт тур, —
   * по той же записанной связи, что строка закрытия. Пусто — связи нет или
   * она не прочиталась (отказ уходит в лог и в строку «нет данных»).
   */
  federalParks: string[];
}

export interface TourSafetyInput {
  id: number | string;
  main_place_id?: string | null;
  route_id?: string | null;
  latitude?: string | number | null;
  longitude?: string | number | null;
}

/* ─── Чистые разборы ─── */

/** Не больше стольких строк предупреждений на экране; остальные — «и ещё N». */
export const MAX_WARNING_ITEMS = 3;

const NO_DATA = 'нет данных';

/** Заголовок тревоги длиннее — укорачиваем по слову, а не обрываем на букве. */
function clip(text: string, max = 220): string {
  const t = text.trim().replace(/\s+/g, ' ');
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).trim()}…`;
}

export interface ParkAlertRow {
  park_slug: string;
  park_name: string;
  alert_type: string | null;
  title: string | null;
  external_id: string | null;
  source_url: string | null;
  basis_title: string | null;
  basis_url: string | null;
  at_iso: string | null;
}

function originLabel(externalId: string | null, href: string | null, basisTitle?: string | null): string {
  const o = alertOrigin(externalId, href);
  if (o) return o.label;
  if (basisTitle && basisTitle.trim()) return basisTitle.trim();
  return UNKNOWN_ORIGIN_TEXT;
}

/** «Национальный парк «Вулканы Камчатки» — «Ключевской»» → «Ключевской» (кусок после последнего тире). */
export function parkShortName(name: string): string {
  const tail = name.split(/\s+[—–]\s+/).pop() ?? name;
  const t = tail.replace(/[«»"]/g, '').trim();
  return t || name.replace(/[«»"]/g, '').trim() || name;
}

/** Заголовок для сравнения «почти одинаковых» сводок: регистр, знаки и пробелы не считаются. */
function titleKey(title: string): string {
  return title.toLowerCase().replace(/[^a-zа-яё0-9]+/gi, ' ').trim();
}

/**
 * Строка «Закрытие парка». `linked` — связь тура с парками записана (иначе
 * строки нет, и сюда не зовут). Закрытие есть — красная метка; закрытия в
 * записанных сводках нет — спокойная строка со временем последнего прогона
 * приёма: это «в сводках нет», а не «парк открыт».
 *
 * Склейка: на один парк берётся ОДНА сводка — настоящее закрытие важнее
 * «статус не известен», из двух закрытий — позднее по времени (прежние две
 * почти одинаковые сводки одного парка, 03.12 и 20.11, показывались подряд).
 * Парки с одной и той же сводкой (тот же заголовок) называются в одном пункте.
 * Дубль сводки в строке «Предупреждения» отсекает загрузчик по заголовкам
 * ВСЕХ записей, а не только оставленных.
 */
export function buildClosureRow(rows: ParkAlertRow[], checkedAt: string | null): SafetyRow | null {
  if (rows.length === 0) return null;
  const quiet: string[] = [];
  const perPark = new Map<string, ParkAlertRow>();
  const rank = (r: ParkAlertRow) => (r.alert_type === 'park_status_unknown' ? 0 : 1);
  const newer = (a: ParkAlertRow, b: ParkAlertRow) => {
    if (rank(a) !== rank(b)) return rank(a) > rank(b);
    return (a.at_iso ?? '') > (b.at_iso ?? '');
  };
  for (const r of rows) {
    if (!r.title || !r.alert_type) { quiet.push(r.park_name); continue; }
    const cur = perPark.get(r.park_slug);
    if (!cur || newer(r, cur)) perPark.set(r.park_slug, r);
  }

  // Парки с одной сводкой — один пункт.
  const merged = new Map<string, { row: ParkAlertRow; names: string[]; shorts: string[] }>();
  for (const r of perPark.values()) {
    const key = `${r.alert_type}|${titleKey(r.title as string)}`;
    const m = merged.get(key);
    if (m) {
      m.names.push(r.park_name);
      m.shorts.push(parkShortName(r.park_name));
      if ((r.at_iso ?? '') > (m.row.at_iso ?? '')) m.row = r;
    } else {
      merged.set(key, { row: r, names: [r.park_name], shorts: [parkShortName(r.park_name)] });
    }
  }
  const entries = [...merged.values()].sort((a, b) => {
    if (rank(a.row) !== rank(b.row)) return rank(b.row) - rank(a.row);
    return (b.row.at_iso ?? '').localeCompare(a.row.at_iso ?? '');
  });

  const items: SafetyItem[] = [];
  let anyClosed = false;
  for (const { row: r, names, shorts } of entries) {
    const unknown = r.alert_type === 'park_status_unknown';
    if (!unknown) anyClosed = true;
    const parkText = names.map((n) => `«${n}»`).join(', ');
    items.push({
      text: unknown
        ? `Природный парк ${parkText}: статус не известен. ${clip(r.title as string)}`
        : `Природный парк ${parkText}: ${clip(r.title as string)}`,
      source: originLabel(r.external_id, r.source_url, r.basis_title),
      href: r.basis_url ?? r.source_url,
      at: r.at_iso,
      atLabel: 'сводка от',
      note: unknown
        ? undefined
        : 'Даты тура и допуск на маршрут подтверждает оператор.',
      kind: unknown ? 'unknown' : 'closure',
      parks: shorts,
    });
  }
  if (items.length > 0) {
    // Красная метка «Закрыт» — только если есть настоящее закрытие; «статус не
    // известен» закрытием не называется (замечание Bugbot): янтарный тон.
    return { key: 'closure', label: 'Закрытие парка', tone: anyClosed ? 'closed' : 'warning', items };
  }
  const quietNames = [...new Set(quiet)];
  const parks = quietNames.map((n) => `«${n}»`).join(', ');
  return {
    key: 'closure',
    label: 'Закрытие парка',
    tone: 'info',
    items: [{
      text: `В записанных сводках закрытия парка ${parks} сейчас нет. Это не проверка самого парка.`,
      source: 'ленты предупреждений Ведара (МЧС, Минтуризм края, парки)',
      at: checkedAt,
      atLabel: 'последний приём лент',
      kind: 'calm',
      parks: quietNames.map(parkShortName),
    }],
  };
}

/* ─── Свёртка блока: две строки, видимые без клика ─── */

export interface FoldAlert { text: string; source: string; at: string | null }

export interface FoldSummary {
  /** closed — красная плашка; calm — без плашки; nodata — серая «Нет данных». */
  tone: 'closed' | 'calm' | 'nodata';
  badge: 'Закрыт' | 'Нет данных' | null;
  /** Короткая формула первой строки: что закрыто / что не известно. */
  what: string;
  /** Сколько ещё разных закрытий осталось после склейки («+N»). */
  more: number;
  /** Вторая строка: время (может не быть) и источник. */
  at: string | null;
  atLabel: string;
  source: string;
  /**
   * Не null — вторая строка говорит это вместо «время · источник»: у фразы
   * («тур не привязан к парку») нет своего источника, и чужую ленту под неё
   * подписывать нельзя. Подробности по каждой строке — за «Подробнее».
   */
  sourceNote: string | null;
  /** Предупреждения со словами «запрет»/«закрыт» из строки предупреждений — видны и в свёрнутом виде. */
  alerts: FoldAlert[];
}

/** Предупреждение, которое нельзя прятать за кнопкой: запрет выхода, закрытие. */
const HARD_WARNING_RE = /запрет|закрыт|не допуска|ограничен[а-я]* (?:вход|выход|доступ)/i;
export const MAX_FOLD_ALERTS = 2;

function joinParks(parks: string[]): string {
  return [...new Set(parks)].join(', ');
}

/**
 * Что видно у блока без клика (слово владельца 04.12: «свернуть на 2 строчки»).
 * Всё считается из данных блока, ничего не выдумывается: плашка — по тону
 * строки закрытия; название парка — из записи связи; время и источник — от
 * пункта, который показан. Предупреждения о закрытии и запрете выхода не
 * прячутся: они возвращаются отдельным списком `alerts`.
 */
export function safetyFoldSummary(data: TourSafetyToday): FoldSummary {
  const closure = data.rows.find((r) => r.key === 'closure');
  const warning = data.rows.find((r) => r.key === 'warning');
  const alerts: FoldAlert[] = (warning && warning.tone === 'warning' ? warning.items : [])
    .filter((it) => HARD_WARNING_RE.test(it.text))
    .slice(0, MAX_FOLD_ALERTS)
    .map((it) => ({ text: it.text, source: it.source, at: it.at }));

  if (closure && closure.tone === 'closed') {
    const real = closure.items.filter((i) => i.kind !== 'unknown');
    const main = real[0] ?? closure.items[0];
    return {
      tone: 'closed', badge: 'Закрыт',
      what: `Закрытие парка ${joinParks(main.parks ?? []) || 'на маршруте'}`,
      more: Math.max(0, real.length - 1),
      at: main.at, atLabel: main.atLabel, source: main.source, sourceNote: null, alerts,
    };
  }
  if (closure && closure.tone === 'warning') {
    const main = closure.items[0];
    return {
      tone: 'nodata', badge: 'Нет данных',
      what: `Статус парка ${joinParks(main.parks ?? []) || 'на маршруте'} не известен`,
      more: Math.max(0, closure.items.length - 1),
      at: main.at, atLabel: main.atLabel, source: main.source, sourceNote: null, alerts,
    };
  }
  if (closure && closure.tone === 'info') {
    const main = closure.items[0];
    return {
      tone: 'calm', badge: null,
      what: `Закрытия парка ${joinParks(main.parks ?? []) || 'на маршруте'} сейчас нет`,
      more: 0, at: main.at, atLabel: main.atLabel, source: main.source, sourceNote: null, alerts,
    };
  }
  // Строки закрытия нет (связи тура с парком нет) или чтение не удалось.
  const failed = closure && closure.tone === 'nodata';
  const otherRead = data.rows.some((r) => r.key !== 'closure' && r.tone !== 'nodata');
  const first = (closure ?? data.rows[0])?.items[0];
  if (!failed && otherRead) {
    // Остальное прочитано (предупреждения, вулкан или погода): «Нет данных» было бы
    // неправдой, а «спокойно» — тоже. Говорим ровно то, что известно: парк не проверен.
    return {
      tone: 'nodata', badge: null,
      what: 'Закрытие парка не проверено: тур не привязан к парку',
      more: 0, at: null, atLabel: 'время', source: '',
      sourceNote: 'Данные по месту, вулкану и погоде — в «Подробнее»', alerts,
    };
  }
  return {
    tone: 'nodata', badge: 'Нет данных',
    what: failed ? 'Закрытие парка: не удалось прочитать' : 'По месту, вулкану и погоде',
    more: 0, sourceNote: null,
    at: first?.at ?? null, atLabel: first?.atLabel ?? 'время', source: first?.source ?? 'ленты Ведара', alerts,
  };
}

/**
 * Показывать ли блок «Безопасность маршрута сегодня» на карточке тура.
 *
 * Серую плашку без данных не рисуем (макет Эскиза v2, 12.12): вместо неё —
 * спокойная строка «Перед выездом». Но `tone === 'nodata'` у свёртки значит
 * лишь «парк не привязан или статус неизвестен», а не «по месту спокойно»:
 * `alerts` свёртки держит только предупреждения со словами «запрет/закрыт».
 * Поэтому блок остаётся, если есть хоть что-то тревожное или записанное:
 *  - свёртка не «нет данных» (закрытие или спокойный прочитанный статус);
 *  - в свёртке есть жёсткое предупреждение;
 *  - любая строка блока — действующее предупреждение (`warning`, в том числе
 *    шторм, лавины, пепел без слов о закрытии) или закрытие (`closed`);
 *  - записан настоящий авиационный код KVERT (зелёный, жёлтый, оранжевый,
 *    красный); «код не присвоен» и «нет данных» кодом не считаются.
 * Ревью Эскиза PR #4319, 13.12.2026.
 */
const RECORDED_ACC_RE = /авиационный код (?:зелёный|жёлтый|оранжевый|красный)/i;

export function shouldShowSafetyToday(data: TourSafetyToday, fold: FoldSummary = safetyFoldSummary(data)): boolean {
  if (fold.tone !== 'nodata') return true;
  if (fold.alerts.length > 0) return true;
  if (data.rows.some((r) => r.tone === 'warning' || r.tone === 'closed')) return true;
  const volcano = data.rows.find((r) => r.key === 'volcano');
  return Boolean(volcano && volcano.tone !== 'nodata' && volcano.items.some((it) => RECORDED_ACC_RE.test(it.text)));
}

export interface PlaceStatusRow {
  active_alerts: string[] | null;
  rs_at: string | null;
}

export interface AlertSourceRow {
  title: string;
  alert_type: string | null;
  external_id: string | null;
  source_url: string | null;
  basis_title: string | null;
  basis_url: string | null;
  at_iso: string | null;
}

/**
 * Строка «Предупреждения по месту тура». `place` null — у тура нет главного
 * места: предупреждение по месту определить не из чего («нет данных», а не
 * «предупреждений нет»). `skipTitles` — заголовки, уже стоящие в строке закрытия.
 */
export function buildWarningRow(
  place: PlaceStatusRow | null,
  sources: AlertSourceRow[],
  skipTitles: readonly string[],
  now: number = Date.now(),
  placeRecorded = false,
): SafetyRow {
  const label = 'Предупреждения по месту';
  if (!place) {
    return {
      key: 'warning', label, tone: 'nodata',
      items: [{
        text: placeRecorded
          ? `${NO_DATA}: главное место тура не найдено в базе, предупреждения по месту определить нельзя. Общая обстановка по краю — на странице «Безопасность».`
          : `${NO_DATA}: у тура не записано главное место, предупреждения по месту определить не из чего. Общая обстановка по краю — на странице «Безопасность».`,
        source: 'пересчёт сводок по местам Ведара',
        at: null, atLabel: 'пересчёт',
      }],
    };
  }
  const skip = (line: string) => skipTitles.some((t) => alertLineIsTitle(line, t));
  const lines = [...new Set((place.active_alerts ?? []).map((a) => decodeAlertText(a).trim()).filter(Boolean))].filter((l) => !skip(l));
  const stale = recomputeIsStale(place.rs_at, now);
  if (lines.length === 0) {
    if (!place.rs_at) {
      return {
        key: 'warning', label, tone: 'nodata',
        items: [{
          text: `${NO_DATA}: по месту тура пересчёта сводок нет.`,
          source: 'пересчёт сводок по местам Ведара', at: null, atLabel: 'пересчёт',
        }],
      };
    }
    if (stale) {
      return {
        key: 'warning', label, tone: 'nodata',
        items: [{
          text: `${NO_DATA}: пересчёт сводок по месту давно не обновлялся, показывать «предупреждений нет» нельзя.`,
          source: 'пересчёт сводок по местам Ведара', at: place.rs_at, atLabel: 'последний пересчёт',
        }],
      };
    }
    return {
      key: 'warning', label, tone: 'info',
      items: [{
        text: 'Действующих предупреждений по месту тура в записанных сводках нет. Это пересчёт лент, а не проверка самого места.',
        source: 'пересчёт сводок по местам Ведара', at: place.rs_at, atLabel: 'пересчёт',
      }],
    };
  }
  const items: SafetyItem[] = lines.slice(0, MAX_WARNING_ITEMS).map((line) => {
    const src = sources.find((s) => alertLineIsTitle(line, s.title));
    return {
      text: clip(line),
      source: src ? originLabel(src.external_id, src.source_url, src.basis_title) : 'пересчёт сводок по местам Ведара',
      href: src ? (src.basis_url ?? src.source_url) : null,
      at: src?.at_iso ?? place.rs_at,
      atLabel: src?.at_iso ? 'сводка от' : 'пересчёт',
    };
  });
  if (lines.length > MAX_WARNING_ITEMS) {
    items.push({
      text: `и ещё ${lines.length - MAX_WARNING_ITEMS} — полный список на странице места и в «Безопасности».`,
      source: 'пересчёт сводок по местам Ведара', at: place.rs_at, atLabel: 'пересчёт',
    });
  }
  return { key: 'warning', label, tone: 'warning', items };
}

export interface VolcanoRow {
  place_name: string;
  volcano_name: string;
  aviation_color_code: string;
  observed_at: string | null;
  source_url: string | null;
  source_name: string | null;
}

const ACC_WORD: Record<string, string> = { green: 'зелёный', yellow: 'жёлтый', orange: 'оранжевый', red: 'красный' };

/** Строка «Вулкан: код KVERT». Вулкана у тура нет — «нет данных», коды края сюда не тянем. */
export function buildVolcanoRow(rows: VolcanoRow[], now: number = Date.now()): SafetyRow {
  const label = 'Вулкан: код KVERT';
  if (rows.length === 0) {
    return {
      key: 'volcano', label, tone: 'nodata',
      items: [{
        text: `${NO_DATA}: к месту тура не привязан вулкан, кода KVERT для него нет.`,
        source: 'KVERT (ИВиС ДВО РАН), реестр кодов Ведара', at: null, atLabel: 'наблюдение',
      }],
    };
  }
  const items = rows.map((r) => {
    const code = (r.aviation_color_code in ACC_META ? r.aviation_color_code : 'unassigned') as AccColor;
    const stale = isVolcanoObservationStale(r.observed_at, now);
    const word = ACC_WORD[code] ?? null;
    return {
      text: code === 'unassigned'
        ? `${r.place_name}: код не присвоен.`
        : `${r.place_name}: авиационный код ${word} — ${ACC_META[code].label.toLowerCase()}.`,
      source: r.source_name && r.source_name.trim() ? r.source_name.trim() : 'KVERT, ИВиС ДВО РАН',
      href: r.source_url,
      at: r.observed_at,
      atLabel: 'наблюдение',
      note: stale
        ? `Наблюдение старше ${VOLCANO_STALE_DAYS} дней: код мог измениться, сверьте на сайте KVERT.`
        : r.observed_at ? undefined : 'Время наблюдения не записано.',
    };
  });
  // Тон всегда спокойный: красный фон — только у закрытия парка (макет), а
  // «красный» код KVERT — слово в тексте, не цвет блока.
  return { key: 'volcano', label, tone: 'info', items };
}

/** Строка «Погода у места». Точки нет или рядом нет погодной зоны — «нет данных». */
export function buildWeatherRow(
  w: Awaited<ReturnType<typeof getZoneWeather>> | undefined,
  hasPoint: boolean,
): SafetyRow {
  const label = 'Погода у места';
  const src = 'Open-Meteo, модель по точке погодной зоны';
  if (!hasPoint) {
    return {
      key: 'weather', label, tone: 'nodata',
      items: [{ text: `${NO_DATA}: у тура нет координат места, погоду определить не из чего.`, source: src, at: null, atLabel: 'замер' }],
    };
  }
  if (w === undefined) {
    return {
      key: 'weather', label, tone: 'nodata',
      items: [{ text: `${NO_DATA}: рядом с местом тура (в пределах 100 км) нет погодной зоны Ведара.`, source: src, at: null, atLabel: 'замер' }],
    };
  }
  if (w === null) {
    return {
      key: 'weather', label, tone: 'nodata',
      items: [{ text: `${NO_DATA}: источник погоды сейчас не ответил.`, source: src, at: null, atLabel: 'замер' }],
    };
  }
  const sign = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');
  const parts = [`${sign(w.tempC)} °C`];
  if (w.descRu) parts.push(w.descRu.toLowerCase());
  parts.push(`ветер ${w.windKmh} км/ч`);
  if (w.gustKmh != null && w.gustKmh > w.windKmh) parts.push(`порывы до ${w.gustKmh} км/ч`);
  const height = w.elevationM != null ? `, высота точки модели ${w.elevationM} м` : '';
  return {
    key: 'weather', label, tone: 'info',
    items: [{
      text: `Зона «${ZONES[w.key].name}»: ${parts.join(', ')}.`,
      source: src,
      at: w.observedAt,
      atLabel: 'замер',
      note: `Точка модели зоны${height}; до места тура может быть десятки километров. Это сегодня, а не прогноз на даты тура.`,
    }],
  };
}

/* ─── Загрузка из базы ─── */

/** Строки закрытия — только при записанной связи тур → парк (см. шапку, п. 3). */
export const TOUR_PARK_ALERTS_SQL = `
  WITH linked AS (
    SELECT ppl.park_slug AS slug
      FROM place_park_links ppl
     WHERE $1::text IS NOT NULL AND ppl.place_id = $1::text
    UNION
    SELECT pk.slug
      FROM kamchatka_routes kr
      JOIN parks pk ON ${routeInParkSql('kr.park_name', 'pk.search_term', 'pk.display_name')}
     WHERE $2::text IS NOT NULL AND kr.id::text = $2::text
  )
  SELECT pk.slug AS park_slug, pk.display_name AS park_name,
         ea.alert_type, ea.title, ea.external_id, ea.source_url, ea.basis_title, ea.basis_url,
         ${utcWallIsoSql('COALESCE(ea.last_published_at, ea.created_at)')} AS at_iso
    FROM linked
    JOIN parks pk ON pk.slug = linked.slug
    LEFT JOIN external_alerts ea
      ON ea.alert_type IN ('park_closure', 'park_status_unknown')
     AND pk.slug = ANY(ea.affected_parks)
     AND ea.expires_at > ${UTC_WALL_NOW_SQL}
   ORDER BY pk.display_name, ea.created_at DESC NULLS LAST`;

const PLACE_SQL = `
  SELECT p.name AS place_name, p.lat, p.lng, rs.active_alerts, ${isoUtcSql('rs.updated_at')} AS rs_at
    FROM places p
    LEFT JOIN LATERAL (
      SELECT r.active_alerts, r.updated_at
        FROM location_real_time_status r
       WHERE r.agent_route_id = p.ark_id
       ORDER BY r.updated_at DESC NULLS LAST
       LIMIT 1
    ) rs ON TRUE
   WHERE p.id = $1::text
   LIMIT 1`;
// Видимость и слияние места не фильтруем: тревоги и точка места нужны, даже
// если сама страница места скрыта или объединена (замечание Bugbot); имя
// места наружу отсюда не идёт.

const ALERT_SOURCES_SQL = `
  SELECT ea.title, ea.alert_type, ea.external_id, ea.source_url, ea.basis_title, ea.basis_url,
         ${utcWallIsoSql('COALESCE(ea.last_published_at, ea.created_at)')} AS at_iso
    FROM external_alerts ea
   WHERE (ea.expires_at IS NULL OR ea.expires_at > ${UTC_WALL_NOW_SQL})
     AND EXISTS (
       SELECT 1 FROM unnest($1::text[]) AS l(line)
        WHERE l.line = ea.title OR starts_with(l.line, ea.title || ': ')
     )
   ORDER BY ea.created_at DESC`;

const VOLCANO_SQL = `
  SELECT pl.name AS place_name, vs.volcano_name, vs.aviation_color_code,
         CASE WHEN vs.observed_at IS NULL THEN NULL
              ELSE to_char(vs.observed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END AS observed_at,
         vs.source_url, vs.source_name
    FROM places pl
    JOIN volcano_status vs ON vs.place_ark_id = pl.ark_id
   WHERE pl.merged_into_id IS NULL
     AND ((pl.id = $1::text AND pl.location_type = 'volcano')
          OR pl.id IN (SELECT l.volcano_place_id FROM place_volcano_links l WHERE l.place_id = $1::text))
   ORDER BY vs.volcano_name`;

function num(v: string | number | null | undefined): number | null {
  const n = typeof v === 'number' ? v : v == null ? NaN : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Не роняет страницу: отказ одного чтения — строка «нет данных» именно про него, остальные живут. */
async function guarded<T>(what: string, fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
  try {
    return { ok: true, value: await fn() };
  } catch (err) {
    console.error(`[tour-safety-today] ${what}:`, logText(err instanceof Error ? err.message : String(err)));
    return { ok: false };
  }
}

function failedRow(key: SafetyRowKey, label: string, source: string, atLabel: string): SafetyRow {
  return {
    key, label, tone: 'nodata',
    items: [{ text: `${NO_DATA}: не удалось прочитать, попробуйте обновить страницу.`, source, at: null, atLabel }],
  };
}

export async function loadTourSafetyToday(tour: TourSafetyInput): Promise<TourSafetyToday> {
  const placeId = (tour.main_place_id ?? '').trim() || null;
  const routeId = (tour.route_id ?? '').trim() || null;

  const [checkedAt, parkRead, placeRead, volcanoRead] = await Promise.all([
    lastIngestAt(),
    placeId || routeId
      ? guarded('закрытие парка', async () => (await pool.query<ParkAlertRow>(TOUR_PARK_ALERTS_SQL, [placeId, routeId])).rows)
      : Promise.resolve({ ok: true as const, value: [] as ParkAlertRow[] }),
    placeId
      ? guarded('место тура', async () => (await pool.query<PlaceStatusRow & { place_name: string; lat: string | null; lng: string | null }>(PLACE_SQL, [placeId])).rows[0] ?? null)
      : Promise.resolve({ ok: true as const, value: null }),
    placeId
      ? guarded('коды вулканов', async () => (await pool.query<VolcanoRow>(VOLCANO_SQL, [placeId])).rows)
      : Promise.resolve({ ok: true as const, value: [] as VolcanoRow[] }),
  ]);

  const rows: SafetyRow[] = [];

  // 1. Закрытие парка — только при записанной связи; нет связи — строки нет.
  let closureTitles: string[] = [];
  if (!parkRead.ok) {
    rows.push(failedRow('closure', 'Закрытие парка', 'ленты предупреждений Ведара', 'сводка от'));
  } else {
    const closure = buildClosureRow(parkRead.value, checkedAt);
    if (closure) {
      rows.push(closure);
      closureTitles = parkRead.value.map((r) => r.title).filter((t): t is string => Boolean(t));
    }
  }

  // 2. Предупреждения по месту тура.
  const place = placeRead.ok ? placeRead.value : null;
  if (!placeRead.ok) {
    rows.push(failedRow('warning', 'Предупреждения по месту', 'пересчёт сводок по местам Ведара', 'пересчёт'));
  } else {
    const lines = [...new Set((place?.active_alerts ?? []).map((a) => a.trim()).filter(Boolean))];
    const sources = lines.length > 0
      ? await guarded('источники тревог', async () => (await pool.query<AlertSourceRow>(ALERT_SOURCES_SQL, [lines])).rows)
      : { ok: true as const, value: [] as AlertSourceRow[] };
    rows.push(buildWarningRow(place, sources.ok ? sources.value : [], closureTitles, Date.now(), placeId !== null));
  }

  // 3. Код KVERT вулкана места.
  rows.push(volcanoRead.ok
    ? buildVolcanoRow(volcanoRead.value)
    : failedRow('volcano', 'Вулкан: код KVERT', 'KVERT, ИВиС ДВО РАН', 'наблюдение'));

  // 4. Погода: точка места, а нет её — координаты самого тура.
  const lat = num(place?.lat) ?? num(tour.latitude);
  const lng = num(place?.lng) ?? num(tour.longitude);
  const hasPoint = lat != null && lng != null;
  const zone = hasPoint ? nearestZoneKey(lat, lng) : null;
  const weather = zone ? await getZoneWeather(zone) : undefined;
  rows.push(buildWeatherRow(weather, hasPoint));

  const federalParks = parkRead.ok
    ? [...new Set(parkRead.value.filter((r) => federalizedPark(r.park_name)).map((r) => parkShortName(r.park_name)))]
    : [];

  return { rows, checkedAt, federalParks };
}
