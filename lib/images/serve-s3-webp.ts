import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { NextResponse } from 'next/server';
import { s3PublicUrl } from '@/lib/storage/s3';
import type { S3WebpVariant } from '@/lib/images/photo-key';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

const DEFAULT_CACHE_DIR = path.join('/tmp', 'vedar-s3-webp-cache');
const FETCH_TIMEOUT_MS = 15_000;
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
const CACHE_HEADER = 'public, max-age=31536000, immutable';

type BuildOutcome =
  | { ok: true; buf: Buffer; contentType: 'image/webp' | 'image/jpeg'; fallback?: boolean }
  | { ok: false; status: 404 | 502; error: string };

const inflight = new Map<string, Promise<BuildOutcome>>();

function cachePathOf(cacheDir: string, cacheKey: string): string {
  return path.join(cacheDir, cacheKey.replace(/\//g, '__'));
}

async function readCached(filePath: string): Promise<Buffer | null> {
  try {
    const buf = await fs.readFile(filePath);
    return buf.length > 0 ? buf : null;
  } catch (err) {
    // Нет файла — обычный промах кэша; прочее (права, диск) называем (§4.0).
    if (!(typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'ENOENT')) {
      logSwallowedFailure('images/s3-webp', 'чтение кэша превью', err);
    }
    return null;
  }
}

async function writeCached(filePath: string, buf: Buffer): Promise<void> {
  try {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    await fs.writeFile(tmp, buf);
    await fs.rename(tmp, filePath);
  } catch (err) {
    // Кэш в /tmp — ускорение, не обязательство: ответ всё равно уходит, но сбой называем (§4.0).
    logSwallowedFailure('images/s3-webp', 'запись кэша превью', err);
  }
}

async function buildVariant(url: string, variant: S3WebpVariant, filePath: string): Promise<BuildOutcome> {
  let upstream: Response;
  try {
    upstream = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (err) {
    console.error('[images/s3-webp] хранилище не ответило', { url, err: err instanceof Error ? err.message : String(err) });
    return { ok: false, status: 502, error: 'Снимок временно недоступен' };
  }

  if (upstream.status === 404 || upstream.status === 403) {
    console.error('[images/s3-webp] объекта нет в хранилище', { url, status: upstream.status });
    return { ok: false, status: 404, error: 'Снимок не найден' };
  }
  if (upstream.status >= 300 && upstream.status < 400) {
    console.error('[images/s3-webp] хранилище ответило переадресацией — не иду', { url, status: upstream.status });
    return { ok: false, status: 502, error: 'Снимок временно недоступен' };
  }
  if (!upstream.ok) {
    console.error('[images/s3-webp] хранилище ответило ошибкой', { url, status: upstream.status });
    return { ok: false, status: 502, error: 'Снимок временно недоступен' };
  }

  const declaredLength = Number(upstream.headers.get('content-length') ?? '0');
  if (Number.isFinite(declaredLength) && declaredLength > MAX_SOURCE_BYTES) {
    console.error('[images/s3-webp] исходник слишком велик', { url, declaredLength });
    return { ok: false, status: 502, error: 'Снимок временно недоступен' };
  }

  let inputBuf: Buffer;
  try {
    inputBuf = Buffer.from(await upstream.arrayBuffer());
  } catch (err) {
    console.error('[images/s3-webp] не удалось прочитать тело ответа', { url, err: err instanceof Error ? err.message : String(err) });
    return { ok: false, status: 502, error: 'Снимок временно недоступен' };
  }

  if (inputBuf.length === 0 || inputBuf.length > MAX_SOURCE_BYTES) {
    console.error('[images/s3-webp] неподходящий размер исходника', { url, bytes: inputBuf.length });
    return { ok: false, status: 502, error: 'Снимок временно недоступен' };
  }

  try {
    const out = await sharp(inputBuf, { failOn: 'truncated' })
      .rotate()
      .resize(variant.width, undefined, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: variant.width <= 320 ? 78 : 80 })
      .toBuffer();

    await writeCached(filePath, out);
    return { ok: true, buf: out, contentType: 'image/webp' };
  } catch (err) {
    // Если sharp не смог пережать нестандартный JPEG, не теряем фото — отдаём исходный JPEG.
    console.error('[images/s3-webp] не удалось пережать снимок, отдаю оригинал', { url, width: variant.width, err: err instanceof Error ? err.message : String(err) });
    return { ok: true, buf: inputBuf, contentType: 'image/jpeg', fallback: true };
  }
}

function imageResponse(buf: Buffer, contentType: 'image/webp' | 'image/jpeg', cacheStatus: 'hit' | 'miss' | 'fallback'): Response {
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(buf.length),
      'Cache-Control': cacheStatus === 'fallback' ? 'public, max-age=300' : CACHE_HEADER,
      'X-Image-Cache': cacheStatus,
    },
  });
}

/**
 * Отдаёт WebP-вариант (320 / 640 / 1280 px) тяжёлого оригинала из S3 с кэшем в /tmp.
 */
export async function serveS3WebpVariant(
  variant: S3WebpVariant,
  opts?: { cacheDir?: string },
): Promise<Response> {
  const url = s3PublicUrl(variant.sourceKey);
  if (!url) return NextResponse.json({ error: 'Хранилище не настроено' }, { status: 404 });

  const cacheDir = opts?.cacheDir ?? DEFAULT_CACHE_DIR;
  const filePath = cachePathOf(cacheDir, variant.cacheKey);
  const cached = await readCached(filePath);
  if (cached) return imageResponse(cached, 'image/webp', 'hit');

  const flightKey = `${cacheDir}::${variant.cacheKey}`;
  let pending = inflight.get(flightKey);
  if (!pending) {
    pending = buildVariant(url, variant, filePath).finally(() => {
      inflight.delete(flightKey);
    });
    inflight.set(flightKey, pending);
  }

  const outcome = await pending;
  if (!outcome.ok) {
    return NextResponse.json({ error: outcome.error }, { status: outcome.status });
  }
  return imageResponse(outcome.buf, outcome.contentType, outcome.fallback ? 'fallback' : 'miss');
}
