/**
 * Спортивные события Камчатки — открытые данные sport41.ru (владелец 24.12:
 * «сделай страницу событий с sport41.ru»).
 *
 * Источник — https://sport41.ru/api/events, на самом сайте он подписан
 * «Открытые данные»: события, прошедшие проверку портала (`approved`), время
 * камчатское. Своей таблицы и крона нет: список читается по запросу и помнится
 * час, портал не дёргается на каждый заход.
 *
 * Телефонов, организаторов и описаний в открытых данных нет, и со страниц
 * портала мы их не берём (там бывают личные номера): за ними — ссылка на само
 * событие у источника.
 *
 * Исходы (§4.0): список прочитан; источник не ответил, но есть прежний снимок
 * (`stale`); не прочитан — `failed`, и страница не говорит «событий нет».
 */
import { z } from 'zod';

export const SPORT41_API_URL = 'https://sport41.ru/api/events';
export const SPORT41_SITE_URL = 'https://sport41.ru/events';

export type SportEventFee = 'free' | 'paid' | 'mixed';

export interface SportEvent {
  id: number;
  title: string;
  /** День по Камчатке, «2027-01-04». */
  date: string;
  start: string;
  end: string | null;
  sport: string;
  /** null — источник назвал условие, которого мы не знаем. */
  fee: SportEventFee | null;
  /** Метка источника «Детям из семей СВО». */
  forSvoFamilies: boolean;
  /** Площадка; уточнение («стартовая поляна») — отдельно. */
  venue: string | null;
  venueNote: string | null;
  /** Карточка события на sport41.ru: программа, запись, контакты. */
  url: string;
}

export const SPORT_FEE_WORDS: Record<SportEventFee, string> = {
  free: 'Бесплатно',
  paid: 'Платно',
  mixed: 'Частично платно',
};

/** Площадка с уточнением, как её назвал источник; не назвал — пусто. */
export const sportEventPlace = (e: SportEvent): string => [e.venue, e.venueNote].filter(Boolean).join(', ');

/** Что об этом событии напечатано в афише: вид, площадка, оплата, для кого. Только записанное. */
export function sportEventFacts(e: SportEvent): string[] {
  return [e.sport, sportEventPlace(e), e.fee ? SPORT_FEE_WORDS[e.fee] : '', e.forSvoFamilies ? SVO_WORDS : ''].filter(Boolean);
}

/** Метка источника о том, для кого событие. */
export const SVO_WORDS = 'Детям из семей СВО';

export type SportEventsRead =
  | { kind: 'ok'; events: SportEvent[]; until: string | null; fetchedAt: string; stale: boolean }
  | { kind: 'failed'; reason: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^\d{2}:\d{2}$/;

const rowSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().trim().min(1).max(300),
  event_date: z.string().regex(DAY),
  start_time: z.string().regex(HHMM),
  end_time: z.string().nullish(),
  sport: z.string().nullish(),
  fee: z.string().nullish(),
  audience_svo: z.union([z.number(), z.boolean()]).nullish(),
  status: z.literal('approved'),
  facility_name: z.string().nullish(),
  other_venue: z.string().nullish(),
});
const feedSchema = z.object({
  period: z.object({ to: z.string().regex(DAY) }).nullish(),
  results: z.array(z.unknown()),
});

const quotes = (s: string): string => s.replace(/"([^"]*)"/g, '«$1»');

/** Набор источника приводится к виду сайта: «ёлочки», без КАПСА и точки в конце. Слова не меняются. */
export function tidyTitle(raw: string): string {
  let s = quotes(raw.replace(/\s+/g, ' ').trim());
  if (s === s.toUpperCase()) s = s.toLowerCase();
  if (/[^.]\.$/.test(s)) s = s.slice(0, -1);
  return s.replace(/^[^\p{L}\d]*\p{L}/u, (head) => head.toUpperCase());
}

const textOrNull = (v: string | null | undefined): string | null => (v && v.trim() ? tidyTitle(v) : null);

