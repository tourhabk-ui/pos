/**
 * Наблюдение за Telegram-каналами партнёров: правила (слово владельца 25.12
 * «дать задание кто у нас отслеживает партнеров», задача #4580).
 *
 * 25.12 «Местечко Камчатка» объявило в канале набор на два облёта по новой
 * цене, а наблюдение за партнёрами читало только сайты (`site-watch.ts`).
 * Здесь — что считается постом про туры и какими словами о нём сообщается.
 * Прогон (база, сеть) — `channel-watch-run.ts`.
 *
 * Пост про туры — новый или исправленный пост, в котором есть цена, дата
 * или название тура партнёра с нашей витрины. Модель пост не разбирает и в
 * правку тура его не превращает: наблюдение туры не правит (§0, #4580).
 *
 * Три исхода чтения канала (§4.0): есть посты про туры, таких постов нет,
 * ленту прочитать не смог. Третий не равен второму.
 */
import { createHash } from 'node:crypto';
import { escapeLine } from '@/lib/text/escape-html';
import { issueText, partnerIssueMarker, type PartnerIssue } from '@/lib/partners/site-watch';

/** Сколько знаков текста поста хранится и сравнивается. Пост Telegram — до 4096. */
export const POST_TEXT_CAP = 4_200;
/** Первое чтение канала: посты моложе этого срока судятся как новые, старше — точка отсчёта. */
export const BASELINE_FRESH_HOURS = 48;

export type ChannelRef =
  | { name: string }
  /** private — ссылка-приглашение: публичной ленты у такого канала нет. */
  | { skip: 'private' | 'unreadable' };

/**
 * Имя публичного канала из записи в карточке партнёра. Там бывает полная
 * ссылка, «t.me/имя» и «@имя». Ссылка-приглашение («t.me/+…», joinchat) —
 * закрытый канал: его не читаем и так и говорим.
 */
export function channelRef(raw: unknown): ChannelRef | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (value === '') return null;
  const m = /^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/(.+)$/i.exec(value);
  const tail = m ? m[1] : value.startsWith('@') ? value.slice(1) : null;
  if (tail === null) return { skip: 'unreadable' };
  if (/^(?:\+|joinchat\/)/i.test(tail)) return { skip: 'private' };
  const name = tail.replace(/^s\//i, '').split(/[/?#]/)[0];
  return /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(name) ? { name } : { skip: 'unreadable' };
}

export function postTextHash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 32);
}

const MONTHS = 'января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря';
/** «60 000 ₽», «60000 руб», «от 55 тыс», «цена 60000». */
const PRICE_RE = new RegExp(
  '(?:\\d[\\d\\s\\u00a0.]*\\s?(?:₽|руб|р\\.(?![а-яё])|тыс))|(?:(?:цена|стоимость)[^\\d\\n]{0,24}\\d{3,})', 'iu');
/** «3 января», «2–8 января», «03.01», «03.01.2027». Время «10:00» и «2,5 часа» датой не считаются. */
const DATE_RE = new RegExp(
  `(?:(?<!\\d)\\d{1,2}\\s*(?:${MONTHS}))|(?:(?<![\\d.])(?:0?[1-9]|[12]\\d|3[01])\\.(?:0[1-9]|1[0-2])(?:\\.(?:\\d{2}|\\d{4}))?(?![\\d.]))`, 'iu');

/** Слова названия, которые есть в любом посте о Камчатке: тура они не называют. */
const COMMON_WORDS = new Set([
  'тур', 'туры', 'экскурсия', 'камчатка', 'камчатке', 'камчатки', 'вулкан', 'вулканы', 'вулканов', 'вулкана',
  'день', 'дней', 'дня', 'поездка', 'путешествие', 'маршрут', 'группа', 'группы', 'однодневный', 'многодневный',
]);

function words(text: string): string[] {
  return (text.toLowerCase().replace(/ё/g, 'е').match(/[а-яa-z]{4,}/g) ?? []);
}

