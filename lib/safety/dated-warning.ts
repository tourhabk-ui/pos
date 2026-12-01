/**
 * lib/safety/dated-warning.ts
 *
 * Предупреждение, которое само называет свой день, живёт до конца этого дня.
 *
 * ── Что случилось ──────────────────────────────────────────────────────────
 *
 * 03.10 владелец: «на Камчатке выглянуло солнце, но запрет не снят». На ленте
 * верхним стояло «Экстренное предупреждение на 3 октября 2026 г. (сильный
 * дождь)», классификатор отнёс его к паводку (в тексте был подъём уровня
 * воды), а паводку положено 120 часов. То есть предупреждение, которое МЧС
 * выпустило НА ОДИН ДЕНЬ, мы держали бы пять суток, до 7–8 октября.
 *
 * Срок считался от даты публикации поста, а дату из заголовка не читал никто.
 * Читала её только ветка закрытия парков («до 1 октября», park-closure.ts).
 *
 * ── Чего здесь нет намеренно ───────────────────────────────────────────────
 *
 * Наш прогноз погоды предупреждение НЕ снимает. Солнце в 16 часов не значит,
 * что ливня не будет вечером, а прогноз wttr.in/open-meteo по точке слабее
 * предупреждения Гидрометцентра по краю. Снимает автор — МЧС — и он назвал
 * срок сам: этот день. Подъём воды на реках после дождя МЧС публикует
 * отдельными постами без даты, и у них остаётся свой паводковый срок.
 *
 * Дата не найдена, уже прошла или дальше недели — `null`: «не знаю», и срок
 * остаётся прежним (§4.0). Ошибиться в сторону «дольше» безопаснее.
 */

const MONTHS: Record<string, number> = {
  января: 0, февраля: 1, марта: 2, апреля: 3, мая: 4, июня: 5,
  июля: 6, августа: 7, сентября: 8, октября: 9, ноября: 10, декабря: 11,
};

const PART = '(?:(?:ночь|день|утро|вечер|сутки)\\s+)?';
const MONTH = '(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)';

/**
 * «на 3 октября», «на ночь 3 октября», «на 3-4 октября», «на ночь 3 и день
 * 4 октября». Берётся ПОСЛЕДНИЙ названный день.
 */
const DATED_RE = new RegExp(
  `(?:^|[^а-яё])на\\s+${PART}(\\d{1,2})(?:\\s*(?:[-–—]|и)\\s*${PART}(\\d{1,2}))?\\s+${MONTH}(?:\\s+(\\d{4}))?`,
);

/**
 * Конец названного дня по Камчатке (12:00 UTC того же числа) без проверок
 * срока. Год — из заголовка, если он назван («на 5 декабря 2025 г.»), иначе
 * год публикации с переходом через Новый год. До 20.11 год из заголовка не
 * читался: прошлогоднее «на 5 декабря 2025 г.», перепубликованное лентой МЧС
 * 19.11.2026, считалось предупреждением на 5 декабря 2026-го.
 */
function namedDayEnd(title: string, publishedAt: Date): number | null {
  if (Number.isNaN(publishedAt.getTime())) return null;
  const m = title.toLowerCase().match(DATED_RE);
  if (!m) return null;
  return dayEndUtc(Number(m[2] ?? m[1]), m[3], m[4], publishedAt);
}

/** Конец дня «N месяца [год]» по Камчатке, 12:00 UTC; год — названный или год публикации с переходом через Новый год. */
function dayEndUtc(day: number, monthWord: string, yearWord: string | undefined, publishedAt: Date): number | null {
  const month = MONTHS[monthWord];
  if (day < 1 || day > 31 || month === undefined) return null;
  if (yearWord) return Date.UTC(Number(yearWord), month, day, 12, 0, 0);
  const year = publishedAt.getUTCFullYear();
  const end = Date.UTC(year, month, day, 12, 0, 0);
  // «На 1 января», опубликовано 31 декабря — следующий год.
  return end < publishedAt.getTime() - 30 * 86_400_000 ? Date.UTC(year + 1, month, day, 12, 0, 0) : end;
}

/**
 * Предупреждение назвало свой день, и этот день кончился до публикации поста:
 * лента перепубликовала старое (случай 19.11: «на 5 декабря 2025 г.» пришло
 * как новое и ушло уведомлением «угроза цунами»). Такой пост — не действующее
 * предупреждение. Дня в заголовке нет — `false`: судить не о чем.
 */
export function namedDayEnded(title: string, publishedAt: Date): boolean {
  const end = namedDayEnd(title, publishedAt);
  return end !== null && end <= publishedAt.getTime();
}

/** Названная дата дальше недели — скорее не про срок предупреждения. */
export const DATED_WARNING_MAX_HOURS = 7 * 24;

