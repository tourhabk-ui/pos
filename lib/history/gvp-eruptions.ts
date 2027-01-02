/**
 * Хроника извержений из базы Global Volcanism Program — без сети и базы (#4780).
 *
 * Слой WFS `GVP-VOTW:Smithsonian_VOTW_Holocene_Eruptions`: одна строка — одно
 * извержение. Поля и значения сняты 28.12 с самого сервера ГВП
 * (DescribeFeatureType и GetFeature по Ключевскому, 114 записей):
 *
 *   Activity_Type        — «Confirmed Eruption» или «Uncertain Eruption»;
 *   StartEvidenceMethod  — «Observations: Reported», «Isotopic: 14C
 *                          (uncalibrated)», «Correlation: Tephrochronology» или null;
 *   StartDateYear        — год, до нашей эры отрицательный (-3950);
 *   StartDateYearModifier — «?» у неуверенного года, иначе null;
 *   StartDateMonth/Day   — 0, когда месяц и день неизвестны;
 *   ExplosivityIndexMax  — VEI или null.
 *
 * Чего здесь нет: перевода моделью. Русская строка собирается кодом из полей
 * записи — переводить нечего, а значит и сочинить нечего. Неизвестный способ
 * датировки не переводится догадкой, а показывается в кавычках как есть.
 *
 * Неподтверждённые извержения («Uncertain Eruption») в очередь не идут вовсе:
 * показать их извержением нельзя, а пометка «может быть, было» туристу не нужна.
 *
 * Сеть — в роуте `app/api/cron/history-gvp-eruptions`: из контейнера
 * разработки сервер ГВП закрыт, ходит прод (как у `places-gvp-crosscheck`).
 */

import type { GvpConfirmedPair } from '@/lib/geo/gvp-confirmed-pairs';
import { initialStatus, type MatchSignal, type AttestationStatus } from '@/lib/history/signals';

export const GVP_ERUPTIONS_TYPE = 'GVP-VOTW:Smithsonian_VOTW_Holocene_Eruptions';

const FIELDS = [
  'Volcano_Number', 'Volcano_Name', 'Eruption_Number', 'Activity_Type',
  'ExplosivityIndexMax', 'ExplosivityIndexModifier', 'StartEvidenceMethod',
  'StartDateYearModifier', 'StartDateYear', 'StartDateYearUncertainty',
  'StartDateMonth', 'StartDateDay',
  'EndDateYearModifier', 'EndDateYear', 'EndDateYearUncertainty',
  'EndDateMonth', 'EndDateDay',
] as const;

/** Адрес GetFeature: извержения только названных вулканов, без геометрии. */
export function buildGvpEruptionsUrl(volcanoNumbers: readonly number[]): string {
  const nums = [...new Set(volcanoNumbers)].filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
  if (nums.length === 0) throw new Error('нет номеров вулканов ГВП');
  const params = new URLSearchParams({
    service: 'WFS',
    version: '2.0.0',
    request: 'GetFeature',
    typeName: GVP_ERUPTIONS_TYPE,
    outputFormat: 'application/json',
    propertyName: FIELDS.join(','),
    CQL_FILTER: `Volcano_Number IN (${nums.join(',')})`,
  });
  return `https://webservices.volcano.si.edu/geoserver/GVP-VOTW/wfs?${params.toString()}`;
}

export interface GvpEruptionData {
  Volcano_Number: number;
  Volcano_Name: string | null;
  Eruption_Number: number;
  Activity_Type: string | null;
  ExplosivityIndexMax: number | null;
  ExplosivityIndexModifier: string | null;
  StartEvidenceMethod: string | null;
  StartDateYearModifier: string | null;
  StartDateYear: number | null;
  StartDateYearUncertainty: number | null;
  StartDateMonth: number | null;
  StartDateDay: number | null;
  EndDateYearModifier: string | null;
  EndDateYear: number | null;
  EndDateYearUncertainty: number | null;
  EndDateMonth: number | null;
  EndDateDay: number | null;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim().length > 0 ? v.trim() : null);

function toData(p: Record<string, unknown>): GvpEruptionData | null {
  const vn = num(p.Volcano_Number);
  const en = num(p.Eruption_Number);
  if (vn == null || en == null) return null;
  return {
    Volcano_Number: vn,
    Volcano_Name: str(p.Volcano_Name),
    Eruption_Number: en,
    Activity_Type: str(p.Activity_Type),
    ExplosivityIndexMax: num(p.ExplosivityIndexMax),
    ExplosivityIndexModifier: str(p.ExplosivityIndexModifier),
    StartEvidenceMethod: str(p.StartEvidenceMethod),
    StartDateYearModifier: str(p.StartDateYearModifier),
    StartDateYear: num(p.StartDateYear),
    StartDateYearUncertainty: num(p.StartDateYearUncertainty),
    StartDateMonth: num(p.StartDateMonth),
    StartDateDay: num(p.StartDateDay),
    EndDateYearModifier: str(p.EndDateYearModifier),
    EndDateYear: num(p.EndDateYear),
    EndDateYearUncertainty: num(p.EndDateYearUncertainty),
    EndDateMonth: num(p.EndDateMonth),
    EndDateDay: num(p.EndDateDay),
  };
}

