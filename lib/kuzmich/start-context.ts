/**
 * Бот Кузьмича открывается с контекстом: с какого тура или какой компании
 * пришёл турист (слово владельца 05.12: «мессенджеры, боты становятся одной из
 * функций экосистемы Ведар»).
 *
 * Повод. Со страницы тура и со страницы компании ссылка вела в бота голым
 * `?start=lead`: бот не знал, о каком туре речь, и начинал разговор с нуля.
 * На странице маршрута стояла ссылка с параметром запуска вида route_<id>,
 * который не разбирал никто, — объявленный параметр без потребителя (§10.09).
 *
 * Одна функция на оба мессенджера. Параметр запуска одинаков для Telegram и
 * MAX: его собирает сайт (`kuzmichTelegramHref`, `kuzmichMaxHref`) и разбирает
 * общий код ботов (`parseStartContext`). Своего формата у мессенджера нет.
 *
 * Формат — белый список, две формы:
 *   `tour_<номер тура>`      — тур по его номеру;
 *   `partner_<slug компании>` — компания по её адресу на витрине.
 *
 * Почему тур номером, а не адресом. Telegram принимает в параметре запуска до
 * 64 знаков из `[A-Za-z0-9_-]`. Адрес тура бывает до 80 знаков и длиннее
 * (`lib/text/slugify`, триггер 1114), а номер умещается всегда и уже стоит в
 * открытом адресе `/catalog/tours/<номер>`.
 *
 * Почему у компании адрес, а не id. Адрес компании и так открыт; её id нигде
 * на витрине не показан, и выносить его в ссылку незачем. Адрес, который в
 * параметр не укладывается (кириллица, длиннее предела), контекста не даёт:
 * ссылка остаётся обычной, с `?start=lead`. Это названный исход, а не поломка.
 *
 * В параметре нет персональных данных: ни имён, ни телефонов, ни id чата, ни
 * ключей заявок.
 *
 * Чужие параметры этот модуль не узнаёт и не трогает: `lead`, `op_…` (чат
 * кабинета партнёра), `om_…`, `sr_…`, `sq_…`, `link_…`, `adm_…`, `adt_…`,
 * `login-…`, шестизначные коды кабинета, `route_…`. Код кабинета собран из
 * `[A-HJ-NP-Z2-9]`, знака `_` в нём нет — спутать его с `tour_1` нельзя.
 *
 * Чистый модуль без базы и сети: его зовут и клиентские компоненты (ссылки),
 * и серверный код ботов (разбор). Поиск тура и компании по витрине —
 * отдельный серверный модуль.
 * Сторож: tests/unit/kuzmich-start-context.test.ts.
 */

/** Откуда пришёл турист. */
export type StartContext =
  | { kind: 'tour'; tourId: number }
  | { kind: 'partner'; slug: string };

/** Предел Telegram на параметр запуска; у MAX предел шире, берётся меньший. */
export const START_PARAM_MAX_LEN = 64;

export const TOUR_START_PREFIX = 'tour_';
export const PARTNER_START_PREFIX = 'partner_';

/** Параметр запуска без контекста — общий сценарий «оставить заявку». */
export const LEAD_START_PARAM = 'lead';

export const KUZMICH_TELEGRAM_BOT_URL = 'https://t.me/kuzmichai_bot';
export const KUZMICH_MAX_BOT_URL = 'https://max.ru/id4101147649_bot';

/** Номер тура: целое без ведущего нуля, не длиннее десяти цифр. */
const TOUR_ID_RE = /^[1-9][0-9]{0,9}$/;
/** Адрес компании: латиница в нижнем регистре и цифры, слова через один дефис. */
const PARTNER_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function tourParam(tourId: number): string | null {
  // Одно правило на сборку и разбор — вид номера. Ноль, отрицательное, дробное,
  // NaN и слишком большое число дают строку, которая под него не подходит.
  const id = String(tourId);
  return TOUR_ID_RE.test(id) ? `${TOUR_START_PREFIX}${id}` : null;
}

function partnerParam(slug: string): string | null {
  if (typeof slug !== 'string' || !PARTNER_SLUG_RE.test(slug)) return null;
  const param = `${PARTNER_START_PREFIX}${slug}`;
  return param.length <= START_PARAM_MAX_LEN ? param : null;
}

/**
 * Параметр запуска для контекста. `null` — контекст в параметр не
 * укладывается (нет номера, адрес не из разрешённых знаков или длиннее
 * предела): ссылка тогда идёт без контекста.
 */
export function startContextParam(context: StartContext | null | undefined): string | null {
  if (!context) return null;
  return context.kind === 'tour' ? tourParam(context.tourId) : partnerParam(context.slug);
}

/**
 * Контекст из параметра запуска. Узнаёт только две формы белого списка и
 * только целиком; всё остальное — `null`, и разбирать его будут свои
 * обработчики (привязка, вход, статус заявки) или обычное приветствие.
 */
export function parseStartContext(param: unknown): StartContext | null {
  if (typeof param !== 'string' || param.length === 0 || param.length > START_PARAM_MAX_LEN) return null;
  if (param.startsWith(TOUR_START_PREFIX)) {
    const id = param.slice(TOUR_START_PREFIX.length);
    return TOUR_ID_RE.test(id) ? { kind: 'tour', tourId: Number(id) } : null;
  }
  if (param.startsWith(PARTNER_START_PREFIX)) {
    const slug = param.slice(PARTNER_START_PREFIX.length);
    return PARTNER_SLUG_RE.test(slug) ? { kind: 'partner', slug } : null;
  }
  return null;
}

function botHref(botUrl: string, context: StartContext | null | undefined): string {
  return `${botUrl}?start=${startContextParam(context) ?? LEAD_START_PARAM}`;
}

/** Ссылка на бота Кузьмича в Telegram: с контекстом, если он укладывается в параметр, иначе общая. */
export function kuzmichTelegramHref(context?: StartContext | null): string {
  return botHref(KUZMICH_TELEGRAM_BOT_URL, context);
}

/** Ссылка на бота Кузьмича в MAX — тот же параметр, что у Telegram. */
export function kuzmichMaxHref(context?: StartContext | null): string {
  return botHref(KUZMICH_MAX_BOT_URL, context);
}
