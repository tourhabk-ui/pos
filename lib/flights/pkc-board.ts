/**
 * Табло аэропорта Елизово (PKC) — с официального сайта аэропорта pkc.aero.
 *
 * Карт-бланш владельца 29.10 после вопроса «проверь задержки рейсов Елизово»
 * (issue #2788). Перебраны источники: «Яндекс Расписания» закрыты капчей для
 * машинных запросов, OpenSky анонимно отказывает и расписания не знает (без
 * расписания задержку не посчитать), агрегаторы вроде biletyplus — копия
 * табло. Первоисточник один: pkc.aero/board/ (вылет) и /board/?type=arr
 * (прилёт) отдают рейсы и статусы прямо в разметке, robots.txt их не
 * закрывает (пробы 1001–1006). Сам pkc.aero/board/ отвечает 301 на
 * ar-pkc.ru/board/; в коде остаётся официальный адрес pkc.aero, fetch
 * идёт за редиректом. Домен в сниппете не выдумываем.
 *
 * Своей таблицы и крона нет: табло читается по запросу и держится в памяти
 * несколько минут — как прогноз у страницы погоды. Сайт аэропорта не
 * дёргается на каждый заход.
 *
 * Сайт аэропорта медлит или молчит (25.12: три ответа из четырёх заняли 5–8 с,
 * а один остался без вылетов) — отдаётся последний удачный снимок со СВОИМ
 * временем и отметкой `held`, а новый дочитывается следом. Старое за свежее
 * не выдаётся: `fetchedAt` — время самого старого из показанных направлений.
 * Снимок старше двух часов не отдаётся: о рейсах он уже ничего не говорит.
 *
 * При запуске сервера табло читается один раз заранее (`warmFlightsOnStart`):
 * снимка ещё нет, и первый гость после выкладки ждал бы сайт аэропорта до 8 с.
 *
 * Исходы (§4.0): табло прочитано — рейсы; не прочитано — `failed` с
 * причиной, и никто ниже не говорит «задержек нет». Разметка без строк
 * И без шапки таблицы — тоже отказ: сайт сменил вёрстку, а не опустели рейсы.
 *
 * Что берём: время и дата по расписанию, номер рейса, авиакомпания,
 * направление, статус словами табло, ожидаемое или фактическое время,
 * примечание. Позже ли рейс расписания — считаем из этих двух времён, а не
 * выводим из слова статуса: «Посадка закончена» на 1 ч 10 мин позже — тоже
 * опоздание.
 */

import { stripTags } from '@/lib/html/text';
import { decodeHtmlEntities } from '@/lib/html/entities';

export type FlightDirection = 'dep' | 'arr';

/** Род статуса — по словам табло; прочее (регистрация, посадка, ожидается) — `other`. */
export type FlightStatusKind = 'cancelled' | 'delayed' | 'other';

export interface BoardFlight {
  direction: FlightDirection;
  /** «PTK-107», как на табло. */
  flight: string;
  airline: string | null;
  /** Город назначения (вылет) или отправления (прилёт). */
  city: string;
  /** Код аэропорта, если табло его называет и это не сам Елизово. */
  cityCode: string | null;
  /** Слово табло: «Задержан», «Отменен», «Регистрация»; пусто — null. */
  status: string | null;
  statusKind: FlightStatusKind;
  /** ISO UTC; время табло — камчатское (UTC+12). */
  scheduledAt: string;
  expectedAt: string | null;
  /** На сколько минут ожидаемое/фактическое время позже расписания; null — не позже или не названо. */
  lateMinutes: number | null;
  /** «Совмещен c HZ-2653». */
  note: string | null;
  /**
   * Идентификатор карточки рейса из ссылки списка («dep-hz-2726630»), только
   * если он безопасного вида. Нужен серверу, чтобы проверить id от клиента по
   * снимку (lib/flights/pkc-gate); клиентский адрес из него не строится.
   */
  cardId?: string | null;
}

export type BoardRead =
  | { kind: 'ok'; flights: BoardFlight[] }
  | { kind: 'failed'; reason: string };

