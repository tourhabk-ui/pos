/**
 * lib/mcp/pending-request.ts — заявка внешнего ИИ-агента ждёт, пока её
 * отправит сам человек (#3399, п. 4; слово владельца 15.11 «Делай»).
 *
 * Первый вызов заявки MCP или A2A проходит все проверки, но ничего не пишет
 * и никому не передаёт: заявка ложится сюда (миграция 1447), агент получает
 * черновик и ссылку на /confirm. Человек на странице видит, что и кому уйдёт,
 * ставит галочку согласия и нажимает «Отправить» — только тогда сервер
 * записывает заявку (lib/mcp/pending-confirm), а согласие пишется как данное
 * человеком на странице, а не агентом.
 *
 * До этого согласие заявлял агент: сначала флагом consent, потом кодом
 * подтверждения, который тот же агент и гасил (ревью безопасности #3414).
 *
 * Ссылка несёт токен; в базе — только его sha256. Аргументы (с именем и
 * телефоном) и текст черновика стираются в том же запросе, что отмечает
 * отправку, — второе нажатие ничего не найдёт.
 *
 * Срок строки — её `expires_at`, и ставит его писатель: час от первого вызова,
 * пока заявка ждёт, и сутки от отправки. По нему строку удаляют обе уборки —
 * запись следующего черновика и уборка сроков хранения. До 24.12 отправка
 * срок не двигала, и отправленную строку уносила первая же уборка после часа
 * ссылки: повтор агента с тем же idempotency_key собирал заявку заново, а
 * второе нажатие человека записывало вторую (замечание ревью к #4473).
 */
import { createHash, randomBytes } from 'node:crypto';
import { pool } from '@/lib/db-pool';
import { getPublicBaseUrl } from '@/lib/config';
import type { PdConsentPurpose } from '@/lib/legal/pd-consent';
import { recordFunnelEvent, type AgentDraftStep, type FunnelDb } from '@/lib/funnel/record';
import type { RequestIdentity } from '@/lib/mcp/idempotency';

const PD_PURPOSES: readonly PdConsentPurpose[] = ['operator', 'operators', 'stay', 'carrier', 'gear', 'rental', 'partner-signer'];
const isPurpose = (v: unknown): v is PdConsentPurpose => typeof v === 'string' && (PD_PURPOSES as readonly string[]).includes(v);

/** Сколько ждёт отложенная заявка. */
export const PENDING_REQUEST_TTL_MIN = 60;

/**
 * Сколько строка живёт после отправки. Столько повтор агента с тем же
 * idempotency_key узнаёт отправленную заявку (lib/mcp/idempotency). Имени,
 * телефона и текста черновика в строке в это время нет: их стирает забор.
 */
const SENT_KEPT_SQL = "INTERVAL '1 day'";

export type PendingVia = 'mcp' | 'a2a';

/**
 * Сколько секунд страница должна быть открыта, прежде чем заявку можно
 * отправить (PR-1 разведки PT 02.12, дыра 1). Человек, который читает
 * черновик и ставит галочку, укладывается с запасом; агент, получивший ссылку
 * и сразу шлющий POST, — нет. Это замедление и условие «страницу открывали»,
 * а не доказательство: открытие агент может отметить сам.
 */
export const PENDING_MIN_OPEN_SECONDS = 3;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

function sqlState(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : 'нет кода';
}

/** Что показывает /confirm и что уйдёт адресату. */
export interface DraftContent { tool: string; args: Record<string, unknown>; draftText: string; planRevision: string | null }

/** JSON с ключами по алфавиту: jsonb в базе хранит их в своём порядке. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    return `{${Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/**
 * Отпечаток черновика (#5111): инструмент, данные, текст и ревизия плана.
 * Страница возвращает отпечаток показанного, и отправка идёт, только если
 * заявка всё ещё та же: повтор агента с idempotency_key мог обновить текст под
 * открытой страницей. Внутри — хэш токена: по отпечатку из журнала агента имя
 * и телефон не подобрать.
 */
export function draftHash(token: string, d: DraftContent): string {
  const stored: unknown = JSON.parse(JSON.stringify(d.args));
  return createHash('sha256')
    .update(canonical({ token: hashToken(token), tool: d.tool, args: stored, text: d.draftText, plan: d.planRevision }))
    .digest('hex');
}

