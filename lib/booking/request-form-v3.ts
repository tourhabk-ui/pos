/**
 * Чистая часть формы заявки v3 (страница тура, #5012): дата «ДД.ММ.ГГГГ»,
 * число людей без потолка, подпись цены. Без сети и базы — её читают и форма,
 * и сторож. Числа мест и размера группы здесь нет.
 */

import { acceptableRequestDate, isRealIsoDate, kamchatkaTodayIso, type DateRange } from '@/lib/booking/date-param';
import { bookingTotal, normalizePriceUnit, type PriceUnit } from '@/lib/tours/booking-total';
import type { TourDurationSource } from '@/lib/bookings/duration';

export const NAME_EMPTY = 'Укажите имя — так оператор поймёт, к кому обращаться.';
export const NAME_SHORT = 'Укажите имя — не короче 2 символов.';
export const PHONE_BAD = 'Проверьте телефон: нужен номер, по которому оператор сможет ответить.';
export const CONSENT_REQUIRED = 'Отметьте согласие на обработку данных — без него заявку не отправить.';
export const DATE_FORMAT = 'Укажите дату в формате ДД.ММ.ГГГГ.';
export const DATE_PAST = 'Эта дата уже прошла — укажите будущую.';
export const DATE_SEASON = 'Эта дата вне сезона тура. Выберите другую или оставьте дату пустой: оператор предложит свою.';
export const DATE_REQUIRED = 'Укажите дату заезда.';
export const SEND_FAILED_TITLE = 'Заявку пока не отправили';
export const SEND_FAILED_BODY = 'Исправьте отмеченные поля. Введённое осталось на месте.';
export const OFFLINE_TITLE = 'Нет связи — заявка не отправлена';
export const OFFLINE_BODY = 'Данные остались на экране. Отправьте ещё раз, когда появится сеть.';
export const ONLINE_AGAIN = 'Связь появилась — можно отправить заявку.';
export const UNKNOWN_OUTCOME = 'Связь прервалась — не удалось проверить, дошла ли заявка. Данные остались на экране.';
export const VEDAR_DATE_CAPTION = 'Эту дату открыл Ведар, а не оператор: оператор эту дату не подтверждал.';
export const PRICE_UNKNOWN = 'Цену уточнит оператор';
export const PRICE_UNCHECKED = 'Цену на эту дату сверить не удалось. Ниже — цена со страницы, без скидки на дату.';
export const PAYMENT_DIRECT = 'Оплата — напрямую оператору, после того как он подтвердит детали, погоду и дату. Ведар оплату не принимает.';
export const PAYMENT_AFTER = 'Оплата — только после того, как оператор подтвердит детали, погоду и дату.';

const RU_DATE = /^(\d{2})\.(\d{2})\.(\d{4})$/;

/** «ДД.ММ.ГГГГ» → ISO или причина. Невозможный день (31.02) — не формат, а «такой даты нет». */
export function parseRuDate(raw: string): { ok: true; iso: string } | { ok: false; why: 'empty' | 'format' | 'impossible' } {
  const v = raw.trim();
  if (!v) return { ok: false, why: 'empty' };
  const m = RU_DATE.exec(v);
  if (!m) return { ok: false, why: 'format' };
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  if (!isRealIsoDate(iso)) return { ok: false, why: 'impossible' };
  return { ok: true, iso };
}

/** Слова об ошибке ручной даты. Пустое поле — не ошибка, если дата необязательна. */
export function manualDateProblem(
  raw: string,
  opts: { required: boolean; season?: DateRange | null; today?: string },
): string | null {
  const parsed = parseRuDate(raw);
  if (!parsed.ok) {
    if (parsed.why === 'empty') return opts.required ? DATE_REQUIRED : null;
    return parsed.why === 'format' ? DATE_FORMAT : 'Такой даты нет в календаре — проверьте день и месяц.';
  }
  const iso = parsed.iso;
  const acceptable: boolean = acceptableRequestDate(iso, { today: opts.today, season: opts.season });
  if (!acceptable) {
    // acceptableRequestDate — предикат v is string: в отрицательной ветке
    // parsed.iso сузился бы до never, поэтому сравниваем отдельную строку.
    const today = opts.today ?? kamchatkaTodayIso();
    if (iso < today) return DATE_PAST;
    return DATE_SEASON;
  }
  return null;
}

/** Целое людей от 1 до безопасного числа. Мусор и ноль — null. */
export function parsePeople(raw: string): number | null {
  const v = raw.trim();
  if (!/^\d+$/.test(v)) return null;
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 1) return null;
  return n;
}

export function formatRub(n: number): string {
  return `${new Intl.NumberFormat('ru-RU').format(Math.round(n))}\u00a0₽`;
}

export interface PriceCaption {
  formula: string;
  total: string;
  unit: PriceUnit;
}

/** Подпись итога по цене страницы. Цены нет — null, форма говорит «уточнит оператор». */
export function priceCaption(input: {
  basePrice: number;
  priceUnit?: string | null;
  participants: number;
  duration?: TourDurationSource;
  days?: number;
}): PriceCaption | null {
  if (!Number.isFinite(input.basePrice) || input.basePrice <= 0) return null;
  const people = Number.isSafeInteger(input.participants) && input.participants > 0 ? input.participants : 1;
  const unit = normalizePriceUnit(input.priceUnit);
  const days = unit === 'per_day_per_person' ? Math.max(1, input.days ?? 1) : 1;
  const total = bookingTotal({
    basePrice: input.basePrice,
    priceUnit: unit,
    participants: people,
    duration: unit === 'per_day_per_person' ? { multi_day_count: days, duration_hours: null } : input.duration,
  });
  const one = formatRub(input.basePrice);
  const formula = unit === 'per_tour'
    ? `${one} за весь тур`
    : unit === 'per_day_per_person'
      ? `${one} × ${people} чел. × ${days} дн.`
      : `${one} × ${people} чел.`;
  return { formula, total: formatRub(total), unit };
}

/** Подпись скидки с сервера. Про места — не показываем. */
export function safeDiscountLabel(label: string | null | undefined): string | null {
  if (!label) return null;
  if (/мест|остал|вместим|групп/i.test(label)) return null;
  return label;
}

/**
 * Строка «Не входит: …» под итогом (#5012, дополнение Эскиза 01.01).
 * Пункты — дословно из поля «не входит» карточки тура, через запятую.
 * Поля нет или оно пустое — null, строку не выводим.
 */
export function notIncludedLine(items: readonly unknown[] | null | undefined): string | null {
  if (!Array.isArray(items)) return null;
  const list = items
    .map((s) => (typeof s === 'string' ? s.trim() : ''))
    .filter((s) => s.length > 0);
  if (list.length === 0) return null;
  return 'Не входит: ' + list.join(', ');
}