export interface PkcBoard {
  departures: BoardRead;
  arrivals: BoardRead;
  /** Когда снято табло (ISO UTC); направления сняты в разное время — время старшего. */
  fetchedAt: string;
  /** Часть табло — прошлый снимок: сайт аэропорта не ответил или медлит. Нет поля — всё свежее. */
  held?: BoardHeld;
}

export interface BoardHeld {
  /** Направления, показанные по прошлому снимку. */
  directions: readonly FlightDirection[];
  /** `slow` — ответа ещё ждём, `failed` — сайт не прочитался. */
  cause: 'slow' | 'failed';
}

export const PKC_BOARD_URL = 'https://pkc.aero/board/';
export const PKC_BOARD_ARR_URL = 'https://pkc.aero/board/?type=arr';
/** Справочная аэропорта — https://ar-pkc.ru/contacts/airport/ (туда редиректит pkc.aero/contacts/). */
export const PKC_INFO_PHONE = '+7 (41531) 99-999';

/** Камчатка — UTC+12 круглый год. */
const KAMCHATKA_OFFSET_MS = 12 * 60 * 60 * 1000;

/** Текст ячейки — общим разбором репозитория (lib/html/text), без своей регулярки по тегам. */
function cellText(html: string): string {
  return decodeHtmlEntities(stripTags(html, ' ')).replace(/\s+/g, ' ').trim();
}

/** Ячейки строки по номеру типа: table-flex__td--type1…7. */
function cells(rowHtml: string): Map<number, string> {
  const out = new Map<number, string>();
  const re = /table-flex__td--type(\d)[^>]*>/g;
  const marks: Array<{ type: number; start: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(rowHtml)) !== null) marks.push({ type: Number(m[1]), start: m.index + m[0].length });
  marks.forEach((mark, i) => {
    const end = i + 1 < marks.length ? marks[i + 1].start : rowHtml.length;
    out.set(mark.type, rowHtml.slice(mark.start, end));
  });
  return out;
}

/**
 * «10:30» и «29.10» по камчатскому времени → ISO UTC. Года на табло нет:
 * берётся тот, при котором дата ближе всего к «сейчас» (табло показывает
 * вчера, сегодня и завтра; в конце декабря «01.01» — это следующий год).
 */
export function boardTime(hhmm: string, ddmm: string, now: Date): string | null {
  const t = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  const d = /^(\d{1,2})\.(\d{1,2})$/.exec(ddmm.trim());
  if (!t || !d) return null;
  const local = new Date(now.getTime() + KAMCHATKA_OFFSET_MS);
  const year = local.getUTCFullYear();
  let best: number | null = null;
  for (const y of [year - 1, year, year + 1]) {
    const ms = Date.UTC(y, Number(d[2]) - 1, Number(d[1]), Number(t[1]), Number(t[2])) - KAMCHATKA_OFFSET_MS;
    if (best === null || Math.abs(ms - now.getTime()) < Math.abs(best - now.getTime())) best = ms;
  }
  return best === null ? null : new Date(best).toISOString();
}

function timeAndDate(cellHtml: string | undefined, now: Date): string | null {
  if (!cellHtml) return null;
  const text = cellText(cellHtml);
  const m = /(\d{1,2}:\d{2})\s+(\d{1,2}\.\d{1,2})/.exec(text);
  return m ? boardTime(m[1], m[2], now) : null;
}

export function statusKind(status: string | null): FlightStatusKind {
  const s = (status ?? '').toLowerCase().replace(/ё/g, 'е');
  if (/отмен/.test(s)) return 'cancelled';
  if (/задерж/.test(s)) return 'delayed';
  return 'other';
}

/**
 * Разбор страницы табло. Строка рейса — ссылка на карточку рейса
 * (`/board/dep-…` или `/board/arr-…`) с семью ячейками. Чего в ячейке нет —
 * null, а не догадка.
 */
