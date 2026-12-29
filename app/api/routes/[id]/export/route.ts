/**
 * GET /api/routes/[id]/export
 * Экспорт маршрута в GPX формате.
 */

import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/database';
import { extractTrackpoints } from '@/lib/routes/track';
import { stripTags } from '@/lib/html/text';
import { gpxContentDisposition } from '@/lib/routes/gpx-filename';
import { lineNotWithheldSql } from '@/lib/routes/distance-decision';

export const dynamic = 'force-dynamic';

// AUTH: Public — экспорт маршрута доступен всем (для навигаторов)
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const { searchParams } = new URL(request.url);
  const format = searchParams.get('format') || 'gpx';

  if (!id || !/^[0-9a-f-]{36}$/.test(id)) {
    return NextResponse.json({ error: 'Некорректный ID' }, { status: 400 });
  }
  // Отдаётся только GPX. Прежде любой format молча получал GPX — честнее
  // назвать, что другого формата нет.
  if (format !== 'gpx') {
    return NextResponse.json({ error: 'Поддерживается только format=gpx' }, { status: 400 });
  }

  try {
    // Prefer kamchatka_routes (has geometry column); fall back to agent_route_knowledge view
    const result = await query<{
      id: string; title: string; description: string;
      lat: string; lng: string; location_type: string;
      activity_type: string; category: string;
      payload: Record<string, unknown>; geometry: { type?: string; coordinates?: number[][] } | null;
    }>(
      `SELECT
         COALESCE(kr.id::text, ark.id::text) AS id,
         COALESCE(kr.title, ark.title) AS title,
         COALESCE(kr.description, ark.description) AS description,
         COALESCE(kr.lat::text, ark.lat::text) AS lat,
         COALESCE(kr.lng::text, ark.lng::text) AS lng,
         ark.location_type,
         ark.activity_type,
         ark.category,
         ark.payload,
         COALESCE(kr.geometry, krs.geometry) AS geometry
       FROM agent_route_knowledge ark
       LEFT JOIN kamchatka_routes kr ON kr.id = ark.id
       LEFT JOIN LATERAL (
         -- Трек места может жить отдельной строкой kamchatka_routes:
         -- «Гора Замок» — точка, её трек — маршрут. Связь: metadata.place_ark_id
         -- (backfill скрейпа) или общий source_url
         SELECT geometry FROM kamchatka_routes k2
         WHERE k2.geometry IS NOT NULL
           AND ${lineNotWithheldSql('ark.payload')}
           AND k2.id <> ark.id
           AND (
             k2.metadata->>'place_ark_id' = ark.id::text
             OR (ark.source_url IS NOT NULL AND k2.source_url = ark.source_url)
           )
         LIMIT 1
       ) krs ON TRUE
       WHERE ark.id = $1 AND ark.is_visible = TRUE`,
      [id]
    );

    if (!result.rows[0]) {
      return NextResponse.json({ error: 'Маршрут не найден' }, { status: 404 });
    }

    const r = result.rows[0];
    const payload = (r.payload as Record<string, unknown>) ?? {};

    // Трек из всех исторических мест хранения — общая логика с карточкой маршрута
    let trackpoints = extractTrackpoints(r.geometry, payload);

    // Fallback: если нет trackpoints, используем центр маршрута
    if (trackpoints.length === 0 && r.lat && r.lng) {
      trackpoints = [{ lat: parseFloat(r.lat), lng: parseFloat(r.lng) }];
    }

    // Генерация GPX
    const lines: string[] = [];
    lines.push('<?xml version="1.0" encoding="UTF-8"?>');
    lines.push('<gpx version="1.1" creator="Ведар" xmlns="http://www.topografix.com/GPX/1/1">');
    lines.push('  <metadata>');
    lines.push(`    <name>${escapeXml(r.title as string)}</name>`);
    const desc = stripTags((r.description as string) || '').slice(0, 200);
    if (desc) {
      lines.push(`    <desc>${escapeXml(desc)}</desc>`);
    }
    lines.push('    <author>');
    lines.push('      <name>Ведар — vedarai.ru</name>');
    lines.push('    </author>');
    lines.push('  </metadata>');

    if (trackpoints.length > 1) {
      // Track (маршрут с треком)
      lines.push('  <trk>');
      lines.push(`    <name>${escapeXml(r.title as string)}</name>`);
      lines.push('    <trkseg>');
      for (const pt of trackpoints) {
        lines.push(`      <trkpt lat="${pt.lat}" lon="${pt.lng}">`);
        if (pt.elevation) {
          lines.push(`        <ele>${pt.elevation}</ele>`);
        }
        lines.push('      </trkpt>');
      }
      lines.push('    </trkseg>');
      lines.push('  </trk>');
    } else if (trackpoints.length === 1) {
      // Waypoint (одна точка)
      const pt = trackpoints[0];
      lines.push(`  <wpt lat="${pt.lat}" lon="${pt.lng}">`);
      lines.push(`    <name>${escapeXml(r.title as string)}</name>`);
      const locType = r.location_type || r.activity_type || r.category;
      if (locType) {
        lines.push(`    <type>${escapeXml(locType as string)}</type>`);
      }
      lines.push('  </wpt>');
    }

    lines.push('</gpx>');

    const gpxContent = lines.join('\n');

    return new NextResponse(gpxContent, {
      headers: {
        'Content-Type': 'application/gpx+xml',
        'Content-Disposition': gpxContentDisposition(r.title as string, r.id),
        'Cache-Control': 'public, max-age=86400',
      },
    });
  } catch (error) {
    console.error('GPX export error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

function escapeXml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
