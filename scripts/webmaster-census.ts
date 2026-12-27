/**
 * Перепись Яндекс Вебмастера с раннера GitHub — только чтение (09.11).
 *
 * Зовётся из .github/workflows/webmaster-census.yml. Окружение для поиска
 * токена собирает `runnerEnv` (lib/seo/webmaster-census-report): секреты по
 * списку имён. В журнал и в сводку прогона идёт
 * `censusDigest` — без значений токенов и без чужих сайтов аккаунта.
 *
 *   npx tsx scripts/webmaster-census.ts <маркер.json>
 */

import { appendFileSync, readFileSync } from 'node:fs';
import { webmasterCensus, type Fetcher } from '@/lib/seo/webmaster-census';
import { runnerEnv, censusDigest, censusOutcome } from '@/lib/seo/webmaster-census-report';
import { kamchatkaToday } from '@/lib/planner/calendar-days';
import { withGatewayRetry, sleep } from '@/lib/seo/webmaster-submit';
import { postMeasurement, webmasterMeasurement } from '@/lib/seo-geo/webmaster-slice';
import { collectAndPostDaily } from '@/lib/seo-geo/daily-collect';

function intField(obj: Record<string, unknown>, key: string, def: number, min: number, max: number): number {
  const v = obj[key];
  const n = typeof v === 'number' ? Math.trunc(v) : def;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
}

async function main(): Promise<number> {
  const markerPath = process.argv[2];
  let marker: Record<string, unknown> = {};
  if (markerPath) {
    const parsed: unknown = JSON.parse(readFileSync(markerPath, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) marker = parsed as Record<string, unknown>;
  }
  const days = intField(marker, 'days', 90, 7, 365);
  const top = intField(marker, 'top', 100, 10, 500);

  const env = runnerEnv(process.env);

  // Сбой шлюза Яндекса (502/503/504) повторяется тем же правилом, что у загрузки.
  const fetcher: Fetcher = withGatewayRetry<Parameters<Fetcher>[1], Awaited<ReturnType<Fetcher>>>(
    (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }),
    sleep,
  );
  const today = kamchatkaToday();
  const census = await webmasterCensus({
    env, fetcher, today, days, topQueries: top,
    // Обход сайта за ссылками — только по маркеру, не в еженедельном прогоне.
    findLinks: marker.links === true && process.env.GITHUB_EVENT_NAME !== 'schedule',
    loadPage: (url) => fetch(url, { redirect: 'manual', headers: { 'User-Agent': 'VedarSeoCensus/1.0' }, signal: AbortSignal.timeout(20_000) }),
  });

  const lines = censusDigest(census, { topQueries: top, examples: 5 });
  const text = lines.join('\n');
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);

  // Срез — в журнал замеров /hub/admin/seo-geo, несостоявшийся тоже.
  const secret = process.env.CRON_SECRET;
  const saved = secret
    ? await postMeasurement(webmasterMeasurement(census, { today, days }), secret)
    : { ok: false as const, error: 'секрета CRON_SECRET нет в окружении' };
  console.log(saved.ok ? `Журнал замеров: ${saved.text}.` : `::warning::Срез не записан в журнал замеров: ${saved.error}`);

  // Дневная статистика для сводки: на проде токена нет, поэтому её кладёт этот раннер.
  // Сбой здесь не меняет итог переписи — только предупреждение.
  if (secret && census.token.found_as) {
    const token = String(env[census.token.found_as] ?? '').trim();
    const daily = token
      ? await collectAndPostDaily({ token, secret, today, fetcher })
      : { ok: false, text: 'токен не найден' };
    console.log(daily.ok ? `Сводка по дням: ${daily.text}.` : `::warning::Сводка по дням: ${daily.text}`);
  }

  const outcome = censusOutcome(census);
  if (outcome.level === 'error') {
    console.log(`::error::Перепись Вебмастера не состоялась: ${outcome.message}`);
    return 1;
  }
  if (outcome.level === 'warning') console.log(`::warning::Перепись Вебмастера неполная: ${outcome.message}`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error('::error::Перепись Вебмастера упала:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  },
);
