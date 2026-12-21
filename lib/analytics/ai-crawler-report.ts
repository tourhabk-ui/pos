/**
 * Доклад прокси start.js (приходит в POST /api/analytics/hit с внутренним заголовком; отдельного публичного пути нет) — служебный доклад прокси start.js о ответе
 * сервера: путь, код ответа, User-Agent запроса. Пишутся только ИИ-краулеры,
 * только семейство (152-ФЗ). Принимается лишь с внутренним ключом, который
 * start.js выводит из CRON_SECRET; снаружи ключ не угадать, а сам заголовок
 * клиента прокси стирает.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { constantTimeEqual } from '@/lib/security/constant-time-equal';
import { classifyAiCrawlerHit, recordAiCrawlerHit } from '@/lib/analytics/ai-crawler-hits';
import { internalReportKey, INTERNAL_REPORT_HEADER } from '@/lib/analytics/internal-report-key';

const Schema = z.object({
  path: z.string().min(1).max(2000),
  status: z.number().int().min(0).max(599),
  ua: z.string().max(1000).optional(),
});

export async function handleAiCrawlerReport(req: NextRequest) {
  const expected = internalReportKey(process.env.CRON_SECRET);
  const got = req.headers.get(INTERNAL_REPORT_HEADER) ?? '';
  if (!expected || !got || !constantTimeEqual(got, expected)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  let body: unknown;
  try { body = await req.json(); }
  catch { return NextResponse.json({ ok: false }, { status: 400 }); }
  const parsed = Schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ ok: false }, { status: 400 });

  const hit = classifyAiCrawlerHit(parsed.data.ua ?? null, parsed.data.path, parsed.data.status);
  if (hit) recordAiCrawlerHit(hit);
  return NextResponse.json({ ok: true, recorded: hit !== null });
}
