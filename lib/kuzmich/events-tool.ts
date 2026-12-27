/**
 * Кузьмич и внешние агенты: «что за события на выходных» — по тем же открытым
 * данным sport41.ru, что страница /events (lib/calendar/sport41, снимок до часа).
 *
 * До 24.12 страница событий на сайте была, а Кузьмич о ней не знал и отвечал
 * «данных нет». Источник один и только спортивный: концертов, выставок и ярмарок
 * в нём нет, и ответ это говорит. «Не прочиталось», «на эти дни источник ещё не
 * публикует» и «в списке нет» — три разных ответа (§4.0).
 */
import {
  isOver, loadSportEvents, SPORT41_SITE_URL, type SportEvent, type SportEventFee, type SportEventsRead,
} from '@/lib/calendar/sport41';
import { kamchatkaStamp } from '@/lib/flights/pkc-board';
import { kamchatkaTodayIso } from '@/lib/booking/date-param';
import { SHORT_STEMS, searchTerms } from '@/lib/search/query-words';

export const EVENTS_PAGE_URL = 'https://vedarai.ru/events';
/** Сколько событий идёт в ответ; остальные — числом и ссылкой. */
export const EVENTS_SHOWN = 25;

export interface EventsArgs {
  date_from?: string;
  date_to?: string;
  query?: string;
  free?: string;
}