/** Одно слово в разных падежах: общее начало не короче четырёх букв и почти во всю длину меньшего. */
function sameWord(a: string, b: string): boolean {
  const need = Math.max(4, Math.min(a.length, b.length) - 2);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i >= need;
}

/** Тур партнёра на витрине и адрес его страницы на сайте партнёра (`operator_tours.source_url`). */
export interface TourPage { title: string; url: string | null }

export interface PostSignals {
  price: boolean; date: boolean; tours: string[];
  /** Пост ссылается на страницу тура партнёра, а на витрине Ведара такого тура нет. */
  missing?: string[];
}

interface PageRef { key: string; host: string; dir: string; numbered: boolean }

/**
 * Ссылка на страницу тура. У «Лагуны» в адресе номер тура и слова
 * («/tours/43835-chasovaya-…»), и слова сайт меняет: тур — это номер.
 */
function pageRef(raw: string): PageRef | null {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const path = u.pathname.replace(/\/$/, '');
  const cut = path.lastIndexOf('/');
  if (cut < 0 || cut === path.length - 1) return null;
  const dir = path.slice(0, cut + 1);
  const number = /^\d+(?=-|$)/.exec(path.slice(cut + 1))?.[0];
  return { key: `${host}${dir}${number ?? path.slice(cut + 1)}`, host, dir, numbered: number !== undefined };
}

