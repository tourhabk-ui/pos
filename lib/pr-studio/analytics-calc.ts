/**
 * Счёт вкладки «Аналитика» PR-студии. Чистые функции: данные читает analytics.ts.
 *
 * Каждый переход считается один раз. Площадка визита — источник меток, даже
 * если такой публикации в реестре нет. Связь с публикацией считается отдельно:
 * сколько визитов сошлось с записью реестра и сколько нет. Варианты имени одной
 * площадки складываются. Переходы без меток считаются по хосту внешнего сайта
 * и с метками не смешиваются.
 */
import { analyticsPlatform, analyticsPlatformLabel, platformOfSource, samePlatform } from './platforms';
import type { Publication } from './registry';
import { SHARED_SERIES, UNLINKED_SERIES } from './series';
import { matchedKeys, type UtmSet, type UtmVisitKey } from './utm-sets';

export interface Periods {
  /** Дни периода по порядку. */
  current: string[];
  /** Дни предыдущего такого же периода. */
  previous: string[];
}

/** Строка журнала: визиты одного дня с одним сочетанием меток и одной первой страницей. */
export interface VisitFact extends UtmVisitKey {
  day: string;
  landing: string;
  visits: number;
}

/** Визиты с сочетанием меток, где был целевой шаг. */
export interface StepFact extends UtmVisitKey {
  day: string;
  step: string;
  visits: number;
}

export type Owner = string;

/** Чьи это метки: код площадки, SHARED_SERIES или UNLINKED_SERIES. */
export function keyOwners(keys: readonly UtmVisitKey[], publications: readonly Publication[]): Map<string, Owner> {
  const platforms = new Map<string, Set<string>>();
  for (const p of publications) {
    for (const k of matchedKeys(keys, p.utmSets, p.platform)) platforms.set(k, (platforms.get(k) ?? new Set()).add(p.platform));
  }
  return new Map(keys.map((k) => {
    const all = platforms.get(k.key);
    if (!all) return [k.key, UNLINKED_SERIES];
    if (all.size === 1) return [k.key, [...all][0]];
    // Метки одни на несколько площадок, но источник называет одну из них — переход её.
    const from = platformOfSource(k.source);
    const named = from ? [...all].filter((c) => samePlatform(c, from)) : [];
    return [k.key, named.length === 1 ? named[0] : SHARED_SERIES];
  }));
}

/**
 * Площадка визита с метками. Публикация реестра важнее источника: ролик Shorts
 * с меткой youtube остаётся Shorts. Нет публикации — площадка по источнику.
 */
export function visitPlatform(key: UtmVisitKey, owners: ReadonlyMap<string, Owner>): string {
  const owner = owners.get(key.key);
  if (owner && owner !== UNLINKED_SERIES && owner !== SHARED_SERIES) return owner;
  if (owner === SHARED_SERIES) {
    const from = analyticsPlatform(key.source);
    return from ?? SHARED_SERIES;
  }
  return analyticsPlatform(key.source) ?? UNLINKED_SERIES;
}

/** Связан ли визит с публикацией реестра: хозяин меток — площадка или общие метки. */
export function visitLinked(key: UtmVisitKey, owners: ReadonlyMap<string, Owner>): boolean {
  const owner = owners.get(key.key);
  return owner !== undefined && owner !== UNLINKED_SERIES;
}

/** Относится ли сочетание к выбранной площадке: хозяин публикации или источник меток. */
export function inScope(key: UtmSet & { key: string }, owners: ReadonlyMap<string, Owner>, platform: string | null): boolean {
  if (platform === null) return true;
  return visitPlatform({ ...key, source: key.source, medium: key.medium, campaign: key.campaign }, owners) === platform;
}

const sum = <T>(rows: readonly T[], of: (r: T) => number) => rows.reduce((n, r) => n + of(r), 0);

/** Число за период и за предыдущий. previous null — сравнивать не с чем. */
export interface Compared {
  current: number;
  previous: number | null;
}

export interface PublicationsPart {
  published: Compared;
  /** Опубликованы, но дата не записана: в период и на график не попадают. */
  undated: number;
  days: Array<{ day: string; series: string; value: number }>;
}

export function publicationsPart(all: readonly Publication[], periods: Periods, platform: string | null): PublicationsPart {
  const out = all.filter((p) => p.status === 'published' && (platform === null || p.platform === platform));
  const dated = out.filter((p): p is Publication & { date: string } => p.date !== null);
  const now = new Set(periods.current);
  const before = new Set(periods.previous);
  // Реестр начат позже, чем кончился прошлый период, — сравнивать не с чем.
  const known = dated.some((p) => p.date <= periods.previous[periods.previous.length - 1]);
  return {
    published: { current: dated.filter((p) => now.has(p.date)).length, previous: known ? dated.filter((p) => before.has(p.date)).length : null },
    undated: out.length - dated.length,
    days: dated.filter((p) => now.has(p.date)).map((p) => ({ day: p.date, series: p.platform, value: 1 })),
  };
}

