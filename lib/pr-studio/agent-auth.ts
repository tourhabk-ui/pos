/**
 * Вход PR-агента: тот же CRON_SECRET, что у кронов, только заголовок
 * Authorization: Bearer. Параметр ?secret= не читается — он оседает в логах.
 * Сравнение — постоянным временем (verifyCronSecret / constantTimeEqual).
 */
import { NextResponse } from 'next/server';
import { verifyCronSecret } from '@/lib/auth/cron';
import { fail } from './http';

type HeaderRequest = { headers: { get(name: string): string | null }; url: string };

/** Секрет только из Bearer: query отбрасывается до проверки. */
export function agentCronRequest(req: HeaderRequest): HeaderRequest {
  return {
    headers: req.headers,
    url: req.url.split('?')[0] ?? req.url,
  };
}

export function requireAgentCron(req: HeaderRequest): NextResponse | null {
  if (verifyCronSecret(agentCronRequest(req))) return null;
  return fail('Нужен заголовок Authorization: Bearer CRON_SECRET', 401);
}