/** Номер черновика для агента и поддержки: ссылку по нему не открыть. */
export function draftId(token: string): string {
  return createHash('sha256').update(`id:${token}`).digest('hex').slice(0, 12);
}

/** Адрес страницы, где человек отправляет заявку. Токен — во фрагменте: в логи сервера он не попадает. */
export function confirmPageUrl(token: string): string {
  return `${getPublicBaseUrl()}/confirm#${token}`;
}

/**
 * Черновик отмены или переноса заявки (change_request, слово владельца 20.11
 * «1 для всех агентов»). Лежит в той же таблице под именем инструмента; в
 * аргументах — hash ключа заявки, действие и дата, без ПД и без самого ключа.
 */
export const PENDING_CHANGE_TOOL = 'change_request';

/** Адрес страницы, где человек сам подтверждает отмену или перенос заявки. */
export function confirmChangePageUrl(token: string): string {
  return `${getPublicBaseUrl()}/confirm/change#${token}`;
}

/**
 * Шаг воронки черновика (#3951). Черновик изменения (change_request) — не
 * новая заявка, в учёт заявок не идёт. Без токена, имени и телефона:
 * инструмент, протокол и метка «свой».
 */
async function recordDraftStep(step: AgentDraftStep, row: { tool: string; via: string; is_self?: boolean | null }, db?: FunnelDb): Promise<void> {
  if (row.tool === PENDING_CHANGE_TOOL) return;
  await recordFunnelEvent({ step, tool: row.tool, via: row.via === 'a2a' ? 'a2a' : 'mcp', isSelf: row.is_self === true }, db);
}