export interface VisitsPart {
  visits: Compared;
  /** Из них связаны с публикациями реестра. */
  linked: number;
  /** С каких площадок были переходы. */
  platforms: Compared;
  days: Array<{ day: string; series: string; value: number }>;
  pages: Array<{ path: string; visits: number }>;
  unlinked: Array<UtmSet & { visits: number }>;
}

const familyOf = (code: string) => (code === 'youtube_shorts' ? 'youtube' : code);

/** hasPrevious — журнал меток вёлся весь прошлый период: иначе «рост» был бы началом записи. */
export function visitsPart(facts: readonly VisitFact[], owners: ReadonlyMap<string, Owner>, periods: Periods, platform: string | null, hasPrevious: boolean): VisitsPart {
  const scoped = facts.filter((f) => inScope(f, owners, platform));
  const now = new Set(periods.current);
  const before = new Set(periods.previous);
  const current = scoped.filter((f) => now.has(f.day));
  const previous = scoped.filter((f) => before.has(f.day));
  const platformsIn = (rows: readonly VisitFact[]) => new Set(rows.map((f) => familyOf(visitPlatform(f, owners))).filter((o) => o !== UNLINKED_SERIES && o !== SHARED_SERIES)).size;
  const pages = new Map<string, number>();
  for (const f of current) pages.set(f.landing, (pages.get(f.landing) ?? 0) + f.visits);
  const loose = new Map<string, UtmSet & { visits: number }>();
  for (const f of current) {
    if (visitLinked(f, owners)) continue;
    const have = loose.get(f.key) ?? { source: f.source, medium: f.medium, campaign: f.campaign, visits: 0 };
    have.visits += f.visits;
    loose.set(f.key, have);
  }
  return {
    visits: { current: sum(current, (f) => f.visits), previous: hasPrevious ? sum(previous, (f) => f.visits) : null },
    linked: sum(current.filter((f) => visitLinked(f, owners)), (f) => f.visits),
    platforms: { current: platformsIn(current), previous: hasPrevious ? platformsIn(previous) : null },
    days: current.map((f) => ({ day: f.day, series: visitPlatform(f, owners), value: f.visits })),
    pages: [...pages].map(([path, visits]) => ({ path, visits })).sort((a, b) => b.visits - a.visits || a.path.localeCompare(b.path)),
    unlinked: [...loose.values()].sort((a, b) => b.visits - a.visits || (a.source ?? '').localeCompare(b.source ?? '') || (a.campaign ?? '').localeCompare(b.campaign ?? '')),
  };
}

export interface PlatformRow {
  platform: string;
  label: string | null;
  /** Опубликовано за период. */
  published: number | null;
  /** Опубликовано всего, вместе с записями без даты. Оба числа null — реестр не прочитался. */
  publishedTotal: number | null;
  /**
   * Можно ли показать число переходов. false — у площадки нет ни меток в
   * реестре, ни визитов с её источником: ноль тогда не факт о площадке.
   */
  tagged: boolean;
  /** null — переходы не прочитались. */
  visits: number | null;
  /** Из visits связаны с публикацией реестра; null — переходы не прочитались. */
  linked: number | null;
  /** Из visits не связаны ни с одной публикацией. */
  unlinked: number | null;
  /** Переходы за период на одну опубликованную за всё время; null — делить не на что или переходов не знаем. */
  perPublication: number | null;
  /** Доля от всех переходов периода с метками; null — переходов не было или не прочитались. */
  share: number | null;
}

