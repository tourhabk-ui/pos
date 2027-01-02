/**
 * POST /api/leads/tour-request — короткая заявка на тур со страницы тура,
 * без входа (lib/requests/tour-request).
 *
 * AUTH: публичный by design. Защита: предел частоты, Zod, обязательное
 * согласие, правила гостя (lib/leads/lead-session: суточный предел адреса и
 * одинаковый текст с разных телефонов — тогда 401 и вход), и подтверждение
 * контакта в боте: до него заявку видит только администратор.
 *
 * Ответ на повтор неотличим от ответа на новую заявку; переписку открывает
 * только ключ новой — как у вопроса о дате (tour-date-question).
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { ONE_LINE } from '@/lib/security/one-line';
import { createRateLimiter, getTrustedClientIp } from '@/lib/rate-limit';
import { buildConsentRecord } from '@/lib/legal/pd-consent';
import { leadPhone, LEAD_PHONE_INVALID } from '@/lib/leads/lead-phone';
import { getPublicBaseUrl } from '@/lib/config';
import { isSelfVisit } from '@/lib/analytics/self-visit';
import { visitorFromHeaders } from '@/lib/funnel/record';
import { LEAD_FORM_KEY_NAME, issueRequestKey, requestPageLinks } from '@/lib/mcp/request-status';
import { notifyOperatorNewLead } from '@/lib/notifications/lead-notify';
import { sendTourRequest, tourRequestFingerprint, tourRequestRefusal, tourRequestSentText } from '@/lib/requests/tour-request';
import { issueLeadContactVerify, releaseLeadVerifiedAtEntry } from '@/lib/leads/contact-verify-service';
import { guestTextNeedsLogin, leadLoginRequiredResponse, leadVisitor } from '@/lib/leads/lead-session';

export const dynamic = 'force-dynamic';

const limiter = createRateLimiter({ windowMs: 60_000, max: 5 });

// Имена полей — как у формы тура: отказ подсвечивает поле на экране.
const Schema = z.object({
  tour_id: z.coerce.number({ error: 'Укажите тур' }).int('Укажите тур').positive('Укажите тур'),
  booking_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата в формате ГГГГ-ММ-ДД').nullish(),
  participants_count: z.coerce.number({ error: 'Сколько человек — числом' }).int('Сколько человек — целым числом')
    .min(1, 'Не меньше одного человека')
    .max(Number.MAX_SAFE_INTEGER, 'Укажите целое число людей'),
  tourist_name: z.string({ error: 'Укажите имя' }).trim().min(2, 'Имя: минимум 2 символа').max(120, 'Имя длиннее 120 символов')
    .regex(ONE_LINE, 'Имя — одной строкой'),
  tourist_phone: z.string({ error: 'Укажите телефон' }).trim().min(1, 'Укажите телефон').max(50, LEAD_PHONE_INVALID),
  special_requests: z.string().trim().max(1000, 'Комментарий длиннее 1000 символов').optional(),
  pd_consent: z.literal(true, { message: 'Нужно согласие на обработку персональных данных' }),
  /** Ключ повтора той же отправки. Не персональные данные. */
  idempotency_key: z.string().regex(/^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|trf-[a-z0-9-]{8,40})$/i).optional(),
});

const fail = (status: number, error: string, field?: string) =>
  NextResponse.json({ success: false, created: false, error, ...(field ? { field } : {}) }, { status });

export async function POST(req: NextRequest) {
  const ip = getTrustedClientIp(req.headers);
  if (!limiter.check(ip)) return fail(429, 'Слишком много запросов. Попробуйте через минуту.');
  const who = await leadVisitor(req);
  if (who instanceof NextResponse) return who;

  let body: unknown;
  try { body = await req.json(); } catch { return fail(400, 'Неверный формат запроса'); }
  const parsed = Schema.safeParse(body);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return fail(400, first?.message ?? 'Неверные данные формы', String(first?.path?.[0] ?? ''));
  }
  const d = parsed.data;
  const phone = leadPhone(d.tourist_phone);
  if (!phone) return fail(400, LEAD_PHONE_INVALID, 'tourist_phone');
  const consent = buildConsentRecord(true, ip, 'tour-form');
  if (!consent) return fail(400, 'Нужно согласие на обработку персональных данных', 'pd_consent');

  const comment = d.special_requests || null;
  if (!who.user && await guestTextNeedsLogin(comment, phone)) return leadLoginRequiredResponse();

  const isSelf = isSelfVisit(req.headers.get('cookie'));
  const outcome = await sendTourRequest({
    tourId: d.tour_id, date: d.booking_date ?? null, participants: d.participants_count,
    name: d.tourist_name, phone, comment, consent, isSelf,
    sourceUrl: `${getPublicBaseUrl()}/catalog/tours/${d.tour_id}`,
    verifiedVia: who.messenger,
    visitor: visitorFromHeaders(req.headers, ip),
    formKey: d.idempotency_key ?? null,
    formFp: d.idempotency_key ? tourRequestFingerprint({
      tourId: d.tour_id, date: d.booking_date ?? null, participants: d.participants_count, phone, name: d.tourist_name,
    }) : null,
  });
  const refusal = tourRequestRefusal(outcome);
  if (refusal || outcome.state !== 'sent') {
    return fail(refusal?.status ?? 503, refusal?.error ?? 'Не удалось записать заявку — попробуйте через минуту.', refusal?.field);
  }

  const { leadId } = outcome;
  const verify = await issueLeadContactVerify(leadId);
  // Рабочему чату — сразу, с пометкой о контакте; оператору лично — после подтверждения.
  if (outcome.created && !isSelf) {
    void notifyOperatorNewLead({
      leadId, name: d.tourist_name, phone, comment: outcome.comment, routeTitle: outcome.tourTitle,
      forPartner: outcome.operatorId ? { name: outcome.operatorName ?? outcome.operatorId, outcome: null } : undefined,
      awaitingContact: !who.messenger,
    }).catch((e: unknown) => {
      console.error(`[tour-request] уведомление о заявке ${leadId} не отправлено:`, e instanceof Error ? e.message : e);
    });
  }
  if (outcome.created && who.messenger) {
    void releaseLeadVerifiedAtEntry(leadId, who.messenger).catch((e: unknown) => {
      console.error(`[tour-request] заявка ${leadId} после входа через мессенджер не выдана:`, e instanceof Error ? e.message : e);
    });
  }
  const key = await issueRequestKey({ leadId }, LEAD_FORM_KEY_NAME, { opensChat: outcome.created && !isSelf });
  return NextResponse.json({
    success: true, created: true,
    data: {
      message: tourRequestSentText(!who.messenger, verify !== null),
      awaiting_contact: !who.messenger,
      ...requestPageLinks(key),
      verify,
    },
  }, { status: 201 });
}
