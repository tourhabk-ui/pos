/**
 * GET /api/cron/passport-length-census — где длина на карточке маршрута спорит
 * с его официальным паспортом или не говорит, что это путь в одну сторону.
 *
 * Повод — слово владельца 28.12 «проверим все паспорта и маршруты в таком
 * случае»: 14 км к озеру Тополовому оказались дорогой только туда. Правило —
 * lib/routes/passport-length.
 *
 * Только чтение, модель не зовётся. Маршруты, чей паспорт записан ссылкой, но не
 * распознан, названы отдельно: они не проверены, а не «сошлись» (§4.0).
 */
import { NextRequest, NextResponse } from 'next/server';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { getCronSecret } from '@/lib/auth/cron';
import { pool } from '@/lib/db-pool';
import {
  LENGTH_VERDICTS, judgeCardLength, readPassportFacts, readPassportLength, type LengthVerdict,
} from '@/lib/routes/passport-length';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

interface Row {
  route_id: string;
  slug: string | null;
  title: string;
  distance_km: string | null;
  distance_note: string | null;
  duration_hours: string | null;
  season: string | null;
  route_type: string | null;
  description: string | null;
  pdf_url: string | null;
  markdown: string | null;
}

/** Предложения описания, где названы километры: их сверяют глазами. */
function kmSentences(description: string | null): string[] {
  return (description ?? '').split(/(?<=[.!?])\s+/).filter((s) => /\d\s*(км|километр)/iu.test(s)).slice(0, 4);
}

export async function GET(request: NextRequest) {
  if (!timingSafeCompare(getCronSecret(request), process.env.CRON_SECRET ?? '')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { rows } = await pool.query<Row>(
      `SELECT r.id::text AS route_id, r.slug, r.title, r.distance_km::text, r.distance_note,
              r.duration_hours::text, r.season, r.route_type, r.description,
              COALESCE(o.pdf_url, NULLIF(btrim(r.official_passport_url), ''), NULLIF(btrim(r.pdf_url), '')) AS pdf_url,
              o.markdown
         FROM kamchatka_routes r
         LEFT JOIN route_passport_ocr o ON o.route_id = r.id
        WHERE r.is_visible = true AND r.merged_into_id IS NULL
        ORDER BY r.title, r.id`,
    );

    const byVerdict = Object.fromEntries(LENGTH_VERDICTS.map((v) => [v, 0])) as Record<LengthVerdict, number>;
    const items = [];
    for (const r of rows) {
      if (r.markdown === null) continue;
      const passport = readPassportLength(r.markdown);
      const km = r.distance_km === null ? null : Number(r.distance_km);
      const verdict = judgeCardLength(passport, km, r.distance_note);
      byVerdict[verdict] += 1;
      items.push({
        verdict,
        route_id: r.route_id,
        slug: r.slug,
        title: r.title,
        card: {
          km, note: r.distance_note, hours: r.duration_hours === null ? null : Number(r.duration_hours),
          season: r.season, type: r.route_type,
        },
        // Сезон, время и вид — строками паспорта, без приговора: их сверяет человек.
        passport: { length: passport.raw, side_from: passport.sideFrom, ...readPassportFacts(r.markdown) },
        pdf_url: r.pdf_url,
        text_km: kmSentences(r.description),
      });
    }
    items.sort((a, b) => LENGTH_VERDICTS.indexOf(b.verdict) - LENGTH_VERDICTS.indexOf(a.verdict));
    const notRead = rows.filter((r) => r.markdown === null && r.pdf_url !== null);

    return NextResponse.json({
      probe: 'passport_length_census_v1',
      routes_total: rows.length,
      passports_read: items.length,
      by_verdict: byVerdict,
      items,
      /** Паспорт записан ссылкой, но текста нет: длина НЕ проверена. */
      not_read_total: notRead.length,
      not_read: notRead.map((r) => ({
        slug: r.slug, title: r.title, km: r.distance_km === null ? null : Number(r.distance_km),
        note: r.distance_note, pdf_url: r.pdf_url,
      })),
      no_passport_total: rows.length - items.length - notRead.length,
    });
  } catch (err) {
    const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code: unknown }).code) : '?';
    console.error('[passport-length-census] перепись не выполнена, SQLSTATE', code, err instanceof Error ? err.message : err);
    return NextResponse.json(
      { probe: 'passport_length_census_v1', error: 'Перепись не выполнена, причина в логе сервера' },
      { status: 500 },
    );
  }
}
