/**
 * Ежедневный сбор сводки /hub/admin/seo-geo с раннера GitHub Actions — без ИИ.
 * Логика и правила — lib/seo-geo/daily-auto.ts.
 *
 *   npx tsx scripts/seo-geo-daily.ts [--dry-run]
 *
 * Код выхода: 0 — все три источника записаны (или собраны при --dry-run);
 * 1 — хотя бы один источник не записан, пропущен из-за отсутствия ключа или не собран.
 * В журнал идут только имена ключей, состояния и числа.
 */
import { appendFileSync } from 'node:fs';
import { kamchatkaToday } from '@/lib/planner/calendar-days';
import { withGatewayRetry, sleep } from '@/lib/seo/webmaster-submit';
import type { Fetcher } from '@/lib/seo/webmaster-census';
import { runDailyAuto } from '@/lib/seo-geo/daily-auto';

const LABEL = { google: 'Google', yandex: 'Яндекс', metrika: 'Метрика' } as const;

async function main(): Promise<number> {
  const dryRun = process.argv.includes('--dry-run');
  const fetcher: Fetcher = withGatewayRetry<Parameters<Fetcher>[1], Awaited<ReturnType<Fetcher>>>(
    (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(60_000) }),
    sleep,
  );
  const today = kamchatkaToday();
  const result = await runDailyAuto({ env: process.env, today, fetcher, dryRun });
  const lines = [
    '## Сводка SEO/GEO по дням — автоматический сбор',
    '',
    'Сегодня по Камчатке: ' + today + (dryRun ? ' (пробный запуск, без записи)' : ''),
    '',
    ...result.outcomes.map((o) => '- ' + LABEL[o.source] + ': ' + o.state + ' — ' + o.text),
  ];
  const text = lines.join('\n');
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n');
  for (const o of result.outcomes) {
    if (o.state === 'failed') console.log('::error::' + LABEL[o.source] + ': ' + o.text);
    else if (o.state === 'skipped_no_key') console.log('::warning::' + LABEL[o.source] + ': ' + o.text);
  }
  return result.ok ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error('::error::Автоматический сбор сводки упал:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  },
);