/** Туры, на страницы которых пост ссылается: наши — названием, которых у нас нет — адресом. */
function linkedTours(text: string, pages: readonly TourPage[]): { tours: string[]; missing: string[] } {
  const ours = pages.flatMap((p) => { const ref = p.url ? pageRef(p.url) : null; return ref ? [{ title: p.title, ref }] : []; });
  const tours = new Set<string>();
  const missing = new Map<string, string>();
  if (ours.length === 0) return { tours: [], missing: [] };
  for (const token of text.split(/[\s<>"'«»()[\]]+/)) {
    if (!token.includes('/') || !token.includes('.')) continue;
    const ref = pageRef(token.replace(/[.,;:!?…]{1,5}$/, ''));
    if (!ref) continue;
    const hit = ours.filter((o) => o.ref.key === ref.key);
    if (hit.length > 0) hit.forEach((o) => tours.add(o.title));
    // «Нет у нас» говорим только о странице того же рода, что у наших туров: тот же раздел сайта и номер.
    else if (ref.numbered && ours.some((o) => o.ref.numbered && o.ref.host === ref.host && o.ref.dir === ref.dir)) missing.set(ref.key, `https://${ref.key}`);
  }
  return { tours: [...tours], missing: [...missing.values()] };
}

/**
 * Что в посте относится к турам. Тур назван, когда в посте есть два
 * отличительных слова его названия (одно — если отличительное слово в
 * названии одно). По общим словам («тур», «вулкан») тур не узнаётся.
 *
 * Ссылка на страницу тура точнее слов: 30.12 пост «Лагуны» вёл на «Часовую
 * прогулку в нарте за снегоходом», которой у нас нет, а по словам назывались
 * «Часовая прогулка на вездеходе» и тур «в снегоходной нарте» (#4894). Есть
 * такая ссылка — по словам называется только тур, чьё название стоит в посте
 * целиком.
 */
export function postSignals(text: string, tourTitles: readonly string[], pages: readonly TourPage[] = []): PostSignals {
  const inPost = [...new Set(words(text))];
  const linked = linkedTours(text, pages);
  const byLink = linked.tours.length > 0 || linked.missing.length > 0;
  const tours = tourTitles.filter((title) => {
    const own = [...new Set(words(title))].filter((w) => !COMMON_WORDS.has(w));
    if (own.length === 0) return linked.tours.includes(title);
    const hit = own.filter((w) => inPost.some((p) => sameWord(w, p))).length;
    return linked.tours.includes(title) || hit >= (byLink ? own.length : Math.min(2, own.length));
  });
  return {
    price: PRICE_RE.test(text), date: DATE_RE.test(text), tours,
    ...(linked.missing.length > 0 ? { missing: linked.missing } : {}),
  };
}

export function hasSignal(s: PostSignals): boolean {
  return s.price || s.date || s.tours.length > 0 || (s.missing ?? []).length > 0;
}

/** new и edited — пост про туры, о нём сообщаем; quiet — без цены, даты и тура; old — точка отсчёта. */
export type PostEvent = 'new' | 'edited' | 'quiet' | 'old';

export interface PostJudgeInput {
  text: string;
  datetime: string;
  /** Хэш этого поста с прошлого чтения; null — пост видим впервые. */
  knownHash: string | null;
  /**
   * Пост уже признан постом про туры, но сообщение владельцу о нём не дошло
   * (прогон оборвался или Telegram отказал): о нём сообщается снова.
   */
  pending?: 'new' | 'edited' | null;
  /** Канал читается впервые. */
  baseline: boolean;
  now: Date;
  signals: PostSignals;
}

/** Что делать с постом; null — пост уже видели, он не менялся и о нём сказано. */
export function judgePost(p: PostJudgeInput): PostEvent | null {
  const hash = postTextHash(p.text);
  if (p.knownHash !== null) {
    if (p.knownHash === hash) return p.pending ?? null;
    return hasSignal(p.signals) ? 'edited' : 'quiet';
  }
  if (p.baseline) {
    const at = Date.parse(p.datetime);
    const fresh = Number.isFinite(at) && p.now.getTime() - at <= BASELINE_FRESH_HOURS * 3_600_000;
    if (!fresh) return 'old';
  }
  return hasSignal(p.signals) ? 'new' : 'quiet';
}

/** Исход чтения канала: ok или failed; что о нём сказать — `ChannelEvent`. */
export type ChannelEvent =
  /** Первое удачное чтение: канал взят под наблюдение. */
  | 'baseline'
  | 'posts'
  | 'none'
  /** Не прочитан; первый раз — молча. */
  | 'failed'
  /** Не прочитан второй раз подряд — сообщаем. */
  | 'failing';

export function channelEvent(
  now: { ok: boolean; loud: number; firstOk: boolean },
  prev: { ok: boolean } | null,
  prev2: { ok: boolean } | null,
): ChannelEvent {
  if (!now.ok) {
    // Сообщаем на втором отказе подряд и молчим дальше: третий день — то же самое.
    return prev && !prev.ok && (prev2 === null || prev2.ok) ? 'failing' : 'failed';
  }
  if (now.loud > 0) return 'posts';
  return now.firstOk ? 'baseline' : 'none';
}

export interface LoudPost {
  url: string;
  text: string;
  datetime: string;
  event: 'new' | 'edited';
  signals: PostSignals;
}

export interface ChannelReport {
  partnerId: string;
  partnerName: string;
  channel: string;
  event: ChannelEvent;
  /** Канал взят под наблюдение этим чтением (первое удачное). */
  started: boolean;
  /** Чтение удалось после двух отказов подряд, о которых владельцу сообщали. */
  resumed: boolean;
  posts: LoudPost[];
  failure: string | null;
  /**
   * Отказ не у канала, а у нас: журнал наблюдения не записался. Канал при
   * этом мог быть прочитан — править его адрес в карточке не нужно.
   */
  ours?: boolean;
}

const MESSAGE_CAP = 3600;
const SHOW_TEXT = 700;
/** Потолок одного блока: с заголовком и подписью он помещается в сообщение. */
const BLOCK_CAP = 3200;

function clip(text: string, cap: number): string {
  return text.length > cap ? `${text.slice(0, cap - 1)}…` : text;
}

function signalWords(s: PostSignals): string {
  return [s.price ? 'цена' : null, s.date ? 'дата' : null].filter((x): x is string => x !== null).join(', ');
}

function day(datetime: string): string {
  const at = Date.parse(datetime);
  if (!Number.isFinite(at)) return '';
  // День по Камчатке (UTC+12): пост вечером 24-го по Москве там уже 25-е.
  return new Date(at + 12 * 3_600_000).toISOString().slice(0, 10).split('-').reverse().slice(0, 2).join('.');
}

const missingOf = (p: LoudPost): string[] => p.signals.missing ?? [];

export const CHANNEL_FOOTER =
  'Наблюдение туры не правит. Сверьте карточки: правку делает оператор из кабинета или мы по вашему слову.';

/**
 * Сообщения владельцу в Telegram: текст поста, ссылка и что в нём нашлось.
 * Что не влезло в одно сообщение, идёт следующим. Нечего сказать — пусто.
 */
export function channelOwnerMessages(reports: readonly ChannelReport[]): string[] {
  const blocks: string[] = [];
  let posts = 0;
  for (const r of reports) {
    const name = `<b>${escapeLine(r.partnerName)}</b>`;
    for (const p of r.posts) {
      posts++;
      const found = signalWords(p.signals);
      const tours = p.signals.tours.map((t) => `«${escapeLine(t)}»`).join(', ');
      // Текст поста — цитатой: строка из поста не выглядит строкой наблюдения.
      // Каждая строка экранируется отдельно; не влезает в сообщение — текст короче.
      const build = (cap: number): string => [
        `${name} — ${p.event === 'edited' ? 'пост исправлен' : 'новый пост'}${day(p.datetime) ? ` · ${day(p.datetime)}` : ''}`,
        escapeLine(p.url),
        ...(found ? [`в посте: ${found}`] : []),
        ...(tours ? [`похоже на наши туры: ${tours}`] : []),
        ...missingOf(p).map((u) => `тура по ссылке на витрине Ведара нет: ${escapeLine(u)}`),
        `<blockquote>${clip(p.text, cap).split('\n').map(escapeLine).join('\n')}</blockquote>`,
      ].join('\n');
      let cap = SHOW_TEXT;
      let block = build(cap);
      while (block.length > BLOCK_CAP && cap > 40) { cap = Math.floor(cap / 2); block = build(cap); }
      blocks.push(block);
    }
    if (r.event === 'failing') {
      const what = r.ours ? 'наблюдение за каналом не работает второй день: отказ на нашей стороне' : 'канал не читается второй день';
      blocks.push(`${name} — ${what}\nt.me/s/${escapeLine(r.channel)}\n${escapeLine(r.failure ?? 'причина не названа')}`);
    }
    if (r.resumed) blocks.push(`${name} — канал снова читается\nt.me/s/${escapeLine(r.channel)}`);
  }
  if (blocks.length === 0) return [];
  const title = posts > 0 ? `<b>Каналы партнёров: постов про туры — ${posts}</b>` : '<b>Каналы партнёров</b>';
  const out: string[] = [];
  let current = title;
  for (const block of blocks) {
    if (current.length + block.length + CHANNEL_FOOTER.length + 6 > MESSAGE_CAP && current !== title) {
      out.push(current);
      current = `${title} (продолжение)`;
    }
    current += `\n\n${block}`;
  }
  out.push(`${current}\n\n${CHANNEL_FOOTER}`);
  return out;
}

export interface SkippedChannel { partnerId: string; partnerName: string; reason: 'private' | 'unreadable' }

/**
 * Каналы, взятые под наблюдение этим прогоном, и записи, которые читать
 * нельзя. `skipped` — только те, о которых владельцу ещё не говорили: запись
 * в карточке может появиться и после начала наблюдения. Нечего сказать — null.
 */
export function channelBaselineMessage(started: readonly ChannelReport[], skipped: readonly SkippedChannel[]): string | null {
  if (started.length === 0 && skipped.length === 0) return null;
  const lines = started.map((r) => `${escapeLine(r.partnerName)} — t.me/${escapeLine(r.channel)}`);
  const closed = skipped.map((s) => `${escapeLine(s.partnerName)} — ${s.reason === 'private'
    ? 'канал записан ссылкой-приглашением, публичной ленты у него нет'
    : 'адрес канала в карточке не разбирается'}`);
  return [
    started.length > 0 ? '<b>Каналы партнёров: наблюдение начато</b>' : '<b>Каналы партнёров: есть каналы, которые не читаются</b>',
    ...(lines.length > 0 ? ['', ...lines] : []),
    ...(closed.length > 0 ? ['', 'Не читаю:', ...closed] : []),
    '',
    'Раз в сутки читаю публичную ленту каналов из карточек партнёров и пишу сюда о новых постах, где есть цена, дата или название тура партнёра.',
  ].join('\n');
}

/**
 * Задачи в GitHub: партнёр, ссылки на посты и что сверить. Текста постов в
 * задаче нет — репозиторий публичный, в постах бывают имена и телефоны.
 * Ключ и метка — те же, что у задач по сайту: задача на партнёра одна.
 */
export function channelIssues(reports: readonly ChannelReport[], today: string): PartnerIssue[] {
  const out: PartnerIssue[] = [];
  for (const r of reports) {
    if (r.posts.length === 0 && r.event !== 'failing') continue;
    const partner = issueText(r.partnerName);
    const tours = [...new Set(r.posts.flatMap((p) => p.signals.tours))];
    const missing = [...new Set(r.posts.flatMap(missingOf))];
    // Все посты — о турах, которых у нас нет: сверять с ними нечего.
    const nothingToCheck = r.posts.every((p) => p.signals.tours.length === 0 && missingOf(p).length > 0);
    const parts: string[] = [
      partnerIssueMarker(r.partnerId),
      `**Telegram-канал партнёра «${partner}» — ${today}.** Постов про туры: ${r.posts.length}.`,
      '',
    ];
    if (r.posts.length > 0) {
      parts.push('**Посты:**', ...r.posts.map((p) => {
        const found = signalWords(p.signals);
        const named = p.signals.tours.map((t) => `«${issueText(t)}»`).join(', ');
        return `- ${p.url} — ${p.event === 'edited' ? 'исправлен' : 'новый'}${found ? `; в посте: ${found}` : ''}${named ? `; похоже на наши туры: ${named}` : ''}${missingOf(p).map((u) => `; тура по ссылке на витрине Ведара нет: ${issueText(u)}`).join('')}`;
      }), '');
    }
    if (r.event === 'failing') {
      parts.push(r.ours
        ? `**Наблюдение за каналом не работает второй день:** t.me/s/${r.channel}. Отказ на нашей стороне — журнал наблюдения не записывается. Новых постов наблюдение не видит — это не «постов нет».`
        : `**Канал не читается второй день:** t.me/s/${r.channel}. Новых постов наблюдение не видит — это не «постов нет».`, '');
    }
    parts.push(
      'Текст постов в задачу не идёт: репозиторий публичный, а в постах бывают имена и телефоны. Он — в сводке владельцу в Telegram и в журнале наблюдения на сервере; пост открывается по ссылке.',
      '',
      '**Что сделать**',
      ...(r.posts.length > 0
        ? [...(nothingToCheck ? [] : [`- [ ] Сверить карточки туров партнёра с постом — цена, даты, состав${tours.length > 0 ? `: ${tours.map((t) => `«${issueText(t)}»`).join(', ')}` : ''}.`]),
          ...missing.map((u) => `- [ ] Решить, заводить ли карточку тура: ${issueText(u)}.`),
          '- [ ] Наблюдение туры не правит: правку делает оператор из кабинета или мы по слову владельца (§0).']
        : r.ours
          ? ['- [ ] Починить запись журнала наблюдения (причина — в логе прогона и в сводке владельцу). Адрес канала в карточке партнёра менять не нужно.']
          : ['- [ ] Открыть канал по ссылке: закрыт, переименован или у него выключена публичная лента — поправить адрес в карточке партнёра.']),
    );
    out.push({ key: r.partnerId, partner, title: `Канал партнёра «${partner}»: сверить карточки туров`, body: parts.join('\n') });
  }
  return out;
}