export function isGvpEruptionData(v: unknown): v is GvpEruptionData {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return num(o.Volcano_Number) != null && num(o.Eruption_Number) != null;
}

export interface ParsedGvpEruptions {
  /** Сколько строк вернул сервер — чтобы «ноль разобранных из N» было видно. */
  features: number;
  eruptions: GvpEruptionData[];
  /** Строки без номера вулкана или извержения — не кандидаты. */
  unparsed: number;
  /**
   * Сколько строк сервер объявил (`numberMatched` WFS 2.0 или `totalFeatures`
   * GeoServer). null — не объявил: полноту по нему не проверить (§4.0).
   */
  declared: number | null;
}

function declaredTotal(json: unknown): number | null {
  if (!json || typeof json !== 'object') return null;
  const o = json as Record<string, unknown>;
  for (const v of [o.numberMatched, o.totalFeatures]) {
    if (typeof v === 'number' && Number.isInteger(v) && v >= 0) return v;
  }
  return null;
}

/** Виды активности, которые разбор знает. Иной вид — слой поменялся. */
export const GVP_KNOWN_ACTIVITY = new Set(['Confirmed Eruption', 'Uncertain Eruption']);

/**
 * Можно ли по этому ответу снимать из очереди выписки, чьих извержений в нём
 * нет (Bugbot к #4791). Снятие судит по отсутствию, а отсутствие доказывает
 * только полный ответ. Неполный ответ новые выписки добавляет, а старые не
 * трогает. Отказ — строка словами, она идёт в отчёт прогона.
 *
 * Проверки: нет неразобранных строк; сервер не объявил строк больше, чем
 * прислал; нет незнакомого вида активности; снять пришлось бы не больше
 * десятой части нерассмотренных выписок ГВП (но пять можно всегда) — массовое
 * исчезновение за один прогон похоже на сбой ответа, а не на правку каталога.
 */
export function gvpWithdrawalBlocker(input: {
  features: number;
  unparsed: number;
  declared: number | null;
  unknownActivity: number;
  gone: number;
  pendingBefore: number;
}): string | null {
  if (input.unparsed > 0) {
    return `в ответе ГВП ${input.unparsed} неразобранных строк из ${input.features}`;
  }
  if (input.declared != null && input.declared !== input.features) {
    return `ГВП объявил ${input.declared} строк, а прислал ${input.features}`;
  }
  if (input.unknownActivity > 0) {
    return `у ${input.unknownActivity} извержений незнакомый вид активности`;
  }
  const limit = Math.max(5, Math.floor(input.pendingBefore / 10));
  if (input.gone > limit) {
    return `снять пришлось бы ${input.gone} из ${input.pendingBefore} нерассмотренных выписок, больше предела ${limit}`;
  }
  return null;
}

/** GeoJSON FeatureCollection → записи. Повтор номера извержения — одна запись. */
export function parseGvpEruptions(json: unknown): ParsedGvpEruptions {
  const features = (json as { features?: Array<{ properties?: Record<string, unknown> }> } | null)?.features;
  if (!Array.isArray(features)) return { features: 0, eruptions: [], unparsed: 0, declared: declaredTotal(json) };
  const seen = new Set<number>();
  const eruptions: GvpEruptionData[] = [];
  let unparsed = 0;
  for (const f of features) {
    const d = f?.properties ? toData(f.properties) : null;
    if (!d) { unparsed++; continue; }
    if (seen.has(d.Eruption_Number)) continue;
    seen.add(d.Eruption_Number);
    eruptions.push(d);
  }
  return { features: features.length, eruptions, unparsed, declared: declaredTotal(json) };
}

const MONTHS_GEN = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];

function plural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  if (b >= 2 && b <= 4) return few;
  return many;
}

/** Месяц в именительном: «январь», «март», «май». */
const MONTHS_NOM = [
  'январь', 'февраль', 'март', 'апрель', 'май', 'июнь',
  'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь',
];

function monthYearWords(year: number, month: number): string {
  return `${MONTHS_NOM[month - 1]} ${year} г.`;
}

/** Дата словами — с правильным месяцем в именительном, без морфологии на лету. */
export function gvpDate(
  year: number | null,
  month: number | null,
  day: number | null,
  modifier: string | null,
  uncertainty: number | null,
): string | null {
  if (year == null) return null;
  let s: string;
  if (year < 0) s = `${-year} г. до н. э.`;
  else if (month != null && month >= 1 && month <= 12) {
    s = day != null && day >= 1 && day <= 31 ? `${day} ${MONTHS_GEN[month - 1]} ${year} г.` : monthYearWords(year, month);
  } else s = `${year} г.`;
  if (uncertainty != null && uncertainty > 0) s += ` (± ${uncertainty} ${plural(uncertainty, 'год', 'года', 'лет')})`;
  if (modifier === '?') s = `предположительно ${s}`;
  return s;
}

/**
 * Способ датировки словами. Неизвестный способ не угадывается: показывается
 * как в базе, в кавычках.
 */
