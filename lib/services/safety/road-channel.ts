/**
 * Дорожный Telegram-канал «Право на Руль» (t.me/pravonarul) — источник
 * закрытий и ограничений движения для ленты безопасности (10.10).
 *
 * Повод — разговор владельца 10.10: в ленте была строка о закрытии дороги на
 * Усть-Большерецк (Октябрьская коса), а приказа КГКУ «Камчатуправтодор»,
 * по которому её закрыли, не было. Приказ лежал снимком в этом канале, и
 * следующий его пост — «Закрытие Октябрьской косы продлили ещё на сутки» —
 * до ленты не доходил вовсе: канала не было среди наших источников. MAX-версию
 * канала автоматически не прочитать (у MAX нет открытого API, страница —
 * SPA), Telegram-зеркало раннер читает: проба 752 — HTTP 200, 10,9 тыс.
 * подписчиков, оба поста о косе на месте.
 *
 * Канал пишет про дороги вообще: ДТП, ремонт улиц, штрафы. В ленту туриста
 * берутся ТОЛЬКО ограничения проезда: тот же detectRoadRestriction, что у
 * МЧС, и два отсева сверху — происшествия (ДТП, авария) и городские улицы.
 * Открытие проезда закрытием не считается.
 *
 * Срок. Текст поста говорит его сам: «пока до 10 утра», «продлили ещё на
 * сутки — до десяти утра завтрашнего дня». Он и становится сроком пункта
 * (по времени Камчатки), а не наша неделя: недельный срок у сообщения «до
 * 10 утра» продержал бы закрытой открытую дорогу ещё шесть дней. Срок не
 * назван — сутки, и экран честно пишет «сообщение от», а не «действует до»
 * (isTechnicalExpiry). Округление — только вверх.
 *
 * Снимок. У поста со снимком основание может лежать на фото (приказ). Здесь
 * снимок только называется: что из названного ещё не проверено, решает
 * lib/safety/road-basis.ts, а приносит фото раннер второй ходкой.
 */
import { detectRoadRestriction, isPastOnlyRoadClosure, mchs_zones, saveEvent, type ParseResult, type SeismicEvent } from '@/lib/services/safety/seismic-parser';
import { keepingScheduleTerms, withoutOpeningScheduleTerms } from '@/lib/safety/schedule-terms';
import { detectParkRouteOpening, parkRouteOpeningTitle, unrecognisedOpeningOf, type UnrecognisedRouteOpening } from '@/lib/safety/park-closure';
import { decodeHtmlEntities } from '@/lib/html/entities';
import { stripTags } from '@/lib/html/text';
import { clipAtWord } from '@/lib/text/clip-at-word';

export const ROAD_CHANNEL = 'pravonarul';
/** Сколько последних постов страницы разбирать: t.me/s отдаёт около двадцати. */
const MAX_POSTS = 30;
/** Снимок — только с CDN Telegram: адрес отдаётся раннеру на скачивание. */
export const TELEGRAM_PHOTO_RE = /^https:\/\/cdn\d*\.telesco\.pe\/file\/[A-Za-z0-9_\-./%=?&]+$/;
const KAMCHATKA_OFFSET_MS = 12 * 3_600_000;
/** Срок, когда пост его не называет: сутки — тот же технический срок, что экран узнаёт. */
export const DEFAULT_ROAD_HOURS = 24;