/**
 * Конец названного дня по Камчатке (UTC+12, без летнего времени) — 12:00 UTC
 * того же числа. `null` — даты нет, она до публикации или дальше недели.
 */
export function datedWarningEnd(title: string, publishedAt: Date): Date | null {
  const end = namedDayEnd(title, publishedAt);
  if (end === null) return null;
  const hours = (end - publishedAt.getTime()) / 3_600_000;
  if (hours <= 0 || hours > DATED_WARNING_MAX_HOURS) return null;
  return new Date(end);
}

/** То же в часах от публикации (для `expires_hours` классификатора). */
export function datedWarningHours(title: string, publishedAt: Date): number | null {
  const end = datedWarningEnd(title, publishedAt);
  if (!end) return null;
  return Math.ceil((end.getTime() - publishedAt.getTime()) / 3_600_000);
}

/**
 * Срок, названный в тексте словами «до вечера 1 декабря», «до середины дня
 * 2 декабря», «по 2 декабря» (01.12).
 *
 * ── Что случилось ──────────────────────────────────────────────────────────
 *
 * Штормовое МЧС 29.11 (16:17 по Камчатке) «в акваториях Берингова моря и
 * Тихого океана … опасное волнение и штормовой ветер» само назвало срок:
 * «явление сохранится до вечера 1 декабря», у западных Алеут — «до середины
 * дня 2 декабря». Правило «на 3 октября» (`DATED_RE`) читает только заголовок
 * и только «на …»; срок «до …» стоял в четвёртом абзаце, и предупреждение
 * жило свои 24 часа по умолчанию — ушло из ленты 30.11, за двое суток до
 * конца шторма.
 *
 * ── Правило ────────────────────────────────────────────────────────────────
 *
 * Весь текст поста: «до утра / ночи / вечера / середины дня / конца дня /
 * конца суток / первой или второй половины дня N месяца» и «по N месяца».
 * Срок — конец названного дня по Камчатке, часы не угадываются. Дат несколько
 * — берётся самая поздняя из тех, что после публикации и не дальше недели.
 * Это ТОЛЬКО продление: вызывающий берёт больший из сроков, и найденная дата
 * никогда не делает срок короче. Фразы о дорогах («закрыто с 30 ноября по 4
 * декабря» — срок ремонта, а не явления) классификатор из поиска убирает.
 *
 * Голое «до N месяца» сюда не входит — его не просили (решение 01.12);
 * «с 30 ноября по 2 декабря» ловится словом «по».
 */
const UNTIL_PART = '(?:утра|ночи|вечера|середины\\s+дня|конца\\s+(?:дня|суток)|(?:первой|второй)\\s+половины\\s+(?:дня|ночи|суток))';
const UNTIL_RE = new RegExp(
  `(?:^|[^а-яё])(?:до\\s+${UNTIL_PART}|по)\\s+(\\d{1,2})\\s+${MONTH}(?:\\s+(\\d{4}))?`,
  'g',
);

/**
 * Самый поздний срок «до … N месяца» / «по N месяца» после публикации и не
 * дальше недели: конец дня и сама фраза («до середины дня 2 декабря») — её
 * классификатор дописывает в описание события, чтобы проход сроков видел тот
 * же срок. Нет — null.
 */
export function untilWarningMatch(text: string, publishedAt: Date): { end: Date; phrase: string } | null {
  if (Number.isNaN(publishedAt.getTime())) return null;
  const published = publishedAt.getTime();
  let latest: { end: number; phrase: string } | null = null;
  for (const m of text.toLowerCase().matchAll(UNTIL_RE)) {
    const end = dayEndUtc(Number(m[1]), m[2], m[3], publishedAt);
    if (end === null) continue;
    const hours = (end - published) / 3_600_000;
    // Дата в прошлом не продлевает; дальше недели — скорее не про срок явления.
    if (hours <= 0 || hours > DATED_WARNING_MAX_HOURS) continue;
    if (latest === null || end > latest.end) latest = { end, phrase: m[0].replace(/^[^а-яё]/, '').replace(/\s+/g, ' ').trim() };
  }
  return latest === null ? null : { end: new Date(latest.end), phrase: latest.phrase };
}

/** Конец самого позднего дня «до … N месяца» / «по N месяца»; нет — null. */
export function untilWarningEnd(text: string, publishedAt: Date): Date | null {
  return untilWarningMatch(text, publishedAt)?.end ?? null;
}

/** То же в часах от публикации (для `expires_hours` классификатора). */
export function untilWarningHours(text: string, publishedAt: Date): number | null {
  const end = untilWarningEnd(text, publishedAt);
  return end ? Math.ceil((end.getTime() - publishedAt.getTime()) / 3_600_000) : null;
}

/** Категории, к которым правило применяется: погодное окно МЧС. */
export const DATED_WARNING_TYPES = ['weather', 'flood'] as const;
