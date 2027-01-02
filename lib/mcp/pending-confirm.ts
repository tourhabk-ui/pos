/**
 * lib/mcp/pending-confirm.ts — человек нажал «Отправить» на /confirm
 * (#3399, п. 4; слово владельца 15.11 «Делай»).
 *
 * Заявка забирается из отложенных один раз (аргументы и текст черновика
 * стираются в том же запросе), сверяется ревизия плана (правка плана после
 * черновика — отправки нет: человек видел другое), и заявка уходит тем же
 * исполнителем, что у MCP, с согласием, данным человеком на странице
 * (`sentByHuman`). Ответ человеку — тем же правилом, что в чате Кузьмича
 * (chatToolReply): «создана» — только по признаку успеха исполнителя.
 */
import { claimPendingRequest, draftHash, releasePendingRequest, recordPendingSent, markPendingRecorded, PENDING_MIN_OPEN_SECONDS, type ConsentProof } from '@/lib/mcp/pending-request';
import { runPublicTool, planRevisionOf } from '@/app/api/mcp/route';
import { RISK_UNCONFIRMED_CODE, RISK_UNREAD_CODE, type RiskGate, type TourRisk } from '@/lib/mcp/tour-risk';
import { chatToolReply, chatRequestUnconfirmed } from '@/lib/kuzmich/chat-request';
import type { PdConsentPurpose } from '@/lib/legal/pd-consent';

export type PendingSendOutcome =
  | { kind: 'sent'; created: boolean; text: string }
  | { kind: 'gone' }
  /** Рано: страницу не открывали или открыли только что. Заявка цела и ждёт. */
  | { kind: 'not_ready'; reason: 'not_opened' | 'too_early' }
  | { kind: 'plan_changed' }
  /** Черновик уже не тот, что показала страница. Заявка ждёт, страница читает её заново. */
  | { kind: 'draft_changed' }
  /** У мест тура опасность, которую человек ещё не отметил. Заявка ждёт отметки. */
  | { kind: 'risk'; risks: TourRisk[] }
  /** Не дошла по временной причине (лимит, сбой базы) — заявка снова ждёт. */
  | { kind: 'retry'; text: string }
  | { kind: 'failed' };

export const PENDING_GONE_TEXT =
  'Эта заявка уже отправлена или ссылка истекла. Если заявку не отправляли, попросите помощника собрать её заново — придёт новая ссылка.';
export const PENDING_TOO_EARLY_TEXT =
  `Заявка ещё не отправлена: страница открылась только что. Проверьте данные, подождите ${PENDING_MIN_OPEN_SECONDS} секунды и нажмите «Отправить» ещё раз.`;
export const PENDING_NOT_OPENED_TEXT =
  'Заявка ещё не отправлена: Ведар не отметил, что вы открыли страницу. Откройте ссылку из сообщения помощника заново и нажмите «Отправить».';
export const PENDING_PLAN_CHANGED_TEXT =
  'План поездки изменился после того, как помощник подготовил заявку, — отправлять её на прежние данные нельзя. Попросите помощника собрать заявку заново.';
export const PENDING_DRAFT_CHANGED_TEXT =
  'Данные заявки обновились, пока страница была открыта, — заявка не отправлена, но ещё ждёт. Проверьте их и нажмите «Отправить» снова. Если страница не обновилась сама, откройте ссылку ещё раз.';
export const PENDING_RISK_TEXT =
  'Заявка ещё не отправлена: у мест этого тура сейчас действует предупреждение. Прочитайте его, отметьте и нажмите «Отправить» снова.';
export const PENDING_RISK_UNREAD_TEXT =
  'Не удалось проверить коды вулканов и лавинные предупреждения у мест тура — заявка не отправлена, но ещё ждёт. Нажмите «Отправить» через минуту.';
export const PENDING_RATE_LIMITED_TEXT =
  'Слишком много заявок с этого адреса за час — эта заявка не отправлена, но ещё ждёт. Нажмите «Отправить» позже по той же ссылке.';
export const PENDING_FAILED_TEXT =
  'Не удалось отправить заявку: база Ведара не ответила. Попробуйте через минуту — заявка ещё ждёт.';

/**
 * `ip` — ключ лимита записи (всегда строка); `consentIp` — адрес, который
 * ляжет в запись согласия: null, если прокси его не прислал (без выдуманного
 * 127.0.0.1, ревью #3418). `draftHash` — отпечаток того, что показала страница;
 * `riskAck` — ключи предупреждений, которые человек отметил.
 */
