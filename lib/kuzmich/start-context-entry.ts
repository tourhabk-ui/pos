/**
 * Вход в бота Кузьмича по ссылке со страницы тура или компании (05.12, слово
 * владельца: «мессенджеры, боты становятся одной из функций экосистемы Ведар»).
 *
 * Параметр запуска (`tour_<номер>`, `partner_<slug>`) разбирает
 * `lib/kuzmich/start-context`. Этот модуль решает, что ответить, — одним
 * правилом для Telegram и MAX. В файлах ботов (защищённая зона «вход через
 * мессенджеры») остаются короткие вызовы.
 *
 * Пять исходов, а не два (§4.0):
 *   tour        — тур на витрине: приветствие со строкой списка, запись в историю;
 *   partner     — у компании есть туры на витрине: их список, запись в историю;
 *   tour_by_link — тура нет на витрине, но его страница открыта по ссылке
 *                 (компания на паузе): страница названа, о туре в чате не говорим;
 *   missing     — тура с таким номером или туров компании на витрине нет;
 *   failed      — база не ответила или привязку чата прочитать не удалось.
 *
 * Приветствие собрано в том же формате, что ответы-списки сборщика
 * (`lib/kuzmich/answer-quality`: «Туры из каталога:» и строка `tourListLine`):
 * код, стоящий раньше модели, читает из истории только его, и на «сколько
 * стоит?» отвечает строкой приветствия, а не «не вижу списка».
 *
 * Проверка безопасности 05.12, что из неё здесь:
 *   - текст оператора (название тура, имя продавца) стоит только внутри строки
 *     списка — её чистит `listField`; вне списка его нет ни в одном исходе;
 *   - тур входа не записывается так, чтобы его потом читали из истории: заявку
 *     в MAX начинает кнопка с номером тура (`beginBookingForTour`), а не текст;
 *   - история пишется только с id человека, без имени; повтор того же
 *     приветствия подряд не пишется; на запись — свой предел на чат;
 *   - компания — только с открытой карточкой (`publicPartnerSql`) и только её
 *     туры на витрине (`publicTourSql`).
 * Сторож: tests/unit/kuzmich-start-context-entry.test.ts.
 */
import { pool } from '@/lib/db-pool';
import { escapeHtml } from '@/lib/text/escape-html';
import { getPublicBaseUrl } from '@/lib/config';
import { chooseTourCta, listField, requestCta, tourListLine } from '@/lib/kuzmich/answer-quality';
import { deleteBookingFlow, loadBookingFlow, saveMsg, type PendingBooking } from '@/lib/kuzmich/core';
import { takeChatRequest } from '@/lib/kuzmich/pending-request';
import { kuzmichMaxHref, type StartContext } from '@/lib/kuzmich/start-context';
import { resolveTourChoice } from '@/lib/kuzmich/tour-availability-tool';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { publicPartnerSql } from '@/lib/partners/test-profile';
import { createRateLimiter, type RateLimiter } from '@/lib/rate-limit';
import { anyDayOpenSql } from '@/lib/tours/schedule-kind';
import { nearestFreeDateSql } from '@/lib/tours/nearest-free-date';
import { OFFER_ORDER_NOTE_SHORT_RU, orderOffersBy } from '@/lib/tours/offer-order';
import { publicTourSql, tourOpenByLinkSql } from '@/lib/tours/public-visibility';
import { tourPath } from '@/lib/tours/tour-url';

export type EntryChannel = 'telegram' | 'max';

export type EntryButton =
  | { kind: 'link'; text: string; url: string }
  /** MAX: заявка на этот тур в чате (payload `BOOK_TOUR_PREFIX` + номер). */
  | { kind: 'book'; text: string; tourId: number };

export interface StartContextEntry {
  outcome: 'tour' | 'partner' | 'tour_by_link' | 'missing' | 'failed';
  /** Простой текст без разметки: экранирует канал при отправке. */
  text: string;
  buttons: EntryButton[];
  /** Писать ли `text` в историю чата (только tour и partner). */
  remember: boolean;
}

/** Кнопка «Оформить заявку» под приветствием в MAX. */
export const BOOK_TOUR_PREFIX = 'book_tour:';
const BOOK_TOUR_RE = /^book_tour:([1-9][0-9]{0,9})$/;

/** Номер тура из payload кнопки или null — чужой payload не наш. */
export function bookTourIdOf(payload: unknown): number | null {
  if (typeof payload !== 'string') return null;
  const m = BOOK_TOUR_RE.exec(payload);
  return m ? Number(m[1]) : null;
}