export function parseSport41(json: unknown, fetchedAt: string): SportEventsRead {
  const feed = feedSchema.safeParse(json);
  if (!feed.success) return { kind: 'failed', reason: 'ответ не того вида — sport41.ru сменил формат' };
  const events: SportEvent[] = [];
  let skipped = 0;
  for (const raw of feed.data.results) {
    const row = rowSchema.safeParse(raw);
    if (!row.success) { skipped += 1; continue; }
    const r = row.data;
    events.push({
      id: r.id,
      title: tidyTitle(r.title),
      date: r.event_date,
      start: r.start_time,
      end: r.end_time && HHMM.test(r.end_time) ? r.end_time : null,
      sport: textOrNull(r.sport) ?? 'Спорт',
      fee: r.fee === 'free' || r.fee === 'paid' || r.fee === 'mixed' ? r.fee : null,
      forSvoFamilies: Boolean(r.audience_svo),
      venue: textOrNull(r.facility_name),
      venueNote: r.other_venue?.trim() ? quotes(r.other_venue.trim()) : null,
      url: `${SPORT41_SITE_URL}?day=${r.event_date}#event-${r.id}`,
    });
  }
  if (skipped > 0) console.error(`[sport41] событий не разобрано: ${skipped} из ${feed.data.results.length}`);
  if (events.length === 0 && skipped > 0) return { kind: 'failed', reason: 'ни одно событие не разобралось — sport41.ru сменил формат' };
  events.sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`) || a.id - b.id);
  return { kind: 'ok', events, until: feed.data.period?.to ?? null, fetchedAt, stale: false };
}

/** Событие кончилось (по Камчатке, UTC+12). Конец не назван — живёт до конца своего дня. */
export function isOver(e: SportEvent, now: Date): boolean {
  const end = e.end && e.end > e.start ? `${e.end}:00` : '23:59:59';
  return Date.parse(`${e.date}T${end}+12:00`) < now.getTime();
}

/** Предстоящие и идущие события по дням, дни по порядку. */
export function upcomingByDay(events: SportEvent[], now: Date): Array<{ date: string; events: SportEvent[] }> {
  const days: Array<{ date: string; events: SportEvent[] }> = [];
  for (const e of events) {
    if (isOver(e, now)) continue;
    const last = days[days.length - 1];
    if (last?.date === e.date) last.events.push(e);
    else days.push({ date: e.date, events: [e] });
  }
  return days;
}

const OK_TTL_MS = 60 * 60_000;
const FAIL_TTL_MS = 60_000;
const TIMEOUT_MS = 5_000;
const ATTEMPTS = 2;
const USER_AGENT = 'Mozilla/5.0 (compatible; VedarBot/1.0; +https://vedarai.ru)';

let lastGood: Extract<SportEventsRead, { kind: 'ok' }> | null = null;
let current: { read: SportEventsRead; expiresAt: number } | null = null;
let inFlight: Promise<SportEventsRead> | null = null;

async function readFeed(now: Date, fetchImpl: typeof fetch): Promise<SportEventsRead> {
  let reason = '';
  for (let i = 1; i <= ATTEMPTS; i += 1) {
    try {
      const res = await fetchImpl(SPORT41_API_URL, {
        headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) { reason = `sport41.ru ответил HTTP ${res.status}`; continue; }
      const read = parseSport41(await res.json(), now.toISOString());
      if (read.kind === 'ok') return read;
      reason = read.reason;
      break;
    } catch (err: unknown) {
      reason = `sport41.ru не ответил (${err instanceof Error ? err.message : String(err)})`;
    }
  }
  console.error('[sport41] не прочитано:', reason);
  return { kind: 'failed', reason };
}

/**
 * Прежний снимок весь в прошлом, а источник молчит: о предстоящем мы не знаем,
 * и это отказ. Решается здесь, чтобы шапка, список и разметка говорили одно (ревью #4558).
 */
function honest(read: SportEventsRead, now: Date): SportEventsRead {
  return read.kind === 'ok' && read.stale && read.events.every((e) => isOver(e, now))
    ? { kind: 'failed', reason: 'sport41.ru не отвечает, а прежний список уже прошёл' }
    : read;
}

/** Список событий: удачный снимок помнится час; отказ — минуту, и вместо него отдаётся прежний снимок. */
export async function loadSportEvents(now: Date = new Date(), fetchImpl: typeof fetch = fetch): Promise<SportEventsRead> {
  if (current && current.expiresAt > now.getTime()) return honest(current.read, now);
  inFlight ??= readFeed(now, fetchImpl).then((read) => {
    if (read.kind === 'ok') lastGood = read;
    const shown: SportEventsRead = read.kind === 'failed' && lastGood ? { ...lastGood, stale: true } : read;
    current = { read: shown, expiresAt: now.getTime() + (read.kind === 'ok' ? OK_TTL_MS : FAIL_TTL_MS) };
    return shown;
  }).finally(() => { inFlight = null; });
  return honest(await inFlight, now);
}

/** Время последнего удачного снимка из памяти процесса, без запроса к источнику (для sitemap). */
export function peekSportEventsFetchedAt(): string | null {
  return lastGood?.fetchedAt ?? null;
}

/** Для тестов: забыть снимки. */
export function resetSportEventsCache(): void {
  lastGood = null;
  current = null;
  inFlight = null;
}
