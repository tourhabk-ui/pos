import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db-pool';
import { s3PublicUrl } from '@/lib/storage/s3';
import { photoCutOf } from '@/lib/images/photo-key';
import { webpOfBytes, webpOfStored } from '@/lib/images/serve-s3-webp';
import { errorsUncached, imageTypeByPath, ourStoredUrl, serveStoredObject } from '@/lib/images/serve-stored';
import { galleryShownSql } from '@/lib/places/gallery-shown';
import { CARD_SOURCE_MAX_BYTES, toCardWebp } from '@/lib/images/gallery-card';

/** Год — только адресу с `?v=`: без него при замене снимка адрес прежний. */
function cacheLong(req: Request): string {
  return new URL(req.url).searchParams.has('v')
    ? 'public, max-age=31536000, immutable'
    : 'public, max-age=86400, stale-while-revalidate=604800';
}
/** Копия не получилась — отдан оригинал: годовой кэш закрепил бы его навсегда. */
const CACHE_ORIGINAL_FALLBACK = 'public, max-age=3600';

/**
 * `?size=card` — копия 480 px для сетки фотоленты (lib/images/gallery-card).
 * Только для байтов, которые сервер вправе скачать (наш бакет, `image_data`);
 * чужой адрес — как раньше, редиректом на оригинал. null — копии нет, отдаётся оригинал.
 */
async function cardCopy(req: Request, source: Uint8Array | { ourUrl: string }): Promise<Response | null> {
  try {
    let bytes: Uint8Array;
    if ('ourUrl' in source) {
      // Запрос без условных заголовков: 304 от хранилища к копии не относится.
      const res = await serveStoredObject(source.ourUrl, new Request(req.url), { cache: cacheLong(req), fallbackType: 'image/jpeg', logScope: 'gallery-card' });
      if (!res.ok) return null;
      if (Number(res.headers.get('content-length') ?? 0) > CARD_SOURCE_MAX_BYTES) return null;
      bytes = new Uint8Array(await res.arrayBuffer());
    } else {
      bytes = source;
    }
    if (bytes.byteLength === 0 || bytes.byteLength > CARD_SOURCE_MAX_BYTES) return null;
    const webp = await toCardWebp(bytes);
    return new NextResponse(new Uint8Array(webp), {
      headers: { 'Content-Type': 'image/webp', 'Cache-Control': cacheLong(req), 'X-Source': 'card', 'X-Content-Type-Options': 'nosniff' },
    });
  } catch (err) {
    console.error('[gallery] копия card не получилась, отдаю оригинал', { message: err instanceof Error ? err.message : String(err) });
    return null;
  }
}

/** Снимок галереи — с нашего домена, как герой места (11.11, lib/images/serve-stored). */
async function sendStored(req: Request, url: string, source: string, forCard = false, shortCache = forCard): Promise<Response> {
  const ours = ourStoredUrl(url);
  if (ours) {
    if (forCard) {
      const card = await cardCopy(req, { ourUrl: ours });
      if (card) return card;
    }
    return serveStoredObject(ours, req, { cache: shortCache ? CACHE_ORIGINAL_FALLBACK : cacheLong(req), fallbackType: imageTypeByPath(url), logScope: 'gallery', source });
  }
  return NextResponse.redirect(url, { status: 302, headers: { 'Cache-Control': cacheLong(req), 'X-Source': source } });
}

export const dynamic = 'force-dynamic';

interface Props { params: Promise<{ arkId: string; position: string }> }

