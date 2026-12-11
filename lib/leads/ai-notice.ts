/**
 * Слова и правила уведомлений о заявке (разбор 11.12: на одну заявку с
 * /contact пришли три сообщения, «50/100» и «29/100» под одним словом «скор»
 * и случайный тур «Зеленовские озерки»).
 *
 * Два балла — две разные вещи, и подписаны они по-разному:
 *  - заполненность формы (lib/leads/scoring → computeQuickScore): имя,
 *    телефон, длина комментария; считается при записи заявки;
 *  - AI-оценка (lead-processor → computeScore): вердикт модели о том, купит
 *    ли человек, после разбора заявки.
 *
 * Чистый модуль: без базы и сети.
 */

/** Подпись балла computeQuickScore. */
export const FORM_SCORE_LABEL = 'Заполненность формы';
/** Подпись балла AI-разбора (computeScore). */
export const AI_SCORE_LABEL = 'AI-оценка';
/** Честные слова, когда совпадений с запросом нет, — вместо первого тура каталога. */
export const NO_TOUR_MATCHED = 'Тур не подобран';

/** То, что разбор знает о заявке: ровно поля, которые идут в уведомление. */
export interface AiNoticeInput {
  intent: {
    activity_types: string[];
    interests?: string[];
    group_size: number | null;
    budget_rub: number | null;
    desired_dates: string | null;
  };
  primary_tour: unknown | null;
}

/**
 * Нашёл ли AI в заявке что-то конкретное: активность, интерес, даты, бюджет,
 * группу больше одного или подобранный тур. Нет ничего — отдельное сообщение
 * об итоге разбора не шлётся: карточка заявки уже ушла, оценка — в кабинете.
 */
export function aiFoundSubstance(p: AiNoticeInput): boolean {
  const i = p.intent;
  return i.activity_types.length > 0
    || (i.interests?.length ?? 0) > 0
    || Boolean(i.desired_dates && i.desired_dates.trim())
    || (typeof i.budget_rub === 'number' && i.budget_rub > 0)
    || (i.group_size ?? 0) > 1
    || p.primary_tour != null;
}