const FEE_WORDS: Record<SportEventFee, string> = { free: 'бесплатно', paid: 'платно', mixed: 'есть платное и бесплатное' };
const SCOPE_NOTE = 'В списке только спортивные события из открытых данных sport41.ru: концертов, выставок и ярмарок в нём нет, данных о них у Ведара нет.';
const ORGANIZER_NOTE = 'Время и место могут поменяться: уточнить у организатора, контакты — по ссылке события. «Бесплатно» — про участие: прокат и подъёмник могут стоить отдельно. Ведар на события не записывает.';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** День ГГГГ-ММ-ДД, который есть в календаре; иначе null. */
function readDay(raw: string): string | null {
  const s = raw.trim();
  if (!ISO_DAY.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
}

const dayWords = (iso: string): string =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const isFreeOnly = (raw: string | undefined): boolean => /^(true|1|да|yes|free|бесплатно)$/i.test(raw?.trim() ?? '');

/** Слово запроса — с начала слова в виде спорта, названии или площадке: «лыжи» находит «Лыжные гонки». */
function matchesQuery(e: SportEvent, stems: string[]): boolean {
  const words = `${e.title} ${e.sport} ${e.venue ?? ''} ${e.venueNote ?? ''}`.toLowerCase().replace(/ё/g, 'е').split(/[^a-zа-я0-9]+/);
  return stems.some((s) => words.some((w) => w.startsWith(s)));
}

/** «лыжи» короче пяти букв и stemRu его не режет: корень берётся, если он записан в SHORT_STEMS. */
const stemsOf = (query: string): string[] =>
  searchTerms(query.replace(/-/g, ' ')).map((t) => {
    const s = t.toLowerCase().replace(/ё/g, 'е');
    const root = s.slice(0, 3);
    return s.length <= 4 && SHORT_STEMS[root] === 'prefix' ? root : s;
  });

function eventLine(e: SportEvent): string {
  const time = e.end && e.end > e.start ? `${e.start}–${e.end}` : `с ${e.start}`;
  const venue = [e.venue, e.venueNote].flatMap((v) => (v ? [v.replace(/\s+/g, ' ').slice(0, 200)] : [])).join(', ') || 'место источник не назвал';
  return [
    `• ${time} — ${e.title} (${e.sport.slice(0, 100)})`,
    venue,
    e.fee ? FEE_WORDS[e.fee] : 'условия участия источник не назвал',
    ...(e.forSvoFamilies ? ['метка источника: детям из семей СВО'] : []),
    e.url,
  ].join('; ');
}

function byDays(events: SportEvent[]): string[] {
  const out: string[] = [];
  let day = '';
  for (const e of events) {
    if (e.date !== day) { day = e.date; out.push(`${dayWords(day)}:`); }
    out.push(eventLine(e));
  }
  return out;
}

export function eventsText(read: SportEventsRead, args: EventsArgs, now: Date): string {
  const today = kamchatkaTodayIso(now.getTime());
  const bad = [args.date_from, args.date_to].filter((v): v is string => Boolean(v?.trim()) && readDay(v as string) === null);
  if (bad.length > 0) {
    return `Дату «${bad[0].slice(0, 40)}» не разобрал: нужен день вида ГГГГ-ММ-ДД. Сегодня на Камчатке ${today}. Повтори вызов с датой в этом виде.`;
  }
  if (read.kind === 'failed') {
    return [
      `Список спортивных событий не прочитался: ${read.reason}. Это не значит, что событий нет.`,
      `Проверить можно у источника: ${SPORT41_SITE_URL}`,
    ].join('\n');
  }

  const asked = args.date_from?.trim() ? readDay(args.date_from) : null;
  // Назван только конец — с сегодня; только начало — этот один день.
  const from = asked ?? today;
  const to = args.date_to?.trim() ? readDay(args.date_to) : asked;
  if (to && to < from) return `Конец периода (${to}) раньше начала (${from}). Сегодня на Камчатке ${today}. Повтори вызов с верными датами.`;
  if (to && to < today) return `Эти дни уже прошли: сегодня на Камчатке ${today}. Прошедших событий Ведар не показывает.`;

  const stamp = kamchatkaStamp(read.fetchedAt).label;
  const head = `Спортивные события Камчатки по открытым данным sport41.ru (${EVENTS_PAGE_URL}). Время камчатское, сегодня ${today}. ${
    read.stale ? `Источник сейчас не отвечает, список прочитан ${stamp} и мог устареть.` : `Прочитано ${stamp}.`}`;
  const period = to === null ? `с ${dayWords(from)}` : from === to ? `на ${dayWords(from)}` : `с ${dayWords(from)} по ${dayWords(to)}`;
  // Без последнего дня период открыт и всегда уходит за край списка источника.
  const beyond = read.until && (to === null || to > read.until)
    ? [`Список источника — по ${dayWords(read.until)}: о более поздних днях данных пока нет.`] : [];
  const tail = [...beyond, SCOPE_NOTE];

  const inPeriod = read.events.filter((e) => !isOver(e, now) && e.date >= from && (to === null || e.date <= to));
  if (inPeriod.length === 0) {
    // Дни позже списка источника — «не знаем», а не «событий нет» (ревью #4562).
    const until = read.until;
    if (until && from > until) {
      return [head, `Расписания ${period} у источника ещё нет: список — по ${dayWords(until)}. Есть ли события в эти дни, пока неизвестно.`, SCOPE_NOTE].join('\n');
    }
    const known = until && (to === null || to > until) ? `с ${dayWords(from)} по ${dayWords(until)}` : period;
    return [head, `В этом списке ${known} событий нет.`, ...tail].join('\n');
  }

  const affordable = isFreeOnly(args.free) ? inPeriod.filter((e) => e.fee === 'free') : inPeriod;
  // Частично платные бесплатными не называются — как на /events; о них сказано отдельно.
  const query = args.query?.trim();
  const wanted = (e: SportEvent): boolean => !query || matchesQuery(e, stemsOf(query));
  const mixed = isFreeOnly(args.free) ? inPeriod.filter((e) => e.fee === 'mixed' && wanted(e)).length : 0;
  const mixedNote = mixed > 0 ? [`Ещё событий, где участие частью платное: ${mixed} — их покажет вызов без free.`] : [];
  if (affordable.length === 0) {
    return [head, `Бесплатных событий в этом списке ${period} нет; всего событий на эти дни — ${inPeriod.length}, их покажет вызов без free и query.`, ...mixedNote, ...tail].join('\n');
  }

  const hits = affordable.filter(wanted);
  const chosen = hits.length > 0 ? hits : affordable;
  const shown = chosen.slice(0, EVENTS_SHOWN);
  return [
    head,
    ...(query && hits.length === 0 ? [`По словам «${query}» в списке ${period} ничего нет. Другие события на эти дни:`] : [`События ${period}:`]),
    ...byDays(shown),
    ...(chosen.length > shown.length ? [`Показано ${shown.length} из ${chosen.length}; все — ${EVENTS_PAGE_URL}`] : []),
    ...mixedNote,
    ORGANIZER_NOTE,
    ...tail,
  ].join('\n');
}

export async function eventsForKuzmich(args: EventsArgs): Promise<string> {
  const now = new Date();
  return eventsText(await loadSportEvents(now), args, now);
}
