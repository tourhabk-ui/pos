/**
 * POST /api/requests/reschedule { key } — предложение перенести выезд по ключу
 * статуса заявки; { key, answer: 'YYYY-MM-DD' | 'cannot' } — ответ туриста (#5013).
 *
 * Для туриста без MAX и Telegram это единственная дверь ответа. Ключ — в теле,
 * а не в адресе: в логи он не уходит. AUTH: публичный (реестр
 * lib/auth/public-api-routes, `/api/requests`), доступ — по ключу; частота — по
 * IP. База не ответила — 503, а не «предложения нет» (§4.0).
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createRateLimiter, getTrustedClientIp } from '@/lib/rate-limit';
import { REQUEST_KEY_MAX_CHARS, REQUEST_KEY_MIN_CHARS } from '@/lib/mcp/request-status-schema';
import { answerByKey, readOfferByKey } from '@/lib/requests/reschedule/answers';
import { logFail } from '@/lib/requests/reschedule/offers';

export const dynamic = 'force-dynamic';

const limiter = createRateLimiter({ windowMs: 60_000, max: 30 });
const NO_STORE = { 'Cache-Control': 'private, no-store' };

const Schema = z.object({
  key: z.string().trim().min(REQUEST_KEY_MIN_CHARS).max(REQUEST_KEY_MAX_CHARS),
  answer: z.union([z.literal('cannot'), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).optional(),
}).strict();

const fail = (error: string, status: number): NextResponse => NextResponse.json({ success: false, error }, { status, headers: NO_STORE });

export async function POST(req: NextRequest) {
  if (!limiter.check(getTrustedClientIp(req.headers))) return fail('Слишком много запросов. Попробуйте через минуту.', 429);
  const parsed = Schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail('Неверные данные запроса', 400);
  const { key, answer } = parsed.data;
  try {
    let text: string | null = null;
    if (answer) {
      const r = await answerByKey(key, answer === 'cannot' ? { kind: 'cannot' } : { kind: 'date', date: answer });
      if (!r) return fail('Предложения перенести выезд по этой заявке нет.', 404);
      text = r.text;
    }
    return NextResponse.json({ success: true, data: { offer: await readOfferByKey(key), text } }, { headers: NO_STORE });
  } catch (err) {
    logFail('предложение на странице заявки', err);
    return fail(answer ? 'Ответ не записан: сбой на нашей стороне. Нажмите ещё раз через минуту.' : 'Предложение о переносе не прочиталось. Обновите страницу через минуту.', 503);
  }
}
