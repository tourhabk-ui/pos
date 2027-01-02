/**
 * Кабинет в чате (решение владельца 30.10: «продумай app для мессенджеров
 * лёгкий, лучше кнопки в чате»; объём — «всё сразу + Telegram»). Форма
 * payload кнопок кабинета, разбор и сборка. Без базы и сети: модуль читают
 * экраны, вебхуки MAX и Telegram и классификатор нажатий MAX.
 *
 *   cb:rp:<w|lw|m|lm>   — отчёт оператора за период (только чтение, без ПД)
 *   cb:td               — «Сегодня» оператора: новое за сутки и выезды сегодня/завтра (по дате)
 *   cb:m                — «Ещё»: туры, места, сводка, помощь, кабинет на сайте
 *   cb:i | cb:i:<стр>   — «Входящие», страница
 *   cb:o:<вид>:<id>     — карточка предмета «Входящих»
 *   cb:t | cb:t:<стр>   — «Задачи», страница
 *   cb:d:<uuid>         — задача выполнена
 *   cb:z:<uuid>         — задача на завтра, 10:00 по Камчатке
 *   cb:c | cb:l:<стр>   — «Клиенты», страница
 *   cb:c:<uuid>         — карточка клиента
 *   cb:f                — найти клиента: следующее сообщение — запрос
 *   cb:x                — не искать
 *   cb:k:<d|n|a>:<uuid> — звонок клиенту: дозвонился / не дозвонился / договорились
 *   cb:r:<h|t|w>:<uuid> — напомнить о клиенте: через час / завтра 10:00 / через 3 дня
 *   cb:n:<i|t|g>        — «Входящие» / «Задачи» / «Сводка» НОВЫМ сообщением:
 *                         кнопка под напоминанием и сводкой не стирает их правкой
 *   cb:g                — «Сводка»: когда приходит (1354)
 *   cb:g:<m|d|e|o>      — сводка утром / днём / вечером / не присылать
 *   cb:v                — «Машины и прайс» перевозчика: парк и строки прайса
 *                         с черновиками (#2862 этап C)
 *   cb:v:<a|z>:<uuid>   — машину вернуть на линию / снять с линии
 *   cb:y                — «Сводка» перевозчика: заявки, ответы, поездки,
 *                         отзывы за 30 дней (#2862 этап D)
 *   cb:u                — «Мои туры» гида со своими турами (30.10, «гид
 *                         должен полностью управлять своей ролью из MAX»)
 *   cb:u:<тур>          — карточка своего тура: даты, правка текста, страница
 *   cb:wc               — «Календарь» оператора: свои туры, у каждого — даты на 14 дней
 *   cb:w:<тур>[:<стр>]  — даты тура, по 14 дней на странице
 *   cb:w:<o|c>:<тур>:<ггггммдд> — открыть / закрыть дату (lib/guides/own-dates)
 *   cb:h:<тур>          — как править текст тура фразой
 *   cb:e:<s|x>:<uuid>   — черновик правки тура: «Сохранить» / «Отмена»
 *   cb:e:t:<uuid>:<i>   — черновик правки: выбрать тур из кандидатов
 *   cb:u:n              — «Новый тур»: как создать тур фразой или документом (31.10)
 *   cb:u:p:<тур>        — «Опубликовать» свой тур (витринный гейт, lib/guides/own-tour-publish)
 *   cb:u:s:<тур>        — «Снять с сайта» — тур становится черновиком
 *   cb:e:c:<uuid>       — новый тур (1362): «Создать черновик»
 *   cb:e:n:<uuid>       — новый тур: «Отмена»
 *   cb:a | cb:a:<стр>   — «Отзывы» гида (этап 2, 30.10), страница
 *   cb:a:v:<uuid>       — отзыв: текст, ответ, кнопки
 *   cb:a:r:<uuid>       — «Ответить» / «Изменить ответ»: следующее сообщение — текст
 *   cb:a:d:<uuid>       — «Удалить ответ»: предпросмотр с кнопкой
 *   cb:b:<s|x>:<uuid>   — черновик гида (ответ, удаление, профиль): записать / отмена
 *   cb:s | cb:s:<стр>   — «Расписание» гида на 14 дней, страница
 *   cb:j                — «Заработок» гида за 30 дней
 *   cb:p                — «Профиль и команда» гида
 *   cb:p:<a|n>:<uuid>   — приглашение в команду: принять / отклонить
 *   cb:p:l | cb:p:y     — «Выйти из команды»: вопрос / подтверждение
 *   cb:q:a:<uuid>       — документ гида (.docx, 1361): «Сохранить всё»
 *   cb:q:f:<uuid>:<i>   — документ гида: сохранить одно поле (номер в DOC_FIELDS)
 *   cb:q:t:<uuid>:<i>   — документ гида: выбрать тур из кандидатов
 *   cb:q:x:<uuid>       — документ гида: отмена
 *   cb:mc               — «Регистрация в МЧС» оператора и гида (10.11): выезды с бронями и срок подачи
 *   cb:mc:<тур>:<ггггммдд> — выезд: данные одним текстом для формы МЧС (состав — только MAX)
 *   cb:mc:q:<тур>:<ггггммдд> — «Отправить письмом»: вопрос, куда уйдёт письмо (lib/safety/mchs-letter)
 *   cb:mc:s:<тур>:<ггггммдд> — «Да, отправить»: письмо с данными выезда на тестовый ящик Ведара

 *   cb:cl:n / cb:cl:c — «Закрыть даты» и список закрытых дат (#5013, lib/chat-cabinet/closure-flow)
 *   cb:cl:<a|s|t|m|g|d|w|e|l|x>:<закрытие>[:…] — туры, режим, дни, заявки, отмена: выбор, ничего не закрывает
 *   cb:cl:<r|k|v|o>:<закрытие>[:…] — причина, «Закрыть…», «Открыть снова»: запись, подписаны
 *
 * Кнопки экрана кабинета правят то сообщение, под которым стоят (кабинет
 * листается); `cb:n:` — нет (`cabinetPressEdits`).
 *
 * В payload — только вид и номер: имя, телефон и текст в кнопку не кладутся
 * (Telegram показывает callback_data в логах клиента, MAX — в апдейте).
 * Длина — до 64 байт (лимит callback_data Telegram); самая длинная форма —
 * карточка предмета с uuid, 44 байта.
 *
 * Права payload не даёт: чей чат, чья задача, чей клиент — решает сервис
 * (lib/chat-cabinet/service) по чату сообщения с кнопкой.
 */

