/**
 * Наборы меток публикации: чтение из строки списка и сверка с визитами.
 *
 * В списке метки пишут по-разному: полной ссылкой, строкой «UTM: ?utm_source=…»,
 * параметрами без «?», в обратных кавычках, с &amp;. У одной публикации бывает
 * несколько разных наборов (в статье три ссылки с тремя кампаниями).
 *
 * Значения чистятся тем же правилом, что в журнале просмотров (pageViewUtm):
 * иначе метка из списка не сошлась бы со своей же записью в page_views.
 *
 * Модуль без базы и без node-зависимостей: его читает и браузер.
 */
import { decodeHtmlEntities } from '@/lib/html/entities';
import { pageViewUtm } from '@/lib/analytics/utm';
import { platformOfSource, samePlatform } from './platforms';

export interface UtmSet {
  source: string | null;
  medium: string | null;
  campaign: string | null;
}

/** Визиты с одним сочетанием меток. */
export interface UtmVisitKey extends UtmSet {
  key: string;
}

const FIELDS = ['source', 'medium', 'campaign'] as const;

export const utmKey = (u: UtmSet): string => `${u.source ?? ''}\u0000${u.medium ?? ''}\u0000${u.campaign ?? ''}`;

/** «dzen · article · zima» — набор меток словами; незаписанная метка названа. */
export function utmWords(u: UtmSet): string {
  return `${u.source ?? 'источник не записан'} · ${u.medium ?? 'тип не записан'} · ${u.campaign ?? 'кампания не записана'}`;
}

/** Набор a уже содержится в b: каждая его метка стоит и в b. */
function within(a: UtmSet, b: UtmSet): boolean {
  return FIELDS.every((f) => a[f] === null || a[f] === b[f]);
}

/** Без повторов и без обрывков: «кампания zima» рядом с полным набором той же кампании ничего не добавляет. */
export function uniqueSets(sets: readonly UtmSet[]): UtmSet[] {
  const useful = sets.filter((s) => s.source !== null || s.campaign !== null);
  const distinct = [...new Map(useful.map((s) => [utmKey(s), s])).values()];
  return distinct.filter((s) => !distinct.some((o) => o !== s && within(s, o)));
}

const PARAM = /utm_(source|medium|campaign)\s*=\s*([^\s&?#|"'«»<>()[\]`,;]+)/giu;
/** Что может стоять между метками одного набора. */
const GLUE = /^[\s&,;?`]*(?:и[\s`]+)?$/u;

function decoded(v: string): string {
  try { return decodeURIComponent(v.replace(/\+/g, ' ')); } catch { return v; }
}

/** Наборы меток из текста без адресов. Повторилась метка или между метками стоит текст — начался новый набор. */
function setsInText(text: string): UtmSet[] {
  const out: UtmSet[] = [];
  let current: UtmSet | null = null;
  let end = 0;
  for (const m of text.matchAll(PARAM)) {
    const field = m[1].toLowerCase() as (typeof FIELDS)[number];
    if (!current || current[field] !== null || !GLUE.test(text.slice(end, m.index))) {
      current = { source: null, medium: null, campaign: null };
      out.push(current);
    }
    current[field] = pageViewUtm(decoded(m[2]));
    end = m.index + m[0].length;
  }
  return out;
}

const ANY_URL = /https?:\/\/[^\s<>"'«»|`]+/giu;

/**
 * Все наборы меток строки. Метки чужих адресов не берутся: переход считается
 * только по ссылке на vedarai.ru.
 */
export function utmSetsIn(line: string): UtmSet[] {
  const text = decodeHtmlEntities(line).replace(/\\([_&?=])/gu, '$1');
  const sets: UtmSet[] = [];
  const rest = text.replace(ANY_URL, (url) => {
    const host = /^https?:\/\/(?:www\.)?([^/?#:]+)/iu.exec(url)?.[1]?.toLowerCase();
    if (host === 'vedarai.ru') sets.push(...setsInText(url));
    return ' \u0001 ';
  });
  sets.push(...setsInText(rest));
  return uniqueSets(sets);
}

/**
 * Относится ли визит с этими метками к публикации. Записанные метки набора
 * обязаны совпасть; незаписанная — «не знаем», она не мешает. Но если в списке
 * нет utm_source, источник визита не должен называть другую площадку: иначе
 * одна кампания в ВКонтакте и на YouTube приписалась бы обеим.
 */
export function visitFits(visit: UtmSet, set: UtmSet, platform: string): boolean {
  if (!within(set, visit)) return false;
  if (set.source !== null) return true;
  const from = platformOfSource(visit.source);
  return from === null || samePlatform(from, platform);
}

/** Ключи сочетаний, которые относятся к публикации, — каждый один раз. */
export function matchedKeys(visits: readonly UtmVisitKey[], sets: readonly UtmSet[], platform: string): string[] {
  return visits.filter((v) => sets.some((s) => visitFits(v, s, platform))).map((v) => v.key);
}