export function platformRows(all: readonly Publication[], facts: readonly VisitFact[] | null, owners: ReadonlyMap<string, Owner>, periods: Periods, platform: string | null, linkRead = true): PlatformRow[] {
  const now = new Set(periods.current);
  const current = facts?.filter((f) => now.has(f.day)) ?? null;
  const scoped = current?.filter((f) => inScope(f, owners, platform)) ?? null;
  // Доля — от всех переходов периода и при выбранной площадке: иначе она всегда 100 %.
  const total = current ? sum(current, (f) => f.visits) : 0;
  const visitCodes = scoped ? scoped.map((f) => visitPlatform(f, owners)).filter((c) => c !== UNLINKED_SERIES && c !== SHARED_SERIES) : [];
  const codes = [...new Set([...all.map((p) => p.platform), ...visitCodes])].filter((c) => platform === null || c === platform);
  return codes.map((code) => {
    const own = all.filter((p) => p.platform === code);
    const out = own.filter((p) => p.status === 'published');
    const mine = scoped?.filter((f) => visitPlatform(f, owners) === code) ?? null;
    const visits = mine ? sum(mine, (f) => f.visits) : scoped ? 0 : null;
    const linked = !linkRead || visits === null ? null : mine ? sum(mine.filter((f) => visitLinked(f, owners)), (f) => f.visits) : 0;
    const unlinked = visits === null || linked === null ? null : visits - linked;
    const tagged = own.some((p) => p.utmSets.length > 0) || (visits ?? 0) > 0;
    return {
      platform: code,
      label: own.find((p) => p.platformLabel)?.platformLabel ?? analyticsPlatformLabel(code),
      published: linkRead ? out.filter((p) => p.date !== null && now.has(p.date)).length : null,
      publishedTotal: linkRead ? out.length : null,
      tagged,
      visits,
      linked,
      unlinked,
      perPublication: visits === null || !tagged || out.length === 0 ? null : visits / out.length,
      share: visits === null || !tagged || total === 0 ? null : visits / total,
    };
  }).filter((r) => (r.publishedTotal ?? 0) > 0 || (r.visits ?? 0) > 0)
    .sort((a, b) => (b.visits ?? 0) - (a.visits ?? 0) || (b.published ?? 0) - (a.published ?? 0) || a.platform.localeCompare(b.platform));
}

export interface TopPublication {
  /** Публикации с общими метками — одной строкой: их переходы не разделить. */
  publications: Array<Pick<Publication, 'id' | 'title' | 'url' | 'platform' | 'platformLabel'>>;
  visits: number;
}

export function topPublications(all: readonly Publication[], facts: readonly VisitFact[], periods: Periods, platform: string | null): TopPublication[] {
  const now = new Set(periods.current);
  const byKey = new Map<string, UtmVisitKey & { visits: number }>();
  for (const f of facts) {
    if (!now.has(f.day)) continue;
    const have = byKey.get(f.key);
    if (have) have.visits += f.visits;
    else byKey.set(f.key, { key: f.key, source: f.source, medium: f.medium, campaign: f.campaign, visits: f.visits });
  }
  const keys = [...byKey.values()];
  // Публикации, у которых нашлось общее сочетание меток, сходятся в одну группу.
  const groups: Array<{ keys: Set<string>; publications: Publication[] }> = [];
  for (const p of all) {
    const own = matchedKeys(keys, p.utmSets, p.platform);
    if (own.length === 0) continue;
    const merged = { keys: new Set(own), publications: [p] };
    for (let i = groups.length - 1; i >= 0; i -= 1) {
      if (!own.some((k) => groups[i].keys.has(k))) continue;
      groups[i].keys.forEach((k) => merged.keys.add(k));
      merged.publications = [...groups[i].publications, ...merged.publications];
      groups.splice(i, 1);
    }
    groups.push(merged);
  }
  return groups
    .filter((g) => platform === null || g.publications.some((p) => p.platform === platform))
    .map((g) => ({
      publications: g.publications.map(({ id, title, url, platform: code, platformLabel }) => ({ id, title, url, platform: code, platformLabel })),
      visits: sum([...g.keys], (k) => byKey.get(k)?.visits ?? 0),
    }))
    .sort((a, b) => b.visits - a.visits);
}

export interface StepRow {
  step: string;
  visits: Compared;
}

export function stepRows(steps: readonly string[], facts: readonly StepFact[], owners: ReadonlyMap<string, Owner>, periods: Periods, platform: string | null, hasPrevious: boolean): StepRow[] {
  const now = new Set(periods.current);
  const before = new Set(periods.previous);
  const scoped = facts.filter((f) => inScope(f, owners, platform));
  return steps.map((step) => ({
    step,
    visits: {
      current: sum(scoped.filter((f) => f.step === step && now.has(f.day)), (f) => f.visits),
      previous: hasPrevious ? sum(scoped.filter((f) => f.step === step && before.has(f.day)), (f) => f.visits) : null,
    },
  }));
}

/** Визит без меток: хост внешнего сайта или null, если сайт не записан. Внутренние сюда не входят. */
export interface ReferrerFact {
  day: string;
  host: string | null;
  visits: number;
}

export interface ReferrerRow {
  platform: string;
  label: string;
  host: string | null;
  visits: number;
}

export interface ReferrersPart {
  visits: Compared;
  /** Визиты без меток, у которых внешний сайт не записан. */
  unknown: number;
  days: Array<{ day: string; series: string; value: number }>;
  hosts: ReferrerRow[];
}

