/**
 * Ключ внутреннего доклада прокси start.js → /api/analytics/ai-crawler.
 * Не сам CRON_SECRET: производная строка, чтобы ключ кронов не ходил между
 * процессами лишний раз. Та же формула продублирована в start.js (CommonJS).
 */
import { createHash } from 'crypto';

export const INTERNAL_REPORT_HEADER = 'x-vedar-internal-report';

export function internalReportKey(secret: string | undefined): string | null {
  if (!secret) return null;
  return createHash('sha256').update(`vedar-ai-crawler-report:${secret}`).digest('hex');
}
