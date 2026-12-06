/**
 * Дата заявки в адресе страницы тура: `?date=ГГГГ-ММ-ДД`.
 *
 * Выбор даты пишется в адрес (`history.replaceState`, без перезагрузки и без
 * новой записи в истории), а при загрузке читается обратно: обновление
 * страницы и ссылка «поделиться» не теряют выбранный день. В адрес идёт только
 * дата — ни числа людей, ни имени, ни телефона.
 *
 * Чужое и мусорное значение не принимается: неверная календарная дата, день,
 * который уже прошёл, день вне сезона тура (если у тура записано окно сезона).
 * Доступность дня адрес не подтверждает и не отменяет: это заявка, места
 * подтверждает оператор.
 */
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Сегодня по Камчатке (UTC+12), `ГГГГ-ММ-ДД`. */
export function kamchatkaTodayIso(now: number = Date.now()): string {
  return new Date(now + 12 * 3_600_000).toISOString().slice(0, 10);
}

/** Настоящая календарная дата: 2026-02-30 не проходит. */
export function isRealIsoDate(v: string): boolean {
  const m = ISO.exec(v);
  if (!m) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export interface DateRange { from: string; to: string }

/** Принимается ли дата из адреса: настоящая, не прошедшая, внутри сезона тура (если он записан). */
export function acceptableRequestDate(v: string | null | undefined, opts: { today?: string; season?: DateRange | null } = {}): v is string {
  if (!v || !isRealIsoDate(v)) return false;
  const today = opts.today ?? kamchatkaTodayIso();
  if (v < today) return false;
  const s = opts.season;
  if (s && ((s.from && v < s.from) || (s.to && v > s.to))) return false;
  return true;
}

/**
 * Новый адрес с `?date=` (или без него, если даты нет). Остальные параметры
 * сохраняются как были; якорь `#booking` снимается: после ручного выбора
 * обновление страницы не должно уводить к форме.
 */
export function urlWithDate(href: string, date: string): string {
  const u = new URL(href, 'https://x.invalid');
  if (date) u.searchParams.set('date', date); else u.searchParams.delete('date');
  const hash = u.hash === '#booking' ? '' : u.hash;
  return `${u.pathname}${u.search}${hash}`;
}
