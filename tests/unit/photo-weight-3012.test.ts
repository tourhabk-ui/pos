/**
 * Тяжёлые снимки (30.12, слово владельца «нужно проверить все большие файлы»).
 * Обход 1121 страницы: превью ссылок на туры — оригиналы до 4,6 МБ, копии
 * подробных кадров — до 764 КБ, у части снимков копия искалась как `x.jpg.jpg`.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ogPhotoSrc } from '@/lib/images/variant';
import { s3WebpVariantOf } from '@/lib/images/photo-key';

const BUCKET = '6e853f7f-a464-4845-bec6-d3f0a4caf6d5';
const S3 = `https://s3.twcstorage.ru/${BUCKET}`;
const ARK = '3a98a68d-76c8-4835-8d6d-24f7dd867cb8';

beforeEach(() => {
  vi.stubEnv('S3_BUCKET', BUCKET);
  vi.stubEnv('S3_ENDPOINT', 'https://s3.twcstorage.ru');
  vi.resetModules();
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

/** Кадр, который плохо сжимается, — как листва: цветной шум, слегка смягчённый. */
async function leafy(width: number, height: number, type: 'jpeg' | 'webp' = 'jpeg'): Promise<Buffer> {
  const img = sharp({ create: { width, height, channels: 3, background: '#406040', noise: { type: 'gaussian', mean: 120, sigma: 34 } } }).blur(1.1);
  return type === 'jpeg' ? img.jpeg({ quality: 92 }).toBuffer() : img.webp({ quality: 92 }).toBuffer();
}

function storage(body: Buffer, type: string) {
  const fetched = vi.fn(async (_url: string) => new Response(new Uint8Array(body), {
    status: 200, headers: { 'Content-Type': type, 'Content-Length': String(body.length) },
  }));
  vi.stubGlobal('fetch', fetched);
  return fetched;
}

async function askKey(key: string): Promise<Response> {
  const { GET } = await import('@/app/api/images/s3/[...key]/route');
  return GET(new Request('https://vedarai.ru/x'), { params: Promise.resolve({ key: key.split('/') }) });
}

