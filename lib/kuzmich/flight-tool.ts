/**
 * Кузьмич: «мой рейс задержан?» — по табло аэропорта Елизово (lib/flights/pkc-board).
 *
 * Только то, что на табло: время по расписанию, ожидаемое, статус словами
 * аэропорта. Причину задержки табло не называет — и Кузьмич её не называет.
 * Табло не прочиталось — так и сказано, с телефоном справочной: «задержек
 * нет» по непрочитанному табло было бы враньём (§4.0).
 */
import {
  loadPkcBoard, kamchatkaClock, lateWords, isDisrupted, dedupeCodeshareFlights,
  heldWords, PKC_BOARD_URL, PKC_INFO_PHONE,
  type BoardFlight, type BoardRead, type PkcBoard,
} from '@/lib/flights/pkc-board';
import { loadAirportMetar, metarLines, type MetarRead } from '@/lib/flights/metar';
import type { SourceNote } from '@/lib/mcp/source-note';

/** Кириллица, похожая на латиницу видом: «РТК-107» набрано вместо «PTK-107». */
const LOOKS_LATIN: Record<string, string> = { А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X', У: 'Y' };
/** Кириллица по звучанию: «су 1731» — это SU 1731 (Аэрофлот). */
const SOUNDS_LATIN: Record<string, string> = {
  А: 'A', Б: 'B', В: 'V', Г: 'G', Д: 'D', Е: 'E', Ё: 'E', Ж: 'ZH', З: 'Z', И: 'I', Й: 'Y', К: 'K', Л: 'L', М: 'M',
  Н: 'N', О: 'O', П: 'P', Р: 'R', С: 'S', Т: 'T', У: 'U', Ф: 'F', Х: 'KH', Ц: 'TS', Ч: 'CH', Ш: 'SH', Ы: 'Y', Э: 'E', Ю: 'YU', Я: 'YA',
};

/** «su 1731», «SU-1731» → «SU1731». */
export function normalizeFlightNo(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Прочтения номера, набранного человеком: латиницей, кириллицей «на вид» и «на слух». */
export function flightKeys(s: string): string[] {
  const up = s.toUpperCase();
  const keys = [LOOKS_LATIN, SOUNDS_LATIN].map((map) => normalizeFlightNo(up.replace(/[А-ЯЁ]/g, (ch) => map[ch] ?? '')));
  return [...new Set(keys)].filter(Boolean);
}

function flightLine(f: BoardFlight): string {
  const sched = kamchatkaClock(f.scheduledAt);
  const way = f.direction === 'dep' ? `вылет в ${f.city}` : `прилёт из ${f.city}`;
  const parts = [`${f.flight} (${f.airline ?? 'авиакомпания не указана'}), ${way}, по расписанию ${sched.time} ${sched.date}`];
  if (f.status) parts.push(`статус: ${f.status}`);
  if (f.expectedAt) {
    const exp = kamchatkaClock(f.expectedAt);
    parts.push(`ожидается ${exp.time} ${exp.date}`);
  }
  if (f.lateMinutes !== null && f.lateMinutes >= 15) parts.push(`позже расписания на ${lateWords(f.lateMinutes)}`);
  if (f.note) parts.push(f.note);
  return `- ${parts.join('; ')}`;
}

function failedLine(label: string, read: BoardRead): string | null {
  return read.kind === 'failed' ? `Табло ${label} не прочиталось: ${read.reason}.` : null;
}

/**
 * Строка о погоде в аэропорту (METAR, 29.10): табло причину задержки не
 * называет, а погода у полосы — то, что Кузьмич может сказать из данных.
 * Причиной задержки её не называет: связь — догадка, решает авиакомпания.
 */
export function metarLine(read: MetarRead): string {
  if (read.kind === 'ok') {
    const at = kamchatkaClock(read.metar.observedAt as string);
    const when = read.stale ? `старая сводка, за ${at.time} ${at.date}` : `сводка за ${at.time}`;
    return `Погода в аэропорту (${when}; наблюдение метеостанции аэропорта, получено через NOAA Aviation Weather Center, не для планирования полётов): ${metarLines(read.metar).join(', ')}.`;
  }
  return read.kind === 'none'
    ? 'Сводок погоды аэропорта за три часа нет.'
    : `Сводка погоды аэропорта не загрузилась: ${read.reason}.`;
}

/** Сколько ближайших рейсов каждого направления идёт в ответ со scope «all» (ответ не раздувается). */
export const ALL_BOARD_PER_DIRECTION = 20;
/** Сколько задержек и отмен перечисляется в ответе со scope «all»; остальные — числом. */
export const ALL_BOARD_DISRUPTED_SHOWN = 15;
/** Уже вылетевшие/прилетевшие рейсы остаются в списке ещё столько минут после снимка. */
const ALL_BOARD_LOOKBACK_MIN = 120;

/** Что просит агент без номера рейса: «all» — и ближайшие рейсы; всё прочее — как раньше, только сбои. */
export function readBoardScope(scope: string | undefined): 'disrupted' | 'all' {
  return scope?.trim().toLowerCase() === 'all' ? 'all' : 'disrupted';
}

/** Ближайшие рейсы одного направления: от «снимок − 2 ч» по возрастанию времени, не больше ALL_BOARD_PER_DIRECTION. */
function currentFlightLines(label: string, read: BoardRead, fetchedAt: string): string[] {
  if (read.kind !== 'ok') return [];
  const from = new Date(fetchedAt).getTime() - ALL_BOARD_LOOKBACK_MIN * 60_000;
  const relevant = dedupeCodeshareFlights(read.flights)
    .filter((f) => Math.max(new Date(f.scheduledAt).getTime(), f.expectedAt ? new Date(f.expectedAt).getTime() : 0) >= from)
    .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime());
  if (relevant.length === 0) return [`${label}: ближайших рейсов на табло нет.`];
  const shown = relevant.slice(0, ALL_BOARD_PER_DIRECTION);
  const rest = relevant.length - shown.length;
  return [
    `${label} (ближайшие ${shown.length}${rest > 0 ? ` из ${relevant.length}` : ''}):`,
    ...shown.map(flightLine),
    ...(rest > 0 ? [`…и ещё ${rest} — полное табло: ${PKC_BOARD_URL}`] : []),
  ];
}

export function flightBoardText(board: PkcBoard, args: { flight?: string; scope?: string }, metar?: MetarRead): string {
  const fetched = kamchatkaClock(board.fetchedAt);
  const held = heldWords(board);
  const head = `Табло аэропорта Елизово (${PKC_BOARD_URL}), снято в ${fetched.time} по Камчатке. Время — камчатское.${held ? `\n${held}` : ''}`;
  const failures = [failedLine('вылета', board.departures), failedLine('прилёта', board.arrivals)].filter(Boolean) as string[];
  const all = [board.departures, board.arrivals].flatMap((r) => (r.kind === 'ok' ? r.flights : []));
  const weather = metar ? [metarLine(metar)] : [];

  if (failures.length === 2) {
    return [
      head,
      ...failures,
      `Это не значит, что задержек нет. Проверить можно на ${PKC_BOARD_URL} или в справочной аэропорта ${PKC_INFO_PHONE}, точное время — у авиакомпании.`,
      ...weather,
    ].join('\n');
  }

  // Табло прочиталось, но пусто (05.12): сайт аэропорта мог не обновиться или
  // отдать пустую таблицу. «Рейса нет» и «задержек нет» по пустому табло —
  // выдумка; честно — «данных нет», со временем снимка.
  if (all.length === 0) {
    return [
      head,
      'На прочитанном табло нет ни одного рейса. Данных о рейсах нет: сайт аэропорта мог не обновиться.',
      ...failures,
      `Это не значит, что рейсов или задержек нет. Проверить можно на ${PKC_BOARD_URL} или в справочной аэропорта ${PKC_INFO_PHONE}, точное время — у авиакомпании.`,
      ...weather,
    ].join('\n');
  }

  const wanted = args.flight ? flightKeys(args.flight) : [];
  if (wanted.length > 0) {
    const hits = all.filter((f) => wanted.includes(normalizeFlightNo(f.flight)));
    if (hits.length > 0) return [head, ...hits.map(flightLine), ...failures, ...weather].join('\n');
    return [
      head,
      `Рейса ${args.flight} на табло сейчас нет. Табло показывает рейсы вчера–завтра, а уже вылетевшие аэропорт скрывает; проверь номер или спроси у авиакомпании.`,
      ...failures,
      ...weather,
    ].join('\n');
  }

  const disrupted = all.filter(isDisrupted);
  if (readBoardScope(args.scope) === 'all') {
    const summary = disrupted.length > 0
      ? [
          `Задержки и отмены (${disrupted.length} из ${all.length} рейсов на табло):`,
          ...disrupted.slice(0, ALL_BOARD_DISRUPTED_SHOWN).map(flightLine),
          ...(disrupted.length > ALL_BOARD_DISRUPTED_SHOWN ? [`…и ещё ${disrupted.length - ALL_BOARD_DISRUPTED_SHOWN}: полное табло ${PKC_BOARD_URL}`] : []),
        ]
      : [`Задержек и отмен на прочитанном табло нет (рейсов на нём: ${all.length}).`];
    return [
      head,
      ...summary,
      ...currentFlightLines('Вылеты', board.departures, board.fetchedAt),
      ...currentFlightLines('Прилёты', board.arrivals, board.fetchedAt),
      ...failures,
      'Причину задержки табло не называет.',
      ...weather,
    ].join('\n');
  }
  const lines = disrupted.length > 0
    ? ['Задержки и отмены:', ...disrupted.map(flightLine)]
    : [`Задержек и отмен на прочитанном табло нет (рейсов на нём: ${all.length}).`];
  return [head, ...lines, ...failures, 'Причину задержки табло не называет.', ...weather].join('\n');
}

/** Погода — приложение к табло: её медленный источник ответ о рейсах не держит. */
const METAR_PATIENCE_MS = 2_500;

async function metarInTime(): Promise<MetarRead> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<MetarRead>((resolve) => {
    timer = setTimeout(() => resolve({ kind: 'failed', reason: 'сервис сводок отвечает медленно' }), METAR_PATIENCE_MS);
  });
  return Promise.race([loadAirportMetar(), late]).finally(() => clearTimeout(timer));
}

/** Что сказать журналу об источнике: не прочитано хоть одно направление, прошлый снимок или ничего. */
export function boardSourceNote(board: PkcBoard): SourceNote | null {
  if (board.departures.kind === 'failed' || board.arrivals.kind === 'failed') return 'airport_unread';
  return board.held ? 'airport_held' : null;
}

export async function flightBoardOutcome(
  args: { flight?: string; scope?: string },
  opts: { onSourceNote?: (code: SourceNote) => void; now?: Date } = {},
): Promise<{ text: string; live: import('@/lib/kuzmich/live-source-line').LiveStamp[] }> {
  const [board, metar] = await Promise.all([loadPkcBoard(), metarInTime()]);
  const note = boardSourceNote(board);
  if (note) opts.onSourceNote?.(note);
  const { flightLiveStamps } = await import('@/lib/kuzmich/live-stamp-facts');
  return { text: flightBoardText(board, args, metar), live: flightLiveStamps(board, opts.now) };
}

export async function flightBoardForKuzmich(
  args: { flight?: string; scope?: string },
  opts: { onSourceNote?: (code: SourceNote) => void } = {},
): Promise<string> {
  return (await flightBoardOutcome(args, opts)).text;
}
