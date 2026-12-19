import { NextResponse } from 'next/server';
import { normalizeTripsterPhotoUrl } from '@/lib/integrations/tripster-photo-url';
import { imageTypeByPath, serveStoredObject } from '@/lib/images/serve-stored';

export const dynamic = 'force-dynamic';

/** Сутки в браузере, неделя «устаревшим, пока освежается»: превью экскурсий меняются редко. */
const CACHE = 'public, max-age=86400, stale-while-revalidate=604800';

/**
 * GET /api/images/tripster?url=<encoded https://resize.tripster.ru/...>
 *
 * Отдаёт превью-фото экскурсии Tripster байтами с нашего домена, как
 * `/api/images/s3` (см. lib/images/serve-stored.ts): на мобильной сети или
 * VPN в крае `vedarai.ru` открывается, а сторонний CDN `resize.tripster.ru`
 * может не грузиться.
 *
 * Безопасность: только HTTPS-адреса известных CDN-хостов Tripster без
 * логина/пароля и нестандартного порта (`normalizeTripsterPhotoUrl`), без
 * редиректов (`redirect: 'manual'`), только `image/jpeg|png|webp` и
 * `X-Content-Type-Options: nosniff`.
 */
export async function GET(request: Request): Promise<Response> {
  const raw = new URL(request.url).searchParams.get('url');
  const target = normalizeTripsterPhotoUrl(raw);
  if (!target) {
    return NextResponse.json({ error: 'Снимок не найден' }, { status: 400 });
  }
  return serveStoredObject(target, request, {
    cache: CACHE,
    fallbackType: imageTypeByPath(target),
    logScope: 'images/tripster',
  });
}