import { periodCode, periodFromCode, type ReportPeriod } from '@/lib/crm/report-period';
import type { InboxKind } from '@/lib/crm/inbox-kinds';
import type { ClosureMode, ClosureReason } from '@/lib/tours/closures/rules';
import { signPayload } from '@/lib/chat-cabinet/signed-payload';

export const CABINET_PREFIX = 'cb:';

/** Двухбуквенный код вида предмета «Входящих» в payload. */
export const INBOX_KIND_CODE: Readonly<Record<InboxKind, string>> = {
  operator_booking: 'ob',
  seat_request: 'sr',
  lead: 'ld',
  accommodation_booking: 'ab',
  stay_request: 'sq',
  gear_rental: 'gr',
  charter_request: 'cr',
  charter_ride: 'rd',
  guide_invite: 'gi',
  guide_review: 'gv',
  tour_review: 'tv',
  stay_review: 'sv',
  reschedule_request: 'rq',
};

const CODE_KIND = new Map(Object.entries(INBOX_KIND_CODE).map(([kind, code]) => [code, kind as InboxKind]));

export type TouchOutcome = 'reached' | 'missed' | 'agreed';
export type RemindWhen = 'hour' | 'tomorrow' | 'days3';
/** Когда приходит сводка кабинета (chat_cabinet_settings.digest, 1354). */
export type DigestMode = 'morning' | 'day' | 'evening' | 'off';

const TOUCH_CODE: Readonly<Record<TouchOutcome, string>> = { reached: 'd', missed: 'n', agreed: 'a' };
const CODE_TOUCH = new Map(Object.entries(TOUCH_CODE).map(([o, c]) => [c, o as TouchOutcome]));
const REMIND_CODE: Readonly<Record<RemindWhen, string>> = { hour: 'h', tomorrow: 't', days3: 'w' };
const CODE_REMIND = new Map(Object.entries(REMIND_CODE).map(([w, c]) => [c, w as RemindWhen]));
const DIGEST_CODE: Readonly<Record<DigestMode, string>> = { morning: 'm', day: 'd', evening: 'e', off: 'o' };
const CODE_DIGEST = new Map(Object.entries(DIGEST_CODE).map(([d, c]) => [c, d as DigestMode]));

