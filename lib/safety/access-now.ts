/**
 * «Можно ли сейчас» — одной фразой из живой сводки (слово владельца 27.12:
 * «ну это же кринж со старыми датами», затем «1» — брать предупреждение из
 * живой сводки).
 *
 * До этого дня шесть статей и карточки Ключевского и Мутновского отвечали на
 * вопрос «открыто ли сейчас» словами «на 19 ноября 2026 года», вписанными в
 * текст руками. Рядом, в той же базе, пересчёт сводок (safety-ingest) каждые
 * пять минут писал настоящий ответ: «Вулкан Ключевской: не приближаться»,
 * «Закрыты природные парки: „Налычево“».
 *
 * Своего правила здесь нет: уровень места — `placeDayStatus`, «своё»
 * предупреждение — `placeOwnAlerts`, причина цвета — `placeDayNotice`, те же,
 * что у карточки места. Модуль только складывает фразу. Чистый: ни базы, ни
 * сети — его зовут и сервер (статьи, маршрут, тур), и карточка места в браузере.
 *
 * Исходы (§4.0):
 *  - blocked — в сводке прямой запрет: «не приближаться», закрытие парка или места;
 *  - warned  — есть предупреждения, прямого запрета нет;
 *  - calm    — сводка прочитана, о месте в ней ничего нет. Это не «можно идти»,
 *    и фраза так и говорит;
 *  - unknown — сводка не прочиталась или пересчёт встал: «не знаем».
 */
import { placeDayStatus, type PlaceDayInput } from '@/lib/safety/place-day-status';
import { placeOwnAlerts } from '@/lib/places/place-own-alerts';
import { placeDayNotice } from '@/lib/places/place-status-view';
import { decodeAlertText } from '@/lib/safety/alert-text';

export type AccessNowKind = 'blocked' | 'warned' | 'calm' | 'unknown';

export interface AccessNowInput extends PlaceDayInput {
  name: string;
  activeAlerts: readonly string[] | null;
  /** Запись человека о закрытии (`alert_message`). */
  note?: string | null;
  linkedVolcanoes?: string | null;
}

export interface AccessNow {
  kind: AccessNowKind;
  /** Фраза простым текстом, без разметки. */
  text: string;
  /** То же без краевых предупреждений: когда статья говорит о соседнем месте попутно. */
  own: string;
  /** Время пересчёта сводки (ISO); null — сводки нет или она устарела. */
  at: string | null;
}

/** Слово, которое в статье становится ссылкой на /svodka. */
export const SVODKA_WORDS = 'сводке Ведара';
const MAX_OWN = 3;
const MAX_ALERT = 160;

/** «28 декабря 2026, 10:00 по Камчатке». */
export function accessStamp(iso: string): string {
  const d = new Date(iso);
  const day = d.toLocaleDateString('ru-RU', { timeZone: 'Asia/Kamchatka', day: 'numeric', month: 'long', year: 'numeric' }).replace(/\s*г\.$/, '');
  const time = d.toLocaleTimeString('ru-RU', { timeZone: 'Asia/Kamchatka', hour: '2-digit', minute: '2-digit' });
  return `${day}, ${time} по Камчатке`;
}

/**
 * Чужой текст без всего, из чего статья делает разметку: знаков ссылок, выделения и
 * меток, и адресов целиком — голый http(s) парсер статей сам превращает в ссылку.
 * Адреса убираются после знаков: иначе «ht*tps://…» собрался бы в адрес. Уходит только
 * сам адрес: слитые с ним русские слова («не приближаться:https://…») остаются.
 */