/** Запрос, которым уборка удаляет и пишет: пул или запрос уборки сроков. */
export type SweepQuery = (sql: string, params: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;

const poolQuery: SweepQuery = (sql, params) => pool.query(sql, params);

/** Сутки итога — камчатские, как во всей статистике: сеанс базы живёт по Москве (#4947). */
export const SWEEP_PENDING_SQL = `DELETE FROM mcp_pending_requests
        WHERE expires_at < NOW() OR sent_at < NOW() - ${SENT_KEPT_SQL}
       RETURNING tool, via, is_self,
                 (created_at AT TIME ZONE 'Asia/Kamchatka')::date::text AS day,
                 (opened_at IS NOT NULL) AS opened,
                 (sent_at IS NOT NULL) AS sent,
                 (sent_at IS NULL) AS expired`;

export const ROLLUP_PENDING_DAILY_SQL = `INSERT INTO mcp_pending_daily (day, tool, via, is_self, created, opened, sent, expired)
       VALUES ($1::date, $2, $3, $4::boolean, $5::int, $6::int, $7::int, $8::int)
       ON CONFLICT (day, tool, via, is_self) DO UPDATE SET
         created = mcp_pending_daily.created + EXCLUDED.created,
         opened  = mcp_pending_daily.opened  + EXCLUDED.opened,
         sent    = mcp_pending_daily.sent    + EXCLUDED.sent,
         expired = mcp_pending_daily.expired + EXCLUDED.expired`;

interface DailyBucket {
  day: string;
  tool: string;
  via: PendingVia;
  isSelf: boolean;
  created: number;
  opened: number;
  sent: number;
  expired: number;
}

/**
 * Убрать отжившие черновики: просроченные и отправленные больше суток назад.
 * Срок отправленной строки забор ставит на сутки от отправки, поэтому оба
 * условия для неё значат одно; второе — замок на случай, если срок сдвинут.
 * Каждый просроченный НЕОТПРАВЛЕННЫЙ — шаг agent_draft_expired (#3951): после
 * удаления строки сказать, что черновик брошен, будет нечем. Одновременно
 * суточный счёт «создано / открыто / отправлено / истекло» по инструменту
 * складывается в mcp_pending_daily (#4292), чтобы итог черновиков не терялся
 * после уборки. Зовут обе уборки — запись следующего черновика и уборка сроков
 * хранения (lib/legal/retention-purge), чтобы истёкший черновик не пропал из
 * учёта, кто бы из них ни успел первым. Возвращает число удалённых строк или
 * null — база не ответила (вызывающий решает, роняет ли это его работу).
 */
export async function sweepPendingRequests(query: SweepQuery = poolQuery): Promise<number | null> {
  try {
    const { rows } = await query(SWEEP_PENDING_SQL, []);
    const db: FunnelDb = { query };
    for (const r of rows) {
      if (r.expired !== true || typeof r.tool !== 'string') continue;
      await recordDraftStep('agent_draft_expired', { tool: r.tool, via: String(r.via), is_self: r.is_self === true }, db);
    }
    // Суточный итог удалённых черновиков (#4292): без ПД, только счётчики.
    const buckets = new Map<string, DailyBucket>();
    for (const r of rows) {
      if (typeof r.day !== 'string' || typeof r.tool !== 'string') continue;
      const via: PendingVia = r.via === 'a2a' ? 'a2a' : 'mcp';
      const isSelf = r.is_self === true;
      const key = `${r.day}|${r.tool}|${via}|${isSelf ? '1' : '0'}`;
      const b = buckets.get(key) ?? { day: r.day, tool: r.tool, via, isSelf, created: 0, opened: 0, sent: 0, expired: 0 };
      b.created += 1;
      if (r.opened === true) b.opened += 1;
      if (r.sent === true) b.sent += 1;
      if (r.expired === true) b.expired += 1;
      buckets.set(key, b);
    }
    for (const b of buckets.values()) {
      try {
        await query(ROLLUP_PENDING_DAILY_SQL, [b.day, b.tool, b.via, b.isSelf, b.created, b.opened, b.sent, b.expired]);
      } catch (rollupErr) {
        console.error('[mcp-pending] суточный итог черновиков не записан, SQLSTATE', sqlState(rollupErr));
      }
    }
    return rows.length;
  } catch (err) {
    console.error('[mcp-pending] отжившие черновики не убраны, SQLSTATE', sqlState(err));
    return null;
  }
}

/** Токен из ссылки: 32 знака base64url. Чужое — не токен. */
export function isPendingToken(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{32}$/.test(v);
}

export interface NewPendingRequest {
  tool: string;
  args: Record<string, unknown>;
  draftText: string;
  /** Чьи тексты согласия запишет отправка — из прохода исполнителя (ctx.draftPurposes). */
  consentPurposes: PdConsentPurpose[];
  planRevision: string | null;
  via: PendingVia;
  /** Вызов владельца (?self=) — черновик в учёте воронки отдельно (#3951). */
  isSelf?: boolean;
}

/**
 * Отложить заявку. Возвращает токен для ссылки или null — база не ответила
 * (вызывающий говорит «не удалось подготовить», а не «готово»).
 */
export async function createPendingRequest(p: NewPendingRequest): Promise<string | null> {
  const token = randomBytes(24).toString('base64url');
  // Просроченные заявки уносят с собой имя и телефон: удаляются здесь же.
  // Сбой уборки, как и прежде, черновик не готовит: база не отвечает.
  if ((await sweepPendingRequests()) === null) return null;
  try {
    await pool.query(
      `INSERT INTO mcp_pending_requests (token_hash, tool, args, draft_text, consent_purposes, plan_revision, via, expires_at, is_self)
       VALUES ($1, $2, $3::jsonb, $4, $5::text[], $6, $7, NOW() + make_interval(mins => $8::int), $9::boolean)`,
      [hashToken(token), p.tool, JSON.stringify(p.args), p.draftText, p.consentPurposes, p.planRevision, p.via, PENDING_REQUEST_TTL_MIN, p.isSelf === true],
    );
  } catch (err) {
    console.error('[mcp-pending] заявка не отложена, SQLSTATE', sqlState(err));
    return null;
  }
  await recordDraftStep('agent_draft_created', { tool: p.tool, via: p.via, is_self: p.isSelf === true });
  return token;
}

/**
 * Как стоит заявка с idempotency_key (#4466, lib/mcp/idempotency):
 *  - `waiting` — черновик ждёт человека;
 *  - `sent` — человек отправил, заявка записана;
 *  - `unconfirmed` — человек нажал «Отправить», а исход записи неизвестен:
 *    она идёт сейчас или оборвалась. Это не «отправлена» и не «отказ» (§4.0);
 *  - `conflict` — под этим ключом лежат другие данные.
 */
export type KeyedPendingState = 'waiting' | 'sent' | 'unconfirmed' | 'conflict';

/** `none` — заявки под ключом нет: не было, черновик истёк или исполнитель отказал при отправке. */
export async function readKeyedPending(id: RequestIdentity): Promise<KeyedPendingState | 'none' | 'failed'> {
  try {
    const { rows } = await pool.query<{ same: boolean; sent: boolean; recorded: boolean | null; expired: boolean }>(
      `SELECT (args_fingerprint IS NOT DISTINCT FROM $2::text) AS same,
              (sent_at IS NOT NULL) AS sent, request_recorded AS recorded, (expires_at <= NOW()) AS expired
         FROM mcp_pending_requests WHERE token_hash = $1`,
      [hashToken(id.token), id.fingerprint],
    );
    const r = rows[0];
    if (!r || (r.sent && r.recorded === false) || (!r.sent && r.expired)) return 'none';
    if (!r.same) return 'conflict';
    return !r.sent ? 'waiting' : r.recorded === true ? 'sent' : 'unconfirmed';
  } catch (err) {
    console.error('[mcp-pending] заявка по ключу повтора не прочитана, SQLSTATE', sqlState(err));
    return 'failed';
  }
}

/**
 * Отложить заявку с idempotency_key. Повтор с теми же данными второй строки не
 * заводит: ссылка та же, текст черновика — от этого вызова (места на дату могли
 * измениться), а срок — от первого: в черновике имя и телефон, и повторами их
 * хранение не продлить (ревью #4473). Сколько осталось, говорит `minutesLeft`.
 * Срок вышел — повтор заводит новый черновик, как вызов без ключа. Два повтора
 * разом разводит уникальный token_hash: вторая вставка попадает в ON CONFLICT.
 *
 * Черновик, который исполнитель отверг при отправке, ключ освобождает: строка
 * остаётся в суточном счёте под другим хэшем, а заявка собирается заново.
 */
export async function createKeyedPendingRequest(
  p: NewPendingRequest, id: RequestIdentity,
): Promise<{ state: KeyedPendingState; repeated: boolean; minutesLeft: number; draftHash?: string } | null> {
  if ((await sweepPendingRequests()) === null) return null;
  let row: { inserted: boolean; minutes_left: number; args?: Record<string, unknown>; plan_revision?: string | null } | undefined;
  try {
    await pool.query(
      `UPDATE mcp_pending_requests SET token_hash = token_hash || ':' || id::text
        WHERE token_hash = $1 AND sent_at IS NOT NULL AND request_recorded IS FALSE`,
      [hashToken(id.token)],
    );
    const { rows } = await pool.query<{ inserted: boolean; minutes_left: number; args?: Record<string, unknown>; plan_revision?: string | null }>(
      `INSERT INTO mcp_pending_requests AS t (token_hash, tool, args, draft_text, consent_purposes, plan_revision, via, expires_at, is_self, args_fingerprint)
       VALUES ($1, $2, $3::jsonb, $4, $5::text[], $6, $7, NOW() + make_interval(mins => $8::int), $9::boolean, $10::text)
       ON CONFLICT (token_hash) DO UPDATE
          SET draft_text = EXCLUDED.draft_text, consent_purposes = EXCLUDED.consent_purposes,
              expires_at = CASE WHEN t.expires_at > NOW() THEN t.expires_at ELSE EXCLUDED.expires_at END
        WHERE t.sent_at IS NULL AND t.args_fingerprint = EXCLUDED.args_fingerprint
       RETURNING (xmax = 0) AS inserted, t.args, t.plan_revision, FLOOR(EXTRACT(EPOCH FROM t.expires_at - NOW()) / 60)::int AS minutes_left`,
      [hashToken(id.token), p.tool, JSON.stringify(p.args), p.draftText, p.consentPurposes, p.planRevision, p.via, PENDING_REQUEST_TTL_MIN, p.isSelf === true, id.fingerprint],
    );
    row = rows[0];
  } catch (err) {
    console.error('[mcp-pending] заявка с ключом повтора не отложена, SQLSTATE', sqlState(err));
    return null;
  }
  if (row === undefined) {
    // Строка под ключом есть, но не ждёт с теми же данными: её отправили
    // между чтением и записью, или данные другие.
    const state = await readKeyedPending(id);
    return state === 'none' || state === 'failed' ? null : { state, repeated: true, minutesLeft: 0 };
  }
  if (row.inserted) await recordDraftStep('agent_draft_created', { tool: p.tool, via: p.via, is_self: p.isSelf === true });
  // Данные в строке — от первого вызова: телефон там мог быть записан иначе.
  const shown = { ...p, args: row.args ?? p.args, planRevision: row.plan_revision === undefined ? p.planRevision : row.plan_revision };
  return { state: 'waiting', repeated: !row.inserted, minutesLeft: row.minutes_left, draftHash: draftHash(id.token, shown) };
}

/**
 * Чем кончилась отправка: записана заявка или исполнитель отказал. Исход
 * неизвестен — не звать: NULL и значит «не знаем». Сбой записи отметки
 * оставляет то же «не знаем», отправку не роняет.
 */
export async function markPendingRecorded(token: string, recorded: boolean): Promise<void> {
  try {
    await pool.query(
      'UPDATE mcp_pending_requests SET request_recorded = $2::boolean WHERE token_hash = $1 AND sent_at IS NOT NULL',
      [hashToken(token), recorded],
    );
  } catch (err) {
    console.error('[mcp-pending] исход отправки не отмечен, SQLSTATE', sqlState(err));
  }
}

/**
 * Человек открыл ссылку черновика (#3951): шаг agent_draft_opened — один раз
 * на черновик. Отметка ставится тем же запросом, что ищет её отсутствие,
 * поэтому повторная загрузка страницы второго события не даёт. Отправленный
 * и просроченный черновик не отмечается. Никогда не бросает: страница
 * показывается и без учёта, а отказ называется в логе.
 */
export async function markPendingOpened(token: string): Promise<void> {
  try {
    const { rows } = await pool.query<{ tool: string; via: string; is_self: boolean | null }>(
      `UPDATE mcp_pending_requests SET opened_at = NOW()
        WHERE token_hash = $1 AND opened_at IS NULL AND sent_at IS NULL AND expires_at > NOW()
       RETURNING tool, via, is_self`,
      [hashToken(token)],
    );
    if (rows[0]) await recordDraftStep('agent_draft_opened', rows[0]);
  } catch (err) {
    console.error('[mcp-pending] открытие черновика не отмечено, SQLSTATE', sqlState(err));
  }
}

/** Человек отправил черновик, и заявка записана (#3951): шаг agent_draft_sent. */
export async function recordPendingSent(claim: { tool: string; via: PendingVia; isSelf: boolean }): Promise<void> {
  await recordDraftStep('agent_draft_sent', { tool: claim.tool, via: claim.via, is_self: claim.isSelf });
}

export type PendingRead =
  | { kind: 'found'; tool: string; draftText: string; draftHash: string; name: string; phone: string; comment: string; consentPurposes: PdConsentPurpose[]; expiresAt: string; parts: { tour: boolean; stay: boolean; transfer: boolean; carrier: boolean; car: boolean; selection: boolean } }
  | { kind: 'sent' }
  | { kind: 'expired' }
  | { kind: 'missing' }
  | { kind: 'failed' };

/**
 * Свободный текст заявки, который уйдёт адресату под именем человека: его
 * пишет агент, и человек обязан увидеть его до «Отправить». Поле `selection`
 * (подбор тура, #4293) становится текстом заявки так же, как `comment`.
 */
export function wordsToRecipient(args: Record<string, unknown>): string {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const selection = str(args.selection);
  return [selection ? `Подбор тура: ${selection}` : '', str(args.comment)].filter(Boolean).join('\n');
}

/** Что показать человеку на странице. Отправленная — без данных: они стёрты. */
export async function readPendingRequest(token: string): Promise<PendingRead> {
  try {
    const { rows } = await pool.query<{ tool: string; args: Record<string, unknown>; draft_text: string; plan_revision: string | null; consent_purposes: string[] | null; expires_at: Date | string; sent_at: Date | string | null; expired: boolean }>(
      `SELECT tool, args, draft_text, plan_revision, consent_purposes, expires_at, sent_at, expires_at < NOW() AS expired
         FROM mcp_pending_requests WHERE token_hash = $1`,
      [hashToken(token)],
    );
    const r = rows[0];
    if (!r) return { kind: 'missing' };
    if (r.sent_at) return { kind: 'sent' };
    if (r.expired) return { kind: 'expired' };
    const str = (v: unknown) => (typeof v === 'string' ? v : '');
    return {
      kind: 'found',
      tool: r.tool,
      draftText: r.draft_text,
      draftHash: draftHash(token, { tool: r.tool, args: r.args, draftText: r.draft_text, planRevision: r.plan_revision }),
      name: str(r.args.name),
      phone: str(r.args.phone),
      comment: wordsToRecipient(r.args),
      consentPurposes: (r.consent_purposes ?? []).filter(isPurpose),
      expiresAt: new Date(r.expires_at).toISOString(),
      parts: { tour: Boolean(r.args.tour), stay: Boolean(r.args.stay), transfer: Boolean(r.args.transfer_destination || r.args.stay_wanted), carrier: Boolean(r.args.carrier), car: Boolean(r.args.car), selection: Boolean(r.args.selection) },
    };
  } catch (err) {
    console.error('[mcp-pending] заявка не прочитана, SQLSTATE', sqlState(err));
    return { kind: 'failed' };
  }
}

/**
 * Что забор стёр и сдвинул в строке. С этим заявка возвращается в ожидание
 * такой же, какой ждала: те же данные, тот же текст и прежний срок ссылки.
 */
export interface PendingHeld {
  args: Record<string, unknown>;
  draftText: string;
  /** Срок ссылки до забора — текстом базы, без потери долей секунды. */
  expiresAt: string;
}

export type PendingClaim =
  | ({ kind: 'claimed'; tool: string; planRevision: string | null; via: PendingVia; isSelf: boolean } & PendingHeld)
  | { kind: 'gone' }
  /**
   * Черновик жив, но отправка рано: страницу не открывали (`not_opened`) или
   * открыли меньше PENDING_MIN_OPEN_SECONDS назад (`too_early`). Ничего не
   * забрано и не стёрто — повтор позже сработает.
   */
  | { kind: 'not_ready'; reason: 'not_opened' | 'too_early' }
  | { kind: 'failed' };

/**
 * Забрать заявку на отправку — один раз. В том же запросе отмечается
 * отправка, стираются аргументы и текст черновика (в нём слова человека), а
 * срок строки становится сутками от отправки: второе нажатие (или второй
 * вкладкой) получит 'gone'. Просроченная тоже 'gone'.
 *
 * `kind` — какая дверь забирает: отправка заявки ('request') черновик
 * изменения не забирает, а подтверждение изменения ('change') — заявку.
 * Условие стоит в самом запросе: чужая дверь видит 'gone' и ничего не стирает.
 */
export async function claimPendingRequest(token: string, kind: 'change'): Promise<Exclude<PendingClaim, { kind: 'not_ready' }>>;
export async function claimPendingRequest(token: string, kind?: 'request'): Promise<PendingClaim>;
export async function claimPendingRequest(token: string, kind: 'request' | 'change' = 'request'): Promise<PendingClaim> {
  try {
    const { rows } = await pool.query<{ tool: string; args: Record<string, unknown>; draft_text: string; expires_at: string; plan_revision: string | null; via: string; is_self: boolean | null }>(
      `WITH old AS (
         SELECT id, tool, args, draft_text, expires_at, plan_revision, via, is_self FROM mcp_pending_requests
          WHERE token_hash = $1 AND sent_at IS NULL AND expires_at > NOW()
            AND (tool = $3) = $2::boolean
            AND ($2::boolean OR opened_at <= NOW() - ($4::int * INTERVAL '1 second'))
          FOR UPDATE
       )
       UPDATE mcp_pending_requests t
          SET sent_at = NOW(), args = '{}'::jsonb, draft_text = '', expires_at = NOW() + ${SENT_KEPT_SQL}
         FROM old
        WHERE t.id = old.id
       RETURNING old.tool, old.args, old.draft_text, old.expires_at::text AS expires_at, old.plan_revision, old.via, old.is_self`,
      [hashToken(token), kind === 'change', PENDING_CHANGE_TOOL, PENDING_MIN_OPEN_SECONDS],
    );
    const r = rows[0];
    if (!r) return kind === 'request' ? await whyNotClaimed(token) : { kind: 'gone' };
    return {
      kind: 'claimed', tool: r.tool, args: r.args, draftText: r.draft_text, expiresAt: r.expires_at,
      planRevision: r.plan_revision, via: r.via === 'a2a' ? 'a2a' : 'mcp', isSelf: r.is_self === true,
    };
  } catch (err) {
    console.error('[mcp-pending] заявка не забрана, SQLSTATE', sqlState(err));
    return { kind: 'failed' };
  }
}

/**
 * Почему заявка не забрана: её нет, она отправлена или просрочена ('gone'),
 * либо жива, но страницу не открывали или открыли только что ('not_ready').
 * Читает, не меняет: вызывается после того, как забор не нашёл строку.
 */
async function whyNotClaimed(token: string): Promise<PendingClaim> {
  // Строка жива, а забор её не взял: значит, либо opened_at пуст, либо он моложе
  // паузы — других условий в заборе для двери заявки нет.
  const { rows } = await pool.query<{ opened: boolean }>(
    `SELECT opened_at IS NOT NULL AS opened
       FROM mcp_pending_requests
      WHERE token_hash = $1 AND sent_at IS NULL AND expires_at > NOW() AND tool <> $2`,
    [hashToken(token), PENDING_CHANGE_TOOL],
  );
  const r = rows[0];
  if (!r) return { kind: 'gone' };
  return { kind: 'not_ready', reason: r.opened ? 'too_early' : 'not_opened' };
}

/**
 * Вернуть заявку в ожидание: отправка не дошла до исполнителя по причине,
 * которая пройдёт сама (лимит заявок с адреса, сбой базы). Иначе человек
 * терял бы заявку из-за нашей временной беды и шёл бы к агенту заново.
 * Отказ по существу (тура нет, телефон негодный) заявку не возвращает.
 *
 * Возвращается всё, что стёр и сдвинул забор (`held`): данные, текст черновика
 * и прежний срок ссылки. Срок — именно прежний: с суточным сроком отправленной
 * строки имя и телефон лежали бы сутки вместо часа. Прежний срок уже вышел —
 * заявка не возвращается, и в строке остаётся пусто.
 */
export async function releasePendingRequest(token: string, held: PendingHeld): Promise<boolean> {
  try {
    const { rowCount } = await pool.query(
      `UPDATE mcp_pending_requests SET sent_at = NULL, args = $2::jsonb, draft_text = $3::text, expires_at = $4::timestamptz
        WHERE token_hash = $1 AND sent_at IS NOT NULL AND $4::timestamptz > NOW()`,
      [hashToken(token), JSON.stringify(held.args), held.draftText, held.expiresAt],
    );
    return (rowCount ?? 0) > 0;
  } catch (err) {
    console.error('[mcp-pending] заявка не возвращена в ожидание, SQLSTATE', sqlState(err));
    return false;
  }
}

/**
 * Запрос похож на запрос со страницы Ведара в браузере (ревью безопасности
 * #3418): Origin — этот сайт, и браузер не назвал его чужим (Sec-Fetch-Site).
 * Это барьер, а не доказательство: ссылку получает и сам агент, и вызов по
 * ней «в лоб» (без Origin) получает отказ, но серверный запрос может
 * подставить заголовки, а агент с браузером — нажать сам. Доказательство
 * человека дал бы только код на его телефон (решение владельца).
 */
export function fromVedarPage(headers: Headers): boolean {
  const site = headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin') return false;
  const origin = headers.get('origin');
  if (!origin) return false;
  try {
    const host = new URL(origin).host;
    return host === new URL(getPublicBaseUrl()).host
      || host === headers.get('x-forwarded-host')
      || host === headers.get('host');
  } catch {
    return false;
  }
}

/**
 * Сила доказательства «заявку отправил человек на странице» — по заголовкам
 * запроса, самый сильный из доступных без кода на телефон:
 *  - `browser` — браузер сам назвал запрос однородным (`Sec-Fetch-Site:
 *    same-origin`) и режим запроса обычный для страницы (`cors` или
 *    `same-origin`);
 *  - `origin` — только Origin сайта: так пишет и браузер без Fetch Metadata
 *    (Safari до 16.4), и скрипт, подставивший один заголовок.
 * Оба уровня подделываются; различие нужно журналу, чтобы «слабое» было
 * видно, а не выглядело доказательством. Докажет человека только код на его
 * телефон (решение владельца, не сделано).
 */
export type ConsentProof = 'browser' | 'origin';

export function consentProof(headers: Headers): ConsentProof {
  const mode = headers.get('sec-fetch-mode');
  return headers.get('sec-fetch-site') === 'same-origin' && (mode === 'cors' || mode === 'same-origin')
    ? 'browser'
    : 'origin';
}

/** Номер телефона на странице — последние четыре цифры. */
export function maskedPhone(raw: string): string {
  const d = raw.replace(/\D/g, '');
  return d.length >= 4 ? `+${d.slice(0, 1)} *** ***-${d.slice(-4, -2)}-${d.slice(-2)}` : '***';
}
