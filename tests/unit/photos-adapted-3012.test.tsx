// @vitest-environment node
/**
 * Все снимки — уменьшенными копиями (слово владельца 30.12: «фото все должны
 * быть адаптированы»). Замер живого сайта 30.12: страницы компаний отдавали
 * оригиналы до 4,6 МБ, мини-плитка 64 px грузила тот же файл, что и герой.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import sharp from 'sharp';
import manifest from '@/lib/images/photo-variants.json';
import { photoSrc, photoSrcSet } from '@/lib/images/variant';
import { s3WebpVariantOf } from '@/lib/images/photo-key';
import { HeroPhoto } from '@/components/media/HeroPhoto';
import { OperatorGallery } from '@/components/operator/OperatorGallery';

const BUCKET = '6e853f7f-a464-4845-bec6-d3f0a4caf6d5';
const S3 = `https://s3.twcstorage.ru/${BUCKET}`;
const ARK = '164f612c-32da-4f0f-b261-c45c09dc2933';

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: queryMock } }));

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules(); queryMock.mockReset(); });

describe('у каждого рода снимка есть адрес копии, и сервер его узнаёт', () => {
  it('формы загрузки: расширение исходника остаётся в имени копии', () => {
    const keys = [
      'tours/3f2a-11/1735500000000.fy30.jpg', 'partners/12/logo-1735.png', 'partners/12/hero-1735.webp',
      'uploads/1735-abcdef.png', 'reviews/0a1b2c.jpg', 'user-photos/77/9c1d-22.jpg',
      'images/gallery/bukhta_0a1b2c3d.jpg', 'photos/lavovaya-pad/gusakova-dve-vershiny.jpg',
    ];
    for (const key of keys) {
      const copy = photoSrc(`${S3}/${key}`, 640);
      expect(copy).toBe(`/api/images/s3/${key}.640.webp`);
      expect(photoSrcSet(`${S3}/${key}`)).toContain(`${key}.320.webp 320w`);
      expect(s3WebpVariantOf(copy.replace('/api/images/s3/', '').split('/')))
        .toEqual({ sourceKey: key, width: 640, cacheKey: `${key}.640.webp` });
    }
  });

  it('снимок под photos/, которого нет в манифесте, тоже получает копию', () => {
    expect(photoSrc('/api/images/s3/photos/lavovaya-pad/gusakova-dve-vershiny.jpg', 320))
      .toBe('/api/images/s3/photos/lavovaya-pad/gusakova-dve-vershiny.jpg.320.webp');
  });

  it('копию с копии не просят, карточку size=card и чужой адрес не трогают', () => {
    for (const src of [
      '/api/images/s3/photos/fishingkam/catch-01.640.webp', '/api/images/s3/photos/a/x.jpg.640.webp',
      `/api/images/route/${ARK}?size=card`, 'https://example.com/a.jpg', `${S3}/documents/1/passport.jpg`,
      `${S3}/field-evidence/1.jpg`, `${S3}/uploads/../documents/1.jpg`,
    ]) {
      expect(photoSrc(src, 640), src).toBe(src);
    }
    expect(s3WebpVariantOf(['documents', '1', 'passport.jpg.640.webp'])).toBeNull();
  });

  it('снимок места: ширину называет адрес', () => {
    expect(photoSrc(`/api/images/route/${ARK}?v=17`, 1280)).toBe(`/api/images/route/${ARK}?v=17&w=1280`);
    expect(photoSrc(`/api/images/place-gallery/${ARK}/2`, 640)).toBe(`/api/images/place-gallery/${ARK}/2?w=640`);
    expect(photoSrcSet(`/api/images/route/${ARK}`)).toContain('?w=320 320w');
  });

  it('герой телефона: есть копия 960 — ширина занижена до неё, нет — честная', () => {
    const sizesOf = (src: string) => {
      const html = renderToStaticMarkup(createElement(HeroPhoto, { src, alt: '', objectPosition: '50% 50%' }));
      return [/srcset="[^"]* 960w/i.test(html), html.includes('sizes="(max-width: 640px) and (min-resolution: 2.1dppx) 80vw, (min-width: 1152px)')];
    };
    expect(sizesOf(`/api/images/route/${ARK}?v=17`)).toEqual([true, true]);
    expect(sizesOf('/images/shatun/shatun-01.jpg')).toEqual([false, false]);
  });

  it('снимок из хранилища с готовыми копиями: 960 — между 640 и 1280, и сервер её режет из оригинала', () => {
    const stored = manifest.map((e) => e.src).filter((src) => src.startsWith('/api/images/s3/photos/'));
    const withWide = stored.filter((src) => photoSrcSet(src)!.includes(' 1280w'));
    expect(withWide.length).toBeGreaterThan(200);
    for (const src of withWide) {
      const copies = photoSrcSet(src)!.split(', ').map((c) => c.split(' ') as [string, string]);
      const widths = copies.map(([, w]) => parseInt(w, 10));
      expect(widths, src).toEqual([...widths].sort((a, b) => a - b));
      const url = copies.find(([, w]) => w === '960w')![0];
      expect(s3WebpVariantOf(url.replace('/api/images/s3/', '').split('/')), src)
        .toMatchObject({ sourceKey: src.replace('/api/images/s3/', ''), width: 960 });
    }
    // Уже 1280 копии нет — исходник узкий, растягивать его незачем.
    const narrow = stored.find((src) => !photoSrcSet(src)!.includes(' 1280w'))!;
    expect(photoSrcSet(narrow)).not.toContain(' 960w');
  });
});

async function bigJpeg(): Promise<Buffer> {
  return sharp({ create: { width: 1600, height: 1000, channels: 3, background: { r: 42, g: 98, b: 140 } } }).jpeg().toBuffer();
}

describe('раздача', () => {
  it.each([
    ['route', () => import('@/app/api/images/route/[routeId]/route'), { routeId: ARK }],
    ['place-gallery', () => import('@/app/api/images/place-gallery/[arkId]/[position]/route'), { arkId: ARK, position: '2' }],
  ])('%s?w=640 и ?w=960 отдают WebP своей ширины, без w — оригинал', async (name, load, params) => {
    vi.stubEnv('S3_BUCKET', BUCKET);
    vi.stubEnv('S3_ENDPOINT', 'https://s3.twcstorage.ru');
    const jpeg = await bigJpeg();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(jpeg), { headers: { 'Content-Type': 'image/jpeg' } })));
    const key = `places/${ARK}/t-${name}-${Date.now()}.jpg`;
    queryMock.mockResolvedValue({ rows: [{ image_data: null, mime_type: 'image/jpeg', s3_url: `${S3}/${key}`, s3_key: key, thumb_url: null }] });
    const { NextRequest } = await import('next/server');
    const { GET } = await load() as { GET: (r: unknown, c: unknown) => Promise<Response> };
    const ask = (q: string) => GET(new NextRequest(`https://vedarai.ru/api/images/x${q}`), { params: Promise.resolve(params) });

    for (const width of [640, 960]) {
      const small = await ask(`?w=${width}`);
      expect(small.headers.get('content-type')).toBe('image/webp');
      expect((await sharp(Buffer.from(await small.arrayBuffer())).metadata()).width).toBe(width);
    }

    const full = await ask('');
    expect(full.headers.get('content-type')).toBe('image/jpeg');
  });

  it.each([
    ['route', () => import('@/app/api/images/route/[routeId]/route'), { routeId: ARK }],
    ['place-gallery', () => import('@/app/api/images/place-gallery/[arkId]/[position]/route'), { arkId: ARK, position: '2' }],
  ])('%s: байты в базе тоже режутся; копия не вышла — оригинал ненадолго', async (_name, load, params) => {
    vi.stubEnv('S3_BUCKET', BUCKET);
    vi.stubEnv('S3_ENDPOINT', 'https://s3.twcstorage.ru');
    const { NextRequest } = await import('next/server');
    const { GET } = await load() as { GET: (r: unknown, c: unknown) => Promise<Response> };
    const ask = () => GET(new NextRequest('https://vedarai.ru/api/images/x?w=320'), { params: Promise.resolve(params) });
    const row = { mime_type: 'image/jpeg', s3_url: null, s3_key: null, thumb_url: null };

    queryMock.mockResolvedValue({ rows: [{ ...row, image_data: await bigJpeg() }] });
    const small = await ask();
    expect((await sharp(Buffer.from(await small.arrayBuffer())).metadata()).width).toBe(320);

    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    queryMock.mockResolvedValue({ rows: [{ ...row, image_data: Buffer.from('не снимок') }] });
    const original = await ask();
    expect(original.status).toBe(200);
    expect(original.headers.get('cache-control')).not.toContain('immutable');

    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(async () => (++calls === 1 ? Promise.reject(new Error('timeout')) : new Response('jpeg', { status: 200 }))));
    queryMock.mockResolvedValue({ rows: [{ ...row, image_data: null, s3_url: `${S3}/places/${ARK}/broken-${Date.now()}.jpg` }] });
    const late = await ask();
    expect(late.status).toBe(200);
    expect(late.headers.get('cache-control')).not.toContain('immutable');
  });

  it('снимок места по ключу хранилища копией не отдаётся: показ решает дверь места', async () => {
    const key = `places/${ARK}/hidden.jpg`;
    expect(photoSrc(`${S3}/${key}`, 640)).toBe(`${S3}/${key}`);
    vi.stubEnv('S3_BUCKET', BUCKET);
    vi.stubEnv('S3_ENDPOINT', 'https://s3.twcstorage.ru');
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    const { GET } = await import('@/app/api/images/s3/[...key]/route');
    const res = await GET(new Request('https://vedarai.ru/x'), { params: Promise.resolve({ key: `${key}.640.webp`.split('/') }) });
    expect(res.status).toBe(404);
    expect(fetched).not.toHaveBeenCalled();
  });

  it('снимок человека: копия старше суток не отдаётся, если исходник убран', async () => {
    vi.stubEnv('S3_BUCKET', BUCKET);
    vi.stubEnv('S3_ENDPOINT', 'https://s3.twcstorage.ru');
    const jpeg = await bigJpeg();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(jpeg), { status: 200 })));
    const cacheDir = mkdtempSync(join(tmpdir(), 'vedar-personal-'));
    try {
      const { serveS3WebpVariant } = await import('@/lib/images/serve-s3-webp');
      const variant = s3WebpVariantOf(['reviews', 'abc.jpg.640.webp'])!;
      const first = await serveS3WebpVariant(variant, { cacheDir });
      expect(first.headers.get('cache-control')).not.toContain('immutable');
      vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
      expect((await serveS3WebpVariant(variant, { cacheDir })).status).toBe(200);
      const old = new Date(Date.now() - 25 * 3600_000);
      for (const f of readdirSync(cacheDir)) utimesSync(join(cacheDir, f), old, old);
      expect((await serveS3WebpVariant(variant, { cacheDir })).status).toBe(404);
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });
});

it('галерея компании рисует копии, а не оригиналы', () => {
  const src = `${S3}/images/tours/tour_1.jpg`;
  // next/image в тестах кодирует адрес в /_next/image?url=…
  const html = renderToStaticMarkup(createElement(OperatorGallery, { images: [src], name: 'Компания' })).replaceAll('%2F', '/');
  expect(html).toContain('/api/images/s3/images/tours/tour_1.640.webp');
  expect(html).not.toContain(src);
});

/**
 * Запрет: <Image>/<img> с адресом из данных мимо photoSrc. Исключение — запись
 * с причиной; новый экран с оригиналом краснеет.
 */
