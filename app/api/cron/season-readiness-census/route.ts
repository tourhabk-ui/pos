/**
 * GET /api/cron/season-readiness-census — еженедельная перепись готовности
 * сезона владельцу в Telegram (пункт 0.6 плана броней). Сборка —
 * lib/bookings/season-readiness-census.ts; только чтение базы, модель не
 * зовётся.
 *
 * Ног две, как у утренней сводки ядра: супервизор контейнера (start.js) и шаг
 * cron-safety-heartbeat.yml, обе каждые 30 минут. Отдельного файла с
 * расписанием нет: GitHub душит очередь по числу таких файлов, а недельный
 * запуск GitHub может пропустить вовсе. Сама перепись уходит раз в неделю, в
 * понедельник 10:00–13:00 по Камчатке. От дубля держат аренда получасового
 * окна и отметка «отправлено» в журнале прогонов (`metadata.week`).
 *
 * `?dry=1` — собрать и вернуть перепись и текст, ничего не отправляя. Идёт до
 * аренды и окна: пробный вызов настоящую отправку не занимает.
 *
 * Исход:
 *  - 401 — нет секрета;
 *  - 200 — отправлено, либо названный пропуск: окно занято другим
 *    планировщиком, вне окна, уже отправлено на этой неделе. У отправленного
 *    `marked: false` значит, что отметка в журнал не записалась: первый вызов
 *    следующего получаса пришлёт перепись второй раз, если он ещё до 13:00
 *    по Камчатке, а позже повтора нет;
 *  - 502 — не прочитался список компаний, компаний с турами на витрине нет,
 *    журнал отправок не прочитался, Telegram не принял или отправка бросила
 *    исключение. Прогон `failed`. Аренда получаса на отказе не снимается:
 *    второй вызов того же получаса — пропуск, повторит первый вызов
 *    следующего получаса, если он ещё до 13:00 по Камчатке.
 *
 * Тело ответа обычного вызова печатается в лог Actions, поэтому текста и
 * названий компаний в нём нет — только числа. Пробный вызов (`?dry=1`)
 * возвращает и текст, и названия: Actions его не зовёт. Персональных данных туристов в переписи нет вовсе.
 */
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { getCronSecret, diagnoseCronAuth } from '@/lib/auth/cron';
import { claimCronWindow, shouldRun, leaseSkipBody } from '@/lib/agents/cron-lease';
import { recordCronRun } from '@/lib/agents/cron-heartbeat';
import { logAgentRun } from '@/lib/agents/run-logger';
import { notifyOwnerSeasonReadiness } from '@/lib/telegram/admin-notify';
import {
  SEASON_READINESS_AGENT_ID, buildSeasonReadinessText, isSeasonReadinessWindow, readSeasonReadiness,
  seasonReadinessAlreadySent, seasonReadinessCounts, seasonReadinessWeek,
} from '@/lib/bookings/season-readiness-census';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const WINDOW_MIN = 30;

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 300);
const sqlstate = (err: unknown): string => (err as { code?: string })?.code ?? 'нет SQLSTATE';

