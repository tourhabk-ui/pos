/**
 * API PR-агента: список и запись публикаций без браузера.
 *
 * GET  /api/admin/pr-studio/agent/publications?date1=&date2=&platform=&limit=&offset=
 *      limit — 1–500, без него 500. Ответ: publications, truncated (есть ещё)
 *      и next_offset (с чего просить дальше; null — страница последняя).
 * POST /api/admin/pr-studio/agent/publications
 *      { "publications": [ { date, platform, title, url, utm_url, utm_source,
 *        utm_campaign, target_url, status } ] }
 *      или одна публикация тем же объектом.
 *
 * Вход: Authorization: Bearer <CRON_SECRET>. Без секрета и с неверным — 401.
 * Админские роуты студии по-прежнему требуют сессию администратора.
 *
 * Примеры:
 *   curl -sS -H "Authorization: Bearer <CRON_SECRET>" \
 *     "https://vedarai.ru/api/admin/pr-studio/agent/publications?platform=habr"
 *   curl -sS -X POST -H "Authorization: Bearer <CRON_SECRET>" \
 *     -H "Content-Type: application/json" \
 *     -d '{"url":"https://habr.com/ru/articles/1/","platform":"Хабр","title":"Текст","date":"2026-12-26","utm_source":"habr","utm_campaign":"zima","target_url":"https://vedarai.ru/tours","status":"published"}' \
 *     https://vedarai.ru/api/admin/pr-studio/agent/publications
 *
 * Повтор с тем же URL обновляет пустые поля и не затирает ручные правки.
 * Ничего не удаляет. Тело — до 64 КБ, записей — до 50.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyCronSecret } from '@/lib/auth/cron';
import { requireAgentCron } from '@/lib/pr-studio/agent-auth';
import {
  AGENT_BODY_MAX, AGENT_LIST_MAX, AGENT_RECORDS_MAX, listAgentPublications, recordsFromAgent,
} from '@/lib/pr-studio/agent-publications';
import { fail, reason } from '@/lib/pr-studio/http';
import { PUBLICATION_STATUSES } from '@/lib/pr-studio/publications-import';
import { applyImportedRecords } from '@/lib/pr-studio/registry-import';
import { readBodyLimited } from '@/lib/mcp/read-body';
import { isRealDate } from '@/lib/analytics/kamchatka-day';

export const dynamic = 'force-dynamic';

/** Сторож периметра видит verifyCronSecret в файле роута; query до проверки отбрасывается. */
function denyUnlessAgent(req: NextRequest): NextResponse | null {
  const denied = requireAgentCron(req);
  if (denied) return denied;
  const headerOnly = { headers: req.headers, url: req.url.split('?')[0] ?? req.url };
  if (!verifyCronSecret(headerOnly)) return fail('Нужен заголовок Authorization: Bearer <CRON_SECRET>', 401);
  return null;
}

const Status = z.enum(PUBLICATION_STATUSES);
const Item = z.object({
  date: z.string().nullable().optional(),
  platform: z.string().min(1, 'Площадка не названа').max(200),
  title: z.string().max(500).nullable().optional(),
  url: z.string().min(1, 'Нужен адрес публикации').max(2000),
  utm_url: z.string().max(2000).nullable().optional(),
  utm_source: z.string().max(100).nullable().optional(),
  utm_medium: z.string().max(100).nullable().optional(),
  utm_campaign: z.string().max(100).nullable().optional(),
  target_url: z.string().max(2000).nullable().optional(),
  status: Status.optional(),
});
const Body = z.union([
  Item,
  z.object({ publications: z.array(Item).min(1).max(AGENT_RECORDS_MAX) }),
]);

const Query = z.object({
  date1: z.string().nullable(),
  date2: z.string().nullable(),
  platform: z.string().min(1).max(100).nullable(),
  limit: z.string().regex(/^\d{1,3}$/).transform(Number).pipe(z.number().min(1).max(AGENT_LIST_MAX)).nullable(),
  offset: z.string().regex(/^\d{1,6}$/).transform(Number).nullable(),
});

export async function GET(req: NextRequest) {
  const denied = denyUnlessAgent(req);
  if (denied) return denied;
  const q = req.nextUrl.searchParams;
  const parsed = Query.safeParse({
    date1: q.get('date1') || null,
    date2: q.get('date2') || null,
    platform: q.get('platform') || null,
    limit: q.get('limit') || null,
    offset: q.get('offset') || null,
  });
  if (!parsed.success) return fail(`Фильтр списка не разобран: limit — 1–${AGENT_LIST_MAX}, offset — целое от 0`, 400);
  const { date1, date2, platform } = parsed.data;
  if ((date1 && !isRealDate(date1)) || (date2 && !isRealDate(date2))) return fail('Дата фильтра — YYYY-MM-DD', 400);
  if (date1 && date2 && date1 > date2) return fail('date1 позже date2', 400);
  try {
    const page = await listAgentPublications({
      platform, date1, date2, limit: parsed.data.limit ?? AGENT_LIST_MAX, offset: parsed.data.offset ?? 0,
    });
    return NextResponse.json({
      success: true, data: { publications: page.publications, truncated: page.truncated, next_offset: page.nextOffset },
    });
  } catch (err) {
    console.error('[pr-studio/agent] список не прочитан:', reason(err));
    return fail('Список публикаций не прочитан', 500);
  }
}

export async function POST(req: NextRequest) {
  const denied = denyUnlessAgent(req);
  if (denied) return denied;
  const raw = await readBodyLimited(req, AGENT_BODY_MAX);
  if (raw === null) return fail('Тело запроса больше 64 КБ', 413);
  let json: unknown = null;
  try { json = raw ? JSON.parse(raw) : null; } catch { json = null; }
  const parsed = Body.safeParse(json);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Запрос не разобран', 400);
  const items = 'publications' in parsed.data ? parsed.data.publications : [parsed.data];
  const built = recordsFromAgent(items);
  if ('error' in built) return fail(built.error, 400);
  try {
    const data = await applyImportedRecords(built.records);
    return NextResponse.json({ success: true, data });
  } catch (err) {
    console.error('[pr-studio/agent] публикации не записаны:', reason(err));
    return fail('Публикации не записаны', 500);
  }
}