export function evidenceWords(method: string | null): string | null {
  if (!method) return null;
  if (/^Observations/i.test(method)) return 'по наблюдениям';
  if (/^Isotopic:\s*14C\s*\(uncalibrated\)/i.test(method)) return 'по радиоуглеродной датировке, без калибровки';
  if (/^Isotopic:\s*14C/i.test(method)) return 'по радиоуглеродной датировке';
  if (/^Correlation:\s*Tephrochronology/i.test(method)) return 'по слоям пепла (тефрохронология)';
  return `способ датировки в базе ГВП: «${method}»`;
}

/** Строка извержения для человека, только из полей записи. */
export function describeGvpEruption(d: GvpEruptionData): string {
  const start = gvpDate(d.StartDateYear, d.StartDateMonth, d.StartDateDay, d.StartDateYearModifier, d.StartDateYearUncertainty);
  const end = gvpDate(d.EndDateYear, d.EndDateMonth, d.EndDateDay, d.EndDateYearModifier, d.EndDateYearUncertainty);
  const parts: string[] = [];
  if (start && end && end !== start) parts.push(`Извержение: началось ${start}, закончилось ${end}`);
  else if (start) parts.push(`Извержение: ${start}`);
  else parts.push('Извержение: год в базе ГВП не указан');
  const ev = evidenceWords(d.StartEvidenceMethod);
  if (ev) parts.push(ev);
  if (d.ExplosivityIndexMax != null) {
    parts.push(`сила по шкале VEI — ${d.ExplosivityIndexMax}${d.ExplosivityIndexModifier ? ` (${d.ExplosivityIndexModifier})` : ''}`);
  }
  const line = parts.join(', ');
  return line.endsWith('.') ? line : `${line}.`;
}

export interface GvpAttestationRow {
  place_id: string;
  source_key: 'gvp-votw';
  locator: string;
  source_version: string;
  scan_url: string;
  original_text: string;
  data: GvpEruptionData;
  observed_year: number | null;
  name_in_source: string | null;
  match_signals: MatchSignal[];
  status: AttestationStatus;
}

/**
 * Признаки совпадения места и вулкана ГВП — из подтверждённой пары
 * (`lib/geo/gvp-confirmed-pairs.ts`, сверка 12.09: расстояние и имя).
 * У пары «только расстояние» признак один — её выписки сразу «не сопоставлено».
 */
export function pairSignals(pair: GvpConfirmedPair): MatchSignal[] {
  const out: MatchSignal[] = [
    { kind: 'distance', detail: `точка места в ${String(pair.distanceKm).replace('.', ',')} км от точки вулкана ГВП «${pair.gvpName}» (сверка 12.09)` },
  ];
  if (pair.confidence === 'exact') {
    out.push({ kind: 'name', detail: `«${pair.gvpName}» в ГВП — «${pair.placeName}» в каталоге` });
  } else if (pair.confidence === 'complex-member') {
    out.push({
      kind: 'name',
      detail: `«${pair.placeName}» — часть комплекса «${pair.gvpName}»: извержение комплекса, не обязательно этой вершины`,
    });
  }
  return out;
}

function stableJson(d: GvpEruptionData): string {
  const o: Record<string, unknown> = {};
  for (const k of FIELDS) o[k] = d[k];
  return JSON.stringify(o);
}

export interface GvpBuildResult {
  rows: GvpAttestationRow[];
  /** Неподтверждённые извержения — в очередь не идут. */
  uncertainSkipped: number;
  /** Извержения вулканов, которых нет среди пар (сервер вернул лишнее). */
  foreignSkipped: number;
}

export function buildGvpAttestations(
  eruptions: readonly GvpEruptionData[],
  pairs: readonly GvpConfirmedPair[],
  sourceVersion: string,
): GvpBuildResult {
  const byVolcano = new Map<number, GvpConfirmedPair[]>();
  for (const p of pairs) {
    const list = byVolcano.get(p.volcanoNumber) ?? [];
    list.push(p);
    byVolcano.set(p.volcanoNumber, list);
  }
  const rows: GvpAttestationRow[] = [];
  let uncertainSkipped = 0;
  let foreignSkipped = 0;
  for (const e of eruptions) {
    if (e.Activity_Type !== 'Confirmed Eruption') { uncertainSkipped++; continue; }
    const owners = byVolcano.get(e.Volcano_Number);
    if (!owners) { foreignSkipped++; continue; }
    for (const pair of owners) {
      const signals = pairSignals(pair);
      rows.push({
        place_id: pair.placeId,
        source_key: 'gvp-votw',
        locator: `${e.Volcano_Number}/${e.Eruption_Number}`,
        source_version: sourceVersion,
        scan_url: `https://volcano.si.edu/volcano.cfm?vn=${e.Volcano_Number}&vtab=Eruptions`,
        original_text: stableJson(e),
        data: e,
        observed_year: e.StartDateYear,
        name_in_source: e.Volcano_Name,
        match_signals: signals,
        status: initialStatus(signals),
      });
    }
  }
  return { rows, uncertainSkipped, foreignSkipped };
}