export interface ChannelPost {
  /** t.me/pravonarul/18785 — тот же вид id, что у остальных Telegram-источников. */
  id: string;
  url: string;
  text: string;
  datetime: string;
  photos: string[];
  /**
   * В разметке поста было зачёркнутое (`<s>`, `<del>`, `<strike>`). Текст
   * поста — как на экране без зачёркивания, тем же, что читают все правила;
   * отметка нужна одному решению: вырезать ли из поста «сроки открытия и
   * закрытия» (`keepsScheduleTerms`, оба канала). Пост, собранный из
   * текста, а не из разметки, зачёркнутого не несёт — поля у него нет.
   */
  struck?: boolean;
  /**
   * Край цитаты или блока кода (`<blockquote>`, `<pre>`) прилегает к тексту
   * без переноса строки. На экране блок — своя строка, а в тексте поста его
   * край склеивает соседние строки: «Вилючинский перевал —» в конце пункта
   * читалось бы как тире между словами (шестая проверка 10.12). Текст поста
   * остаётся как на main; отметка служит тому же решению, что и `struck`.
   */
  gluedBlock?: boolean;
}

/** Открывающий тег зачёркнутого в разметке поста: `<s>`, `<del>`, `<strike>`. */
const STRUCK_TAG_RE = /<(?:s|del|strike)\b[^>]*>/i;
/** Край блока в разметке поста: открывающий и закрывающий тег цитаты и кода. */
const BLOCK_EDGE_RE = /<\/?(?:blockquote|pre)\b[^>]*>/gi;
/** Метка края блока на время проверки: в тексте поста такого знака нет. */
const EDGE_MARK = '\u0001';
/** Видимый знак, край блока и снова видимый знак — в одной строке. */
const GLUED_EDGE_RE = /[^\s\u0001][^\S\n]*(?:\u0001[^\S\n]*)+[^\s\u0001]/u;

/** Край цитаты или кода в разметке поста склеивает две строки текста. */
function hasGluedBlockEdge(html: string): boolean {
  const marked = html.replace(/<br\s*\/?>/gi, '\n').replace(BLOCK_EDGE_RE, EDGE_MARK);
  return GLUED_EDGE_RE.test(decodeHtmlEntities(stripTags(marked)));
}

/**
 * Не вырезать из поста «сроки открытия и закрытия»: в разметке было
 * зачёркнутое или край блока, склеенный с текстом. Оба канала судят такой
 * пост внутри `keepingScheduleTerms`.
 */
export function keepsScheduleTerms(post: ChannelPost): boolean {
  return post.struck === true || post.gluedBlock === true;
}

/**
 * Посты страницы t.me/s/<канал>. Разбор — по блоку каждого поста, а не
 * склейкой «i-я дата с i-м текстом» (extractMessages): у канала много постов
 * без текста (одно видео), и счёт по порядку приписывал бы текст чужой дате.
 */
export function parseChannelPosts(html: string, channel: string = ROAD_CHANNEL): ChannelPost[] {
  const posts: ChannelPost[] = [];
  const marker = `data-post="${channel}/`;
  const chunks = html.split(marker).slice(1);
  for (const chunk of chunks) {
    const idMatch = /^(\d{1,9})"/.exec(chunk);
    if (!idMatch) continue;
    const msgId = idMatch[1];
    const textMatch = /class="tgme_widget_message_text js-message_text"[^>]*>([\s\S]*?)<\/div>/.exec(chunk);
    const text = textMatch
      ? decodeHtmlEntities(stripTags(textMatch[1].replace(/<br\s*\/?>/gi, '\n'))).replace(/[ \t]+\n/g, '\n').trim()
      : '';
    // Зачёркнутое — отметкой, а не знаками в тексте: «~временно~ закрыли»
    // сломало бы правила закрытия (пятая проверка 10.12).
    const struck = textMatch ? STRUCK_TAG_RE.test(textMatch[1]) : false;
    const gluedBlock = textMatch ? hasGluedBlockEdge(textMatch[1]) : false;
    const timeMatch = /<time[^>]+datetime="([^"]+)"/.exec(chunk);
    const photos = [...chunk.matchAll(/tgme_widget_message_photo_wrap[^"]*"[^>]*style="[^"]*background-image:url\('([^']+)'\)/g)]
      .map((m) => m[1])
      .filter((u) => TELEGRAM_PHOTO_RE.test(u));
    if (!timeMatch) continue;
    posts.push({
      id: `t.me/${channel}/${msgId}`,
      url: `https://t.me/${channel}/${msgId}`,
      text,
      datetime: timeMatch[1],
      photos,
      struck,
      gluedBlock,
    });
    if (posts.length >= MAX_POSTS) break;
  }
  return posts;
}