export type CabinetPress =
  | { kind: 'more' }
  | { kind: 'today' }
  | { kind: 'report'; period: ReportPeriod }
  | { kind: 'inbox'; page: number }
  | { kind: 'item'; item: InboxKind; id: string }
  | { kind: 'tasks'; page: number }
  | { kind: 'task_done'; taskId: string }
  | { kind: 'task_tomorrow'; taskId: string }
  | { kind: 'clients'; page: number }
  | { kind: 'client'; contactId: string }
  | { kind: 'search' }
  | { kind: 'search_cancel' }
  | { kind: 'touch'; outcome: TouchOutcome; contactId: string }
  | { kind: 'remind'; when: RemindWhen; contactId: string }
  | { kind: 'digest' }
  | { kind: 'digest_set'; mode: DigestMode }
  | { kind: 'fleet' }
  | { kind: 'vehicle_active'; vehicleId: string; active: boolean }
  | { kind: 'carrier_summary' }
  /** «Занято» хозяина жилья (30.10): список занятых дат и «Освободить» отрезок [from, to] (YYYY-MM-DD). */
  | { kind: 'busy' }
  | { kind: 'busy_release'; accommodationId: string; from: string; to: string }
  /** «Записать» под «Понял так: … занято …» (разбор 02.11). */
  | { kind: 'busy_block'; accommodationId: string; from: string; to: string }
  /** «Не то» под «Понял так»: ничего не пишется. */
  | { kind: 'busy_not_that' }
  | { kind: 'my_tours' }
  | { kind: 'calendar' }
  | { kind: 'tour'; tourId: string }
  | { kind: 'tour_dates'; tourId: string; page: number }
  | { kind: 'date_open'; tourId: string; date: string }
  /** Открывает черновик закрытия (#5013), сама дату не закрывает. */
  | { kind: 'date_close'; tourId: string; date: string }
  /** «Как вы выезжаете» (#3476 шаг 4): в любой день сезона или только в свои даты. */
  | { kind: 'schedule_kind'; tourId: string; scheduleKind: 'any_day' | 'departures' }
  | { kind: 'tour_hint'; tourId: string }
  | { kind: 'edit_save' | 'edit_cancel'; draftId: string }
  | { kind: 'edit_tour'; draftId: string; index: number }
  /** Новый тур гида (31.10): подсказка, «Создать черновик» / «Отмена» (1362), опубликовать / снять с сайта. */
  | { kind: 'tour_new' }
  | { kind: 'create_save' | 'create_cancel'; draftId: string }
  | { kind: 'tour_publish' | 'tour_unpublish'; tourId: string }
  | { kind: 'reviews'; page: number }
  | { kind: 'review' | 'review_reply' | 'review_delete'; reviewId: string }
  | { kind: 'draft_save' | 'draft_cancel'; draftId: string }
  | { kind: 'schedule'; page: number }
  | { kind: 'earnings' }
  | { kind: 'profile' }
  | { kind: 'invite_accept' | 'invite_decline'; inviteId: string }
  | { kind: 'team_leave' }
  | { kind: 'team_leave_yes' }
  /** `field` — номер поля в DOC_FIELDS (lib/guides/tour-edit/doc-sections); null — все. */
  | { kind: 'doc_save'; draftId: string; field: number | null }
  | { kind: 'doc_cancel'; draftId: string }
  | { kind: 'doc_tour'; draftId: string; index: number }
  /** «Регистрация в МЧС» (10.11): список выездов и выезд тура на дату (YYYY-MM-DD). Только чтение. */
  | { kind: 'mchs' }
  | { kind: 'mchs_group'; tourId: string; date: string }
  /** Письмо с данными выезда (10.11): вопрос и отправка. Пока тест — получатель ящик Ведара. */
  | { kind: 'mchs_letter_ask' | 'mchs_letter_send'; tourId: string; date: string }
  /** Перенос выезда (#5013): начать, выбрать даты, проверить, отправить, кто ответил, подтвердить. */
  | { kind: 'reschedule_start' | 'reschedule_who'; tourId: string; date: string }
  | { kind: 'reschedule_toggle'; offerId: string; date: string }
  | { kind: 'reschedule_dates' | 'reschedule_review' | 'reschedule_cancel' | 'reschedule_send' | 'reschedule_answers'; offerId: string }
  | { kind: 'reschedule_confirm'; requestId: string; despite: boolean }
  | { kind: 'reschedule_other'; requestId: string }
  /** Календарь занятости (#5013): выбор туров и дней, причина, заявки на даты, «Открыть снова». */
  | { kind: 'closure_new' }
  | { kind: 'closure_list' }
  | { kind: 'closure_all' | 'closure_keep' | 'closure_move' | 'closure_cancel' | 'closure_reopen'; id: string }
  | { kind: 'closure_tours' | 'closure_days' | 'closure_requests'; id: string; page: number }
  | { kind: 'closure_tour'; id: string; tourId: string }
  | { kind: 'closure_mode'; id: string; mode: ClosureMode }
  | { kind: 'closure_day' | 'closure_until'; id: string; date: string }
  | { kind: 'closure_weekday'; id: string; weekday: number }
  | { kind: 'closure_reason'; id: string; reason: ClosureReason };

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** Номер предмета «Входящих»: bigint брони строкой или uuid заявки. */
const ITEM_ID = `(?:\\d{1,18}|${UUID})`;
/** Страниц больше сотни в чате не листают — дальше кабинет на сайте. */
const PAGE = '\\d{1,2}';
/** Номер тура (`operator_tours.id`, bigint). */
const TOUR = '\\d{1,18}';
/** Страниц дат — до полугода вперёд по 14 дней. */
export const TOUR_DATES_MAX_PAGE = 12;
/** Страниц расписания гида — по 14 дней, до десяти недель вперёд. */
export const SCHEDULE_MAX_PAGE = 4;

