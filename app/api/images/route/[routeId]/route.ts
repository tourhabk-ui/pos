import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db-pool';
import { shownPhotoSql, NEVER_SERVED_MODELS } from '@/lib/images/origin';
import { s3PublicUrl } from '@/lib/storage/s3';
import { photoCutOf } from '@/lib/images/photo-key';
import { webpOfBytes, webpOfStored } from '@/lib/images/serve-s3-webp';
import { errorsUncached, imageTypeByPath, ourStoredUrl, serveStoredObject } from '@/lib/images/serve-stored';

export const dynamic = 'force-dynamic';

interface Props { params: Promise<{ routeId: string }> }

/**
 * GET /api/images/route/[routeId] — отдать изображение места из хранилища.
 *
 * Раньше эндпоинт АВТОГЕНЕРИРОВАЛ AI-картинку при её отсутствии. AI-картинки
 * чужих пейзажей больше не показываются (решение владельца 2026-07-17:
 * честный градиент вместо AI-фото), поэтому генерация убрана — только отдача
 * уже сохранённого (реальные wikimedia-фото и legacy-блобы). Нет — 404.
 *
 * ДВА ХРАНИЛИЩА НА ВРЕМЯ ПЕРЕЕЗДА (миграция 944). Снимки переезжают из базы
 * в S3 партиями: замер 08.09 показал 439,6 МБ бинарей в PostgreSQL — больше
 * половины всей базы. Пока переезд идёт, у строки может быть либо ссылка,
 * либо байты, и порядок такой:
 *
 *   s3_url есть   → объект хранилища: байты с нашего домена (11.11, ниже),
 *                   чужой адрес источника — редиректом;
 *   s3_key есть   → то же, адрес собирается из S3_BUCKET (13.10:
 *                   снимки из миграций пишут ключ, не адрес — имени бакета в
 *                   репозитории нет, как у клипов туров, 1194);
 *   иначе         → отдаём image_data, как отдавали всегда;
 *   ничего        → 404, снимка нет.
 *
 * Порядок не переставлять: строка с обоими полями — это снимок, чей объект
 * уже подтверждён, а байты ещё не убраны. Отдавать в этом случае байты не
 * ошибка, но лишняя работа базе, ради снятия которой переезд и затеян.
 */
/**
 * `?size=card` — карточка (миграция 1138, аудит 01.10): уменьшенная копия,
 * если она уже сделана. Пока её нет — оригинал, но с КОРОТКИМ кэшем:
 * перенаправление «навсегда» на оригинал браузер держал бы год и копию не
 * увидел бы никогда.
 */
const CACHE_VERSIONED = 'public, max-age=31536000, immutable';
/** Адрес без `?v=` при замене снимка не меняется — помнить его год нельзя. */
const CACHE_DAY = 'public, max-age=86400, stale-while-revalidate=604800';
const CACHE_UNTIL_THUMB = 'public, max-age=3600';
// Просили копию, отдан оригинал — тоже ненадолго: копия получится в следующий раз (ревью #4846).

/**
 * Снимок места — с нашего домена (11.11). До этого дня раздача отвечала 302
 * на s3.twcstorage.ru, и на телефоне владельца снимки со второго домена не
 * грузились; после #2841 снимки «Лагуны» тем же путём у него видны — значит,
 * причина в втором домене, и места переходят туда же (lib/images/serve-stored).
 * Адрес не нашего бакета (у части снимков `s3_url` — адрес источника) сервер
 * не скачивает: такой — редиректом, как раньше.
 */
async function sendStored(req: Request, url: string, cache: string, source: string): Promise<Response> {
  const ours = ourStoredUrl(url);
  if (ours) {
    return serveStoredObject(ours, req, { cache, fallbackType: imageTypeByPath(url), logScope: 'images/route', source });
  }
  return NextResponse.redirect(url, { status: 302, headers: { 'Cache-Control': cache, 'X-Source': source } });
}

