// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { photoSrc, photoSrcSet } from '@/lib/images/variant';
import { s3WebpVariantOf } from '@/lib/images/photo-key';
import { LazyClip } from '@/components/media/LazyClip';
import { CarrierVideo } from '@/components/transfers/CarrierVideo';

const BUCKET = '6e853f7f-a464-4845-bec6-d3f0a4caf6d5';
const S3_BASE = `https://s3.twcstorage.ru/${BUCKET}`;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('photoSrc / photoSrcSet для прямых S3-оригиналов туров и видео-обложек', () => {
  it('переводит images/tours/*.jpg (в т.ч. .fyNN.jpg) на /api/images/s3/...webp', () => {
    const tourUrl = `${S3_BASE}/images/tours/tour_575164d543dd.jpg`;
    expect(photoSrc(tourUrl, 320)).toBe('/api/images/s3/images/tours/tour_575164d543dd.320.webp');
    expect(photoSrc(tourUrl, 640)).toBe('/api/images/s3/images/tours/tour_575164d543dd.640.webp');
    expect(photoSrc(tourUrl, 1280)).toBe('/api/images/s3/images/tours/tour_575164d543dd.1280.webp');
    expect(photoSrcSet(tourUrl)).toBe(
      '/api/images/s3/images/tours/tour_575164d543dd.320.webp 320w, ' +
      '/api/images/s3/images/tours/tour_575164d543dd.640.webp 640w, ' +
      '/api/images/s3/images/tours/tour_575164d543dd.960.webp 960w, ' +
      '/api/images/s3/images/tours/tour_575164d543dd.1280.webp 1280w',
    );

    const focusUrl = `${S3_BASE}/images/tours/tour_ab8fc25ff63c.fy65.jpg`;
    expect(photoSrc(focusUrl, 640)).toBe('/api/images/s3/images/tours/tour_ab8fc25ff63c.fy65.640.webp');
  });

  it('переводит видео-постеры videos/ и video/ на лёгкий WebP', () => {
    const lagexpPoster = `${S3_BASE}/videos/lagexp/clip-khalaktyr-volny.poster.jpg`;
    const shatunPoster = `${S3_BASE}/video/shatun/shatun-bears.poster.jpg`;
    expect(photoSrc(lagexpPoster, 640)).toBe('/api/images/s3/videos/lagexp/clip-khalaktyr-volny.poster.640.webp');
    expect(photoSrc(shatunPoster, 640)).toBe('/api/images/s3/video/shatun/shatun-bears.poster.640.webp');
  });

  it('не трогает посторонние S3-пути, видео .mp4 и попытки обхода', () => {
    const untouched = [
      `${S3_BASE}/videos/lagexp/clip-khalaktyr-volny.mp4`,
      `${S3_BASE}/images/tours/../secret.jpg`,
      'https://s3.twcstorage.ru/x/y.jpg',
      `${S3_BASE}/images/tours/UPPER.jpg`,
    ];
    for (const url of untouched) {
      expect(photoSrc(url, 640)).toBe(url);
      expect(photoSrcSet(url)).toBeUndefined();
    }
  });
});

describe('s3WebpVariantOf: строгий белый список ключей', () => {
  it('принимает допустимые ширины 320/640/1280 для туров и постеров', () => {
    expect(s3WebpVariantOf(['images', 'tours', 'tour_6a7d1f5b34f4.640.webp'])).toEqual({
      sourceKey: 'images/tours/tour_6a7d1f5b34f4.jpg',
      width: 640,
      cacheKey: 'images/tours/tour_6a7d1f5b34f4.640.webp',
    });
    expect(s3WebpVariantOf(['images', 'tours', 'tour_ab8fc25ff63c.fy65.1280.webp'])).toEqual({
      sourceKey: 'images/tours/tour_ab8fc25ff63c.fy65.jpg',
      width: 1280,
      cacheKey: 'images/tours/tour_ab8fc25ff63c.fy65.1280.webp',
    });
    expect(s3WebpVariantOf(['video', 'shatun', 'shatun-bears.poster.640.webp'])).toEqual({
      sourceKey: 'video/shatun/shatun-bears.poster.jpg',
      width: 640,
      cacheKey: 'video/shatun/shatun-bears.poster.640.webp',
    });
  });

  it('отклоняет лишние ширины, mp4, чужие префиксы и ..', () => {
    expect(s3WebpVariantOf(['images', 'tours', 'tour_a.500.webp'])).toBeNull();
    expect(s3WebpVariantOf(['images', 'tours', 'tour_a.jpg'])).toBeNull();
    expect(s3WebpVariantOf(['videos', 'lagexp', 'clip-khalaktyr-volny.mp4'])).toBeNull();
    expect(s3WebpVariantOf(['places', '123', 'a.640.webp'])).toBeNull();
    expect(s3WebpVariantOf(['images', 'tours', '..', 'secret.640.webp'])).toBeNull();
    expect(s3WebpVariantOf(['images', 'tours', 'Tour_A.640.webp'])).toBeNull();
  });
});

