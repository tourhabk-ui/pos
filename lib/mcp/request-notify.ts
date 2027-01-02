/**
 * Уведомление агенту об изменении заявки (слово владельца 29.10: «делай, я
 * не знал про эту дыру»). Подписка при создании заявки и сверка по
 * расписанию; объявление — lib/mcp/request-notify-schema, отправка —
 * lib/mcp/notify-send, хранение — миграция 1348.
 *
 * ── Почему сверка, а не подвязка к дверям ──────────────────────────────────
 * Лиды меняют десять файлов, брони — двадцать один, а «нет ответа» у запроса
 * мест наступает по часам без единой записи в базу. Подвязка к каждой двери
 * молча пропускала бы новую. Сверка — единственный производитель, который
 * видит всё, что видит get_request_status, потому что она и есть тот же
 * читатель: вид заявки собирает та же buildRequestView, сравнивается с
 * последним доставленным снимком, разница уходит POST'ом.
 *
 * ── Исходы прогона — три, не два (§4.0) ────────────────────────────────────
 * - ok: база прочиталась, каждая отправка получила исход. Отказ приёмника
 *   (сеть, таймаут, TLS, DNS, коды HTTP) — исход ЭТОГО приёмника: попытка
 *   засчитывается, дальше график повторов. Вывод «это наша сеть» из отказов
 *   чужих адресов не делается: адреса выбирает чужой человек, и два хоста,
 *   глотающих TCP, держали бы красным всё сердцебиение safety-кронов 90 дней
 *   (критика 29.10).
 * - no_encryption: живые подписки есть, а ENCRYPTION_KEY не задан — «не
 *   смог», подписки не трогаются (это не вина приёмников).
 * - db_error: SQL упал — SQLSTATE в лог и в ответ.
 *
 * Внутри «ok» — признак молчания нашей сети (поле stall, ревью 29.10): чужие
 * отказы сердцевину не красят, но если с начала сетевых отказов у приёмников,
 * принимавших раньше, не доставлено ничего никому, прогон пишется partial и
 * его серию называет Watchdog. Различить «наша сеть» и «общий сбой этих
 * приёмников» отсюда нельзя, и тревога так и говорит.
 *
 * ── Что уходит наружу ──────────────────────────────────────────────────────
 * Тело — состояние, даты, тур из каталога, число человек, тексты
 * get_request_status. Имени, телефона, комментария, направления, набранного
 * человеком, номеров лида и брони, страницы с ключом — нет. Ключа статуса в
 * теле нет: им же человек подтверждает согласие на обработку ПД, а тело
 * оседает в логах чужих прокси.
 *
 * В лог — `ref` и хост, без пути и query (там бывают токены приёмника). В
 * ответ крона (он печатается в публичный лог Actions) — только числа и
 * машинные коды, никогда текст ошибки: в нём бывает хост приёмника.
 */

import { createHash, randomBytes } from 'node:crypto';
import { pool } from '@/lib/db-pool';
import { decryptBound, encryptBound, hasEncryptionKey } from '@/lib/encryption';
import { logText } from '@/lib/log/log-text';
import {
  REQUEST_STATUS_BY_KEY_IDS_SQL, buildRequestView, catalogTourOf, issueRequestKey, issueRequestKeyRecord, keyLine, shownAnswerRef, type ShownAnswerRef,
  type IssuedRequestKey, type RequestCore, type RequestKeyTarget, type StatusRow,
} from '@/lib/mcp/request-status';
import { markShownRef } from '@/lib/requests/answer-notice-mark';
import type { RequestKind, RequestState } from '@/lib/mcp/request-status-schema';
import {
  NOTIFY_CHANGED_FIELDS, NOTIFY_DISABLED_REASONS, NOTIFY_HOW_TO_VERIFY, NOTIFY_MAX_FAILURES, NOTIFY_RESPONSE_RULES,
  type NotifyChangedField, type NotifyDisabledReason,
} from '@/lib/mcp/request-notify-schema';
import { NOTIFY_USER_AGENT, postSigned, signWebhook, type SendFn, type SendOutcome } from '@/lib/mcp/notify-send';
import { checkNotifyUrlShape } from '@/lib/security/notify-url-shape';

/** После скольких неудач подряд подписка отключается — число живёт рядом с текстом правила (request-notify-schema). */
export { NOTIFY_MAX_FAILURES };
/** Повтор: 30 мин × 2^(неудач−1), не больше 16 ч: +30 м, +1 ч, +2 ч, +4 ч, +8 ч, +16 ч. */
export const NOTIFY_RETRY_BASE_MIN = 30;
export const NOTIFY_RETRY_CAP_MIN = 960;
/**
 * Допуск срока повтора — полшага расписания. Срок ставится по часам неудачи,
 * а этот шаг идёт последним из тринадцати в сердцевине: его начало от прогона к
 * прогону плавает на минуты. Без допуска повтор «через 30 минут» почти всегда
 * уезжал на прогон позже — 60/90/150… вместо 30/60/120… (ревью 29.10). С
 * допуском в полшага повтор идёт в прогон, ближайший к сроку.
 */
export const NOTIFY_DUE_SLACK_MIN = NOTIFY_RETRY_BASE_MIN / 2;
/** Бюджеты прогона: всего отправок, на хост за прогон, на хост за сутки (подписок с попыткой), время. */
export const NOTIFY_RUN_SEND_BUDGET = 30;
export const NOTIFY_HOST_RUN_BUDGET = 3;
export const NOTIFY_HOST_DAY_BUDGET = 60;
/** После этого срока новые отправки не начинаются (шаг workflow ждёт 60 с, попытка — до 10 с). */
export const NOTIFY_RUN_TIME_BUDGET_MS = 45_000;
/** Сколько хостов обслуживается одновременно; на хост — одна отправка за раз. */
export const NOTIFY_HOST_WORKERS = 5;
/** Отключённая подписка удаляется через столько дней (152-ФЗ, ст. 5 ч. 7: хост бывает личным доменом). */
export const NOTIFY_RETENTION_DAYS = 30;

