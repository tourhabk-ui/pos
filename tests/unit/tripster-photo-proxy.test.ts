import { describe, it, expect, vi, afterEach } from 'vitest';
import { GET } from '@/app/api/images/tripster/route';
import { isPublicApiPath } from '@/lib/auth/public-api-routes';
import { tripsterPhotoProxyPath } from '@/lib/integrations/tripster-photo-url';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('tripsterPhotoProxyPath', () => {
  it('оборачивает валидный URL CDN Tripster в same-origin путь', () => {
    expect(tripsterPhotoProxyPath('https://resize.tripster.ru/abc/800x600.jpg'))
      .toBe('/api/images/tripster?url=https%3A%2F%2Fresize.tripster.ru%2Fabc%2F800x600.jpg');
  });

  it('отклоняет чужой хост, http, нестандартный порт и учётные данные', () => {
    expect(tripsterPhotoProxyPath('https://evil.example/a.jpg')).toBeNull();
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

  it('отдаёт 400 на отсутствующий, чужой или невалидный url без похода в сеть', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    for (const q of [
      '',
      '?url=https://evil.example/x.jpg',
      '?url=http://resize.tripster.ru/x.jpg',
      '?url=https://resize.tripster.ru:8443/x.jpg',
      '?url=javascript:alert(1)',
    ]) {
      const res = await GET(new Request('https://vedarai.ru/api/images/tripster' + q));
      expect(res.status, q).toBe(400);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('проксирует валидное фото Tripster с cache-control и nosniff, без редиректов', async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(bytes, {
        status: 200,
        headers: {
          'content-type': 'image/webp',
          'content-length': String(bytes.byteLength),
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

  it('не отдаёт SVG или HTML с upstream — откатывается на image/jpeg', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('<svg></svg>', {
        status: 200,
        headers: { 'content-type': 'image/svg+xml' },
      }),
    );
    const target = 'https://cdn.tripster.ru/photos/1.jpg';
    const res = await GET(new Request('https://vedarai.ru/api/images/tripster?url=' + encodeURIComponent(target)));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });
});
