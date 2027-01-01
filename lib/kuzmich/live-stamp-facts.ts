/**
 * Метки источника из уже полученных данных (#5032).
 *
 * Сети здесь нет: инструмент передаёт то, что сам прочитал. Время неизвестно —
 * так и записано, а не подменено «сейчас».
 */
import type { LiveStamp } from '@/lib/kuzmich/live-source-line';
import { KVERT_POLL_STALE_MS, type VolcanoInput } from '@/lib/kuzmich/volcano-tool';
import type { PkcBoard } from '@/lib/flights/pkc-board';
import { isBoardStale } from '@/lib/flights/pkc-board';
import type { SourceRunRow } from '@/lib/safety/source-freshness';
import { WARNING_SOURCE_FRESH_MS } from '@/lib/safety/source-freshness';

const READ_OK = new Set(['ok', 'empty']);

/** Свежий приём — не кэш. Старше этого прогноз из памяти подписывается «данные сохранённые». */
export const WEATHER_FRESH_MS = 2 * 60_000;

export function weatherStamp(opts: {
  source: string;
  at: string | null;
  now?: number;
  failed?: boolean;
  saved?: boolean;
  stale?: boolean;
}): LiveStamp {
  const now = opts.now ?? Date.now();
  if (opts.failed) {
    return { kind: 'weather', source: opts.source, verb: 'received', at: null, unavailable: true };
  }
  const atMs = opts.at ? Date.parse(opts.at) : NaN;
  const age = Number.isFinite(atMs) ? now - atMs : null;
  const saved = opts.saved === true || (age !== null && age > WEATHER_FRESH_MS);
  return {
    kind: 'weather',
    source: opts.source,
    verb: 'received',
    at: opts.at,
    saved,
    stale: opts.stale === true,
  };
}

/** Время опроса KVERT. Нет строк и нет момента — время неизвестно, не «сейчас». */
export function volcanoLiveStamps(input: VolcanoInput, nowMs: number = Date.now()): LiveStamp[] {
  if (input.kvert === null) {
    return [{ kind: 'volcano', source: 'KVERT', verb: 'received', at: null, unavailable: true }];
  }
  const polled = input.kvert.map((k) => k.polled_at).filter((x): x is string => !!x)
    .sort((a, b) => Date.parse(a) - Date.parse(b)).pop() ?? null;
  const polledMs = polled ? Date.parse(polled) : NaN;
  const stale = Number.isFinite(polledMs) && nowMs - polledMs > KVERT_POLL_STALE_MS;
  return [{
    kind: 'volcano',
    source: 'KVERT',
    verb: 'received',
    at: polled,
    stale,
  }];
}

export function flightLiveStamps(board: PkcBoard, now: Date = new Date()): LiveStamp[] {
  const bothFailed = board.departures.kind === 'failed' && board.arrivals.kind === 'failed';
  if (bothFailed && !board.held) {
    return [{ kind: 'flight', source: 'табло Елизово', verb: 'received', at: null, unavailable: true }];
  }
  return [{
    kind: 'flight',
    source: 'табло Елизово',
    verb: 'received',
    at: board.fetchedAt || null,
    saved: Boolean(board.held),
    stale: board.fetchedAt ? isBoardStale(board.fetchedAt, now) : false,
  }];
}

const FEED_AUTHOR: ReadonlyArray<{ name: string; keys: readonly string[]; kind: LiveStamp['kind'] }> = [
  { name: 'МЧС', keys: ['mchs_rss', 'vk_mchs'], kind: 'warning' },
  { name: 'Росгидромет', keys: ['meteoalert'], kind: 'warning' },
  { name: 'Минтур', keys: ['visitkamchatka'], kind: 'closure' },
];

/**
 * Время чтения ленты и настоящий автор. Не прочитана — источник недоступен,
 * в строку «Источник» не входит.
 */
export function feedReadStamps(rows: readonly SourceRunRow[], now: number = Date.now()): LiveStamp[] {
  return FEED_AUTHOR.map((src) => {
    const times = rows
      .filter((r) => src.keys.includes(r.source_key) && READ_OK.has(r.last_status ?? '') && r.last_run_at !== null)
      .map((r) => new Date(r.last_run_at as string | Date).getTime())
      .filter((t) => Number.isFinite(t));
    const last = times.length > 0 ? Math.max(...times) : null;
    if (last === null) {
      return { kind: src.kind, source: src.name, verb: 'received' as const, at: null, unavailable: true };
    }
    return {
      kind: src.kind,
      source: src.name,
      verb: 'received' as const,
      at: new Date(last).toISOString(),
      stale: now - last > WARNING_SOURCE_FRESH_MS,
    };
  });
}

/** Публикация сводки, когда чтения ленты нет, а дата выпуска есть. */
export function publishedStamp(kind: LiveStamp['kind'], source: string, at: string | null): LiveStamp {
  return { kind, source, verb: 'published', at, unavailable: false };
}

const TOUR_UNCHECKED = /проверить не смог|не проверены|Ошибка при выполнении запроса/i;

/**
 * Все ветки get_tour_availability, где Ведар сверился. Числа мест и размер
 * группы в метку не входят. Не смог проверить — строка источника не ставится.
 */
export function tourAvailabilityLive(text: string, checkedAt: string): LiveStamp[] {
  if (TOUR_UNCHECKED.test(text)) {
    return [{ kind: 'tour_seats', source: 'Ведар', verb: 'checked', at: null, unavailable: true }];
  }
  return [{ kind: 'tour_seats', source: 'Ведар', verb: 'checked', at: checkedAt }];
}