export function referrerPlatform(host: string | null): string {
  return analyticsPlatform(host) ?? 'direct';
}

export function referrersPart(facts: readonly ReferrerFact[], periods: Periods, platform: string | null, hasPrevious: boolean): ReferrersPart {
  const attributed = facts.map((f) => ({ ...f, platform: referrerPlatform(f.host) }));
  const scoped = attributed.filter((f) => platform === null || f.platform === platform);
  const now = new Set(periods.current);
  const before = new Set(periods.previous);
  const current = scoped.filter((f) => now.has(f.day) && f.host !== null);
  const previous = scoped.filter((f) => before.has(f.day) && f.host !== null);
  const unknown = sum(scoped.filter((f) => now.has(f.day) && f.host === null), (f) => f.visits);
  const byPlatform = new Map<string, ReferrerRow>();
  for (const f of current) {
    const have = byPlatform.get(f.platform) ?? { platform: f.platform, label: analyticsPlatformLabel(f.platform), host: f.host, visits: 0 };
    have.visits += f.visits;
    if (have.host !== f.host) have.host = null;
    byPlatform.set(f.platform, have);
  }
  return {
    visits: { current: sum(current, (f) => f.visits), previous: hasPrevious ? sum(previous, (f) => f.visits) : null },
    unknown,
    days: current.map((f) => ({ day: f.day, series: f.platform, value: f.visits })),
    hosts: [...byPlatform.values()].sort((a, b) => b.visits - a.visits || a.platform.localeCompare(b.platform)),
  };
}

export interface AiFact {
  day: string;
  engine: string;
  answers: number;
  link: number;
  domain: number;
  /** Искал ли ИИ в интернете; false — отвечал по памяти, ссылок от него не ждут. */
  web: boolean | null;
}

export interface AiShare {
  answers: number;
  link: number;
  domain: number;
}

export interface AiPart {
  current: AiShare | null;
  previous: AiShare | null;
  /** Последний замер за всё время: по нему видно, что период пуст, а замеры есть. */
  lastMeasuredOn: string | null;
  days: Array<AiShare & { day: string }>;
  engines: Array<{ engine: string; current: AiShare; previous: AiShare | null; memoryOnly: boolean }>;
}

function shareOf(rows: readonly AiFact[]): AiShare | null {
  return rows.length === 0 ? null : { answers: sum(rows, (r) => r.answers), link: sum(rows, (r) => r.link), domain: sum(rows, (r) => r.domain) };
}

export function aiPart(facts: readonly AiFact[], periods: Periods, lastMeasuredOn: string | null): AiPart {
  const now = new Set(periods.current);
  const before = new Set(periods.previous);
  const current = facts.filter((f) => now.has(f.day));
  const previous = facts.filter((f) => before.has(f.day));
  const days = [...new Set(current.map((f) => f.day))].sort();
  const engines = [...new Set(current.map((f) => f.engine))].sort();
  return {
    current: shareOf(current),
    previous: shareOf(previous),
    lastMeasuredOn,
    days: days.map((day) => ({ day, ...(shareOf(current.filter((f) => f.day === day)) as AiShare) })),
    engines: engines.map((engine) => {
      const own = current.filter((f) => f.engine === engine);
      return {
        engine, current: shareOf(own) as AiShare, previous: shareOf(previous.filter((f) => f.engine === engine)),
        memoryOnly: own.every((f) => f.web === false),
      };
    }),
  };
}

export interface CrawlerFact {
  day: string;
  family: string;
  hits: number;
  /** Из них ответ «страницы нет». */
  missing: number;
}

export interface CrawlersPart {
  hits: Compared;
  days: Array<{ day: string; series: string; value: number }>;
  families: Array<{ family: string; hits: Compared; missing: number }>;
}

export function crawlersPart(facts: readonly CrawlerFact[], periods: Periods, hasPrevious: boolean): CrawlersPart {
  const now = new Set(periods.current);
  const before = new Set(periods.previous);
  const current = facts.filter((f) => now.has(f.day));
  const previous = facts.filter((f) => before.has(f.day));
  const compare = (family: string | null): Compared => {
    const pick = (rows: readonly CrawlerFact[]) => sum(rows.filter((f) => family === null || f.family === family), (f) => f.hits);
    return { current: pick(current), previous: hasPrevious ? pick(previous) : null };
  };
  return {
    hits: compare(null),
    days: current.map((f) => ({ day: f.day, series: 'crawlers', value: f.hits })),
    families: [...new Set(current.map((f) => f.family))]
      .map((family) => ({ family, hits: compare(family), missing: sum(current.filter((f) => f.family === family), (f) => f.missing) }))
      .sort((a, b) => b.hits.current - a.hits.current),
  };
}
