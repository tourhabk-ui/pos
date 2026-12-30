import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { NextResponse } from 'next/server';
import { s3PublicUrl } from '@/lib/storage/s3';
import { isPersonalPhotoKey, photoTypeOf, type S3PhotoCut, type S3WebpVariant, type S3WebpWidth } from '@/lib/images/photo-key';
import { ourStoredUrl } from '@/lib/images/serve-stored';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

const DEFAULT_CACHE_DIR = path.join('/tmp', 'vedar-s3-webp-cache');
const FETCH_TIMEOUT_MS = 15_000;
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
/** Сутки, а не год: снимок под тем же ключом могут заменить или снять с показа (30.12). */
const CACHE_HEADER = 'public, max-age=86400, stale-while-revalidate=604800';
/** Снимки людей: убранный снимок не должен отдаваться из готовой копии дольше суток. */
const PERSONAL_TTL_MS = 24 * 60 * 60 * 1000;
const PERSONAL_CACHE_HEADER = 'public, max-age=3600';

type BuildOutcome =
  | { ok: true; buf: Buffer; contentType: string; fallback?: boolean }
  | { ok: false; status: 404 | 502; error: string };

const inflight = new Map<string, Promise<BuildOutcome>>();

function cachePathOf(cacheDir: string, cacheKey: string): string {
  return path.join(cacheDir, cacheKey.replace(/\//g, '__'));
}

async function readCached(filePath: string, maxAgeMs: number | null): Promise<Buffer | null> {
  try {
    if (maxAgeMs !== null && Date.now() - (await fs.stat(filePath)).mtimeMs > maxAgeMs) return null;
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

/**
 * Предел веса копии (30.12, «нужно проверить все большие файлы»): при одном
 * качестве на всех кадр с листвой или камнями выходил копией в 764 КБ, и
 * телефон качал её целиком. Обычному кадру предел не мешает — он легче.
 */
export const PHOTO_MAX_BYTES: Readonly<Record<S3PhotoCut, number>> = {
  320: 45 * 1024,
  640: 130 * 1024,
  960: 220 * 1024,
  1280: 320 * 1024,
  og: 280 * 1024,
};

/** Сторона, качество — от лучшего к лёгкому; берётся первая копия в пределах веса, иначе последняя. */
const OG_SIDE = 1200;
const LADDER: Readonly<Record<'webp' | 'og', ReadonlyArray<readonly [scale: number, quality: number]>>> = {
  webp: [[1, 80], [1, 64], [0.85, 60], [0.75, 52]],
  og: [[1, 80], [1, 66], [0.8, 60]],
};

async function cutPhoto(input: Uint8Array, cut: S3PhotoCut): Promise<Buffer> {
  const side = cut === 'og' ? OG_SIDE : cut;
  let out: Buffer | null = null;
  for (const [step, [scale, quality]] of LADDER[cut === 'og' ? 'og' : 'webp'].entries()) {
    const box = Math.round(side * scale);
    // Широкая копия кадра стоймя — вдвое больше точек, чем лёжа: тяжёлому режется и высота.
    const height = cut === 'og' || ((cut === 960 || cut === 1280) && step > 0) ? box : undefined;
    const img = sharp(input, { failOn: 'truncated' })
      .rotate()
      .resize(box, height, { fit: 'inside', withoutEnlargement: true });
    out = cut === 'og'
      ? await img.flatten({ background: '#ffffff' }).jpeg({ quality, mozjpeg: true }).toBuffer()
      : await img.webp({ quality: cut === 320 && step === 0 ? 78 : quality }).toBuffer();
    if (out.length <= PHOTO_MAX_BYTES[cut]) break;
  }
  return out!;
}

function cutType(cut: S3PhotoCut): string {
  return cut === 'og' ? 'image/jpeg' : 'image/webp';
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
    const out = await cutPhoto(inputBuf, variant.width);

    await writeCached(filePath, out);
    return { ok: true, buf: out, contentType: cutType(variant.width) };
  } catch (err) {
    // Если sharp не смог пережать нестандартный JPEG, не теряем фото — отдаём исходный JPEG.
    console.error('[images/s3-webp] не удалось пережать снимок, отдаю оригинал', { url, width: variant.width, err: err instanceof Error ? err.message : String(err) });
    return { ok: true, buf: inputBuf, contentType: photoTypeOf(variant.sourceKey), fallback: true };
  }
}

function imageResponse(buf: Buffer, contentType: string, cacheStatus: 'hit' | 'miss' | 'fallback', cacheHeader: string): Response {
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(buf.length),
      'Cache-Control': cacheStatus === 'fallback' ? 'public, max-age=300' : cacheHeader,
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
  const personal = isPersonalPhotoKey(variant.sourceKey);
  const cacheHeader = personal ? PERSONAL_CACHE_HEADER : CACHE_HEADER;
  const cached = await readCached(filePath, personal ? PERSONAL_TTL_MS : null);
  if (cached) return imageResponse(cached, cutType(variant.width), 'hit', cacheHeader);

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
  return imageResponse(outcome.buf, outcome.contentType, outcome.fallback ? 'fallback' : 'miss', cacheHeader);
}

/** Готовая копия в хранилище, вышедшая тяжелее предела, — пережатой. null — не вышло, отдаётся она сама. */
export async function lighterPremade(key: string, width: S3WebpWidth, version: string): Promise<Response | null> {
  // Версия файла — в имени кэша: заменённый в хранилище снимок режется заново.
  const cacheKey = `${key}.${version.replace(/[^A-Za-z0-9-]/g, '')}`;
  const res = await serveS3WebpVariant({ sourceKey: key, width, cacheKey });
  return res.ok ? res : null;
}

/** Копия снимка места, чьи байты ещё лежат в базе. null — не получилась, отдаётся оригинал. */
export async function webpOfBytes(bytes: Uint8Array, width: S3PhotoCut): Promise<Response | null> {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_SOURCE_BYTES) return null;
  try {
    return imageResponse(await cutPhoto(bytes, width), cutType(width), 'miss', CACHE_HEADER);
  } catch (err) {
    console.error('[images/s3-webp] копия из байтов базы не получилась, отдаю оригинал', { width, err: err instanceof Error ? err.message : String(err) });
    return null;
  }
}

/**
 * Копия снимка места по записанному адресу хранилища (`?w=640` у
 * /api/images/route и /api/images/place-gallery). null — копии нет: адрес не
 * наш или копия не получилась; вызывающий отдаёт оригинал.
 * Списка папок здесь нет: снимок уже выбрала дверь места, и его оригинал она отдаёт
 * всё равно. Список не знал `migrations/photos/`, и 83 снимка уходили оригиналом (30.12).
 */
export async function webpOfStored(
  url: string | null | undefined, width: S3PhotoCut, opts?: { cacheDir?: string },
): Promise<Response | null> {
  const ours = ourStoredUrl(url);
  const base = s3PublicUrl('');
  if (!ours || !base) return null;
  const key = ours.slice(base.length).replace(/^\/+/, '');
  if (!/\.(?:jpe?g|png|webp)$/i.test(key)) return null;
  const cacheKey = `${key}.${width === 'og' ? 'og.jpg' : `${width}.webp`}`;
  const res = await serveS3WebpVariant({ sourceKey: key, width, cacheKey }, opts);
  return res.ok ? res : null;
}
