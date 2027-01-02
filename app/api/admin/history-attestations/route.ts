/**
 * GET /api/admin/history-attestations — свидетельства о местах из старых
 * источников для проверки человеком (миграция 1611, #4778).
 *
 * По умолчанию — ждущие проверки (`pending`); `?status=all` — все. Отдаёт
 * первые 25 мест целиком, со всеми их выписками. Каждая
 * запись приходит со строкой для человека (из исходной записи источника, не
 * вторым текстом) и с причиной, по которой её нельзя одобрить, если она есть.
 * Решение — POST /api/admin/history-attestations/review.
 */
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/middleware';
import { query } from '@/lib/database';
import { safeMsg } from '@/lib/errors/sanitize';
import { approvalBlocker, describeAttestation } from '@/lib/history/attestations';
import { parseSignals } from '@/lib/history/signals';
import { historySource } from '@/lib/history/sources';

export const dynamic = 'force-dynamic';

const PLACES_PER_PAGE = 25;

interface Row {
  id: string; place_id: string; place_name: string | null; source_key: string; locator: string;
  source_version: string | null; scan_url: string | null; original_text: string; translated_text: string | null;
  model: string | null; data: unknown; observed_year: number | null; published_year: number | null;
  name_in_source: string | null; old_names: string[]; match_signals: unknown; status: string; reject_reason: string | null;
  reviewed_at: string | null;
}

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;
  const all = request.nextUrl.searchParams.get('status') === 'all';
  // Страницы мест: без сдвига «все» стояли бы на первых 25 местах навсегда
  // (Bugbot к #4791). Номер страницы — с нуля; мусор в параметре — первая страница.
  const rawPage = Number(request.nextUrl.searchParams.get('page') ?? '0');
  const page = Number.isInteger(rawPage) && rawPage >= 0 && rawPage <= 10_000 ? rawPage : 0;
  try {
    // Страница — по местам, а не по строкам: место приходит целиком, сколько бы
    // у него ни было выписок, и не режется на границе страницы (Bugbot к #4785).
    const rows = await query<Row>(
      `WITH shown AS (
         SELECT a.place_id, MIN(p.name) AS place_name, BOOL_AND(a.source_key = 'gvp-votw') AS gvp_only,
                BOOL_OR(a.status = 'pending') AS has_pending
           FROM place_history_attestations a
           LEFT JOIN places p ON p.id::text = a.place_id
          WHERE ($1::boolean OR a.status = 'pending')
          GROUP BY a.place_id
          -- Места, где есть что решать, — раньше рассмотренных: иначе в режиме
          -- «все» разобранные места заслоняли бы ждущие.
          ORDER BY BOOL_OR(a.status = 'pending') DESC, BOOL_AND(a.source_key = 'gvp-votw'),
                   MIN(p.name) NULLS LAST, a.place_id
          LIMIT 25 OFFSET $2::int
       )
       SELECT a.id::text, a.place_id, shown.place_name, a.source_key, a.locator, a.source_version,
              a.scan_url, a.original_text, a.translated_text, a.model, a.data, a.observed_year,
              a.published_year, a.name_in_source, a.old_names, a.match_signals, a.status, a.reject_reason, a.reviewed_at
         FROM place_history_attestations a
         JOIN shown ON shown.place_id = a.place_id
        WHERE ($1::boolean OR a.status = 'pending')
        -- Отрывки книг — первыми: их единицы, а извержений сотни, и за пределом
        -- страницы отрывок ждал бы, пока не решат все извержения (#4781).
        ORDER BY shown.has_pending DESC, shown.gvp_only, shown.place_name NULLS LAST, a.place_id,
                 (a.source_key = 'gvp-votw'), a.observed_year NULLS FIRST, a.id`,
      [all, page * PLACES_PER_PAGE],
    );
    const places = await query<{ n: number }>(
      `SELECT COUNT(DISTINCT place_id)::int AS n
         FROM place_history_attestations
        WHERE ($1::boolean OR status = 'pending')`,
      [all],
    );
    const counts = await query<{ status: string; n: number }>(
      `SELECT status, COUNT(*)::int AS n FROM place_history_attestations GROUP BY status`,
      [],
    );
    const items = rows.rows.map((r) => ({
      id: r.id,
      placeId: r.place_id,
      // Места нет в каталоге — так и говорим, а не прячем запись.
      placeName: r.place_name,
      sourceKey: r.source_key,
      sourceTitle: historySource(r.source_key)?.title ?? null,
      isBook: historySource(r.source_key)?.kind === 'book',
      locator: r.locator,
      sourceVersion: r.source_version,
      scanUrl: r.scan_url,
      originalText: r.original_text,
      translatedText: r.translated_text,
      model: r.model,
      line: describeAttestation(r),
      observedYear: r.observed_year,
      publishedYear: r.published_year,
      nameInSource: r.name_in_source,
      oldNames: r.old_names,
      signals: parseSignals(r.match_signals),
      status: r.status,
      rejectReason: r.reject_reason,
      reviewedAt: r.reviewed_at,
      blocker: r.status === 'pending' ? approvalBlocker(r) : null,
    }));
    return NextResponse.json({
      success: true,
      data: {
        items,
        counts: counts.rows,
        placesShown: new Set(items.map((i) => i.placeId)).size,
        placesTotal: places.rows[0]?.n ?? 0,
        page,
        pageSize: PLACES_PER_PAGE,
        truncated: (places.rows[0]?.n ?? 0) > (page + 1) * PLACES_PER_PAGE,
      },
    });
  } catch (error) {
    console.error('[admin/history-attestations] список не прочитан', safeMsg(error));
    return NextResponse.json(
      { success: false, error: 'Список свидетельств не прочитался, попробуйте позже.' },
      { status: 503 },
    );
  }
}