/** «dep-hz-2726630/» → «dep-hz-2726630»; всё необычное — null, а не догадка. */
function safeCardId(raw: string): string | null {
  const id = raw.replace(/\/+$/, '');
  return /^(?:dep|arr)-[a-z0-9-]{1,80}$/.test(id) ? id : null;
}

export function parsePkcBoard(html: string, direction: FlightDirection, now: Date): BoardRead {
  const rowRe = /<a\s+href="\/board\/((?:dep|arr)-[^"]*)"[^>]*class="[^"]*table-flex__row[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
  const flights: BoardFlight[] = [];
  let m: RegExpExecArray | null;
  while ((m = rowRe.exec(html)) !== null) {
    const c = cells(m[2]);
    const flight = cellText(c.get(2) ?? '');
    const scheduledAt = timeAndDate(c.get(1), now);
    if (!flight || !scheduledAt) continue;
    const airlineAlt = /table-aircompany-logo-alt[^>]*>([\s\S]*?)<\/div>/.exec(c.get(3) ?? '');
    const airline = cellText(airlineAlt ? airlineAlt[1] : (c.get(3) ?? '')) || null;
    const placeCell = c.get(4) ?? '';
    const cityMatch = /board__text[^>]*>([\s\S]*?)<\/span>/.exec(placeCell);
    const city = cellText(cityMatch ? cityMatch[1] : placeCell);
    const codeMatch = /\b([A-Z]{3})\b/.exec(cellText(placeCell).replace(city, ''));
    const cityCode = codeMatch && codeMatch[1] !== 'PKC' ? codeMatch[1] : null;
    const status = cellText(c.get(5) ?? '') || null;
    const expectedAt = timeAndDate(c.get(6), now);
    const late = expectedAt ? Math.round((Date.parse(expectedAt) - Date.parse(scheduledAt)) / 60_000) : null;
    flights.push({
      direction,
      flight,
      airline,
      city,
      cityCode,
      status,
      statusKind: statusKind(status),
      scheduledAt,
      expectedAt,
      lateMinutes: late !== null && late > 0 ? late : null,
      note: cellText(c.get(7) ?? '') || null,
      cardId: safeCardId(m[1]),
    });
  }
  if (flights.length === 0 && !/table-flex__th--type1/.test(html)) {
    return { kind: 'failed', reason: 'на странице нет таблицы табло — сайт сменил вёрстку или отдал не ту страницу' };
  }
  return { kind: 'ok', flights };
}

const BOARD_TTL_MS = 3 * 60 * 1000;
const BOARD_FAIL_TTL_MS = 60 * 1000;
const BOARD_TIMEOUT_MS = 8_000;
/** Сколько ждать сайт аэропорта, когда есть что показать. Обычный ответ — меньше секунды. */
export const BOARD_PATIENCE_MS = 1_500;
/** Прошлый снимок старше этого не показывается. */
export const BOARD_HELD_MAX_MS = 2 * 60 * 60 * 1000;
/** Свой агент: сайт аэропорта видит, кто читает табло (подмена под поисковик запрещена). */
const USER_AGENT = 'Mozilla/5.0 (compatible; VedarBot/1.0; +https://vedarai.ru)';

type OkRead = Extract<BoardRead, { kind: 'ok' }>;
interface Snapshot { read: OkRead; at: number }
interface BoardMemory {
  cached: { board: PkcBoard; expiresAt: number } | null;
  /** Последнее удачное чтение каждого направления. */
  lastGood: Partial<Record<FlightDirection, Snapshot>>;
  inFlight: Promise<PkcBoard> | null;
}
/**
 * Память — одна на процесс, а не на сборочный слой: прогрев при старте
 * (instrumentation.ts) Next собирает отдельно от страниц, и обычная
 * переменная модуля у них была бы своя у каждого.
 */
const shared = globalThis as typeof globalThis & { __vedarPkcBoard?: BoardMemory };
const mem: BoardMemory = shared.__vedarPkcBoard ??= { cached: null, lastGood: {}, inFlight: null };

