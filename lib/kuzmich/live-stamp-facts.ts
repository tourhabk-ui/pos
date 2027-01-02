/**
 * Метки источника из уже полученных данных (#5032).
 *
 * Сети здесь нет: инструмент передаёт то, что сам прочитал. Время неизвестно —
 * так и записано, а не подменено «сейчас».
 */
import type { LiveSource, LiveStamp } from '@/lib/kuzmich/live-source-line';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import type { AvailabilityOutcome } from '@/lib/kuzmich/tour-availability-tool';
import { KVERT_POLL_STALE_MS, loadVolcanoInput, type VolcanoInput } from '@/lib/kuzmich/volcano-tool';
import type { PkcBoard } from '@/lib/flights/pkc-board';
import { isBoardStale } from '@/lib/flights/pkc-board';
import type { SourceRunRow } from '@/lib/safety/source-freshness';
import { WARNING_SOURCE_FRESH_MS, loadSourceRuns } from '@/lib/safety/source-freshness';

const READ_OK = new Set(['ok', 'empty']);

/**
 * «Данные сохранённые» — только когда источник не ответил и отдан прошлый
 * ответ. Обычная память прогноза на три часа названа временем получения.
 */
export function weatherStamp(opts: { source: LiveSource; at: string | null; failed?: boolean; saved?: boolean }): LiveStamp {
  if (opts.failed) return { kind: 'weather', source: opts.source, verb: 'received', at: null, unavailable: true };
  return { kind: 'weather', source: opts.source, verb: 'received', at: opts.at, ...(opts.saved ? { saved: true } : {}) };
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

const FEED_AUTHOR: ReadonlyArray<{ name: LiveSource; keys: readonly string[]; kind: LiveStamp['kind'] }> = [
  { name: 'МЧС', keys: ['mchs_rss', 'vk_mchs'], kind: 'warning' },
  { name: 'Росгидромет', keys: ['meteoalert'], kind: 'warning' },
  { name: 'Минтур', keys: ['visitkamchatka'], kind: 'closure' },
];

/**
 * Время чтения ленты и настоящий автор. Не прочитана — источник недоступен,
 * в строку «Источник» не входит.
 */
/** null — журнал опроса не прочитан: о каждой ленте «проверить не удалось». */
export function feedReadStamps(rows: readonly SourceRunRow[] | null, now: number = Date.now()): LiveStamp[] {
  return FEED_AUTHOR.map((src) => {
    const times = (rows ?? [])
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

/** Ответ стража: ленты предупреждений — всегда, закрытия и вулканы — если он о них говорит. */
export async function guardianLiveStamps(text: string): Promise<LiveStamp[]> {
  const closure = /закрыт|приостановлен/i.test(text);
  const [rows, volcanoes] = await Promise.all([
    loadSourceRuns(),
    /KVERT/.test(text)
      ? loadVolcanoInput().catch((err: unknown) => { logSwallowedFailure('kuzmich', 'время опроса KVERT', err); return null; })
      : undefined,
  ]);
  return [
    ...feedReadStamps(rows).filter((s) => s.kind === 'warning' || closure),
    ...(volcanoes === undefined ? [] : volcanoLiveStamps(volcanoes ?? { kvert: null, kfegsDate: null, kfegs: null, vona: null })),
  ];
}

/**
 * Метка get_tour_availability — по исходу самой проверки, а не по словам ответа.
 * Числа мест и размер группы в метку не входят.
 */
export function tourAvailabilityLive(outcome: AvailabilityOutcome, checkedAt: string): LiveStamp[] {
  if (outcome === 'none') return [];
  if (outcome === 'failed') return [{ kind: 'tour_seats', source: 'Ведар', verb: 'checked', at: null, unavailable: true }];
  return [{ kind: 'tour_seats', source: 'Ведар', verb: 'checked', at: checkedAt }];
}