// Границы слов — явные по кириллице: `\b` в регэкспах JS знает только
// латиницу, и `\bдтп\b` не совпал бы ни с одним постом.
/** Происшествие, а не ограничение: «перекрыли движение после ДТП» — не про маршрут туриста. */
const INCIDENT_RE = /(?<![а-яё])дтп(?![а-яё])|авари[яиюей]|столкновени|столкнул|(?<![а-яё])сбил[аи]?(?![а-яё])|наезд|погиб|пострадал|опрокинул|съехал[аи]?\s+в\s+кювет/i;
/** Городская улица: ремонт и перекрытие улиц Петропавловска к маршрутам туриста не относятся. */
const CITY_STREET_RE = /(?<![а-яё])улиц[аеуыи]?(?![а-яё])|(?<![а-яё])ул\.\s|(?<![а-яё])проспект|(?<![а-яё])пр-т(?![а-яё])|(?<![а-яё])переул|(?<![а-яё])площад[ьи](?![а-яё])/i;
/** Открытие — не закрытие: «косу открыли для проезда», «движение восстановлено». */
const REOPEN_RE = /открыл[аи]?\s+(?:для\s+)?(?:проезд|движени)|(?:проезд|движени)[а-яё]*\s+(?:снова\s+)?(?:открыт|восстановлен|возобновлен)|открыт[аоы]?\s+для\s+проезда/i;

/**
 * Формулировки канала, которых нет у МЧС: «косу закрыли для проезда»,
 * «Закрытие Октябрьской косы продлили». Общий detectRoadRestriction писался
 * под сводки МЧС («закрыт проезд», «ограничено движение») и этих оборотов не
 * берёт; расширять его для всех источников незачем — шаблон живёт здесь.
 */
const CHANNEL_ROAD_RE = /(?:закрыл[аи]?|перекрыл[аи]?)\s+(?:для\s+)?(?:проезд|движени)|закрыти[еяю][а-яё]*\s+[\s\S]{0,60}?(?:кос[аыуе]|дорог|трасс|перевал|участк|проезд|движени)|(?:кос[уа]|дорог[уа]|трасс[уа]|перевал)\s+(?:временно\s+)?(?:закрыли|перекрыли)/i;

const WORD_HOURS: Readonly<Record<string, number>> = {
  часу: 1, одного: 1, двух: 2, трёх: 3, трех: 3, четырёх: 4, четырех: 4, пяти: 5, шести: 6,
  семи: 7, восьми: 8, девяти: 9, десяти: 10, одиннадцати: 11, двенадцати: 12,
};

/**
 * «До утра» без часа: [1] — «завтрашнего», [2] — «завтра» или «следующего дня»
 * сразу после. Дальше — конец фразы, причина, знак или подпись: число и любое
 * другое слово могут назвать день, которого правило не знает.
 */