describe('serveS3WebpVariant: реальная пережатка sharp + кэш в /tmp', () => {
  it('пережимает JPEG в WebP нужной ширины и отдаёт из кэша на повторном запросе', async () => {
    vi.stubEnv('S3_BUCKET', 'vedar-test');
    vi.stubEnv('S3_ENDPOINT', 'https://s3.twcstorage.ru');

    const jpegBuf = await sharp({
      create: { width: 1600, height: 1000, channels: 3, background: { r: 42, g: 98, b: 140 } },
    }).jpeg({ quality: 92 }).toBuffer();

    const fetchMock = vi.fn(async () => new Response(new Uint8Array(jpegBuf), {
      status: 200,
      headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(jpegBuf.length) },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const cacheDir = mkdtempSync(join(tmpdir(), 'vedar-webp-test-'));
    try {
      const { serveS3WebpVariant } = await import('@/lib/images/serve-s3-webp');
      const variant = s3WebpVariantOf(['images', 'tours', 'tour_test123.640.webp'])!;
      const res1 = await serveS3WebpVariant(variant, { cacheDir });
      expect(res1.status).toBe(200);
      expect(res1.headers.get('content-type')).toBe('image/webp');
      expect(res1.headers.get('x-image-cache')).toBe('miss');
      expect(res1.headers.get('cache-control')).toMatch(/max-age=86400/);

      const out1 = Buffer.from(await res1.arrayBuffer());
      const meta = await sharp(out1).metadata();
      expect(meta.format).toBe('webp');
      expect(meta.width).toBe(640);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const res2 = await serveS3WebpVariant(variant, { cacheDir });
      expect(res2.status).toBe(200);
      expect(res2.headers.get('x-image-cache')).toBe('hit');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  it('403/404 от S3 -> 404; редирект 302 или 500 от S3 -> 502', async () => {
    vi.stubEnv('S3_BUCKET', 'vedar-test');
    vi.stubEnv('S3_ENDPOINT', 'https://s3.twcstorage.ru');
    const cacheDir = mkdtempSync(join(tmpdir(), 'vedar-webp-err-'));
    try {
      const { serveS3WebpVariant } = await import('@/lib/images/serve-s3-webp');
      const variant = s3WebpVariantOf(['images', 'tours', 'tour_missing.640.webp'])!;

      vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 403 })));
      expect((await serveS3WebpVariant(variant, { cacheDir })).status).toBe(404);

      vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 302, headers: { Location: 'https://evil.test/x' } })));
      expect((await serveS3WebpVariant(variant, { cacheDir })).status).toBe(502);

      vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 500 })));
      expect((await serveS3WebpVariant(variant, { cacheDir })).status).toBe(502);

      const rawBadJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2]);
      vi.stubGlobal('fetch', vi.fn(async () => new Response(rawBadJpeg, { status: 200, headers: { 'Content-Type': 'image/jpeg' } })));
      const fallbackRes = await serveS3WebpVariant(variant, { cacheDir });
      expect(fallbackRes.status).toBe(200);
      expect(fallbackRes.headers.get('content-type')).toBe('image/jpeg');
      expect(fallbackRes.headers.get('x-image-cache')).toBe('fallback');
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });
});

describe('видео-компоненты: лёгкий WebP-постер и preload="none"', () => {
  it('LazyClip и CarrierVideo переводят S3-постеры на /api/images/s3/...640.webp', () => {
    const clipHtml = renderToStaticMarkup(createElement(LazyClip, {
      url: `${S3_BASE}/videos/lagexp/clip-khalaktyr-volny.mp4`,
      poster: `${S3_BASE}/videos/lagexp/clip-khalaktyr-volny.poster.jpg`,
      label: 'Волны на чёрном песке',
    }));
    expect(clipHtml).toContain('poster="/api/images/s3/videos/lagexp/clip-khalaktyr-volny.poster.640.webp"');
    expect(clipHtml).toContain('preload="none"');
    expect(clipHtml).not.toContain('.mp4');

    const videoHtml = renderToStaticMarkup(createElement(CarrierVideo, {
      name: 'Шатун',
      video: {
        url: `${S3_BASE}/video/shatun/shatun-bears.mp4`,
        poster: `${S3_BASE}/video/shatun/shatun-bears.poster.jpg`,
      },
    }));
    expect(videoHtml).toContain('poster="/api/images/s3/video/shatun/shatun-bears.poster.640.webp"');
    expect(videoHtml).toContain('preload="none"');
  });
});