export async function GET(req: Request) {
  const secret = getCronSecret(req);
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return Response.json({ error: 'CRON_SECRET not configured' }, { status: 500 });
  if (!timingSafeCompare(secret, cronSecret)) {
    return Response.json({ error: 'Unauthorized', ...diagnoseCronAuth(req) }, { status: 401 });
  }

  // Пробный прогон — до аренды и окна: ничего не занимает и не пишет.
  if (new URL(req.url).searchParams.get('dry') === '1') {
    try {
      const census = await readSeasonReadiness(new Date());
      return Response.json({ ok: true, dry: true, census, text: buildSeasonReadinessText(census) });
    } catch (err) {
      console.error(`[season-readiness] пробная перепись не собрана: sqlstate=${sqlstate(err)}`, errText(err));
      return Response.json({ ok: false, dry: true, error: 'Перепись не собрана' }, { status: 502 });
    }
  }

  const startedMs = Date.now();
  // `held` — окно отрабатывает другой планировщик. `unknown` (база не ответила
  // при аренде) — работаем: от дубля держит отметка «отправлено» ниже.
  const lease = await claimCronWindow(SEASON_READINESS_AGENT_ID, WINDOW_MIN, 'external');
  if (!shouldRun(lease)) return Response.json(leaseSkipBody(SEASON_READINESS_AGENT_ID, WINDOW_MIN));

  const now = new Date();
  if (!isSeasonReadinessWindow(now)) {
    recordCronRun(SEASON_READINESS_AGENT_ID, startedMs, 'success', { items: 0, metadata: { skip_reason: 'outside_window' } });
    return Response.json({ ok: true, skipped: 'outside_window' });
  }

  const week = seasonReadinessWeek(now);
  const notDelivered = { week, delivered: false };

  let alreadySent: boolean;
  try {
    alreadySent = await seasonReadinessAlreadySent(week);
  } catch (err) {
    // Не знаем, уходила ли перепись: лучше пропустить, чем прислать дважды.
    const code = sqlstate(err);
    console.error(`[season-readiness] журнал отправок не прочитался: sqlstate=${code}`, errText(err));
    recordCronRun(SEASON_READINESS_AGENT_ID, startedMs, 'failed', {
      error: `журнал отправок не прочитался: sqlstate=${code}`, metadata: notDelivered,
    });
    return Response.json({ ok: false, error: 'Журнал отправок не прочитался' }, { status: 502 });
  }
  if (alreadySent) {
    recordCronRun(SEASON_READINESS_AGENT_ID, startedMs, 'success', { items: 0, metadata: { skip_reason: 'already_sent', week } });
    return Response.json({ ok: true, skipped: 'already_sent', week });
  }

  let census: Awaited<ReturnType<typeof readSeasonReadiness>>;
  try {
    census = await readSeasonReadiness(now);
  } catch (err) {
    const code = sqlstate(err);
    console.error(`[season-readiness] список компаний не прочитался: sqlstate=${code}`, errText(err));
    recordCronRun(SEASON_READINESS_AGENT_ID, startedMs, 'failed', {
      error: `список компаний не прочитался: sqlstate=${code}`, metadata: notDelivered,
    });
    return Response.json({ ok: false, error: 'Список компаний не прочитался' }, { status: 502 });
  }
  // Ноль компаний при живой базе — не «всё в порядке»: витрина пуста или
  // условие витрины сломано. Владельцу пустая перепись ничего не скажет.
  if (census.companies.length === 0) {
    console.error('[season-readiness] компаний с турами на витрине нет — перепись не отправлена');
    recordCronRun(SEASON_READINESS_AGENT_ID, startedMs, 'failed', { error: 'компаний с турами на витрине нет', metadata: notDelivered });
    return Response.json({ ok: false, error: 'Компаний с турами на витрине нет' }, { status: 502 });
  }

  let sent: Awaited<ReturnType<typeof notifyOwnerSeasonReadiness>>;
  try {
    sent = await notifyOwnerSeasonReadiness(buildSeasonReadinessText(census));
  } catch (err) {
    // Текст ошибки может нести адрес и подробности сети — в ответ крона не идёт.
    console.error('[season-readiness] отправка бросила исключение:', errText(err));
    recordCronRun(SEASON_READINESS_AGENT_ID, startedMs, 'failed', { error: `отправка бросила исключение: ${errText(err)}`, metadata: notDelivered });
    return Response.json({ ok: false, error: 'Перепись не отправлена' }, { status: 502 });
  }
  if (!sent.ok) {
    recordCronRun(SEASON_READINESS_AGENT_ID, startedMs, 'failed', { error: sent.reason, metadata: notDelivered });
    return Response.json({ ok: false, reason: sent.reason }, { status: 502 });
  }
  const counts = seasonReadinessCounts(census);
  // Отметка пишется после ответа Telegram и до ответа крона: следующий вызов
  // обязан её увидеть. Названий компаний в ней нет — только числа.
  const marked = await logAgentRun({
    agent_id: SEASON_READINESS_AGENT_ID,
    status: census.failures.length > 0 ? 'partial' : 'success',
    started_at: new Date(startedMs), duration_ms: Date.now() - startedMs,
    items_processed: census.companies.length,
    error_msg: census.failures.length > 0 ? `не прочитано: ${census.failures.join(', ')}` : undefined,
    metadata: { week, delivered: true, ...counts },
  });
  if (!marked) console.error('[season-readiness] перепись доставлена, отметка не записалась: возможен повтор в следующем получасе');
  return Response.json({ ok: true, delivered: true, week, marked, failures: census.failures, ...counts });
}
