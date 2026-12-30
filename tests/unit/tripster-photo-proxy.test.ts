import { describe, it, expect, vi, afterEach } from 'vitest';
import sharp from 'sharp';
import { PHOTO_MAX_BYTES } from '@/lib/images/serve-s3-webp';
import { GET } from '@/app/api/images/tripster/route';
import { isPublicApiPath } from '@/lib/auth/public-api-routes';
import { parseTripsterProxyTarget, tripsterPhotoProxyPath } from '@/lib/integrations/tripster-photo-url';

const WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('tripsterPhotoProxyPath / parseTripsterProxyTarget', () => {
  it('оборачивает валидный URL CDN Tripster в same-origin путь', () => {
    expect(tripsterPhotoProxyPath('https://resize.tripster.ru/abc/800x600.jpg'))
      .toBe('/api/images/tripster?url=https%3A%2F%2Fresize.tripster.ru%2Fabc%2F800x600.jpg');
    expect(parseTripsterProxyTarget('https://554a875a-71dc-4f5f-b6bf-ae8967f137d5.selcdn.net/thumbs2/x.jpeg'))
      .toBe('https://554a875a-71dc-4f5f-b6bf-ae8967f137d5.selcdn.net/thumbs2/x.jpeg');
  });

  it('отклоняет произвольные поддомены, пути без расширения картинки, http, порт и учётные данные', () => {
    expect(tripsterPhotoProxyPath('https://evil.example/a.jpg')).toBeNull();
    expect(tripsterPhotoProxyPath('https://other-tenant.selcdn.net/a.jpg')).toBeNull();
    expect(tripsterPhotoProxyPath('https://experience.tripster.ru/experience/123/')).toBeNull();
    expect(tripsterPhotoProxyPath('https://resize.tripster.ru/not-an-image')).toBeNull();
    expect(tripsterPhotoProxyPath('http://resize.tripster.ru/a.jpg')).toBeNull();
    expect(tripsterPhotoProxyPath('https://resize.tripster.ru:8443/a.jpg')).toBeNull();
    expect(tripsterPhotoProxyPath('https://user:pass@resize.tripster.ru/a.jpg')).toBeNull();
    expect(tripsterPhotoProxyPath(null)).toBeNull();
  });
});

describe('GET /api/images/tripster', () => {
  it('публичен для GET и HEAD, закрыт для записи', () => {
    expect(isPublicApiPath('/api/images/tripster', 'GET')).toBe(true);
    expect(isPublicApiPath('/api/images/tripster', 'HEAD')).toBe(true);
    expect(isPublicApiPath('/api/images/tripster', 'POST')).toBe(false);
  });

  it('отдаёт 400 на отсутствующий, чужой или неразрешённый url без похода в сеть', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    for (const q of [
      '',
      '?url=https://evil.example/x.jpg',
      '?url=https://other-tenant.selcdn.net/x.jpg',
      '?url=https://experience.tripster.ru/api/v2/test.jpg',
      '?url=https://resize.tripster.ru/path/without-ext',
      '?url=http://resize.tripster.ru/x.jpg',
      '?url=https://resize.tripster.ru:8443/x.jpg',
      '?url=javascript:alert(1)',
    ]) {
      const res = await GET(new Request('https://vedarai.ru/api/images/tripster' + q));
      expect(res.status, q).toBe(400);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('тяжёлый PNG для плитки в 88 точек приходит лёгкой копией (замер 30.12: был 654 КБ)', async () => {
    const heavy = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#888', noise: { type: 'gaussian', mean: 128, sigma: 40 } } }).png().toBuffer();
    expect(heavy.length).toBeGreaterThan(300 * 1024);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new Uint8Array(heavy), { status: 200, headers: { 'content-type': 'image/png', etag: '"a1"' } }));
    const res = await GET(new Request('https://vedarai.ru/api/images/tripster?url=https://resize.tripster.ru/x.png'));
    const body = Buffer.from(await res.arrayBuffer());
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(res.headers.get('etag')).toBe('"a1"');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(body.length).toBeLessThanOrEqual(PHOTO_MAX_BYTES[320]);
    expect((await sharp(body).metadata()).width).toBe(320);
  });

  it('проксирует валидное фото Tripster с проверкой сигнатуры, cache-control и nosniff, без редиректов', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(WEBP_BYTES, {
        status: 200,
        headers: {
          'content-type': 'image/webp',
          'content-length': String(WEBP_BYTES.byteLength),
          etag: '"abc"',
        },
      }),
    );

    const target = 'https://resize.tripster.ru/sig=/fit-in/800x600/https://cdn.tripster.ru/photos/1.jpg';
    const res = await GET(new Request('https://vedarai.ru/api/images/tripster?url=' + encodeURIComponent(target)));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toContain('max-age=86400');
    expect(res.headers.get('etag')).toBe('"abc"');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]?.[0]).toBe(target);
    expect((fetchSpy.mock.calls[0]?.[1] as RequestInit | undefined)?.redirect).toBe('manual');
  });

  it('отклоняет SVG, HTML, поддельные байты и слишком большие ответы (502)', async () => {
    const target = 'https://cdn.tripster.ru/photos/1.jpg';

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('<svg></svg>', { status: 200, headers: { 'content-type': 'image/svg+xml' } }),
    );
    expect((await GET(new Request('https://vedarai.ru/api/images/tripster?url=' + encodeURIComponent(target)))).status).toBe(502);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('not-actually-a-jpeg', { status: 200, headers: { 'content-type': 'image/jpeg' } }),
    );
    expect((await GET(new Request('https://vedarai.ru/api/images/tripster?url=' + encodeURIComponent(target)))).status).toBe(502);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(WEBP_BYTES, {
        status: 200,
        headers: { 'content-type': 'image/webp', 'content-length': String(10 * 1024 * 1024) },
      }),
    );
    expect((await GET(new Request('https://vedarai.ru/api/images/tripster?url=' + encodeURIComponent(target)))).status).toBe(502);
  });
});