export const plain = (raw: string): string =>
  raw.replace(/[[\]{}*_`<>\\]/g, '').replace(/[a-z][a-z0-9+.-]*:\/\/[^\sа-яё«»„“,;]*/gi, '').replace(/\s+/g, ' ').trim();

/** Строка источника в кавычках; внутренние «ёлочки» становятся „лапками“. */
function quoted(raw: string): string {
  let t = plain(decodeAlertText(raw)).replace(/[.;:,\s]+$/, '');
  t = t.replace(/^Кроме того,\s*/i, '');
  if (t.length > MAX_ALERT) t = `${t.slice(0, t.lastIndexOf(' ', MAX_ALERT) > 80 ? t.lastIndexOf(' ', MAX_ALERT) : MAX_ALERT).replace(/[\s,.;:—-]+$/, '')}…`;
  t = t.charAt(0).toUpperCase() + t.slice(1);
  return `«${t.replace(/«/g, '„').replace(/»/g, '“')}»`;
}

/** Причины цвета, которых нет среди строк предупреждений: их фраза называет словами карточки. */
const REASONS_TO_NAME: ReadonlySet<string> = new Set(['volcano_kvert', 'volcano_kfegs', 'park_unknown', 'regional_ban']);

const PARK_RE = /(^|[^а-яё])парк/i;
const KEEP_AWAY_RE = /не\s+приближа/i;
const CLOSED_RE = /закрыт|запрещ/i;
const URGENT_RE = /^экстренное предупреждение/i;

/** 0 — «не приближаться», 1 — закрытие, 2 — остальное. */
const rank = (a: string): number => (KEEP_AWAY_RE.test(a) ? 0 : CLOSED_RE.test(a) ? 1 : 2);

function pluralWarnings(n: number): string {
  const a = n % 100; const b = n % 10;
  if (a > 10 && a < 20) return 'предупреждений';
  return b === 1 ? 'предупреждение' : b >= 2 && b <= 4 ? 'предупреждения' : 'предупреждений';
}

/** Сводка не прочиталась: «не знаем», а не «предупреждений нет». */
const UNREAD_TEXT = `Свежую сводку сейчас прочитать не удалось, поэтому есть ли запреты и предупреждения, мы не знаем. Перед выездом проверьте обстановку в ${SVODKA_WORDS}.`;
export const ACCESS_UNREAD: AccessNow = { kind: 'unknown', text: UNREAD_TEXT, own: UNREAD_TEXT, at: null };

export function accessNow(input: AccessNowInput, nowMs: number = Date.now()): AccessNow {
  const colour = placeDayStatus({ ...input, isOpen: null }, nowMs);
  const closedByHand = input.isOpen === false;
  const note = plain(decodeAlertText(input.note ?? '')) ? quoted(input.note as string) : null;
  const name = plain(input.name);
  const closedLine = closedByHand ? `Место «${name}» отмечено закрытым${note ? `: ${note}` : ''}.` : null;

  if (colour.level === 'unknown') {
    if (closedLine) {
      const text = `${closedLine} Обстановку на сегодня проверьте в ${SVODKA_WORDS}.`;
      return { kind: 'blocked', text, own: text, at: null };
    }
    if (colour.stale && input.updatedAt) {
      const text = `Обстановка не пересчитывалась с ${accessStamp(input.updatedAt)}, поэтому что действует сейчас, мы не знаем. Перед выездом проверьте её в ${SVODKA_WORDS}.`;
      return { kind: 'unknown', text, own: text, at: null };
    }
    return ACCESS_UNREAD;
  }

  const at = input.updatedAt as string;
  const all = [...new Set((input.activeAlerts ?? []).map((a) => plain(decodeAlertText(a ?? ''))).filter(Boolean))];
  const named = new Set(placeOwnAlerts(all, input.name, input.linkedVolcanoes));
  // Строку о парке пересчёт вешает только на места этого парка (PARK_SCOPED_SQL),
  // поэтому она своя, хотя названия места в ней нет («Южно-Камчатский» у Горелого).
  const own = all.filter((a) => named.has(a) || PARK_RE.test(a)).sort((a, b) => rank(a) - rank(b));
  const regional = all.filter((a) => !own.includes(a));
  const blocked = closedByHand || own.some((a) => rank(a) < 2);

  const parts: string[] = closedLine ? [closedLine] : [];
  const reasonLines = own.length === 0 && (REASONS_TO_NAME.has(colour.reason ?? ''))
    ? placeDayNotice(colour, { ownAlerts: [], activeAlerts: [] })?.lines ?? []
    : [];
  if (own.length > 0) {
    parts.push(`В ${SVODKA_WORDS} на ${accessStamp(at)}: ${own.slice(0, MAX_OWN).map(quoted).join(', ')}.`);
  } else if (closedByHand) {
    // Место закрыто человеком: «запретов нет» рядом с этим было бы противоречием.
    parts.push(`Других запретов для него в ${SVODKA_WORDS} на ${accessStamp(at)} нет.`, ...reasonLines);
  } else {
    parts.push(`В ${SVODKA_WORDS} на ${accessStamp(at)} отдельных запретов для места «${name}» нет.`);
    parts.push(...reasonLines);
  }
  // Оговорка идёт и в короткую форму: без неё «запретов нет» читается как «можно идти».
  const caveat = own.length === 0 && !closedByHand
    ? ['Это не проверка дороги и тропы: открыт ли маршрут, уточните у дирекции парка.'] : [];
  const ownPart = [...parts, ...caveat].join(' ');
  if (regional.length > 0) {
    const urgent = regional.find((a) => URGENT_RE.test(a));
    parts.push(`По краю — ${own.length > 0 ? 'ещё ' : ''}${regional.length} ${pluralWarnings(regional.length)}${urgent ? `, среди них ${quoted(urgent)}` : ''}.`);
  }
  parts.push(...caveat);
  const kind: AccessNowKind = blocked ? 'blocked' : own.length > 0 || regional.length > 0 || colour.level !== 'green' ? 'warned' : 'calm';
  return { kind, text: parts.join(' '), own: ownPart, at };
}

/**
 * Метки статей: `{{access_now:<slug места>}}` — фраза, `{{access_answer:…}}` — с «Сейчас нет.»
 * впереди при запрете, `{{access_own:…}}` — без краевых предупреждений (место названо попутно).
 */
const MARK_RE = /\{\{access_(now|answer|own):([a-z0-9-]+)\}\}/g;

export const ACCESS_ANSWER_NO = 'Сейчас нет.';
/** Начала краевых фраз о запретах (lib/safety/region-now): по ним статья ставит цветной блок. */
export const PARKS_CLOSED_START = 'Сейчас закрыты маршруты в парках';
export const BANS_START = 'Сейчас нельзя подходить к вулканам';

/** Slug-и мест, о которых спрашивает текст. */
export function accessMarkSlugs(text: string): string[] {
  return [...new Set([...text.matchAll(MARK_RE)].map((m) => m[2]))];
}

/** Последний заслон вставки: фраза без чужой разметки, единственная ссылка — на сводку. */
export const linkSvodka = (text: string): string => plain(text).replace(SVODKA_WORDS, `[${SVODKA_WORDS}](/svodka)`);

/** Подставить фразы в markdown статьи; о месте ничего не прочитано — «не знаем», а не пустота. */
export function fillAccessMarks(text: string, bySlug: ReadonlyMap<string, AccessNow>): string {
  return text.replace(MARK_RE, (_all, mode: string, slug: string) => {
    const a = bySlug.get(slug) ?? ACCESS_UNREAD;
    const body = linkSvodka(mode === 'own' ? a.own : a.text);
    return mode === 'answer' && a.kind === 'blocked' ? `**${ACCESS_ANSWER_NO}** ${body}` : body;
  });
}