describe('предел веса копии', () => {
  it('подробный кадр стоймя укладывается в предел, обычный остаётся во всю ширину', async () => {
    const { serveS3WebpVariant, PHOTO_MAX_BYTES } = await import('@/lib/images/serve-s3-webp');
    const cacheDir = mkdtempSync(join(tmpdir(), 'vedar-weight-'));
    try {
      const heavy = await leafy(1500, 2000);
      const plain = await sharp(heavy).resize(1280).webp({ quality: 80 }).toBuffer();
      expect(plain.length).toBeGreaterThan(PHOTO_MAX_BYTES[1280]); // иначе сцена ничего не судит
      storage(heavy, 'image/jpeg');
      const out = Buffer.from(await (await serveS3WebpVariant(s3WebpVariantOf(['images', 'tours', 'heavy.1280.webp'])!, { cacheDir })).arrayBuffer());
      expect(out.length).toBeLessThanOrEqual(PHOTO_MAX_BYTES[1280]);
      expect((await sharp(out).metadata()).height!).toBeGreaterThan(900);

      storage(await sharp({ create: { width: 1600, height: 1000, channels: 3, background: '#2a628c' } }).jpeg().toBuffer(), 'image/jpeg');
      const light = Buffer.from(await (await serveS3WebpVariant(s3WebpVariantOf(['images', 'tours', 'light.1280.webp'])!, { cacheDir })).arrayBuffer());
      expect((await sharp(light).metadata()).width).toBe(1280);
    } finally { rmSync(cacheDir, { recursive: true, force: true }); }
  });

  it('готовая копия из хранилища: тяжёлая пережимается, лёгкая уходит как есть', async () => {
    const { PHOTO_MAX_BYTES } = await import('@/lib/images/serve-s3-webp');
    const heavy = await leafy(1280, 1700, 'webp');
    expect(heavy.length).toBeGreaterThan(PHOTO_MAX_BYTES[1280]);
    storage(heavy, 'image/webp');
    const out = await askKey(`photos/a/heavy-${Date.now()}.1280.webp`);
    expect((await out.arrayBuffer()).byteLength).toBeLessThanOrEqual(PHOTO_MAX_BYTES[1280]);

    // Файл под тем же именем заменили другим тяжёлым — отдаётся новый, а не прежняя копия с диска.
    const key = `photos/a/swap-${Date.now()}.1280.webp`;
    storage(heavy, 'image/webp');
    const before = Buffer.from(await (await askKey(key)).arrayBuffer());
    storage(await sharp(heavy).negate().webp({ quality: 95 }).toBuffer(), 'image/webp');
    expect(Buffer.from(await (await askKey(key)).arrayBuffer()).equals(before)).toBe(false);

    const small = await sharp({ create: { width: 1280, height: 800, channels: 3, background: '#2a628c' } }).webp().toBuffer();
    const fetched = storage(small, 'image/webp');
    const same = Buffer.from(await (await askKey('photos/a/small.1280.webp')).arrayBuffer());
    expect(same.equals(small)).toBe(true);
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});

describe('превью ссылки', () => {
  it('снимок из хранилища и снимок места получают лёгкий адрес, прочее — как есть', () => {
    expect(ogPhotoSrc(`${S3}/images/tours/tour_a.fy35.jpg`)).toBe('/api/images/s3/images/tours/tour_a.fy35.og.jpg');
    expect(ogPhotoSrc('/api/images/s3/photos/a/x.jpg')).toBe('/api/images/s3/photos/a/x.jpg.og.jpg');
    expect(ogPhotoSrc(`/api/images/route/${ARK}?v=17`)).toBe(`/api/images/route/${ARK}?v=17&w=og`);
    expect(ogPhotoSrc('https://vedarai.ru/api/images/s3/photos/a/x.jpg')).toBe('/api/images/s3/photos/a/x.jpg.og.jpg');
    expect(ogPhotoSrc('/api/images/s3/photos/fishingkam/__.jpeg')).toBe('/api/images/s3/photos/fishingkam/__.jpeg.og.jpg');
    for (const own of ['/images/og/vedar-1200x630.jpg', 'https://example.com/a.jpg']) expect(ogPhotoSrc(own)).toBe(own);
  });

  it('адрес превью отдаёт JPEG до 1200 px в пределах веса', async () => {
    const { PHOTO_MAX_BYTES } = await import('@/lib/images/serve-s3-webp');
    const fetched = storage(await leafy(2400, 1800), 'image/jpeg');
    const res = await askKey(ogPhotoSrc(`/api/images/s3/photos/a/og-${Date.now()}.jpg`).replace('/api/images/s3/', ''));
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    const out = Buffer.from(await res.arrayBuffer());
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe('jpeg');
    expect(Math.max(meta.width!, meta.height!)).toBeLessThanOrEqual(1200);
    expect(out.length).toBeLessThanOrEqual(PHOTO_MAX_BYTES.og);
    expect(String(fetched.mock.calls[0]![0])).toMatch(/og-\d+\.jpg$/);
  });
});

it.each(['images/tours/tour_a', 'migrations/photos/ca6833a8', 'places/x/gallery-1'])(
  'снимок, выбранный дверью места, получает копию, где бы ни лежал: %s', async (stem) => {
    const fetched = storage(await leafy(900, 600), 'image/jpeg');
    const { webpOfStored } = await import('@/lib/images/serve-s3-webp');
    const cacheDir = mkdtempSync(join(tmpdir(), 'vedar-key-'));
    try {
      const res = await webpOfStored(`${S3}/${stem}.jpg`, 640, { cacheDir });
      expect(res?.headers.get('content-type')).toBe('image/webp');
      expect(String(fetched.mock.calls[0]![0])).toBe(`${S3}/${stem}.jpg`);
    } finally { rmSync(cacheDir, { recursive: true, force: true }); }
  });

it('по ключу хранилища папка migrations/photos закрыта: показ решает дверь места', async () => {
  const fetched = storage(await leafy(300, 200), 'image/jpeg');
  for (const key of ['migrations/photos/ca6833a8.jpg', 'migrations/photos/ca6833a8.jpg.640.webp']) {
    expect((await askKey(key)).status).toBe(404);
  }
  expect(fetched).not.toHaveBeenCalled();
});

describe('браузер помнит снимки', () => {
  it('общий запрет кэша на /api/images не ложится, на страницы и статус дня — ложится', async () => {
    const { getPathMatch } = await import('next/dist/shared/lib/router/utils/path-match');
    const config = (await import('@/next.config.js')).default as { headers: () => Promise<Array<{ source: string; headers: Array<{ key: string; value: string }> }>> };
    const blocked = (await config.headers()).filter((r) => r.headers.some((h) => h.key === 'Cache-Control' && h.value.includes('no-store')));
    const hit = (path: string) => blocked.some((r) => getPathMatch(r.source)(path) !== false);
    for (const p of [`/api/images/route/${ARK}`, `/api/images/place-gallery/${ARK}/1`, '/api/images/s3/photos/a/x.640.webp']) expect(hit(p), p).toBe(false);
    for (const p of ['/places/vachkazhets', '/api/public/safety-status', '/api/imagesx', '/hub/tourist']) expect(hit(p), p).toBe(true);
  });

  it('отказ браузер не запоминает', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
    for (const key of ['photos/a/gone.jpg', 'photos/a/gone.jpg.640.webp', 'secret/x.jpg']) {
      const res = await askKey(key);
      expect(res.status, key).toBe(404);
      expect(res.headers.get('cache-control'), key).toBe('no-store');
    }
  });

  it('на год — только адрес с версией снимка; копия по ключу — на сутки', async () => {
    const { serveS3WebpVariant } = await import('@/lib/images/serve-s3-webp');
    storage(await leafy(300, 200), 'image/jpeg');
    const res = await serveS3WebpVariant(s3WebpVariantOf(['images', 'tours', `day${Date.now()}.320.webp`])!);
    expect(res.headers.get('cache-control')).toMatch(/max-age=86400/);
    expect(res.headers.get('cache-control')).not.toContain('immutable');
  });
});
