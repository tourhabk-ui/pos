/**
 * Возврат людей без идентификатора (#4945, решение 01.01).
 *
 * Главный признак must-have — человек возвращается сам. Суточный хэш (152-ФЗ)
 * этого не видит: на следующий день он другой. Решение — вариант 1 из #4945:
 * браузер сам помнит на устройстве ДВЕ ДАТЫ — день первого и день прошлого
 * визита (камчатские сутки, без часов), — а на сервер с первым просмотром визита
 * уходят только два грубых ярлыка:
 *   - return_bucket: new | same_day | d1_7 | d8_30 | d30_plus | unknown;
 *   - cohort_week: ISO-неделя первого визита («2027-W01»).
 * Ни идентификатора, ни хэша, ни куки на сервер не уходит: связать два визита
 * в одного человека сервер не может, длинного профиля нет, как и прежде.
 *
 * Почему вариант 1, а не только Метрика: Метрика видит лишь согласившихся на
 * аналитику, а «не спрашивали» у Ведара — отказ (docs/LEGAL.md). Две даты на
 * устройстве персональными данными не являются; что именно хранится, сказано
 * в политике конфиденциальности (раздел 4).
 *
 * Возврат — нижняя оценка: очищенный браузер, приватный режим и другой телефон
 * выглядят новым человеком. Нет хранилища (запрещено, приватный режим) —
 * ярлык `unknown`, а не `new` (§4.0).
 */

export const RETURN_BUCKETS = ['new', 'same_day', 'd1_7', 'd8_30', 'd30_plus', 'unknown'] as const;
export type ReturnBucket = (typeof RETURN_BUCKETS)[number];


export const RETURN_BUCKET_LABEL: Record<ReturnBucket, string> = {
  new: 'впервые',
  same_day: 'снова в тот же день',
  d1_7: 'через 1–7 дней',
  d8_30: 'через 8–30 дней',
  d30_plus: 'позже 30 дней',
  unknown: 'не узнать: хранилище браузера закрыто',
};

/** Ключ хранилища устройства. Значение — только две даты, без идентификатора. */
export const RETURN_STORAGE_KEY = 'vedar_visit_days';

export const COHORT_WEEK_RE = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** Камчатские сутки (UTC+12) как YYYY-MM-DD. */
export function kamchatkaDay(now: Date): string {
  return new Date(now.getTime() + 12 * 3_600_000).toISOString().slice(0, 10);
}

/** ISO-неделя дня YYYY-MM-DD: «2027-W01». */
export function isoWeek(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // понедельник — 0
  const thursday = new Date(d.getTime() + (3 - dow) * DAY_MS);
  const year = thursday.getUTCFullYear();
  const week = 1 + Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / DAY_MS / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

interface StoredDays { first: string; last: string }

function parseStored(raw: string | null): StoredDays | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== 'object') return null;
    const { first, last } = v as Record<string, unknown>;
    if (typeof first !== 'string' || typeof last !== 'string' || !DAY_RE.test(first) || !DAY_RE.test(last)) return null;
    return first <= last ? { first, last } : null;
  } catch {
    return null;
  }
}

/** Ярлык по прошлому визиту и сегодняшнему дню. Чистая функция — её судит тест. */
export function returnBucketOf(prev: StoredDays | null, today: string): ReturnBucket {
  if (!prev) return 'new';
  const gap = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${prev.last}T00:00:00Z`)) / DAY_MS);
  if (!Number.isFinite(gap) || gap < 0) return 'new';
  if (gap === 0) return 'same_day';
  if (gap <= 7) return 'd1_7';
  if (gap <= 30) return 'd8_30';
  return 'd30_plus';
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * Прочитать даты устройства, обновить «прошлый визит» и вернуть ярлыки для
 * первого просмотра визита. Хранилище недоступно — `unknown` и без недели.
 */
export function markVisitDay(store: Store | null | undefined, now: Date = new Date()): { bucket: ReturnBucket; cohortWeek: string | null } {
  const today = kamchatkaDay(now);
  if (!store) return { bucket: 'unknown', cohortWeek: null };
  try {
    const prev = parseStored(store.getItem(RETURN_STORAGE_KEY));
    const bucket = returnBucketOf(prev, today);
    const first = prev && bucket !== 'new' ? prev.first : today;
    store.setItem(RETURN_STORAGE_KEY, JSON.stringify({ first, last: today }));
    return { bucket, cohortWeek: isoWeek(first) };
  } catch {
    return { bucket: 'unknown', cohortWeek: null };
  }
}