const MORNING_RE = /до\s+(завтрашнего\s+)?утра(?![а-яё])([^\S\n]+(?:завтра(?:шнего\s+дня)?|следующего\s+дня)(?![а-яё]))?(?![\s,(]*\d)(?:(?=[^\S\n]+(?:из-за|в\s+связи|по\s+причине)(?![а-яё]))|(?![^\S\n]+[а-яё]))/;

function to24h(h: number, part: string | undefined): number {
  const p = (part ?? '').toLowerCase();
  if (p.startsWith('вечер') && h < 12) return h + 12;
  if (p.startsWith('дня') && h >= 1 && h <= 6) return h + 12;
  if (p.startsWith('ноч') && h === 12) return 0;
  if (p.startsWith('утр') && h === 12) return 0;
  return h;
}

/**
 * Конец закрытия, названный текстом поста, — по времени Камчатки (UTC+12,
 * без перехода на летнее). «До 10 утра» без дня — ближайшие 10:00 после
 * публикации; «завтра» / «завтрашнего дня» — 10:00 следующего за публикацией
 * дня; «на сутки» без часа — сутки от публикации. Ничего не названо — null.
 */
export function closureUntil(text: string, publishedAt: Date): Date | null {
  const t = text.toLowerCase().replace(/ё/g, 'е');
  const num = /до\s+(\d{1,2})(?:[:.\-](\d{2}))?\s*(час[а-я]*|ч(?![а-я])|утра|вечера|дня|ночи)?/.exec(t);
  const word = /до\s+(часу|одного|двух|трех|четырех|пяти|шести|семи|восьми|девяти|десяти|одиннадцати|двенадцати)\s+(утра|вечера|дня|ночи|час[а-я]*)/.exec(t);
  let hour: number | null = null;
  let minute = 0;
  if (num && (num[3] || num[2])) {
    hour = to24h(Number(num[1]), num[3]);
    minute = num[2] ? Number(num[2]) : 0;
  } else if (word) {
    hour = to24h(WORD_HOURS[word[1]] ?? NaN, word[2]);
  }
  if (hour !== null && Number.isFinite(hour) && hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
    // Камчатский календарь публикации: сдвиг на +12 ч и чтение UTC-полей.
    const local = new Date(publishedAt.getTime() + KAMCHATKA_OFFSET_MS);
    let candidate = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour, minute) - KAMCHATKA_OFFSET_MS;
    if (/завтра|завтрашн/.test(t)) {
      candidate += 24 * 3_600_000;
    } else if (candidate <= publishedAt.getTime()) {
      candidate += 24 * 3_600_000;
    }
    return new Date(candidate);
  }
  // «До утра» без часа (пост 31.12: «Дорога закрыта до утра»): конец утра —
  // ближайший полдень. Вверх, а не вниз: час открытия канал не назвал.
  // Назван другой день («до утра 3 января», «до утра понедельника») — не
  // считаем: остаётся срок по умолчанию, как раньше.
  const morning = MORNING_RE.exec(t);
  if (morning) {
    const local = new Date(publishedAt.getTime() + KAMCHATKA_OFFSET_MS);
    const noon = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), 12) - KAMCHATKA_OFFSET_MS;
    return new Date(noon + (morning[1] || morning[2] || noon <= publishedAt.getTime() ? 24 * 3_600_000 : 0));
  }
  if (/на\s+сутки/.test(t)) return new Date(publishedAt.getTime() + 24 * 3_600_000);
  return null;
}

/** Текст говорит об ограничении проезда — общее правило или оборот канала. */
function roadRestrictionOf(text: string): ReturnType<typeof detectRoadRestriction> {
  return detectRoadRestriction(text)
    ?? (CHANNEL_ROAD_RE.test(withoutOpeningScheduleTerms(text)) ? { severity: 2 as const } : null);
}

/** «Сроки открытия и закрытия» — оговорка, а не закрытие. */
const SCHEDULE_PAIR_RE = /открыти[а-яё]*\s+(?:и|или)\s+закрыти[а-яё]*|закрыти[а-яё]*\s+(?:и|или)\s+открыти[а-яё]*/gi;
/** «При ограниченной видимости» — погода, а не ограничение проезда. */
const LOW_VISIBILITY_RE = /ограниченн[а-яё]*\s+видимост[а-яё]*/gi;

/**
 * Строка поста называет закрытие сама, без соседних строк. «Движение было
 * ограничено» — пояснение в новости об открытии (пост 19198, 14.12), а не
 * закрытие: вперёд «возобновили движение» такая строка не встаёт. «Закрыли» рядом с
 * «было ограничено» — закрытие: этих глаголов правило прошедшего не знает.
 */
