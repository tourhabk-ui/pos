/**
 * Что видит и что проверяет одобрение тура (#3959, шаг 2 плана #3957, первый
 * PR; решения в #3957).
 *
 * До этой правки одобрение не смотрело полноту: тур без фото, без
 * длительности и без календаря выходил на сайт, а тур без календаря и без
 * сезона уходил агентам как «все даты свободны» (правило 08.10).
 *
 * Здесь три вещи — без базы, чтобы их читали и экран очереди, и решение:
 *  - пробелы: всё, чего не хватает по ОДНОМУ правилу готовности
 *    (`missingFields`, lib/tours/readiness), плюс «нет ни календаря, ни
 *    сезона». Показываются все, у правки и у нового тура;
 *  - запреты: одобрить ПУБЛИКАЦИЮ нельзя только по двум причинам —
 *      · у тура нет будущих дат в календаре и не записаны начало и конец
 *        сезона (решение в #3957: «новый тур без календаря при первой
 *        публикации требует дат сезона; отметки «круглый год» нет»);
 *      · профиль владельца не одобрен (решение в #3957: «запрет только на
 *        новое одобрение публикации; витрина и живые туры не меняются»);
 *    правку тура, который уже на сайте, ни одна из причин не запирает: старые
 *    туры живут по правилу 08.10 и автоматом не правятся;
 *  - статус профиля словами — в карточке очереди.
 *
 * Календарь — общее правило `keepsScheduleSql` (lib/tours/schedule): тур «в
 * любой день сезона» календаря не ведёт и сезон ему нужен по определению.
 */
import { blockerLabel, missingFields, type ReadinessRow } from '@/lib/tours/readiness';
import type { ModeratedTourColumn } from '@/lib/tours/moderation';
import { seasonDates } from '@/lib/tours/season';

export interface TourGap {
  code: string;
  label: string;
}

export interface TourModerationGate {
  /** Всё, чего не хватает туру, каким он станет после одобрения. */
  gaps: TourGap[];
  /** Почему одобрить нельзя. Пусто — можно. Бывает только у публикации. */
  blockers: TourGap[];
  /** Статус профиля владельца, как записан (`partners.profile_status`). */
  profileStatus: string | null;
}

export interface TourGateInput {
  tourId: string;
  kind: 'publish' | 'edit';
  /** Содержание, каким оно станет после одобрения (`effectiveContent`). */
  content: Partial<Record<ModeratedTourColumn, unknown>>;
  /** Есть ли будущие даты в календаре — `keepsScheduleSql`. */
  hasSchedule: boolean;
  profileStatus: string | null;
  /** В профиле владельца записан контакт для связи. */
  hasOperatorContact: boolean;
}

export const SEASON_GAP = 'season';
export const PROFILE_BLOCKER = 'profile';

export const SEASON_GAP_LABEL = 'Нет дат в календаре и не записан сезон: начало и конец';
export const SEASON_BLOCKER_LABEL =
  'Новый тур без дат в календаре публикуется только с датами сезона. Пусть владелец укажет начало и конец сезона или добавит даты в календарь.';

const PROFILE_WORDS: Record<string, string> = {
  none: 'не подан на проверку',
  pending: 'на проверке',
  approved: 'одобрен',
  rejected: 'отклонён',
};

/** Статус профиля словами; незнакомое значение показывается как записано. */
export function profileStatusWords(status: string | null): string {
  if (status === null || status.trim() === '') return 'не записан';
  return PROFILE_WORDS[status] ?? `записан как «${status}»`;
}

export function profileBlockerLabel(status: string | null): string {
  return `Профиль владельца ${profileStatusWords(status)}. Новый тур публикуется только после одобрения профиля.`;
}

/**
 * Записан ли сезон — тем же правилом, что у карточки, разметки и дат
 * (`seasonDates`, lib/tours/season): конец раньше начала, битая дата и номер
 * месяца без года — сезона нет. Своя проверка пропустила бы перепутанные
 * даты, и тур ушёл бы агентам с «все даты свободны» (Bugbot #4031).
 */
export function seasonRecorded(content: Partial<Record<ModeratedTourColumn, unknown>>): boolean {
  return seasonDates(content.season_start, content.season_end) !== null;
}

function text(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function count(v: unknown): number {
  return Array.isArray(v) ? v.filter((x) => typeof x === 'string' ? x.trim().length > 0 : x !== null && x !== undefined).length : 0;
}

/** Число из базы (numeric приходит строкой) или формы; иначе «не записано». */
function numberOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

const PICKUP_TYPES = new Set(['hotel_pickup', 'meeting_point', 'self_drive']);

/** Строка готовности из содержания тура — то, что судит `missingFields`. */
export function readinessOfContent(
  tourId: string,
  content: Partial<Record<ModeratedTourColumn, unknown>>,
  hasOperatorContact: boolean,
): ReadinessRow {
  const photos = count(content.photos);
  const pickup = typeof content.pickup_type === 'string' && PICKUP_TYPES.has(content.pickup_type)
    ? content.pickup_type as ReadinessRow['pickup_type']
    : null;
  return {
    id: Number(tourId),
    title: text(content.title),
    operator_id: null,
    operator_name: null,
    description_chars: text(content.description).length,
    // Главное фото без галереи — тоже снимок: так считает и кабинет оператора.
    photo_count: photos > 0 ? photos : (text(content.tour_image).trim() ? 1 : 0),
    base_price: numberOrNull(content.base_price),
    duration_hours: numberOrNull(content.duration_hours),
    pickup_type: pickup,
    pickup_details_chars: text(content.pickup_details).trim().length,
    has_meeting_point: text(content.meeting_point).trim().length > 0,
    has_cancellation_policy: text(content.cancellation_policy).trim().length > 0,
    has_coords: numberOrNull(content.latitude) !== null && numberOrNull(content.longitude) !== null,
    has_operator_contact: hasOperatorContact,
    included_count: count(content.included),
    // Шаги программы правило готовности не судит: честный ноль, а не число.
    program_steps: 0,
  };
}

/** Пробелы, запреты и статус профиля для карточки очереди и решения. */
export function tourModerationGate(input: TourGateInput): TourModerationGate {
  const gaps: TourGap[] = missingFields(readinessOfContent(input.tourId, input.content, input.hasOperatorContact))
    .map((code) => ({ code, label: blockerLabel(code) }));
  const noSeason = !input.hasSchedule && !seasonRecorded(input.content);
  if (noSeason) gaps.push({ code: SEASON_GAP, label: SEASON_GAP_LABEL });

  const blockers: TourGap[] = [];
  if (input.kind === 'publish') {
    if (noSeason) blockers.push({ code: SEASON_GAP, label: SEASON_BLOCKER_LABEL });
    if (input.profileStatus !== 'approved') blockers.push({ code: PROFILE_BLOCKER, label: profileBlockerLabel(input.profileStatus) });
  }
  return { gaps, blockers, profileStatus: input.profileStatus };
}