export const ENTRY_FAILED_TEXT = 'Не смог проверить каталог — попробуйте позже.';
/** Туров компании в приветствии; остальные — на её странице. */
export const PARTNER_TOURS_SHOWN = 8;

interface EntryTourRow {
  id: number;
  slug: string | null;
  title: string;
  base_price: number | string | null;
  price_unit: string | null;
  operator_name: string | null;
  nearest_free_date?: string | null;
  any_day_open?: boolean | null;
}

export interface EntryDeps {
  query?: Pick<typeof pool, 'query'>['query'];
  resolveTour?: typeof resolveTourChoice;
}

function surface(channel: EntryChannel): 'telegram' | 'max' {
  return channel;
}

async function tourEntry(tourId: number, channel: EntryChannel, deps: EntryDeps): Promise<StartContextEntry> {
  const base = getPublicBaseUrl();
  const resolve = deps.resolveTour ?? resolveTourChoice;
  const query = deps.query ?? pool.query.bind(pool);
  try {
    const choice = await resolve(String(tourId));
    if (choice.kind === 'one') {
      const tour = choice.tour;
      const url = `${base}${tourPath(tour)}`;
      const head = channel === 'max'
        ? 'Вы открыли чат по ссылке тура. Спрашивайте о нём — отвечу по данным каталога. Заявку оформлю здесь, кнопкой ниже.'
        : 'Вы открыли чат по ссылке тура. Спрашивайте о нём — отвечу по данным каталога.';
      const text = [head, '', 'Туры из каталога:', tourListLine(tour, base), '', requestCta('оператору', url, surface(channel))].join('\n');
      const buttons: EntryButton[] = channel === 'max'
        ? [{ kind: 'book', text: 'Оформить заявку', tourId: tour.id }, { kind: 'link', text: 'Страница тура', url }]
        : [{ kind: 'link', text: 'Отправить запрос оператору', url },
          { kind: 'link', text: 'Кузьмич в MAX', url: kuzmichMaxHref({ kind: 'tour', tourId: tour.id }) }];
      return { outcome: 'tour', text, buttons, remember: true };
    }
    // Не на витрине — открыта ли страница по ссылке (пауза компании). Тот же
    // шлюз, что у самой карточки тура: tourOpenByLinkSql.
    const { rows } = await query<{ id: number; slug: string | null }>(
      `SELECT ot.id, ot.slug FROM operator_tours ot WHERE ot.id = $1 AND ${tourOpenByLinkSql('ot')} LIMIT 1`,
      [tourId],
    );
    if (rows[0]) {
      const url = `${base}${tourPath(rows[0])}`;
      return {
        outcome: 'tour_by_link',
        text: 'Этот тур сейчас не в каталоге Ведара, поэтому в чате о нём не рассказываю. Его страница открыта — запрос можно оставить на ней.',
        buttons: [{ kind: 'link', text: 'Страница тура', url }],
        remember: false,
      };
    }
    return {
      outcome: 'missing',
      text: `Тура с таким номером на витрине нет. Каталог: ${base}/catalog`,
      buttons: [{ kind: 'link', text: 'Каталог туров', url: `${base}/catalog` }],
      remember: false,
    };
  } catch (err) {
    logSwallowedFailure('kuzmich/start-context-entry', 'тур по ссылке', err);
    return { outcome: 'failed', text: ENTRY_FAILED_TEXT, buttons: [], remember: false };
  }
}

