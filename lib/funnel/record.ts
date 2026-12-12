/**
 * Серверная запись события воронки (#2882, слово владельца 30.10 «бери
 * логирование»).
 *
 * Маяк (lib/funnel/beacon.ts → POST /api/funnel) пишет касания из браузера.
 * Отправка заявки и отказ — факты сервера: их знает только тот, кто заводит
 * бронь, и писать их должен он, а не браузер (иначе «заявка отправлена» мог бы
 * сообщить кто угодно). Шаги — SERVER_FUNNEL_STEPS, причины отказа —
 * BOOKING_REJECT_REASONS, оба из единого словаря lib/funnel/steps.ts.
 *
 * Правила те же, что у маяка: без ПД (тот же суточный visitorHash, если есть
 * заголовки запроса; у чата и агента его нет — NULL), краулер не пишется,
 * свой заход помечается is_self, отказ записи не глушится — имя шага и
 * SQLSTATE в лог (§4.0), а вызывающему отдаётся исход словом. Запись никогда
 * не бросает: бронь не должна зависеть от аналитики.
 */
import { pool } from '@/lib/db-pool';
import { visitorHash, currentDay } from '@/lib/analytics/visitor-hash';
import { isSelfVisit } from '@/lib/analytics/self-visit';
import { isBotUserAgent } from '@/lib/analytics/bot-detect';
import { requestSource, type ServerFunnelStep, type BookingRejectReason, type FunnelRequestKind } from '@/lib/funnel/steps';

/** Заголовки запроса, из которых считается анонимный суточный хэш. */
export interface VisitorContext {
  ip: string;
  userAgent: string;
  cookie: string | null;
}

/** Шаги черновика заявки ИИ-агента (#3951): entity_id — инструмент, source — протокол. */
export type AgentDraftStep = 'agent_draft_created' | 'agent_draft_opened' | 'agent_draft_sent' | 'agent_draft_expired';

export type ServerFunnelEvent =
  | { step: 'booking_submitted'; entityId: string | null; source: string; visitor?: VisitorContext | null }
  | { step: 'booking_rejected'; entityId: string | null; source: string; reason: BookingRejectReason; visitor?: VisitorContext | null }
  /**
   * Заявка записана (#3951). `door` — канал входа; `isSelf` — заявка владельца
   * (метка «свой» у самой заявки), считается отдельно. Без имени и телефона:
   * entityId — тур или объект, не строка заявки.
   */
  | { step: 'request_submitted'; kind: FunnelRequestKind; door: string; entityId: string | null; isSelf?: boolean; visitor?: VisitorContext | null }
  | { step: AgentDraftStep; tool: string; via: 'mcp' | 'a2a'; isSelf?: boolean };

export type RecordOutcome = 'ok' | 'skipped_bot' | 'not_written';

export const RECORD_FUNNEL_SQL = `INSERT INTO funnel_events (step, entity_id, visitor_hash, is_self, reason, source)
   VALUES ($1::varchar, $2::text, $3::varchar, $4::boolean, $5::varchar, $6::varchar)`;

/** Чем писать: пул или запрос уборки (lib/legal/retention-purge) — одна сигнатура. */
export interface FunnelDb {
  query: (sql: string, params: unknown[]) => Promise<unknown>;
}

export async function recordFunnelEvent(
  ev: ServerFunnelEvent,
  db: FunnelDb = pool,
): Promise<RecordOutcome> {
  let visitor = 'visitor' in ev ? ev.visitor ?? null : null;
  if (visitor && isBotUserAgent(visitor.userAgent)) {
    // Заявка уже записана — с именем, телефоном и согласием: учёт её не теряет,
    // даже если клиент не назвался браузером (#4237). Хэша визита у такого
    // клиента нет — NULL, как у чата и агента. Бронь и отказ брони — прежнее
    // правило: краулер не пишется.
    if (ev.step !== 'request_submitted') return 'skipped_bot';
    visitor = null;
  }
  const hash = visitor
    ? visitorHash(visitor.ip, visitor.userAgent, currentDay(), process.env.CRON_SECRET ?? 'vedar')
    : null;
  // Метка «свой» у самой заявки весит больше куки: заявка владельца из MCP
  // (?self=) приходит без заголовков браузера.
  const marked = 'isSelf' in ev && ev.isSelf === true;
  const isSelf = marked || (visitor ? isSelfVisit(visitor.cookie) : false);
  const reason = ev.step === 'booking_rejected' ? ev.reason : null;
  const step: ServerFunnelStep = ev.step;
  const entityId = 'tool' in ev ? ev.tool : ev.entityId;
  const source = ev.step === 'request_submitted' ? requestSource(ev.kind, ev.door)
    : 'via' in ev ? ev.via
    : ev.source;
  try {
    await db.query(RECORD_FUNNEL_SQL, [step, entityId, hash, isSelf, reason, source]);
    return 'ok';
  } catch (err) {
    const e = err as { message?: string; code?: string } | null;
    console.error(
      `[funnel] серверное событие «${step}» не записано:`,
      e?.message ?? 'неизвестная ошибка',
      `SQLSTATE=${e?.code ?? 'нет'}`,
    );
    return 'not_written';
  }
}

/** Контекст посетителя из заголовков запроса — одной строкой у каждой двери. */
export function visitorFromHeaders(headers: Headers, ip: string): VisitorContext {
  return { ip, userAgent: headers.get('user-agent') ?? '', cookie: headers.get('cookie') };
}
