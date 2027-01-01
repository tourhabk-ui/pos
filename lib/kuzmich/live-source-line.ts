/**
 * Одна строка источника и времени под ответом Кузьмича (#5032).
 *
 * Модель её не пишет: код ставит строку после проверок текста, из
 * структурированных меток инструментов и заранее загруженного контекста.
 * Турист видит, откуда данные и насколько они свежие, на сайте, в Telegram
 * и в MAX — одной фразой, без повторов.
 *
 * Модуль едет в браузер (блок под ответом): без серверных импортов.
 */

export type LiveKind = 'weather' | 'volcano' | 'warning' | 'closure' | 'flight' | 'tour_seats';

/** Как подписано время: когда вышло, когда мы получили, когда проверили. */
export type TimeVerb = 'published' | 'received' | 'checked';

export interface LiveStamp {
  kind: LiveKind;
  /** Имя источника словами: KVERT, Open-Meteo, МЧС, Ведар. */
  source: string;
  verb: TimeVerb;
  /** Момент ISO. null — время неизвестно, так и пишем. */
  at: string | null;
  /** Снимок из кэша или прошлый удачный ответ, не свежее чтение. */
  saved?: boolean;
  /** Опрос или наблюдение старше своего срока. */
  stale?: boolean;
  /**
   * Источник не ответил. В строку «Источник» не входит: вместо неё —
   * «Проверить не удалось».
   */
  unavailable?: boolean;
}

export const LIVE_SOURCE_HEAD = 'Источник:';
export const CHECK_FAILED_HEAD = 'Проверить не удалось:';

/** Хвост сырого вывода инструмента: метки до обрезки журнала, модели не показываются. */
const LIVE_TRAILER = '\n\uE001vedar-live:';

export function packLive(text: string, live: readonly LiveStamp[]): string {
  if (live.length === 0) return text;
  return `${text}${LIVE_TRAILER}${JSON.stringify(live)}`;
}

export function unpackLive(text: string): { text: string; live: LiveStamp[] } {
  const i = text.lastIndexOf(LIVE_TRAILER);
  if (i < 0) return { text, live: [] };
  try {
    const parsed: unknown = JSON.parse(text.slice(i + LIVE_TRAILER.length));
    const live = Array.isArray(parsed) ? parsed.filter(isLiveStamp) : [];
    return { text: text.slice(0, i), live };
  } catch {
    return { text, live: [] };
  }
}

function isLiveStamp(v: unknown): v is LiveStamp {
  if (!v || typeof v !== 'object') return false;
  const s = v as Partial<LiveStamp>;
  return typeof s.kind === 'string' && typeof s.source === 'string' && typeof s.verb === 'string';
}

const TZ = 'Asia/Kamchatka';
const VERB_RU: Record<TimeVerb, string> = {
  published: 'опубликовано',
  received: 'получено',
  checked: 'проверено',
};

const KIND_WORDS: Record<LiveKind, RegExp> = {
  weather: /погод|прогноз|температур|ветер|осадк|дожд|снег|шторм|weather/i,
  volcano: /вулкан|kvert|пепел|извержен/i,
  warning: /мчс|предупрежден|росгидромет|штормов|лавин|цунами|обстановк/i,
  closure: /закрыт|закрыти|приостановлен\p{L}*\s+посещен|маршрут\p{L}*\s+закрыт/iu,
  flight: /рейс|табло|вылет|прил[её]т|аэропорт|задержк|елизово/i,
  tour_seats: /свободн\p{L}*\s+мест|наличи\p{L}*\s+мест|мест[ао]?\s+(?:есть|нет)|когда\s+(?:едет|выезд)|дат[аы]\s+(?:тура|выезд)/iu,
};

const GREETING = /^(?:привет|здравствуй(?:те)?|добрый\s+(?:день|вечер|утро)|хай|hello|hi|hey)(?:[!.,\s]|$)/i;

function part(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string {
  return parts.find((p) => p.type === type)?.value ?? '';
}

/** «в 20:40 по Камчатке» сегодня, с датой — если данные не сегодняшние. */
export function formatKamchatkaWhen(at: string, now: Date): string | null {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return null;
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const got = fmt.formatToParts(d);
  const today = fmt.formatToParts(now);
  const time = `${part(got, 'hour')}:${part(got, 'minute')}`;
  const sameDay = part(got, 'year') === part(today, 'year')
    && part(got, 'month') === part(today, 'month')
    && part(got, 'day') === part(today, 'day');
  if (sameDay) return `в ${time} по Камчатке`;
  const date = part(got, 'year') === part(today, 'year')
    ? `${part(got, 'day')}.${part(got, 'month')}`
    : `${part(got, 'day')}.${part(got, 'month')}.${part(got, 'year')}`;
  return `${date} в ${time} по Камчатке`;
}

/** Одна клауза источника. null — источник недоступен, в строку не входит. */
export function formatStampClause(stamp: LiveStamp, now: Date = new Date()): string | null {
  if (stamp.unavailable) return null;
  const bits: string[] = [stamp.source];
  if (stamp.saved) bits.push('данные сохранённые');
  const when = stamp.at ? formatKamchatkaWhen(stamp.at, now) : null;
  if (when) bits.push(`${VERB_RU[stamp.verb]} ${when}`);
  else if (!stamp.saved) bits.push('время данных неизвестно');
  if (stamp.stale) bits.push('данные устарели');
  return bits.join(', ');
}

function dedupeClauses(clauses: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of clauses) {
    if (seen.has(c)) continue;
    seen.add(c);
    out.push(c);
  }
  return out;
}