const LOG = '[agent-notify]';

function sha256(v: string): string {
  return createHash('sha256').update(v, 'utf8').digest('hex');
}

function sqlstate(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : 'none';
}

// ── Снимок и отпечаток ─────────────────────────────────────────────────────

/** Что сверка сравнивает: ровно NOTIFY_CHANGED_FIELDS. Тур — только из каталога. */
export interface NotifySnapshot {
  state: RequestState;
  date: string | null;
  alt_date: string | null;
  tour: string | null;
  participants: number | null;
}

export function snapshotOf(core: RequestCore, catalogTour: string | null): NotifySnapshot {
  return { state: core.state, date: core.date, alt_date: core.alt_date, tour: catalogTour, participants: core.participants };
}

export function fingerprintOf(s: NotifySnapshot): string {
  return sha256(JSON.stringify(NOTIFY_CHANGED_FIELDS.map((f) => s[f] ?? null)));
}

/** Что изменилось; прошлого снимка нет — изменилось всё (неизвестно, что было). */
export function changedFields(prev: NotifySnapshot | null, cur: NotifySnapshot): NotifyChangedField[] {
  if (!prev) return [...NOTIFY_CHANGED_FIELDS];
  return NOTIFY_CHANGED_FIELDS.filter((f) => (prev[f] ?? null) !== (cur[f] ?? null));
}

/**
 * webhook-id: повтор того же снимка — тот же id (приёмник отсечёт дубль);
 * следующая доставка — новый id, даже если снимок вернулся к прежнему (A→B→A:
 * перенос туда и обратно, ручные статусы в любом порядке — критика 29.10).
 * `seq` — номер доставки (delivered_count + 1).
 */
export function eventId(ref: string, seq: number, fingerprint: string): string {
  return `evt_${sha256(`${ref}:${seq}:${fingerprint}`).slice(0, 32)}`;
}

export interface RequestNotification {
  type: 'request.updated';
  ref: string;
  kind: RequestKind;
  tool: string;
  state: RequestState;
  previous_state: RequestState | null;
  changed: NotifyChangedField[];
  human: string;
  next: string;
  date: string | null;
  previous_date: string | null;
  requested_date: string | null;
  alt_date: string | null;
  tour: string | null;
  participants: number | null;
  observed_at: string;
  reason: 'baseline_unknown' | null;
  hint: string;
}

/** Тело уведомления — поимённо, без ПД by construction: полей для них нет. */
export function buildNotification(a: {
  ref: string; tool: string; core: RequestCore; snapshot: NotifySnapshot; previous: NotifySnapshot | null; observedAt: Date;
}): RequestNotification {
  return {
    type: 'request.updated',
    ref: a.ref,
    kind: a.core.kind,
    tool: a.tool,
    state: a.snapshot.state,
    previous_state: a.previous?.state ?? null,
    changed: changedFields(a.previous, a.snapshot),
    human: a.core.human,
    next: a.core.next,
    date: a.snapshot.date,
    previous_date: a.previous?.date ?? null,
    requested_date: a.core.requested_date,
    alt_date: a.snapshot.alt_date,
    tour: a.snapshot.tour,
    participants: a.snapshot.participants,
    observed_at: a.observedAt.toISOString(),
    reason: a.previous ? null : 'baseline_unknown',
    hint: 'Подробности — get_request_status с ключом статуса этой заявки.',
  };
}

// ── Подписка при создании заявки ────────────────────────────────────────────

export type SubscribeOutcome =
  | { ok: true; ref: string; signingKey: string }
  | { ok: false; reason: 'no_encryption' | 'db_error' | 'no_key' | 'unproven_host' };

/**
 * Сколько подписок за неделю заводится на приёмник, который ещё ни разу не
 * принял уведомления (#5113). Первое принятое уведомление — доказательство, что адрес живой и
 * ждёт нас; до него чужой сайт нельзя завалить подписками. Проверочный запрос
 * при регистрации не шлём: он сломал бы агентов, чей приёмник включается позже.
 */
export const NOTIFY_UNPROVEN_HOST_MAX = 20;

export const HOST_PROOF_SQL = `
  SELECT COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '7 days')::int AS recent,
         COALESCE(BOOL_OR(delivered_count > 0), FALSE) AS proven
    FROM agent_request_notify
   WHERE url_host = $1::varchar`;

const SNAPSHOT_SET = `last_state = $2::varchar, last_date = $3::date, last_alt_date = $4::date,
       last_tour = $5::varchar, last_participants = $6::int, last_fingerprint = $7::char(64)`;

/**
 * База отсчёта: что знала заявка в момент подписки — тем же читателем. Отказ
 * не роняет ответ (заявка, ключ и подписка уже есть): строка в лог, а первый
 * прогон сверки пошлёт текущее с reason baseline_unknown — честное «не знаю,
 * что было до», а не молчаливый пропуск изменения.
 */
