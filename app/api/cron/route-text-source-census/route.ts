/**
 * GET /api/cron/route-text-source-census — у каких видимых маршрутов не записан
 * источник описания. Bearer CRON_SECRET, только чтение, модель не зовётся.
 *
 * Повод — слово владельца 28.12 «да, начни со списка маршрутов»: описания 63
 * маршрутов уже собраны по паспортам, остальные никто не сверял. Правило —
 * lib/routes/description-source; тексты перепись не меняет.
 *
 * Журнал (911) помнит маршрут под тем id, под которым его писали: либо
 * `kamchatka_routes.id`, либо `ark_id`. Спрашиваются оба.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { getCronSecret } from '@/lib/auth/cron';
import { pool } from '@/lib/db-pool';
import {
  ROUTE_TEXT_SOURCES, ROUTE_TEXT_SOURCE_WORDS, linksInFacts, routeTextSource,
  type LastRouteTextWrite, type RouteTextSource,
} from '@/lib/routes/description-source';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

interface Row {
  slug: string | null;
  title: string;
  chars: number;
  starts: string | null;
  source_name: string | null;
  has_pdf: boolean;
  last_write: LastRouteTextWrite | null;
}

/** Маршрутов в одном ответе: список целиком не влез бы в вывод пробы. */
const PAGE = 150;
const QuerySchema = z.object({ from: z.coerce.number().int().min(0).default(0) });

/** Начало текста в списке — чтобы узнать описание, не открывая карточку. */
const START_CHARS = 90;

export async function GET(request: NextRequest) {
  if (!timingSafeCompare(getCronSecret(request), process.env.CRON_SECRET ?? '')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const params = QuerySchema.safeParse({ from: request.nextUrl.searchParams.get('from') ?? undefined });
  if (!params.success) {
    return NextResponse.json({ error: 'from — целое число от нуля' }, { status: 400 });
  }

  try {
    const { rows } = await pool.query<Row>(
      `SELECT r.slug, r.title,
              char_length(COALESCE(r.description, ''))::int AS chars,
              left(btrim(r.description), $1::int) AS starts, r.source_name,
              (NULLIF(btrim(r.official_passport_url), '') IS NOT NULL
                OR NULLIF(btrim(r.pdf_url), '') IS NOT NULL) AS has_pdf,
              (SELECT json_build_object('by', dp.written_by, 'chars', dp.chars, 'facts', dp.facts_given)
                 FROM description_provenance dp
                WHERE dp.entity_id IN (r.id, r.ark_id)
                ORDER BY dp.written_at DESC, dp.id DESC
                LIMIT 1) AS last_write
         FROM kamchatka_routes r
        WHERE r.is_visible = TRUE AND r.merged_into_id IS NULL
        ORDER BY r.title, r.id`,
      [START_CHARS],
    );
    // Видимых маршрутов сотни: пустой ответ — не «всё в порядке», а не то чтение (§4.0).
    if (rows.length === 0) throw new Error('видимых маршрутов не прочитано ни одного');

    const withText = rows.filter((r) => (r.starts ?? '') !== '');
    const bySource = Object.fromEntries(ROUTE_TEXT_SOURCES.map((s) => [s, 0])) as Record<RouteTextSource, number>;
    const items = withText.map((r) => {
      const source = routeTextSource(r.last_write, r.chars);
      bySource[source] += 1;
      return {
        source, slug: r.slug, title: r.title, chars: r.chars, starts: r.starts,
        official_pdf: r.has_pdf, card_from: r.source_name,
        written_by: r.last_write?.by ?? null, links: linksInFacts(r.last_write?.facts).length,
      };
    }).filter((i) => i.source !== 'sourced');
    items.sort((a, b) => ROUTE_TEXT_SOURCES.indexOf(a.source) - ROUTE_TEXT_SOURCES.indexOf(b.source));

    return NextResponse.json({
      probe: 'route_text_source_census_v1',
      routes_total: rows.length,
      without_text: rows.length - withText.length,
      by_source: bySource,
      words: ROUTE_TEXT_SOURCE_WORDS,
      /** Всё, кроме маршрутов с записанной ссылкой на источник; страницами по 150. */
      items_total: items.length,
      from: params.data.from,
      items: items.slice(params.data.from, params.data.from + PAGE),
    });
  } catch (err) {
    const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code: unknown }).code) : '?';
    console.error('[route-text-source-census] перепись не выполнена, SQLSTATE', code, err instanceof Error ? err.message : err);
    return NextResponse.json(
      { probe: 'route_text_source_census_v1', error: 'Перепись не выполнена, причина в логе сервера' },
      { status: 500 },
    );
  }
}