async function readOne(url: string, direction: FlightDirection, now: Date, fetchImpl: typeof fetch): Promise<BoardRead> {
  try {
    const res = await fetchImpl(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'text/html' },
      signal: AbortSignal.timeout(BOARD_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error(`[pkc-board] ${direction}: HTTP ${res.status}`);
      return { kind: 'failed', reason: `сайт аэропорта ответил HTTP ${res.status}` };
    }
    const read = parsePkcBoard(await res.text(), direction, now);
    if (read.kind === 'failed') console.error(`[pkc-board] ${direction}: ${read.reason}`);
    return read;
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message : String(err);
    console.error(`[pkc-board] ${direction}: не прочитано —`, reason);
    return { kind: 'failed', reason: 'сайт аэропорта не ответил' };
  }
}

function heldSnapshot(direction: FlightDirection, now: Date): Snapshot | null {
  const snap = mem.lastGood[direction];
  return snap && now.getTime() - snap.at <= BOARD_HELD_MAX_MS ? snap : null;
}

/** Прочитать оба направления; не прочитанное — прошлым снимком, если он не стар. */
async function refreshBoard(now: Date, fetchImpl: typeof fetch): Promise<PkcBoard> {
  const [dep, arr] = await Promise.all([
    readOne(PKC_BOARD_URL, 'dep', now, fetchImpl),
    readOne(PKC_BOARD_ARR_URL, 'arr', now, fetchImpl),
  ]);
  const held: FlightDirection[] = [];
  const times: number[] = [];
  const settle = (direction: FlightDirection, read: BoardRead): BoardRead => {
    if (read.kind === 'ok') {
      mem.lastGood[direction] = { read, at: now.getTime() };
      times.push(now.getTime());
      return read;
    }
    const snap = heldSnapshot(direction, now);
    if (!snap) return read;
    held.push(direction);
    times.push(snap.at);
    return snap.read;
  };
  const departures = settle('dep', dep);
  const arrivals = settle('arr', arr);
  const board: PkcBoard = {
    departures,
    arrivals,
    fetchedAt: new Date(times.length > 0 ? Math.min(...times) : now.getTime()).toISOString(),
    ...(held.length > 0 ? { held: { directions: held, cause: 'failed' as const } } : {}),
  };
  const ok = dep.kind === 'ok' && arr.kind === 'ok';
  mem.cached = { board, expiresAt: now.getTime() + (ok ? BOARD_TTL_MS : BOARD_FAIL_TTL_MS) };
  return board;
}

/**
 * Табло вылета и прилёта; удачное снятие помнится 3 минуты, отказ — минуту.
 * Есть прошлый снимок обоих направлений — сайт ждём не дольше
 * `BOARD_PATIENCE_MS`; чтение при этом идёт дальше и обновит память.
 * Одновременные вызовы читают сайт один раз.
 */
export async function loadPkcBoard(now: Date = new Date(), fetchImpl: typeof fetch = fetch): Promise<PkcBoard> {
  if (mem.cached && mem.cached.expiresAt > now.getTime()) return mem.cached.board;
  if (!mem.inFlight) {
    const run: Promise<PkcBoard> = refreshBoard(now, fetchImpl).finally(() => { if (mem.inFlight === run) mem.inFlight = null; });
    mem.inFlight = run;
  }
  const refresh = mem.inFlight;
  const dep = heldSnapshot('dep', now);
  const arr = heldSnapshot('arr', now);
  if (!dep || !arr) return refresh;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const patience = new Promise<PkcBoard>((resolve) => {
    timer = setTimeout(() => resolve({
      departures: dep.read,
      arrivals: arr.read,
      fetchedAt: new Date(Math.min(dep.at, arr.at)).toISOString(),
      held: { directions: ['dep', 'arr'], cause: 'slow' },
    }), BOARD_PATIENCE_MS);
  });
  return Promise.race([refresh, patience]).finally(() => clearTimeout(timer));
}

