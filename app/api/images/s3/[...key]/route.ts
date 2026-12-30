import { NextResponse } from 'next/server';
import { s3PublicUrl } from '@/lib/storage/s3';
import { isGatedPhotoKey, photoKeyOf, photoTypeOf, premadeWidthOf, s3WebpVariantOf } from '@/lib/images/photo-key';
import { errorsUncached, serveStoredObject } from '@/lib/images/serve-stored';
import { lighterPremade, PHOTO_MAX_BYTES, serveS3WebpVariant } from '@/lib/images/serve-s3-webp';

export const dynamic = 'force-dynamic';

interface Props { params: Promise<{ key: string[] }> }

/** Сутки в браузере, неделя «устаревшим, пока освежается»: снимок по ключу меняется редко. */
const CACHE = 'public, max-age=86400, stale-while-revalidate=604800';

/**
 * GET /api/images/s3/photos/<…>.jpg — снимок из хранилища по ключу.
 * GET /api/images/s3/images/tours/<…>.(320|640|960|1280).webp — WebP-превью оригинала тура из S3.
 * GET /api/images/s3/videos/<…>.poster.(320|640|960|1280).webp — WebP-обложка видео из S3.
 *
 * GET …/<снимок>.og.jpg — JPEG для превью ссылки.
 * Готовая копия `photos/….1280.webp` тяжелее предела — пережимается на лету (30.12).
 *
 * Байты — с нашего домена, а не редиректом (29.10). Бакета нет — 404.
 * Хранилище ответило «нет объекта» — 404; не ответило или ответило ошибкой —
 * 502 и строка в лог (§4.0: «не смог» не выдаётся за «нет»).
 */
export async function GET(request: Request, props: Props): Promise<Response> {
  return errorsUncached(await answer(request, props));
}

async function answer(request: Request, { params }: Props): Promise<Response> {
  const { key: parts } = await params;
  const variant = s3WebpVariantOf(parts ?? []);
  if (variant && isGatedPhotoKey(variant.sourceKey)) {
    return NextResponse.json({ error: 'Снимок не найден' }, { status: 404 });
  }
  if (variant) {
    return serveS3WebpVariant(variant);
  }

  const key = photoKeyOf(parts ?? []);
  if (!key) return NextResponse.json({ error: 'Снимок не найден' }, { status: 404 });
  const url = s3PublicUrl(key);
  if (!url) return NextResponse.json({ error: 'Хранилище не настроено' }, { status: 404 });

  const stored = await serveStoredObject(url, request, { cache: CACHE, fallbackType: photoTypeOf(key), logScope: 'images/s3' });
  const width = premadeWidthOf(key);
  if (!width || Number(stored.headers.get('content-length') ?? 0) <= PHOTO_MAX_BYTES[width]) return stored;
  const lighter = await lighterPremade(key, width, stored.headers.get('etag') ?? stored.headers.get('content-length') ?? '');
  if (!lighter) return stored;
  await stored.body?.cancel();
  return lighter;
}
