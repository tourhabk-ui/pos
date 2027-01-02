/**
 * POST /api/requests/pending/send { token, pd_consent: true } — человек
 * нажал «Отправить» на /confirm (#3399, п. 4; слово владельца 15.11 «Делай»).
 *
 * Только здесь заявка ИИ-агента записывается и уходит адресату. Согласие —
 * галочка человека на странице (источник request-page), а не флаг агента.
 * Второе нажатие ничего не отправит: заявка забирается один раз.
 *
 * AUTH: публичный (префикс /api/requests в реестре); доступ — по токену и
 * с Origin сайта (fromVedarPage, ревью #3418) — барьер, не доказательство.
 * Третий исход (§4.0): база не ответила — 503 и «заявка ещё ждёт».
 *
 * Отправка принимается, только если страницу открывали (`/api/requests/pending`
 * отметил `opened_at`) не меньше PENDING_MIN_OPEN_SECONDS назад: иначе 425 или
 * 409 без изменения заявки. Это замедление, а не доказательство человека.
 * Так же — счётная задача `work` (lib/mcp/confirm-work) и отпечаток показанного
 * черновика `draft_hash`; `risk_ack` — предупреждения, которые человек отметил (#5111).
 */
import { NextRequest, NextResponse } from 'next/server';
import { requireLeadSession } from '@/lib/leads/lead-session';
import { z } from 'zod';
import { createRateLimiter, getTrustedClientIp, getTrustedClientIpOrNull } from '@/lib/rate-limit';
import { fromVedarPage, consentProof } from '@/lib/mcp/pending-request';
import { confirmWorkDone } from '@/lib/mcp/confirm-work';
import { sendPendingRequest, PENDING_GONE_TEXT, PENDING_PLAN_CHANGED_TEXT, PENDING_FAILED_TEXT, PENDING_TOO_EARLY_TEXT, PENDING_NOT_OPENED_TEXT, PENDING_DRAFT_CHANGED_TEXT, PENDING_RISK_TEXT } from '@/lib/mcp/pending-confirm';

export const dynamic = 'force-dynamic';

const limiter = createRateLimiter({ windowMs: 60_000, max: 10 });
const Schema = z.object({
  token: z.string().trim().regex(/^[A-Za-z0-9_-]{32}$/),
  pd_consent: z.boolean(),
  // Отпечаток показанного черновика и ответ на задачу страницы (#5111). Вкладка,
  // открытая до выката, их не знает — она слышит «откройте ссылку ещё раз».
  draft_hash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  work: z.number().int().nonnegative().optional(),
  risk_ack: z.array(z.string().max(300)).max(20).optional(),
});

export async function POST(req: NextRequest) {
  if (!fromVedarPage(req.headers)) {
    return NextResponse.json({ success: false, error: 'Открыть и отправить заявку можно только на странице Ведара по ссылке из сообщения помощника.' }, { status: 403 });
  }
  const ip = getTrustedClientIp(req.headers);
  if (!limiter.check(ip)) {
    return NextResponse.json({ success: false, error: 'Слишком много запросов. Попробуйте через минуту.' }, { status: 429 });
  }
  // Заявка — только после входа (слово владельца 14.12, lib/leads/login-gate):
  // аноним получает 401 до разбора тела и ничего не записывает.
  const session = await requireLeadSession(req);
  if (session instanceof NextResponse) return session;
  let body: unknown;
  try { body = await req.json(); } catch {
    return NextResponse.json({ success: false, error: 'Неверный формат запроса' }, { status: 400 });
  }
  const parsed = Schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: 'Неверные данные запроса' }, { status: 400 });
  }
  // Без галочки отправлять нечего: согласие даёт человек, а не помощник.
  if (parsed.data.pd_consent !== true) {
    return NextResponse.json({ success: false, error: 'Нужно согласие на обработку и передачу персональных данных' }, { status: 400 });
  }
  const { draft_hash: draftHash, work, risk_ack: riskAck } = parsed.data;
  const draftChanged = () => NextResponse.json({ success: false, error: PENDING_DRAFT_CHANGED_TEXT, reason: 'draft_changed' }, { status: 409 });
  if (draftHash === undefined || work === undefined || !(await confirmWorkDone(draftHash, work))) return draftChanged();
  const out = await sendPendingRequest(parsed.data.token, { draftHash, riskAck, ip, consentIp: getTrustedClientIpOrNull(req.headers), userAgent: req.headers.get('user-agent') ?? '', proof: consentProof(req.headers) });
  if (out.kind === 'failed') return NextResponse.json({ success: false, error: PENDING_FAILED_TEXT }, { status: 503 });
  if (out.kind === 'gone') return NextResponse.json({ success: false, error: PENDING_GONE_TEXT }, { status: 410 });
  // Рано (PR-1 разведки PT 02.12): 425 — заявка цела, повтор через пару секунд
  // сработает; 409 — страницу не открывали, нужна ссылка заново. Причина — в
  // `reason`: страница повторяет только по ней, а не по коду (409 отдаёт и
  // plan_changed ниже — там заявка уже забрана, повтор дал бы ложное «410»).
  if (out.kind === 'not_ready') {
    return out.reason === 'too_early'
      ? NextResponse.json({ success: false, error: PENDING_TOO_EARLY_TEXT, reason: 'too_early' }, { status: 425 })
      : NextResponse.json({ success: false, error: PENDING_NOT_OPENED_TEXT, reason: 'not_opened' }, { status: 409 });
  }
  if (out.kind === 'draft_changed') return draftChanged();
  if (out.kind === 'risk') {
    return NextResponse.json({ success: false, error: PENDING_RISK_TEXT, reason: 'risk', risks: out.risks }, { status: 409 });
  }
  if (out.kind === 'plan_changed') return NextResponse.json({ success: false, error: PENDING_PLAN_CHANGED_TEXT }, { status: 409 });
  if (out.kind === 'retry') return NextResponse.json({ success: false, error: out.text }, { status: 503 });
  return NextResponse.json({ success: true, data: { created: out.created, text: out.text } });
}
