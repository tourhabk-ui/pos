// /robots.txt Ведара. Раньше файл собирал app/robots.ts, но
// MetadataRoute.Robots не умеет выводить директиву «Content-Signal:»
// (аудит isitagentready.com 26.12), поэтому текст собирает
// lib/seo/robots-txt: те же правила, плюс «Content-Signal: search=yes,
// ai-input=yes» в группе «User-agent: *». Перепись краулеров
// (recordAgentEntryHit) осталась внутри robots().
//
// Домены партнёров сюда не попадают: next.config.js переписывает их
// /robots.txt на app/partner-site/[key]/robots.txt.
import { buildRobotsTxt } from '@/lib/seo/robots-txt';

export const dynamic = 'force-dynamic';

export async function GET() {
  return new Response(await buildRobotsTxt(), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      // Как отдавал прежний app/robots.ts: файл динамический, без кэша.
      'Cache-Control': 'public, max-age=0, must-revalidate',
    },
  });
}
