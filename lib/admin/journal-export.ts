/**
 * Выгрузка журнала файлом CSV за выбранные камчатские дни, оба включительно
 * (слово владельца 24.12: «нужна возможность выгрузки a2a по датам», «и
 * выгрузка mcp по датам»). Общая часть двух роутов: разбор дат, границы дней,
 * потолок строк, исходы. Что в файле — решает источник.
 *
 * Файл уходит с сайта и живёт сам по себе, поэтому IP, User-Agent и хэш
 * вызывающего источники в него не кладут.
 *
 * Исходы (§4.0): строки; ноль строк (X-Rows: 0, X-Since — первый день журнала);
 * отказ чтения — 503, а не пустой файл. Обрезка по потолку — X-Truncated.
 * Сторожа: tests/unit/journal-export.test.tsx и блоки «выгрузка … по датам» в
 * tests/integration/admin-day-counts.pg.test.ts.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/middleware';
import { pool } from '@/lib/db-pool';
import { calendarDay } from '@/lib/api/public-query';
import { toCSV } from '@/lib/operator/csv';
import { DAY_MS, kamchatkaDayStart, shiftDate } from '@/lib/analytics/kamchatka-day';
import { logText } from '@/lib/log/log-text';

const MAX_ROWS = 50_000;
const MAX_DAYS = 366;

const periodSchema = z.object({ from: calendarDay, to: calendarDay });

export interface JournalSource<Row extends Record<string, unknown>> {
  /** Имя в файле и в логе: `a2a-requests`, `mcp`. */
  name: string;
  /** $1 и $2 — начало и конец периода (конец не входит), $3 — потолок строк, дальше — params. */
  sql: string;
  params?: unknown[];
  table: 'a2a_requests' | 'a2a_dialogs' | 'mcp_tool_calls';
  headers: Record<string, string>;
  toFileRow: (row: Row) => Record<string, unknown>;
}

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

/** `pick` выбирает источник по адресу; null — такого журнала нет. */
export async function exportJournal<Row extends Record<string, unknown>>(
  request: NextRequest,
  pick: (query: URLSearchParams) => JournalSource<Row> | null,
): Promise<NextResponse> {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const query = request.nextUrl.searchParams;
  const source = pick(query);
  if (!source) return bad('Укажите, какой журнал выгрузить');
  const period = periodSchema.safeParse(Object.fromEntries(query));
  if (!period.success) return bad('Укажите обе даты: с какого и по какой день');
  const { from, to } = period.data;
  if (from > to) return bad('Первый день позже последнего');
  const start = kamchatkaDayStart(from);
  const end = kamchatkaDayStart(shiftDate(to, 1));
  if (end.getTime() - start.getTime() > MAX_DAYS * DAY_MS) return bad(`Период длиннее ${MAX_DAYS} дней — выберите короче`);

  try {
    const [res, since] = await Promise.all([
      pool.query<Row>(source.sql, [start.toISOString(), end.toISOString(), MAX_ROWS + 1, ...(source.params ?? [])]),
      pool.query<{ since: string | null }>(
        `SELECT to_char(MIN(created_at) AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD') AS since FROM ${source.table}`,
      ),
    ]);
    const rows = res.rows.slice(0, MAX_ROWS).map(source.toFileRow);
    return new NextResponse(toCSV(rows, source.headers), {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="vedar-${source.name}-${from}_${to}.csv"`,
        'Cache-Control': 'no-store',
        'X-Rows': String(rows.length),
        'X-Truncated': String(res.rows.length > MAX_ROWS),
        'X-Since': since.rows[0]?.since ?? '',
      },
    });
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error(
      `[journal-export] журнал ${source.name} не прочитался: SQLSTATE=${typeof code === 'string' ? logText(code, 10) : 'нет'}`,
      logText(err instanceof Error ? err.message : err, 200),
    );
    return NextResponse.json({ error: 'Журнал не прочитался — попробуйте через минуту' }, { status: 503 });
  }
}