const RAW_ALLOWED: Readonly<Record<string, string>> = {
  'app/field-check/_FieldCheckClient.tsx': 'снимок с телефона до отправки (data:)',
  'app/hub/admin/_AdminMessengers.tsx': 'QR-код (data:)',
  'app/hub/admin/photos/_PhotosPageClient.tsx': 'превью файла до загрузки',
  'app/hub/admin/places-photos/_PlacesPhotosClient.tsx': 'выбор снимка: свежий кадр сразу после замены',
  'app/hub/admin/user-photos/_UserPhotosClient.tsx': 'модерация: смотрят оригинал',
  'app/kuzmich/_KuzmichClient.tsx': 'превью снимка, который человек прикрепил',
  'components/kuzmich/KuzmichWidget.tsx': 'превью снимка, который человек прикрепил',
  'app/planner/DayLodgingNearby.tsx': 'снимок с сайта партнёра (Суточно)',
  'components/places/PlaceSutochnoLodging.tsx': 'снимок с сайта партнёра (Суточно)',
  'components/places/PlaceTripsterExcursions.tsx': 'снимок с сайта партнёра (Трипстер)',
  'components/field/ObservationSheet.tsx': 'снимок с телефона до отправки (data:)',
  'components/field/QueueRefusals.tsx': 'снимок с телефона до отправки (data:)',
  'components/map/PlaceThumb.tsx': 'копию 320 готовит страница карты; значок вида — data:',
  'components/places/PhotoUpload.tsx': 'превью файла до загрузки',
  'components/marketplace/SbpQrPayment.tsx': 'QR-код (data:)',
  'components/operator/MessengerConnectCard.tsx': 'QR-код',
  'components/homepage/HeroBackdrop.tsx': 'адрес собран photoSrc строкой выше',
  'components/landings/LandingMedia.tsx': 'адрес собран photoSrc строкой выше',
  'components/marketplace/MarketplaceClient.tsx': 'адрес собран photoSrc строкой выше',
  'components/media/HeroPhoto.tsx': 'адрес собран photoSrc строкой выше',
  'components/media/PlatePhoto.tsx': 'адрес собран photoSrc строкой выше',
  'components/routes/PlaceCard.tsx': 'адрес собран lib/routes/card-image и photoSrc строкой выше',
  'components/routes/PlaceCatalogCard.tsx': 'адрес собран lib/routes/card-image и photoSrc строкой выше',
  'components/routes/RoutePathCard.tsx': 'адрес собран photoSrc строкой выше',
  'components/shared/PhotoLightbox.tsx': 'ряд миниатюр: копии 320 готовит вызывающий',
};

function tsx(dir: string, acc: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const f = join(dir, e);
    if (statSync(f).isDirectory()) tsx(f, acc); else if (f.endsWith('.tsx')) acc.push(f);
  }
  return acc;
}

it('ни один экран не рисует снимок из данных мимо photoSrc', () => {
  const raw = new Set<string>();
  for (const file of [...tsx('app'), ...tsx('components')]) {
    const text = readFileSync(file, 'utf-8');
    for (const m of text.matchAll(/<(?:Image|img)\s[\s\S]*?\bsrc=(\{[^\n]*?\}(?=[\s/>]))/g)) {
      if (!m[1]!.includes('photoSrc(')) raw.add(file.split('\\').join('/'));
    }
  }
  expect(raw.size).toBeGreaterThan(0);
  expect([...raw].filter((f) => !(f in RAW_ALLOWED)), 'оригинал мимо photoSrc').toEqual([]);
  expect(Object.keys(RAW_ALLOWED).filter((f) => !raw.has(f)), 'исключение устарело').toEqual([]);
});
