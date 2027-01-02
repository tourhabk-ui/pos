/**
 * Подпись и срок кнопок-записей в чатах MAX и Telegram (план CRM в
 * мессенджере, PR1; слово владельца 02.11: «кнопки записи живут 3 дня»).
 *
 * Кнопка, которая что-то меняет (ответ на заявку, дата, задача, черновик,
 * бронь), получает хвост `~<срок>~<подпись>`:
 *   срок    — минуты эпохи base36, до которых кнопка действует (3 суток);
 *   подпись — 8 символов base64url от HMAC-SHA256(ключ, payload~срок).
 * Хвост — 15 байт; payload с хвостом не длиннее 64 байт (лимит callback_data
 * Telegram). Кнопка длиннее лимита не подписывается — сторож теста проверяет,
 * что таких среди кнопок-записей нет, кроме «Освободить» жилья (61 байт),
 * у которой право проверяет запись по чату.
 *
 * Подпись не заменяет проверку права: чей чат и чей предмет по-прежнему
 * решают сервисы по чату сообщения с кнопкой. Она закрывает две дыры:
 * старую кнопку (через неделю «Подтвердить» сработал бы) и payload,
 * собранный руками.
 *
 * Вебхуки снимают хвост ДО разбора (`unwrapPress`): обработчики видят прежний
 * payload и ничего о подписи не знают.
 *
 * Ключ — CALLBACK_SIGNING_SECRET, иначе секрет вебхука MAX/Telegram, иначе
 * токен бота. Ключа нет (тесты, локально) — кнопки без хвоста, проверка
 * пропускает: подпись нечем ни поставить, ни проверить.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

export const WRITE_BUTTON_TTL_MS = 3 * 24 * 60 * 60 * 1000;
export const CALLBACK_MAX_BYTES = 64;
const SEP = '~';
const MAC_LEN = 8;

/**
 * Неподписанные кнопки-записи, разосланные до выката подписи, принимаются
 * до этой даты (выкат + 3 дня — тот же срок, что у подписанных).
 */
export const LEGACY_UNSIGNED_UNTIL_MS = Date.parse('2026-11-05T12:00:00Z');

function legacyUntilMs(): number {
  const v = Number(process.env.CALLBACK_LEGACY_UNTIL_MS);
  return Number.isFinite(v) && v > 0 ? v : LEGACY_UNSIGNED_UNTIL_MS;
}

/** Кнопки-записи: всё, что меняет данные. Чтение и листание не подписываются. */
const WRITE_PATTERNS: readonly RegExp[] = [
  /^ia:/, // ответ на заявку (#2931)
  /^oc:y:/, // «Да» под вопросом брони/заявки
  /^oc:r[a-z]:/, // причина под вопросом «Отказ» по заявке — она же «Да» (этап 3а)
  /^od:o:/, // «Открыть» даты
  /^cb:g:[mdeo]$/, // время сводки
  /^cb:[dzkr]:/, // задача, звонок, напоминание
  /^cb:v:[az]:/, // машина на линию / с линии
  /^cb:w:[ock]:/, // открыть дату / начать закрытие; «как вы выезжаете» тура (#3476)
  /^cb:e:[stc]:/, // черновик тура: сохранить, выбрать тур, создать
  /^cb:u:[ps]:/, // опубликовать / снять тур
  /^cb:b:s:/, // черновик гида: записать
  /^cb:p:[an]:/, /^cb:p:y$/, // команда
  /^cb:q:[aft]:/, // документ гида
  /^cb:mc:s:/, // письмо с данными выезда для МЧС: «Да, отправить»
  /^cb:mv:[gcf]:/, // перенос выезда: отправить туристам, подтвердить дату (#5013)
  /^cb:cl:[rkvo]:/, // закрыть даты: причина, «Закрыть…», «Открыть снова» (#5013)
  /^sh:/, // «Занять места» / «Освободить» (PR4)
  /^rd:s:/, // «Отправить» ответ клиенту по заявке
  /^cv:s:/, // «Отправить» ответ туристу в чате Ведара
  /^ss:[yv]:/, // стоп-продажа: «Да» закрыть / снять (PR5)
  /^ad:[kvlyntcq]:/, // администратор в MAX: отметка заявки, «Да», «Не надо», выбор тура, «Оператор подтвердил» (фаза 2), «Взял» в очереди (3б)
  /^mw:/, // «Написать оператору» под «Моей поездкой»: подключает чат клиента к заявке (#2970)
  /^mp:/, // выбор даты под «Изменить дату»: меняет дату заявки или шлёт просьбу оператору (#2970)
  /^mx:/, // «Да» под «Отменить заявку»: отменяет заявку или шлёт просьбу оператору (1427)
  /^oq:[yn]:/, // «Беру» / «Не могу» на вопрос Ведара другой компании после отказа (1433, этап 4б)
  /^lc:y:/, /^lc:n$/, // «Согласен» / «Не надо» под согласием на данные у заявки из Telegram (06.12, ревью безопасности #4204)
];