/**
 * Строка под ответом. Пусто — живых данных не было.
 * Недоступные источники в «Источник» не входят: о них отдельная фраза.
 */
export function formatLiveSourceLine(stamps: readonly LiveStamp[], now: Date = new Date()): string {
  const available = dedupeClauses(
    stamps.map((s) => formatStampClause(s, now)).filter((c): c is string => c !== null),
  );
  const failed = dedupeClauses(stamps.filter((s) => s.unavailable).map((s) => s.source));
  const parts: string[] = [];
  if (available.length > 0) parts.push(`${LIVE_SOURCE_HEAD} ${available.join('; ')}`);
  if (failed.length > 0) parts.push(`${CHECK_FAILED_HEAD} ${failed.join('; ')}.`);
  return parts.join('\n');
}

const FOOTER_RE = /^(?:Источник:|Проверить не удалось:)/;

/** Хвост с нашей строкой — отдельно от текста ответа. Модельная копия того же хвоста снимается. */
export function splitLiveFooter(text: string): { body: string; footer: string | null } {
  const lines = text.replace(/\s+$/, '').split('\n');
  const foot: string[] = [];
  while (lines.length > 0 && FOOTER_RE.test(lines[lines.length - 1].trim())) {
    foot.unshift(lines.pop()!.trim());
  }
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
  return { body: lines.join('\n'), footer: foot.length > 0 ? foot.join('\n') : null };
}

/** Ставит строку в конец. Уже написанную моделью строку того же вида заменяет, не дублирует. */
export function appendLiveSourceLine(text: string, stamps: readonly LiveStamp[], now: Date = new Date()): string {
  const line = formatLiveSourceLine(stamps, now);
  const split = splitLiveFooter(text);
  // Чужой хвост «Источник:» снимаем всегда: его пишет только этот модуль.
  // Без меток и без такого хвоста текст не трогаем.
  const body = split.footer ? split.body : text;
  if (!line) return body;
  return body ? `${body}\n\n${line}` : line;
}

export function isBareGreeting(question: string): boolean {
  const q = question.trim();
  if (q.length > 48) return false;
  if (!GREETING.test(q)) return false;
  return !Object.values(KIND_WORDS).some((re) => re.test(q));
}

/** Заранее загруженный источник показан, только если вопрос или ответ про него. */
export function preloadUsed(stamp: LiveStamp, question: string, answer: string): boolean {
  return KIND_WORDS[stamp.kind].test(`${question}\n${answer}`);
}

/**
 * Метки, которые турист должен увидеть.
 * Инструмент этого хода — использован. Заранее загруженное — только если
 * вопрос или ответ про этот род данных. Приветствие и ответ не по теме — без строки.
 */
export function stampsFromRuns(runs: readonly { live?: readonly LiveStamp[] | null }[] | null): LiveStamp[] {
  if (!runs) return [];
  return runs.flatMap((r) => r.live ?? []);
}

export function usedLiveStamps(opts: {
  question: string;
  answer: string;
  toolStamps: readonly LiveStamp[];
  preloaded?: readonly LiveStamp[];
  nonTravel?: boolean;
}): LiveStamp[] {
  if (opts.nonTravel) return [];
  if (isBareGreeting(opts.question) && opts.toolStamps.length === 0) return [];
  const pre = (opts.preloaded ?? []).filter((s) => preloadUsed(s, opts.question, opts.answer));
  return [...opts.toolStamps, ...pre];
}

/** Строка не входит в лимит слов мессенджера: это подпись, не связный текст. */
export function isLiveSourceFooterLine(line: string): boolean {
  return FOOTER_RE.test(line.trim());
}

/**
 * При разбиении длинного сообщения хвост не теряется: он остаётся
 * на последней части, а если не влезает — отдельным сообщением.
 */
export function preserveLiveFooter(parts: readonly string[], footer: string | null, limit: number): string[] {
  if (!footer) return [...parts];
  if (parts.length === 0) return [footer];
  const last = parts[parts.length - 1] ?? '';
  if (last.includes(footer)) return [...parts];
  const joined = `${last}\n\n${footer}`;
  if (joined.length <= limit) return [...parts.slice(0, -1), joined];
  return [...parts, footer];
}

/** Делит текст, затем возвращает хвост источника на последнюю часть. */
export function splitKeepingLiveFooter(
  text: string,
  limit: number,
  splitBody: (body: string) => { parts: string[]; droppedChars: number },
): { parts: string[]; droppedChars: number } {
  const { body, footer } = splitLiveFooter(text);
  if (!footer) return splitBody(text);
  const split = splitBody(body || footer);
  if (!body) return { parts: [footer], droppedChars: 0 };
  return { parts: preserveLiveFooter(split.parts, footer, limit), droppedChars: split.droppedChars };
}