/** Почему показан прошлый снимок — словами для человека и агента; всё свежее — null. */
export function heldWords(board: PkcBoard): string | null {
  if (!board.held) return null;
  const { directions, cause } = board.held;
  const what = directions.length === 2 ? 'Это прошлый снимок табло' : `Табло ${directions[0] === 'dep' ? 'вылета' : 'прилёта'} — по прошлому снимку`;
  const at = kamchatkaClock(board.fetchedAt);
  return `${what}, за ${at.time} ${at.date}: сайт аэропорта ${cause === 'slow' ? 'отвечает медленно' : 'сейчас не отвечает'}. Статусы с тех пор могли измениться.`;
}

/**
 * Время последнего удачного снимка табло из памяти процесса — без запроса к
 * сайту аэропорта (для sitemap: карту сайта читают роботы, и дёргать из-за неё
 * pkc.aero нельзя). Памяти нет или оба направления не прочитались — null:
 * тогда времени снимка мы не знаем, и подставлять «сейчас» нельзя. Условие то
 * же, что у `dateModified` на /flights: хотя бы одно направление прочитано.
 */
export function peekPkcBoardFetchedAt(): string | null {
  if (!mem.cached) return null;
  const { board } = mem.cached;
  const hasSnapshot = board.departures.kind === 'ok' || board.arrivals.kind === 'ok';
  return hasSnapshot ? board.fetchedAt : null;
}

/** Для тестов: забыть снятое табло. */
export function resetPkcBoardCache(): void {
  mem.cached = null;
  mem.lastGood = {};
  mem.inFlight = null;
}

/** «1 ч 25 мин», «6 дн 3 ч», «40 мин». */
export function lateWords(minutes: number): string {
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  if (days > 0) return hours > 0 ? `${days} дн ${hours} ч` : `${days} дн`;
  if (hours > 0) return mins > 0 ? `${hours} ч ${mins} мин` : `${hours} ч`;
  return `${mins} мин`;
}

