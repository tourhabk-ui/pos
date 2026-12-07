/**
 * Общие ответы роутов мини-приложения (/api/miniapp/*): ни один ответ не
 * кэшируется — в нём брони конкретного человека (Cache-Control: private,
 * no-store), и причина отказа уходит кодом, без содержимого initData.
 */
import { NextResponse } from 'next/server';
import type { MiniappAuth } from '@/lib/miniapp/my-trip';

export const NO_STORE = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' } as const;

export function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/** Ответ на неудачный вход; null — вход удался. */
export function refusal(auth: MiniappAuth): NextResponse | null {
  if (auth.outcome === 'ok') return null;
  if (auth.outcome === 'unlinked') return json({ outcome: 'unlinked' });
  if (auth.outcome === 'forbidden') return json({ outcome: 'forbidden', reason: auth.reason }, 401);
  if (auth.outcome === 'not_configured') return json({ outcome: 'not_configured' }, 503);
  return json({ outcome: 'failed' }, 503);
}