export async function sendPendingRequest(token: string, from: { ip: string; consentIp: string | null; userAgent: string; proof: ConsentProof; draftHash: string; riskAck?: readonly string[] }): Promise<PendingSendOutcome> {
  const claim = await claimPendingRequest(token);
  if (claim.kind === 'gone') return { kind: 'gone' };
  if (claim.kind === 'not_ready') return { kind: 'not_ready', reason: claim.reason };
  if (claim.kind === 'failed') return { kind: 'failed' };
  /** До записи не дошло — заявка ждёт дальше; срок ссылки вышел — её больше нет. */
  const backToWaiting = async (): Promise<boolean> => {
    const back = await releasePendingRequest(token, claim);
    if (!back) await markPendingRecorded(token, false);
    return back;
  };
  if (draftHash(token, claim) !== from.draftHash) {
    return (await backToWaiting()) ? { kind: 'draft_changed' } : { kind: 'gone' };
  }
  const planId = typeof claim.args.plan_id === 'string' ? claim.args.plan_id.trim() : '';
  if (planId && claim.planRevision !== null && (await planRevisionOf(planId)) !== claim.planRevision) {
    await markPendingRecorded(token, false);
    return { kind: 'plan_changed' };
  }
  const risk: RiskGate = { ack: from.riskAck ?? [] };
  try {
    const out = await runPublicTool({
      toolName: claim.tool,
      rawArguments: { ...claim.args, consent: true },
      ip: from.ip,
      userAgent: from.userAgent.slice(0, 200),
      // Черновик владельца (?self=) и после отправки — свой: не спрос и не
      // будит партнёра (#3951; до этого отправка теряла метку).
      self: claim.isSelf,
      sentByHuman: { ip: from.consentIp, proof: from.proof, risk },
      ...(claim.via === 'a2a' ? { via: 'a2a' as const } : {}),
    });
    // Лимит — временный и наступает до исполнителя, то есть до записи: заявка
    // возвращается в ожидание. Сбой исполнителя ('failed') — нет: дошла ли
    // запись, неизвестно, и повтор мог бы её задвоить (ревью #3418).
    // Не вернулась: срок ссылки вышел, пока заявка была забрана, или база не
    // ответила. Вызов остановлен до записи — так и отмечаем: строка теперь
    // живёт сутки, и без отметки повтор агента все эти сутки слышал бы «исход
    // неизвестен» о заявке, которой нет.
    if (out.kind === 'rate_limited' && (await backToWaiting())) return { kind: 'retry', text: PENDING_RATE_LIMITED_TEXT };
    // Проверка опасности дня стоит раньше первой записи (lib/mcp/tour-risk).
    if (out.kind === 'refused' && (out.code === RISK_UNCONFIRMED_CODE || out.code === RISK_UNREAD_CODE)) {
      if (!(await backToWaiting())) return { kind: 'gone' };
      return out.code === RISK_UNREAD_CODE ? { kind: 'retry', text: PENDING_RISK_UNREAD_TEXT } : { kind: 'risk', risks: risk.found ?? [] };
    }
    const reply = chatToolReply(out);
    // Шаг воронки «черновик отправлен» (#3951) — только когда заявка записана:
    // отказ исполнителя (тура нет, мест нет) отправкой не считается.
    if (reply.created) await recordPendingSent(claim);
    // Повтор агента с тем же idempotency_key читает этот исход (#4466): записана
    // — второй не будет, до записи не дошло — ключ свободен. Говорят его сами
    // места записи, а не текст ответа: в тексте есть слова агента (ревью #4473).
    const recorded = out.kind === 'ok' || out.kind === 'refused' || out.kind === 'failed' ? out.recorded ?? null : null;
    if (recorded !== null) await markPendingRecorded(token, recorded);
    return { kind: 'sent', created: reply.created, text: reply.text };
  } catch (err) {
    // Исключение после того, как заявка забрана: дошла ли запись, неизвестно —
    // в ожидание не возвращаем (второе нажатие могло бы её задвоить), честно
    // говорим «не могу подтвердить».
    console.error('[mcp-pending] отправка упала после того, как заявка забрана:', err instanceof Error ? err.message.slice(0, 200) : 'неизвестно');
    return { kind: 'sent', created: false, text: chatRequestUnconfirmed() };
  }
}

/**
 * Чьи тексты согласия человек видит на странице — те же, что запишутся
 * (lib/legal/pd-consent): у поездки целиком — по части, каждой свой адресат.
 */
export function consentPurposesForTool(tool: string, args: { tour?: unknown; stay?: unknown; stay_wanted?: unknown; transfer_destination?: unknown; carrier?: unknown; car?: unknown; selection?: unknown }): PdConsentPurpose[] {
  switch (tool) {
    case 'create_booking_request': return ['operator'];
    case 'create_lead': return ['operators'];
    case 'create_stay_request': return ['stay'];
    case 'request_charter': return ['carrier'];
    case 'create_car_rental_request': return ['rental'];
    case 'create_trip_request': {
      const out: PdConsentPurpose[] = [];
      if (args.tour) out.push('operator');
      if (args.stay) out.push('stay');
      // Машина с названным перевозчиком — ему; без перевозчика жильё на подбор и подбор тура — менеджеру и партнёрам.
      if (args.transfer_destination && args.carrier) out.push('carrier');
      if (args.car) out.push('rental');
      if ((args.transfer_destination && !args.carrier) || args.stay_wanted || args.selection) out.push('operators');
      return out.length ? out : ['operators'];
    }
    default: return ['operator'];
  }
}
