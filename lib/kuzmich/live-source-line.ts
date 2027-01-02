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

/** Источники словами. Другого имени в строке быть не может: по ним же узнаётся «Проверить не удалось». */
export const LIVE_SOURCES = [
  'KVERT', 'Open-Meteo', 'wttr.in', 'Камчатский УГМС', 'МЧС', 'Росгидромет', 'Минтур', 'табло Елизово', 'Ведар',
] as const;
export type LiveSource = (typeof LIVE_SOURCES)[number];

/** Цифры заранее загруженной погоды: по ним видно, что ответ взял именно её. */
export interface WeatherValues { tempC: readonly number[]; windKmh: readonly number[] }

export interface LiveStamp {
  kind: LiveKind;
  source: LiveSource;
  /** Только у заранее загруженной погоды. */
  values?: WeatherValues;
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

/**
 * Хвост сырого вывода инструмента: метки до обрезки журнала, модели не
 * показываются. Ключ у каждого процесса свой: в выводе стоят и чужие слова
 * (описания туров, посты), и написанный ими хвост меткой не станет.
 */
const LIVE_TRAILER = `\n\uE001vedar-live:${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}:`;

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

/**
 * Заранее загруженное попадает в строку, только если ответ им пользуется:
 * назвал её цифры, предупреждение или закрытие троп. Слово в вопросе
 * («какой снег в марте?») источником ответ не делает.
 */
const PRELOAD_USED: Partial<Record<LiveKind, RegExp>> = {
  warning: /предупрежден\p{L}*|лавинн\p{L}*\s+опасн|штормов\p{L}*\s+ветер/iu,
  closure: /(?:маршрут|парк|троп|посещени)\p{L}*[^.\n]{0,60}(?:закрыт|приостановлен)|(?:закрыт|приостановлен)\p{L}*[^.\n]{0,60}(?:маршрут|парк|троп|посещени)/iu,
};

/** Погода не прочитана — цифр нет: о ней говорим, только если о погоде говорит ответ. */
const WEATHER_TALK = /погод|температур|прогноз|weather|天气/iu;
/**
 * Часть фразы о градусах воды или спальника. Слова целиком: «водопад»,
 * «season», «в мороз», «in spring» и «у горячего источника −4» — это воздух.
 * Своего слова о воздухе не требуем: число уже совпало с загруженным.
 */
const NOT_AIR_RE = new RegExp(
  String.raw`(?:^|[^\p{L}])(?:вод(?:а|ы|е|у|ой)|(?:в|во)\s+(?:\p{L}+\s+)?(?:источник\p{L}*|купальн\p{L}*|бассейн\p{L}*|ванн\p{L}*|море|океане)`
  + String.raw`|температур\p{L}*\s+(?:моря|океана|источник\p{L}*)|спальн\p{L}*\s+меш\p{L}*|спальник\p{L}*`
  + String.raw`|water|sleeping\s+bags?|in\s+(?:(?:the|a)\s+)?(?:hot\s+springs?|springs|pools?|sea))(?!\p{L})`, 'iu');
const WIND_WORDS = /вет(?:ер|р)|порыв|wind|gust|风/iu;

const NUM = String.raw`\d+(?:[.,]\d+)?`;
const DEGREES = String.raw`\s*(?:°|градус|[CС](?!\p{L}))`;
/** Знак, число, единица — своя или второй границы диапазона: «4–6 °C», «от −4 до −6 градусов». */
const TEMPERATURE_RE = new RegExp(
  String.raw`(^|[^\p{L}\d.,])(?:([+−–-])|(плюс|минус)\s+)?(${NUM})`
  + String.raw`(?=(${DEGREES}|\s*(?:[–—…-]|\.{2,3}|до)\s*[+−–-]?${NUM}${DEGREES})?)`, 'giu');
/** После числа со знаком без единицы: телефон, скидка, метры, дни — не температура. */
const NOT_DEGREES_RE = /^[\s(]*(?:\d|%|₽|\$|(?:м|км|см|мм|кг|г|л|ч|час\p{L}*|мин\p{L}*|дн\p{L}*|ден\p{L}*|тур\p{L}*|чел\p{L}*|руб\p{L}*|балл\p{L}*)(?!\p{L}))/iu;

/**
 * Ответ назвал цифры ЭТОЙ погоды — «+5C», «−4 °C», «минус 4», «ветер 12 км/ч».
 * Судится каждая часть фразы: вода источника, предел скорости и телефон погодой не
 * становятся, даже если число совпало.
 */
function usesWeather(answer: string, values: WeatherValues): boolean {
  const phrases = answer.split(/[.!?;](?=\s|$)|\n/u);
  return phrases.some((p) => namesWind(p, values.windKmh))
    || phrases.flatMap((p) => p.split(/,(?=\s)|\s(?:и|а|но|and|but)\s/iu)).some((part) => namesTemperature(part, values.tempC));
}

function namesTemperature(phrase: string, tempC: readonly number[]): boolean {
  if (NOT_AIR_RE.test(phrase)) return false;
  for (const m of phrase.matchAll(TEMPERATURE_RE)) {
    const value = Math.round(Number(m[4].replace(',', '.')));
    const sign = m[2] === '+' || /^плюс$/i.test(m[3] ?? '') ? 1 : m[2] || m[3] ? -1 : 0;
    if (!m[5] && (sign === 0 || NOT_DEGREES_RE.test(phrase.slice((m.index ?? 0) + m[0].length)))) continue;
    if (tempC.some((t) => Math.abs(t) === value && (sign === 0 || t === 0 || Math.sign(t) === sign))) return true;
  }
  return false;
}

function namesWind(phrase: string, windKmh: readonly number[]): boolean {
  if (!WIND_WORDS.test(phrase)) return false;
  for (const m of phrase.matchAll(/(\d+(?:[.,]\d+)?)\s*(км\/ч|м\/с|km\/h|m\/s)/giu)) {
    const value = Number(m[1].replace(',', '.'));
    const kmh = /^к|^k/i.test(m[2]);
    if (windKmh.some((w) => (kmh ? Math.round(value) === w : Math.abs(value - w / 3.6) < 1))) return true;
  }
  return false;
}

function usedByAnswer(stamp: LiveStamp, answer: string): boolean {
  if (stamp.kind !== 'weather') return PRELOAD_USED[stamp.kind]?.test(answer) ?? false;
  return stamp.values ? usesWeather(answer, stamp.values) : WEATHER_TALK.test(answer);
}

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

/**
 * Один источник — одна клауза. Инструмент звали дважды — стоит более раннее
 * время: свежее, чем есть, данные не выглядят. Время неизвестно — так и есть.
 * «Сохранённые» и «устарели» у любой из меток остаются и в общей клаузе.
 */
function oncePerSource(stamps: readonly LiveStamp[]): LiveStamp[] {
  const bySource = new Map<string, LiveStamp>();
  for (const s of stamps) {
    const kept = bySource.get(s.source);
    if (!kept) { bySource.set(s.source, s); continue; }
    const earlier = kept.at !== null && (s.at === null || Date.parse(s.at) < Date.parse(kept.at)) ? s : kept;
    bySource.set(s.source, { ...earlier, saved: kept.saved || s.saved, stale: kept.stale || s.stale });
  }
  return [...bySource.values()];
}

const KAMCHATKA_TAIL = ' по Камчатке';

/**
 * Строка под ответом. Пусто — живых данных не было.
 * Недоступные источники в «Источник» не входят: о них отдельная фраза.
 * «По Камчатке» стоит один раз, у последнего времени.
 */
export function formatLiveSourceLine(stamps: readonly LiveStamp[], now: Date = new Date()): string {
  const clauses = oncePerSource(stamps.filter((s) => !s.unavailable)).map((s) => formatStampClause(s, now) ?? '');
  const lastTimed = clauses.reduce((at, c, i) => (c.includes(KAMCHATKA_TAIL) ? i : at), -1);
  const available = clauses.map((c, i) => (i === lastTimed ? c : c.replace(KAMCHATKA_TAIL, '')));
  const failed = oncePerSource(stamps.filter((s) => s.unavailable)).map((s) => s.source);
  const parts: string[] = [];
  if (available.length > 0) parts.push(`${LIVE_SOURCE_HEAD} ${available.join('; ')}`);
  if (failed.length > 0) parts.push(`${CHECK_FAILED_HEAD} ${failed.join('; ')}.`);
  return parts.join('\n');
}

/**
 * Наш хвост узнаётся по времени или его отсутствию: «Источник: сайт заповедника» —
 * слова ответа, их не трогаем. Отказ — по именам наших источников: «Проверить
 * не удалось: расписание оператора» человек обязан прочитать.
 */
const SOURCE_NAME = `(?:${LIVE_SOURCES.map((s) => s.replace('.', '\\.')).join('|')})`;
const FOOTER_RE = new RegExp(
  '^(?:Источник:.*(?:получено|проверено|опубликовано|время данных неизвестно|данные сохранённые)'
  + `|Проверить не удалось:[*_\\s]*${SOURCE_NAME}(?:[;,]\\s*${SOURCE_NAME})*[*_.\\s]*$)`,
);

/** Та же строка из-под руки модели: с маркером списка, жирным, в середине ответа. */
const MODEL_MARK_RE = /^[\s>*_•·–—-]+/;

/**
 * Строку источника ставит только этот модуль, и только по меткам инструментов.
 * Написанная моделью снимается из сырого ответа целиком, до проверок: они
 * дописывают свой текст ниже, и хвостом такая строка уже не была бы.
 */
export function stripModelSourceLines(answer: string): string {
  const lines = answer.split('\n');
  const kept = lines.filter((l) => !FOOTER_RE.test(l.replace(MODEL_MARK_RE, '').replace(/^(Источник|Проверить не удалось)[*_]*:/, '$1:')));
  if (kept.length === lines.length) return answer;
  const text = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return text || answer;
}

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
  // Такой хвост пишет только этот модуль: выдуманный моделью снимаем и без меток.
  const body = split.footer ? split.body : text;
  return line && body.trim() ? `${body}\n\n${line}` : body;
}

/** Метки инструментов этого хода. */
export function stampsFromRuns(runs: readonly { live?: readonly LiveStamp[] | null }[] | null): LiveStamp[] {
  return (runs ?? []).flatMap((r) => r.live ?? []);
}

/**
 * Метки, которые турист должен увидеть: инструменты этого хода и то из
 * заранее загруженного, чем ответ пользуется, — если о том же не спрашивал
 * инструмент. Отказ не по теме — без строки.
 */
export function usedLiveStamps(opts: {
  answer: string;
  toolStamps: readonly LiveStamp[];
  preloaded?: readonly LiveStamp[];
  nonTravel?: boolean;
}): LiveStamp[] {
  if (opts.nonTravel) return [];
  // Погоду, прочитанную инструментом, загруженная не повторяет. У лент — по
  // источнику: предупреждение Росгидромета из прогноза не отменяет сводку МЧС.
  // Отказ инструмента загруженного не прячет: в ответ могло пойти именно оно.
  const asked = (s: LiveStamp): boolean => opts.toolStamps.some((t) => !t.unavailable
    && (t.source === s.source || (s.kind === 'weather' && t.kind === 'weather')));
  const pre = (opts.preloaded ?? []).filter((s) => !asked(s) && usedByAnswer(s, opts.answer));
  return [...opts.toolStamps, ...pre];
}

/** Ссылки на туры и места ставятся в ответ, но не в строку источника: «табло Елизово» — не ссылка на Елизово. */
export function mapAnswerBody(text: string, change: (body: string) => string): string {
  const { body, footer } = splitLiveFooter(text);
  return footer ? `${change(body)}\n\n${footer}` : change(text);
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
