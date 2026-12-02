/**
 * /api/tools/[slug] — одно стороннее приложение (GET) и щелчок человека по
 * ссылке на него (POST, click_count). Страниц отдельных приложений больше нет
 * (07.11): /ai-tools/<slug> переадресует на список /prilozheniya, а GET
 * остаётся для тех, кто читает каталог как данные. Рейтинга и счётчика попаданий в ответ
 * Кузьмича здесь нет: первого не было (1341), второе не было ни советом, ни
 * использованием.
 *
 * Счётчик щелчков (проверка пишущих маршрутов 02.12). Аноним крутил его без
 * предела: число в админке и в списке значило не «сколько людей открыли
 * сайт», а «сколько раз кто-то отправил запрос». Теперь с одного адреса одно
 * приложение засчитывается раз в CLICK_REPEAT_WINDOW_MS, и щелчков с адреса —
 * не больше CLICKS_PER_ADDRESS за то же окно. Ответ говорит, засчитан ли
 * щелчок (`counted`); человеку он не мешает ни в каком случае.
 */
import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db-pool';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { createRateLimiter, getTrustedClientIp } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

interface ToolRow {
  id: string; slug: string; name: string; description: string; url: string;
  category: string; tags: string[]; is_free: boolean; click_count: number;
}

interface SimilarRow { slug: string; name: string; category: string; is_free: boolean; }

/** Окно, в котором повторный щелчок того же адреса по тому же приложению не засчитывается. */
const CLICK_REPEAT_WINDOW_MS = 10 * 60_000;
/** Засчитанных щелчков с одного адреса за окно — по всем приложениям вместе. */
const CLICKS_PER_ADDRESS = 30;
const sameApp = createRateLimiter({ windowMs: CLICK_REPEAT_WINDOW_MS, max: 1 });
const perAddress = createRateLimiter({ windowMs: CLICK_REPEAT_WINDOW_MS, max: CLICKS_PER_ADDRESS });
/** Вид имени приложения в каталоге: строчные латинские буквы, цифры и дефис. */
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;

  try {
    const result = await pool.query<ToolRow>(
      `SELECT id, slug, name, description, url, category, tags, is_free, click_count
       FROM external_tools WHERE slug = $1 AND verified = TRUE`,
      [slug]
    );

    if (result.rows.length === 0) {
      return NextResponse.json({ error: 'Приложение не найдено' }, { status: 404 });
    }

    const tool = result.rows[0];

    const similar = await pool.query<SimilarRow>(
      `SELECT slug, name, category, is_free
       FROM external_tools
       WHERE category = $1 AND slug != $2 AND verified = TRUE
       ORDER BY name LIMIT 4`,
      [tool.category, slug]
    );

    return NextResponse.json({ tool, similar: similar.rows });
  } catch (error) {
    logSwallowedFailure('tools', 'чтение приложения', error);
    return NextResponse.json({ error: 'Приложение не загрузилось' }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  // Имя не того вида в каталоге не встречается: считать нечего, а ключ
  // предела не растёт от выдуманных имён.
  if (!SLUG.test(slug)) return NextResponse.json({ ok: true, counted: false });
  const ip = getTrustedClientIp(request.headers);
  // Сначала — повтор того же приложения: он не тратит общий предел адреса.
  if (!sameApp.check(`${ip}:${slug}`) || !perAddress.check(ip)) {
    return NextResponse.json({ ok: true, counted: false });
  }
  try {
    const res = await pool.query(
      `UPDATE external_tools SET click_count = click_count + 1 WHERE slug = $1 AND verified = TRUE`,
      [slug]
    );
    return NextResponse.json({ ok: true, counted: (res.rowCount ?? 0) > 0 });
  } catch (error) {
    // Счётчик щелчков человеку не мешает: ответ прежний, отказ — в лог.
    logSwallowedFailure('tools', 'счётчик щелчков', error);
    return NextResponse.json({ ok: true, counted: false });
  }
}