async function recordBaseline(notifyId: string, keyId: string): Promise<boolean> {
  try {
    const { rows } = await pool.query<StatusRow>(REQUEST_STATUS_BY_KEY_IDS_SQL, [[keyId]]);
    const row = rows[0];
    if (!row) {
      console.error(`${LOG} база отсчёта не записана: ключ не прочитан`);
      return false;
    }
    const snap = snapshotOf(buildRequestView(row, Date.now()), catalogTourOf(row));
    await pool.query(
      `UPDATE agent_request_notify SET baseline_at = NOW(), ${SNAPSHOT_SET} WHERE id = $1::uuid`,
      [notifyId, snap.state, snap.date, snap.alt_date, snap.tour, snap.participants, fingerprintOf(snap)],
    );
    return true;
  } catch (err) {
    console.error(`${LOG} база отсчёта не записана: SQLSTATE=${sqlstate(err)}`);
    return false;
  }
}

/**
 * Завести подписку на уже выданный ключ — вторым запросом: ключ статуса не
 * зависит от подписки (критика 29.10). Сбой здесь — заявка и ключ остаются,
 * агент слышит «уведомления не заведены» и опрашивает.
 */
export async function subscribeNotify(key: IssuedRequestKey, rawUrl: string): Promise<SubscribeOutcome> {
  const shape = checkNotifyUrlShape(rawUrl);
  if (!shape.ok || !key.keyId) {
    console.error(`${LOG} подписка не заведена: ${shape.ok ? 'нет строки ключа' : 'адрес не прошёл проверку формы'}`);
    return { ok: false, reason: 'no_key' };
  }
  if (!hasEncryptionKey()) {
    console.error(`${LOG} подписка не заведена: ENCRYPTION_KEY не задан`);
    return { ok: false, reason: 'no_encryption' };
  }
  const ref = `nr_${randomBytes(16).toString('base64url')}`;
  const signingKey = `whsec_${randomBytes(32).toString('base64')}`;
  const urlEnc = encryptBound(shape.url.toString(), ref);
  const keyEnc = encryptBound(signingKey, ref);
  if (!urlEnc || !keyEnc) {
    console.error(`${LOG} подписка не заведена: шифрование не удалось`);
    return { ok: false, reason: 'no_encryption' };
  }
  let notifyId: string;
  try {
    const proof = (await pool.query<{ recent: number; proven: boolean }>(HOST_PROOF_SQL, [shape.host])).rows[0];
    if (proof && !proof.proven && proof.recent >= NOTIFY_UNPROVEN_HOST_MAX) {
      console.error(`${LOG} подписка не заведена: приёмник host=${logText(shape.host, 253)} не принял ни одного уведомления, подписок за неделю ${proof.recent}`);
      return { ok: false, reason: 'unproven_host' };
    }
    const { rows } = await pool.query<{ id: string }>(
      // Срок — ровно срок ключа, из его строки (не через JS Date: тот теряет
      // микросекунды, и подписка истекала бы раньше ключа).
      `INSERT INTO agent_request_notify (key_id, ref, url_enc, url_host, secret_enc, expires_at)
       VALUES ($1::uuid, $2::varchar, $3::text, $4::varchar, $5::text,
               (SELECT k.expires_at FROM agent_request_keys k WHERE k.id = $1::uuid))
       RETURNING id::text AS id`,
      [key.keyId, ref, urlEnc, shape.host, keyEnc],
    );
    if (!rows[0]) throw Object.assign(new Error('нет строки'), { code: 'P0002' });
    notifyId = rows[0].id;
  } catch (err) {
    console.error(`${LOG} подписка не заведена: SQLSTATE=${sqlstate(err)}`);
    return { ok: false, reason: 'db_error' };
  }
  await recordBaseline(notifyId, key.keyId);
  console.info(`${LOG} подписка ${ref} host=${logText(shape.host, 253)}`);
  return { ok: true, ref, signingKey };
}

/**
 * Когда придёт уведомление — словами рода заявки. У жилья меняется только
 * состояние: ответ хозяина кнопкой или вышедший срок (дат и тура сверка у неё
 * не меняет). Сообщение хозяина в переписке состояние меняет только после
 * вышедшего срока — снимает «не ответил»; до срока уведомления о нём нет, и
 * об этом сказано: молчание приёмника не значит «хозяин не ответил» (ревью #4497).
 */
const NOTIFY_WHEN: Record<'request' | 'stay', string> = {
  request: ' На notify_url придёт POST с JSON, когда изменятся состояние, дата, предложенная дата, тур или число человек.',
  stay: ' На notify_url придёт POST с JSON, когда владелец ответит кнопкой («свободно», «занято», «позвоню сам») или не ответит в срок.'
    + ' О сообщении владельца в переписке уведомление придёт, только если срок уже вышел: «не ответил» снимается. До срока о нём не сообщаем; слова владельца — в partner_messages у get_request_status.',
};

/** Хвост ответа пишущего инструмента про уведомления. */
export function notifyLine(o: SubscribeOutcome, kind: 'request' | 'stay' = 'request'): string {
  if (!o.ok && o.reason === 'unproven_host') {
    return ` Уведомления об этой заявке не заведены: ваш приёмник ещё не принял ни одного уведомления, а подписок на него за неделю уже ${NOTIFY_UNPROVEN_HOST_MAX}. Предел снимется, когда приёмник примет первое уведомление, а если все подписки уже отключены — через неделю после них. Заявка создана; о переменах узнавайте опросом get_request_status.`;
  }
  if (!o.ok) {
    return ' Уведомления об изменении заявки не заведены: сбой на стороне Ведара. Заявка создана; о переменах узнавайте опросом get_request_status.';
  }
  return ` Уведомления об изменении заявки: номер подписки ${o.ref}; ключ подписи ${o.signingKey} — показан один раз. Это секрет вашего сервера, не сообщение человеку: сохраните его на сервере приёмника, человеку не показывайте и не публикуйте.`
    + NOTIFY_WHEN[kind]
    + ` ${NOTIFY_HOW_TO_VERIFY}`
    + ' Сверка идёт по расписанию примерно раз в 30 минут, срок не гарантирован — задержка бывает часами; get_request_status отвечает сразу.'
    + ` ${NOTIFY_RESPONSE_RULES}`
    + ' Подписка живёт столько же, сколько ключ статуса (90 дней). В теле нет ни ключа статуса, ни имени и телефона.';
}

