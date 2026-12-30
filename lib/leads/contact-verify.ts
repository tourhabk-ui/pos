/**
 * lib/leads/contact-verify.ts — подтверждение контакта заявки с формы: правила
 * и тексты без базы и без сети. Запись и выдача заявки адресату —
 * `lib/leads/contact-verify-service.ts`.
 *
 * Правило владельца 11.12 (решение 1(b), «да» 14.12): форма заявки открыта без
 * входа, а после отправки турист подтверждает контакт кодом или ссылкой в
 * боте MAX или Telegram. Неподтверждённая заявка остаётся у администратора и
 * операторам не уходит: ни лично, ни в кабинет (`lib/leads/ownership`), ни
 * очередью добивки и передачей через сутки (`lib/leads/followup-scope`).
 *
 * Механика — та же, что у ссылки `sr_` запроса мест (lib/seat-requests) и
 * `sq_` переписки по заявке (lib/requests/request-chat): случайный ключ
 * 24 байта (32 знака base64url), в базе только его sha256, «Старт» бота с
 * `lv_<ключ>` или тот же текст, набранный в личном диалоге (web.max.ru не
 * кладёт ?start= в апдейт). Принимает ключ только заверенный апдейт бота.
 */

/** Префикс аргумента «Старт»: `lv_<ключ>` — lead verify. */
export const LEAD_VERIFY_START_PREFIX = 'lv_';

/** Сколько живёт ключ подтверждения. Неподтверждённая заявка остаётся у администратора и после. */
export const LEAD_VERIFY_TTL_DAYS = 7;

/** Каким ботом подтверждён контакт — значения CHECK миграции 1551. */
export type LeadVerifyChannel = 'max' | 'telegram';

/**
 * Как дверь записывает заявку: `required` — контакт введён в форму и ждёт
 * подтверждения; `max` / `telegram` — контакт взят из мессенджера (чат
 * Кузьмича после «Согласен»), заявка подтверждена при записи. Не задано —
 * как до 1551: дверь подтверждения не спрашивает.
 */
export type LeadContactVerify = 'required' | LeadVerifyChannel;

/**
 * Как записать заявку двери, которая просит подтверждения, по входу вызова
 * (lib/leads/entry-context — его ставит граница вызова, не клиент): чат
 * Кузьмича в Telegram или MAX — контакт из мессенджера после «Согласен»,
 * заявка подтверждена при записи. Прочие входы (MCP, A2A, Кузьмич на сайте,
 * вызов без входа) — `required`.
 */
export function contactVerifyForEntry(entry: string | null | undefined): LeadContactVerify {
  if (entry === 'kuzmich-tg') return 'telegram';
  if (entry === 'kuzmich-max') return 'max';
  return 'required';
}

/**
 * Заявка отпущена адресатам: подтверждения не требовала или уже подтверждена.
 * Без псевдонима — строка `leads` (как у `leadScopeCond`); с псевдонимом —
 * `leadReleasedSql('l')`.
 */
export function leadReleasedSql(alias = ''): string {
  const a = alias ? `${alias}.` : '';
  return `(${a}contact_verify_required IS NOT TRUE OR ${a}contact_verified_at IS NOT NULL)`;
}

export const LEAD_RELEASED_SQL = leadReleasedSql();

/**
 * Ключ из аргумента «Старт» или из набранного текста (`lv_…`, можно с
 * «/start »). Чужое и битое — null: дальше идут прочие ветки бота.
 */
export function leadVerifyTokenFromStart(arg: string): string | null {
  const t = arg.trim().replace(/^\/start(@\w+)?\s+/i, '');
  if (!t.startsWith(LEAD_VERIFY_START_PREFIX)) return null;
  const key = t.slice(LEAD_VERIFY_START_PREFIX.length);
  return /^[A-Za-z0-9_-]{32}$/.test(key) ? key : null;
}

/** Что получает форма после отправки: две ссылки и код, если ссылка не открылась. */
export interface LeadVerifyLinks {
  max_link: string;
  telegram_link: string;
  /** Тот же ключ текстом: отправить боту сообщением, если «Старт» не подставился. */
  code: string;
}

/**
 * Ссылки подтверждения. `maxBotLink` — https://max.ru/<бот> (lib/partners/
 * channel-link maxBot), `telegramBotUsername` — имя бота без @.
 */
export function leadVerifyLinks(token: string, maxBotLink: string, telegramBotUsername: string): LeadVerifyLinks {
  const arg = `${LEAD_VERIFY_START_PREFIX}${token}`;
  return {
    max_link: `${maxBotLink.replace(/\/$/, '')}?start=${arg}`,
    telegram_link: `https://t.me/${telegramBotUsername.replace(/^@/, '')}?start=${arg}`,
    code: arg,
  };
}

/** Заявка записана, а ключ подтверждения не создался: оператору она не ушла, и человеку это сказано. */
export const LEAD_VERIFY_NOT_ISSUED = 'Ссылка для подтверждения контакта не создалась, поэтому оператор заявку пока не видит — '
  + 'она у администратора Ведара. Отправьте её ещё раз через минуту.';

/** Исход подтверждения в боте. */
export type LeadVerifyResult =
  | { ok: true; already: boolean }
  | { ok: false; reason: 'not_found' | 'expired' | 'db_error' };

/** Ответ человеку в боте — один текст на MAX и Telegram. */
export function leadVerifyReplyText(r: LeadVerifyResult): string {
  if (r.ok) {
    return r.already
      ? 'Контакт по этой заявке уже подтверждён. Компания свяжется с вами по телефону из заявки.'
      : 'Спасибо, контакт подтверждён. Заявка передана, компания свяжется с вами по телефону из заявки.';
  }
  switch (r.reason) {
    case 'not_found': return 'Заявка по этой ссылке не найдена. Если вы её отправляли, оставьте заявку на сайте ещё раз.';
    case 'expired': return 'Ссылка подтверждения устарела. Оставьте заявку на сайте ещё раз, и придёт новая.';
    case 'db_error': return 'Не удалось подтвердить: база не ответила. Попробуйте через минуту.';
  }
}

/** Строка для ответа MCP: человеку нужно подтвердить контакт, иначе заявка у менеджера. */
export function leadVerifyAgentLine(links: LeadVerifyLinks | null): string {
  if (!links) return '';
  return ' Заявка уйдёт компании только после того, как человек подтвердит контакт в боте Ведара: '
    + `ссылка в MAX ${links.max_link} или в Telegram ${links.telegram_link} `
    + `(если «Старт» не подставил код, отправить боту сообщение ${links.code}). `
    + `Ссылка действует ${LEAD_VERIFY_TTL_DAYS} дней. До подтверждения заявку видит только менеджер Ведара.`;
}
