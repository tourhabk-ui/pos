/**
 * POST /api/admin/import/operators
 *
 * Действия в одном endpoint:
 *   scrape_operators — парсит visitkamchatka.ru/tour-operators/ → partners
 *
 * scrape_tours и debug_fetch_tours (биржа tours.visitkamchatka.ru через
 * Firecrawl) сняты 10.12 по решению владельца 06.12 («скрейп этого сайта
 * запрещён»; Firecrawl остаётся только у проверки фактов Scout и импорта
 * законов). Остальные действия этого входа (справочники операторов и гидов,
 * debug_fetch, audit_site) читают тот же сайт без Firecrawl и решением не
 * сняты: их судьба — отдельное слово владельца.
 *
 * Auth: requireAdmin
 * Timeweb cron или ручной запуск из /hub/admin
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/middleware';
import { scrapeOperatorDirectory } from '@/lib/services/ingest/visitkamchatka-operators';
import { scrapeGuideDirectory } from '@/lib/services/ingest/visitkamchatka-guides';
import { auditVisitKamchatka } from '@/lib/services/ingest/visitkamchatka-audit';
import { scrapeOperatorTours } from '@/lib/services/operators/operator-tour-scraper';
import { fetchViaBrightData, diagnoseBrightData } from '@/lib/scraping/brightdata';
import { z } from 'zod';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const BodySchema = z.object({
  action: z.enum(['scrape_operators', 'scrape_guides', 'scrape_tours_per_operator', 'debug_fetch', 'audit_site', 'diagnose_brightdata']),
  categories: z.array(z.string()).optional(),
  operator_slug: z.string().optional(),
  dry_run: z.boolean().optional(),
  max_operators: z.number().int().min(1).max(50).optional(),
  section_key: z.string().optional(),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await requireAdmin(req);
  if (auth instanceof NextResponse) return auth;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation error', details: parsed.error.flatten() }, { status: 400 });
  }

  const { action, categories, operator_slug, dry_run, max_operators, section_key } = parsed.data;
  const t0 = Date.now();

  try {
    if (action === 'scrape_operators') {
      const result = await scrapeOperatorDirectory();
      return NextResponse.json({
        ok: true,
        action,
        duration_ms: Date.now() - t0,
        ...result,
      });
    }

    if (action === 'scrape_tours_per_operator') {
      const result = await scrapeOperatorTours({
        categories,
        operatorSlug: operator_slug,
        dryRun: dry_run,
        maxOperators: max_operators,
      });
      return NextResponse.json({
        ok: true,
        action,
        duration_ms: Date.now() - t0,
        ...result,
      });
    }

    if (action === 'scrape_guides') {
      const result = await scrapeGuideDirectory();
      return NextResponse.json({
        ok: true,
        action,
        duration_ms: Date.now() - t0,
        ...result,
      });
    }

    if (action === 'debug_fetch') {
      const url = 'https://visitkamchatka.ru/tour-operators/';
      const html = await fetchViaBrightData(url, { country: 'ru', timeoutMs: 30_000 });
      const classes = html
        ? [...new Set(Array.from(html.matchAll(/class="([^"]+)"/g)).flatMap(m => m[1].split(/\s+/)).filter(c => c.length > 2))]
        : [];
      return NextResponse.json({
        ok: true,
        action,
        duration_ms: Date.now() - t0,
        html_fetched: !!html,
        html_length: html?.length ?? 0,
        html_preview: html?.slice(0, 3000) ?? null,
        top_classes: classes.slice(0, 30),
      });
    }

    if (action === 'diagnose_brightdata') {
      const diag = await diagnoseBrightData();
      return NextResponse.json({
        ok: diag.reachable,
        action,
        duration_ms: Date.now() - t0,
        ...diag,
      });
    }

    if (action === 'audit_site') {
      const audit = await auditVisitKamchatka(section_key ? [section_key] : undefined);
      return NextResponse.json({
        ok: true,
        action,
        duration_ms: Date.now() - t0,
        ...audit,
      });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: msg, duration_ms: Date.now() - t0 }, { status: 500 });
  }
}