/** Переписка с адресатом заявки (1350): что ключ открывает и что хвост ответа обещает. */
export interface KeyChat {
  /** Ключ откроет переписку — только у НОВОЙ заявки (ключ повтора — только статус). */
  opensChat?: boolean;
  /** Хвост обещает переписку — и у повтора: ответ на повтор тот же (анти-оракул 29.09). */
  offersChat?: boolean;
  /**
   * Выданный ключ и исход подписки — структурным итогом вызова (08.11, ревью
   * MCP): агенту не нужно вынимать ключ регуляркой из текста.
   */
  onIssued?: (r: { key: string | null; notify: SubscribeOutcome | null }) => void;
}

/**
 * Ключ статуса и, если агент оставил адрес, подписка — хвост ответа целиком.
 * Без адреса — прежний путь без изменений.
 */
export async function issueKeyWithNotify(
  target: RequestKeyTarget, toolName: string, notifyUrl: string | undefined, kind: 'request' | 'stay' = 'request',
  chat: KeyChat = {},
): Promise<string> {
  const opts = { opensChat: chat.opensChat === true };
  const offers = chat.offersChat === true;
  if (!notifyUrl) {
    const key = await issueRequestKey(target, toolName, opts);
    chat.onIssued?.({ key, notify: null });
    return keyLine(key, kind, offers);
  }
  const issued = await issueRequestKeyRecord(target, toolName, opts);
  if (!issued) {
    chat.onIssued?.({ key: null, notify: { ok: false, reason: 'no_key' } });
    return `${keyLine(null, kind, offers)} Уведомления не заведены: без ключа статуса подписки нет.`;
  }
  const sub = await subscribeNotify(issued, notifyUrl);
  chat.onIssued?.({ key: issued.key, notify: sub });
  return keyLine(issued.key, kind, offers) + notifyLine(sub, kind);
}

// ── Сверка (крон) ───────────────────────────────────────────────────────────

interface LiveRow {
  id: string;
  key_id: string;
  ref: string;
  url_host: string;
  created_at: Date | string;
  baseline_at: Date | string | null;
  last_state: string | null;
  last_date: string | null;
  last_alt_date: string | null;
  last_tour: string | null;
  last_participants: number | null;
  last_fingerprint: string | null;
  delivered_count: number;
  attempts: number;
  next_attempt_at: Date | string | null;
}

interface ClaimedRow { id: string; url_enc: string | null; secret_enc: string | null; delivered_count: number }

export const EXPIRE_SQL = `
  UPDATE agent_request_notify
     SET disabled_at = NOW(), disabled_reason = 'expired', url_enc = NULL, secret_enc = NULL, claimed_until = NULL
   WHERE disabled_at IS NULL AND expires_at <= NOW()`;

/** Удаление отключённых через срок; disabled_reason возвращается для счёта до удаления. */
export const RETENTION_SQL = `
  DELETE FROM agent_request_notify
   WHERE disabled_at IS NOT NULL AND disabled_at < NOW() - ($1::int * INTERVAL '1 day')
  RETURNING disabled_reason`;

export const LIVE_SQL = `
  SELECT id::text, key_id::text, ref, url_host, created_at, baseline_at, last_state,
         last_date::text AS last_date, last_alt_date::text AS last_alt_date, last_tour, last_participants,
         last_fingerprint, delivered_count, attempts, next_attempt_at
    FROM agent_request_notify
   WHERE disabled_at IS NULL AND expires_at > NOW()
     AND (claimed_until IS NULL OR claimed_until < NOW())`;

/**
 * Только подписки названных ключей — внеочередная сверка одной заявки сразу
 * после ответа оператора (план «после отказа», 2б): крон ходит часами, а
 * человеку без чата ответ должен уйти сейчас. Тот же захват (CLAIM_SQL), что у
 * крона, — двойной отправки нет.
 */
export const LIVE_BY_KEYS_SQL = `${LIVE_SQL}
     AND key_id = ANY($1::uuid[])`;

/** Подписок хоста с попыткой за сутки — суточный бюджет хоста. */
export const HOST_DAY_SQL = `
  SELECT url_host, COUNT(*)::int AS n
    FROM agent_request_notify
   WHERE last_attempt_at > NOW() - INTERVAL '24 hours'
   GROUP BY url_host`;

/**
 * Захват — построчный и ПО ПРОЧИТАННОМУ состоянию: строка берётся, только
 * если с чтения (LIVE_SQL) её не тронул никто. Доставка меняет delivered_count
 * и отпечаток, неудача и сброс — attempts, база отсчёта — отпечаток. До ревью
 * 29.10 захват смотрел лишь на claimed_until, а исходы его снимают: прогон,
 * прочитавший строки до чужого захвата и захвативший после чужой записи, слал
 * ту же разницу второй раз (с новым webhook-id) или обходил график повторов.
 */