const REVIEW_ACTION: Readonly<Record<string, 'review' | 'review_reply' | 'review_delete'>> = {
  v: 'review', r: 'review_reply', d: 'review_delete',
};

const CLOSURE_PLAIN = { a: 'closure_all', k: 'closure_keep', v: 'closure_move', x: 'closure_cancel', o: 'closure_reopen' } as const;
const CLOSURE_PAGED = { s: 'closure_tours', g: 'closure_days', l: 'closure_requests' } as const;
const CLOSURE_MODE: Readonly<Record<string, ClosureMode>> = { d: 'day', p: 'period', w: 'weekly' };
const CLOSURE_REASON: Readonly<Record<string, ClosureReason>> = { s: 'no_seats', w: 'not_working', p: 'weather' };
const codeOf = (map: Readonly<Record<string, string>>, v: string): string => Object.keys(map).find((k) => map[k] === v)!;

/** 'YYYYMMDD' → 'YYYY-MM-DD'; null — такого дня нет (31 февраля). */
function ymdOf(d: string): string | null {
  const iso = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  const t = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso ? iso : null;
}

const RESCHEDULE_OFFER: Readonly<Record<string, 'reschedule_dates' | 'reschedule_review' | 'reschedule_cancel' | 'reschedule_send' | 'reschedule_answers'>> = {
  d: 'reschedule_dates', v: 'reschedule_review', x: 'reschedule_cancel', g: 'reschedule_send', w: 'reschedule_answers',
};

