/**
 * GET /api/miniapp/my-trip — «Моя поездка» мини-приложения MAX и Telegram.
 *
 * AUTH: подписанная initData мессенджера (заголовки x-vedar-init-data и
 * x-vedar-platform) → существующий аккаунт по users.telegram_id /
 * users.max_user_id. Аккаунт не создаётся. Отдаются только брони этого
 * аккаунта, без числа участников, сумм и ПД туриста; телефон оператора —
 * только у подтверждённой брони. Логика и сторожа — lib/miniapp/my-trip.ts,
 * tests/unit/miniapp-my-trip.test.ts.
 */
import type { NextRequest } from 'next/server';
import { query } from '@/lib/database';
import { createRateLimiter, getTrustedClientIp } from '@/lib/rate-limit';

import { loadMiniappTrip } from '@/lib/miniapp/my-trip';
// P1c: та же проверка входа, что у ваучера — initData или сессия vedar_miniapp.
import { voucherAuth as miniappAuth } from '@/app/api/miniapp/voucher/route';
import { json, refusal } from '@/lib/miniapp/respond';

export const dynamic = 'force-dynamic';

const limiter = createRateLimiter({ windowMs: 60_000, max: 30 });

export async function GET(req: NextRequest) {
  if (!limiter.check(getTrustedClientIp(req.headers))) return json({ outcome: 'rate_limited' }, 429);
  const auth = await miniappAuth(req.headers);
  const refused = refusal(auth);
  if (refused || auth.outcome !== 'ok') return refused!;
  try {
    return json(await loadMiniappTrip(auth.userId, { query }));
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error('[miniapp/my-trip] брони не прочитались:', typeof code === 'string' ? `SQLSTATE=${code.slice(0, 10)}` : 'нет SQLSTATE');
    return json({ outcome: 'failed' }, 503);
  }
}
