/**
 * GET /api/admin/analytics/visit-log?hours=48&tab=people&utm=1&nf=1
 * Построчный журнал заходов для вкладки «Посещаемость» админки. Только
 * администратору. Без IP, User-Agent и хэшей (152-ФЗ).
 *
 * Вкладки: people (люди без подозрения на автоматику), suspected, ai
 * (ИИ-краулеры: строки маяка + серверный срез ai_crawler_hits_daily),
 * search (прочие боты, включая поисковые), self.
 */
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/middleware';
import { pool } from '@/lib/db-pool';
import { AI_FAMILY_NAMES } from '@/lib/analytics/bot-detect';
import { SUSPECTED_MIN_REPEATS, visitLogSql, visitLogCountsSql } from '@/lib/analytics/suspected-bot';
import { isVisitTab, type VisitTab } from '@/lib/analytics/visit-log';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

export const dynamic = 'force-dynamic';

const MAX_ROWS = 500;

function code(e: unknown): string {
  return typeof e === 'object' && e && 'code' in e ? String((e as { code: unknown }).code) : '';
}

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const sp = new URL(request.url).searchParams;
  const rawHours = Number(sp.get('hours') ?? 48);
  const hours = Number.isFinite(rawHours) ? Math.min(168, Math.max(1, Math.round(rawHours))) : 48;
  const tabParam = sp.get('tab') ?? 'people';
  const tab: VisitTab = isVisitTab(tabParam) ? tabParam : 'people';
  // На вкладке «ИИ-краулеры» фильтры «Только с UTM» и «Только 404» скрыты —
  // выбранные на другой вкладке, они не должны сужать её строки маяка.
  const utmOnly = tab !== 'ai' && sp.get('utm') === '1';
  const nfOnly = tab !== 'ai' && sp.get('nf') === '1';

  try {
    let withUtm = true;
    let rows;
    try {
      rows = await pool.query(visitLogSql(tab, utmOnly, nfOnly, true), [hours, SUSPECTED_MIN_REPEATS, MAX_ROWS, AI_FAMILY_NAMES]);
    } catch (e) {
      if (code(e) !== '42703') throw e;
      withUtm = false;
      rows = await pool.query(visitLogSql(tab, utmOnly, nfOnly, false), [hours, SUSPECTED_MIN_REPEATS, MAX_ROWS, AI_FAMILY_NAMES]);
    }
    const counts = await pool.query<Record<string, number>>(visitLogCountsSql(withUtm), [hours, SUSPECTED_MIN_REPEATS, AI_FAMILY_NAMES]);
    const countsRow: Record<string, number> | null = counts.rows[0] ? { ...counts.rows[0] } : null;
    // Счётчик вкладки «ИИ-краулеры» = строки маяка + серверные хиты: ИИ-краулеры
    // без JS в маяк не попадают, иначе вкладка показывала бы 0 при непустом срезе.
    if (countsRow) {
      try {
        const days = Math.max(1, Math.ceil(hours / 24));
        const srv = await pool.query<{ hits: number }>(
          `SELECT COALESCE(SUM(hits), 0)::int AS hits FROM ai_crawler_hits_daily
            WHERE day >= (NOW() AT TIME ZONE 'Asia/Kamchatka')::date - $1::int`,
          [days],
        );
        countsRow.ai = Number(countsRow.ai ?? 0) + Number(srv.rows[0]?.hits ?? 0);
      } catch (e) {
        // Таблицы ещё нет (миграция 1565 не накатана) — остаётся счёт маяка.
        logSwallowedFailure('admin/visit-log', 'счётчик серверных хитов ИИ-краулеров', e);
      }
    }

    let aiServer: unknown[] | null = null;
    let aiSummary: { crawlers: Array<{ ua_family: string; hits: number }>; top_paths: Array<{ path: string; hits: number }> } | null = null;
    if (tab === 'ai') {
      try {
        const days = Math.max(1, Math.ceil(hours / 24));
        const list = await pool.query(
          `SELECT to_char(day, 'DD.MM') AS day, ua_family, path, status_code, hits
             FROM ai_crawler_hits_daily
            WHERE day >= (NOW() AT TIME ZONE 'Asia/Kamchatka')::date - $1::int
            ORDER BY day DESC, hits DESC
            LIMIT 300`,
          [days],
        );
        aiServer = list.rows;
        const crawlers = await pool.query(
          `SELECT ua_family, SUM(hits)::int AS hits FROM ai_crawler_hits_daily
            WHERE day >= (NOW() AT TIME ZONE 'Asia/Kamchatka')::date - $1::int
            GROUP BY ua_family ORDER BY hits DESC`,
          [days],
        );
        const top = await pool.query(
          `SELECT path, SUM(hits)::int AS hits FROM ai_crawler_hits_daily
            WHERE day >= (NOW() AT TIME ZONE 'Asia/Kamchatka')::date - $1::int
            GROUP BY path ORDER BY hits DESC LIMIT 5`,
          [days],
        );
        aiSummary = { crawlers: crawlers.rows, top_paths: top.rows };
      } catch (e) {
        // Таблицы ещё нет (миграция 1565 не накатана) — срез пуст, журнал живёт.
        logSwallowedFailure('admin/visit-log', 'серверный срез ИИ-краулеров', e);
      }
    }

    return NextResponse.json({
      success: true,
      data: {
        tab, hours, utm_columns: withUtm,
        counts: countsRow,
        rows: rows.rows,
        ai_server: aiServer,
        ai_summary: aiSummary,
      },
    });
  } catch (e) {
    logSwallowedFailure('admin/visit-log', 'журнал заходов', e);
    return NextResponse.json({ success: false, error: 'Журнал заходов не прочитался' }, { status: 503 });
  }
}
