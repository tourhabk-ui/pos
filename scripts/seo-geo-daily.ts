/**
 * Ежедневный сбор сводки /hub/admin/seo-geo с раннера GitHub Actions — без ИИ.
 * Логика и правила — lib/seo-geo/daily-auto.ts.
 *
 *   npx tsx scripts/seo-geo-daily.ts [--dry-run]
 *
 * Код выхода: 0 — источники записаны (или собраны при --dry-run) либо пропущены
 * с предупреждением только из-за отсутствия ключа;
 * 1 — ошибка API, записи или другой сбой настроенного источника.
 * В журнал идут только имена ключей, состояния и числа.
 */
import { appendFileSync } from 'node:fs';
import { kamchatkaToday } from '@/lib/planner/calendar-days';
import { withGatewayRetry, sleep } from '@/lib/seo/webmaster-submit';
import type { Fetcher } from '@/lib/seo/webmaster-census';
import { runDailyAuto, finishDailyAuto } from '@/lib/seo-geo/daily-auto';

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
  const code = finishDailyAuto(result);
  // Не пробный запуск. Отказ очереди не меняет код сводки.
  // Под VITEST не ходим в сеть: сторож скрипта ждёт выход, а не ответ прода.
  if (!dryRun && process.env.VITEST !== 'true') await syncClaudeQuietly();
  return code;
}

async function syncClaudeQuietly(): Promise<void> {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    console.log('Очередь Клода не разобрана: нет CRON_SECRET');
    return;
  }
  try {
    const res = await fetch('https://vedarai.ru/api/admin/seo-geo/tasks/claude-sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(60_000),
    });
    console.log('Очередь Клода: HTTP ' + res.status);
  } catch (err) {
    console.error('[seo-geo-daily] очередь Клода не разобрана:', err instanceof Error ? err.name : 'ошибка');
  }
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error('::error::Автоматический сбор сводки упал:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  },
);