/**
 * GET /api/images/place-gallery/[arkId]/[position] — снимок галереи места.
 *
 * Герой места лежит в `ai_route_images` и отдаётся `/api/images/route/[id]`.
 * Вторая и последующие фотографии — в `place_gallery_photos` (миграция 968),
 * и отдаются отсюда. Разделение не украшение: у `ai_route_images` уникальный
 * индекс по `route_id`, снять который нельзя — `ON CONFLICT (route_id)` стоит
 * в десяти уже применённых миграциях, а те идут только вперёд.
 *
 * Порядок хранилищ — тот же, что у героя, и по той же причине (миграция 944,
 * переезд байтов в S3):
 *
 *   s3_url есть  → объект хранилища: байты с нашего домена (11.11, как у
 *                  героя), чужой адрес — редиректом;
 *   s3_key есть  → то же, адрес из S3_BUCKET (13.10: снимки из
 *                  миграций пишут ключ, не адрес; колонка — 1227);
 *   иначе        → отдаём байты;
 *   ничего       → 404.
 *
 * Строки без всех трёх полей в таблице быть не может — это держит CHECK
 * `place_gallery_photos_has_image`; 404 здесь на случай, если места или
 * позиции нет вовсе.
 */
export async function GET(req: NextRequest, props: Props): Promise<Response> {
  return errorsUncached(await answer(req, props));
}

async function answer(req: NextRequest, { params }: Props): Promise<Response> {
  const { arkId, position } = await params;
  const { searchParams } = new URL(req.url);
  const forCard = searchParams.get('size') === 'card';
  // `?w=320|640|960|1280` — копия по ширине экрана, `?w=og` — превью ссылки (30.12).
  const width = photoCutOf(searchParams.get('w'));

  if (!/^[0-9a-f-]{36}$/.test(arkId)) {
    return new NextResponse('Not found', { status: 404 });
  }
  // Позиция — целое от 1: ноль это герой, он в другой таблице и по другому
  // адресу. Разбор строгий, потому что число идёт прямо в запрос параметром.
  const pos = Number(position);
  if (!Number.isInteger(pos) || pos < 1 || pos > 100) {
    return new NextResponse('Not found', { status: 404 });
  }

  try {
    const { rows } = await pool.query<{
      image_data: Buffer | null; mime_type: string; s3_url: string | null; s3_key: string | null;
    }>(
      // Спрятанный кадр (1263) и снимок партнёра без согласия на карточки
      // мест (1431) не отдаются и по прямому адресу: показа нет нигде, а не
      // только в списке.
      `SELECT g.image_data, g.mime_type, g.s3_url, g.s3_key
         FROM place_gallery_photos g
        WHERE g.ark_id = $1::uuid AND g.position = $2 AND ${galleryShownSql('g')}
        LIMIT 1`,
      [arkId, pos],
    );

    const row = rows[0];

    const storedUrl = row?.s3_url || (row?.s3_key ? s3PublicUrl(row.s3_key) : null);
    const copy = width && storedUrl ? await webpOfStored(storedUrl, width) : null;
    if (copy) return copy;
    // Просили копию, отдан оригинал — ненадолго: копия получится в следующий раз (ревью #4846).
    const shortCache = forCard || width !== null;

    if (row?.s3_url) return await sendStored(req, row.s3_url, 's3', forCard, shortCache);

    const keyUrl = row?.s3_key ? s3PublicUrl(row.s3_key) : null;
    if (keyUrl) return await sendStored(req, keyUrl, 's3-key', forCard, shortCache);

    if (row?.image_data) {
      const small = width ? await webpOfBytes(new Uint8Array(row.image_data), width) : null;
      if (small) return small;
      if (forCard) {
        const card = await cardCopy(req, new Uint8Array(row.image_data));
        if (card) return card;
      }
      // Uint8Array, а не Buffer: с TS 5.9 Buffer<ArrayBufferLike> не проходит
      // в BodyInit. Та же причина, что у героя.
      return new NextResponse(new Uint8Array(row.image_data), {
        headers: {
          'Content-Type': row.mime_type,
          'Cache-Control': shortCache ? CACHE_ORIGINAL_FALLBACK : cacheLong(req),
          'X-Source': 'stored',
        },
      });
    }

    return new NextResponse('Not found', { status: 404 });
  } catch (err) {
    // Отказ хранилища не выдаётся за «снимка нет»: 503 и строка в логе.
    // Молчащий catch здесь уже стоил бы того же, что стоил у героя (§4.0).
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[gallery] снимок не выбрался:', arkId, pos, msg);
    return new NextResponse('Image unavailable', { status: 503 });
  }
}