function lineNamesClosure(line: string): boolean {
  const said = line.replace(SCHEDULE_PAIR_RE, ' ').replace(LOW_VISIBILITY_RE, ' ');
  if (isPastOnlyRoadClosure(said) && !CHANNEL_ROAD_RE.test(said)) return false;
  return roadRestrictionOf(said) !== null;
}

/**
 * Заголовок строки ленты. Канал начинает пост и шуткой: 31.12 первой строкой
 * стояло «Надеемся, вам сегодня ночью не нужно в Усть-Камчатск», а «Дорога
 * закрыта до утра» — второй, и в сводке дня закрытия не было видно вовсе.
 * Первая строка об ограничении молчит — вперёд встаёт строка, которая его
 * называет; первая остаётся следом: место часто названо только в ней. Слова
 * канала, своих не добавляем. Закрытие видно лишь по всему тексту сразу —
 * первая строка, как раньше.
 */
function roadPostTitle(clean: string): string {
  const lines = clean.split('\n').map((l) => l.trim().replace(/[,;:\s]+$/, '')).filter((l) => l !== '');
  const first = lines[0] ?? '';
  const closure = lines.find(lineNamesClosure);
  const title = !closure || lineNamesClosure(first) ? first : `${closure.replace(/\.$/, '')}. ${first}`;
  return clipAtWord(title, 199) || 'Ограничение проезда';
}

/** Пост канала → событие ленты, или null: не ограничение проезда, происшествие, городская улица, открытие. */
export function classifyRoadChannelPost(post: ChannelPost): SeismicEvent | null {
  const text = post.text;
  if (text.length < 20) return null;
  if (INCIDENT_RE.test(text) || CITY_STREET_RE.test(text) || REOPEN_RE.test(text)) return null;
  // «Сроки открытия и закрытия» в новости об открытии — не закрытие ни для
  // общего правила, ни для оборотов канала (пост об открытии маршрута 10.12).
  // В посте с зачёркнутым пара остаётся: зачёркнутое «Перевал открыт» —
  // открытие, которое канал снял (находка проверки 10.12). Так же — в посте,
  // где край цитаты склеил строки (`keepsScheduleTerms`).
  const road = keepingScheduleTerms(keepsScheduleTerms(post), () => roadRestrictionOf(text));
  if (!road) return null;
  const publishedAt = new Date(post.datetime);
  if (Number.isNaN(publishedAt.getTime())) return null;
  const until = closureUntil(text, publishedAt);
  const hours = until
    ? Math.max(1, Math.ceil((until.getTime() - publishedAt.getTime()) / 3_600_000))
    : DEFAULT_ROAD_HOURS;
  // Подпись канала («@pravonarul») в конце поста — не часть сообщения.
  const clean = text.replace(/\n*@pravonarul\s*$/i, '').trim();
  return {
    source_id: post.id,
    source_url: post.url,
    published_at: publishedAt,
    alert_type: 'road_closure',
    severity: road.severity,
    // По границе слова с многоточием (10.12, скриншот владельца): срез на
    // 200-м знаке дал пуш «…шинами низкого давл.» — пуш дописал к обрывку точку.
    title: keepingScheduleTerms(keepsScheduleTerms(post), () => roadPostTitle(clean)),
    description: clean.slice(0, 800),
    affected_zones: mchs_zones(clean),
    expires_hours: hours,
  };
}

