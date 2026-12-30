import { errorsUncached } from '@/lib/images/serve-stored';
import { webpOfBytes } from '@/lib/images/serve-s3-webp';
import { NextResponse } from 'next/server';
import { parseTripsterProxyTarget } from '@/lib/integrations/tripster-photo-url';

export const dynamic = 'force-dynamic';

/** Сутки в браузере, неделя «устаревшим, пока освежается»: превью экскурсий меняются редко. */
const CACHE = 'public, max-age=86400, stale-while-revalidate=604800';
const UPSTREAM_TIMEOUT_MS = 15_000;
/** Предел размера превью: реальные превью Tripster ~100–200 КБ; 5 МБ с запасом отсекает злоупотребления. */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES: ReadonlySet<string> = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** Проверка сигнатуры байтов: JPEG, PNG или WebP. */
function sniffImageType(buf: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.byteLength >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.byteLength >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    buf.byteLength >= 12 &&
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

async function readBoundedBytes(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Метка лёгкой копии — своя, с меткой исходника внутри (ревью #4858). С меткой
 * CDN браузер, запомнивший старый тяжёлый снимок, получал бы 304 и держал его.
 */
const COPY_TAG = /^(?:W\/)?"w320\.([A-Za-z0-9_-]+)"$/;
const UPSTREAM_TAG = /^(?:W\/)?"[\x21\x23-\x7e]*"$/;

function copyTagOf(etag: string): string {
  return `"w320.${Buffer.from(etag).toString('base64url')}"`;
}

function upstreamTagOf(header: string | null): string | null {
  const own = header?.trim().match(COPY_TAG);
  if (!own) return null;
  const tag = Buffer.from(own[1]!, 'base64url').toString('latin1');
  return UPSTREAM_TAG.test(tag) ? tag : null;
}

/**
 * GET /api/images/tripster?url=<encoded https://resize.tripster.ru/...>
 *
 * Отдаёт превью-фото экскурсии Tripster байтами с нашего домена, как
 * `/api/images/s3` (см. lib/images/serve-stored.ts): на мобильной сети или
 * VPN в крае `vedarai.ru` открывается, а сторонний CDN `resize.tripster.ru`
 * может не грузиться.
 *
 * Безопасность:
 * - узкий белый список CDN-хостов фото Tripster и расширение картинки;
 * - без редиректов (`redirect: 'manual'`), таймаут 15 с;
 * - ограничение размера ответа 5 МБ (и по Content-Length, и по факту чтения);
 * - строгая проверка Content-Type + magic bytes (только JPEG/PNG/WebP) и
 *   `X-Content-Type-Options: nosniff`.
 */
export async function GET(request: Request): Promise<Response> {
  return errorsUncached(await answer(request));
}

async function answer(request: Request): Promise<Response> {
  const raw = new URL(request.url).searchParams.get('url');
  const target = parseTripsterProxyTarget(raw);
  if (!target) {
    return NextResponse.json({ error: 'Снимок не найден' }, { status: 400 });
  }

  const conditional: Record<string, string> = {};
  const known = upstreamTagOf(request.headers.get('if-none-match'));
  if (known) conditional['If-None-Match'] = known;

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      headers: conditional,
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (err) {
    console.error('[images/tripster] CDN не ответил', { url: target, message: err instanceof Error ? err.message : String(err) });
    return NextResponse.json({ error: 'Снимок временно недоступен' }, { status: 502 });
  }

  const passthrough: Record<string, string> = {
    'Cache-Control': CACHE,
    'X-Content-Type-Options': 'nosniff',
  };
  const etag = upstream.headers.get('etag');
  if (etag) passthrough.ETag = copyTagOf(etag);

  if (upstream.status === 304) return new Response(null, { status: 304, headers: passthrough });
  if (upstream.status === 404 || upstream.status === 403) {
    return NextResponse.json({ error: 'Снимок не найден' }, { status: 404 });
  }
  if (upstream.status >= 300 && upstream.status < 400) {
    console.error('[images/tripster] CDN ответил переадресацией — не иду', { url: target, status: upstream.status });
    return NextResponse.json({ error: 'Снимок временно недоступен' }, { status: 502 });
  }
  if (!upstream.ok || !upstream.body) {
    console.error('[images/tripster] CDN ответил ошибкой', { url: target, status: upstream.status });
    return NextResponse.json({ error: 'Снимок временно недоступен' }, { status: 502 });
  }

  const rawType = (upstream.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (!ALLOWED_TYPES.has(rawType)) {
    console.error('[images/tripster] неразрешённый content-type', { url: target, contentType: rawType });
    return NextResponse.json({ error: 'Снимок временно недоступен' }, { status: 502 });
  }

  const declaredLen = Number(upstream.headers.get('content-length') ?? '');
  if (Number.isFinite(declaredLen) && declaredLen > MAX_IMAGE_BYTES) {
    console.error('[images/tripster] снимок превышает лимит размера', { url: target, declaredLen });
    return NextResponse.json({ error: 'Снимок слишком большой' }, { status: 502 });
  }

  const bytes = await readBoundedBytes(upstream.body, MAX_IMAGE_BYTES);
  if (!bytes) {
    console.error('[images/tripster] тело ответа превысило лимит размера', { url: target });
    return NextResponse.json({ error: 'Снимок слишком большой' }, { status: 502 });
  }

  const sniffed = sniffImageType(bytes);
  if (!sniffed) {
    console.error('[images/tripster] байты ответа не являются JPEG/PNG/WebP', { url: target, declaredType: rawType });
    return NextResponse.json({ error: 'Снимок временно недоступен' }, { status: 502 });
  }

  // Плитка экскурсии — 88 точек, а снимок приходит до 654 КБ (замер 30.12).
  const small = await webpOfBytes(bytes, 320);
  if (small) {
    for (const [name, value] of Object.entries(passthrough)) small.headers.set(name, value);
    return small;
  }

  delete passthrough.ETag; // метка — у копии, не у исходника
  return new Response(Buffer.from(bytes), {
    status: 200,
    headers: {
      ...passthrough,
      'Content-Type': sniffed,
      'Content-Length': String(bytes.byteLength),
    },
  });
}
