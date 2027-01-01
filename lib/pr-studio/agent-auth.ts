/**
 * Вход PR-агента: CRON_SECRET только из окружения, только заголовок
 * Authorization: Bearer. Параметр ?secret= не читается.
 * Сравнение — timingSafeEqual по SHA-256: хеши всегда одной длины.
 * Заголовок Authorization в лог не пишется.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { fail } from './http';

type HeaderRequest = { headers: { get(name: string): string | null } };

function bearerToken(req: HeaderRequest): string | null {
  const raw = req.headers.get('authorization');
  if (!raw) return null;
  const m = /^Bearer\s+(\S(?:.*\S)?)$/i.exec(raw.trim());
  return m ? m[1] : null;
}

/** Хеши одинаковой длины: длина исходных строк в сравнение не входит. */
export function cronSecretMatches(provided: string, expected: string): boolean {
  const a = createHash('sha256').update(provided, 'utf8').digest();
  const b = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(a, b);
}

export function requireAgentCron(req: HeaderRequest): NextResponse | null {
  const expected = process.env.CRON_SECRET ?? '';
  const provided = bearerToken(req) ?? '';
  const matched = cronSecretMatches(provided, expected);
  if (matched && expected.length > 0 && provided.length > 0) return null;
  return fail('Нужен заголовок Authorization: Bearer <CRON_SECRET>', 401);
}