export async function GET(req: NextRequest, props: Props): Promise<Response> {
  return errorsUncached(await answer(req, props));
}

async function answer(req: NextRequest, { params }: Props): Promise<Response> {
  const { routeId } = await params;
  const cacheLong = req.nextUrl.searchParams.has('v') ? CACHE_VERSIONED : CACHE_DAY;
  const forCard = req.nextUrl.searchParams.get('size') === 'card';
  // `?w=320|640|960|1280` — копия по ширине экрана, `?w=og` — превью ссылки (30.12); карточке без готовой копии — 640.
  const width = photoCutOf(req.nextUrl.searchParams.get('w')) ?? (forCard ? 640 : null);

  if (!/^[0-9a-f-]{36}$/.test(routeId)) {
    return new NextResponse('Not found', { status: 404 });
  }

  try {
    // Порядок детерминированный: сначала реальные снимки (wikimedia/ручная
    // загрузка), потом legacy-блобы. Раньше без ORDER BY какая строка
    // попадалась первой — та и уходила, включая случаи, когда постер канала
    // выбирал этот URL ради wikimedia-фото, а эндпоинт отдавал другой блоб.
    const { rows } = await pool.query(
      // Снимок партнёра без согласия (1263) и снятый за качество кадра (1549)
      // не отдаются и по прямому адресу.
      `SELECT image_data, mime_type, s3_url, s3_key, thumb_url FROM ai_route_images
       WHERE route_id = $1 AND NOT (COALESCE(model, '') = ANY($2::text[]))
       ORDER BY CASE WHEN ${shownPhotoSql('model')} THEN 0 ELSE 1 END,
                created_at DESC
       LIMIT 1`,
      [routeId, [...NEVER_SERVED_MODELS]],
    );

    const row = rows[0];

    if (forCard && row?.thumb_url) {
      return await sendStored(req, row.thumb_url as string, cacheLong, 's3-thumb');
    }

    const storedUrl = (row?.s3_url as string | null | undefined)
      || (typeof row?.s3_key === 'string' && row.s3_key ? s3PublicUrl(row.s3_key) : null);
    const copy = width && storedUrl ? await webpOfStored(storedUrl, width) : null;
    if (copy) return copy;
    const originalCache = width ? CACHE_UNTIL_THUMB : cacheLong;

    if (row?.s3_url) {
      // Снимок уже в объектном хранилище: база из пути уходит, байты идут
      // с нашего домена (11.11), чужой адрес источника — редиректом.
      return await sendStored(req, row.s3_url as string, originalCache, 's3');
    }

    // Ключ без адреса — снимок из миграций (13.10); без S3_BUCKET адреса нет,
    // и тогда остаются байты или 404, а не редирект в корень хранилища.
    const keyUrl = typeof row?.s3_key === 'string' && row.s3_key ? s3PublicUrl(row.s3_key) : null;
    if (keyUrl) {
      return await sendStored(req, keyUrl, originalCache, 's3-key');
    }

    if (row?.image_data) {
      const small = width ? await webpOfBytes(new Uint8Array(row.image_data as Buffer), width) : null;
      if (small) return small;
      // Uint8Array, а не Buffer: с TS 5.9 Buffer<ArrayBufferLike> не проходит
      // в BodyInit. Копия байтов — честная цена за отсутствие каста.
      return new NextResponse(new Uint8Array(row.image_data as Buffer), {
        headers: {
          'Content-Type': row.mime_type as string,
          'Cache-Control': originalCache,
          'X-Source': 'stored',
        },
      });
    }
  } catch (err) {
    // Молчащий catch превращал поломку хранилища в «картинки нет»: 503 без
    // единой строки в логе, и чинить нечего (§4.0 — отказ не глушится).
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[images] снимок не выбрался:', routeId, msg);
    return new NextResponse('Image unavailable', { status: 503 });
  }

  return new NextResponse('Not found', { status: 404 });
}