const FORMS: ReadonlyArray<[RegExp, (m: RegExpExecArray) => CabinetPress | null]> = [
  [/^cb:m$/, () => ({ kind: 'more' })],
  [/^cb:td$/, () => ({ kind: 'today' })],
  [/^cb:mc$/, () => ({ kind: 'mchs' })],
  [new RegExp(`^cb:mc:(${TOUR}):(\\d{8})$`), (m) => {
    const date = ymdOf(m[2]!);
    return date ? { kind: 'mchs_group', tourId: m[1]!, date } : null;
  }],
  [new RegExp(`^cb:mc:([qs]):(${TOUR}):(\\d{8})$`), (m) => {
    const date = ymdOf(m[3]!);
    return date ? { kind: m[1] === 'q' ? 'mchs_letter_ask' : 'mchs_letter_send', tourId: m[2]!, date } : null;
  }],
  [/^cb:rp:(w|lw|m|lm)$/, (m) => { const period = periodFromCode(m[1] ?? ''); return period ? { kind: 'report', period } : null; }],
  [/^cb:n:i$/, () => ({ kind: 'inbox', page: 0 })],
  [/^cb:n:t$/, () => ({ kind: 'tasks', page: 0 })],
  [/^cb:n:d$/, () => ({ kind: 'today' })],
  [/^cb:n:g$/, () => ({ kind: 'digest' })],
  [/^cb:g$/, () => ({ kind: 'digest' })],
  [/^cb:g:([mdeo])$/, (m) => {
    const mode = CODE_DIGEST.get(m[1] ?? '');
    return mode ? { kind: 'digest_set', mode } : null;
  }],
  [new RegExp(`^cb:i(?::(${PAGE}))?$`), (m) => ({ kind: 'inbox', page: Number(m[1] ?? 0) })],
  [new RegExp(`^cb:o:([a-z]{2}):(${ITEM_ID})$`), (m) => {
    const item = CODE_KIND.get(m[1] ?? '');
    return item ? { kind: 'item', item, id: (m[2] ?? '').toLowerCase() } : null;
  }],
  [new RegExp(`^cb:t(?::(${PAGE}))?$`), (m) => ({ kind: 'tasks', page: Number(m[1] ?? 0) })],
  [new RegExp(`^cb:d:(${UUID})$`), (m) => ({ kind: 'task_done', taskId: m[1]! })],
  [new RegExp(`^cb:z:(${UUID})$`), (m) => ({ kind: 'task_tomorrow', taskId: m[1]! })],
  [/^cb:c$/, () => ({ kind: 'clients', page: 0 })],
  [new RegExp(`^cb:l:(${PAGE})$`), (m) => ({ kind: 'clients', page: Number(m[1]) })],
  [new RegExp(`^cb:c:(${UUID})$`), (m) => ({ kind: 'client', contactId: m[1]! })],
  [/^cb:f$/, () => ({ kind: 'search' })],
  [/^cb:x$/, () => ({ kind: 'search_cancel' })],
  [new RegExp(`^cb:k:([dna]):(${UUID})$`), (m) => {
    const outcome = CODE_TOUCH.get(m[1] ?? '');
    return outcome ? { kind: 'touch', outcome, contactId: m[2]! } : null;
  }],
  [new RegExp(`^cb:r:([htw]):(${UUID})$`), (m) => {
    const when = CODE_REMIND.get(m[1] ?? '');
    return when ? { kind: 'remind', when, contactId: m[2]! } : null;
  }],
  [/^cb:v$/, () => ({ kind: 'fleet' })],
  [/^cb:y$/, () => ({ kind: 'carrier_summary' })],
  [/^cb:b$/, () => ({ kind: 'busy' })],
  [new RegExp(`^cb:b:r:(${UUID}):(\\d{8}):(\\d{8})$`), (m) => {
    const from = ymdOf(m[2]!);
    const to = ymdOf(m[3]!);
    return from && to && from <= to ? { kind: 'busy_release', accommodationId: m[1]!, from, to } : null;
  }],
  [new RegExp(`^cb:b:w:(${UUID}):(\\d{8}):(\\d{8})$`), (m) => {
    const from = ymdOf(m[2]!);
    const to = ymdOf(m[3]!);
    return from && to && from <= to ? { kind: 'busy_block', accommodationId: m[1]!, from, to } : null;
  }],
  [/^cb:b:n$/, () => ({ kind: 'busy_not_that' })],
  [new RegExp(`^cb:v:([az]):(${UUID})$`), (m) => ({ kind: 'vehicle_active', vehicleId: m[2]!, active: m[1] === 'a' })],
  [/^cb:u$/, () => ({ kind: 'my_tours' })],
  [/^cb:wc$/, () => ({ kind: 'calendar' })],
  [new RegExp(`^cb:u:(${TOUR})$`), (m) => ({ kind: 'tour', tourId: m[1]! })],
  [/^cb:u:n$/, () => ({ kind: 'tour_new' })],
  [new RegExp(`^cb:u:([ps]):(${TOUR})$`), (m) => ({ kind: m[1] === 'p' ? 'tour_publish' : 'tour_unpublish', tourId: m[2]! })],
  [new RegExp(`^cb:w:(${TOUR})(?::(\\d{1,2}))?$`), (m) => {
    const page = Number(m[2] ?? 0);
    return page <= TOUR_DATES_MAX_PAGE ? { kind: 'tour_dates', tourId: m[1]!, page } : null;
  }],
  [new RegExp(`^cb:w:([oc]):(${TOUR}):(\\d{8})$`), (m) => {
    const d = m[3]!;
    const date = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
    return { kind: m[1] === 'o' ? 'date_open' : 'date_close', tourId: m[2]!, date };
  }],
  [new RegExp(`^cb:w:k:([ad]):(${TOUR})$`), (m) => ({ kind: 'schedule_kind', tourId: m[2]!, scheduleKind: m[1] === 'a' ? 'any_day' : 'departures' })],
  [new RegExp(`^cb:h:(${TOUR})$`), (m) => ({ kind: 'tour_hint', tourId: m[1]! })],
  [new RegExp(`^cb:e:([sx]):(${UUID})$`), (m) => ({ kind: m[1] === 's' ? 'edit_save' : 'edit_cancel', draftId: m[2]! })],
  [new RegExp(`^cb:e:t:(${UUID}):([0-7])$`), (m) => ({ kind: 'edit_tour', draftId: m[1]!, index: Number(m[2]) })],
  [new RegExp(`^cb:e:([cn]):(${UUID})$`), (m) => ({ kind: m[1] === 'c' ? 'create_save' : 'create_cancel', draftId: m[2]! })],
  [new RegExp(`^cb:a(?::(${PAGE}))?$`), (m) => ({ kind: 'reviews', page: Number(m[1] ?? 0) })],
  [new RegExp(`^cb:a:([vrd]):(${UUID})$`), (m) => ({ kind: REVIEW_ACTION[m[1]!]!, reviewId: m[2]! })],
  [new RegExp(`^cb:b:([sx]):(${UUID})$`), (m) => ({ kind: m[1] === 's' ? 'draft_save' : 'draft_cancel', draftId: m[2]! })],
  [/^cb:s(?::(\d))?$/, (m) => {
    const page = Number(m[1] ?? 0);
    return page <= SCHEDULE_MAX_PAGE ? { kind: 'schedule', page } : null;
  }],
  [/^cb:j$/, () => ({ kind: 'earnings' })],
  [/^cb:p$/, () => ({ kind: 'profile' })],
  [new RegExp(`^cb:p:([an]):(${UUID})$`), (m) => ({ kind: m[1] === 'a' ? 'invite_accept' : 'invite_decline', inviteId: m[2]! })],
  [/^cb:p:l$/, () => ({ kind: 'team_leave' })],
  [/^cb:p:y$/, () => ({ kind: 'team_leave_yes' })],
  [new RegExp(`^cb:q:a:(${UUID})$`), (m) => ({ kind: 'doc_save', draftId: m[1]!, field: null })],
  [new RegExp(`^cb:q:f:(${UUID}):([0-5])$`), (m) => ({ kind: 'doc_save', draftId: m[1]!, field: Number(m[2]) })],
  [new RegExp(`^cb:q:x:(${UUID})$`), (m) => ({ kind: 'doc_cancel', draftId: m[1]! })],
  [new RegExp(`^cb:q:t:(${UUID}):([0-7])$`), (m) => ({ kind: 'doc_tour', draftId: m[1]!, index: Number(m[2]) })],
  [new RegExp(`^cb:mv:([su]):(${TOUR}):(\\d{8})$`), (m) => {
    const date = ymdOf(m[3]!);
    return date ? { kind: m[1] === 's' ? 'reschedule_start' : 'reschedule_who', tourId: m[2]!, date } : null;
  }],
  [new RegExp(`^cb:mv:t:(${UUID}):(\\d{6})$`), (m) => {
    const date = ymdOf(`20${m[2]!}`);
    return date ? { kind: 'reschedule_toggle', offerId: m[1]!, date } : null;
  }],
  [new RegExp(`^cb:mv:([dvxgw]):(${UUID})$`), (m) => ({ kind: RESCHEDULE_OFFER[m[1]!]!, offerId: m[2]! })],
  [new RegExp(`^cb:mv:([cf]):(${UUID})$`), (m) => ({ kind: 'reschedule_confirm', requestId: m[2]!, despite: m[1] === 'f' })],
  [new RegExp(`^cb:mv:o:(${UUID})$`), (m) => ({ kind: 'reschedule_other', requestId: m[1]! })],
  [/^cb:cl:([nc])$/, (m) => ({ kind: m[1] === 'n' ? 'closure_new' : 'closure_list' })],
  [new RegExp(`^cb:cl:([akvxo]):(${UUID})$`), (m) => ({ kind: CLOSURE_PLAIN[m[1] as keyof typeof CLOSURE_PLAIN], id: m[2]! })],
  [new RegExp(`^cb:cl:([sgl]):(${UUID}):(${PAGE})$`), (m) => ({ kind: CLOSURE_PAGED[m[1] as keyof typeof CLOSURE_PAGED], id: m[2]!, page: Number(m[3]) })],
  [new RegExp(`^cb:cl:t:(${UUID}):(${TOUR})$`), (m) => ({ kind: 'closure_tour', id: m[1]!, tourId: m[2]! })],
  [new RegExp(`^cb:cl:m:(${UUID}):([dpw])$`), (m) => ({ kind: 'closure_mode', id: m[1]!, mode: CLOSURE_MODE[m[2]!]! })],
  [new RegExp(`^cb:cl:w:(${UUID}):([1-7])$`), (m) => ({ kind: 'closure_weekday', id: m[1]!, weekday: Number(m[2]) })],
  [new RegExp(`^cb:cl:r:(${UUID}):([swp])$`), (m) => ({ kind: 'closure_reason', id: m[1]!, reason: CLOSURE_REASON[m[2]!]! })],
  [new RegExp(`^cb:cl:([de]):(${UUID}):(\\d{6})$`), (m) => {
    const date = ymdOf(`20${m[3]!}`);
    return date ? { kind: m[1] === 'd' ? 'closure_day' : 'closure_until', id: m[2]!, date } : null;
  }],
];