/**
 * Пост канала об открытии маршрута парка → улика для прохода привязки, или
 * null (слово владельца 10.12 «1», #4266). Пост 19174 «Природный парк
 * «Вулканы Камчатки» открыл маршрут «На Авачинский перевал и экструзию
 * Верблюд: зимний на колёсной технике»» до 10.12 уходил закрытием дороги, с
 * #4256 — никуда, и карточки перевала и Верблюда оставались жёлтыми «тропы
 * парка закрыты». Распознаватель — тот же строгий, что у сводок
 * (detectParkRouteOpening). Время у поста канала настоящее (`<time>` в
 * разметке), и сводку о закрытии, опубликованную позже, оно не перебивает.
 *
 * Строка рождается истёкшей, как сводка об открытии: в ленту она не идёт.
 * Свой id с хвостом: у того же поста мог остаться id строки закрытия дороги,
 * записанной до #4256, и открытие ушло бы в «уже есть».
 */
export function classifyRoadChannelOpening(post: ChannelPost): SeismicEvent | null {
  const text = post.text;
  if (text.length < 20) return null;
  // Зачёркнутое в посте — снятое каналом сообщение, а в тексте поста его не
  // отличить от действующего; край цитаты склеивает строки. Открытие из
  // такого поста не пишется: ложное открытие делает место зелёным.
  if (keepsScheduleTerms(post)) return null;
  const publishedAt = new Date(post.datetime);
  if (Number.isNaN(publishedAt.getTime())) return null;
  const clean = withoutChannelSignature(text);
  const opening = detectParkRouteOpening(clean, publishedAt);
  if (!opening) return null;
  return {
    source_id: `${post.id}/route-opening`,
    source_url: post.url,
    published_at: publishedAt,
    alert_type: 'park_route_opening',
    severity: 0,
    title: parkRouteOpeningTitle(opening.routes),
    description: clean.slice(0, 800),
    affected_zones: [],
    ...(opening.parks.length > 0 ? { affected_parks: opening.parks } : {}),
    expires_hours: 0,
  };
}

/** Текст поста без подписи канала в конце. */
function withoutChannelSignature(text: string): string {
  return text.replace(/\n*@pravonarul\s*$/i, '').trim();
}

export interface RoadChannelResult extends ParseResult {
  /** Посты-ограничения со снимком: кандидаты на поиск основания (что уже проверено — решает road-basis). */
  photoCandidates: Array<{ external_id: string; photo_url: string }>;
  /** Открытия маршрутов, отсеянные приёмом (#4566), — в ответ прогона. */
  unrecognisedOpenings: UnrecognisedRouteOpening[];
}

/** Разбор страницы канала и запись ограничений в ленту. */
export async function ingestRoadChannelHtml(html: string, channel: string = ROAD_CHANNEL): Promise<RoadChannelResult> {
  const posts = parseChannelPosts(html, channel);
  const result: RoadChannelResult = { events: [], inserted: 0, skipped: 0, errors: [], rawItems: posts.length, photoCandidates: [], unrecognisedOpenings: [] };
  for (const post of posts) {
    // Ограничение проезда — своей веткой; пост, который ею не взят, ещё может
    // быть открытием маршрута парка (#4266).
    const event = classifyRoadChannelPost(post) ?? classifyRoadChannelOpening(post);
    // Открытие, которое приём не взял, называется в ответе прогона (#4566) —
    // и когда пост записан ограничением проезда: оговорка «сроки открытия и
    // закрытия» рядом с незнакомыми словами читается закрытием дороги.
    const gap = unrecognisedOpeningOf(
      { ...post, text: withoutChannelSignature(post.text), struck: keepsScheduleTerms(post) }, event ? [event] : []);
    if (gap) result.unrecognisedOpenings.push(gap);
    if (!event) continue;
    result.events.push(event);
    try {
      const status = await saveEvent(event);
      if (status === 'inserted') result.inserted++;
      else result.skipped++;
      // Основание на снимке ищется только у ограничения проезда: у открытия
      // маршрута приказа на фото нет, и id у него свой.
      if (post.photos[0] && event.alert_type === 'road_closure') result.photoCandidates.push({ external_id: post.id, photo_url: post.photos[0] });
    } catch (e) {
      result.errors.push((e as Error).message);
    }
  }
  return result;
}