/** «Освободить» жилья не помещается в лимит с хвостом — см. шапку. */
const UNSIGNABLE: readonly RegExp[] = [/^cb:b:r:/];

/**
 * Запись ли это. Сравнение — без учёта регистра (ревью #3497): разбор
 * кабинета приводит payload к нижнему регистру (`parseCabinetPress`), и
 * `cb:W:k:a:77` без хвоста иначе прошёл бы мимо подписи и срока, а разобрался
 * бы записью. Подписанный payload в другом регистре не совпадёт с подписью.
 */
export function isWritePayload(payload: string): boolean {
  const p = payload.toLowerCase();
  return WRITE_PATTERNS.some((re) => re.test(p));
}

function unsignable(payload: string): boolean {
  const p = payload.toLowerCase();
  return UNSIGNABLE.some((re) => re.test(p));
}

function signingKey(): string | null {
  const e = process.env;
  return e.CALLBACK_SIGNING_SECRET || e.MAX_WEBHOOK_SECRET || e.TELEGRAM_WEBHOOK_SECRET
    || e.TELEGRAM_BOT_TOKEN || e.MAX_BOT_TOKEN || null;
}

function mac(key: string, body: string): string {
  return createHmac('sha256', key).update(body).digest('base64url').slice(0, MAC_LEN);
}

/** Подписать кнопку-запись. Чтение, ключа нет или не влезает — как было. */
export function signPayload(payload: string, nowMs: number = Date.now()): string {
  if (!isWritePayload(payload) || unsignable(payload)) return payload;
  if (payload.includes(SEP)) return payload;
  const key = signingKey();
  if (!key) return payload;
  const exp = Math.ceil((nowMs + WRITE_BUTTON_TTL_MS) / 60000).toString(36);
  const body = `${payload}${SEP}${exp}`;
  const signed = `${body}${SEP}${mac(key, body)}`;
  return Buffer.byteLength(signed) <= CALLBACK_MAX_BYTES ? signed : payload;
}

export type PressVerdict =
  | { ok: true; payload: string }
  | { ok: false; reason: 'expired' | 'forged' };

export const EXPIRED_TEXT = 'Кнопка устарела (кнопки действуют 3 дня). Ничего не изменил — откройте свежую карточку.';
export const FORGED_TEXT = 'Кнопку не удалось проверить. Ничего не изменил.';

/** Снять и проверить хвост. Чужие для подписи payload проходят как есть. */
export function unwrapPress(raw: string, nowMs: number = Date.now()): PressVerdict {
  const parts = raw.split(SEP);
  const key = signingKey();
  if (parts.length === 1) {
    if (!key || !isWritePayload(raw) || unsignable(raw)) return { ok: true, payload: raw };
    return nowMs <= legacyUntilMs() ? { ok: true, payload: raw } : { ok: false, reason: 'expired' };
  }
  if (parts.length !== 3 || !key) return { ok: false, reason: 'forged' };
  const [payload, exp, sig] = parts as [string, string, string];
  const want = mac(key, `${payload}${SEP}${exp}`);
  const a = Buffer.from(sig);
  const b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: 'forged' };
  const expMs = parseInt(exp, 36) * 60000;
  if (!Number.isFinite(expMs) || nowMs > expMs) return { ok: false, reason: 'expired' };
  return { ok: true, payload };
}

export function pressRefusalText(reason: 'expired' | 'forged'): string {
  return reason === 'expired' ? EXPIRED_TEXT : FORGED_TEXT;
}