export const CLAIM_SQL = `
  UPDATE agent_request_notify n
     SET claimed_until = NOW() + INTERVAL '5 minutes'
    FROM unnest($1::uuid[], $2::int[], $3::int[], $4::text[]) AS seen(id, delivered_count, attempts, last_fingerprint)
   WHERE n.id = seen.id
     AND n.delivered_count = seen.delivered_count
     AND n.attempts = seen.attempts
     AND n.last_fingerprint::text IS NOT DISTINCT FROM seen.last_fingerprint
     AND n.disabled_at IS NULL AND (n.claimed_until IS NULL OR n.claimed_until < NOW())
  RETURNING n.id::text, n.url_enc, n.secret_enc, n.delivered_count`;

export const RELEASE_SQL = `UPDATE agent_request_notify SET claimed_until = NULL WHERE id = ANY($1::uuid[])`;

/** Снимок вернулся к доставленному, пока шли повторы: ждать больше нечего. */
export const RESET_SQL = `
  UPDATE agent_request_notify SET attempts = 0, next_attempt_at = NULL, last_error = NULL, failing_since = NULL
   WHERE id = ANY($1::uuid[]) AND disabled_at IS NULL`;

export const DELIVERED_SQL = `
  UPDATE agent_request_notify
     SET ${SNAPSHOT_SET}, last_body_sha256 = $8::char(64), last_delivered_at = NOW(),
         delivered_count = delivered_count + 1, attempts = 0, next_attempt_at = NULL, last_error = NULL, failing_since = NULL,
         last_attempt_at = NOW(), baseline_at = COALESCE(baseline_at, NOW()), claimed_until = NULL
   WHERE id = $1::uuid`;

export const DISABLE_SQL = `
  UPDATE agent_request_notify
     SET disabled_at = NOW(), disabled_reason = $2::varchar, url_enc = NULL, secret_enc = NULL,
         last_error = $3::varchar, last_attempt_at = NOW(), claimed_until = NULL
   WHERE id = $1::uuid AND disabled_at IS NULL`;

export const RETRY_SQL = `
  UPDATE agent_request_notify
     SET attempts = attempts + 1, last_error = $2::varchar, last_attempt_at = NOW(),
         failing_since = COALESCE(failing_since, NOW()),
         next_attempt_at = NOW() + ($3::int * INTERVAL '1 minute'), claimed_until = NULL
   WHERE id = $1::uuid`;

/**
 * Сетевые исходы — до HTTP-ответа не дошло (notify-send: networkCode и
 * resolvePublic). «Адрес разрешился во внутренний» сюда не входит: это ответ
 * DNS приёмника, а не наш отказ.
 */
export const NOTIFY_NETWORK_CODES = ['timeout', 'refused', 'reset', 'unreachable', 'tls', 'network', 'dns_failed', 'dns_timeout'] as const;

/** Сколько приёмников, принимавших раньше, должны молчать разом, чтобы это назвать (ревью 29.10). */
export const NOTIFY_STALL_MIN_HOSTS = 2;

/**
 * Не молчит ли наша сеть (ревью 29.10). Отказ приёмника — его исход, и
 * сердцевину он не красит (критика 29.10: два хоста, глотающих TCP, держали бы
 * её красной). Но если отказывает НАША сторона — сеть контейнера, резолвер, —
 * каждая отправка тоже выглядит отказом приёмника, прогон «хорошо», и через
 * ~31 ч все подписки молча отключаются со словом undeliverable.
 *
 * Отсюда — признак по таблице, а не по одному прогону (прогоны между повторами
 * пусты, и признак прогона не копился бы): живые подписки в серии СЕТЕВЫХ
 * неудач у хостов, которые раньше принимали (delivered_count > 0 у любой их
 * строки — чужой адрес, не принявший ни разу, признак не включит), и ни одной
 * доставки никуда с начала самой ранней из этих серий. Различить «наша сеть» и
 * «общий сбой этих приёмников» отсюда нельзя — так и сказано в тревоге.
 */
export const STALL_SQL = `
  WITH failing AS (
    SELECT n.url_host, n.failing_since
      FROM agent_request_notify n
     WHERE n.disabled_at IS NULL AND n.attempts > 0 AND n.failing_since IS NOT NULL
       AND n.last_error = ANY($1::varchar[])
       AND EXISTS (SELECT 1 FROM agent_request_notify d WHERE d.url_host = n.url_host AND d.delivered_count > 0)
  )
  SELECT (SELECT COUNT(DISTINCT url_host) FROM failing)::int AS hosts,
         (SELECT MIN(failing_since) FROM failing) AS since,
         EXISTS (SELECT 1 FROM agent_request_notify d
                  WHERE d.last_delivered_at >= (SELECT MIN(failing_since) FROM failing)) AS delivered_since`;

/** Разбор одной подписки по номеру — для человека, который спрашивает «почему её отключили». Только коды, числа и время. */
export const CENSUS_SQL = `
  SELECT ref, (disabled_at IS NULL) AS active, disabled_reason, last_error, delivered_count, attempts,
         created_at, expires_at, baseline_at, last_delivered_at, last_attempt_at, failing_since, next_attempt_at, disabled_at,
         last_state, last_body_sha256
    FROM agent_request_notify
   WHERE ref = $1::varchar`;

/** Через сколько минут повтор после `failures`-й неудачи подряд (1-я → 30). */
export function retryDelayMinutes(failures: number): number {
  return Math.min(NOTIFY_RETRY_BASE_MIN * 2 ** Math.max(0, failures - 1), NOTIFY_RETRY_CAP_MIN);
}

type Query = (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number | null }>;

export interface NotifyRunDeps {
  query?: Query;
  send?: SendFn;
  now?: () => number;
  timeBudgetMs?: number;
  /**
   * Только эти ключи (внеочередная сверка одной заявки): без истечения,
   * уборки и сверки молчания — это работа крона.
   */
  onlyKeyIds?: readonly string[];
}