export function isCabinetPayload(payload: string): boolean {
  return payload.startsWith(CABINET_PREFIX);
}

/**
 * Править ли сообщение с кнопкой. Нет — у кнопок под напоминанием и сводкой
 * (`cb:n:`): их текст — то, что ждёт, и правка его стёрла бы.
 */
export function cabinetPressEdits(payload: string): boolean {
  return !/^cb:n:/i.test(payload);
}

/** null — не кнопка кабинета или испорченный payload. Регистр uuid не важен. */
export function parseCabinetPress(payload: string): CabinetPress | null {
  if (!isCabinetPayload(payload)) return null;
  const p = payload.toLowerCase();
  for (const [re, build] of FORMS) {
    const m = re.exec(p);
    if (m) return build(m);
  }
  return null;
}

/** Сборка payload. Каждая форма разбирается обратно `parseCabinetPress`. */
export const cabinetPayload = {
  more: (): string => 'cb:m',
  today: (): string => 'cb:td',
  report: (p: ReportPeriod): string => `cb:rp:${periodCode(p)}`,
  inbox: (page = 0): string => (page > 0 ? `cb:i:${page}` : 'cb:i'),
  /** «Входящие» новым сообщением — под напоминанием и сводкой. */
  openInbox: (): string => 'cb:n:i',
  /** «Задачи» новым сообщением — под напоминанием и сводкой. */
  openTasks: (): string => 'cb:n:t',
  /** «Сегодня» новым сообщением (из сводки). */
  openToday: (): string => 'cb:n:d',
  /** «Сводка» новым сообщением — под самой сводкой. */
  openDigest: (): string => 'cb:n:g',
  digest: (): string => 'cb:g',
  digestSet: (mode: DigestMode): string => signPayload(`cb:g:${DIGEST_CODE[mode]}`),
  item: (kind: InboxKind, id: string): string => `cb:o:${INBOX_KIND_CODE[kind]}:${id.toLowerCase()}`,
  tasks: (page = 0): string => (page > 0 ? `cb:t:${page}` : 'cb:t'),
  taskDone: (taskId: string): string => signPayload(`cb:d:${taskId.toLowerCase()}`),
  taskTomorrow: (taskId: string): string => signPayload(`cb:z:${taskId.toLowerCase()}`),
  clients: (page = 0): string => (page > 0 ? `cb:l:${page}` : 'cb:c'),
  client: (contactId: string): string => `cb:c:${contactId.toLowerCase()}`,
  search: (): string => 'cb:f',
  searchCancel: (): string => 'cb:x',
  touch: (outcome: TouchOutcome, contactId: string): string => signPayload(`cb:k:${TOUCH_CODE[outcome]}:${contactId.toLowerCase()}`),
  remind: (when: RemindWhen, contactId: string): string => signPayload(`cb:r:${REMIND_CODE[when]}:${contactId.toLowerCase()}`),
  fleet: (): string => 'cb:v',
  /** «Занято» хозяина жилья и «Освободить» отрезок. */
  busy: (): string => 'cb:b',
  busyRelease: (accommodationId: string, from: string, to: string): string =>
    `cb:b:r:${accommodationId.toLowerCase()}:${from.replace(/-/g, '')}:${to.replace(/-/g, '')}`,
  busyBlock: (accommodationId: string, from: string, to: string): string =>
    `cb:b:w:${accommodationId.toLowerCase()}:${from.replace(/-/g, '')}:${to.replace(/-/g, '')}`,
  busyNotThat: (): string => 'cb:b:n',
  /** «Сводка» перевозчика: заявки, ответы, поездки, отзывы за 30 дней (#2862 этап D). */
  carrierSummary: (): string => 'cb:y',
  vehicleActive: (vehicleId: string, active: boolean): string => signPayload(`cb:v:${active ? 'a' : 'z'}:${vehicleId.toLowerCase()}`),
  /** «Мои туры» гида со своими турами. */
  myTours: (): string => 'cb:u',
  calendar: (): string => 'cb:wc',
  tour: (tourId: string): string => `cb:u:${tourId}`,
  tourDates: (tourId: string, page = 0): string => (page > 0 ? `cb:w:${tourId}:${page}` : `cb:w:${tourId}`),
  dateOpen: (tourId: string, date: string): string => signPayload(`cb:w:o:${tourId}:${date.replace(/-/g, '')}`),
  dateClose: (tourId: string, date: string): string => signPayload(`cb:w:c:${tourId}:${date.replace(/-/g, '')}`),
  scheduleKind: (tourId: string, kind: 'any_day' | 'departures'): string => signPayload(`cb:w:k:${kind === 'any_day' ? 'a' : 'd'}:${tourId}`),
  tourHint: (tourId: string): string => `cb:h:${tourId}`,
  editSave: (draftId: string): string => signPayload(`cb:e:s:${draftId.toLowerCase()}`),
  editCancel: (draftId: string): string => `cb:e:x:${draftId.toLowerCase()}`,
  editTour: (draftId: string, index: number): string => signPayload(`cb:e:t:${draftId.toLowerCase()}:${index}`),
  /** Новый тур гида (31.10): подсказка формы, «Создать черновик» / «Отмена», опубликовать / снять. */
  tourNew: (): string => 'cb:u:n',
  createSave: (draftId: string): string => signPayload(`cb:e:c:${draftId.toLowerCase()}`),
  createCancel: (draftId: string): string => `cb:e:n:${draftId.toLowerCase()}`,
  tourPublish: (tourId: string): string => signPayload(`cb:u:p:${tourId}`),
  tourUnpublish: (tourId: string): string => signPayload(`cb:u:s:${tourId}`),
  /** «Отзывы» гида. */
  reviews: (page = 0): string => (page > 0 ? `cb:a:${page}` : 'cb:a'),
  review: (reviewId: string): string => `cb:a:v:${reviewId.toLowerCase()}`,
  reviewReply: (reviewId: string): string => `cb:a:r:${reviewId.toLowerCase()}`,
  reviewDelete: (reviewId: string): string => `cb:a:d:${reviewId.toLowerCase()}`,
  draftSave: (draftId: string): string => signPayload(`cb:b:s:${draftId.toLowerCase()}`),
  draftCancel: (draftId: string): string => `cb:b:x:${draftId.toLowerCase()}`,
  /** «Расписание» гида на 14 дней. */
  schedule: (page = 0): string => (page > 0 ? `cb:s:${page}` : 'cb:s'),
  earnings: (): string => 'cb:j',
  profile: (): string => 'cb:p',
  inviteAccept: (inviteId: string): string => signPayload(`cb:p:a:${inviteId.toLowerCase()}`),
  inviteDecline: (inviteId: string): string => signPayload(`cb:p:n:${inviteId.toLowerCase()}`),
  teamLeave: (): string => 'cb:p:l',
  teamLeaveYes: (): string => signPayload('cb:p:y'),
  /** Документ гида (.docx → поля тура, 1361). */
  docSaveAll: (draftId: string): string => signPayload(`cb:q:a:${draftId.toLowerCase()}`),
  docSaveField: (draftId: string, field: number): string => signPayload(`cb:q:f:${draftId.toLowerCase()}:${field}`),
  docCancel: (draftId: string): string => `cb:q:x:${draftId.toLowerCase()}`,
  docTour: (draftId: string, index: number): string => signPayload(`cb:q:t:${draftId.toLowerCase()}:${index}`),
  /** «Регистрация в МЧС»: список выездов и выезд тура на дату. Чтение — без подписи. */
  mchs: (): string => 'cb:mc',
  mchsGroup: (tourId: string, date: string): string => `cb:mc:${tourId}:${date.replace(/-/g, '')}`,
  /** Письмо с данными выезда: вопрос (чтение) и отправка (запись — с подписью). */
  mchsLetterAsk: (tourId: string, date: string): string => `cb:mc:q:${tourId}:${date.replace(/-/g, '')}`,
  mchsLetterSend: (tourId: string, date: string): string => signPayload(`cb:mc:s:${tourId}:${date.replace(/-/g, '')}`),
  /** Перенос выезда (#5013). Запись наружу — отправка и подтверждение — с подписью; черновик без неё. */
  rescheduleStart: (tourId: string | number, date: string): string => `cb:mv:s:${tourId}:${date.replace(/-/g, '')}`,
  rescheduleWho: (tourId: string | number, date: string): string => `cb:mv:u:${tourId}:${date.replace(/-/g, '')}`,
  rescheduleToggle: (offerId: string, date: string): string => `cb:mv:t:${offerId}:${date.slice(2).replace(/-/g, '')}`,
  rescheduleDates: (offerId: string): string => `cb:mv:d:${offerId}`,
  rescheduleReview: (offerId: string): string => `cb:mv:v:${offerId}`,
  rescheduleCancel: (offerId: string): string => `cb:mv:x:${offerId}`,
  rescheduleAnswers: (offerId: string): string => `cb:mv:w:${offerId}`,
  rescheduleSend: (offerId: string): string => signPayload(`cb:mv:g:${offerId}`),
  rescheduleConfirm: (requestId: string, despiteWarning = false): string => signPayload(`cb:mv:${despiteWarning ? 'f' : 'c'}:${requestId}`),
  rescheduleOther: (requestId: string): string => `cb:mv:o:${requestId}`,
  closureNew: (): string => 'cb:cl:n',
  closureList: (): string => 'cb:cl:c',
  closureAll: (id: string): string => `cb:cl:a:${id}`,
  closureTours: (id: string, page = 0): string => `cb:cl:s:${id}:${page}`,
  closureTour: (id: string, tourId: string): string => `cb:cl:t:${id}:${tourId}`,
  closureMode: (id: string, mode: ClosureMode): string => `cb:cl:m:${id}:${codeOf(CLOSURE_MODE, mode)}`,
  closureDays: (id: string, page: number): string => `cb:cl:g:${id}:${page}`,
  closureDay: (id: string, date: string): string => `cb:cl:d:${id}:${date.slice(2).replace(/-/g, '')}`,
  closureUntil: (id: string, date: string): string => `cb:cl:e:${id}:${date.slice(2).replace(/-/g, '')}`,
  closureWeekday: (id: string, weekday: number): string => `cb:cl:w:${id}:${weekday}`,
  closureRequests: (id: string, page: number): string => `cb:cl:l:${id}:${page}`,
  closureCancel: (id: string): string => `cb:cl:x:${id}`,
  closureReason: (id: string, reason: ClosureReason): string => signPayload(`cb:cl:r:${id}:${codeOf(CLOSURE_REASON, reason)}`),
  closureKeep: (id: string): string => signPayload(`cb:cl:k:${id}`),
  closureMove: (id: string): string => signPayload(`cb:cl:v:${id}`),
  closureReopen: (id: string): string => signPayload(`cb:cl:o:${id}`),
} as const;

/** Самый длинный payload кабинета — в лимите callback_data Telegram (64 байта). */
export const CABINET_PAYLOAD_MAX_BYTES = 64;