/** Камчатские «12:55» и «29.10» из ISO UTC. */
export function kamchatkaClock(iso: string): { time: string; date: string } {
  const local = new Date(Date.parse(iso) + KAMCHATKA_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  return {
    time: `${p(local.getUTCHours())}:${p(local.getUTCMinutes())}`,
    date: `${p(local.getUTCDate())}.${p(local.getUTCMonth() + 1)}`,
  };
}

/** Опоздание, о котором стоит сказать: задержка, отмена или позже расписания на 15 минут и больше. */
export function isDisrupted(f: BoardFlight): boolean {
  return f.statusKind !== 'other' || (f.lateMinutes ?? 0) >= 15;
}

/** Снимок табло старше этого — данные могли устареть (решение по умолчанию, 04.12). */
export const BOARD_STALE_MIN = 15;

const MONTHS_RU = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Полная камчатская дата для подписи снимка: «4 декабря 2026, 08:06» и datetime с зоной. */
export function kamchatkaStamp(iso: string): { datetime: string; label: string; time: string; date: string } {
  const local = new Date(Date.parse(iso) + KAMCHATKA_OFFSET_MS);
  const y = local.getUTCFullYear();
  const month = local.getUTCMonth();
  const d = local.getUTCDate();
  const h = local.getUTCHours();
  const min = local.getUTCMinutes();
  const sec = local.getUTCSeconds();
  return {
    datetime: `${y}-${pad2(month + 1)}-${pad2(d)}T${pad2(h)}:${pad2(min)}:${pad2(sec)}+12:00`,
    label: `${d} ${MONTHS_RU[month]} ${y}, ${pad2(h)}:${pad2(min)}`,
    time: `${pad2(h)}:${pad2(min)}`,
    date: `${pad2(d)}.${pad2(month + 1)}`,
  };
}

export function isBoardStale(fetchedAt: string, now: Date = new Date()): boolean {
  return now.getTime() - Date.parse(fetchedAt) > BOARD_STALE_MIN * 60_000;
}

/**
 * Второй номер из примечания табло «Совмещен c HZ-2653».
 * Букву «с/c» берём любой; номер не выдумываем, если примечание другое.
 */
export function codesharePartner(note: string | null): string | null {
  if (!note) return null;
  const m = note.replace(/ё/g, 'е').match(/совмещен[ао]?\s+[cс]\s+([A-Z]{1,3}[-\s]?\d+)/i);
  return m ? m[1].replace(/\s+/g, '-').toUpperCase() : null;
}

/** «TGA-2653 / HZ-2653», если табло назвало совмещённый рейс; иначе номер как есть. */
export function flightNumbersLabel(f: BoardFlight): string {
  const other = codesharePartner(f.note);
  if (!other) return f.flight;
  const compact = (s: string) => s.replace(/[-\s]/g, '').toUpperCase();
  if (compact(other) === compact(f.flight)) return f.flight;
  return `${f.flight} / ${other}`;
}

function compactFlightNo(s: string): string {
  return s.replace(/[-\s]/g, '').toUpperCase();
}

/**
 * Совмещённый рейс на табло часто две строки: «TGA-2653» с примечанием
 * «Совмещен c HZ-2653» и отдельно HZ-2653 той же даты, города и направления.
 * Это один рейс: оставляем строку, в которой табло само назвало партнёра.
 */
export function dedupeCodeshareFlights(flights: BoardFlight[]): BoardFlight[] {
  const drop = new Set<number>();
  for (let i = 0; i < flights.length; i++) {
    const partner = codesharePartner(flights[i].note);
    if (!partner) continue;
    for (let j = 0; j < flights.length; j++) {
      if (j === i || drop.has(j) || drop.has(i)) continue;
      const other = flights[j];
      if (compactFlightNo(other.flight) !== compactFlightNo(partner)) continue;
      if (other.direction !== flights[i].direction) continue;
      if (other.city !== flights[i].city) continue;
      if (other.scheduledAt !== flights[i].scheduledAt) continue;
      drop.add(j);
    }
  }
  return flights.filter((_, i) => !drop.has(i));
}

export type StatusBadge = 'late' | 'can' | 'reg' | 'wait' | 'none';

/** Цвет бейджа: красного нет; у каждого цвета есть слово. */
export function statusBadge(f: BoardFlight): StatusBadge {
  if (f.statusKind === 'cancelled') return 'can';
  if (f.statusKind === 'delayed') return 'late';
  const s = (f.status ?? '').toLowerCase().replace(/ё/g, 'е');
  if (/регистрац|посадк/.test(s)) return 'reg';
  if (!f.status) return 'none';
  return 'wait';
}

/** «Было 01.12, ожидается 04.12 в 09:30», если дата или время ожидаемого другие. */
export function expectedDelayNote(f: BoardFlight): string | null {
  if (!f.expectedAt || f.statusKind === 'cancelled') return null;
  const sched = kamchatkaClock(f.scheduledAt);
  const exp = kamchatkaClock(f.expectedAt);
  if (sched.date === exp.date && sched.time === exp.time) return null;
  if (sched.date !== exp.date) return `Было ${sched.date}, ожидается ${exp.date} в ${exp.time}`;
  return null;
}

/** Строка для клиентского поиска по номеру и городу. */
export function flightSearchText(f: BoardFlight): string {
  return [
    flightNumbersLabel(f),
    f.flight,
    codesharePartner(f.note) ?? '',
    f.city,
    f.cityCode ?? '',
    f.airline ?? '',
    f.status ?? 'статус не указан',
    f.note ?? '',
  ].join(' ').toLowerCase().replace(/ё/g, 'е').replace(/[\u2010\u2011]/g, '-');
}

export function flightsCountLabel(n: number): string {
  const m10 = n % 10;
  const m100 = n % 100;
  const word = m10 === 1 && m100 !== 11 ? 'рейс' : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? 'рейса' : 'рейсов';
  return `${n} ${word}`;
}

export function delayedCountLabel(n: number): string {
  const m10 = n % 10;
  const m100 = n % 100;
  const word = m10 === 1 && m100 !== 11 ? 'задержан' : 'задержаны';
  return `ещё ${n} ${word}`;
}