export interface NotifyRunResult {
  status: 'ok' | 'no_encryption' | 'db_error';
  sqlstate: string | null;
  subscriptions_live: number;
  checked: number;
  changed: number;
  baseline_unknown: number;
  due: number;
  delivered: number;
  /** Отказы приёмников по машинным кодам (http_503, timeout, tls, dns_failed, address_refused…). */
  receiver_failed: Record<string, number>;
  deferred: { run_budget: number; host_run_budget: number; host_day_budget: number; time_budget: number; host_failed: number; claimed_elsewhere: number };
  disabled: Record<NotifyDisabledReason, number>;
  deleted_after_retention: number;
  reset_reverted: number;
  missing_view: number;
  record_failed: number;
  /**
   * Не молчит ли наша сеть (STALL_SQL): null — признака нет; иначе — сколько
   * приёмников, принимавших раньше, сейчас в серии сетевых неудач и сколько
   * минут с начала самой ранней из них ни одной доставки никуда.
   */
  stall: { hosts: number; minutes: number } | null;
  duration_ms: number;
}

function emptyResult(): NotifyRunResult {
  return {
    status: 'ok', sqlstate: null, subscriptions_live: 0, checked: 0, changed: 0, baseline_unknown: 0, due: 0, delivered: 0,
    receiver_failed: {},
    deferred: { run_budget: 0, host_run_budget: 0, host_day_budget: 0, time_budget: 0, host_failed: 0, claimed_elsewhere: 0 },
    disabled: Object.fromEntries(NOTIFY_DISABLED_REASONS.map((r) => [r, 0])) as Record<NotifyDisabledReason, number>,
    deleted_after_retention: 0, reset_reverted: 0, missing_view: 0, record_failed: 0, stall: null, duration_ms: 0,
  };
}

interface Due {
  live: LiveRow;
  core: RequestCore;
  snap: NotifySnapshot;
  fp: string;
  previous: NotifySnapshot | null;
  toolName: string;
  /** Ответ оператора кнопкой, из которого построен вид (ключ новой заявки): принятое уведомление — его доставка. */
  answerRef: ShownAnswerRef | null;
}

function previousOf(l: LiveRow): NotifySnapshot | null {
  if (l.baseline_at === null || l.last_state === null) return null;
  return {
    state: l.last_state as RequestState, date: l.last_date, alt_date: l.last_alt_date,
    tour: l.last_tour, participants: l.last_participants === null ? null : Number(l.last_participants),
  };
}

function time(v: Date | string | null): number {
  return v === null ? 0 : new Date(v).getTime();
}

/**
 * Кого слать в этом прогоне. Хосты, куда уже доставляли, — первыми; внутри
 * хоста — дольше всех ждущие. По кругу между хостами: один хост не вытесняет
 * остальных. Лишнее — в отложенные (следующий прогон), не теряется.
 */
export function planSends(due: Due[], hostDay: Map<string, number>, knownHosts: Set<string>, res: NotifyRunResult): Map<string, Due[]> {
  const byHost = new Map<string, Due[]>();
  for (const d of [...due].sort((a, b) => time(a.live.next_attempt_at ?? a.live.created_at) - time(b.live.next_attempt_at ?? b.live.created_at))) {
    const list = byHost.get(d.live.url_host) ?? [];
    list.push(d);
    byHost.set(d.live.url_host, list);
  }
  const hosts = [...byHost.keys()].sort((a, b) => Number(knownHosts.has(b)) - Number(knownHosts.has(a)));
  const queues = new Map<string, Due[]>();
  for (const h of hosts) {
    const list = byHost.get(h)!;
    const dayLeft = Math.max(0, NOTIFY_HOST_DAY_BUDGET - (hostDay.get(h) ?? 0));
    const allowed = Math.min(NOTIFY_HOST_RUN_BUDGET, dayLeft);
    const overDay = Math.max(0, list.length - dayLeft);
    res.deferred.host_day_budget += Math.min(overDay, list.length);
    res.deferred.host_run_budget += Math.max(0, list.length - overDay - allowed);
    queues.set(h, list.slice(0, allowed));
  }
  const selected = new Map<string, Due[]>();
  let total = 0;
  for (let round = 0; round < NOTIFY_HOST_RUN_BUDGET; round++) {
    for (const h of hosts) {
      const d = queues.get(h)![round];
      if (!d) continue;
      if (total >= NOTIFY_RUN_SEND_BUDGET) { res.deferred.run_budget++; continue; }
      selected.set(h, [...(selected.get(h) ?? []), d]);
      total++;
    }
  }
  return selected;
}

