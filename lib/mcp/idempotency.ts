/**
 * lib/mcp/idempotency.ts — повтор заявки по ключу агента (#4466).
 *
 * Агент не получил ответа (таймаут, обрыв) и зовёт инструмент заново. До этого
 * дня каждый вызов давал новый черновик с новой ссылкой: у человека в чате
 * оказывались две ссылки на одну заявку, и нажать он мог обе. С
 * `idempotency_key` повтор возвращает тот же черновик и ту же ссылку.
 *
 * Правила:
 *  - ключ необязателен: без него всё как прежде;
 *  - ключ опознаёт заявку только вместе с инструментом и телефоном. Ключ
 *    придумывает агент, и «booking-gorely-2027-07-15» придумают двое: по
 *    одному ключу второй получил бы ссылку на чужую заявку с чужим именем;
 *  - тот же ключ с другими данными — отказ словами, а не молчаливая подмена:
 *    повтор обязан быть повтором, у исправленной заявки — новый ключ;
 *  - текст заявки сам по себе ничего не решает: одинаковые слова у разных
 *    людей и у разных ключей — разные заявки (подсказки Кузьмича дают
 *    одинаковый текст).
 *
 * Токен ссылки у заявки с ключом выводится из ключа (HMAC с солью сервера), а
 * не случаен: в базе лежит только его sha256, и вернуть прежнюю ссылку иначе
 * было бы нечем. Без соли токен не вычислить; тот, кто прислал ключ и телефон,
 * и так автор этой заявки. Ключ короче 16 знаков не принимается — короткий
 * подбирается, а по ответу было бы видно, просил ли что-то владелец номера.
 *
 * Срок — у строки черновика (lib/mcp/pending-request): час до отправки, сутки
 * после неё. Дальше тот же ключ — новая заявка.
 */
import { createHash, createHmac } from 'node:crypto';

/** Имя поля у шести заявок. */
export const IDEMPOTENCY_ARG = 'idempotency_key';
export const IDEMPOTENCY_MIN_CHARS = 16;
export const IDEMPOTENCY_MAX_CHARS = 128;

export type IdempotencyKey = { kind: 'none' } | { kind: 'ok'; key: string } | { kind: 'bad' };

/** Пустая строка — «поля нет»: так модели заполняют ненужное. Прочее негодное — отказ, а не молчание. */
export function readIdempotencyKey(raw: unknown): IdempotencyKey {
  if (raw === undefined || raw === null) return { kind: 'none' };
  if (typeof raw !== 'string') return { kind: 'bad' };
  const key = raw.trim();
  if (key === '') return { kind: 'none' };
  return key.length >= IDEMPOTENCY_MIN_CHARS && key.length <= IDEMPOTENCY_MAX_CHARS && /^[\x21-\x7E]+$/.test(key)
    ? { kind: 'ok', key }
    : { kind: 'bad' };
}

/** Значения в одном виде: число и та же цифра строкой, порядок полей — не разница. */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return Object.fromEntries(Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => [k, canonical(o[k])]));
  }
  return typeof v === 'string' ? v.trim() : String(v);
}

export interface RequestIdentity {
  /** Токен ссылки /confirm — один на ключ, инструмент и телефон. */
  token: string;
  /** Отпечаток данных заявки: по нему повтор отличается от другой заявки под тем же ключом. */
  fingerprint: string;
}

/** null — соли нет: опознать повтор нечем, и вызывающий обязан это сказать. */
export function requestIdentity(p: {
  tool: string; key: string; phone: string; args: Record<string, unknown>; planRevision: string | null; isSelf: boolean;
}): RequestIdentity | null {
  const salt = process.env.MCP_HASH_SALT || null;
  if (!salt) return null;
  const mac = (label: string, value: unknown) =>
    createHmac('sha256', salt).update(`${label}\n${JSON.stringify(canonical(value))}`).digest();
  const args = Object.fromEntries(Object.entries(p.args).filter(([k]) => k !== IDEMPOTENCY_ARG && k !== 'consent' && k !== 'phone'));
  return {
    token: mac('mcp-idempotency-token:v1', [p.tool, p.key, p.phone, p.isSelf]).subarray(0, 24).toString('base64url'),
    fingerprint: mac('mcp-idempotency-data:v1', [args, p.planRevision ?? '']).toString('hex'),
  };
}

/** Короткая метка ключа для предмета заявки у стража записи: сам ключ дальше черновика не идёт. */
export function idempotencyMark(key: string): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 16);
}

export const BAD_IDEMPOTENCY_KEY_TEXT =
  `idempotency_key — строка ${IDEMPOTENCY_MIN_CHARS}–${IDEMPOTENCY_MAX_CHARS} знаков без пробелов, лучше UUID. Заявка не создана: исправьте ключ или не передавайте его. `
  + `EN: idempotency_key must be ${IDEMPOTENCY_MIN_CHARS}–${IDEMPOTENCY_MAX_CHARS} printable characters without spaces, preferably a UUID. No request was created.`;

export const IDEMPOTENCY_KEY_REUSED_TEXT =
  'С этим idempotency_key уже есть заявка с другими данными — новая не создана. Повтор той же заявки: пришлите те же данные. Другая или исправленная заявка: новый idempotency_key. '
  + 'EN: This idempotency_key was already used with different data; no new request was created. To retry, send the same data; for a different request use a new key.';

/** Повтор, пока черновик ждёт человека. */
export const IDEMPOTENT_REPEAT_NOTE = 'Это повтор по idempotency_key: черновик и ссылка те же, второй заявки нет; срок ссылки — от первого вызова. Истечёт — повтори ещё раз, соберётся новый черновик.';

/** Повтор после того, как человек нажал «Отправить». */
export function idempotentSettledText(state: 'sent' | 'unconfirmed', url: string): string {
  return state === 'sent'
    ? `Повтор по idempotency_key: человек уже отправил эту заявку, вторая не создана. Страница заявки та же: ${url}. `
      + 'Ключ статуса показан человеку при отправке — спросите его. Другая заявка — с новым idempotency_key. '
      + 'EN: Already sent by the person; no second request was created. For another request use a new idempotency_key.'
    : `Повтор по idempotency_key: человек уже нажал «Отправить», но записана ли заявка, пока не подтверждено. Вторая не создана. Подождите минуту и повторите с тем же ключом. Страница заявки: ${url}. `
      // Исход может так и остаться неизвестным, а ключ занят сутки после нажатия: без этой строки агент повторял бы вызов весь день.
      + 'Ответ тот же и через несколько минут — исход остался неизвестным: ключ занят около суток после нажатия. Новая заявка — с новым idempotency_key; прежняя могла дойти до адресата, скажите это человеку. '
      + 'EN: The person has pressed Send, but the request is not confirmed as recorded yet. No second request was created; retry in a minute with the same key. '
      + 'If the answer is still the same after a few minutes, the outcome stays unknown and the key is held for about a day after the press: use a new idempotency_key for a new request and tell the person the earlier one may have reached the recipient.';
}