async function partnerEntry(slug: string, channel: EntryChannel, deps: EntryDeps): Promise<StartContextEntry> {
  const base = getPublicBaseUrl();
  const query = deps.query ?? pool.query.bind(pool);
  try {
    const { rows } = await query<EntryTourRow>(
      `SELECT ot.id, ot.slug, ot.title, ot.base_price, ot.price_unit, p.name AS operator_name,
              ${nearestFreeDateSql('ot')} AS nearest_free_date, ${anyDayOpenSql('ot')} AS any_day_open
         FROM operator_tours ot
         JOIN partners p ON p.id = ot.operator_id
        WHERE p.slug = $1 AND ${publicPartnerSql('p')} AND ${publicTourSql('ot')}`,
      [slug],
    );
    if (rows.length === 0) {
      return {
        outcome: 'missing',
        text: `По этой ссылке туров на витрине Ведара сейчас нет. Каталог: ${base}/catalog`,
        buttons: [{ kind: 'link', text: 'Каталог туров', url: `${base}/catalog` }],
        remember: false,
      };
    }
    const tours = orderOffersBy(rows, (t) => ({ id: t.id, nearestFreeDate: t.nearest_free_date ?? null, anyDayOpen: t.any_day_open ?? null }));
    const shown = tours.slice(0, PARTNER_TOURS_SHOWN);
    const page = `${base}/operators/${encodeURIComponent(slug)}`;
    const more = tours.length > shown.length ? `Ещё ${tours.length - shown.length} — на странице компании: ${page}` : '';
    const order = tours.length > 1 ? OFFER_ORDER_NOTE_SHORT_RU : '';
    const cta = shown.length === 1
      ? requestCta('оператору', `${base}${tourPath(shown[0])}`, surface(channel))
      : chooseTourCta(page, surface(channel));
    const text = [
      'Вы открыли чат по ссылке со страницы компании. Спрашивайте о её турах — отвечу по данным каталога.',
      '',
      ['Туры из каталога этой компании:', ...shown.map((t) => tourListLine(t, base)), more, order].filter(Boolean).join('\n'),
      '',
      cta,
    ].join('\n');
    const buttons: EntryButton[] = [{ kind: 'link', text: 'Страница компании', url: page }];
    if (channel === 'max' && shown.length === 1) buttons.unshift({ kind: 'book', text: 'Оформить заявку', tourId: shown[0].id });
    return { outcome: 'partner', text, buttons, remember: true };
  } catch (err) {
    logSwallowedFailure('kuzmich/start-context-entry', 'туры компании по ссылке', err);
    return { outcome: 'failed', text: ENTRY_FAILED_TEXT, buttons: [], remember: false };
  }
}

/** Ответ на вход с контекстом. Не пишет ничего и ничего не снимает. */
export async function startContextEntry(
  ctx: StartContext, channel: EntryChannel, deps: EntryDeps = {},
): Promise<StartContextEntry> {
  return ctx.kind === 'tour' ? tourEntry(ctx.tourId, channel, deps) : partnerEntry(ctx.slug, channel, deps);
}

/** Привязку чата прочитать не удалось — ответ «не смог проверить», без записи. */
export function entryFailed(): StartContextEntry {
  return { outcome: 'failed', text: ENTRY_FAILED_TEXT, buttons: [], remember: false };
}

// ── Запись приветствия в историю ───────────────────────────────────────────

/** Записей приветствий в историю на чат: в минуту и в сутки (свой счётчик, не Кузьмича). */
export const ENTRY_WRITES_PER_MINUTE = 3;
export const ENTRY_WRITES_PER_DAY = 20;
let perMinute: RateLimiter | null = null;
let perDay: RateLimiter | null = null;

/** Для тестов: начать счёт заново. */
export function resetEntryLimits(): void {
  perMinute = null;
  perDay = null;
}

export type RememberOutcome = 'written' | 'duplicate' | 'limited' | 'limited_day' | 'no_user' | 'failed';

/**
 * Записать приветствие в историю чата репликой ассистента — то, что бот
 * действительно отправил. Реплики от имени человека нет: он ничего не писал.
 * Имя не пишется (минимизация ПД); без id человека строка не пишется вовсе —
 * её не нашло бы удаление аккаунта. Повтор того же приветствия подряд (второе
 * нажатие, повторная доставка апдейта) не пишется.
 */
export async function rememberEntry(opts: {
  channel: EntryChannel;
  chatId: number;
  mode: string;
  userId: number | null;
  text: string;
  query?: Pick<typeof pool, 'query'>['query'];
  save?: typeof saveMsg;
}): Promise<RememberOutcome> {
  if (opts.userId === null || !Number.isSafeInteger(opts.userId) || opts.userId <= 0) return 'no_user';
  const query = opts.query ?? pool.query.bind(pool);
  try {
    const { rows } = await query<{ content: string }>(
      `SELECT content FROM tg_conversations WHERE chat_id = $1 AND mode = $2 AND role = 'assistant'
        ORDER BY created_at DESC LIMIT 1`,
      [opts.chatId, opts.mode],
    );
    if (rows[0]?.content === opts.text) return 'duplicate';
  } catch (err) {
    logSwallowedFailure('kuzmich/start-context-entry', 'последняя реплика чата', err);
    return 'failed';
  }
  perMinute ??= createRateLimiter({ windowMs: 60_000, max: ENTRY_WRITES_PER_MINUTE });
  perDay ??= createRateLimiter({ windowMs: 24 * 60 * 60_000, max: ENTRY_WRITES_PER_DAY });
  const key = `${opts.channel}:${opts.chatId}`;
  // Сначала сутки — но без списания: сверх суточного предела «подождите
  // минуту» было бы неправдой, а вход, отклонённый минутой, суточное место
  // занимать не должен (Bugbot #4154). Списывается сутки после минуты.
  if (perDay.getStatus(key, ENTRY_WRITES_PER_DAY).remaining === 0) return 'limited_day';
  if (!perMinute.check(key)) return 'limited';
  if (!perDay.check(key)) return 'limited_day';
  const save = opts.save ?? saveMsg;
  return (await save(opts.chatId, opts.mode, 'assistant', opts.text, opts.userId, null)) ? 'written' : 'failed';
}