/** Один прогон сверки. Никогда не бросает: исход — в status. */
export async function runRequestNotify(deps: NotifyRunDeps = {}): Promise<NotifyRunResult> {
  const q: Query = deps.query ?? ((sql, params) => pool.query(sql, params));
  const send: SendFn = deps.send ?? ((url, body, headers) => postSigned(url, body, headers));
  const now = deps.now ?? Date.now;
  const timeBudget = deps.timeBudgetMs ?? NOTIFY_RUN_TIME_BUDGET_MS;
  const started = now();
  const res = emptyResult();
  const finish = () => { res.duration_ms = Math.max(0, now() - started); return res; };
  let step = 'истечение';

  const only = deps.onlyKeyIds ? [...deps.onlyKeyIds] : null;
  try {
    if (!only) {
      res.disabled.expired = (await q(EXPIRE_SQL)).rowCount ?? 0;
      step = 'уборка';
      res.deleted_after_retention = (await q(RETENTION_SQL, [NOTIFY_RETENTION_DAYS])).rowCount ?? 0;
    }
    step = 'живые';
    const live = (only ? (await q(LIVE_BY_KEYS_SQL, [only])).rows : (await q(LIVE_SQL)).rows) as LiveRow[];
    res.subscriptions_live = live.length;
    if (live.length === 0) return finish();
    if (!hasEncryptionKey()) {
      console.error(`${LOG} не смог: ENCRYPTION_KEY не задан, живых подписок ${live.length} — не тронуты`);
      res.status = 'no_encryption';
      return finish();
    }

    // Отправка разницы — отдельной функцией: её ранние выходы («нечего слать»)
    // не должны пропускать сверку молчания ниже — признак копится по таблице,
    // и прогон без отправок тоже обязан его назвать.
    const deliverDue = async (): Promise<void> => {
      step = 'вид заявок';
      const views = new Map<string, StatusRow>();
      for (const row of (await q(REQUEST_STATUS_BY_KEY_IDS_SQL, [live.map((l) => l.key_id)])).rows as StatusRow[]) {
        if (row.key_id) views.set(row.key_id, row);
      }
      step = 'бюджет хостов';
      const hostDay = new Map<string, number>();
      for (const r of (await q(HOST_DAY_SQL)).rows as Array<{ url_host: string; n: number }>) hostDay.set(r.url_host, Number(r.n));
      const knownHosts = new Set(live.filter((l) => Number(l.delivered_count) > 0).map((l) => l.url_host));

      const due: Due[] = [];
      const reverted: string[] = [];
      const nowMs = now();
      for (const l of live) {
        const row = views.get(l.key_id);
        if (!row) { res.missing_view++; continue; }
        res.checked++;
        const core = buildRequestView(row, nowMs);
        const snap = snapshotOf(core, catalogTourOf(row));
        const fp = fingerprintOf(snap);
        const previous = previousOf(l);
        if (previous && fp === l.last_fingerprint) {
          if (Number(l.attempts) > 0) reverted.push(l.id);
          continue;
        }
        res.changed++;
        if (!previous) res.baseline_unknown++;
        if (l.next_attempt_at !== null && time(l.next_attempt_at) - NOTIFY_DUE_SLACK_MIN * 60_000 > nowMs) continue;
        due.push({ live: l, core, snap, fp, previous, toolName: row.tool_name, answerRef: row.opens_chat === true ? shownAnswerRef(row) : null });
      }
      res.due = due.length;
      if (reverted.length > 0) {
        step = 'сброс повторов';
        res.reset_reverted = (await q(RESET_SQL, [reverted])).rowCount ?? reverted.length;
      }
      if (due.length === 0) return;

      const plan = planSends(due, hostDay, knownHosts, res);
      const planned = [...plan.values()].flat();
      if (planned.length === 0) return;
      step = 'захват';
      const claimed = new Map<string, ClaimedRow>();
      const claimParams = [
        planned.map((d) => d.live.id),
        planned.map((d) => Number(d.live.delivered_count)),
        planned.map((d) => Number(d.live.attempts)),
        planned.map((d) => d.live.last_fingerprint),
      ];
      for (const c of (await q(CLAIM_SQL, claimParams)).rows as ClaimedRow[]) claimed.set(c.id, c);
      res.deferred.claimed_elsewhere = planned.length - claimed.size;

      const release: string[] = [];
      const record = async (sql: string, params: unknown[]) => {
        try {
          await q(sql, params);
        } catch (err) {
          res.record_failed++;
          res.status = 'db_error';
          res.sqlstate = sqlstate(err);
          console.error(`${LOG} исход не записан: SQLSTATE=${res.sqlstate}`);
        }
      };

      const sendOne = async (d: Due, c: ClaimedRow): Promise<'network' | 'done'> => {
        const ref = d.live.ref;
        const host = d.live.url_host;
        const url = c.url_enc ? decryptBound(c.url_enc, ref) : null;
        const signingKey = c.secret_enc ? decryptBound(c.secret_enc, ref) : null;
        if (!url || !signingKey) {
          console.error(`${LOG} ref=${ref} не расшифровался при заданном ключе — отключена (undecryptable)`);
          res.disabled.undecryptable++;
          await record(DISABLE_SQL, [d.live.id, 'undecryptable', 'undecryptable']);
          return 'done';
        }
        const body = JSON.stringify(buildNotification({
          ref, tool: d.toolName, core: d.core, snapshot: d.snap, previous: d.previous, observedAt: new Date(nowMs),
        }));
        const id = eventId(ref, Number(c.delivered_count) + 1, d.fp);
        const ts = Math.floor(now() / 1000);
        let outcome: SendOutcome;
        try {
          outcome = await send(url, body, {
            'content-type': 'application/json',
            'user-agent': NOTIFY_USER_AGENT,
            'webhook-id': id,
            'webhook-timestamp': String(ts),
            'webhook-signature': signWebhook(signingKey, id, ts, body),
          });
        } catch {
          // Отправитель не бросает по построению; бросил — это сбой попытки, не прогона.
          outcome = { kind: 'retry', code: 'network', network: true };
        }
        const line = `${LOG} ref=${ref} host=${logText(host, 253)} исход=${outcome.code}`;
        if (outcome.kind === 'delivered') {
          console.info(line);
          res.delivered++;
          await record(DELIVERED_SQL, [d.live.id, d.snap.state, d.snap.date, d.snap.alt_date, d.snap.tour, d.snap.participants, d.fp, sha256(body)]);
          // Агент принял вид с ответом оператора — ответ до человека дошёл (2б).
          // Тур — по номеру кнопки; машина, прокат и закрытие продавцом с
          // причиной — по записи журнала (2б-2, 3а).
          if (d.answerRef) await markShownRef(d.answerRef, 'agent_webhook');
          return 'done';
        }
        console.warn(line);
        res.receiver_failed[outcome.code] = (res.receiver_failed[outcome.code] ?? 0) + 1;
        if (outcome.kind === 'gone' || outcome.kind === 'rejected') {
          res.disabled[outcome.kind]++;
          await record(DISABLE_SQL, [d.live.id, outcome.kind, outcome.code]);
          return 'done';
        }
        const failures = Number(d.live.attempts) + 1;
        if (failures >= NOTIFY_MAX_FAILURES) {
          res.disabled.undeliverable++;
          await record(DISABLE_SQL, [d.live.id, 'undeliverable', outcome.code]);
        } else {
          await record(RETRY_SQL, [d.live.id, outcome.code, retryDelayMinutes(failures)]);
        }
        return outcome.network ? 'network' : 'done';
      };

      // Хосты обслуживаются параллельно, внутри хоста — по одной отправке. После
      // сетевого отказа хоста остальное ему — в следующий прогон. После срока
      // прогона новые отправки не начинаются.
      const hostQueue = [...plan.entries()];
      const worker = async () => {
        for (let next = hostQueue.shift(); next; next = hostQueue.shift()) {
          const [, items] = next;
          let hostFailed = false;
          for (const d of items) {
            const c = claimed.get(d.live.id);
            if (!c) continue;
            if (hostFailed) { res.deferred.host_failed++; release.push(d.live.id); continue; }
            if (now() - started >= timeBudget) { res.deferred.time_budget++; release.push(d.live.id); continue; }
            if ((await sendOne(d, c)) === 'network') hostFailed = true;
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(NOTIFY_HOST_WORKERS, hostQueue.length) }, worker));
      if (release.length > 0) await record(RELEASE_SQL, [release]);
    };
    await deliverDue();
    if (only) return finish();

    step = 'молчание сети';
    const st = (await q(STALL_SQL, [[...NOTIFY_NETWORK_CODES]])).rows[0] as { hosts: number; since: Date | string | null; delivered_since: boolean } | undefined;
    if (st && Number(st.hosts) >= NOTIFY_STALL_MIN_HOSTS && !st.delivered_since && st.since !== null) {
      res.stall = { hosts: Number(st.hosts), minutes: Math.max(0, Math.round((now() - time(st.since)) / 60_000)) };
      console.error(`${LOG} не доставлено ни одно уведомление ${res.stall.minutes} мин; сетевые отказы у приёмников, принимавших раньше: ${res.stall.hosts}`);
    }
    return finish();
  } catch (err) {
    res.status = 'db_error';
    res.sqlstate = sqlstate(err);
    console.error(`${LOG} прогон не удался на шаге «${step}»: SQLSTATE=${res.sqlstate}`);
    return finish();
  }
}