/**
 * Ответ сверх предела записи. Приветствие о туре без записи в историю
 * нельзя: «сколько стоит?» ответил бы по прошлому, другому туру (Bugbot #4154).
 * Поэтому история пишется ДО отправки, и сверх предела уходит этот текст.
 */
export const ENTRY_LIMITED_TEXT = 'Слишком много переходов по ссылкам за короткое время. Подождите минуту и откройте ссылку снова.';
/** Сверх суточного предела: минута не поможет — так и сказано, и что делать вместо. */
export const ENTRY_LIMITED_DAY_TEXT = 'На сегодня переходов по ссылкам туров слишком много. Спросите о туре словами или откройте его страницу на сайте.';

/** Что отправить после попытки записи: сверх предела — короткий отказ, без кнопок. */
export function entryAfterRemember(entry: StartContextEntry, remembered: RememberOutcome | null): StartContextEntry {
  if (remembered === 'limited') return { outcome: entry.outcome, text: ENTRY_LIMITED_TEXT, buttons: [], remember: false };
  if (remembered === 'limited_day') return { outcome: entry.outcome, text: ENTRY_LIMITED_DAY_TEXT, buttons: [], remember: false };
  return entry;
}

/** Строка о снятой заявке — в начало ответа, если что-то снято. */
export function droppedRequestLine(title: string | null): string {
  return title
    ? `Неотправленную заявку на «${listField(title)}» снял: ничего не ушло. Начать её заново — «хочу забронировать».`
    : 'Неотправленную заявку снял: ничего не ушло. Начать её заново — «хочу забронировать».';
}

// ── Текст для канала ───────────────────────────────────────────────────────

const LIST_LINE_RE = /^- .+ — .+ — https:\/\/vedarai\.ru\/\S+$/;

/**
 * Telegram (разметка HTML): строки списка делает ссылками на карточки
 * `telegramOfferLinks` — он же их и экранирует; всё остальное экранируется
 * здесь. Своей разметки в тексте нет, так что ни одна строка не уходит сырой.
 */
export function entryTelegramHtml(text: string, offerLinks: (t: string) => string): string {
  return offerLinks(text.split('\n').map((line) => (LIST_LINE_RE.test(line) ? line : escapeHtml(line))).join('\n'));
}

/** MAX (разметка HTML): своей разметки нет — экранируется весь текст. */
export function entryMaxHtml(text: string): string {
  return escapeHtml(text);
}

// ── Что снять при входе (MAX) ──────────────────────────────────────────────

/**
 * Снять неотправленную заявку чата MAX — первым шагом входа, до чтения
 * каталога и при любом исходе (проверка безопасности 05.12). Иначе после
 * приветствия о туре N следующее «да» или «ок» отправило бы СТАРУЮ заявку на
 * другой тур с именем и телефоном. Снимаются оба вида: черновик по шагам и
 * сводка заявки одной репликой. Возвращает, было ли что снимать, и тур.
 */
export async function dropOpenMaxRequests(
  chatId: number,
  pending: Map<number, PendingBooking>,
  deps: {
    take?: typeof takeChatRequest;
    load?: typeof loadBookingFlow;
    remove?: typeof deleteBookingFlow;
  } = {},
): Promise<{ dropped: boolean; title: string | null }> {
  const held = (deps.take ?? takeChatRequest)(`max:${chatId}`);
  const flow = await (deps.load ?? loadBookingFlow)(chatId, 'max', pending);
  if (flow) await (deps.remove ?? deleteBookingFlow)(chatId, 'max', pending);
  const liveFlow = flow !== null && flow.started_at >= Date.now() - 30 * 60 * 1000;
  return { dropped: held !== null || liveFlow, title: flow?.tour?.title ?? held?.tourTitle ?? null };
}