// ── Разбор одной подписки по номеру ─────────────────────────────────────────

/** Форма номера подписки — та же, что CHECK миграции 1348. */
export const NOTIFY_REF_RE = /^nr_[A-Za-z0-9_-]{16,36}$/;

/**
 * Ответ разбора: служебные колонки, которые иначе не читал никто (ревью
 * 29.10). Агент знает номер подписки из ответа инструмента; по нему человек
 * отвечает «почему отключили» (last_error, disabled_reason), «когда дошло
 * последнее» (last_delivered_at) и «то ли пришло» (last_body_sha256 — агент
 * сверит с хэшем полученного тела). Адреса и хоста здесь нет: ответ крона
 * печатается в публичный лог Actions.
 */
export interface NotifyCensus {
  ref: string;
  active: boolean;
  disabled_reason: NotifyDisabledReason | null;
  last_error: string | null;
  delivered_count: number;
  attempts: number;
  last_state: string | null;
  last_body_sha256: string | null;
  created_at: string | null;
  expires_at: string | null;
  baseline_at: string | null;
  last_delivered_at: string | null;
  last_attempt_at: string | null;
  failing_since: string | null;
  next_attempt_at: string | null;
  disabled_at: string | null;
}

function isoOrNull(v: Date | string | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  const t = new Date(v);
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
}

/** null — подписки с таким номером нет (не заводилась или удалена через 30 дней после отключения). SQL-отказ — бросает. */
export async function readNotifyCensus(ref: string, query?: Query): Promise<NotifyCensus | null> {
  const q: Query = query ?? ((sql, params) => pool.query(sql, params));
  const row = (await q(CENSUS_SQL, [ref])).rows[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  const at = (k: string) => isoOrNull(row[k] as Date | string | null);
  const str = (k: string) => (typeof row[k] === 'string' ? (row[k] as string).trim() : null);
  return {
    ref: String(row.ref),
    active: row.active === true,
    disabled_reason: (NOTIFY_DISABLED_REASONS as readonly string[]).includes(String(row.disabled_reason)) ? row.disabled_reason as NotifyDisabledReason : null,
    last_error: str('last_error'),
    delivered_count: Number(row.delivered_count ?? 0),
    attempts: Number(row.attempts ?? 0),
    last_state: str('last_state'),
    last_body_sha256: str('last_body_sha256'),
    created_at: at('created_at'),
    expires_at: at('expires_at'),
    baseline_at: at('baseline_at'),
    last_delivered_at: at('last_delivered_at'),
    last_attempt_at: at('last_attempt_at'),
    failing_since: at('failing_since'),
    next_attempt_at: at('next_attempt_at'),
    disabled_at: at('disabled_at'),
  };
}
